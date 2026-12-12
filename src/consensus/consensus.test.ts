import { describe, expect, it } from 'vitest'
import { decide } from './index.ts'
import type { Cell, DecideFn, Policy, Receipt, Vote } from '../contracts/index.ts'

const TARGET_CELL: Cell = [3, 4]
const OTHER_CELL: Cell = [5, 6]
const RUN_ID = 'run-42'

function makeReceipt(overrides: {
  sender: string
  origin?: string
  run?: string
  seq?: number
  tick?: number
  cell?: Cell
  vote?: Vote
}): Receipt {
  return {
    sender: overrides.sender,
    claim: {
      run: overrides.run ?? RUN_ID,
      origin: overrides.origin ?? overrides.sender,
      seq: overrides.seq ?? 1,
      tick: overrides.tick ?? 10,
      cell: overrides.cell ?? TARGET_CELL,
      vote: overrides.vote ?? 'clear',
    },
  }
}

/** Deterministic Fisher-Yates shuffle using a linear congruential generator. */
function shuffleWithSeed<T>(items: readonly T[], seed: number): T[] {
  const copy = [...items]
  let state = seed >>> 0
  for (let i = copy.length - 1; i > 0; i -= 1) {
    state = (Math.imul(1664525, state) + 1013904223) >>> 0
    const j = state % (i + 1)
    const tmp = copy[i]
    copy[i] = copy[j]
    copy[j] = tmp
  }
  return copy
}

describe('decide (Neon 3 — Local Decision Logic)', () => {
  it('conforms to the canonical DecideFn signature', () => {
    const fn: DecideFn = decide
    expect(fn([], TARGET_CELL, 10, 'origin')).toEqual({
      value: 'unknown',
      clear: 0,
      blocked: 0,
    })
  })

  describe('5-report showcase scenario', () => {
    const showcaseReceipts: Receipt[] = [
      // A originates a faulty 'blocked' report; B and C relay A's claim
      makeReceipt({ sender: 'A', origin: 'A', seq: 1, tick: 10, vote: 'blocked' }),
      makeReceipt({ sender: 'B', origin: 'A', seq: 1, tick: 10, vote: 'blocked' }),
      makeReceipt({ sender: 'C', origin: 'A', seq: 1, tick: 10, vote: 'blocked' }),
      // D and E independently observe and report 'clear'
      makeReceipt({ sender: 'D', origin: 'D', seq: 1, tick: 10, vote: 'clear' }),
      makeReceipt({ sender: 'E', origin: 'E', seq: 1, tick: 10, vote: 'clear' }),
    ]

    it('counts relayed copies as separate votes under sender policy (2 clear vs 3 blocked -> blocked)', () => {
      expect(decide(showcaseReceipts, TARGET_CELL, 12, 'sender', RUN_ID)).toEqual({
        value: 'blocked',
        clear: 2,
        blocked: 3,
      })
    })

    it('deduplicates relayed copies by origin under origin policy (2 clear vs 1 blocked -> clear)', () => {
      expect(decide(showcaseReceipts, TARGET_CELL, 12, 'origin', RUN_ID)).toEqual({
        value: 'clear',
        clear: 2,
        blocked: 1,
      })
    })
  })

  describe('reordering invariance', () => {
    const complexReceipts: Receipt[] = [
      makeReceipt({ sender: 'A', origin: 'A', seq: 1, tick: 8, vote: 'blocked' }),
      makeReceipt({ sender: 'B', origin: 'A', seq: 1, tick: 8, vote: 'blocked' }),
      makeReceipt({ sender: 'C', origin: 'A', seq: 2, tick: 12, vote: 'clear' }),
      makeReceipt({ sender: 'D', origin: 'D', seq: 1, tick: 12, vote: 'clear' }),
      makeReceipt({ sender: 'D', origin: 'D', seq: 2, tick: 12, vote: 'blocked' }),
      makeReceipt({ sender: 'E', origin: 'E', seq: 1, tick: 11, vote: 'clear' }),
      // Equivocated claim from F at seq 1 (should be excluded regardless of order)
      makeReceipt({ sender: 'F', origin: 'F', seq: 1, tick: 12, vote: 'blocked' }),
      makeReceipt({ sender: 'E', origin: 'F', seq: 1, tick: 12, vote: 'clear' }),
    ]

    for (const policy of ['sender', 'origin'] as const satisfies readonly Policy[]) {
      it(`produces identical decisions across shuffled permutations under ${policy} policy`, () => {
        const baseline = decide(complexReceipts, TARGET_CELL, 15, policy, RUN_ID)
        for (let seed = 1; seed <= 25; seed += 1) {
          const permuted = shuffleWithSeed(complexReceipts, seed)
          expect(decide(permuted, TARGET_CELL, 15, policy, RUN_ID)).toEqual(baseline)
        }
      })
    }
  })

  describe('duplicates', () => {
    it('does not double-count identical repeated receipts under either policy', () => {
      const single = makeReceipt({ sender: 'A', origin: 'A', seq: 1, tick: 10, vote: 'clear' })
      const duplicated = [single, single, { ...single, claim: { ...single.claim } }]

      expect(decide(duplicated, TARGET_CELL, 10, 'sender', RUN_ID)).toEqual({
        value: 'unknown',
        clear: 1,
        blocked: 0,
      })
      expect(decide(duplicated, TARGET_CELL, 10, 'origin', RUN_ID)).toEqual({
        value: 'unknown',
        clear: 1,
        blocked: 0,
      })
    })
  })

  describe('ties and minimum support threshold', () => {
    it('returns unknown on a 2-2 tie', () => {
      const receipts = [
        makeReceipt({ sender: 'A', origin: 'A', vote: 'clear' }),
        makeReceipt({ sender: 'B', origin: 'B', vote: 'clear' }),
        makeReceipt({ sender: 'C', origin: 'C', vote: 'blocked' }),
        makeReceipt({ sender: 'D', origin: 'D', vote: 'blocked' }),
      ]
      expect(decide(receipts, TARGET_CELL, 10, 'origin', RUN_ID)).toEqual({
        value: 'unknown',
        clear: 2,
        blocked: 2,
      })
    })

    it('returns unknown on 1-0 and 0-1 because fewer than 2 supporting votes exist', () => {
      expect(
        decide([makeReceipt({ sender: 'A', vote: 'clear' })], TARGET_CELL, 10, 'origin', RUN_ID)
      ).toEqual({
        value: 'unknown',
        clear: 1,
        blocked: 0,
      })

      expect(
        decide([makeReceipt({ sender: 'A', vote: 'blocked' })], TARGET_CELL, 10, 'origin', RUN_ID)
      ).toEqual({
        value: 'unknown',
        clear: 0,
        blocked: 1,
      })
    })

    it('decides clear or blocked when at least 2 supporting votes form a strict majority', () => {
      const twoClear = [
        makeReceipt({ sender: 'A', vote: 'clear' }),
        makeReceipt({ sender: 'B', vote: 'clear' }),
      ]
      expect(decide(twoClear, TARGET_CELL, 10, 'origin', RUN_ID)).toEqual({
        value: 'clear',
        clear: 2,
        blocked: 0,
      })

      const twoBlocked = [
        makeReceipt({ sender: 'A', vote: 'blocked' }),
        makeReceipt({ sender: 'B', vote: 'blocked' }),
      ]
      expect(decide(twoBlocked, TARGET_CELL, 10, 'origin', RUN_ID)).toEqual({
        value: 'blocked',
        clear: 0,
        blocked: 2,
      })
    })
  })

  describe('expiry boundaries (0 <= now - claim.tick <= 20)', () => {
    const now = 50

    it('accepts age 0 (claim.tick === now) and age 20 (now - claim.tick === 20)', () => {
      const receipts = [
        makeReceipt({ sender: 'A', tick: 50, vote: 'clear' }), // age 0
        makeReceipt({ sender: 'B', tick: 30, vote: 'clear' }), // age 20
      ]
      expect(decide(receipts, TARGET_CELL, now, 'origin', RUN_ID)).toEqual({
        value: 'clear',
        clear: 2,
        blocked: 0,
      })
    })

    it('rejects age 21 (stale) and age -1 (future)', () => {
      const receipts = [
        makeReceipt({ sender: 'A', tick: 29, vote: 'clear' }), // age 21 (stale)
        makeReceipt({ sender: 'B', tick: 51, vote: 'clear' }), // age -1 (future)
        makeReceipt({ sender: 'C', tick: 50, vote: 'blocked' }), // age 0 (valid)
        makeReceipt({ sender: 'D', tick: 30, vote: 'blocked' }), // age 20 (valid)
      ]
      expect(decide(receipts, TARGET_CELL, now, 'origin', RUN_ID)).toEqual({
        value: 'blocked',
        clear: 0,
        blocked: 2,
      })
    })
  })

  describe('run and cell filtering', () => {
    it('filters to currentRun when provided and accepts all runs when omitted', () => {
      const receipts = [
        makeReceipt({ sender: 'A', run: 'run-1', vote: 'clear' }),
        makeReceipt({ sender: 'B', run: 'run-1', vote: 'clear' }),
        makeReceipt({ sender: 'C', run: 'run-2', vote: 'blocked' }),
        makeReceipt({ sender: 'D', run: 'run-2', vote: 'blocked' }),
        makeReceipt({ sender: 'E', run: 'run-2', vote: 'blocked' }),
      ]

      expect(decide(receipts, TARGET_CELL, 10, 'origin', 'run-1')).toEqual({
        value: 'clear',
        clear: 2,
        blocked: 0,
      })
      expect(decide(receipts, TARGET_CELL, 10, 'origin')).toEqual({
        value: 'blocked',
        clear: 2,
        blocked: 3,
      })
    })

    it('ignores receipts for other cells', () => {
      const receipts = [
        makeReceipt({ sender: 'A', cell: TARGET_CELL, vote: 'clear' }),
        makeReceipt({ sender: 'B', cell: OTHER_CELL, vote: 'clear' }),
        makeReceipt({ sender: 'C', cell: OTHER_CELL, vote: 'blocked' }),
      ]
      expect(decide(receipts, TARGET_CELL, 10, 'origin', RUN_ID)).toEqual({
        value: 'unknown',
        clear: 1,
        blocked: 0,
      })
    })
  })

  describe('equivocation / conflicting (run, origin, seq) exclusion', () => {
    it('excludes claims with conflicting votes at the same (run, origin, seq)', () => {
      const receipts = [
        // A equivocates on (run, A, seq=1): once 'blocked', once 'clear'
        makeReceipt({ sender: 'A', origin: 'A', seq: 1, tick: 10, vote: 'blocked' }),
        makeReceipt({ sender: 'B', origin: 'A', seq: 1, tick: 10, vote: 'clear' }),
        makeReceipt({ sender: 'C', origin: 'C', seq: 1, tick: 10, vote: 'clear' }),
        makeReceipt({ sender: 'D', origin: 'D', seq: 1, tick: 10, vote: 'clear' }),
      ]
      expect(decide(receipts, TARGET_CELL, 10, 'origin', RUN_ID)).toEqual({
        value: 'clear',
        clear: 2,
        blocked: 0,
      })
      expect(decide(receipts, TARGET_CELL, 10, 'sender', RUN_ID)).toEqual({
        value: 'clear',
        clear: 2,
        blocked: 0,
      })
    })

    it('excludes equivocated (run, origin, seq) detected across different cells before cell filtering', () => {
      const receipts = [
        // A uses seq=1 for TARGET_CELL and also for OTHER_CELL -> equivocation!
        makeReceipt({ sender: 'A', origin: 'A', seq: 1, tick: 10, cell: TARGET_CELL, vote: 'blocked' }),
        makeReceipt({ sender: 'B', origin: 'A', seq: 1, tick: 10, cell: OTHER_CELL, vote: 'blocked' }),
        makeReceipt({ sender: 'C', origin: 'C', seq: 1, tick: 10, cell: TARGET_CELL, vote: 'blocked' }),
      ]
      expect(decide(receipts, TARGET_CELL, 10, 'origin', RUN_ID)).toEqual({
        value: 'unknown',
        clear: 0,
        blocked: 1,
      })
    })

    it('excludes equivocated (run, origin, seq) with conflicting tick even if one receipt is stale', () => {
      const receipts = [
        makeReceipt({ sender: 'A', origin: 'A', seq: 1, tick: 50, vote: 'blocked' }),
        makeReceipt({ sender: 'B', origin: 'A', seq: 1, tick: 10, vote: 'blocked' }), // stale, but proves equivocation
        makeReceipt({ sender: 'C', origin: 'C', seq: 1, tick: 50, vote: 'blocked' }),
      ]
      expect(decide(receipts, TARGET_CELL, 50, 'origin', RUN_ID)).toEqual({
        value: 'unknown',
        clear: 0,
        blocked: 1,
      })
    })
  })

  describe('latest selection and tie-breaking', () => {
    it('prefers higher claim.tick over earlier claim.tick for the same voter', () => {
      const receipts = [
        makeReceipt({ sender: 'A', origin: 'A', seq: 1, tick: 5, vote: 'blocked' }),
        makeReceipt({ sender: 'A', origin: 'A', seq: 2, tick: 12, vote: 'clear' }),
        makeReceipt({ sender: 'B', origin: 'B', seq: 1, tick: 12, vote: 'clear' }),
      ]
      expect(decide(receipts, TARGET_CELL, 15, 'origin', RUN_ID)).toEqual({
        value: 'clear',
        clear: 2,
        blocked: 0,
      })
    })

    it('resolves equal claim.tick by higher claim.seq for the same origin', () => {
      const receipts = [
        makeReceipt({ sender: 'A', origin: 'A', seq: 1, tick: 10, vote: 'blocked' }),
        makeReceipt({ sender: 'A', origin: 'A', seq: 2, tick: 10, vote: 'clear' }),
        makeReceipt({ sender: 'B', origin: 'B', seq: 1, tick: 10, vote: 'clear' }),
      ]
      expect(decide(receipts, TARGET_CELL, 10, 'origin', RUN_ID)).toEqual({
        value: 'clear',
        clear: 2,
        blocked: 0,
      })
    })

    it('under sender policy, excludes a sender relaying contradictory votes from distinct origins at identical latest tick', () => {
      const receipts = [
        // Sender B relays both A (blocked) and D (clear) at tick 10 -> contradictory, B excluded
        makeReceipt({ sender: 'B', origin: 'A', seq: 1, tick: 10, vote: 'blocked' }),
        makeReceipt({ sender: 'B', origin: 'D', seq: 1, tick: 10, vote: 'clear' }),
        makeReceipt({ sender: 'C', origin: 'C', seq: 1, tick: 10, vote: 'clear' }),
      ]
      expect(decide(receipts, TARGET_CELL, 10, 'sender', RUN_ID)).toEqual({
        value: 'unknown',
        clear: 1,
        blocked: 0,
      })
      // Reversing receipt order yields the exact same result
      expect(decide([...receipts].reverse(), TARGET_CELL, 10, 'sender', RUN_ID)).toEqual({
        value: 'unknown',
        clear: 1,
        blocked: 0,
      })
    })

    it('under sender policy, counts a sender once when distinct origins relayed at identical latest tick agree', () => {
      const receipts = [
        makeReceipt({ sender: 'B', origin: 'A', seq: 1, tick: 10, vote: 'clear' }),
        makeReceipt({ sender: 'B', origin: 'D', seq: 1, tick: 10, vote: 'clear' }),
        makeReceipt({ sender: 'C', origin: 'C', seq: 1, tick: 10, vote: 'clear' }),
      ]
      expect(decide(receipts, TARGET_CELL, 10, 'sender', RUN_ID)).toEqual({
        value: 'clear',
        clear: 2,
        blocked: 0,
      })
    })
  })

  describe('shared-error counterexample (authenticity != physical truth)', () => {
    it('decides wrongly under origin policy when two distinct origins share the same faulty observation', () => {
      // Ground truth: TARGET_CELL is physically 'clear'.
      // Two distinct authenticated origins D and E suffer a common-mode fault
      // (e.g. shared environmental obstruction / smoke / calibration drift) and both sign 'blocked'.
      const groundTruth: Vote = 'clear'
      const receipts = [
        makeReceipt({ sender: 'D', origin: 'D', seq: 1, tick: 10, vote: 'blocked' }),
        makeReceipt({ sender: 'E', origin: 'E', seq: 1, tick: 10, vote: 'blocked' }),
      ]

      const decision = decide(receipts, TARGET_CELL, 10, 'origin', RUN_ID)
      expect(decision).toEqual({
        value: 'blocked',
        clear: 0,
        blocked: 2,
      })
      expect(decision.value).not.toBe(groundTruth)
    })
  })
})
