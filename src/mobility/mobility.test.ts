import { describe, expect, it } from 'vitest'
import {
  sameCell,
  type Cell,
  type GridMap,
  type LocalMoveInput,
  type RobotMobilityState,
} from '../contracts'
import {
  canAccessDrop,
  chooseNextStep,
  computeLinks,
  getNeighbors,
  mobility,
} from './index'

function makeRobot(
  id: string,
  cell: Cell,
  active = true,
  target: Cell | null = null
): RobotMobilityState {
  return { id, cell, active, target }
}

describe('CP6 Mobility — Links, Neighbors, and Radio Range', () => {
  const sampleRobots: RobotMobilityState[] = [
    makeRobot('D', [3, 4]),
    makeRobot('A', [0, 0]),
    makeRobot('C', [10, 10]),
    makeRobot('B', [1, 1]),
    makeRobot('E', [11, 10]),
  ]

  it('disables radio for zero, negative, NaN, and non-finite ranges', () => {
    for (const invalidRange of [0, -1, -0.001, Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
      expect(computeLinks(sampleRobots, invalidRange)).toEqual([])
      expect(getNeighbors(sampleRobots, 'A', invalidRange)).toEqual([])
    }
  })

  it('enforces exact Euclidean boundary and separates disconnected clusters', () => {
    // A(0,0) to B(1,1): sqrt(2) ~= 1.41421356237
    // A(0,0) to D(3,4): hypot(3,4) = 5
    // C(10,10) to E(11,10): 1
    expect(computeLinks(sampleRobots, 1)).toEqual([['C', 'E']])
    expect(computeLinks(sampleRobots, Math.SQRT2)).toEqual([
      ['A', 'B'],
      ['C', 'E'],
    ])
    expect(computeLinks(sampleRobots, Math.SQRT2 - 1e-6)).toEqual([['C', 'E']])

    // Exact 3-4-5 right triangle boundary between A(0,0) and D(3,4)
    expect(computeLinks(sampleRobots, 5)).toEqual([
      ['A', 'B'],
      ['A', 'D'],
      ['B', 'D'],
      ['C', 'E'],
    ])
    expect(getNeighbors(sampleRobots, 'A', 5)).toEqual(['B', 'D'])
    expect(getNeighbors(sampleRobots, 'C', 5)).toEqual(['E'])
  })

  it('produces stable lexicographic link and neighbor ordering regardless of input order', () => {
    const reversed = [...sampleRobots].reverse()
    const shuffled = [
      sampleRobots[2],
      sampleRobots[0],
      sampleRobots[4],
      sampleRobots[1],
      sampleRobots[3],
    ]

    const expectedLinks = computeLinks(sampleRobots, 20)
    expect(computeLinks(reversed, 20)).toEqual(expectedLinks)
    expect(computeLinks(shuffled, 20)).toEqual(expectedLinks)

    for (const [left, right] of expectedLinks) {
      expect(left < right).toBe(true)
    }

    const expectedNeighbors = getNeighbors(sampleRobots, 'C', 20)
    expect(expectedNeighbors).toEqual(['A', 'B', 'D', 'E'])
    expect(getNeighbors(reversed, 'C', 20)).toEqual(expectedNeighbors)
    expect(getNeighbors(shuffled, 'C', 20)).toEqual(expectedNeighbors)
  })

  it('excludes disabled and missing robots from links and neighbors, and restores on rejoin', () => {
    const withDisabledB: RobotMobilityState[] = [
      makeRobot('A', [0, 0], true),
      makeRobot('B', [1, 0], false),
      makeRobot('C', [2, 0], true),
    ]

    // Range 1.5 connects A-B and B-C if B is active, but not A-C (distance 2)
    expect(computeLinks(withDisabledB, 1.5)).toEqual([])
    expect(getNeighbors(withDisabledB, 'A', 1.5)).toEqual([])
    expect(getNeighbors(withDisabledB, 'B', 1.5)).toEqual([])
    expect(getNeighbors(withDisabledB, 'UNKNOWN', 1.5)).toEqual([])

    // Rejoin B
    const rejoined = withDisabledB.map((r) => (r.id === 'B' ? { ...r, active: true } : r))
    expect(computeLinks(rejoined, 1.5)).toEqual([
      ['A', 'B'],
      ['B', 'C'],
    ])
    expect(getNeighbors(rejoined, 'B', 1.5)).toEqual(['A', 'C'])
  })
})

describe('CP6 Mobility — Checkpoint Drop Access', () => {
  it('allows drop access strictly when active and on the exact drop cell', () => {
    const drop: Cell = [2, 3]

    expect(canAccessDrop(makeRobot('A', [2, 3], true), drop)).toBe(true)
    // Adjacent cells (N, E, S, W) must fail — no remote reads
    expect(canAccessDrop(makeRobot('A', [2, 2], true), drop)).toBe(false)
    expect(canAccessDrop(makeRobot('A', [3, 3], true), drop)).toBe(false)
    expect(canAccessDrop(makeRobot('A', [2, 4], true), drop)).toBe(false)
    expect(canAccessDrop(makeRobot('A', [1, 3], true), drop)).toBe(false)
    // Disabled robot on exact drop cell must fail
    expect(canAccessDrop(makeRobot('A', [2, 3], false), drop)).toBe(false)
  })
})

describe('CP6 Mobility — Local Routing & HQ vs Offline Fallback', () => {
  const openMap: GridMap = {
    size: [5, 5],
    walls: [],
    drops: [[4, 4]],
  }

  it('keeps disabled robots stationary and preserves their target until rejoin', () => {
    const input: LocalMoveInput = {
      robot: makeRobot('A', [1, 1], false, [4, 4]),
      map: openMap,
      hqOnline: true,
      hqWaypoint: [3, 1],
      blockedCells: [],
      visitedCells: [[1, 1]],
      tick: 5,
    }

    const disabledStep = chooseNextStep(input)
    expect(disabledStep).toEqual({ nextCell: [1, 1], nextTarget: [4, 4] })

    const rejoinedStep = chooseNextStep({
      ...input,
      robot: { ...input.robot, active: true },
    })
    expect(rejoinedStep).toEqual({ nextCell: [2, 1], nextTarget: [3, 1] })
  })

  it('routes deterministically toward HQ waypoint with N, E, S, W BFS tie-breaking', () => {
    // From [2, 2] to [3, 1], both N->E and E->N have length 2; N wins over E.
    const stepNE = chooseNextStep({
      robot: makeRobot('A', [2, 2]),
      map: openMap,
      hqOnline: true,
      hqWaypoint: [3, 1],
      blockedCells: [],
      visitedCells: [[2, 2]],
      tick: 1,
    })
    expect(stepNE).toEqual({ nextCell: [2, 1], nextTarget: [3, 1] })

    // From [2, 2] to [3, 3], both E->S and S->E have length 2; E wins over S.
    const stepES = chooseNextStep({
      robot: makeRobot('A', [2, 2]),
      map: openMap,
      hqOnline: true,
      hqWaypoint: [3, 3],
      blockedCells: [],
      visitedCells: [[2, 2]],
      tick: 1,
    })
    expect(stepES).toEqual({ nextCell: [3, 2], nextTarget: [3, 3] })

    // From [2, 2] to [1, 3], both S->W and W->S have length 2; S wins over W.
    const stepSW = chooseNextStep({
      robot: makeRobot('A', [2, 2]),
      map: openMap,
      hqOnline: true,
      hqWaypoint: [1, 3],
      blockedCells: [],
      visitedCells: [[2, 2]],
      tick: 1,
    })
    expect(stepSW).toEqual({ nextCell: [2, 3], nextTarget: [1, 3] })

    // Already at reachable HQ waypoint: hold position with waypoint as target.
    const atWaypoint = chooseNextStep({
      robot: makeRobot('A', [3, 1]),
      map: openMap,
      hqOnline: true,
      hqWaypoint: [3, 1],
      blockedCells: [],
      visitedCells: [[3, 1]],
      tick: 2,
    })
    expect(atWaypoint).toEqual({ nextCell: [3, 1], nextTarget: [3, 1] })
  })

  it('never crosses walls, blockedCells, or map boundaries and stays put when boxed in', () => {
    const walledMap: GridMap = {
      size: [5, 5],
      walls: [
        [2, 0],
        [2, 1],
        [2, 2],
        [2, 3],
      ],
      drops: [[4, 0]],
    }

    // Only gap is at [2, 4]; robot at [1, 1] heading to [3, 1] must go south toward gap
    const detour = chooseNextStep({
      robot: makeRobot('A', [1, 1]),
      map: walledMap,
      hqOnline: true,
      hqWaypoint: [3, 1],
      blockedCells: [],
      visitedCells: [[1, 1]],
      tick: 1,
    })
    expect(detour).toEqual({ nextCell: [1, 2], nextTarget: [3, 1] })

    // Boxed in at corner [0, 0] by wall [1, 0] and blocked cell [0, 1]
    const boxedIn = chooseNextStep({
      robot: makeRobot('A', [0, 0]),
      map: {
        size: [3, 3],
        walls: [[1, 0]],
        drops: [[2, 2]],
      },
      hqOnline: true,
      hqWaypoint: [2, 2],
      blockedCells: [[0, 1]],
      visitedCells: [[0, 0]],
      tick: 1,
    })
    expect(boxedIn).toEqual({ nextCell: [0, 0], nextTarget: null })
  })

  it('uses deterministic offline fallback when HQ is offline, waypoint is null, or waypoint is unreachable', () => {
    const mapWithDrops: GridMap = {
      size: [5, 5],
      walls: [[2, 1], [2, 2], [2, 3]],
      drops: [
        [0, 3],
        [3, 0],
      ],
    }

    // 1. Offline prefers nearest unvisited drop ([0,3] is dist 3, [3,0] is dist 3; tie-break (x,z) picks [0,3])
    const preferDrop = chooseNextStep({
      robot: makeRobot('A', [0, 0]),
      map: mapWithDrops,
      hqOnline: false,
      hqWaypoint: [4, 4],
      blockedCells: [],
      visitedCells: [[0, 0]],
      tick: 3,
    })
    expect(preferDrop).toEqual({ nextCell: [0, 1], nextTarget: [0, 3] })

    // 2. HQ online with unreachable waypoint falls back to offline logic
    const unreachableHq = chooseNextStep({
      robot: makeRobot('A', [0, 0]),
      map: {
        size: [5, 5],
        walls: [[1, 0], [1, 1], [1, 2], [1, 3], [1, 4]],
        drops: [[0, 2]],
      },
      hqOnline: true,
      hqWaypoint: [4, 4],
      blockedCells: [],
      visitedCells: [[0, 0]],
      tick: 4,
    })
    expect(unreachableHq).toEqual({ nextCell: [0, 1], nextTarget: [0, 2] })

    // 3. Once all drops are visited, offline prefers nearest unvisited cell with (x, z) tie-breaking
    // From [2, 2] on 5x5 open map, distance-1 cells are [1,2], [2,1], [2,3], [3,2]; smallest (x,z) is [1,2].
    const preferUnvisited = chooseNextStep({
      robot: makeRobot('A', [2, 2]),
      map: openMap,
      hqOnline: false,
      hqWaypoint: null,
      blockedCells: [],
      visitedCells: [[2, 2], [4, 4]],
      tick: 5,
    })
    expect(preferUnvisited).toEqual({ nextCell: [1, 2], nextTarget: [1, 2] })

    // 4. When all reachable cells are visited, offline routes to nearest drop for relay
    const smallMap: GridMap = {
      size: [3, 1],
      walls: [],
      drops: [[2, 0]],
    }
    const relayDrop = chooseNextStep({
      robot: makeRobot('A', [0, 0]),
      map: smallMap,
      hqOnline: false,
      hqWaypoint: null,
      blockedCells: [],
      visitedCells: [[0, 0], [1, 0], [2, 0]],
      tick: 10,
    })
    expect(relayDrop).toEqual({ nextCell: [1, 0], nextTarget: [2, 0] })
  })

  it('produces a valid four-way multi-step route across HQ loss and blocked corridors', () => {
    const map: GridMap = {
      size: [5, 4],
      walls: [
        [2, 0],
        [2, 1],
        [2, 2],
      ],
      drops: [[4, 1]],
    }

    let robot = makeRobot('A', [0, 1])
    const visited: Cell[] = [[0, 1]]
    const path: Cell[] = [[0, 1]]

    // Ticks 0..1: HQ online dispatching toward [1, 3]
    for (let tick = 0; tick < 2; tick += 1) {
      const step = mobility.chooseNextStep({
        robot,
        map,
        hqOnline: true,
        hqWaypoint: [1, 3],
        blockedCells: [[1, 1]],
        visitedCells: visited,
        tick,
      })
      const manhattan =
        Math.abs(step.nextCell[0] - robot.cell[0]) +
        Math.abs(step.nextCell[1] - robot.cell[1])
      expect(manhattan).toBe(1)
      expect(sameCell(step.nextCell, [1, 1])).toBe(false)
      robot = { ...robot, cell: step.nextCell, target: step.nextTarget }
      visited.push(step.nextCell)
      path.push(step.nextCell)
    }

    // Ticks 2..8: HQ cut — robot autonomously navigates through gap [2, 3] to unvisited drop [4, 1]
    for (let tick = 2; tick < 9; tick += 1) {
      if (sameCell(robot.cell, [4, 1])) {
        break
      }
      const step = mobility.chooseNextStep({
        robot,
        map,
        hqOnline: false,
        hqWaypoint: [1, 3],
        blockedCells: [[1, 1]],
        visitedCells: visited,
        tick,
      })
      const manhattan =
        Math.abs(step.nextCell[0] - robot.cell[0]) +
        Math.abs(step.nextCell[1] - robot.cell[1])
      expect(manhattan).toBe(1)
      robot = { ...robot, cell: step.nextCell, target: step.nextTarget }
      visited.push(step.nextCell)
      path.push(step.nextCell)
    }

    expect(robot.cell).toEqual([4, 1])
    expect(mobility.canAccessDrop(robot, [4, 1])).toBe(true)
    // Verify exact deterministic route
    expect(path).toEqual([
      [0, 1],
      [0, 2],
      [1, 2],
      [1, 3],
      [2, 3],
      [3, 3],
      [3, 2],
      [3, 1],
      [4, 1],
    ])
  })
})
