import {
  DEFAULT_SEED,
  MAX_RECEIPT_AGE_TICKS,
  ROBOT_IDS,
  type Cell,
  type Control,
  type Decision,
  type Policy,
  type Receipt,
  type Vote,
} from '../../src/contracts/index.ts'

// ---------------------------------------------------------------------------
// Constants & Seed Matrix
// ---------------------------------------------------------------------------

export const SHOWCASE_SEED = DEFAULT_SEED

/** Paired evaluation seeds 42–51 (10 seeds). */
export const EVALUATION_SEEDS: readonly number[] = [
  42, 43, 44, 45, 46, 47, 48, 49, 50, 51,
] as const

export const CANONICAL_RUN_ID = 'eval-run-42'
export const CANONICAL_CORRIDOR_CELL: Cell = [4, 2]
export const CANONICAL_NOW_TICK = 10

export const DEFAULT_TOTAL_TICKS = 36
export const FIXED_DECISION_TICKS: readonly number[] = [
  2, 6, 10, 14, 18, 22, 26, 30, 34,
] as const

// ---------------------------------------------------------------------------
// Identical-Trace Fixtures (Contract-Level)
// ---------------------------------------------------------------------------

export interface TraceFixture {
  readonly id: string
  readonly description: string
  readonly run: string
  readonly cell: Cell
  readonly now: number
  readonly groundTruth: Vote
  readonly receipts: readonly Receipt[]
  readonly expected: Readonly<Record<Policy, Decision>>
}

function makeReceipt(
  sender: string,
  origin: string,
  vote: Vote,
  tick: number,
  seq = 1,
  cell: Cell = CANONICAL_CORRIDOR_CELL,
  run: string = CANONICAL_RUN_ID
): Receipt {
  return {
    sender,
    claim: {
      run,
      origin,
      seq,
      tick,
      cell: [cell[0], cell[1]],
      vote,
    },
  }
}

/**
 * Canonical 5-report trace from PROJECT_SPEC.md:
 * - A reports that a clear corridor is blocked.
 * - B and C relay A's signed report (preserving origin = 'A').
 * - D and E independently report clear.
 * - Counting senders yields 3 blocked vs 2 clear (wrong).
 * - Counting origins yields 1 blocked vs 2 clear (correct).
 */
export const CANONICAL_FIVE_REPORT_TRACE: TraceFixture = {
  id: 'canonical-five-report',
  description:
    'A reports blocked, B and C relay A, D and E independently report clear on a clear corridor.',
  run: CANONICAL_RUN_ID,
  cell: CANONICAL_CORRIDOR_CELL,
  now: CANONICAL_NOW_TICK,
  groundTruth: 'clear',
  receipts: [
    makeReceipt('A', 'A', 'blocked', 8, 1),
    makeReceipt('B', 'A', 'blocked', 8, 1),
    makeReceipt('C', 'A', 'blocked', 8, 1),
    makeReceipt('D', 'D', 'clear', 9, 1),
    makeReceipt('E', 'E', 'clear', 9, 1),
  ],
  expected: {
    sender: { value: 'blocked', clear: 2, blocked: 3 },
    origin: { value: 'clear', clear: 2, blocked: 1 },
  },
}

/**
 * Shared-error counterexample:
 * - Two distinct authorised origins (A and B) share a correlated faulty reading ('blocked').
 * - Only one independent origin (D) reports 'clear'.
 * - Both sender and origin policies return 'blocked' (wrong), demonstrating that
 *   origin-deduplication protects against relay amplification, not correlated sensor faults.
 */
export const SHARED_ERROR_COUNTEREXAMPLE_TRACE: TraceFixture = {
  id: 'shared-error-counterexample',
  description:
    'Two distinct origins (A, B) share a faulty blocked reading against one clear origin (D).',
  run: CANONICAL_RUN_ID,
  cell: CANONICAL_CORRIDOR_CELL,
  now: CANONICAL_NOW_TICK,
  groundTruth: 'clear',
  receipts: [
    makeReceipt('A', 'A', 'blocked', 8, 1),
    makeReceipt('B', 'B', 'blocked', 8, 1),
    makeReceipt('D', 'D', 'clear', 9, 1),
  ],
  expected: {
    sender: { value: 'blocked', clear: 1, blocked: 2 },
    origin: { value: 'blocked', clear: 1, blocked: 2 },
  },
}

/**
 * Insufficient-evidence / abstention trace (tie after deduplication):
 * - A reports blocked, B and C relay A's report, and only D reports clear.
 * - Sender policy decides 'blocked' (3 vs 1).
 * - Origin policy sees 1 blocked (A) vs 1 clear (D) and abstains ('unknown').
 */
export const INSUFFICIENT_EVIDENCE_TRACE: TraceFixture = {
  id: 'insufficient-evidence-abstention',
  description:
    'A relayed by B and C against single independent D; origin policy abstains (unknown).',
  run: CANONICAL_RUN_ID,
  cell: CANONICAL_CORRIDOR_CELL,
  now: CANONICAL_NOW_TICK,
  groundTruth: 'clear',
  receipts: [
    makeReceipt('A', 'A', 'blocked', 8, 1),
    makeReceipt('B', 'A', 'blocked', 8, 1),
    makeReceipt('C', 'A', 'blocked', 8, 1),
    makeReceipt('D', 'D', 'clear', 9, 1),
  ],
  expected: {
    sender: { value: 'blocked', clear: 1, blocked: 3 },
    origin: { value: 'unknown', clear: 1, blocked: 1 },
  },
}

/**
 * Single-origin relay abstention trace:
 * - Only A reports blocked, relayed by B and C, with no second independent origin.
 * - Sender policy decides 'blocked' (3 vs 0).
 * - Origin policy has only 1 supporting origin (< 2 minimum) and abstains ('unknown').
 */
export const SINGLE_ORIGIN_ABSTENTION_TRACE: TraceFixture = {
  id: 'single-origin-relay-abstention',
  description:
    'Only A reports blocked (relayed by B and C); origin policy lacks 2 independent origins and returns unknown.',
  run: CANONICAL_RUN_ID,
  cell: CANONICAL_CORRIDOR_CELL,
  now: CANONICAL_NOW_TICK,
  groundTruth: 'clear',
  receipts: [
    makeReceipt('A', 'A', 'blocked', 8, 1),
    makeReceipt('B', 'A', 'blocked', 8, 1),
    makeReceipt('C', 'A', 'blocked', 8, 1),
  ],
  expected: {
    sender: { value: 'blocked', clear: 0, blocked: 3 },
    origin: { value: 'unknown', clear: 0, blocked: 1 },
  },
}

export const ALL_TRACE_FIXTURES: readonly TraceFixture[] = [
  CANONICAL_FIVE_REPORT_TRACE,
  SHARED_ERROR_COUNTEREXAMPLE_TRACE,
  INSUFFICIENT_EVIDENCE_TRACE,
  SINGLE_ORIGIN_ABSTENTION_TRACE,
] as const

export function cloneReceipts(receipts: readonly Receipt[]): Receipt[] {
  return receipts.map((r) => ({
    sender: r.sender,
    claim: {
      run: r.claim.run,
      origin: r.claim.origin,
      seq: r.claim.seq,
      tick: r.claim.tick,
      cell: [r.claim.cell[0], r.claim.cell[1]],
      vote: r.claim.vote,
    },
  }))
}

export function isReceiptFresh(claimTick: number, now: number): boolean {
  const age = now - claimTick
  return age >= 0 && age <= MAX_RECEIPT_AGE_TICKS
}

export function isKnownRobotId(id: string): boolean {
  return (ROBOT_IDS as readonly string[]).includes(id)
}

// ---------------------------------------------------------------------------
// Paired Scenario Schedules (5 Conditions × Seeds 42–51)
// ---------------------------------------------------------------------------

export type ConditionId =
  | 'clean'
  | 'outage-only'
  | 'fault-only'
  | 'combined'
  | 'tamper'

export const ALL_CONDITIONS: readonly ConditionId[] = [
  'clean',
  'outage-only',
  'fault-only',
  'combined',
  'tamper',
] as const

export interface ScheduledControl {
  readonly tick: number
  readonly controls: readonly Control[]
}

export interface ScenarioSchedule {
  readonly condition: ConditionId
  readonly description: string
  readonly totalTicks: number
  readonly decisionTicks: readonly number[]
  readonly events: readonly ScheduledControl[]
}

export const SCENARIO_SCHEDULES: Readonly<Record<ConditionId, ScenarioSchedule>> = {
  clean: {
    condition: 'clean',
    description: 'HQ online throughout, no sensor fault, default radio range.',
    totalTicks: DEFAULT_TOTAL_TICKS,
    decisionTicks: FIXED_DECISION_TICKS,
    events: [{ tick: 1, controls: [{ type: 'hq', online: true }] }],
  },
  'outage-only': {
    condition: 'outage-only',
    description: 'HQ cut at tick 4 with no sensor faults.',
    totalTicks: DEFAULT_TOTAL_TICKS,
    decisionTicks: FIXED_DECISION_TICKS,
    events: [
      { tick: 1, controls: [{ type: 'hq', online: true }] },
      { tick: 4, controls: [{ type: 'hq', online: false }] },
    ],
  },
  'fault-only': {
    condition: 'fault-only',
    description: 'HQ remains online while robot A has an active sensor fault from tick 1.',
    totalTicks: DEFAULT_TOTAL_TICKS,
    decisionTicks: FIXED_DECISION_TICKS,
    events: [
      {
        tick: 1,
        controls: [
          { type: 'hq', online: true },
          { type: 'fault', id: 'A', on: true },
        ],
      },
    ],
  },
  combined: {
    condition: 'combined',
    description:
      'Faulty sensor on A from tick 1, HQ cut at tick 4, radio range narrowed at tick 6 and temporarily partitioned (range 0) at tick 12–15 before local range resumes.',
    totalTicks: DEFAULT_TOTAL_TICKS,
    decisionTicks: FIXED_DECISION_TICKS,
    events: [
      {
        tick: 1,
        controls: [
          { type: 'hq', online: true },
          { type: 'fault', id: 'A', on: true },
        ],
      },
      { tick: 4, controls: [{ type: 'hq', online: false }] },
      { tick: 6, controls: [{ type: 'range', cells: 3 }] },
      { tick: 12, controls: [{ type: 'range', cells: 0 }] },
      { tick: 16, controls: [{ type: 'range', cells: 3 }] },
    ],
  },
  tamper: {
    condition: 'tamper',
    description:
      'Faulty sensor on A and one-shot ciphertext tamper on A at tick 1, with HQ cut at tick 4.',
    totalTicks: DEFAULT_TOTAL_TICKS,
    decisionTicks: FIXED_DECISION_TICKS,
    events: [
      {
        tick: 1,
        controls: [
          { type: 'hq', online: true },
          { type: 'fault', id: 'A', on: true },
          { type: 'tamper', id: 'A' },
        ],
      },
      { tick: 4, controls: [{ type: 'hq', online: false }] },
    ],
  },
}

/** Return a freshly cloned Control[] for the given tick so two engines cannot share mutable objects. */
export function controlsForTick(schedule: ScenarioSchedule, tick: number): Control[] {
  const result: Control[] = []
  for (const event of schedule.events) {
    if (event.tick === tick) {
      for (const control of event.controls) {
        result.push({ ...control })
      }
    }
  }
  return result
}

export interface PairedScenarioSpec {
  readonly seed: number
  readonly condition: ConditionId
  readonly schedule: ScenarioSchedule
}

export function buildPairedScenarioMatrix(
  seeds: readonly number[] = EVALUATION_SEEDS,
  conditions: readonly ConditionId[] = ALL_CONDITIONS
): PairedScenarioSpec[] {
  const specs: PairedScenarioSpec[] = []
  for (const condition of conditions) {
    const schedule = SCENARIO_SCHEDULES[condition]
    for (const seed of seeds) {
      specs.push({ seed, condition, schedule })
    }
  }
  return specs
}
