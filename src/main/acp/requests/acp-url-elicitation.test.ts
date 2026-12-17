import { expect, it } from 'vitest'
import { withAcpUrlElicitation } from './acp-url-elicitation'

it('adds URL elicitation without globally advertising session compaction', () => {
  expect(
    withAcpUrlElicitation({
      elicitation: { form: {} },
      _meta: { dialectOption: true }
    })
  ).toEqual({
    elicitation: { form: {}, url: {} },
    _meta: { dialectOption: true }
  })
  expect(
    withAcpUrlElicitation({
      session: { compaction: {} },
      elicitation: { form: {} }
    })
  ).toEqual({
    session: { compaction: {} },
    elicitation: { form: {}, url: {} }
  })
})
