import * as T from 'three'
import { describe, expect, it } from 'vitest'
import type { Control, Frame } from '../contracts'
import { createEngine } from '../engine'
import { extractPulseDescriptors, pulses } from './pulses'

function positionsFor(frame: Frame): T.Vector3[] {
  return frame.robots.map((robot) => new T.Vector3(robot.cell[0], 0, robot.cell[1]))
}

describe('extractPulseDescriptors (live engine, seed 42)', () => {
  it('distinguishes verified originals, relayed echoes, deduplicates per link, and flags conflict on F', async () => {
    const engine = await createEngine(42, 'sender')
    const f0 = engine.snapshot()

    // Reset / same-frame check
    expect(extractPulseDescriptors(f0, f0)).toEqual({
      pulses: [],
      conflictRobots: [],
    })

    const controls: Control[] = [
      { type: 'hq', online: false },
      { type: 'fault', id: 'A', on: true },
    ]
    const f1 = await engine.step(controls)
    const plan1 = extractPulseDescriptors(f0, f1)

    // Tick 1: originals flow (D->F clear, A->F blocked), max 1 pulse per sender->recipient,
    // no self-deliveries or HQ messages, and conflict on F.
    expect(plan1.pulses.length).toBeGreaterThan(0)
    const keys1 = plan1.pulses.map((p) => p.key)
    expect(new Set(keys1).size).toBe(keys1.length)
    expect(plan1.pulses.every((p) => p.sender !== p.recipient)).toBe(true)
    expect(plan1.pulses.every((p) => p.sender !== 'HQ')).toBe(true)
    expect(
      plan1.pulses.some(
        (p) =>
          p.sender === 'D' &&
          p.recipient === 'F' &&
          p.origin === 'D' &&
          !p.relayed &&
          p.kind === 'original' &&
          p.vote === 'clear'
      )
    ).toBe(true)
    expect(plan1.conflictRobots).toEqual(['F'])

    // Tick 2: A's faulty 'blocked' report reaches F via B and C as relayed echoes,
    // while E delivers an original 'clear' vote -> conflict flash on F.
    const f2 = await engine.step([])
    const plan2 = extractPulseDescriptors(f1, f2)

    const keys2 = plan2.pulses.map((p) => p.key)
    expect(new Set(keys2).size).toBe(keys2.length)
    expect(plan2.pulses.every((p) => p.sender !== p.recipient)).toBe(true)

    const toF = plan2.pulses.filter((p) => p.recipient === 'F')
    expect(
      toF.some(
        (p) =>
          p.sender === 'B' &&
          p.origin === 'A' &&
          p.relayed &&
          p.kind === 'relayed' &&
          p.vote === 'blocked'
      )
    ).toBe(true)
    expect(
      toF.some(
        (p) =>
          p.sender === 'C' &&
          p.origin === 'A' &&
          p.relayed &&
          p.kind === 'relayed' &&
          p.vote === 'blocked'
      )
    ).toBe(true)
    expect(
      toF.some(
        (p) =>
          p.sender === 'E' &&
          p.origin === 'E' &&
          !p.relayed &&
          p.kind === 'original' &&
          p.vote === 'clear'
      )
    ).toBe(true)

    expect(plan2.conflictRobots).toEqual(['F'])
  })

  it('extracts tamper rejection bursts and prioritizes rejected over verified on the same link', async () => {
    const engine = await createEngine(42, 'sender')
    let prev = engine.snapshot()
    let rejectedCount = 0

    for (let tick = 1; tick <= 3; tick++) {
      const next = await engine.step(tick === 1 ? [{ type: 'tamper', id: 'A' }] : [])
      const plan = extractPulseDescriptors(prev, next)
      const keys = plan.pulses.map((p) => p.key)
      expect(new Set(keys).size).toBe(keys.length)

      const rejected = plan.pulses.filter((p) => p.status === 'rejected')
      for (const item of rejected) {
        expect(item.kind).toBe('rejected')
        expect(item.relayed).toBe(false)
        expect(item.sender).toBe('A')
      }
      rejectedCount += rejected.length
      prev = next
    }

    expect(rejectedCount).toBeGreaterThanOrEqual(1)
  })
})

describe('pulses ScenePlugin lifecycle', () => {
  it('animates while t < 1, settles at t = 1, clears on reset, and disposes cleanly in Node', async () => {
    const engine = await createEngine(42, 'sender')
    const f0 = engine.snapshot()
    const plugin = pulses(f0)
    const camera = new T.PerspectiveCamera()
    camera.position.set(5, 10, 10)

    expect(plugin.object).toBeInstanceOf(T.Group)

    // Tick 0 / reset: nothing animating
    expect(
      plugin.update({
        frame: f0,
        previous: f0,
        t: 0.25,
        positions: positionsFor(f0),
        selected: 'F',
        camera,
      })
    ).toBe(false)

    // Advance to tick 1 and tick 2 (which has pulses + conflict halo on F)
    const f1 = await engine.step([
      { type: 'hq', online: false },
      { type: 'fault', id: 'A', on: true },
    ])
    const f2 = await engine.step([])
    const pos2 = positionsFor(f2)

    expect(
      plugin.update({
        frame: f2,
        previous: f1,
        t: 0.25,
        positions: pos2,
        selected: 'F',
        camera,
      })
    ).toBe(true)
    expect(plugin.object.children.length).toBeGreaterThan(0)

    expect(
      plugin.update({
        frame: f2,
        previous: f1,
        t: 0.75,
        positions: pos2,
        selected: 'F',
        camera,
      })
    ).toBe(true)

    // Settled at t = 1
    expect(
      plugin.update({
        frame: f2,
        previous: f1,
        t: 1,
        positions: pos2,
        selected: 'F',
        camera,
      })
    ).toBe(false)

    // Reset clears active objects
    expect(
      plugin.update({
        frame: f2,
        previous: f2,
        t: 0.2,
        positions: pos2,
        selected: 'F',
        camera,
      })
    ).toBe(false)
    expect(plugin.object.children.length).toBe(0)

    expect(() => plugin.dispose()).not.toThrow()
  })
})
