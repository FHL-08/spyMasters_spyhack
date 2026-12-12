import * as T from 'three'
import type { Cell, Frame } from '../contracts'
import type { PluginFactory, ScenePlugin, SceneTick } from './plugins'

const TRAIL_LENGTH = 6
const TRAIL_Y = 0.03
const SELECTION_RING_Y = 0.04
const INACTIVE_RING_Y = 0.06
const INACTIVE_CROSS_Y = 0.95
const ROUTE_Y = 0.08
const INITIAL_ROUTE_CAPACITY = 256

const TRAIL_OPACITIES: readonly number[] = [0.68, 0.54, 0.42, 0.30, 0.20, 0.11]
const TRAIL_SCALES: readonly number[] = [1.0, 0.90, 0.80, 0.70, 0.60, 0.50]

interface RobotVisuals {
  readonly id: string
  readonly pips: T.Mesh[]
  readonly inactiveGroup: T.Group
}

function samePoint(a: readonly [number, number], b: Cell): boolean {
  return a[0] === b[0] && a[1] === b[1]
}

export const readability: PluginFactory = (initialFrame: Frame): ScenePlugin => {
  const root = new T.Group()
  root.name = 'readability-overlay'

  const geometries: T.BufferGeometry[] = []
  const materials: T.Material[] = []

  // Shared trail pip geometry and age-faded materials
  const pipGeometry = new T.CircleGeometry(0.14, 16)
  geometries.push(pipGeometry)

  const pipMaterials = TRAIL_OPACITIES.map((opacity) => {
    const mat = new T.MeshBasicMaterial({
      color: 0x9ad8ff,
      transparent: true,
      opacity,
      side: T.DoubleSide,
      depthWrite: false,
    })
    materials.push(mat)
    return mat
  })

  // Selection ring under tick.selected robot
  const selectionRingGeometry = new T.RingGeometry(0.46, 0.56, 40)
  const selectionRingMaterial = new T.MeshBasicMaterial({
    color: 0x38e8ff,
    transparent: true,
    opacity: 0.92,
    side: T.DoubleSide,
    depthWrite: false,
  })
  geometries.push(selectionRingGeometry)
  materials.push(selectionRingMaterial)

  const selectionRing = new T.Mesh(selectionRingGeometry, selectionRingMaterial)
  selectionRing.name = 'selection-ring'
  selectionRing.rotation.x = -Math.PI / 2
  selectionRing.position.y = SELECTION_RING_Y
  selectionRing.visible = false
  root.add(selectionRing)

  // Shared geometries & material for inactive robot markers
  const inactiveRingGeometry = new T.RingGeometry(0.38, 0.48, 24)
  const inactiveBarGeometry = new T.BoxGeometry(0.72, 0.05, 0.1)
  const inactiveMaterial = new T.MeshBasicMaterial({
    color: 0xe05347,
    transparent: true,
    opacity: 0.88,
    side: T.DoubleSide,
  })
  geometries.push(inactiveRingGeometry, inactiveBarGeometry)
  materials.push(inactiveMaterial)

  // Selected robot's full past route line
  let routeCapacity = INITIAL_ROUTE_CAPACITY
  let routeBuffer = new Float32Array(routeCapacity * 3)
  const routeGeometry = new T.BufferGeometry()
  routeGeometry.setAttribute('position', new T.BufferAttribute(routeBuffer, 3))
  routeGeometry.setDrawRange(0, 0)
  geometries.push(routeGeometry)

  const routeMaterial = new T.LineBasicMaterial({
    color: 0x38e8ff,
    transparent: true,
    opacity: 0.95,
  })
  materials.push(routeMaterial)

  const routeLine = new T.Line(routeGeometry, routeMaterial)
  routeLine.name = 'selected-route'
  routeLine.frustumCulled = false
  routeLine.visible = false
  root.add(routeLine)

  // Per-robot trail pips and inactive markers
  const visualsById = new Map<string, RobotVisuals>()
  const trailsById = new Map<string, Array<[number, number]>>()
  const fullRoutesById = new Map<string, Array<[number, number]>>()

  function ensureRobotVisuals(id: string): RobotVisuals {
    const existing = visualsById.get(id)
    if (existing) return existing

    const pips: T.Mesh[] = []
    for (let age = 0; age < TRAIL_LENGTH; age++) {
      const pip = new T.Mesh(pipGeometry, pipMaterials[age]!)
      pip.rotation.x = -Math.PI / 2
      pip.scale.setScalar(TRAIL_SCALES[age]!)
      pip.position.y = TRAIL_Y
      pip.visible = false
      root.add(pip)
      pips.push(pip)
    }

    const inactiveGroup = new T.Group()
    inactiveGroup.name = `inactive-marker-${id}`

    const ring = new T.Mesh(inactiveRingGeometry, inactiveMaterial)
    ring.rotation.x = -Math.PI / 2
    ring.position.y = INACTIVE_RING_Y

    const barA = new T.Mesh(inactiveBarGeometry, inactiveMaterial)
    barA.position.y = INACTIVE_CROSS_Y
    barA.rotation.y = Math.PI / 4

    const barB = new T.Mesh(inactiveBarGeometry, inactiveMaterial)
    barB.position.y = INACTIVE_CROSS_Y
    barB.rotation.y = -Math.PI / 4

    inactiveGroup.add(ring, barA, barB)
    inactiveGroup.visible = false
    root.add(inactiveGroup)

    const created: RobotVisuals = { id, pips, inactiveGroup }
    visualsById.set(id, created)
    return created
  }

  function resetHistory(frame: Frame): void {
    trailsById.clear()
    fullRoutesById.clear()
    for (const robot of frame.robots) {
      ensureRobotVisuals(robot.id)
      const cell: [number, number] = [robot.cell[0], robot.cell[1]]
      trailsById.set(robot.id, [cell])
      fullRoutesById.set(robot.id, [[cell[0], cell[1]]])
    }
  }

  function recordTick(frame: Frame): void {
    for (const robot of frame.robots) {
      ensureRobotVisuals(robot.id)
      const trail = trailsById.get(robot.id) ?? []
      const lastTrail = trail[trail.length - 1]
      if (!lastTrail || !samePoint(lastTrail, robot.cell)) {
        trail.push([robot.cell[0], robot.cell[1]])
        if (trail.length > TRAIL_LENGTH) {
          trail.shift()
        }
      }
      trailsById.set(robot.id, trail)

      const route = fullRoutesById.get(robot.id) ?? []
      const lastRoute = route[route.length - 1]
      if (!lastRoute || !samePoint(lastRoute, robot.cell)) {
        route.push([robot.cell[0], robot.cell[1]])
      }
      fullRoutesById.set(robot.id, route)
    }
  }

  function updateSelectedRoute(
    selectedId: string,
    livePosition: T.Vector3 | undefined
  ): void {
    const route = fullRoutesById.get(selectedId)
    if (!route || route.length === 0) {
      routeLine.visible = false
      routeGeometry.setDrawRange(0, 0)
      return
    }

    const lastCell = route[route.length - 1]!
    const includeLiveTip =
      livePosition !== undefined &&
      (Math.abs(livePosition.x - lastCell[0]) > 1e-4 ||
        Math.abs(livePosition.z - lastCell[1]) > 1e-4)

    const pointCount = route.length + (includeLiveTip ? 1 : 0)
    if (pointCount < 2) {
      routeLine.visible = false
      routeGeometry.setDrawRange(0, 0)
      return
    }

    if (pointCount > routeCapacity) {
      while (routeCapacity < pointCount) {
        routeCapacity *= 2
      }
      routeBuffer = new Float32Array(routeCapacity * 3)
      routeGeometry.setAttribute('position', new T.BufferAttribute(routeBuffer, 3))
    }

    for (let i = 0; i < route.length; i++) {
      const cell = route[i]!
      const offset = i * 3
      routeBuffer[offset] = cell[0]
      routeBuffer[offset + 1] = ROUTE_Y
      routeBuffer[offset + 2] = cell[1]
    }

    if (includeLiveTip && livePosition) {
      const offset = route.length * 3
      routeBuffer[offset] = livePosition.x
      routeBuffer[offset + 1] = ROUTE_Y
      routeBuffer[offset + 2] = livePosition.z
    }

    const posAttr = routeGeometry.getAttribute('position') as T.BufferAttribute
    posAttr.needsUpdate = true
    routeGeometry.setDrawRange(0, pointCount)
    routeGeometry.computeBoundingSphere()
    routeLine.visible = true
  }

  // Initialize from the starting frame
  resetHistory(initialFrame)
  let lastRecordedTick = initialFrame.tick

  function update(tick: SceneTick): boolean {
    const { frame, previous, positions, selected } = tick

    const isResetOrJump =
      frame.tick < lastRecordedTick ||
      (frame.tick !== lastRecordedTick && (frame.tick === 0 || frame.tick <= previous.tick))

    if (isResetOrJump) {
      resetHistory(frame)
      lastRecordedTick = frame.tick
    } else if (frame.tick > lastRecordedTick) {
      recordTick(frame)
      lastRecordedTick = frame.tick
    }

    const seenIds = new Set<string>()
    let selectedPosition: T.Vector3 | undefined

    for (let i = 0; i < frame.robots.length; i++) {
      const robot = frame.robots[i]!
      seenIds.add(robot.id)
      const visuals = ensureRobotVisuals(robot.id)
      const pos = positions[i]

      if (robot.id === selected) {
        selectedPosition = pos
      }

      // Update fading trail pips (index 0 = most recent visited cell)
      const trail = trailsById.get(robot.id) ?? []
      for (let age = 0; age < TRAIL_LENGTH; age++) {
        const pip = visuals.pips[age]!
        const trailIndex = trail.length - 1 - age
        if (trailIndex >= 0) {
          const cell = trail[trailIndex]!
          pip.position.set(cell[0], TRAIL_Y, cell[1])
          pip.visible = true
        } else {
          pip.visible = false
        }
      }

      // Update inactive robot marker
      visuals.inactiveGroup.visible = !robot.active
      if (!robot.active) {
        const x = pos ? pos.x : robot.cell[0]
        const z = pos ? pos.z : robot.cell[1]
        visuals.inactiveGroup.position.set(x, 0, z)
      }
    }

    // Hide visuals for any robot no longer present in frame
    for (const [id, visuals] of visualsById) {
      if (!seenIds.has(id)) {
        visuals.inactiveGroup.visible = false
        for (const pip of visuals.pips) {
          pip.visible = false
        }
      }
    }

    // Update selection ring
    if (selectedPosition) {
      selectionRing.position.set(selectedPosition.x, SELECTION_RING_Y, selectedPosition.z)
      selectionRing.visible = true
    } else {
      selectionRing.visible = false
    }

    // Update selected robot's full past route
    updateSelectedRoute(selected, selectedPosition)

    return false
  }

  function dispose(): void {
    for (const geometry of geometries) {
      geometry.dispose()
    }
    for (const material of materials) {
      material.dispose()
    }
    trailsById.clear()
    fullRoutesById.clear()
    visualsById.clear()
    root.clear()
  }

  return {
    object: root,
    update,
    dispose,
  }
}
