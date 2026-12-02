import type { ChatRequestError } from '../workers/turn-stops/chat-worker-error-words'

const EXPLICIT_TRANSIENT =
  /\b503\b|buffering capacity is exhausted|service unavailable|temporarily unavailable|try again later|overloaded/i
const NOT_TRANSIENT =
  /model[_ ]not[_ ]found|model not found|modelNotSelected|notSignedIn|usageLimitReached/i

/** A model service failure worth one automatic retry, never a missing model. */
export function isTransientTeamModelFailure(error: ChatRequestError): boolean {
  const text = `${error.text}\n${error.detail ?? ''}`
  if (error.kind === 'usageLimitReached' || error.kind === 'notSignedIn') {
    return false
  }
  // A real 503/outage payload outranks a provider's misleading model_not_found/modelUnavailable label.
  if (EXPLICIT_TRANSIENT.test(text)) {
    return true
  }
  if (error.kind === 'modelUnavailable' || error.kind === 'modelNotSelected') {
    return false
  }
  if (NOT_TRANSIENT.test(text)) {
    return false
  }
  return error.kind === 'providerUnavailable'
}
