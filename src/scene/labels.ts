export interface LabelPoint {
  id: string
  x: number
  y: number
  width?: number
  height?: number
}

export interface LabelPlacement {
  id: string
  x: number
  y: number
  dx: number
  dy: number
}

interface PlacedBox {
  x: number
  y: number
  w: number
  h: number
}

const DEFAULT_LABEL_WIDTH = 64
const DEFAULT_LABEL_HEIGHT = 22
const EDGE_PADDING = 4
const LABEL_GAP = 4
const MAX_RING_STEPS = 12

const RING_DIRECTIONS: ReadonlyArray<readonly [number, number]> = [
  [0, -1],
  [0, 1],
  [1, 0],
  [-1, 0],
  [1, -1],
  [-1, -1],
  [1, 1],
  [-1, 1],
]

function clamp(value: number, min: number, max: number): number {
  if (value < min) return min
  if (value > max) return max
  return value
}

function boundsFor(boxSize: number, viewportSize: number): readonly [number, number] {
  if (viewportSize <= boxSize) {
    return [0, 0]
  }
  const pad = viewportSize >= boxSize + 2 * EDGE_PADDING ? EDGE_PADDING : 0
  return [pad, viewportSize - boxSize - pad]
}

function overlaps(a: PlacedBox, b: PlacedBox, gap: number): boolean {
  return (
    a.x < b.x + b.w + gap &&
    a.x + a.w + gap > b.x &&
    a.y < b.y + b.h + gap &&
    a.y + a.h + gap > b.y
  )
}

function hasOverlap(candidate: PlacedBox, placed: readonly PlacedBox[], gap: number): boolean {
  for (const box of placed) {
    if (overlaps(candidate, box, gap)) return true
  }
  return false
}

function findNonOverlappingSlot(
  origX: number,
  origY: number,
  boxW: number,
  boxH: number,
  minX: number,
  maxX: number,
  minY: number,
  maxY: number,
  placed: readonly PlacedBox[],
  gap: number
): readonly [number, number] | null {
  const baseX = clamp(origX, minX, maxX)
  const baseY = clamp(origY, minY, maxY)
  if (!hasOverlap({ x: baseX, y: baseY, w: boxW, h: boxH }, placed, gap)) {
    return [baseX, baseY]
  }

  let bestX = baseX
  let bestY = baseY
  let bestDistSq = Number.POSITIVE_INFINITY

  const consider = (cx: number, cy: number): void => {
    const x = clamp(cx, minX, maxX)
    const y = clamp(cy, minY, maxY)
    if (hasOverlap({ x, y, w: boxW, h: boxH }, placed, gap)) return
    const dx = x - origX
    const dy = y - origY
    const distSq = dx * dx + dy * dy
    if (
      distSq < bestDistSq ||
      (distSq === bestDistSq && (y < bestY || (y === bestY && x < bestX)))
    ) {
      bestDistSq = distSq
      bestX = x
      bestY = y
    }
  }

  const stepX = boxW + gap
  const stepY = boxH + gap
  for (let ring = 1; ring <= MAX_RING_STEPS; ring++) {
    for (const [dirX, dirY] of RING_DIRECTIONS) {
      consider(baseX + dirX * ring * stepX, baseY + dirY * ring * stepY)
    }
    if (bestDistSq < Number.POSITIVE_INFINITY) {
      return [bestX, bestY]
    }
  }

  // Fallback: deterministic grid scan over the clamped viewport
  const gridStepX = Math.max(4, Math.floor(boxW / 2))
  const gridStepY = Math.max(4, Math.floor(boxH / 2))
  for (let y = minY; y <= maxY; y += gridStepY) {
    for (let x = minX; x <= maxX; x += gridStepX) {
      consider(x, y)
    }
  }
  consider(maxX, maxY)

  return bestDistSq < Number.POSITIVE_INFINITY ? [bestX, bestY] : null
}

/**
 * Deterministically computes non-overlapping screen-space label placements
 * clamped within the viewport while preserving input order.
 */
export function placeLabels(
  points: readonly LabelPoint[],
  width: number,
  height: number
): LabelPlacement[] {
  const placed: PlacedBox[] = []
  const result: LabelPlacement[] = []

  for (const point of points) {
    const boxW = point.width ?? DEFAULT_LABEL_WIDTH
    const boxH = point.height ?? DEFAULT_LABEL_HEIGHT
    const [minX, maxX] = boundsFor(boxW, width)
    const [minY, maxY] = boundsFor(boxH, height)

    const slot =
      findNonOverlappingSlot(point.x, point.y, boxW, boxH, minX, maxX, minY, maxY, placed, LABEL_GAP) ??
      findNonOverlappingSlot(point.x, point.y, boxW, boxH, minX, maxX, minY, maxY, placed, 0) ?? [
        clamp(point.x, minX, maxX),
        clamp(point.y, minY, maxY),
      ]

    const [x, y] = slot
    placed.push({ x, y, w: boxW, h: boxH })
    result.push({
      id: point.id,
      x,
      y,
      dx: x - point.x,
      dy: y - point.y,
    })
  }

  return result
}
