import { zstdDecompressSync } from 'node:zlib'

/** A complete zstd frame inside a concatenated session log. */
export type DshZstdFrame = { start: number; end: number }

const ZSTD_MAGIC = 0xfd2fb528
const MAX_DECODED_FRAME_BYTES = 64 * 1024 * 1024

/**
 * Locate one RFC 8878 frame's end without trusting compressed payload bytes.
 * Walking the frame header and block chain avoids treating coincidental magic
 * inside a compressed block as a frame boundary.
 */
export function dshZstdFrameEnd(buffer: Buffer, start: number): number {
  let at = start
  if (at < 0 || at + 5 > buffer.length || buffer.readUInt32LE(at) !== ZSTD_MAGIC) {
    return -1
  }
  at += 4
  const descriptor = buffer[at]
  at += 1
  const contentSizeFlag = descriptor >> 6
  const singleSegment = (descriptor >> 5) & 1
  const hasChecksum = (descriptor >> 2) & 1
  const dictionaryIdFlag = descriptor & 3
  if (singleSegment === 0) {
    at += 1
  }
  at += [0, 1, 2, 4][dictionaryIdFlag]
  at += contentSizeFlag === 0 ? singleSegment : [0, 2, 4, 8][contentSizeFlag]
  if (at > buffer.length) {
    return -1
  }
  for (;;) {
    if (at + 3 > buffer.length) {
      return -1
    }
    const header = buffer[at] | (buffer[at + 1] << 8) | (buffer[at + 2] << 16)
    at += 3
    const isLast = header & 1
    const blockType = (header >> 1) & 3
    const blockSize = header >>> 3
    if (blockType === 3) {
      return -1
    }
    at += blockType === 1 ? 1 : blockSize
    if (at > buffer.length) {
      return -1
    }
    if (isLast === 1) {
      break
    }
  }
  if (hasChecksum === 1) {
    at += 4
  }
  return at <= buffer.length ? at : -1
}

/** Complete frames in file order; an incomplete tail is never reported as a frame. */
export function dshZstdFrames(
  buffer: Buffer,
  from = 0,
  maxFrames = Number.POSITIVE_INFINITY
): DshZstdFrame[] {
  const frames: DshZstdFrame[] = []
  let at = from
  while (at < buffer.length && frames.length < maxFrames) {
    const end = dshZstdFrameEnd(buffer, at)
    if (end < 0) {
      break
    }
    frames.push({ start: at, end })
    at = end
  }
  return frames
}

/** Decode one structurally complete frame into its JSONL records. */
export function decodeDshZstdFrame(
  buffer: Buffer,
  frame: DshZstdFrame
): Record<string, unknown>[] | null {
  try {
    const text = zstdDecompressSync(buffer.subarray(frame.start, frame.end), {
      maxOutputLength: MAX_DECODED_FRAME_BYTES
    }).toString('utf8')
    const records: Record<string, unknown>[] = []
    for (const line of text.split(/\r?\n/)) {
      if (!line) {
        continue
      }
      const value: unknown = JSON.parse(line)
      if (!isJsonObject(value)) {
        return null
      }
      records.push(value)
    }
    return records
  } catch {
    return null
  }
}

function isJsonObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

/** Decode all complete frames; a torn final frame leaves earlier records usable. */
export function decodeDshSessionLog(buffer: Buffer): {
  records: Record<string, unknown>[]
  frameCount: number
  incompleteTail: boolean
} {
  if (buffer.length < 4 || buffer.readUInt32LE(0) !== ZSTD_MAGIC) {
    return decodeDshPlainLog(buffer)
  }
  const frames = dshZstdFrames(buffer)
  const records: Record<string, unknown>[] = []
  for (const frame of frames) {
    const decoded = decodeDshZstdFrame(buffer, frame)
    if (decoded) {
      records.push(...decoded)
    }
  }
  const end = frames.at(-1)?.end ?? 0
  return { records, frameCount: frames.length, incompleteTail: end < buffer.length }
}

/** DSH may write plain JSONL when its persistence compression is disabled. */
function decodeDshPlainLog(buffer: Buffer): {
  records: Record<string, unknown>[]
  frameCount: number
  incompleteTail: boolean
} {
  const text = buffer.toString('utf8')
  const lastNewline = text.lastIndexOf('\n')
  const records: Record<string, unknown>[] = []
  if (lastNewline !== -1) {
    for (const line of text.slice(0, lastNewline).split(/\r?\n/)) {
      if (!line) {
        continue
      }
      try {
        const value: unknown = JSON.parse(line)
        if (!isJsonObject(value)) {
          return { records, frameCount: 0, incompleteTail: true }
        }
        records.push(value)
      } catch {
        return { records, frameCount: 0, incompleteTail: true }
      }
    }
  }
  return {
    records,
    frameCount: 0,
    incompleteTail: lastNewline !== text.length - 1
  }
}
