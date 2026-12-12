import { describe, expect, it } from 'vitest'
import {
  MAX_RECEIPT_AGE_TICKS,
  ROBOT_IDS,
  sameCell,
  type Cell,
  type Control,
  type DecideFn,
  type Decision,
  type Engine,
  type Factory,
  type Frame,
  type Policy,
  type Receipt,
  type RejectionEvent,
  type Robot,
  type Vote,
} from '../../src/contracts/index.ts'
import {
  ALL_CONDITIONS,
  ALL_TRACE_FIXTURES,
  CANONICAL_FIVE_REPORT_TRACE,
  EVALUATION_SEEDS,
  INSUFFICIENT_EVIDENCE_TRACE,
  SCENARIO_SCHEDULES,
  SHARED_ERROR_COUNTEREXAMPLE_TRACE,
  SINGLE_ORIGIN_ABSTENTION_TRACE,
  buildPairedScenarioMatrix,
  cloneReceipts,
  controlsForTick,
  isKnownRobotId,
  isReceiptFresh,
} from './fixtures.ts'
import {
  formatEvaluationSummary,
  runPairedEvaluation,
} from './paired-harness.ts'

// ---------------------------------------------------------------------------
// Dynamic Probes for Optional Live Modules (Before Integration)
// ---------------------------------------------------------------------------

async function probeLiveEngineFactory(): Promise<Factory | null> {
  const specifier = new URL('../../src/engine/index.ts', import.meta.url).href
  try {
    const mod = (await import(/* @vite-ignore */ specifier)) as {
      createEngine?: Factory
    }
    return typeof mod.createEngine === 'function' ? mod.createEngine : null
  } catch {
    return null
  }
}

async function probeLiveDecide(): Promise<DecideFn | null> {
  const specifier = new URL('../../src/consensus/index.ts', import.meta.url).href
  try {
    const mod = (await import(/* @vite-ignore */ specifier)) as {
      decide?: DecideFn
    }
    return typeof mod.decide === 'function' ? mod.decide : null
  } catch {
    return null
  }
}

const liveEngineFactory = await probeLiveEngineFactory()
const liveDecide = await probeLiveDecide()

// ---------------------------------------------------------------------------
// Contract Reference `decide` (Used Only to Verify Fixture Self-Consistency)
// ---------------------------------------------------------------------------

function contractReferenceDecide(
  receipts: Receipt[],
  cell: Cell,
  now: number,
  policy: Policy,
  currentRun?: string
): Decision {
  // Filter to current run, matching cell, and valid age 0..MAX_RECEIPT_AGE_TICKS
  const valid = receipts.filter((r) => {
    if (currentRun !== undefined && r.claim.run !== currentRun) {
      return false
    }
    if (!sameCell(r.claim.cell, cell)) {
      return false
    }
    const age = now - r.claim.tick
    return age >= 0 && age <= MAX_RECEIPT_AGE_TICKS
  })

  // Exclude conflicting votes at the exact same (origin, seq)
  const originSeqVotes = new Map<string, Set<Vote>>()
  for (const r of valid) {
    const key = `${r.claim.origin}#${r.claim.seq}`
    let votes = originSeqVotes.get(key)
    if (!votes) {
      votes = new Set()
      originSeqVotes.set(key, votes)
    }
    votes.add(r.claim.vote)
  }

  const nonConflicting = valid.filter((r) => {
    const votes = originSeqVotes.get(`${r.claim.origin}#${r.claim.seq}`)
    return votes !== undefined && votes.size === 1
  })

  // Keep latest report per bucket (sender or origin), tie-break equal tick by seq
  const latestByBucket = new Map<string, Receipt>()
  for (const r of nonConflicting) {
    const bucket = policy === 'sender' ? r.sender : r.claim.origin
    const existing = latestByBucket.get(bucket)
    if (
      !existing ||
      r.claim.tick > existing.claim.tick ||
      (r.claim.tick === existing.claim.tick && r.claim.seq > existing.claim.seq)
    ) {
      latestByBucket.set(bucket, r)
    }
  }

  let clear = 0
  let blocked = 0
  for (const r of latestByBucket.values()) {
    if (r.claim.vote === 'clear') {
      clear += 1
    } else {
      blocked += 1
    }
  }

  if (clear >= 2 && clear > blocked) {
    return { value: 'clear', clear, blocked }
  }
  if (blocked >= 2 && blocked > clear) {
    return { value: 'blocked', clear, blocked }
  }
  return { value: 'unknown', clear, blocked }
}

// ---------------------------------------------------------------------------
// Deterministic Contract-Compliant Mock Factory (For Harness Self-Tests)
// ---------------------------------------------------------------------------

interface MockFaultInjection {
  readonly leakOutOfRangeReceipt?: boolean
  readonly leakFutureTickReceipt?: boolean
  readonly leakForbiddenKey?: boolean
  readonly nonDeterministicReset?: boolean
  readonly neverAbstainOnOrigin?: boolean
}

function createMockEngineFactory(faults: MockFaultInjection = {}): Factory {
  let invocationCounter = 0

  return async (seed: number, policy: Policy): Promise<Engine> => {
    invocationCounter += 1
    const runInstanceId = invocationCounter
    const runId = `mock-run-${seed}-${policy}-${runInstanceId}`
    const size: Cell = [10, 8]
    const walls: Cell[] = [
      [3, 0],
      [3, 1],
      [3, 5],
    ]
    const drops: Cell[] = [[5, 3]]
    const targetCorridor: Cell = [4, 2]

    let tick = 0
    let hq = true
    let range = 4
    let faultA = false
    let pendingTamperA = false
    const disabled = new Set<string>()
    const visitedSet = new Set<string>()
    const rejections: RejectionEvent[] = []
    let wrong = 0
    let unresolved = 0
    let sent = 0
    let rejected = 0

    // Deterministic starting positions derived from seed
    const seedOffset = seed % 2
    const positions = new Map<string, Cell>([
      ['A', [1, 2 + seedOffset]],
      ['B', [2, 2 + seedOffset]],
      ['C', [3, 2 + seedOffset]],
      ['D', [5, 2 + seedOffset]],
      ['E', faults.leakOutOfRangeReceipt ? [9, 7] : [6, 2 + seedOffset]],
      ['F', [4, 3 + seedOffset]],
    ])

    const evidenceByRobot = new Map<string, Receipt[]>()
    for (const id of ROBOT_IDS) {
      evidenceByRobot.set(id, [])
      const startCell = positions.get(id)!
      visitedSet.add(`${startCell[0]},${startCell[1]}`)
    }

    function computeLinks(): [string, string][] {
      if (range === 0) {
        return []
      }
      const links: [string, string][] = []
      for (let i = 0; i < ROBOT_IDS.length; i += 1) {
        for (let j = i + 1; j < ROBOT_IDS.length; j += 1) {
          const idA = ROBOT_IDS[i]
          const idB = ROBOT_IDS[j]
          if (disabled.has(idA) || disabled.has(idB)) {
            continue
          }
          const ca = positions.get(idA)!
          const cb = positions.get(idB)!
          if (Math.hypot(ca[0] - cb[0], ca[1] - cb[1]) <= range) {
            links.push([idA, idB])
          }
        }
      }
      return links
    }

    function buildFrame(): Frame {
      const links = computeLinks()
      const robots: Robot[] = ROBOT_IDS.map((id) => {
        const cell = positions.get(id)!
        const active = !disabled.has(id)
        const evidence = cloneReceipts(evidenceByRobot.get(id) ?? [])
        let decision = contractReferenceDecide(evidence, targetCorridor, tick, policy, runId)
        if (faults.neverAbstainOnOrigin && policy === 'origin' && decision.value === 'unknown') {
          decision = { value: 'clear', clear: 2, blocked: 0 }
        }
        const robot: Robot = {
          id,
          cell: [cell[0], cell[1]],
          active,
          target: active ? [targetCorridor[0], targetCorridor[1]] : null,
          decision,
          evidence,
        }
        if (faults.leakForbiddenKey && id === 'F' && tick === 2) {
          ;(robot as unknown as Record<string, unknown>).groundTruth = 'clear'
        }
        return robot
      })

      return {
        tick,
        policy,
        hq,
        range,
        size: [size[0], size[1]],
        walls: walls.map((w) => [w[0], w[1]]),
        drops: drops.map((d) => [d[0], d[1]]),
        robots,
        links,
        metrics: {
          wrong,
          unresolved,
          visited: visitedSet.size,
          sent,
          rejected,
        },
        rejections: rejections.map((r) => ({ ...r })),
      }
    }

    return {
      snapshot(): Frame {
        return buildFrame()
      },
      async step(inputs: Control[]): Promise<Frame> {
        tick += 1
        for (const control of inputs) {
          switch (control.type) {
            case 'hq':
              hq = control.online
              break
            case 'range':
              range = control.cells
              break
            case 'fault':
              if (control.id === 'A') {
                faultA = control.on
              }
              break
            case 'disable':
              if (control.on) {
                disabled.add(control.id)
              } else {
                disabled.delete(control.id)
              }
              break
            case 'tamper':
              if (control.id === 'A') {
                pendingTamperA = true
              }
              break
            default:
              break
          }
        }

        const links = computeLinks()
        const linkedSet = new Set(links.map(([a, b]) => (a < b ? `${a}|${b}` : `${b}|${a}`)))
        const isLinked = (a: string, b: string): boolean =>
          linkedSet.has(a < b ? `${a}|${b}` : `${b}|${a}`)

        // Tick 2: A senses corridor (faulty if faultA is true), D senses clear
        if (tick === 2) {
          const voteA: Vote = faultA ? 'blocked' : 'clear'
          evidenceByRobot.get('A')!.push({
            sender: 'A',
            claim: { run: runId, origin: 'A', seq: 1, tick, cell: targetCorridor, vote: voteA },
          })
          evidenceByRobot.get('D')!.push({
            sender: 'D',
            claim: { run: runId, origin: 'D', seq: 1, tick, cell: targetCorridor, vote: 'clear' },
          })
          if (faults.leakFutureTickReceipt) {
            evidenceByRobot.get('F')!.push({
              sender: 'F',
              claim: {
                run: runId,
                origin: 'F',
                seq: 1,
                tick: tick + 5,
                cell: targetCorridor,
                vote: 'clear',
              },
            })
          }
        }

        // Tick 3: Relay A's report to B, C, and F if linked; D to F if linked
        if (tick === 3) {
          const claimA = evidenceByRobot.get('A')![0]?.claim
          const claimD = evidenceByRobot.get('D')![0]?.claim
          if (claimA) {
            for (const relay of ['B', 'C', 'F']) {
              if (isLinked('A', relay)) {
                if (pendingTamperA) {
                  pendingTamperA = false
                  rejected += 1
                  rejections.push({
                    tick,
                    sender: 'A',
                    recipient: relay,
                    reason: 'tampered_envelope',
                  })
                }
                evidenceByRobot.get(relay)!.push({ sender: 'A', claim: { ...claimA } })
                sent += 1
              }
            }
          }
          if (claimD && isLinked('D', 'F')) {
            evidenceByRobot.get('F')!.push({ sender: 'D', claim: { ...claimD } })
            sent += 1
          }
          if (faults.leakOutOfRangeReceipt) {
            // Force a receipt from E to F when range is small / unlinked
            positions.set('E', [9, 7])
            evidenceByRobot.get('F')!.push({
              sender: 'E',
              claim: { run: runId, origin: 'E', seq: 1, tick, cell: targetCorridor, vote: 'clear' },
            })
          }
        }

        // Tick 4: B and C relay A's claim to F if linked (creates 3-vs-1 before E arrives)
        if (tick === 4) {
          for (const relay of ['B', 'C']) {
            const relayed = evidenceByRobot.get(relay)![0]?.claim
            if (relayed && isLinked(relay, 'F')) {
              evidenceByRobot.get('F')!.push({ sender: relay, claim: { ...relayed } })
              sent += 1
            }
          }
        }

        // Tick 8: E independently reports clear and sends to F if linked
        if (tick === 8) {
          const claimE = {
            run: runId,
            origin: 'E',
            seq: 1,
            tick,
            cell: [targetCorridor[0], targetCorridor[1]] as Cell,
            vote: 'clear' as Vote,
          }
          evidenceByRobot.get('E')!.push({ sender: 'E', claim: claimE })
          if (isLinked('E', 'F')) {
            evidenceByRobot.get('F')!.push({ sender: 'E', claim: { ...claimE } })
            sent += 1
          }
        }

        // Deterministic movement step for F based on its current decision
        const fDecision = contractReferenceDecide(
          evidenceByRobot.get('F')!,
          targetCorridor,
          tick,
          policy,
          runId
        )
        const fCell = positions.get('F')!
        if (!disabled.has('F')) {
          if (tick === 6 && fDecision.value === 'blocked') {
            positions.set('F', [fCell[0], Math.min(size[1] - 1, fCell[1] + 1)])
          } else if (tick === 10 && fDecision.value === 'clear') {
            positions.set('F', [fCell[0], Math.max(0, fCell[1] - 1)])
          }
          if (faults.nonDeterministicReset && tick === 5 && runInstanceId > 2) {
            positions.set('F', [Math.min(size[0] - 1, fCell[0] + 1), fCell[1]])
          }
          const updatedF = positions.get('F')!
          visitedSet.add(`${updatedF[0]},${updatedF[1]}`)
        }

        // Score F at fixed decision ticks (ground truth for targetCorridor is 'clear')
        if (tick === 6 || tick === 10 || tick === 14) {
          if (fDecision.value === 'unknown') {
            unresolved += 1
          } else if (fDecision.value !== 'clear') {
            wrong += 1
          }
        }

        return buildFrame()
      },
    }
  }
}

// ---------------------------------------------------------------------------
// 1. Fixture & Schedule Invariant Tests
// ---------------------------------------------------------------------------

describe('Evaluation fixtures and schedules', () => {
  it('defines the canonical 5-report trace accurately', () => {
    expect(CANONICAL_FIVE_REPORT_TRACE.receipts).toHaveLength(5)
    const origins = CANONICAL_FIVE_REPORT_TRACE.receipts.map((r) => r.claim.origin)
    const senders = CANONICAL_FIVE_REPORT_TRACE.receipts.map((r) => r.sender)

    expect(senders).toEqual(['A', 'B', 'C', 'D', 'E'])
    expect(origins).toEqual(['A', 'A', 'A', 'D', 'E'])
    expect(CANONICAL_FIVE_REPORT_TRACE.groundTruth).toBe('clear')
    expect(CANONICAL_FIVE_REPORT_TRACE.expected.sender).toEqual({
      value: 'blocked',
      clear: 2,
      blocked: 3,
    })
    expect(CANONICAL_FIVE_REPORT_TRACE.expected.origin).toEqual({
      value: 'clear',
      clear: 2,
      blocked: 1,
    })
  })

  it('defines the shared-error counterexample and insufficient-evidence abstention traces', () => {
    expect(SHARED_ERROR_COUNTEREXAMPLE_TRACE.expected.sender.value).toBe('blocked')
    expect(SHARED_ERROR_COUNTEREXAMPLE_TRACE.expected.origin.value).toBe('blocked')
    expect(SHARED_ERROR_COUNTEREXAMPLE_TRACE.groundTruth).toBe('clear')

    expect(INSUFFICIENT_EVIDENCE_TRACE.expected.sender.value).toBe('blocked')
    expect(INSUFFICIENT_EVIDENCE_TRACE.expected.origin).toEqual({
      value: 'unknown',
      clear: 1,
      blocked: 1,
    })

    expect(SINGLE_ORIGIN_ABSTENTION_TRACE.expected.sender.value).toBe('blocked')
    expect(SINGLE_ORIGIN_ABSTENTION_TRACE.expected.origin).toEqual({
      value: 'unknown',
      clear: 0,
      blocked: 1,
    })
  })

  it('ensures all trace fixtures satisfy contract freshness, robot IDs, and reference decide rules', () => {
    for (const trace of ALL_TRACE_FIXTURES) {
      for (const receipt of trace.receipts) {
        expect(isKnownRobotId(receipt.sender)).toBe(true)
        expect(isKnownRobotId(receipt.claim.origin)).toBe(true)
        expect(isReceiptFresh(receipt.claim.tick, trace.now)).toBe(true)
      }

      const senderDecision = contractReferenceDecide(
        cloneReceipts(trace.receipts),
        trace.cell,
        trace.now,
        'sender',
        trace.run
      )
      const originDecision = contractReferenceDecide(
        cloneReceipts(trace.receipts),
        trace.cell,
        trace.now,
        'origin',
        trace.run
      )

      expect(senderDecision).toEqual(trace.expected.sender)
      expect(originDecision).toEqual(trace.expected.origin)
    }
  })

  it('defines paired scenario schedules for seeds 42–51 across all 5 conditions', () => {
    expect(EVALUATION_SEEDS).toEqual([42, 43, 44, 45, 46, 47, 48, 49, 50, 51])
    expect(ALL_CONDITIONS).toEqual([
      'clean',
      'outage-only',
      'fault-only',
      'combined',
      'tamper',
    ])

    const matrix = buildPairedScenarioMatrix()
    expect(matrix).toHaveLength(50)

    for (const condition of ALL_CONDITIONS) {
      const schedule = SCENARIO_SCHEDULES[condition]
      expect(schedule.totalTicks).toBeGreaterThan(0)
      expect(schedule.decisionTicks.length).toBeGreaterThan(0)
      for (const tick of schedule.decisionTicks) {
        expect(tick).toBeGreaterThanOrEqual(1)
        expect(tick).toBeLessThanOrEqual(schedule.totalTicks)
      }
      for (const event of schedule.events) {
        for (const control of event.controls) {
          if (control.type === 'range') {
            expect(Number.isFinite(control.cells) && control.cells >= 0).toBe(true)
          }
        }
      }
    }

    // Verify controlsForTick returns detached clones
    const a = controlsForTick(SCENARIO_SCHEDULES.combined, 1)
    const b = controlsForTick(SCENARIO_SCHEDULES.combined, 1)
    expect(a).toEqual(b)
    expect(a).not.toBe(b)
    expect(a[0]).not.toBe(b[0])
  })
})

// ---------------------------------------------------------------------------
// 2. Paired Harness Verification (Mock Factory + Defect Injection)
// ---------------------------------------------------------------------------

describe('Paired evaluation harness verification', () => {
  it('runs all 10 seeds × 5 conditions on a contract-compliant factory and verifies all invariants', async () => {
    const report = await runPairedEvaluation(createMockEngineFactory())

    expect(report.seeds).toEqual(EVALUATION_SEEDS)
    expect(report.conditions).toEqual(ALL_CONDITIONS)
    expect(report.totalPairedRuns).toBe(50)
    expect(report.reproducibility.passed).toBe(true)
    expect(report.reproducibility.seed).toBe(42)
    expect(report.knowledgeCheck.passed).toBe(true)
    expect(report.knowledgeCheck.violations).toEqual([])
    expect(report.originAbstention.passed).toBe(true)
    expect(report.originAbstention.count).toBeGreaterThan(0)
    expect(report.originAbstention.sampleWitness?.decision.value).toBe('unknown')

    // Wrong and unresolved are tracked separately
    expect(report.byCondition['fault-only'].sender.wrong).toBeGreaterThan(
      report.byCondition['fault-only'].origin.wrong
    )
    expect(report.byCondition.combined.origin.unresolved).toBeGreaterThan(0)
    expect(report.byCondition.tamper.sender.rejected).toBeGreaterThan(0)
    expect(report.byCondition.tamper.origin.rejected).toBeGreaterThan(0)

    const summary = formatEvaluationSummary(report)
    expect(summary).toContain('10 seeds × 5 conditions = 50 paired runs')
    expect(summary).toContain('[combined]')
    expect(summary).toContain('[tamper]')
  })

  it('catches unearned global knowledge (out-of-range receipt with no link or drop)', async () => {
    const leakyFactory = createMockEngineFactory({ leakOutOfRangeReceipt: true })
    await expect(
      runPairedEvaluation(leakyFactory, [42], { conditions: ['combined'] })
    ).rejects.toThrow(/unearned knowledge/i)
  })

  it('catches future-tick receipts and leaked ground-truth fields', async () => {
    const futureFactory = createMockEngineFactory({ leakFutureTickReceipt: true })
    await expect(
      runPairedEvaluation(futureFactory, [42], { conditions: ['clean'] })
    ).rejects.toThrow(/future or negative claim\.tick/i)

    const forbiddenKeyFactory = createMockEngineFactory({ leakForbiddenKey: true })
    await expect(
      runPairedEvaluation(forbiddenKeyFactory, [42], { conditions: ['clean'] })
    ).rejects.toThrow(/Forbidden key "groundTruth"/i)
  })

  it('catches reset reproducibility failures on seed 42', async () => {
    const nonDetFactory = createMockEngineFactory({ nonDeterministicReset: true })
    await expect(
      runPairedEvaluation(nonDetFactory, [42], { conditions: ['combined'] })
    ).rejects.toThrow(/Reset reproducibility failed/i)
  })

  it('catches an engine where origin policy never abstains', async () => {
    const forcedFactory = createMockEngineFactory({ neverAbstainOnOrigin: true })
    await expect(
      runPairedEvaluation(forcedFactory, [42], { conditions: ['combined'] })
    ).rejects.toThrow(/Origin abstention assertion failed/i)
  })
})

// ---------------------------------------------------------------------------
// 3. Automatic Live Integration Probes (Run Automatically Once Integrated)
// ---------------------------------------------------------------------------

describe('Live module integration probes', () => {
  it.skipIf(!liveDecide)(
    'exercises all contract trace fixtures against live src/consensus/index.ts decide()',
    () => {
      for (const trace of ALL_TRACE_FIXTURES) {
        const senderDecision = liveDecide!(
          cloneReceipts(trace.receipts),
          trace.cell,
          trace.now,
          'sender',
          trace.run
        )
        const originDecision = liveDecide!(
          cloneReceipts(trace.receipts),
          trace.cell,
          trace.now,
          'origin',
          trace.run
        )
        expect(senderDecision).toEqual(trace.expected.sender)
        expect(originDecision).toEqual(trace.expected.origin)
      }
    }
  )

  it.skipIf(!liveEngineFactory)(
    'runs full paired evaluation (seeds 42–51 × 5 conditions) against live src/engine/index.ts',
    async () => {
      const report = await runPairedEvaluation(liveEngineFactory!, [...EVALUATION_SEEDS])
      expect(report.totalPairedRuns).toBe(50)
      expect(report.reproducibility.passed).toBe(true)
      expect(report.knowledgeCheck.passed).toBe(true)
      expect(report.originAbstention.passed).toBe(true)
      expect(report.byCondition.tamper.sender.rejected).toBeGreaterThan(0)
      expect(report.byCondition.tamper.origin.rejected).toBeGreaterThan(0)
      console.info(formatEvaluationSummary(report))
    }
  )
})
