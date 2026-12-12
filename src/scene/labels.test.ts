import * as T from 'three'
import { describe, expect, it } from 'vitest'
import type { Cell, Frame, Robot } from '../contracts'
import { placeLabels, type LabelPlacement, type LabelPoint } from './labels'
import { readability } from './readability'

const DEFAULT_W = 64
const DEFAULT_H = 22
const PAD = 4

function boxesOverlap(
  a: LabelPlacement,
  aW: number,
  aH: number,
  b: LabelPlacement,
  bW: number,
  bH: number
): boolean {
  return a.x < b.x + bW && a.x + aW > b.x && a.y < b.y + bH && a.y + aH > b.y
}

function assertValidPlacements(
  points: readonly LabelPoint[],
  placements: readonly LabelPlacement[],
  viewportW: number,
  viewportH: number
): void {
  expect(placements).toHaveLength(points.length)
  for (let i = 0; i < points.length; i++) {
    const p = points[i]!
    const out = placements[i]!
    const w = p.width ?? DEFAULT_W
    const h = p.height ?? DEFAULT_H

    expect(out.id).toBe(p.id)
    expect(out.dx).toBeCloseTo(out.x - p.x, 8)
    expect(out.dy).toBeCloseTo(out.y - p.y, 8)
    expect(out.x).toBeGreaterThanOrEqual(PAD)
    expect(out.x + w).toBeLessThanOrEqual(viewportW - PAD)
    expect(out.y).toBeGreaterThanOrEqual(PAD)
    expect(out.y + h).toBeLessThanOrEqual(viewportH - PAD)
  }

  for (let i = 0; i < placements.length; i++) {
    for (let j = i + 1; j < placements.length; j++) {
      const wA = points[i]!.width ?? DEFAULT_W
      const hA = points[i]!.height ?? DEFAULT_H
      const wB = points[j]!.width ?? DEFAULT_W
      const hB = points[j]!.height ?? DEFAULT_H
      expect(boxesOverlap(placements[i]!, wA, hA, placements[j]!, wB, hB)).toBe(false)
    }
  }
}

function makeRobot(id: string, cell: Cell, active = true): Robot {
  return {
    id,
    cell: [cell[0], cell[1]],
    active,
    target: null,
    decision: { value: 'unknown', clear: 0, blocked: 0 },
    evidence: [],
  }
}

function makeFrame(tick: number, robots: Robot[]): Frame {
  return {
    tick,
    policy: 'origin',
    hq: true,
    range: 4,
    size: [10, 8],
    walls: [],
    drops: [[5, 4]],
    robots,
    links: [],
    metrics: { wrong: 0, unresolved: 0, visited: 0, sent: 0, rejected: 0 },
  }
}

describe('placeLabels', () => {
  it('handles empty and single-point inputs', () => {
    expect(placeLabels([], 640, 480)).toEqual([])

    const single: LabelPoint[] = [{ id: 'F', x: 120, y: 80 }]
    const placed = placeLabels(single, 640, 480)
    expect(placed).toEqual([{ id: 'F', x: 120, y: 80, dx: 0, dy: 0 }])
  })

  it('clamps out-of-bounds points inside viewport bounds', () => {
    const points: LabelPoint[] = [
      { id: 'A', x: -50, y: -20 },
      { id: 'B', x: 640, y: 480, width: 80, height: 28 },
    ]
    const placed = placeLabels(points, 640, 480)
    assertValidPlacements(points, placed, 640, 480)
    expect(placed[0]!.x).toBe(PAD)
    expect(placed[0]!.y).toBe(PAD)
    expect(placed[1]!.x).toBe(640 - 80 - PAD)
    expect(placed[1]!.y).toBe(480 - 28 - PAD)
  })

  it('separates coincident points cleanly with zero overlap', () => {
    const points: LabelPoint[] = [
      { id: 'A', x: 300, y: 200 },
      { id: 'B', x: 300, y: 200 },
      { id: 'C', x: 300, y: 200 },
      { id: 'D', x: 300, y: 200 },
    ]
    const placed = placeLabels(points, 640, 480)
    assertValidPlacements(points, placed, 640, 480)
  })

  it('separates 6 clustered robot labels including near a corner', () => {
    const centerCluster: LabelPoint[] = [
      { id: 'A', x: 250, y: 200 },
      { id: 'B', x: 254, y: 202 },
      { id: 'C', x: 248, y: 199 },
      { id: 'D', x: 252, y: 204 },
      { id: 'E', x: 251, y: 201 },
      { id: 'F', x: 249, y: 203 },
    ]
    assertValidPlacements(centerCluster, placeLabels(centerCluster, 640, 480), 640, 480)

    const cornerCluster: LabelPoint[] = ['A', 'B', 'C', 'D', 'E', 'F'].map((id) => ({
      id,
      x: 2,
      y: 2,
    }))
    assertValidPlacements(cornerCluster, placeLabels(cornerCluster, 640, 480), 640, 480)
  })

  it('produces strictly deterministic output', () => {
    const points: LabelPoint[] = [
      { id: 'A', x: 100, y: 100 },
      { id: 'B', x: 102, y: 101 },
      { id: 'C', x: 100, y: 100 },
      { id: 'D', x: 98, y: 99 },
      { id: 'E', x: 105, y: 102 },
      { id: 'F', x: 101, y: 100 },
    ]
    const first = placeLabels(points, 480, 320)
    const second = placeLabels(points, 480, 320)
    expect(second).toEqual(first)
  })
})

describe('readability plugin', () => {
  it('tracks routes, trails, selection ring, inactive markers, resets, and disposes cleanly', () => {
    const camera = new T.OrthographicCamera(-10, 10, 6, -6, 0.1, 200)
    const frame0 = makeFrame(0, [makeRobot('A', [1, 1], true), makeRobot('F', [2, 3], true)])
    const frame0Snapshot = structuredClone(frame0)

    const plugin = readability(frame0)
    expect(plugin.object).toBeInstanceOf(T.Group)

    const selectionRing = plugin.object.getObjectByName('selection-ring') as T.Mesh
    const routeLine = plugin.object.getObjectByName('selected-route') as T.Line
    const inactiveA = plugin.object.getObjectByName('inactive-marker-A') as T.Group
    expect(selectionRing).toBeDefined()
    expect(routeLine).toBeDefined()
    expect(inactiveA).toBeDefined()

    // Tick 0: initial update
    const anim0 = plugin.update({
      frame: frame0,
      previous: frame0,
      t: 1,
      positions: [new T.Vector3(1, 0.04, 1), new T.Vector3(2, 0.04, 3)],
      selected: 'F',
      camera,
    })
    expect(anim0).toBe(false)
    expect(selectionRing.visible).toBe(true)
    expect(selectionRing.position.x).toBeCloseTo(2)
    expect(selectionRing.position.y).toBeCloseTo(0.04)
    expect(selectionRing.position.z).toBeCloseTo(3)
    expect(inactiveA.visible).toBe(false)
    expect(routeLine.visible).toBe(false)

    // Tick 1: F moves north, A becomes inactive
    const frame1 = makeFrame(1, [makeRobot('A', [1, 1], false), makeRobot('F', [2, 2], true)])
    const frame1Snapshot = structuredClone(frame1)
    const anim1 = plugin.update({
      frame: frame1,
      previous: frame0,
      t: 1,
      positions: [new T.Vector3(1, 0.04, 1), new T.Vector3(2, 0.04, 2)],
      selected: 'F',
      camera,
    })
    expect(anim1).toBe(false)
    expect(inactiveA.visible).toBe(true)
    expect(routeLine.visible).toBe(true)
    expect(routeLine.geometry.drawRange.count).toBe(2)

    // Tick 2: F moves north again
    const frame2 = makeFrame(2, [makeRobot('A', [1, 1], false), makeRobot('F', [2, 1], true)])
    plugin.update({
      frame: frame2,
      previous: frame1,
      t: 1,
      positions: [new T.Vector3(1, 0.04, 1), new T.Vector3(2, 0.04, 1)],
      selected: 'F',
      camera,
    })
    expect(routeLine.visible).toBe(true)
    expect(routeLine.geometry.drawRange.count).toBe(3)
    const posAttr = routeLine.geometry.getAttribute('position') as T.BufferAttribute
    expect(posAttr.getY(0)).toBeCloseTo(0.08)
    expect(posAttr.getZ(2)).toBeCloseTo(1)

    // Reset back to tick 0: route history clears cleanly
    plugin.update({
      frame: frame0,
      previous: frame0,
      t: 1,
      positions: [new T.Vector3(1, 0.04, 1), new T.Vector3(2, 0.04, 3)],
      selected: 'F',
      camera,
    })
    expect(routeLine.visible).toBe(false)
    expect(routeLine.geometry.drawRange.count).toBe(0)
    expect(inactiveA.visible).toBe(false)

    // Frames were never mutated
    expect(frame0).toEqual(frame0Snapshot)
    expect(frame1).toEqual(frame1Snapshot)

    expect(() => plugin.dispose()).not.toThrow()
  })
})
