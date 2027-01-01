import { notifyError, publishNotice } from '../components/appNoticeStore'
import type { I18n } from '../components/i18n'
import { copyToClipboard } from '../utils/clipboard'

export async function copySidebarText(t: I18n, value: string | (() => Promise<string>)) {
  try {
    const text = typeof value === 'string' ? value : await value()
    if (!text || !await copyToClipboard(text)) {
      notifyError(t.chatSidebarCopyFailed)
      return
    }
    publishNotice({ id: 'sidebar-copy', tone: 'success', message: t.chatMessageCopied })
  } catch (error) {
    notifyError(t.chatSidebarCopyFailed + ' ' + (error instanceof Error ? error.message : String(error)))
  }
}
