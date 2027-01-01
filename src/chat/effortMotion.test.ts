import { describe, expect, it } from 'vitest'
import { EffortMotion, EndImpact, crest, glints, liquidPath } from './effortMotion'

describe('effort track', () => {
  const base = { ratio: 0.4, held: false, burst: 0, reduced: false }
  it('tracks the pointer exactly and keeps the thumb still when released on a mark', () => {
    const motion = new EffortMotion(base)
    motion.frame(base, 0)
    const next = { ...base, ratio: 0.753 }
    const drag = motion.frame({ ...next, held: true }, 16)
    expect(drag.ratio).toBe(next.ratio)
    expect(drag.force).toBeGreaterThan(0)
    for (let t = 32; t < 3000; t += 16) expect(motion.frame(next, t).ratio).toBe(next.ratio)
    const end = motion.frame(next, 3000)
    expect(end.moving).toBe(true)
    expect(end.air).toBeLessThan(0.2)
    const idle = motion.frame(next, 3032)
    expect(idle.phase).toBeGreaterThan(end.phase)
    expect(glints(296, idle).lights).not.toEqual(glints(296, end).lights)
    expect(liquidPath(296, 210, idle, 1)).not.toEqual(liquidPath(296, 210, end, 1))
    expect(liquidPath(296, 210, drag, 1)).not.toEqual(liquidPath(296, 210, end, 1))
  })
  it('uses the release sample even when the last move was in a different level', () => {
    const motion = new EffortMotion(base)
    motion.frame({ ...base, held: true, ratio: 0.21 }, 10)
    const released = { ...base, ratio: 0.94, burst: 1 }
    for (const t of [11, 12, 40, 55, 65, 150, 240, 680, 3500]) {
      expect(motion.frame(released, t).ratio).toBe(0.94)
    }
  })
  it.each([[0.86, 2 / 3], [0.39, 2 / 3], [0.62, 2 / 3], [0.27, 0], [0.8, 1]])(
    'springs once from %s toward %s, compressing at the rail ends',
    (from, mark) => {
      const motion = new EffortMotion(base)
      const target = { ...base, ratio: mark, release: { from, at: 120 } }
      expect(motion.frame({ ...base, held: true, ratio: from }, 105).ratio).toBe(from)
      const sample = (ms: number) => motion.frame(target, 120 + ms)
      expect(sample(0).ratio).toBe(from)
      const direction = Math.sign(mark - from)
      let previous = from
      const peak = Math.PI * 1000 / 24
      for (const ms of [8, 16, 32, 51, 90, 105, peak]) {
        const frame = sample(ms)
        expect((frame.ratio - previous) * direction).toBeGreaterThanOrEqual(0)
        previous = frame.ratio
      }
      const rebound = sample(peak)
      expect(rebound.squeeze).toBeGreaterThan(0)
      if (mark === 0 || mark === 1) expect(rebound.ratio).toBe(mark)
      else expect((rebound.ratio - mark) / (mark - from)).toBeCloseTo(0.0948, 3)
      for (const ms of [140, 186, 225, 270, 300, 800]) {
        const frame = sample(ms)
        expect((frame.ratio - previous) * direction).toBeLessThanOrEqual(0)
        expect((frame.ratio - mark) * direction).toBeGreaterThanOrEqual(0)
        previous = frame.ratio
      }
      expect(previous).toBe(mark)
      expect(sample(900).squeeze).toBe(0)
    },
  )
  it('settles small adjustments sooner and keeps the same response across frame rates', () => {
    const sample = (distancePx: number, interval: number) => {
      const motion = new EffortMotion(base)
      const target = { ...base, release: { from: base.ratio + distancePx / 300, at: 0, distancePx } }
      const at = (ms: number) => motion.frame(target, ms).ratio
      const start = at(0)
      for (let ms = interval; ms < 80; ms += interval) at(ms)
      return [start, at(80), at(205), at(300)]
    }
    const short = sample(5, 16)
    expect(short).toEqual(sample(5, 7))
    expect(short[0]).toBeGreaterThan(base.ratio)
    expect(short[1]).toBeLessThan(base.ratio)
    expect(short[2]).toBe(base.ratio)
    const long = sample(60, 16)
    expect(long[2]).toBeLessThan(base.ratio)
    expect(long[3]).toBe(base.ratio)
  })

  it('interrupts a return immediately on re-grab or reduced motion and tolerates missed frames', () => {
    const motion = new EffortMotion(base)
    const returning = { ...base, ratio: 2 / 3, release: { from: 0.86, at: 0 } }
    const halfway = motion.frame(returning, 50).ratio
    expect(halfway).toBeCloseTo(0.75, 2)
    expect(motion.frame({ ...returning, ratio: 0.79, held: true }, 60).ratio).toBe(0.79)
    expect(motion.frame({ ...returning, reduced: true }, 70).ratio).toBe(2 / 3)
    expect(new EffortMotion(base).frame(returning, 800).ratio).toBe(2 / 3)
  })
  it('fires once per approach, then re-arms only after retreat and cooldown', () => {
    const impact = new EndImpact(false)
    expect(impact.sample(0.99, 0)).toBe(true)
    expect(impact.sample(1, 500)).toBe(false)
    impact.sample(0.6, 510)
    expect(impact.sample(1, 520)).toBe(true)
    impact.sample(0.6, 530)
    expect(impact.sample(1, 540)).toBe(false)
    expect(crest(286, 0.25).length).toBeGreaterThan(0)
    expect(crest(286, 1)).toHaveLength(0)
  })
  it('disables decorative motion when reduced motion is requested', () => {
    const motion = new EffortMotion(base)
    const frame = motion.frame({ ...base, burst: 1, ratio: 1, held: true, reduced: true }, 50)
    expect(frame).toMatchObject({ ratio: 1, scale: 1, splash: 1, moving: false })
    expect(glints(240, frame).tinted).toBe('')
  })
})
