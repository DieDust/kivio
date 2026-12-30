/**
 * Precision 1:1 square SVG dot-matrix meter.
 * Renders mathematically uniform square cells (identical X/Y gap) so bars stay
 * razor-sharp across DPR scales without CSS grid subpixel distortion.
 */

export type DotMatrixSegment = {
  id: string
  /** Fraction of the lit bar (0..1, expected to sum near 1). */
  percent: number
  /** CSS color string (semantic token recommended). */
  color: string
}

function seededCellOffset(col: number, row: number): number {
  const x = Math.sin(col * 12.9898 + row * 78.233) * 43758.5453
  return (x - Math.floor(x) - 0.5) * 0.14
}

export function DotMatrixMeter({
  value,
  cols = 42,
  rows = 3,
  cellSize = 3.8,
  gap = 1.3,
  color = 'var(--text)',
  segments,
  className = '',
}: {
  /** Normalized fill ratio in [0, 1]. Pass null/undefined for an empty track. */
  value: number | null | undefined
  cols?: number
  rows?: number
  cellSize?: number
  gap?: number
  color?: string
  segments?: readonly DotMatrixSegment[]
  className?: string
}) {
  const pitch = cellSize + gap
  const width = cols * pitch - gap
  const height = rows * pitch - gap
  const clamped = value == null ? 0 : Math.max(0, Math.min(1, value))
  const litCols = clamped <= 0 ? 0 : Math.max(1, Math.round(cols * clamped))

  const hasSegments = Boolean(segments && segments.length > 0 && litCols > 0)
  const colColor = (col: number): string => {
    if (!hasSegments || !segments) return color
    const ratio = (col + 0.5) / litCols
    let acc = 0
    for (const seg of segments) {
      acc += seg.percent
      if (ratio <= acc) return seg.color
    }
    return segments[segments.length - 1]?.color ?? color
  }

  return (
    <svg
      className={className}
      viewBox={`0 0 ${width.toFixed(1)} ${height.toFixed(1)}`}
      preserveAspectRatio="xMinYMid meet"
      aria-hidden="true"
      style={{ display: 'block', width: '100%', height: 'auto', overflow: 'visible' }}
    >
      {Array.from({ length: rows }, (_, r) =>
        Array.from({ length: cols }, (_, c) => {
          const isLit = c < litCols
          let opacity = 0.09
          if (isLit) {
            const t = litCols <= 1 ? 1 : c / (litCols - 1)
            const ramp = 0.28 + Math.pow(t, 1.2) * 0.58
            const tip = c === litCols - 1 ? 0.1 : 0
            opacity = Math.max(0.2, Math.min(0.96, ramp + seededCellOffset(c, r) + tip))
          }
          return (
            <rect
              key={`${r}-${c}`}
              x={(c * pitch).toFixed(2)}
              y={(r * pitch).toFixed(2)}
              width={cellSize}
              height={cellSize}
              rx={0.45}
              data-lit={isLit ? 'true' : undefined}
              fill={isLit ? colColor(c) : 'var(--text)'}
              fillOpacity={Number(opacity.toFixed(3))}
            />
          )
        }),
      )}
    </svg>
  )
}
