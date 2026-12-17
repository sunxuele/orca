import {
  ZCODE_MAX_CONCURRENT_FRAME_ASSEMBLIES,
  ZCODE_MAX_LOGICAL_FRAME_BYTES,
  ZCODE_MAX_LOGICAL_FRAME_FRAGMENTS,
  ZCODE_MAX_STAGED_FRAME_BYTES,
  ZCODE_MAX_WIRE_FRAME_BYTES,
  ZCODE_V4_WIRE_PROTOCOL_VERSION,
  fail,
  isRecord,
  requireNonNegativeInteger,
  requirePositiveInteger,
  requireString
} from './zcode-protocol-core'
import { parseZcodeLogicalFrame } from './zcode-protocol-snapshot'
import type { ZcodeLogicalFrame } from './zcode-protocol-types'

type WireBase = {
  deliveryKind: 'initial' | 'online' | 'recovery'
  logicalFrameId: string
  logicalFrameOrdinal: number
  topic: string
  subscriptionId: string
}

type PartialWireFrame = {
  meta: WireBase
  fragmentCount: number
  logicalBytes: number
  checksum: string
  fragments: Map<number, Buffer>
}

export type ZcodeAssembledFrame = {
  logicalFrameId: string
  logicalFrameOrdinal: number
  deliveryKind: WireBase['deliveryKind']
  frame: ZcodeLogicalFrame
}

function parseWireBase(value: Record<string, unknown>): WireBase {
  const deliveryKind = value.deliveryKind
  if (deliveryKind !== 'initial' && deliveryKind !== 'online' && deliveryKind !== 'recovery') {
    fail('wire frame deliveryKind is invalid')
  }
  return {
    deliveryKind,
    logicalFrameId: requireString(value.logicalFrameId, 'wire.logicalFrameId'),
    logicalFrameOrdinal: requirePositiveInteger(
      value.logicalFrameOrdinal,
      'wire.logicalFrameOrdinal'
    ),
    topic: requireString(value.topic, 'wire.topic'),
    subscriptionId: requireString(value.subscriptionId, 'wire.subscriptionId')
  }
}

const BASE64_RE = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/
const CRC32_TABLE = (() => {
  const table = new Uint32Array(256)
  for (let index = 0; index < 256; index += 1) {
    let current = index
    for (let bit = 0; bit < 8; bit += 1) {
      current = current & 1 ? 0xedb88320 ^ (current >>> 1) : current >>> 1
    }
    table[index] = current >>> 0
  }
  return table
})()

export function zcodeCrc32Hex(input: string | Uint8Array): string {
  const bytes = typeof input === 'string' ? Buffer.from(input, 'utf8') : input
  let crc = 0xffffffff
  for (const byte of bytes) {
    crc = CRC32_TABLE[(crc ^ byte) & 0xff]! ^ (crc >>> 8)
  }
  return ((crc ^ 0xffffffff) >>> 0).toString(16).padStart(8, '0')
}

function parseFragmentChecksum(value: unknown): string {
  if (!isRecord(value)) {
    fail('wire checksum must be an object')
  }
  if (
    value.algorithm !== 'crc32' ||
    typeof value.value !== 'string' ||
    !/^[0-9a-f]{8}$/u.test(value.value)
  ) {
    fail('wire checksum must be crc32 with 8 lowercase hex digits')
  }
  return value.value
}

function parseFragmentData(value: unknown): Buffer {
  if (typeof value !== 'string' || value.length === 0 || !BASE64_RE.test(value)) {
    fail('wire dataBase64 is not valid base64')
  }
  const data = Buffer.from(value, 'base64')
  if (data.length === 0) {
    fail('wire fragment data is empty')
  }
  return data
}

type FragmentMeta = {
  base: WireBase
  fragmentCount: number
  fragmentIndex: number
  logicalBytes: number
  checksum: string
  data: Buffer
}

function parseFragmentMeta(value: Record<string, unknown>): FragmentMeta {
  const base = parseWireBase(value)
  const fragmentCount = requirePositiveInteger(value.fragmentCount, 'wire.fragmentCount')
  if (fragmentCount > ZCODE_MAX_LOGICAL_FRAME_FRAGMENTS) {
    fail('wire fragmentCount exceeds the protocol limit')
  }
  const fragmentIndex = requireNonNegativeInteger(value.fragmentIndex, 'wire.fragmentIndex')
  if (fragmentIndex >= fragmentCount) {
    fail('wire fragmentIndex must be smaller than fragmentCount')
  }
  const logicalBytes = requirePositiveInteger(value.logicalBytes, 'wire.logicalBytes')
  if (logicalBytes > ZCODE_MAX_LOGICAL_FRAME_BYTES) {
    fail('wire logicalBytes exceeds the protocol limit')
  }
  if (fragmentCount > logicalBytes) {
    fail('wire fragmentCount cannot exceed logicalBytes')
  }
  const checksum = parseFragmentChecksum(value.checksum)
  const data = parseFragmentData(value.dataBase64)
  return { base, fragmentCount, fragmentIndex, logicalBytes, checksum, data }
}

/** 只组装当前订阅拥有且完整通过校验的逻辑帧；CRC/长度/元数据不符直接失败。 */
export class ZcodeWireFrameAssembler {
  private readonly partials = new Map<string, PartialWireFrame>()
  private stagedBytes = 0

  reset(): void {
    this.partials.clear()
    this.stagedBytes = 0
  }

  accept(value: unknown): ZcodeAssembledFrame | null {
    if (!isRecord(value)) {
      fail('wire frame must be an object')
    }
    if (value.wireVersion !== ZCODE_V4_WIRE_PROTOCOL_VERSION) {
      fail(`Unsupported ZCode wireVersion: ${String(value.wireVersion)}`)
    }
    if (Buffer.byteLength(JSON.stringify(value), 'utf8') > ZCODE_MAX_WIRE_FRAME_BYTES) {
      fail('wire frame exceeds the 1MiB physical frame size limit')
    }
    if (value.kind === 'complete') {
      return this.acceptComplete(value)
    }
    if (value.kind !== 'fragment') {
      fail('wire frame kind must be complete or fragment')
    }
    return this.acceptFragment(value)
  }

  private acceptComplete(value: Record<string, unknown>): ZcodeAssembledFrame {
    const base = parseWireBase(value)
    const logical = parseZcodeLogicalFrame(value.frame)
    if (logical.topic !== base.topic || logical.subscriptionId !== base.subscriptionId) {
      fail('wire complete frame topic/subscriptionId must match logical frame')
    }
    return {
      logicalFrameId: base.logicalFrameId,
      logicalFrameOrdinal: base.logicalFrameOrdinal,
      deliveryKind: base.deliveryKind,
      frame: logical
    }
  }

  private acceptFragment(value: Record<string, unknown>): ZcodeAssembledFrame | null {
    const meta = parseFragmentMeta(value)
    const key = `${meta.base.topic}\0${meta.base.subscriptionId}\0${meta.base.logicalFrameId}`
    let partial = this.partials.get(key)
    if (!partial) {
      this.reserve(meta)
      partial = {
        meta: meta.base,
        fragmentCount: meta.fragmentCount,
        logicalBytes: meta.logicalBytes,
        checksum: meta.checksum,
        fragments: new Map()
      }
      this.partials.set(key, partial)
    } else {
      this.validatePartial(partial, meta)
    }
    return this.stage(key, partial, meta)
  }

  private reserve(meta: FragmentMeta): void {
    if (this.partials.size >= ZCODE_MAX_CONCURRENT_FRAME_ASSEMBLIES) {
      fail('too many concurrent ZCode wire frame assemblies')
    }
    if (this.stagedBytes + meta.data.length > ZCODE_MAX_STAGED_FRAME_BYTES) {
      fail('staged ZCode wire frame bytes exceed the protocol limit')
    }
  }

  private validatePartial(partial: PartialWireFrame, meta: FragmentMeta): void {
    if (
      partial.meta.logicalFrameOrdinal !== meta.base.logicalFrameOrdinal ||
      partial.fragmentCount !== meta.fragmentCount ||
      partial.logicalBytes !== meta.logicalBytes ||
      partial.checksum !== meta.checksum ||
      partial.meta.deliveryKind !== meta.base.deliveryKind
    ) {
      fail('wire fragment metadata disagrees with earlier fragments')
    }
  }

  private stage(
    key: string,
    partial: PartialWireFrame,
    meta: FragmentMeta
  ): ZcodeAssembledFrame | null {
    const existing = partial.fragments.get(meta.fragmentIndex)
    if (existing) {
      if (!existing.equals(meta.data)) {
        fail('wire fragment index was sent with different data')
      }
      return null
    }
    if (this.stagedBytes + meta.data.length > ZCODE_MAX_STAGED_FRAME_BYTES) {
      fail('staged ZCode wire frame bytes exceed the protocol limit')
    }
    partial.fragments.set(meta.fragmentIndex, meta.data)
    this.stagedBytes += meta.data.length
    return partial.fragments.size < partial.fragmentCount ? null : this.complete(key, partial)
  }

  private complete(key: string, partial: PartialWireFrame): ZcodeAssembledFrame | null {
    const fragments: Buffer[] = []
    for (let index = 0; index < partial.fragmentCount; index += 1) {
      const fragment = partial.fragments.get(index)
      if (!fragment) {
        return null
      }
      fragments.push(fragment)
    }
    const assembled = Buffer.concat(fragments)
    const release = (): void => {
      this.stagedBytes -= assembled.length
      this.partials.delete(key)
    }
    if (assembled.length !== partial.logicalBytes) {
      release()
      fail(
        `wire reassembled length ${assembled.length} does not match logicalBytes ${partial.logicalBytes}`
      )
    }
    if (zcodeCrc32Hex(assembled) !== partial.checksum) {
      release()
      fail('wire reassembled frame failed CRC32 verification')
    }
    let logicalValue: unknown
    try {
      logicalValue = JSON.parse(assembled.toString('utf8'))
    } catch {
      release()
      fail('wire reassembled frame is not valid JSON')
    }
    const logical = parseZcodeLogicalFrame(logicalValue)
    release()
    if (
      logical.topic !== partial.meta.topic ||
      logical.subscriptionId !== partial.meta.subscriptionId
    ) {
      fail('wire fragment topic/subscriptionId must match logical frame')
    }
    return {
      logicalFrameId: partial.meta.logicalFrameId,
      logicalFrameOrdinal: partial.meta.logicalFrameOrdinal,
      deliveryKind: partial.meta.deliveryKind,
      frame: logical
    }
  }
}
