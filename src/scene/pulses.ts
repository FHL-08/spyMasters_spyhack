import * as T from 'three'
import type { Frame, Vote } from '../contracts'
import { arrivals } from '../ui/messages'
import type { PluginFactory, ScenePlugin, SceneTick } from './plugins'

export type PulseKind = 'original' | 'relayed' | 'rejected'

export interface PulseDescriptor {
  readonly key: string
  readonly sender: string
  readonly recipient: string
  readonly status: 'verified' | 'rejected'
  readonly kind: PulseKind
  readonly origin?: string
  readonly vote?: Vote
  readonly relayed: boolean
}

export interface TickPulsePlan {
  readonly pulses: readonly PulseDescriptor[]
  readonly conflictRobots: readonly string[]
}

const CONFLICT_TARGET_ID = 'F'

const COLOR_BLOCKED = 0xff5c38
const COLOR_CLEAR = 0x2ee6a6
const COLOR_REJECTED = 0xff2e4c
const COLOR_CONFLICT = 0xffb020

const PULSE_BASE_Y = 0.65
const PULSE_ARC_HEIGHT = 0.28
const BURST_Y = 0.72
const HALO_Y = 0.08

const ORIGINAL_RADIUS = 0.11
const RELAY_RADIUS = 0.13
const RELAY_TUBE = 0.032
const BURST_BAR_LENGTH = 0.32
const BURST_BAR_THICKNESS = 0.055
const HALO_INNER_RADIUS = 0.38
const HALO_OUTER_RADIUS = 0.56

const FADE_START_T = 0.75
const RELAY_TILT_X = Math.PI / 3
const BURST_CROSS_ANGLE = Math.PI / 4
const HALO_EXPAND_SCALE = 0.8
const HALO_MAX_OPACITY = 0.9

/**
 * Pure helper extracting deduplicated per-tick pulse descriptors and conflict
 * flash targets from two consecutive simulation frames.
 *
 * Rules:
 * - Returns empty plan on reset (tick === 0 or frame.tick === previous.tick).
 * - Ignores HQ 'order' and 'hq-lost' messages and self-deliveries.
 * - Max one pulse per `sender->recipient` per tick, prioritizing 'rejected'
 *   over 'verified' (otherwise first verified arrival).
 * - Flags robot 'F' for a conflict flash when it receives both 'clear' and
 *   'blocked' verified votes in the same tick.
 */
export function extractPulseDescriptors(
  previous: Frame,
  frame: Frame
): TickPulsePlan {
  if (frame.tick === 0 || frame.tick === previous.tick) {
    return { pulses: [], conflictRobots: [] }
  }

  const incoming = arrivals(previous, frame)
  const byLink = new Map<string, PulseDescriptor>()
  let fSawClear = false
  let fSawBlocked = false

  for (const msg of incoming) {
    if (msg.status !== 'verified' && msg.status !== 'rejected') {
      continue
    }
    if (msg.sender === msg.recipient) {
      continue
    }

    if (msg.status === 'verified' && msg.recipient === CONFLICT_TARGET_ID) {
      if (msg.vote === 'clear') {
        fSawClear = true
      } else if (msg.vote === 'blocked') {
        fSawBlocked = true
      }
    }

    const linkKey = `${msg.sender}->${msg.recipient}`
    const existing = byLink.get(linkKey)

    if (msg.status === 'rejected') {
      if (!existing || existing.status !== 'rejected') {
        byLink.set(linkKey, {
          key: linkKey,
          sender: msg.sender,
          recipient: msg.recipient,
          status: 'rejected',
          kind: 'rejected',
          relayed: false,
        })
      }
      continue
    }

    if (!existing) {
      const relayed =
        msg.relayed ?? (msg.origin !== undefined && msg.sender !== msg.origin)
      byLink.set(linkKey, {
        key: linkKey,
        sender: msg.sender,
        recipient: msg.recipient,
        status: 'verified',
        kind: relayed ? 'relayed' : 'original',
        origin: msg.origin,
        vote: msg.vote,
        relayed,
      })
    }
  }

  const conflictRobots = fSawClear && fSawBlocked ? [CONFLICT_TARGET_ID] : []
  return {
    pulses: Array.from(byLink.values()),
    conflictRobots,
  }
}

interface ActivePulseVisual {
  readonly descriptor: PulseDescriptor
  readonly object: T.Object3D
  readonly material: T.MeshBasicMaterial
}

interface ActiveHaloVisual {
  readonly robotId: string
  readonly mesh: T.Mesh
  readonly material: T.MeshBasicMaterial
}

function voteColor(vote: Vote | undefined): number {
  return vote === 'blocked' ? COLOR_BLOCKED : COLOR_CLEAR
}

export const pulses: PluginFactory = (initialFrame: Frame): ScenePlugin => {
  const root = new T.Group()
  root.name = 'dead-drop-pulses'

  const sphereGeo = new T.SphereGeometry(ORIGINAL_RADIUS, 14, 10)
  const torusGeo = new T.TorusGeometry(RELAY_RADIUS, RELAY_TUBE, 10, 20)
  const barGeo = new T.BoxGeometry(
    BURST_BAR_LENGTH,
    BURST_BAR_THICKNESS,
    BURST_BAR_THICKNESS
  )
  const haloGeo = new T.RingGeometry(HALO_INNER_RADIUS, HALO_OUTER_RADIUS, 28)

  let lastTick = initialFrame.tick
  let activePulses: ActivePulseVisual[] = []
  let activeHalos: ActiveHaloVisual[] = []

  function clearActive(): void {
    for (const item of activePulses) {
      root.remove(item.object)
      item.material.dispose()
    }
    for (const halo of activeHalos) {
      root.remove(halo.mesh)
      halo.material.dispose()
    }
    activePulses = []
    activeHalos = []
  }

  function buildForTick(previous: Frame, frame: Frame): void {
    clearActive()
    const plan = extractPulseDescriptors(previous, frame)

    for (const descriptor of plan.pulses) {
      if (descriptor.kind === 'rejected') {
        const material = new T.MeshBasicMaterial({
          color: COLOR_REJECTED,
          transparent: true,
          opacity: 1,
          depthWrite: false,
        })
        const burstGroup = new T.Group()
        const barA = new T.Mesh(barGeo, material)
        barA.rotation.z = BURST_CROSS_ANGLE
        const barB = new T.Mesh(barGeo, material)
        barB.rotation.z = -BURST_CROSS_ANGLE
        burstGroup.add(barA, barB)
        root.add(burstGroup)
        activePulses.push({ descriptor, object: burstGroup, material })
        continue
      }

      const material = new T.MeshBasicMaterial({
        color: voteColor(descriptor.vote),
        transparent: true,
        opacity: 1,
      })
      const geometry = descriptor.kind === 'relayed' ? torusGeo : sphereGeo
      const mesh = new T.Mesh(geometry, material)
      root.add(mesh)
      activePulses.push({ descriptor, object: mesh, material })
    }

    for (const robotId of plan.conflictRobots) {
      const material = new T.MeshBasicMaterial({
        color: COLOR_CONFLICT,
        transparent: true,
        opacity: HALO_MAX_OPACITY,
        side: T.DoubleSide,
        depthWrite: false,
      })
      const mesh = new T.Mesh(haloGeo, material)
      mesh.rotation.x = -Math.PI / 2
      root.add(mesh)
      activeHalos.push({ robotId, mesh, material })
    }
  }

  function hideAll(): void {
    for (const item of activePulses) {
      item.object.visible = false
    }
    for (const halo of activeHalos) {
      halo.mesh.visible = false
    }
  }

  function update(tick: SceneTick): boolean {
    const { frame, previous, positions, camera } = tick

    if (frame.tick === 0 || frame.tick === previous.tick) {
      lastTick = frame.tick
      if (activePulses.length > 0 || activeHalos.length > 0) {
        clearActive()
      }
      return false
    }

    if (frame.tick !== lastTick) {
      lastTick = frame.tick
      buildForTick(previous, frame)
    }

    const activeCount = activePulses.length + activeHalos.length
    if (activeCount === 0) {
      return false
    }

    if (tick.t >= 1) {
      hideAll()
      return false
    }

    const progress = Math.max(0, Math.min(1, tick.t))
    const indexById = new Map<string, number>()
    frame.robots.forEach((robot, idx) => {
      indexById.set(robot.id, idx)
    })

    for (const item of activePulses) {
      const fromIdx = indexById.get(item.descriptor.sender)
      const toIdx = indexById.get(item.descriptor.recipient)
      const from = fromIdx !== undefined ? positions[fromIdx] : undefined
      const to = toIdx !== undefined ? positions[toIdx] : undefined

      if (!from || !to) {
        item.object.visible = false
        continue
      }

      item.object.visible = true

      if (item.descriptor.kind === 'rejected') {
        item.object.position.set(
          (from.x + to.x) * 0.5,
          BURST_Y,
          (from.z + to.z) * 0.5
        )
        const popScale = 0.7 + 0.5 * Math.sin(Math.min(1, progress * 2) * (Math.PI / 2))
        item.object.scale.setScalar(popScale)
        if (camera) {
          item.object.lookAt(camera.position)
        }
        item.material.opacity = Math.max(0, 1 - progress)
        continue
      }

      const x = from.x + (to.x - from.x) * progress
      const z = from.z + (to.z - from.z) * progress
      const y = PULSE_BASE_Y + Math.sin(progress * Math.PI) * PULSE_ARC_HEIGHT
      item.object.position.set(x, y, z)

      if (item.descriptor.kind === 'relayed') {
        item.object.rotation.set(RELAY_TILT_X, progress * Math.PI * 2, 0)
      }

      const fade =
        progress <= FADE_START_T
          ? 1
          : Math.max(0, 1 - (progress - FADE_START_T) / (1 - FADE_START_T))
      item.material.opacity = fade
    }

    for (const halo of activeHalos) {
      const idx = indexById.get(halo.robotId)
      const pos = idx !== undefined ? positions[idx] : undefined
      if (!pos) {
        halo.mesh.visible = false
        continue
      }
      halo.mesh.visible = true
      halo.mesh.position.set(pos.x, HALO_Y, pos.z)
      halo.mesh.scale.setScalar(1 + progress * HALO_EXPAND_SCALE)
      halo.material.opacity = Math.max(0, (1 - progress) * HALO_MAX_OPACITY)
    }

    return true
  }

  function dispose(): void {
    clearActive()
    sphereGeo.dispose()
    torusGeo.dispose()
    barGeo.dispose()
    haloGeo.dispose()
  }

  return {
    object: root,
    update,
    dispose,
  }
}
