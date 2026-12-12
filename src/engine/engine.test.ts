import { describe, expect, it } from 'vitest'
import { Control, Frame } from '../contracts'
import { createEngine } from './index'

async function runTicks(
  seed: number,
  policy: 'sender' | 'origin',
  ticks: number,
  controlsByTick: Record<number, Control[]> = {}
): Promise<Frame[]> {
  const engine = await createEngine(seed, policy)
  const frames: Frame[] = [engine.snapshot()]
  for (let t = 1; t <= ticks; t++) {
    frames.push(await engine.step(controlsByTick[t] ?? []))
  }
  return frames
}

describe('Operation Dead Drop integrated engine', () => {
  it('reproduces the seed 42 5-report case under HQ loss: sender blocked 3-2 vs origin clear 2-1', async () => {
    const controls: Record<number, Control[]> = {
      1: [
        { type: 'hq', online: false },
        { type: 'fault', id: 'A', on: true },
      ],
    }

    const senderFrames = await runTicks(42, 'sender', 6, controls)
    const originFrames = await runTicks(42, 'origin', 6, controls)

    // At tick 2, F (at drop [4,5]) has received A, B, C carrying A's blocked report and D, E reporting clear
    const senderAt2 = senderFrames[2]
    const originAt2 = originFrames[2]

    expect(senderAt2.hq).toBe(false)
    expect(originAt2.hq).toBe(false)

    const fSender = senderAt2.robots.find((r) => r.id === 'F')!
    const fOrigin = originAt2.robots.find((r) => r.id === 'F')!

    expect(fSender.decision).toEqual({ value: 'blocked', clear: 2, blocked: 3 })
    expect(fOrigin.decision).toEqual({ value: 'clear', clear: 2, blocked: 1 })
    expect(senderAt2.metrics.wrong).toBeGreaterThan(originAt2.metrics.wrong)
    expect(senderAt2.metrics.sent).toBeGreaterThan(0)
    expect(senderAt2.metrics.rejected).toBe(0)
  })

  it('turns away north at tick 2 under sender while proceeding east toward [6,5] under origin on seed 42', async () => {
    const controls: Record<number, Control[]> = {
      1: [{ type: 'fault', id: 'A', on: true }],
      4: [{ type: 'hq', online: false }],
    }
    const senderFrames = await runTicks(42, 'sender', 6, controls)
    const originFrames = await runTicks(42, 'origin', 6, controls)

    const fSenderAt2 = senderFrames[2].robots.find((r) => r.id === 'F')!
    const fOriginAt2 = originFrames[2].robots.find((r) => r.id === 'F')!
    expect(fSenderAt2.decision).toEqual({ value: 'blocked', clear: 2, blocked: 3 })
    expect(fOriginAt2.decision).toEqual({ value: 'clear', clear: 2, blocked: 1 })
    // Under sender, F detours north ([4,4]); under origin, F proceeds east ([5,5]) toward [6,5]
    expect(fSenderAt2.cell).not.toEqual(fOriginAt2.cell)
    expect(fSenderAt2.cell).toEqual([4, 4])
    expect(fOriginAt2.cell).toEqual([5, 5])
  })

  it('produces identical semantic frames on reset with the same seed', async () => {
    const controls: Record<number, Control[]> = {
      1: [{ type: 'hq', online: false }],
      3: [{ type: 'range', cells: 2.5 }],
    }
    const run1 = await runTicks(42, 'origin', 8, controls)
    const run2 = await runTicks(42, 'origin', 8, controls)
    expect(run1).toEqual(run2)
  })

  it('returns detached read-only snapshots that cannot mutate internal engine state', async () => {
    const engine = await createEngine(42, 'origin')
    const snap = engine.snapshot()
    snap.robots[0].cell[0] = 999
    snap.robots[0].active = false
    snap.metrics.wrong = 12345

    const fresh = engine.snapshot()
    expect(fresh.robots[0].cell[0]).not.toBe(999)
    expect(fresh.robots[0].active).toBe(true)
    expect(fresh.metrics.wrong).toBe(0)
  })

  it('disables radio at range 0 and stops disabled robots from moving or relaying', async () => {
    const engine = await createEngine(42, 'origin')
    const before = engine.snapshot()
    const robotAStart = [...before.robots.find((r) => r.id === 'A')!.cell]

    const f1 = await engine.step([
      { type: 'range', cells: 0 },
      { type: 'disable', id: 'A', on: true },
    ])
    expect(f1.range).toBe(0)
    expect(f1.links).toEqual([])
    const robotA = f1.robots.find((r) => r.id === 'A')!
    expect(robotA.active).toBe(false)
    expect(robotA.cell).toEqual(robotAStart)
  })

  it('serializes overlapping step() calls identically to sequential awaits (B1 regression)', async () => {
    const controls: Control[] = [
      { type: 'hq', online: false },
      { type: 'fault', id: 'A', on: true },
    ]

    const seqEngine = await createEngine(42, 'sender')
    const seq1 = await seqEngine.step(controls)
    const seq2 = await seqEngine.step([])
    const seq3 = await seqEngine.step([])

    const concEngine = await createEngine(42, 'sender')
    const [c1, c2, c3] = await Promise.all([
      concEngine.step(controls),
      concEngine.step([]),
      concEngine.step([]),
    ])

    expect([c1, c2, c3]).toEqual([seq1, seq2, seq3])
    expect([c1.tick, c2.tick, c3.tick]).toEqual([1, 2, 3])
    expect(c3.metrics.rejected).toBe(0)
  })

  it('does not accumulate stale wrong/unresolved counts while F is disabled and only scores on scheduled decision ticks', async () => {
    const engine = await createEngine(42, 'sender')
    const decisionTicks = new Set([2, 6, 10, 14, 18, 22, 26, 30, 34])
    let prevTotal = 0
    let wrongAtTick3 = 0

    for (let t = 1; t <= 12; t++) {
      const inputs: Control[] =
        t === 1
          ? [
              { type: 'hq', online: false },
              { type: 'fault', id: 'A', on: true },
            ]
          : t === 3
            ? [{ type: 'disable', id: 'F', on: true }]
            : []
      const frame = await engine.step(inputs)
      const total = frame.metrics.wrong + frame.metrics.unresolved
      if (!decisionTicks.has(t)) {
        expect(total).toBe(prevTotal)
      }
      if (t === 3) {
        wrongAtTick3 = frame.metrics.wrong
      }
      if (t > 3) {
        expect(frame.metrics.wrong).toBe(wrongAtTick3)
      }
      prevTotal = total
    }
  })

  it('rejects one-shot tamper control as tampered_envelope, preserves untampered decisions, and is reproducible', async () => {
    const policies: Array<'sender' | 'origin'> = ['sender', 'origin']

    for (const policy of policies) {
      const untampered = await runTicks(42, policy, 6, {
        1: [
          { type: 'hq', online: false },
          { type: 'fault', id: 'A', on: true },
        ],
      })
      const tamperedRun1 = await runTicks(42, policy, 6, {
        1: [
          { type: 'hq', online: false },
          { type: 'fault', id: 'A', on: true },
          { type: 'tamper', id: 'A' },
        ],
      })
      const tamperedRun2 = await runTicks(42, policy, 6, {
        1: [
          { type: 'hq', online: false },
          { type: 'fault', id: 'A', on: true },
          { type: 'tamper', id: 'A' },
        ],
      })

      // Same seed + tamper produces identical frames
      expect(tamperedRun1).toEqual(tamperedRun2)

      // Rejected >= 1 with reason tampered_envelope and sender 'A'
      const finalTampered = tamperedRun1[tamperedRun1.length - 1]
      expect(finalTampered.metrics.rejected).toBeGreaterThanOrEqual(1)
      expect(finalTampered.rejections).toBeDefined()
      expect(finalTampered.rejections!.length).toBe(finalTampered.metrics.rejected)
      expect(finalTampered.rejections![0]).toMatchObject({
        tick: 1,
        sender: 'A',
        reason: 'tampered_envelope',
      })

      // Decisions across all ticks and all robots match the untampered run
      for (let t = 0; t < untampered.length; t++) {
        const uDecisions = untampered[t].robots.map((r) => ({ id: r.id, decision: r.decision }))
        const tDecisions = tamperedRun1[t].robots.map((r) => ({ id: r.id, decision: r.decision }))
        expect(tDecisions).toEqual(uDecisions)
      }
    }
  })
})
