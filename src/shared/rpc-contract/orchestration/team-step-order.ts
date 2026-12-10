/** Minimal shape needed to order team steps without loading the Zod operation schemas. */
export type OrderedTeamStep = {
  key: string
  dependsOn: readonly string[]
}

/** Validate dependency keys and return a stable topological order. */
export function orderedTeamSteps<T extends OrderedTeamStep>(steps: readonly T[]): T[] {
  const keys = new Set(steps.map((row) => row.key))
  if (
    keys.size !== steps.length ||
    steps.some((row) => row.dependsOn.some((key) => !keys.has(key)))
  ) {
    throw new Error('Step keys must be unique and all dependencies must exist')
  }
  const ordered: T[] = []
  const remaining = new Map(steps.map((row) => [row.key, row]))
  while (remaining.size) {
    const ready = [...remaining.values()].filter((row) =>
      row.dependsOn.every((key) => !remaining.has(key))
    )
    if (!ready.length) {
      throw new Error('Team plan dependencies contain a cycle')
    }
    for (const row of ready) {
      ordered.push(row)
      remaining.delete(row.key)
    }
  }
  return ordered
}
