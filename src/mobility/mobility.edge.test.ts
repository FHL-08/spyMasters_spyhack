import { describe, expect, it } from 'vitest'
import {
  sameCell,
  type Cell,
  type Control,
  type Frame,
  type Policy,
  type Robot,
} from '../contracts'
import { createEngine } from '../engine'

const SEED = 42
const CORRIDOR_CELL: Cell = [6, 5]
const POLICIES: readonly Policy[] = ['sender', 'origin']
const RANGE_EPSILON = 1e-9

function manhattan(a: Cell, b: Cell): number {
  return Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1])
}

function euclidean(a: Cell, b: Cell): number {
  return Math.hypot(a[0] - b[0], a[1] - b[1])
}

function getRobot(frame: Frame, id: string): Robot {
  const robot = frame.robots.find((r) => r.id === id)
  if (!robot) {
    throw new Error(`Robot ${id} not found in frame at tick ${frame.tick}`)
  }
  return robot
}

function isInBounds(cell: Cell, size: Cell): boolean {
  return cell[0] >= 0 && cell[0] < size[0] && cell[1] >= 0 && cell[1] < size[1]
}

function isWall(cell: Cell, walls: readonly Cell[]): boolean {
  return walls.some((wall) => sameCell(wall, cell))
}

function isDrop(cell: Cell, drops: readonly Cell[]): boolean {
  return drops.some((drop) => sameCell(drop, cell))
}

async function runScenario(
  policy: Policy,
  ticks: number,
  controlsByTick: Readonly<Record<number, Control[]>>
): Promise<Frame[]> {
  const engine = await createEngine(SEED, policy)
  const frames: Frame[] = [engine.snapshot()]
  for (let t = 1; t <= ticks; t += 1) {
    frames.push(await engine.step(controlsByTick[t] ?? []))
  }
  return frames
}

/**
 * Verifies physical movement bounds and local-only evidence acquisition between
 * consecutive frames (no unearned knowledge, no wall/bounds violations).
 */
function assertStepInvariants(prevFrame: Frame, currFrame: Frame): void {
  expect(currFrame.tick).toBe(prevFrame.tick + 1)
  expect(currFrame.metrics.rejected).toBe(0)

  for (const currRobot of currFrame.robots) {
    const prevRobot = getRobot(prevFrame, currRobot.id)

    // Physical movement bounds: valid 4-way step, in bounds, never on a wall
    expect(isInBounds(currRobot.cell, currFrame.size)).toBe(true)
    expect(isWall(currRobot.cell, currFrame.walls)).toBe(false)
    expect(manhattan(prevRobot.cell, currRobot.cell)).toBeLessThanOrEqual(1)

    if (!currRobot.active) {
      expect(currRobot.cell).toEqual(prevRobot.cell)
      expect(currRobot.evidence).toEqual(prevRobot.evidence)
      expect(currRobot.decision).toEqual(prevRobot.decision)
      continue
    }

    // Active robot without any evidence must defer with 'unknown'
    if (currRobot.evidence.length === 0) {
      expect(currRobot.decision).toEqual({ value: 'unknown', clear: 0, blocked: 0 })
    }

    // Every newly acquired receipt must come from local sensing, in-range active radio, or local drop visit
    expect(currRobot.evidence.length).toBeGreaterThanOrEqual(prevRobot.evidence.length)
    const newReceipts = currRobot.evidence.slice(prevRobot.evidence.length)

    for (const receipt of newReceipts) {
      expect(receipt.claim.run).toBe(`run-seed-${SEED}`)

      if (receipt.sender === currRobot.id) {
        expect(receipt.claim.origin).toBe(currRobot.id)
        expect(receipt.claim.cell).toEqual(CORRIDOR_CELL)
        expect(manhattan(prevRobot.cell, CORRIDOR_CELL)).toBeLessThanOrEqual(1)
        continue
      }

      const pickedUpAtDrop = isDrop(prevRobot.cell, currFrame.drops)
      const senderCurr = getRobot(currFrame, receipt.sender)
      const senderPrev = getRobot(prevFrame, receipt.sender)
      const receivedOverRadio =
        currFrame.range > 0 &&
        senderCurr.active &&
        euclidean(prevRobot.cell, senderPrev.cell) <= currFrame.range + RANGE_EPSILON

      expect(pickedUpAtDrop || receivedOverRadio).toBe(true)
    }
  }
}

describe('Operation Dead Drop headless mobility edge cases', () => {
  describe('Edge case 1: Radio range 0 (no neighbours) with HQ offline', () => {
    it.each(POLICIES)(
      'keeps zero links, defers without evidence, moves locally, and enforces zero remote radio under %s policy',
      async (policy) => {
        const totalTicks = 18
        const frames = await runScenario(policy, totalTicks, {
          1: [
            { type: 'range', cells: 0 },
            { type: 'hq', online: false },
            { type: 'fault', id: 'A', on: true },
          ],
        })

        const initialVisited = frames[0].metrics.visited
        let sawUnknownDeferral = false
        let sawNonDropForeignReceipt = false
        let sawLocalDropPickup = false

        for (let t = 1; t <= totalTicks; t += 1) {
          const prev = frames[t - 1]
          const curr = frames[t]

          expect(curr.range).toBe(0)
          expect(curr.hq).toBe(false)
          expect(curr.links).toEqual([])

          assertStepInvariants(prev, curr)

          for (const robot of curr.robots) {
            const prevRobot = getRobot(prev, robot.id)

            if (robot.decision.value === 'unknown') {
              sawUnknownDeferral = true
            }

            const newForeignReceipts = robot.evidence
              .slice(prevRobot.evidence.length)
              .filter((receipt) => receipt.sender !== robot.id)

            if (newForeignReceipts.length > 0) {
              if (isDrop(prevRobot.cell, curr.drops)) {
                sawLocalDropPickup = true
              } else {
                sawNonDropForeignReceipt = true
              }
            }
          }
        }

        // At tick 1, B, C, and F are away from [6,5] and not on a drop -> must defer ('unknown')
        for (const remoteId of ['B', 'C', 'F']) {
          const rAt1 = getRobot(frames[1], remoteId)
          expect(rAt1.evidence).toEqual([])
          expect(rAt1.decision).toEqual({ value: 'unknown', clear: 0, blocked: 0 })
        }

        expect(sawUnknownDeferral).toBe(true)
        expect(sawNonDropForeignReceipt).toBe(false)
        // Robots still move locally and explore the facility
        expect(frames[totalTicks].metrics.visited).toBeGreaterThan(initialVisited)
        // Dead drops remain the only way foreign claims can transfer when range is 0
        expect(sawLocalDropPickup).toBe(true)
      }
    )

    it('is deterministic across repeated range-0 runs for both policies', async () => {
      for (const policy of POLICIES) {
        const controls: Record<number, Control[]> = {
          1: [
            { type: 'range', cells: 0 },
            { type: 'hq', online: false },
          ],
        }
        const run1 = await runScenario(policy, 10, controls)
        const run2 = await runScenario(policy, 10, controls)
        expect(run1).toEqual(run2)
      }
    })
  })

  describe('Edge case 2: One disabled robot', () => {
    it.each(POLICIES)(
      'freezes disabled robot B (zero movement, zero links, zero relays) while remaining robots continue cleanly under %s policy',
      async (policy) => {
        const totalTicks = 16
        const frames = await runScenario(policy, totalTicks, {
          1: [
            { type: 'hq', online: false },
            { type: 'fault', id: 'A', on: true },
            { type: 'disable', id: 'B', on: true },
          ],
        })

        const bStartCell = getRobot(frames[0], 'B').cell
        const initialVisited = frames[0].metrics.visited
        let activeLinksObserved = false

        for (let t = 1; t <= totalTicks; t += 1) {
          const prev = frames[t - 1]
          const curr = frames[t]

          assertStepInvariants(prev, curr)

          // Disabled robot B never moves, stays inactive, and never accumulates evidence
          const bCurr = getRobot(curr, 'B')
          expect(bCurr.active).toBe(false)
          expect(bCurr.cell).toEqual(bStartCell)
          expect(bCurr.evidence).toEqual([])
          expect(bCurr.decision).toEqual({ value: 'unknown', clear: 0, blocked: 0 })

          // B forms zero links on every tick
          for (const [left, right] of curr.links) {
            expect(left).not.toBe('B')
            expect(right).not.toBe('B')
          }
          if (curr.links.length > 0) {
            activeLinksObserved = true
          }

          // B relays nothing: no robot ever holds a receipt sent or originated by B
          for (const robot of curr.robots) {
            for (const receipt of robot.evidence) {
              expect(receipt.sender).not.toBe('B')
              expect(receipt.claim.origin).not.toBe('B')
            }
          }
        }

        expect(activeLinksObserved).toBe(true)
        expect(frames[totalTicks].metrics.visited).toBeGreaterThan(initialVisited)

        // Remaining robots moved away from their starting positions
        const movedActiveCount = frames[totalTicks].robots.filter(
          (r) => r.id !== 'B' && !sameCell(r.cell, getRobot(frames[0], r.id).cell)
        ).length
        expect(movedActiveCount).toBeGreaterThan(0)
      }
    )

    it.each(POLICIES)(
      'freezes disabled robot F without stale scoring and cleanly restores movement, links, and evidence on re-enable under %s policy',
      async (policy) => {
        const disableTick = 1
        const reenableTick = 9
        const totalTicks = 18

        const frames = await runScenario(policy, totalTicks, {
          [disableTick]: [
            { type: 'hq', online: false },
            { type: 'fault', id: 'A', on: true },
            { type: 'disable', id: 'F', on: true },
          ],
          [reenableTick]: [{ type: 'disable', id: 'F', on: false }],
        })

        const fStartCell = getRobot(frames[0], 'F').cell

        // Phase 1: F disabled (ticks 1..8)
        for (let t = disableTick; t < reenableTick; t += 1) {
          const prev = frames[t - 1]
          const curr = frames[t]

          assertStepInvariants(prev, curr)

          const fCurr = getRobot(curr, 'F')
          expect(fCurr.active).toBe(false)
          expect(fCurr.cell).toEqual(fStartCell)
          expect(fCurr.evidence).toEqual([])
          expect(fCurr.decision).toEqual({ value: 'unknown', clear: 0, blocked: 0 })

          // F forms zero links while disabled
          for (const [left, right] of curr.links) {
            expect(left).not.toBe('F')
            expect(right).not.toBe('F')
          }

          // F relays nothing while disabled
          for (const robot of curr.robots) {
            for (const receipt of robot.evidence) {
              expect(receipt.sender).not.toBe('F')
              expect(receipt.claim.origin).not.toBe('F')
            }
          }

          // Disabled F does not accumulate stale wrong/unresolved scoring on decision ticks (2, 6)
          expect(curr.metrics.wrong).toBe(0)
          expect(curr.metrics.unresolved).toBe(0)
        }

        // Phase 2: F re-enabled (ticks 9..18)
        let fMovedAfterReenable = false
        let fReceivedEvidenceAfterReenable = false
        let fFormedLinkAfterReenable = false

        for (let t = reenableTick; t <= totalTicks; t += 1) {
          const prev = frames[t - 1]
          const curr = frames[t]

          assertStepInvariants(prev, curr)

          const fCurr = getRobot(curr, 'F')
          expect(fCurr.active).toBe(true)

          if (!sameCell(fCurr.cell, fStartCell)) {
            fMovedAfterReenable = true
          }
          if (fCurr.evidence.length > 0) {
            fReceivedEvidenceAfterReenable = true
          }
          if (curr.links.some(([left, right]) => left === 'F' || right === 'F')) {
            fFormedLinkAfterReenable = true
          }
        }

        expect(fMovedAfterReenable).toBe(true)
        expect(fReceivedEvidenceAfterReenable).toBe(true)
        expect(fFormedLinkAfterReenable).toBe(true)
      }
    )

    it.each(POLICIES)(
      'supports mid-run disable and re-enable of robot B cleanly under %s policy',
      async (policy) => {
        const disableTick = 4
        const reenableTick = 10
        const totalTicks = 16

        const frames = await runScenario(policy, totalTicks, {
          1: [{ type: 'hq', online: false }],
          [disableTick]: [{ type: 'disable', id: 'B', on: true }],
          [reenableTick]: [{ type: 'disable', id: 'B', on: false }],
        })

        const bCellAtDisable = getRobot(frames[disableTick - 1], 'B').cell
        const bEvidenceCountAtDisable = getRobot(frames[disableTick - 1], 'B').evidence.length

        for (let t = 1; t <= totalTicks; t += 1) {
          const prev = frames[t - 1]
          const curr = frames[t]
          assertStepInvariants(prev, curr)

          const bCurr = getRobot(curr, 'B')
          if (t >= disableTick && t < reenableTick) {
            expect(bCurr.active).toBe(false)
            expect(bCurr.cell).toEqual(bCellAtDisable)
            expect(bCurr.evidence.length).toBe(bEvidenceCountAtDisable)
            for (const [left, right] of curr.links) {
              expect(left).not.toBe('B')
              expect(right).not.toBe('B')
            }
          } else {
            expect(bCurr.active).toBe(true)
          }
        }

        // After re-enable, B resumes moving from its frozen cell
        const bMovedAfterReenable = frames
          .slice(reenableTick)
          .some((frame) => !sameCell(getRobot(frame, 'B').cell, bCellAtDisable))
        expect(bMovedAfterReenable).toBe(true)
      }
    )
  })
})
