import * as z from 'zod'
import { lazyZodSchema } from '../schema/lazy-zod-schema'
import { requiredString } from './rpc-param-primitives'

/** Human UI hover/selection preview of one live native chat. */
export const BotLiveSessionPreviewParams = lazyZodSchema(() =>
  z.object({ sessionId: requiredString('Missing session id') })
)
