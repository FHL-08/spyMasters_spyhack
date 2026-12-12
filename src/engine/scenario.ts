import { Cell, ROBOT_IDS, Vote, cellKey, sameCell } from '../contracts'

export interface ScenarioConfig {
  readonly seed: number
  readonly run: string
  readonly size: Cell
  readonly walls: readonly Cell[]
  readonly drops: readonly Cell[]
  readonly corridorCell: Cell
  readonly corridorTruth: Vote
  readonly initialPositions: Readonly<Record<string, Cell>>
  readonly initialFaultyIds: readonly string[]
  readonly initialRange: number
  readonly initialHq: boolean
  readonly hqWaypoints: Readonly<Record<string, readonly Cell[]>>
  readonly decisionTicks: readonly number[]
}

/** Deterministic 32-bit PRNG (Mulberry32) for scenario generation only. Never used for crypto. */
export function createPrng(seed: number): () => number {
  let state = seed >>> 0
  return () => {
    state = (state + 0x6d2b79f5) >>> 0
    let t = Math.imul(state ^ (state >>> 15), 1 | state)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/**
 * Deterministic facility scenario for Operation Dead Drop.
 *
 * Layout (12x10 grid, north is -z):
 * - A central wall divides the west and east wings except for:
 *   1. The direct central corridor at [6, 5] (physically 'clear', contested by A's faulty sensor).
 *   2. A northern detour corridor at [6, 1] and southern detour at [6, 8].
 * - Dead drop checkpoints at [4, 5] (west) and [7, 5] (east) allow asynchronous relay when HQ is cut.
 * - Six robots A-F:
 *   - A starts adjacent to [6, 5] (west) with faulty sensor enabled by default on seed 42,
 *     emitting a validly signed 'blocked' claim for [6, 5].
 *   - B and C relay A's signed claim (origin='A', sender='B'/'C') toward F and the west drop [4, 5].
 *   - D and E independently sense [6, 5] from the east/north-east with healthy sensors,
 *     emitting validly signed 'clear' claims (origin='D'/'E') and relaying to F / east drop.
 *   - F approaches [6, 5] from the west/south-west, receives all 5 verified reports (3 blocked by sender
 *     vs 2 clear; 1 blocked by origin vs 2 clear), and routes through [6, 5] under 'origin' or detours
 *     around [6, 5] under 'sender'.
 */
export function buildScenario(seed: number): ScenarioConfig {
  const intSeed = Number.isFinite(seed) ? Math.trunc(seed) : 42
  const rng = createPrng(intSeed)

  const size: Cell = [12, 10]
  const corridorCell: Cell = [6, 5]
  const corridorTruth: Vote = 'clear'

  // Central dividing wall at x=6 with openings at z=1 (north detour), z=5 (contested corridor), z=8 (south detour)
  const walls: Cell[] = [
    [6, 0],
    [6, 2],
    [6, 3],
    [6, 4],
    [6, 6],
    [6, 7],
    [6, 9],
    // Interior pillars for realistic facility geometry (never on spawn/drop/corridor cells)
    [1, 2],
    [1, 7],
    [10, 2],
    [10, 7],
  ]

  // For non-42 seeds, add 1-2 deterministic non-blocking interior pillars away from key spawn/corridor/drop cells
  const reserved = new Set<string>([
    cellKey(corridorCell),
    cellKey([4, 5]),
    cellKey([8, 5]),
    cellKey([5, 5]),
    cellKey([3, 3]),
    cellKey([3, 7]),
    cellKey([6, 5]),
    cellKey([7, 5]),
    cellKey([3, 5]),
    cellKey([2, 5]),
    cellKey([6, 1]),
    cellKey([6, 8]),
  ])

  if (intSeed !== 42) {
    const candidatePillars: Cell[] = [
      [1, 3],
      [1, 6],
      [2, 2],
      [2, 8],
      [10, 3],
      [10, 6],
      [8, 2],
      [8, 8],
    ]
    for (const candidate of candidatePillars) {
      if (rng() < 0.25 && !reserved.has(cellKey(candidate))) {
        walls.push(candidate)
      }
    }
  }

  const drops: Cell[] = [
    [4, 5],
    [7, 5],
  ]

  // Seed-deterministic starting positions (seed 42 uses exact canonical showcase geometry)
  // Distances at range 3.15:
  // Tick 1: A[5,5] senses [6,5] ('blocked' when faulty), sends to B[3,4] (2.24), C[3,6] (2.24), F[3,5] (2.0).
  //         D[6,5] senses [6,5] ('clear'), sends to F[3,5] (3.0), out of range of B/C (3.162).
  //         E[7,5] senses [6,5] ('clear'), out of range of B/C (4.12) and F[3,5] (4.0).
  //         End of tick 1: F steps east to drop [4,5]; B/C step toward [4,5]; E steps to [6,5].
  // Tick 2: B & C relay A's 'blocked' to F[4,5]; E[6,5] sends 'clear' to F[4,5] (2.0).
  // Result at F by tick 2 (with fault on A): A, B, C -> blocked (origin A); D, E -> clear (origins D, E).
  const shiftF = intSeed === 42 ? 0 : Math.floor(rng() * 2)
  const initialPositions: Record<string, Cell> = {
    A: [5, 5], // Adjacent to corridor [6, 5]; faulty sensor reports 'blocked' when fault control is enabled
    B: [3, 4], // Relays A's claim to F (out of range of D and E at tick 1)
    C: [3, 6], // Relays A's claim to F (out of range of D and E at tick 1)
    D: [6, 5], // At corridor [6, 5]; healthy sensor reports 'clear'
    E: [7, 5], // Adjacent to corridor [6, 5] (east drop); healthy sensor reports 'clear'
    F: [3 - shiftF, 5], // Approaches west drop [4, 5], then routes through [6, 5] or detours
  }

  // HQ dispatch waypoints (used ONLY when hq === true)
  const hqWaypoints: Record<string, readonly Cell[]> = {
    A: [[4, 5], [2, 3], [2, 7]],
    B: [[4, 5], [2, 3], [5, 3]],
    C: [[4, 5], [2, 7], [5, 7]],
    D: [[7, 5], [8, 5], [10, 4]],
    E: [[6, 5], [8, 5], [10, 6]],
    F: [[4, 5], [6, 5], [9, 5], [10, 5]],
  }

  // Fixed scheduled decision ticks shared identically by both policies and the evaluation harness
  const decisionTicks: readonly number[] = [2, 6, 10, 14, 18, 22, 26, 30, 34]

  return {
    seed: intSeed,
    run: `run-seed-${intSeed}`,
    size,
    walls,
    drops,
    corridorCell,
    corridorTruth,
    initialPositions,
    initialFaultyIds: [],
    initialRange: 3.15,
    initialHq: true,
    hqWaypoints,
    decisionTicks,
  }
}

export function isWall(cell: Cell, walls: readonly Cell[]): boolean {
  return walls.some((w) => sameCell(w, cell))
}

export function isInBounds(cell: Cell, size: Cell): boolean {
  return cell[0] >= 0 && cell[0] < size[0] && cell[1] >= 0 && cell[1] < size[1]
}

export function getCanonicalRobotIds(): readonly string[] {
  return ROBOT_IDS
}
