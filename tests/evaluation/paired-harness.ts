import {
  cellKey,
  sameCell,
  type Cell,
  type Control,
  type Decision,
  type Engine,
  type Factory,
  type Frame,
  type Policy,
  type Receipt,
  type Robot,
} from '../../src/contracts/index.ts'
import {
  ALL_CONDITIONS,
  EVALUATION_SEEDS,
  SCENARIO_SCHEDULES,
  SHOWCASE_SEED,
  controlsForTick,
  type ConditionId,
  type ScenarioSchedule,
} from './fixtures.ts'

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

const RANGE_EPSILON = 1e-9
const NORMALIZED_RUN_TOKEN = '<run>'

const FORBIDDEN_LEAK_KEYS: readonly string[] = [
  'groundTruth',
  'truth',
  'globalTruth',
  'mapTruth',
  'globalState',
  'secretKey',
  'privateKey',
] as const

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface FixedTickSample {
  readonly tick: number
  readonly wrong: number
  readonly unresolved: number
  readonly visited: number
  readonly sent: number
  readonly rejected: number
  readonly activeRobots: number
  readonly decidedRobots: number
  readonly unknownRobots: number
}

export interface PolicyRunSummary {
  readonly policy: Policy
  readonly seed: number
  readonly condition: ConditionId
  readonly finalMetrics: Frame['metrics']
  readonly fixedTickSamples: readonly FixedTickSample[]
  readonly totalFixedTickDecided: number
  readonly totalFixedTickUnknown: number
  readonly originAbstentionTicks: readonly number[]
  readonly finalRobotCells: Readonly<Record<string, Cell>>
}

export interface PairedScenarioResult {
  readonly seed: number
  readonly condition: ConditionId
  readonly sender: PolicyRunSummary
  readonly origin: PolicyRunSummary
  readonly pathsDiverged: boolean
  readonly delta: {
    readonly wrong: number
    readonly unresolved: number
    readonly visited: number
    readonly sent: number
    readonly rejected: number
  }
}

export interface ConditionAggregate {
  readonly condition: ConditionId
  readonly seedCount: number
  readonly decisionPointDenominator: number
  readonly sender: {
    readonly wrong: number
    readonly unresolved: number
    readonly visited: number
    readonly sent: number
    readonly rejected: number
    readonly fixedTickDecided: number
    readonly fixedTickUnknown: number
  }
  readonly origin: {
    readonly wrong: number
    readonly unresolved: number
    readonly visited: number
    readonly sent: number
    readonly rejected: number
    readonly fixedTickDecided: number
    readonly fixedTickUnknown: number
  }
  readonly divergedRuns: number
}

export interface AbstentionWitness {
  readonly condition: ConditionId
  readonly seed: number
  readonly tick: number
  readonly robotId: string
  readonly decision: Decision
}

export interface PairedEvaluationOptions {
  readonly conditions?: readonly ConditionId[]
  readonly reproducibilitySeed?: number
  readonly reproducibilityCondition?: ConditionId
}

export interface PairedEvaluationReport {
  readonly seeds: readonly number[]
  readonly conditions: readonly ConditionId[]
  readonly totalPairedRuns: number
  readonly runs: readonly PairedScenarioResult[]
  readonly byCondition: Readonly<Record<ConditionId, ConditionAggregate>>
  readonly reproducibility: {
    readonly seed: number
    readonly condition: ConditionId
    readonly passed: boolean
    readonly framesCheckedPerPolicy: number
  }
  readonly knowledgeCheck: {
    readonly passed: boolean
    readonly framesChecked: number
    readonly violations: readonly string[]
  }
  readonly originAbstention: {
    readonly passed: boolean
    readonly count: number
    readonly sampleWitness: AbstentionWitness | null
  }
}

// ---------------------------------------------------------------------------
// Causal Knowledge & Frame Invariant Verification
// ---------------------------------------------------------------------------

export interface CausalKnowledgeTracker {
  observedRunId: string | null
  /** Undirected pair key "A|B" -> latest tick <= currentTick when they were directly linked */
  readonly latestLinkTick: Map<string, number>
  /** Drop cellKey -> map of robotId -> sorted ticks when that robot visited that drop */
  readonly dropVisits: Map<string, Map<string, number[]>>
}

export function createCausalKnowledgeTracker(): CausalKnowledgeTracker {
  return {
    observedRunId: null,
    latestLinkTick: new Map(),
    dropVisits: new Map(),
  }
}

function pairKey(a: string, b: string): string {
  return a < b ? `${a}|${b}` : `${b}|${a}`
}

function euclideanDistance(a: Cell, b: Cell): number {
  const dx = a[0] - b[0]
  const dy = a[1] - b[1]
  return Math.hypot(dx, dy)
}

function isInsideGrid(cell: Cell, size: Cell): boolean {
  return (
    Number.isInteger(cell[0]) &&
    Number.isInteger(cell[1]) &&
    cell[0] >= 0 &&
    cell[1] >= 0 &&
    cell[0] < size[0] &&
    cell[1] < size[1]
  )
}

function findForbiddenKeys(value: unknown, path: string, out: string[]): void {
  if (typeof value !== 'object' || value === null) {
    return
  }
  for (const key of Object.keys(value as Record<string, unknown>)) {
    if (FORBIDDEN_LEAK_KEYS.includes(key)) {
      out.push(`Forbidden key "${key}" leaked at ${path}`)
    }
  }
}

function recordCausalState(frame: Frame, tracker: CausalKnowledgeTracker): void {
  const dropSet = new Set(frame.drops.map((d) => cellKey(d)))

  for (const [a, b] of frame.links) {
    tracker.latestLinkTick.set(pairKey(a, b), frame.tick)
  }

  for (const robot of frame.robots) {
    const rKey = cellKey(robot.cell)
    if (dropSet.has(rKey)) {
      let visitors = tracker.dropVisits.get(rKey)
      if (!visitors) {
        visitors = new Map()
        tracker.dropVisits.set(rKey, visitors)
      }
      let ticks = visitors.get(robot.id)
      if (!ticks) {
        ticks = []
        visitors.set(robot.id, ticks)
      }
      ticks.push(frame.tick)
    }
  }
}

function hasCausalDeliveryPath(
  receiverId: string,
  senderId: string,
  claimTick: number,
  currentTick: number,
  tracker: CausalKnowledgeTracker
): boolean {
  if (receiverId === senderId) {
    return true
  }

  // Delivery (step 3) can occur before movement (step 5) using positions from tick - 1.
  const minCausalTick = Math.max(0, claimTick - 1)

  const latestLink = tracker.latestLinkTick.get(pairKey(receiverId, senderId))
  if (latestLink !== undefined && latestLink >= minCausalTick && latestLink <= currentTick) {
    return true
  }

  for (const visitors of tracker.dropVisits.values()) {
    const senderTicks = visitors.get(senderId)
    const receiverTicks = visitors.get(receiverId)
    if (!senderTicks || !receiverTicks) {
      continue
    }
    const earliestValidDeposit = senderTicks.find((t) => t >= minCausalTick)
    if (earliestValidDeposit === undefined) {
      continue
    }
    const hasCollection = receiverTicks.some(
      (t) => t >= earliestValidDeposit && t <= currentTick
    )
    if (hasCollection) {
      return true
    }
  }

  return false
}

function validateReceipt(
  receipt: Receipt,
  robot: Robot,
  frame: Frame,
  robotIds: ReadonlySet<string>,
  tracker: CausalKnowledgeTracker,
  violations: string[]
): void {
  const prefix = `[tick=${frame.tick} policy=${frame.policy} robot=${robot.id}]`
  findForbiddenKeys(receipt, `${prefix}.receipt`, violations)
  findForbiddenKeys(receipt.claim, `${prefix}.claim`, violations)

  if (typeof receipt.sender !== 'string' || !robotIds.has(receipt.sender)) {
    violations.push(`${prefix} invalid receipt sender "${String(receipt.sender)}"`)
    return
  }

  const { claim } = receipt
  if (typeof claim.run !== 'string' || claim.run.length === 0) {
    violations.push(`${prefix} empty or invalid claim.run`)
  } else if (tracker.observedRunId === null) {
    tracker.observedRunId = claim.run
  } else if (tracker.observedRunId !== claim.run) {
    violations.push(
      `${prefix} cross-run leak: expected run "${tracker.observedRunId}", got "${claim.run}"`
    )
  }

  if (typeof claim.origin !== 'string' || !robotIds.has(claim.origin)) {
    violations.push(`${prefix} invalid claim.origin "${String(claim.origin)}"`)
  }

  if (!Number.isInteger(claim.seq) || claim.seq < 0) {
    violations.push(`${prefix} invalid claim.seq ${String(claim.seq)}`)
  }

  if (!Number.isInteger(claim.tick) || claim.tick < 0 || claim.tick > frame.tick) {
    violations.push(
      `${prefix} future or negative claim.tick ${String(claim.tick)} at frame tick ${frame.tick}`
    )
  }

  if (!isInsideGrid(claim.cell, frame.size)) {
    violations.push(
      `${prefix} claim.cell [${claim.cell[0]},${claim.cell[1]}] out of bounds [${frame.size[0]},${frame.size[1]}]`
    )
  }

  if (claim.vote !== 'clear' && claim.vote !== 'blocked') {
    violations.push(`${prefix} invalid claim.vote "${String(claim.vote)}"`)
  }

  if (!hasCausalDeliveryPath(robot.id, receipt.sender, claim.tick, frame.tick, tracker)) {
    violations.push(
      `${prefix} unearned knowledge: receipt from sender "${receipt.sender}" (claim.tick=${claim.tick}) with no causal radio link or shared drop visit`
    )
  }
}

export function verifyFrameInvariants(
  frame: Frame,
  prevFrame: Frame | null,
  expectedPolicy: Policy,
  tracker: CausalKnowledgeTracker
): string[] {
  const violations: string[] = []
  const prefix = `[tick=${frame.tick} policy=${expectedPolicy}]`

  if (frame.policy !== expectedPolicy) {
    violations.push(`${prefix} policy mismatch: expected "${expectedPolicy}", got "${frame.policy}"`)
  }

  if (prevFrame === null) {
    if (frame.tick !== 0) {
      violations.push(`${prefix} initial snapshot tick must be 0, got ${frame.tick}`)
    }
  } else if (frame.tick !== prevFrame.tick + 1) {
    violations.push(
      `${prefix} non-monotonic tick: expected ${prevFrame.tick + 1}, got ${frame.tick}`
    )
  }

  if (!Number.isFinite(frame.range) || frame.range < 0) {
    violations.push(`${prefix} invalid range ${String(frame.range)}`)
  }

  if (frame.range === 0 && frame.links.length > 0) {
    violations.push(`${prefix} links non-empty (${frame.links.length}) while range is 0`)
  }

  const wallSet = new Set(frame.walls.map((w) => cellKey(w)))
  const robotMap = new Map<string, Robot>()
  const robotIds = new Set<string>()

  for (const robot of frame.robots) {
    robotMap.set(robot.id, robot)
    robotIds.add(robot.id)
    findForbiddenKeys(robot, `${prefix}.robot(${robot.id})`, violations)

    if (!isInsideGrid(robot.cell, frame.size)) {
      violations.push(`${prefix} robot ${robot.id} out of bounds`)
    }
    if (wallSet.has(cellKey(robot.cell))) {
      violations.push(`${prefix} robot ${robot.id} is standing on a wall cell`)
    }
  }

  for (const [a, b] of frame.links) {
    const ra = robotMap.get(a)
    const rb = robotMap.get(b)
    if (!ra || !rb) {
      violations.push(`${prefix} link references unknown robot [${a}, ${b}]`)
      continue
    }
    if (!ra.active || !rb.active) {
      violations.push(`${prefix} link connects disabled robot [${a}, ${b}]`)
    }
    const dist = euclideanDistance(ra.cell, rb.cell)
    if (dist > frame.range + RANGE_EPSILON) {
      violations.push(
        `${prefix} link [${a}, ${b}] distance ${dist.toFixed(3)} exceeds range ${frame.range}`
      )
    }
  }

  if (prevFrame !== null) {
    const prevMap = new Map(prevFrame.robots.map((r) => [r.id, r]))
    for (const robot of frame.robots) {
      const prev = prevMap.get(robot.id)
      if (prev && !prev.active && !robot.active && !sameCell(prev.cell, robot.cell)) {
        violations.push(`${prefix} disabled robot ${robot.id} moved`)
      }
    }
  }

  recordCausalState(frame, tracker)

  for (const robot of frame.robots) {
    for (const receipt of robot.evidence) {
      validateReceipt(receipt, robot, frame, robotIds, tracker, violations)
    }
  }

  return violations
}

// ---------------------------------------------------------------------------
// Normalization for Reset Reproducibility
// ---------------------------------------------------------------------------

/**
 * Strip non-semantic per-session run identifiers from claims so two independent runs
 * of the same seed can be compared semantically regardless of random run UUIDs.
 */
export function normalizeFrameForReproducibility(frame: Frame): Frame {
  return {
    tick: frame.tick,
    policy: frame.policy,
    hq: frame.hq,
    range: frame.range,
    size: [frame.size[0], frame.size[1]],
    walls: frame.walls.map((w) => [w[0], w[1]]),
    drops: frame.drops.map((d) => [d[0], d[1]]),
    links: frame.links.map(([a, b]) => [a, b]),
    metrics: { ...frame.metrics },
    ...(frame.rejections !== undefined
      ? { rejections: frame.rejections.map((r) => ({ ...r })) }
      : {}),
    robots: frame.robots.map((r) => ({
      id: r.id,
      cell: [r.cell[0], r.cell[1]],
      active: r.active,
      target: r.target ? [r.target[0], r.target[1]] : null,
      decision: { ...r.decision },
      evidence: r.evidence.map((e) => ({
        sender: e.sender,
        claim: {
          run: NORMALIZED_RUN_TOKEN,
          origin: e.claim.origin,
          seq: e.claim.seq,
          tick: e.claim.tick,
          cell: [e.claim.cell[0], e.claim.cell[1]],
          vote: e.claim.vote,
        },
      })),
    })),
  }
}

// ---------------------------------------------------------------------------
// Single Paired Scenario Runner
// ---------------------------------------------------------------------------

interface SinglePolicyTrace {
  readonly summary: PolicyRunSummary
  readonly frames: readonly Frame[]
  readonly violations: readonly string[]
  readonly abstentions: readonly AbstentionWitness[]
}

async function runSinglePolicy(
  engine: Engine,
  policy: Policy,
  seed: number,
  schedule: ScenarioSchedule
): Promise<SinglePolicyTrace> {
  const decisionTickSet = new Set(schedule.decisionTicks)
  const tracker = createCausalKnowledgeTracker()
  const frames: Frame[] = []
  const violations: string[] = []
  const samples: FixedTickSample[] = []
  const abstentions: AbstentionWitness[] = []
  const abstentionTickSet = new Set<number>()

  const initial = engine.snapshot()
  frames.push(initial)
  violations.push(...verifyFrameInvariants(initial, null, policy, tracker))

  let prev = initial
  let totalFixedTickDecided = 0
  let totalFixedTickUnknown = 0

  for (let tick = 1; tick <= schedule.totalTicks; tick += 1) {
    const controls: Control[] = controlsForTick(schedule, tick)
    const frame = await engine.step(controls)
    frames.push(frame)
    violations.push(...verifyFrameInvariants(frame, prev, policy, tracker))

    for (const robot of frame.robots) {
      if (robot.active && robot.decision.value === 'unknown') {
        abstentionTickSet.add(tick)
        abstentions.push({
          condition: schedule.condition,
          seed,
          tick,
          robotId: robot.id,
          decision: { ...robot.decision },
        })
      }
    }

    if (decisionTickSet.has(tick)) {
      let activeRobots = 0
      let decidedRobots = 0
      let unknownRobots = 0
      for (const robot of frame.robots) {
        if (!robot.active) {
          continue
        }
        activeRobots += 1
        if (robot.decision.value === 'unknown') {
          unknownRobots += 1
        } else {
          decidedRobots += 1
        }
      }
      totalFixedTickDecided += decidedRobots
      totalFixedTickUnknown += unknownRobots
      samples.push({
        tick,
        wrong: frame.metrics.wrong,
        unresolved: frame.metrics.unresolved,
        visited: frame.metrics.visited,
        sent: frame.metrics.sent,
        rejected: frame.metrics.rejected,
        activeRobots,
        decidedRobots,
        unknownRobots,
      })
    }

    prev = frame
  }

  const finalRobotCells: Record<string, Cell> = {}
  for (const robot of prev.robots) {
    finalRobotCells[robot.id] = [robot.cell[0], robot.cell[1]]
  }

  return {
    summary: {
      policy,
      seed,
      condition: schedule.condition,
      finalMetrics: { ...prev.metrics },
      fixedTickSamples: samples,
      totalFixedTickDecided,
      totalFixedTickUnknown,
      originAbstentionTicks: [...abstentionTickSet].sort((a, b) => a - b),
      finalRobotCells,
    },
    frames,
    violations,
    abstentions,
  }
}

function didPathsDiverge(senderFrames: readonly Frame[], originFrames: readonly Frame[]): boolean {
  const len = Math.min(senderFrames.length, originFrames.length)
  for (let i = 0; i < len; i += 1) {
    const sRobots = senderFrames[i].robots
    const oRobots = originFrames[i].robots
    if (sRobots.length !== oRobots.length) {
      return true
    }
    for (let j = 0; j < sRobots.length; j += 1) {
      if (!sameCell(sRobots[j].cell, oRobots[j].cell)) {
        return true
      }
    }
  }
  return false
}

export async function runSinglePairedScenario(
  factory: Factory,
  seed: number,
  schedule: ScenarioSchedule
): Promise<{
  readonly result: PairedScenarioResult
  readonly senderFrames: readonly Frame[]
  readonly originFrames: readonly Frame[]
  readonly violations: readonly string[]
  readonly originAbstentions: readonly AbstentionWitness[]
}> {
  const [senderEngine, originEngine] = await Promise.all([
    factory(seed, 'sender'),
    factory(seed, 'origin'),
  ])

  const [senderTrace, originTrace] = await Promise.all([
    runSinglePolicy(senderEngine, 'sender', seed, schedule),
    runSinglePolicy(originEngine, 'origin', seed, schedule),
  ])

  const result: PairedScenarioResult = {
    seed,
    condition: schedule.condition,
    sender: senderTrace.summary,
    origin: originTrace.summary,
    pathsDiverged: didPathsDiverge(senderTrace.frames, originTrace.frames),
    delta: {
      wrong: originTrace.summary.finalMetrics.wrong - senderTrace.summary.finalMetrics.wrong,
      unresolved:
        originTrace.summary.finalMetrics.unresolved - senderTrace.summary.finalMetrics.unresolved,
      visited: originTrace.summary.finalMetrics.visited - senderTrace.summary.finalMetrics.visited,
      sent: originTrace.summary.finalMetrics.sent - senderTrace.summary.finalMetrics.sent,
      rejected:
        originTrace.summary.finalMetrics.rejected - senderTrace.summary.finalMetrics.rejected,
    },
  }

  return {
    result,
    senderFrames: senderTrace.frames,
    originFrames: originTrace.frames,
    violations: [...senderTrace.violations, ...originTrace.violations],
    originAbstentions: originTrace.abstentions,
  }
}

// ---------------------------------------------------------------------------
// Full Paired Evaluation Harness
// ---------------------------------------------------------------------------

function createEmptyAggregate(condition: ConditionId): ConditionAggregate {
  return {
    condition,
    seedCount: 0,
    decisionPointDenominator: 0,
    sender: {
      wrong: 0,
      unresolved: 0,
      visited: 0,
      sent: 0,
      rejected: 0,
      fixedTickDecided: 0,
      fixedTickUnknown: 0,
    },
    origin: {
      wrong: 0,
      unresolved: 0,
      visited: 0,
      sent: 0,
      rejected: 0,
      fixedTickDecided: 0,
      fixedTickUnknown: 0,
    },
    divergedRuns: 0,
  }
}

function compareNormalizedFrames(a: readonly Frame[], b: readonly Frame[]): string | null {
  if (a.length !== b.length) {
    return `frame count mismatch: ${a.length} vs ${b.length}`
  }
  for (let i = 0; i < a.length; i += 1) {
    const left = JSON.stringify(normalizeFrameForReproducibility(a[i]))
    const right = JSON.stringify(normalizeFrameForReproducibility(b[i]))
    if (left !== right) {
      return `frame mismatch at tick ${a[i].tick}`
    }
  }
  return null
}

/**
 * Execute the full paired evaluation across the provided seeds (default 42–51)
 * and all 5 conditions ('clean', 'outage-only', 'fault-only', 'combined', 'tamper').
 *
 * Asserts:
 * 1. No unearned global knowledge / frame invariant violations on any frame.
 * 2. Reset reproducibility on the showcase seed (42 by default) for both policies.
 * 3. At least one condition/tick where the 'origin' policy abstains ('unknown').
 */
export async function runPairedEvaluation(
  factory: Factory,
  seeds: number[] = [...EVALUATION_SEEDS],
  options: PairedEvaluationOptions = {}
): Promise<PairedEvaluationReport> {
  if (seeds.length === 0) {
    throw new Error('runPairedEvaluation requires at least one seed.')
  }

  const conditions = options.conditions ?? ALL_CONDITIONS
  const reproSeed =
    options.reproducibilitySeed ?? (seeds.includes(SHOWCASE_SEED) ? SHOWCASE_SEED : seeds[0])
  const reproCondition =
    options.reproducibilityCondition ??
    (conditions.includes('combined') ? 'combined' : conditions[0])

  const runs: PairedScenarioResult[] = []
  const allViolations: string[] = []
  const allOriginAbstentions: AbstentionWitness[] = []
  let framesChecked = 0

  let cachedReproSenderFrames: readonly Frame[] | null = null
  let cachedReproOriginFrames: readonly Frame[] | null = null

  const byConditionMutable: Record<ConditionId, ConditionAggregate> = {
    clean: createEmptyAggregate('clean'),
    'outage-only': createEmptyAggregate('outage-only'),
    'fault-only': createEmptyAggregate('fault-only'),
    combined: createEmptyAggregate('combined'),
    tamper: createEmptyAggregate('tamper'),
  }

  for (const condition of conditions) {
    const schedule = SCENARIO_SCHEDULES[condition]

    for (const seed of seeds) {
      const agg = byConditionMutable[condition]
      const outcome = await runSinglePairedScenario(factory, seed, schedule)
      runs.push(outcome.result)
      framesChecked += outcome.senderFrames.length + outcome.originFrames.length
      allViolations.push(...outcome.violations)
      allOriginAbstentions.push(...outcome.originAbstentions)

      if (seed === reproSeed && condition === reproCondition) {
        cachedReproSenderFrames = outcome.senderFrames
        cachedReproOriginFrames = outcome.originFrames
      }

      byConditionMutable[condition] = {
        condition,
        seedCount: agg.seedCount + 1,
        decisionPointDenominator:
          agg.decisionPointDenominator + schedule.decisionTicks.length,
        sender: {
          wrong: agg.sender.wrong + outcome.result.sender.finalMetrics.wrong,
          unresolved: agg.sender.unresolved + outcome.result.sender.finalMetrics.unresolved,
          visited: agg.sender.visited + outcome.result.sender.finalMetrics.visited,
          sent: agg.sender.sent + outcome.result.sender.finalMetrics.sent,
          rejected: agg.sender.rejected + outcome.result.sender.finalMetrics.rejected,
          fixedTickDecided:
            agg.sender.fixedTickDecided + outcome.result.sender.totalFixedTickDecided,
          fixedTickUnknown:
            agg.sender.fixedTickUnknown + outcome.result.sender.totalFixedTickUnknown,
        },
        origin: {
          wrong: agg.origin.wrong + outcome.result.origin.finalMetrics.wrong,
          unresolved: agg.origin.unresolved + outcome.result.origin.finalMetrics.unresolved,
          visited: agg.origin.visited + outcome.result.origin.finalMetrics.visited,
          sent: agg.origin.sent + outcome.result.origin.finalMetrics.sent,
          rejected: agg.origin.rejected + outcome.result.origin.finalMetrics.rejected,
          fixedTickDecided:
            agg.origin.fixedTickDecided + outcome.result.origin.totalFixedTickDecided,
          fixedTickUnknown:
            agg.origin.fixedTickUnknown + outcome.result.origin.totalFixedTickUnknown,
        },
        divergedRuns: agg.divergedRuns + (outcome.result.pathsDiverged ? 1 : 0),
      }
    }
  }

  // Assert 1: No unearned global knowledge / invariant violations
  if (allViolations.length > 0) {
    const preview = allViolations.slice(0, 5).join('\n  - ')
    throw new Error(
      `No-unearned-global-knowledge / frame invariant check failed (${allViolations.length} violation(s)):\n  - ${preview}`
    )
  }

  // Assert 2: Reset reproducibility (re-run reproSeed on reproCondition)
  const reproSchedule = SCENARIO_SCHEDULES[reproCondition]
  const baseline =
    cachedReproSenderFrames && cachedReproOriginFrames
      ? { senderFrames: cachedReproSenderFrames, originFrames: cachedReproOriginFrames }
      : await runSinglePairedScenario(factory, reproSeed, reproSchedule)

  const replay = await runSinglePairedScenario(factory, reproSeed, reproSchedule)
  const senderDiff = compareNormalizedFrames(baseline.senderFrames, replay.senderFrames)
  const originDiff = compareNormalizedFrames(baseline.originFrames, replay.originFrames)

  if (senderDiff !== null || originDiff !== null) {
    throw new Error(
      `Reset reproducibility failed for seed ${reproSeed} (${reproCondition}): ` +
        `sender=${senderDiff ?? 'ok'}, origin=${originDiff ?? 'ok'}`
    )
  }

  // Assert 3: At least one condition/tick where 'origin' policy abstains ('unknown')
  if (allOriginAbstentions.length === 0) {
    throw new Error(
      'Origin abstention assertion failed: expected at least one condition/tick where origin policy returns "unknown", but observed 0.'
    )
  }

  return {
    seeds: [...seeds],
    conditions: [...conditions],
    totalPairedRuns: runs.length,
    runs,
    byCondition: byConditionMutable,
    reproducibility: {
      seed: reproSeed,
      condition: reproCondition,
      passed: true,
      framesCheckedPerPolicy: replay.senderFrames.length,
    },
    knowledgeCheck: {
      passed: true,
      framesChecked,
      violations: [],
    },
    originAbstention: {
      passed: true,
      count: allOriginAbstentions.length,
      sampleWitness: allOriginAbstentions[0] ?? null,
    },
  }
}

export function formatEvaluationSummary(report: PairedEvaluationReport): string {
  const lines: string[] = [
    `Paired Evaluation Summary: ${report.seeds.length} seeds × ${report.conditions.length} conditions = ${report.totalPairedRuns} paired runs`,
    `Reproducibility (seed ${report.reproducibility.seed}, ${report.reproducibility.condition}): ${report.reproducibility.passed ? 'PASS' : 'FAIL'} (${report.reproducibility.framesCheckedPerPolicy} frames/policy)`,
    `No unearned knowledge: ${report.knowledgeCheck.passed ? 'PASS' : 'FAIL'} (${report.knowledgeCheck.framesChecked} frames checked)`,
    `Origin abstentions observed: ${report.originAbstention.count}`,
  ]

  for (const condition of report.conditions) {
    const agg = report.byCondition[condition]
    lines.push(
      `  [${condition}] seeds=${agg.seedCount} decisionTicks=${agg.decisionPointDenominator} | ` +
        `sender(wrong=${agg.sender.wrong}, unresolved=${agg.sender.unresolved}, visited=${agg.sender.visited}, sent=${agg.sender.sent}, rejected=${agg.sender.rejected}) | ` +
        `origin(wrong=${agg.origin.wrong}, unresolved=${agg.origin.unresolved}, visited=${agg.origin.visited}, sent=${agg.origin.sent}, rejected=${agg.origin.rejected}) | ` +
        `diverged=${agg.divergedRuns}/${agg.seedCount}`
    )
  }

  return lines.join('\n')
}
