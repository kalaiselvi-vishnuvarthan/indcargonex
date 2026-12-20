import React from 'react'

interface QrGraphicProps {
  value: string
  size?: number
  className?: string
}

/**
 * Deterministic crisp SVG QR-style matrix generated from a QR token string.
 * Renders 3 authentic finder squares and a deterministic data grid.
 */
export const QrGraphic: React.FC<QrGraphicProps> = ({
  value,
  size = 96,
  className = '',
}) => {
  const modules = 21
  let hash = 2166136261
  for (let i = 0; i < value.length; i++) {
    hash ^= value.charCodeAt(i)
    hash = Math.imul(hash, 16777619)
  }

  const isFinderArea = (r: number, c: number): boolean => {
    const topLeft = r < 8 && c < 8
    const topRight = r < 8 && c >= modules - 8
    const bottomLeft = r >= modules - 8 && c < 8
    return topLeft || topRight || bottomLeft
  }

  const isFinderFilled = (r: number, c: number): boolean => {
    const checkBox = (lr: number, lc: number): boolean => {
      if (lr === 0 || lr === 6 || lc === 0 || lc === 6) return true
      if (lr >= 2 && lr <= 4 && lc >= 2 && lc <= 4) return true
      return false
    }
    if (r < 7 && c < 7) return checkBox(r, c)
    if (r < 7 && c >= modules - 7) return checkBox(r, c - (modules - 7))
    if (r >= modules - 7 && c < 7) return checkBox(r - (modules - 7), c)
    return false
  }

  const cells: Array<{ r: number; c: number }> = []
  for (let r = 0; r < modules; r++) {
    for (let c = 0; c < modules; c++) {
      if (isFinderArea(r, c)) {
        if (isFinderFilled(r, c)) {
          cells.push({ r, c })
        }
      } else {
        // Timing lines on row/col 6
        if (r === 6 || c === 6) {
          if ((r + c) % 2 === 0) cells.push({ r, c })
          continue
        }
        // Deterministic pseudo-random bit per cell
        const seed = Math.imul(hash ^ ((r * 31 + c) * 73856093), 0x27d4eb2d)
        if (((seed >>> 16) & 1) === 1) {
          cells.push({ r, c })
        }
      }
    }
  }

  return (
    <svg
      role="img"
      aria-label={`QR code for ${value}`}
      width={size}
      height={size}
      viewBox={`0 0 ${modules + 2} ${modules + 2}`}
      className={`rounded border border-[#E2E8F0] bg-white p-1 ${className}`}
      shapeRendering="crispEdges"
    >
      <rect x={0} y={0} width={modules + 2} height={modules + 2} fill="#FFFFFF" />
      {cells.map(({ r, c }) => (
        <rect
          key={`${r}-${c}`}
          x={c + 1}
          y={r + 1}
          width={1}
          height={1}
          fill="#0F172A"
        />
      ))}
    </svg>
  )
}
