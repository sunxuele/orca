import { readFile, stat } from 'node:fs/promises'

const MAX_CONFIG_BYTES = 4 * 1024 * 1024

export type JsonRecord = Record<string, unknown>

export function isRecord(value: unknown): value is JsonRecord {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

export function recordValue(value: unknown): JsonRecord | undefined {
  return isRecord(value) ? value : undefined
}

export function stringValue(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim().length > 0 ? value.trim() : undefined
}

export function stringList(value: unknown): string[] {
  return Array.isArray(value)
    ? value.flatMap((entry) => {
        const text = stringValue(entry)
        return text === undefined ? [] : [text]
      })
    : []
}

export function uniqueInOrder(values: readonly string[]): string[] {
  const seen = new Set<string>()
  const result: string[] = []
  for (const value of values) {
    if (!seen.has(value)) {
      seen.add(value)
      result.push(value)
    }
  }
  return result
}

export async function readZcodeJsonFile(path: string): Promise<unknown> {
  try {
    const info = await stat(path)
    if (!info.isFile() || info.size > MAX_CONFIG_BYTES) {
      return undefined
    }
    const parsed: unknown = JSON.parse(await readFile(path, 'utf8'))
    return parsed
  } catch {
    return undefined
  }
}
