import { useRef } from 'react'
import { defineFixture } from '../../../../component-fixtures/component-fixture'
import { botLiveSessionMentionToken } from '../../../../../../shared/bots/bot-live-session-mention'
import { NativeChatVisualOwnerContext } from '../../media/visuals/native-chat-visual-owner'
import type { NativeChatComposerInput } from './native-chat-composer-input'
import { NativeChatPromptEditor } from './NativeChatPromptEditor'
import { NativeChatLiveSessionHostProvider } from './native-chat-live-session-host-provider'

const OWNER = {
  target: { kind: 'local' as const },
  sessionId: 'current-session',
  worktreeId: 'workspace-1'
}
const FIRST = botLiveSessionMentionToken({
  sessionId: 'session-1',
  title: 'Fix @everyone and [retry] `ship`'
})
const SECOND = botLiveSessionMentionToken({ sessionId: 'session-2', title: 'Ship release' })
const LONG = botLiveSessionMentionToken({
  sessionId: 'session-long',
  title: 'A long live session title that wraps on a narrow composer'
})

function Composer({ value }: { value: string }): React.JSX.Element {
  const inputRef = useRef<NativeChatComposerInput>(null)
  return (
    <NativeChatVisualOwnerContext.Provider value={OWNER}>
      <NativeChatLiveSessionHostProvider>
        <div className="native-chat-appearance p-4">
          <div className="rounded-xl border border-chat-composer-border bg-chat-composer-surface p-1.5 shadow-xs">
            <NativeChatPromptEditor
              inputRef={inputRef}
              initialValue={value}
              disabled={false}
              placeholder="Ask anything, @ or /"
              onChange={() => {}}
              onSelect={() => {}}
              className="min-h-14 w-full bg-transparent px-2 py-1 text-sm text-foreground outline-none"
            />
          </div>
        </div>
      </NativeChatLiveSessionHostProvider>
    </NativeChatVisualOwnerContext.Provider>
  )
}

/** 选中的存活对话引用在草稿中显示为内联标签。 */
export const picked = defineFixture({
  width: 640,
  render: () => <Composer value={`Compare ${FIRST} with ${SECOND} before sending`} />
})

/** 窄屏下长标题换行且标签仍完整可见。 */
export const narrow = defineFixture({
  width: 320,
  render: () => <Composer value={`Ask ${LONG} to review`} />
})
