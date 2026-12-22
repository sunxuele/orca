import * as z from 'zod'
import { lazyZodSchema } from '../../schema/lazy-zod-schema'

export const WorktreeCowSupport = lazyZodSchema(() =>
  z.object({
    repo: z.string().trim().min(1, 'Missing repo ID')
  })
)

export type WorktreeCowSupportResult = {
  kind: 'apfs' | 'refs' | null
  reason?: string
}
