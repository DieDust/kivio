import type { CSSProperties } from 'react'

// Match the compact mobile control in desktop logical pixels (16 → 12 at each end).
const scale = 0.75
export const trackInset = 16 * scale

const palettes = {
  low: ['#71eacd', '#13b798', '#008ca0', '#007764', '#5cdec1'],
  medium: ['#83d9ff', '#398aff', '#3453e9', '#175dc4', '#8dbaff'],
  high: ['#6dc6ff', '#8665ff', '#9b37e2', '#7040c7', '#c0a2ff'],
  xhigh: ['#ad83ff', '#ca56e7', '#e52b96', '#ad248f', '#f999da'],
  max: ['#ffd369', '#ff972b', '#fe5171', '#995500', '#ffc164'],
  ultra: ['#fa77bc', '#ec367c', '#9850ef', '#c22150', '#ff90ab'],
  persistent: ['#9473e8', '#ba76eb', '#ab4bad', '#8146a6', '#e9bafd'],
  neutral: ['#91beed', '#7592ce', '#697ace', 'var(--text-muted)', 'var(--text-muted)'],
} as const

export function effortPalette(level: string | undefined): CSSProperties {
  const key = level?.toLowerCase().replace(/[-_ ]/g, '') ?? ''
  const alias: Record<string, keyof typeof palettes> = {
    min: 'low', minimal: 'low', xlow: 'low', verylow: 'low', med: 'medium',
    veryhigh: 'xhigh', extrahigh: 'xhigh', maximum: 'max', xmax: 'max', ultrahigh: 'ultra',
  }
  const name = Object.hasOwn(alias, key) ? alias[key] : key
  const [first, mid, last, ink, dark] = Object.hasOwn(palettes, name)
    ? palettes[name as keyof typeof palettes] : palettes.neutral
  return { '--effort-first': first, '--effort-mid': mid, '--effort-last': last,
    '--effort-ink': ink, '--effort-night': dark } as CSSProperties
}

const zhLabels = new Map([
  ['Default', '默认'], ['Auto', '自动'], ['Adaptive', '自适应'], ['On', '开'], ['Off', '关'],
  ['Off 不可用', '无法关闭'], ['Off (up-front)', '关闭前置思考'], ['Minimal', '最低'],
  ['Low', '低'], ['Medium', '中'], ['High', '高'], ['XHigh', '超高'], ['Extra High', '超高'],
  ['Very High', '极高'], ['Max', '最大'], ['Ultra', '极致'], ['Persistent', '持续'],
])

// Only localize known display labels. Keep vendor names, model IDs and request values intact.
export function pickerEffortLabel(label: string, lang: string) {
  return lang === 'zh' ? zhLabels.get(label) ?? label : label
}
