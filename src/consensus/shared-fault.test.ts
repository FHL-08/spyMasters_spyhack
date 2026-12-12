import { describe, expect, it } from 'vitest'
import type { Control, Frame, Policy, Robot } from '../contracts/index.ts'
import { createEngine } from '../engine/index.ts'

const SEED = 42
const FIRST_DECISION_TICK = 2
const SECOND_DECISION_TICK = 6
const TOTAL_TICKS = 6

async function runSharedFaultScenario(
  policy: Policy,
  hqOnline: boolean
): Promise<Frame[]> {
  const engine = await createEngine(SEED, policy)
  const frames: Frame[] = [engine.snapshot()]

  const tickOneControls: Control[] = [
    { type: 'hq', online: hqOnline },
    { type: 'fault', id: 'A', on: true },
    { type: 'fault', id: 'D', on: true },
  ]

  for (let tick = 1; tick <= TOTAL_TICKS; tick += 1) {
    frames.push(await engine.step(tick === 1 ? tickOneControls : []))
  }

  return frames
}

function getRobotF(frame: Frame): Robot {
  const robot = frame.robots.find((candidate) => candidate.id === 'F')
  if (robot === undefined) {
    throw new Error(`Robot F missing at tick ${frame.tick}`)
  }
  return robot
}

function distinctOriginsByVote(robot: Robot, vote: 'clear' | 'blocked'): string[] {
  return [
    ...new Set(
      robot.evidence
        .filter((receipt) => receipt.claim.vote === vote)
        .map((receipt) => receipt.claim.origin)
    ),
  ].sort()
}

describe('shared-fault honest limitation (two independent faulty origins A and D)', () => {
  for (const hqOnline of [false, true]) {
    const hqLabel = hqOnline ? 'HQ on' : 'HQ off'

    it(`causes origin policy to also decide blocked when A and D share a sensor fault (${hqLabel})`, async () => {
      const senderFrames = await runSharedFaultScenario('sender', hqOnline)
      const originFrames = await runSharedFaultScenario('origin', hqOnline)

      // Tick 2 (first scheduled decision tick):
      // F has received validly signed 'blocked' claims from two distinct origins (A and D)
      // plus relays of A via B and C; E's 'clear' claim has not yet reached F.
      const senderAtTick2 = senderFrames[FIRST_DECISION_TICK]
      const originAtTick2 = originFrames[FIRST_DECISION_TICK]
      const fSenderAtTick2 = getRobotF(senderAtTick2)
      const fOriginAtTick2 = getRobotF(originAtTick2)

      expect(senderAtTick2.tick).toBe(FIRST_DECISION_TICK)
      expect(originAtTick2.tick).toBe(FIRST_DECISION_TICK)
      expect(senderAtTick2.hq).toBe(hqOnline)
      expect(originAtTick2.hq).toBe(hqOnline)

      expect(distinctOriginsByVote(fOriginAtTick2, 'blocked')).toEqual(['A', 'D'])
      expect(fSenderAtTick2.decision).toEqual({ value: 'blocked', clear: 0, blocked: 4 })
      expect(fOriginAtTick2.decision).toEqual({ value: 'blocked', clear: 0, blocked: 2 })
      expect(senderAtTick2.metrics.wrong).toBe(1)
      expect(originAtTick2.metrics.wrong).toBe(1)
      expect(senderAtTick2.metrics.rejected).toBe(0)
      expect(originAtTick2.metrics.rejected).toBe(0)

      // Tick 6 (second scheduled decision tick, after E's signed 'clear' claim arrives):
      // Even with E's verified 'clear' report in local evidence, two cryptographically
      // distinct origins (A and D) signed 'blocked' while only E signed 'clear', so
      // origin-based deduplication still wrongly decides 'blocked' (2 blocked vs 1 clear).
      const senderAtTick6 = senderFrames[SECOND_DECISION_TICK]
      const originAtTick6 = originFrames[SECOND_DECISION_TICK]
      const fSenderAtTick6 = getRobotF(senderAtTick6)
      const fOriginAtTick6 = getRobotF(originAtTick6)

      expect(senderAtTick6.tick).toBe(SECOND_DECISION_TICK)
      expect(originAtTick6.tick).toBe(SECOND_DECISION_TICK)
      expect(distinctOriginsByVote(fOriginAtTick6, 'blocked')).toEqual(['A', 'D'])
      expect(distinctOriginsByVote(fOriginAtTick6, 'clear')).toEqual(['E'])

      expect(fSenderAtTick6.decision).toEqual({ value: 'blocked', clear: 1, blocked: 2 })
      expect(fOriginAtTick6.decision).toEqual({ value: 'blocked', clear: 1, blocked: 2 })
      expect(senderAtTick6.metrics.wrong).toBeGreaterThanOrEqual(1)
      expect(originAtTick6.metrics.wrong).toBeGreaterThanOrEqual(1)
      expect(senderAtTick6.metrics.wrong).toBe(2)
      expect(originAtTick6.metrics.wrong).toBe(2)
      expect(senderAtTick6.metrics.rejected).toBe(0)
      expect(originAtTick6.metrics.rejected).toBe(0)
    })
  }
})
