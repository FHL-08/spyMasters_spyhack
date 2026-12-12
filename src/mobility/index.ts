import {
  cellKey,
  sameCell,
  type Cell,
  type GridMap,
  type LocalMoveInput,
  type MobilityApi,
  type MoveStepResult,
  type RobotMobilityState,
} from '../contracts'

const RANGE_EPSILON = 1e-9

/**
 * Fixed four-way cardinal movement order (north is -z).
 * Used for deterministic BFS shortest-path tie-breaking: N, E, S, W.
 */
const CARDINAL_DELTAS: readonly Cell[] = [
  [0, -1],
  [1, 0],
  [0, 1],
  [-1, 0],
]

interface BfsField {
  readonly distances: ReadonlyMap<string, number>
  readonly firstSteps: ReadonlyMap<string, Cell>
  readonly reachableCells: readonly Cell[]
}

function cloneCell(cell: Cell): Cell {
  return [cell[0], cell[1]]
}

function compareIds(a: string, b: string): number {
  if (a < b) {
    return -1
  }
  if (a > b) {
    return 1
  }
  return 0
}

function isValidRadioRange(range: number): boolean {
  return Number.isFinite(range) && range > 0
}

function isWithinRange(a: Cell, b: Cell, range: number): boolean {
  return Math.hypot(a[0] - b[0], a[1] - b[1]) <= range + RANGE_EPSILON
}

function isInBounds(cell: Cell, size: Cell): boolean {
  const [x, z] = cell
  const [width, height] = size
  return (
    Number.isInteger(x) &&
    Number.isInteger(z) &&
    x >= 0 &&
    x < width &&
    z >= 0 &&
    z < height
  )
}

function buildCellSet(cells: readonly Cell[]): Set<string> {
  const keys = new Set<string>()
  for (const cell of cells) {
    keys.add(cellKey(cell))
  }
  return keys
}

function isBetterCandidate(
  candidate: Cell,
  candidateDist: number,
  best: Cell | null,
  bestDist: number
): boolean {
  if (best === null) {
    return true
  }
  if (candidateDist !== bestDist) {
    return candidateDist < bestDist
  }
  if (candidate[0] !== best[0]) {
    return candidate[0] < best[0]
  }
  return candidate[1] < best[1]
}

function runBfs(
  start: Cell,
  map: GridMap,
  blockedCells: readonly Cell[]
): BfsField {
  const impassable = buildCellSet(map.walls)
  for (const blocked of blockedCells) {
    impassable.add(cellKey(blocked))
  }

  const distances = new Map<string, number>()
  const firstSteps = new Map<string, Cell>()
  const reachableCells: Cell[] = []
  const queue: Cell[] = []

  const startKey = cellKey(start)
  distances.set(startKey, 0)
  queue.push(start)

  let head = 0
  while (head < queue.length) {
    const current = queue[head]
    head += 1

    const currentKey = cellKey(current)
    const currentDist = distances.get(currentKey) ?? 0
    const inheritedStep = firstSteps.get(currentKey)

    for (const delta of CARDINAL_DELTAS) {
      const next: Cell = [current[0] + delta[0], current[1] + delta[1]]
      if (!isInBounds(next, map.size)) {
        continue
      }

      const nextKey = cellKey(next)
      if (impassable.has(nextKey) || distances.has(nextKey)) {
        continue
      }

      distances.set(nextKey, currentDist + 1)
      firstSteps.set(nextKey, inheritedStep ?? next)
      reachableCells.push(next)
      queue.push(next)
    }
  }

  return { distances, firstSteps, reachableCells }
}

function pickNearestCandidate(
  candidates: readonly Cell[],
  distances: ReadonlyMap<string, number>,
  excludeSet?: ReadonlySet<string>
): Cell | null {
  let best: Cell | null = null
  let bestDist = Number.POSITIVE_INFINITY

  for (const cell of candidates) {
    const key = cellKey(cell)
    if (excludeSet?.has(key)) {
      continue
    }

    const dist = distances.get(key)
    if (dist === undefined || dist <= 0) {
      continue
    }

    if (isBetterCandidate(cell, dist, best, bestDist)) {
      best = cell
      bestDist = dist
    }
  }

  return best
}

function selectOfflineTarget(
  map: GridMap,
  bfs: BfsField,
  visitedSet: ReadonlySet<string>
): Cell | null {
  const unvisitedDrop = pickNearestCandidate(map.drops, bfs.distances, visitedSet)
  if (unvisitedDrop !== null) {
    return unvisitedDrop
  }

  const unvisitedCell = pickNearestCandidate(
    bfs.reachableCells,
    bfs.distances,
    visitedSet
  )
  if (unvisitedCell !== null) {
    return unvisitedCell
  }

  return pickNearestCandidate(map.drops, bfs.distances)
}

function isPassableTarget(
  cell: Cell,
  map: GridMap,
  blockedSet: ReadonlySet<string>
): boolean {
  if (!isInBounds(cell, map.size)) {
    return false
  }
  const key = cellKey(cell)
  if (blockedSet.has(key)) {
    return false
  }
  for (const wall of map.walls) {
    if (sameCell(wall, cell)) {
      return false
    }
  }
  return true
}

export function computeLinks(
  robots: readonly RobotMobilityState[],
  range: number
): [string, string][] {
  if (!isValidRadioRange(range)) {
    return []
  }

  const activeRobots = robots
    .filter((robot) => robot.active)
    .sort((a, b) => compareIds(a.id, b.id))

  const links: [string, string][] = []
  for (let i = 0; i < activeRobots.length; i += 1) {
    const left = activeRobots[i]
    for (let j = i + 1; j < activeRobots.length; j += 1) {
      const right = activeRobots[j]
      if (left.id === right.id) {
        continue
      }
      if (isWithinRange(left.cell, right.cell, range)) {
        links.push([left.id, right.id])
      }
    }
  }

  return links
}

export function getNeighbors(
  robots: readonly RobotMobilityState[],
  robotId: string,
  range: number
): string[] {
  if (!isValidRadioRange(range)) {
    return []
  }

  const self = robots.find((robot) => robot.id === robotId)
  if (self === undefined || !self.active) {
    return []
  }

  const neighborIds: string[] = []
  const seen = new Set<string>()

  for (const candidate of robots) {
    if (!candidate.active || candidate.id === robotId || seen.has(candidate.id)) {
      continue
    }
    if (isWithinRange(self.cell, candidate.cell, range)) {
      seen.add(candidate.id)
      neighborIds.push(candidate.id)
    }
  }

  neighborIds.sort(compareIds)
  return neighborIds
}

export function canAccessDrop(
  robot: RobotMobilityState,
  dropCell: Cell
): boolean {
  return robot.active === true && sameCell(robot.cell, dropCell)
}

export function chooseNextStep(input: LocalMoveInput): MoveStepResult {
  const { robot, map, hqOnline, hqWaypoint, blockedCells, visitedCells } = input

  if (!robot.active) {
    return {
      nextCell: cloneCell(robot.cell),
      nextTarget: robot.target !== null ? cloneCell(robot.target) : null,
    }
  }

  const bfs = runBfs(robot.cell, map, blockedCells)

  if (hqOnline && hqWaypoint !== null) {
    const blockedSet = buildCellSet(blockedCells)
    if (sameCell(robot.cell, hqWaypoint)) {
      if (isPassableTarget(hqWaypoint, map, blockedSet)) {
        return {
          nextCell: cloneCell(robot.cell),
          nextTarget: cloneCell(hqWaypoint),
        }
      }
    } else {
      const waypointStep = bfs.firstSteps.get(cellKey(hqWaypoint))
      if (waypointStep !== undefined) {
        return {
          nextCell: cloneCell(waypointStep),
          nextTarget: cloneCell(hqWaypoint),
        }
      }
    }
  }

  const visitedSet = buildCellSet(visitedCells)
  visitedSet.add(cellKey(robot.cell))

  const offlineTarget = selectOfflineTarget(map, bfs, visitedSet)
  if (offlineTarget !== null) {
    const step = bfs.firstSteps.get(cellKey(offlineTarget))
    if (step !== undefined) {
      return {
        nextCell: cloneCell(step),
        nextTarget: cloneCell(offlineTarget),
      }
    }
  }

  return {
    nextCell: cloneCell(robot.cell),
    nextTarget: null,
  }
}

export const mobility: MobilityApi = {
  computeLinks,
  getNeighbors,
  canAccessDrop,
  chooseNextStep,
}
