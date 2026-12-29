import type { Lang } from '../../components/i18n'

const dates = {
  en: new Intl.DateTimeFormat('en-US', { year: 'numeric', month: 'short', day: 'numeric', timeZone: 'UTC' }),
  zh: new Intl.DateTimeFormat('zh-CN', { year: 'numeric', month: 'long', day: 'numeric', timeZone: 'UTC' }),
}

// Preserve the calendar date supplied by the publisher, including near midnight.
export function sourceDate(value: string | undefined, lang: Lang) {
  const day = value?.trim().match(/^\d{4}-\d\d-\d\d(?=$|[Tt\s])/)?.[0]
  if (!day) return value && /^\d{4}(-\d\d)?$/.test(value) ? value : ''
  const date = new Date(day + 'T00:00:00Z')
  return Number.isFinite(date.getTime()) && date.toISOString().startsWith(day) ? dates[lang].format(date) : ''
}

// Search snippets can start or end halfway through a formatted passage.
// Keep identifiers such as FO4Check_Previsbines intact and render only plain text.
export function sourceText(value?: string) {
  return (value ?? '')
    .replace(/!?\[([^\]\n]+)\]\([^\s)]+\)/g, '$1')
    .replace(/\*\*|\x60+|<\/?(?:strong|em|mark|b|i)>/gi, '')
    .replace(/(^|\s)#{1,6}\s+/g, '$1')
    .replace(/\s+/g, ' ')
    .trim()
}
