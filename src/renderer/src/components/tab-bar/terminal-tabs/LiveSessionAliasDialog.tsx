// 引用别名只保存在本地偏好，不改写会话原名；留空即恢复原标题。
import { useState } from 'react'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { useTranslate } from '@/i18n/use-translate'
import type { ExecutionHostId } from '../../../../../shared/execution-host/execution-host'
import { setLiveSessionAlias } from '@/lib/agent-session/live-session-preferences'

export function LiveSessionAliasDialog({
  hostId,
  sessionId,
  currentAlias,
  onClose
}: {
  hostId: ExecutionHostId
  sessionId: string
  currentAlias: string | undefined
  onClose: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const [value, setValue] = useState(currentAlias ?? '')
  const save = (): void => {
    setLiveSessionAlias(hostId, sessionId, value)
    onClose()
  }
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-sm" aria-describedby={undefined}>
        <DialogHeader>
          <DialogTitle>
            {t('components.liveSessionIdentity.aliasTitle', 'Reference alias')}
          </DialogTitle>
        </DialogHeader>
        <form
          onSubmit={(event) => {
            event.preventDefault()
            save()
          }}
        >
          <Input
            autoFocus
            value={value}
            maxLength={200}
            aria-label={t('components.liveSessionIdentity.aliasLabel', 'Reference alias')}
            placeholder={t(
              'components.liveSessionIdentity.aliasPlaceholder',
              'Shown in @ references, tabs and sidebar'
            )}
            onChange={(event) => setValue(event.target.value)}
          />
        </form>
        <DialogFooter>
          {currentAlias ? (
            <Button
              variant="ghost"
              size="sm"
              onClick={() => {
                setLiveSessionAlias(hostId, sessionId, '')
                onClose()
              }}
            >
              {t('components.liveSessionIdentity.clearAlias', 'Clear Reference Alias')}
            </Button>
          ) : null}
          <Button variant="ghost" size="sm" onClick={onClose}>
            {t('components.liveSessionIdentity.cancel', 'Cancel')}
          </Button>
          <Button size="sm" onClick={save}>
            {t('components.liveSessionIdentity.saveAlias', 'Save Alias')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
