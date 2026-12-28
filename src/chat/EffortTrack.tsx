import { useId, useLayoutEffect, useRef, useState, type CSSProperties, type RefObject } from 'react'
import { crest, EffortMotion, EndImpact, glints, liquidPath } from './effortMotion'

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

type Props = {
  ratio: number
  steps: readonly { disabled: boolean }[]
  held: boolean
  automatic: boolean
  knobRef: RefObject<HTMLSpanElement>
}

export function EffortTrack({ ratio, steps, held, automatic, knobRef }: Props) {
  const count = steps.length
  const id = 'effort' + useId().replace(/[^a-z0-9]/gi, '')
  const host = useRef<HTMLSpanElement>(null)
  const [width, setWidth] = useState(0)
  const [reduced, setReduced] = useState(() => Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches))
  useLayoutEffect(() => {
    const element = host.current
    if (!element) return
    const measure = () => setWidth(element.clientWidth)
    measure()
    const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(measure) : null
    observer?.observe(element)
    const media = window.matchMedia?.('(prefers-reduced-motion: reduce)')
    const changed = () => setReduced(media.matches)
    media?.addEventListener?.('change', changed)
    return () => {
      observer?.disconnect()
      media?.removeEventListener?.('change', changed)
    }
  }, [])

  const [motion] = useState(() => new EffortMotion({ ratio, held, reduced, burst: 0 }))
  const [impact] = useState(() => new EndImpact(ratio === 1))
  const [frame, render] = useState(() => motion.frame({ ratio, held, reduced, burst: 0 }, 0))
  const target = useRef({ ratio, held, reduced, burst: 0 })
  useLayoutEffect(() => {
    const hit = impact.sample(ratio, performance.now())
    const burst = target.current.burst + Number(hit && !reduced && count > 1 && (held || target.current.held))
    target.current = { ratio, held, reduced, burst }
    if (!width) return
    let handle = 0
    let last = -Infinity
    function paintFrame(now: number) {
      const next = motion.frame(target.current, now)
      if (!next.moving || held || next.splash < 1 || next.ratio !== ratio || now - last >= 40) {
        render(next)
        last = now
      }
      if (next.moving) handle = requestAnimationFrame(paintFrame)
    }
    paintFrame(performance.now())
    return () => cancelAnimationFrame(handle)
  }, [width, count, held, impact, motion, ratio, reduced])

  const w = Math.max(32, width / scale)
  const travel = w - 32
  const at = 16 + travel * (held || reduced ? ratio : frame.ratio)
  const end = automatic ? w : Math.min(w, at + 16)
  const paint = (name: string) => 'url(#' + id + name + ')'
  const wake = liquidPath(w, at, frame, 0)
  const back = liquidPath(w, at, frame, 1)
  const fx = glints(w, frame)
  const blast = frame.splash
  const pulse = 1 - Math.pow(1 - blast, 3)
  const glisten = at - 18 - ((frame.phase * 0.65) % 1) * (at + 25)
  const first = 'var(--effort-first)'
  const mid = 'var(--effort-mid)'
  const lastHue = 'var(--effort-last)'
  return (
    <span ref={host} className="kv-effort__progress" aria-hidden="true"
      style={{ '--kv-effort-ratio': ratio } as CSSProperties}>
      <svg viewBox={`0 -15 ${w} 30`} width="100%" height={30 * scale} preserveAspectRatio="none">
        <defs>
          <linearGradient id={id + 'liquid'} x1="0%" y1="0%" x2="100%" y2="0%">
            <stop offset="0" stopColor={first} />
            <stop offset=".61" stopColor={mid} />
            <stop offset="1" stopColor={lastHue} />
          </linearGradient>
          <linearGradient id={id + 'shine'} x1="0%" y1="0%" x2="0%" y2="100%">
            <stop offset="0" stopColor="#19173f" stopOpacity={0.1} />
            <stop offset=".16" stopColor="#fff" stopOpacity={0.18} />
            <stop offset=".55" stopColor="#fff" stopOpacity={0.01} />
            <stop offset=".86" stopColor="#1e0d44" stopOpacity={0.085} />
            <stop offset="1" stopColor="#fff" stopOpacity={0.25} />
          </linearGradient>
          <radialGradient id={id + 'light'} cx="50%" cy="50%" r="50%">
            <stop offset="0" stopColor="#ffffff" stopOpacity={0.46} />
            <stop offset="1" stopColor="#ffffff" stopOpacity={0} />
          </radialGradient>
          <clipPath id={id + 'water'}>
            <rect x={0} y={-15} width={end} height={30} rx={15} />
          </clipPath>
        </defs>
        <g>
          <rect x={0} y={-15} width={w} height={30} rx={15} fill="var(--effort-inactive)" />
          <g clipPath={paint('water')} opacity={automatic ? 0.34 : 1}>
            <rect x={0} y={-15} width={end} height={30} rx={15} fill={paint('liquid')} opacity={0.48} />
            <path d={back + 'L' + w + ' 16H0Z'} fill={paint('liquid')} opacity={0.67} />
            <path d={wake + 'L' + w + ' 16H0Z'} fill={paint('liquid')} />
            <path d={wake} stroke="#fff" strokeWidth={0.9} opacity={0.55 * frame.air} fill="none" />
            <path d={back} stroke="#fff" strokeWidth={0.6} opacity={0.4 * frame.air} fill="none" />
            <circle cx={glisten} cy={2} r={30} fill={paint('light')} />
            {blast < 1 && (
              <ellipse
                cx={end * (1 - pulse)}
                cy={0}
                rx={42}
                ry={22}
                fill={paint('light')}
                opacity={0.96 * (1 - blast)}
              />
            )}
            <path d={fx.drops} fill="#fff" opacity={0.58} />
            <path d={fx.lights} fill="#fff" opacity={0.96} />
          </g>
          <rect
            x={0}
            y={-15}
            width={w}
            height={30}
            rx={15}
            fill={paint('shine')}
            stroke="var(--text)"
            strokeOpacity={0.08}
            strokeWidth={0.75}
          />
          {Array.from({ length: count }, (_, i) => {
            const x = count === 1 ? w - 16 : 16 + (travel * i) / Math.max(1, count - 1)
            return (
              <circle
                key={i}
                cx={x}
                cy={0}
                r={2.22}
                fill={x <= at ? '#fff' : 'var(--text-muted)'}
                opacity={steps[i].disabled ? 0.2 : x <= at ? 0.95 : 0.52}
              />
            )
          })}
          {blast < 1 && (
            <>
              <circle
                cx={w - 16}
                cy={0}
                r={15 + pulse * 17}
                stroke={mid}
                strokeOpacity={0.65 * (1 - pulse)}
                fill="none"
                strokeWidth={2.5 - 2 * pulse}
              />
              {crest(w, blast).map(({ i, x, y, r, neck, body, light }) => {
                const hue = i % 2 === 0 ? mid : lastHue
                return (
                  <g key={i}>
                    {!!body && <path d={body} fill={hue} opacity={neck * 0.86} />}
                    {!!light && (
                      <path
                        d={light}
                        fill="none"
                        stroke="#fff"
                        strokeWidth={neck * 1.15}
                        opacity={neck * 0.63}
                      />
                    )}
                    <circle cx={x} cy={y} r={r} fill={hue} opacity={0.94} />
                    <circle cx={x - r * 0.28} cy={y - r * 0.28} r={r * 0.42} fill="#fff" opacity={0.89} />
                  </g>
                )
              })}
              <path d={fx.tinted} fill={lastHue} />
              <path d={fx.bright} fill="#fff" opacity={0.87} />
              <path d={fx.sparkles} fill={mid} stroke={first} strokeWidth={0.6} />
            </>
          )}
        </g>
      </svg>
      {!automatic && <span ref={knobRef} className="kv-effort__knob" style={{
        left: at * scale,
        transform: `translate(-50%, -50%) scale(${frame.scale + 0.08 * Math.abs(frame.force)}, ${frame.scale - 0.055 * Math.abs(frame.force)})`,
      }} />}
    </span>
  )
}
