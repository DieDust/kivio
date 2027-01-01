import { useId, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode, type RefObject } from 'react'
import { crest, EffortMotion, EndImpact, glints, liquidPath, type WaterTarget } from './effortMotion'
import { trackInset } from './effortAppearance'

const scale = trackInset / 16

type Props = {
  ratio: number
  mark: number
  steps: readonly { disabled: boolean }[]
  effortEnd: number
  knobIcon?: ReactNode
  held: boolean
  automatic: boolean
  cancelled?: boolean
  knobRef: RefObject<HTMLSpanElement>
}

export function EffortTrack({ ratio, mark, steps, held, automatic, cancelled = false, effortEnd, knobRef, knobIcon }: Props) {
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
  const target = useRef<WaterTarget>({ ratio, held, reduced, burst: 0 })
  useLayoutEffect(() => {
    const now = performance.now()
    const previous = target.current
    const hit = impact.sample(held ? ratio : mark, now)
    const burst = previous.burst + Number(hit && !cancelled && !reduced && count > 1 && (held || previous.held))
    const release = previous.held && !held && !reduced && ratio !== mark
      ? { from: ratio, at: now, distancePx: Math.abs(mark - ratio) * Math.max(0, width - 2 * trackInset) } : undefined
    const next = { ratio: held ? ratio : mark, held, reduced, burst, release }
    target.current = next
    // Pointerup can move farther than the last move event. Start at its
    // exact position before paint, then use the existing liquid clock.
    if (!held) render(motion.frame(next, now))
  }, [cancelled, count, held, impact, mark, motion, ratio, reduced, width])

  // Keep one clock for the lifetime of a visible track. Pointer events update
  // the target without cancelling the next frame or restarting the glint.
  useLayoutEffect(() => {
    if (!width) return
    let handle = 0
    let last = -Infinity
    let activeUntil = 0
    let previous = target.current
    const paintFrame = (now: number) => {
      const next = target.current
      if (previous !== next || next.held) activeUntil = now + 900
      previous = next
      if (now < activeUntil || now - last >= 32 || next.reduced) {
        render(motion.frame(next, now))
        last = now
      }
      if (!next.reduced) handle = requestAnimationFrame(paintFrame)
    }
    paintFrame(performance.now())
    return () => cancelAnimationFrame(handle)
  }, [motion, width, reduced])

  // Keep the pointer and the thumb on one continuous axis. Only the painted
  // liquid ends at the last effort mark, leaving the mode button on its own.
  const axis = Math.max(32, width / scale)
  const travel = (axis - 32) * effortEnd
  const w = travel + 32
  const position = held ? ratio : frame.ratio
  const squeeze = held ? 0 : frame.squeeze
  const at = 16 + (axis - 32) * Math.min(position, effortEnd)
  const end = automatic ? w : Math.min(w, at + 16)
  const paint = (name: string) => 'url(#' + id + name + ')'
  const wake = liquidPath(w, at, frame, 0)
  const back = liquidPath(w, at, frame, 1)
  const fx = glints(w, frame)
  const blast = frame.splash
  const pulse = 1 - Math.pow(1 - blast, 3)
  const glisten = reduced ? -32 : at + 32 - ((frame.phase * 0.55) % 1) * (at + 64)
  const first = 'var(--effort-first)'
  const mid = 'var(--effort-mid)'
  const lastHue = 'var(--effort-last)'
  return (
    <span ref={host} className="kv-effort__progress" aria-hidden="true"
      style={{ '--kv-effort-ratio': position } as CSSProperties}>
      {count > 0 && <svg viewBox={`0 -15 ${w} 30`} width={effortEnd === 1 ? '100%' : w * scale} height={30 * scale} preserveAspectRatio="none">
        <defs>
          <linearGradient id={id + 'liquid'} x1="0%" y1="0%" x2="100%" y2="0%">
            <stop offset="0" stopColor={first} />
            <stop offset=".61" stopColor={mid} />
            <stop offset="1" stopColor={lastHue} />
          </linearGradient>
          <linearGradient id={id + 'shine'} x1="0%" y1="0%" x2="0%" y2="100%">
            <stop offset="0" stopColor="var(--effort-shade)" stopOpacity={0.1} />
            <stop offset=".16" stopColor="var(--effort-highlight)" stopOpacity={0.18} />
            <stop offset=".55" stopColor="var(--effort-highlight)" stopOpacity={0.01} />
            <stop offset=".86" stopColor="var(--effort-shade)" stopOpacity={0.085} />
            <stop offset="1" stopColor="var(--effort-highlight)" stopOpacity={0.25} />
          </linearGradient>
          <radialGradient id={id + 'light'} cx="50%" cy="50%" r="50%">
            <stop offset="0" stopColor="var(--effort-highlight)" stopOpacity={0.46} />
            <stop offset="1" stopColor="var(--effort-highlight)" stopOpacity={0} />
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
            <path d={wake} stroke="var(--effort-highlight)" strokeWidth={0.9} opacity={0.55 * frame.air} fill="none" />
            <path d={back} stroke="var(--effort-highlight)" strokeWidth={0.6} opacity={0.4 * frame.air} fill="none" />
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
            <path d={fx.drops} fill="var(--effort-highlight)" opacity={0.58} />
            <path d={fx.lights} fill="var(--effort-highlight)" opacity={0.96} />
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
                fill={x <= at ? 'var(--effort-highlight)' : 'var(--text-muted)'}
                opacity={steps[i].disabled ? 0.2 : x <= at ? 0.95 : 0.52}
              />
            )
          })}
          {blast < 1 && (
            <>
              <circle
                cx={axis - 16}
                cy={0}
                r={15 + pulse * 17}
                stroke={mid}
                strokeOpacity={0.65 * (1 - pulse)}
                fill="none"
                strokeWidth={2.5 - 2 * pulse}
              />
              {crest(axis, blast).map(({ i, x, y, r, neck, body, light }) => {
                const hue = i % 2 === 0 ? mid : lastHue
                return (
                  <g key={i}>
                    {!!body && <path d={body} fill={hue} opacity={neck * 0.86} />}
                    {!!light && (
                      <path
                        d={light}
                        fill="none"
                        stroke="var(--effort-highlight)"
                        strokeWidth={neck * 1.15}
                        opacity={neck * 0.63}
                      />
                    )}
                    <circle cx={x} cy={y} r={r} fill={hue} opacity={0.94} />
                    <circle cx={x - r * 0.28} cy={y - r * 0.28} r={r * 0.42} fill="var(--effort-highlight)" opacity={0.89} />
                  </g>
                )
              })}
              <path d={fx.tinted} fill={lastHue} />
              <path d={fx.bright} fill="var(--effort-highlight)" opacity={0.87} />
              <path d={fx.sparkles} fill={mid} stroke={first} strokeWidth={0.6} />
            </>
          )}
        </g>
      </svg>}
      {!automatic && <span ref={knobRef} className="kv-effort__knob" style={{
        left: `calc(${trackInset}px + (100% - ${trackInset * 2}px) * ${position})`,
        transform: `translate(-50%, -50%) scale(${frame.scale + 0.04 * Math.abs(frame.force) - squeeze}, ${frame.scale - 0.055 * Math.abs(frame.force) + squeeze})`,
      }}>{knobIcon}</span>}
    </span>
  )
}
