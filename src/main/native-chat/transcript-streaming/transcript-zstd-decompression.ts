import { pipeline, Transform, type Readable } from 'node:stream'
import { zstdDecompress } from 'node:zlib'

/** Cap decompressed transcript output so a small `.jsonl.zst` cannot exhaust CPU or memory. */
export const MAX_ZSTD_TRANSCRIPT_DECOMPRESSED_BYTES = 64 * 1024 * 1024

const ZSTD_MAGIC = 0xfd2fb528
const ZSTD_SKIPPABLE_MAGIC_MIN = 0x184d2a50
const ZSTD_SKIPPABLE_MAGIC_MAX = 0x184d2a5f

export class ZstdTranscriptSizeLimitError extends Error {
  constructor(public readonly maxBytes: number) {
    super(`Compressed transcript exceeds ${maxBytes} byte decompressed size limit`)
    this.name = 'ZstdTranscriptSizeLimitError'
  }
}

export function isDeterministicZstdDecodeError(error: unknown): boolean {
  if (error instanceof ZstdTranscriptSizeLimitError) {
    return true
  }
  const code = typeof error === 'object' && error !== null && 'code' in error ? error.code : null
  return (
    typeof code === 'string' &&
    ((code.startsWith('ZSTD_error_') && code !== 'ZSTD_error_memory_allocation') ||
      /^(?:Z_(?:BUF|DATA|STREAM|VERSION)_ERROR|Z_NEED_DICT)$/.test(code))
  )
}

export function isZstdTranscriptPath(path: string): boolean {
  const lower = path.toLowerCase()
  return lower.endsWith('.zst') || lower.endsWith('.zstd')
}

/** Byte length of one frame at `buffer[0]`, or null until enough bytes arrive. */
function zstdFrameLength(buffer: Buffer): number | null {
  if (buffer.length < 4) {
    return null
  }
  const magic = buffer.readUInt32LE(0)
  if (magic >= ZSTD_SKIPPABLE_MAGIC_MIN && magic <= ZSTD_SKIPPABLE_MAGIC_MAX) {
    if (buffer.length < 8) {
      return null
    }
    const length = 8 + buffer.readUInt32LE(4)
    return buffer.length < length ? null : length
  }
  if (magic !== ZSTD_MAGIC) {
    return -1
  }
  if (buffer.length < 5) {
    return null
  }
  const descriptor = buffer[4]
  const contentSizeFlag = descriptor >>> 6
  const singleSegment = (descriptor & 0x20) !== 0
  const checksum = (descriptor & 0x04) !== 0
  const dictionaryIdBytes = [0, 1, 2, 4][descriptor & 0x03]
  const contentSizeBytes = contentSizeFlag === 0 ? (singleSegment ? 1 : 0) : 2 ** contentSizeFlag
  let offset = 5 + (singleSegment ? 0 : 1) + dictionaryIdBytes + contentSizeBytes
  if (buffer.length < offset) {
    return null
  }
  for (;;) {
    if (buffer.length < offset + 3) {
      return null
    }
    const blockHeader = buffer.readUIntLE(offset, 3)
    offset += 3
    const lastBlock = (blockHeader & 1) !== 0
    const blockType = (blockHeader >>> 1) & 0x03
    const blockSize = blockHeader >>> 3
    if (blockType === 3) {
      return -1
    }
    offset += blockType === 1 ? 1 : blockSize
    if (buffer.length < offset) {
      return null
    }
    if (lastBlock) {
      offset += checksum ? 4 : 0
      return buffer.length < offset ? null : offset
    }
  }
}

/** One whole frame on the libuv threadpool, so transcript decoding never blocks the event loop. */
function decompressZstdFrame(frame: Buffer): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    zstdDecompress(frame, (error, decoded) => (error ? reject(error) : resolve(decoded)))
  })
}

class ConcatenatedZstdDecoder extends Transform {
  private pending: Buffer = Buffer.alloc(0)
  private decompressedBytes = 0

  constructor(private readonly maxDecompressedBytes: number) {
    super()
  }

  override _transform(
    chunk: Buffer,
    _encoding: BufferEncoding,
    callback: (error?: Error | null) => void
  ): void {
    void this.decodeFrames(chunk, callback).catch((error: unknown) => {
      if (!this.destroyed) {
        callback(error instanceof Error ? error : new Error(String(error)))
      }
    })
  }

  private async decodeFrames(
    chunk: Buffer,
    callback: (error?: Error | null) => void
  ): Promise<void> {
    let pending = this.pending.length > 0 ? Buffer.concat([this.pending, chunk]) : chunk
    for (;;) {
      const frameLength = zstdFrameLength(pending)
      if (frameLength === null) {
        break
      }
      if (frameLength < 0) {
        callback(new Error('Invalid zstd transcript frame'))
        return
      }
      if (pending.length < frameLength) {
        break
      }
      let decoded: Buffer
      try {
        decoded = await decompressZstdFrame(pending.subarray(0, frameLength))
      } catch (error) {
        callback(error instanceof Error ? error : new Error(String(error)))
        return
      }
      // A consumer that closed the stream mid-frame has already released its resources.
      if (this.destroyed) {
        return
      }
      this.decompressedBytes += decoded.length
      if (this.decompressedBytes > this.maxDecompressedBytes) {
        callback(new ZstdTranscriptSizeLimitError(this.maxDecompressedBytes))
        return
      }
      this.push(decoded)
      pending = pending.subarray(frameLength)
    }
    this.pending = pending
    callback()
  }

  override _flush(callback: (error?: Error | null) => void): void {
    // A torn final frame is retried once the appender finishes it; committed frames already emitted.
    this.pending = Buffer.alloc(0)
    callback()
  }
}

/** Pipes raw compressed bytes through the zstd decoder with an optional decompressed-size budget; errors surface on the output. */
export function zstdTranscriptStream(raw: Readable, maxDecompressedBytes = Infinity): Readable {
  const decoder = new ConcatenatedZstdDecoder(maxDecompressedBytes)
  // pipeline links lifetimes so an early close of the decoded stream releases the raw stream's fd.
  pipeline(raw, decoder, () => undefined)
  return decoder
}

/** Collects at most `length` decompressed bytes; compressed transcripts are small enough to keep in memory. */
export async function readZstdTranscriptSlice(stream: Readable, length: number): Promise<Buffer> {
  const parts: Buffer[] = []
  let total = 0
  for await (const chunk of stream) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
    parts.push(buffer)
    total += buffer.length
    if (total >= length) {
      break
    }
  }
  return Buffer.concat(parts).subarray(0, Math.min(total, length))
}
