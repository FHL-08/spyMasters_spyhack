import {
  Cell,
  Claim,
  Control,
  CreateSecurityNetwork,
  DecideFn,
  Decision,
  Engine,
  Envelope,
  Frame,
  GridMap,
  MAX_RECEIPT_AGE_TICKS,
  MobilityApi,
  Policy,
  Receipt,
  RejectionEvent,
  Robot,
  RobotMobilityState,
  SecurityNetwork,
  SignedClaim,
  Vote,
  cellKey,
  sameCell,
} from '../contracts'
import { ScenarioConfig, buildScenario, getCanonicalRobotIds, isInBounds, isWall } from './scenario'

const MAX_LOCAL_CACHE = 64
const MAX_DROP_CACHE = 64
const UNKNOWN_DECISION: Decision = { value: 'unknown', clear: 0, blocked: 0 }

export interface EngineDeps {
  readonly createSecurityNetwork: CreateSecurityNetwork
  readonly mobility: MobilityApi
  readonly decide: DecideFn
}

interface RawSensorReading {
  readonly tick: number
  readonly cell: Cell
  readonly obstacleIntensity: number // synthetic local sensor reading; never exposed in Frame
}

interface InternalRobot {
  readonly id: string
  cell: Cell
  active: boolean
  faulty: boolean
  target: Cell | null
  seq: number
  waypointIdx: number
  decision: Decision
  /** Private raw synthetic readings — strictly local, never exported or transmitted. */
  readonly privateReadings: RawSensorReading[]
  /** Verified current-run receipts received via Neon 1 (plus own signed claims). */
  readonly evidence: Receipt[]
  /** Forwardable signed claims held locally (finite cache). */
  readonly signedClaims: Map<string, SignedClaim>
  /** Track (claimKey -> recipientId) already transmitted so we don't spam identical relays every tick. */
  readonly sentToPeer: Set<string>
  /** Track (claimKey -> dropKey) already deposited at a dead drop. */
  readonly depositedAtDrop: Set<string>
  /** Cells this robot has locally visited. */
  readonly visitedCells: Set<string>
}

interface DropEntry {
  readonly depositedTick: number
  readonly envelope: Envelope
}

function claimCacheKey(claim: Claim): string {
  return `${claim.run}:${claim.origin}:${claim.seq}:${claim.tick}:${claim.cell[0]},${claim.cell[1]}:${claim.vote}`
}

function cloneCell(cell: Cell): Cell {
  return [cell[0], cell[1]]
}

function cloneClaim(claim: Claim): Claim {
  return {
    run: claim.run,
    origin: claim.origin,
    seq: claim.seq,
    tick: claim.tick,
    cell: cloneCell(claim.cell),
    vote: claim.vote,
  }
}

function cloneReceipt(receipt: Receipt): Receipt {
  return {
    sender: receipt.sender,
    claim: cloneClaim(receipt.claim),
  }
}

function cloneDecision(decision: Decision): Decision {
  return {
    value: decision.value,
    clear: decision.clear,
    blocked: decision.blocked,
  }
}

function mutateCiphertext(ciphertext: string): string {
  if (ciphertext.length === 0) return 'X'
  const flipped = ciphertext[0] === 'A' ? 'B' : 'A'
  return flipped + ciphertext.slice(1)
}

function manhattan(a: Cell, b: Cell): number {
  return Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1])
}

/**
 * Create a headless, fixed-step Operation Dead Drop engine using explicit module dependencies.
 * Never passes global truth into robot decision or movement logic.
 */
export async function createEngineWithDeps(
  seed: number,
  policy: Policy,
  deps: EngineDeps
): Promise<Engine> {
  const scenario: ScenarioConfig = buildScenario(seed)
  const robotIds = getCanonicalRobotIds()
  const security: SecurityNetwork = await deps.createSecurityNetwork(scenario.run, robotIds)

  const map: GridMap = {
    size: scenario.size,
    walls: scenario.walls,
    drops: scenario.drops,
  }

  let tick = 0
  let hqOnline = scenario.initialHq
  let radioRange = scenario.initialRange

  const metrics = {
    wrong: 0,
    unresolved: 0,
    visited: 0,
    sent: 0,
    rejected: 0,
  }

  const rejections: RejectionEvent[] = []
  const pendingTamperIds = new Set<string>()

  const globalVisited = new Set<string>()
  const dropCaches = new Map<string, DropEntry[]>()
  for (const drop of scenario.drops) {
    dropCaches.set(cellKey(drop), [])
  }

  const robots: InternalRobot[] = robotIds.map((id) => {
    const startCell = cloneCell(scenario.initialPositions[id] ?? [0, 0])
    const key = cellKey(startCell)
    globalVisited.add(key)
    const waypoints = scenario.hqWaypoints[id] ?? []
    return {
      id,
      cell: startCell,
      active: true,
      faulty: scenario.initialFaultyIds.includes(id),
      target: waypoints.length > 0 ? cloneCell(waypoints[0]) : null,
      seq: 0,
      waypointIdx: 0,
      decision: cloneDecision(UNKNOWN_DECISION),
      privateReadings: [],
      evidence: [],
      signedClaims: new Map<string, SignedClaim>(),
      sentToPeer: new Set<string>(),
      depositedAtDrop: new Set<string>(),
      visitedCells: new Set<string>([key]),
    }
  })

  metrics.visited = globalVisited.size

  const robotById = new Map<string, InternalRobot>(robots.map((r) => [r.id, r]))

  function toMobilityStates(): RobotMobilityState[] {
    return robots.map((r) => ({
      id: r.id,
      cell: cloneCell(r.cell),
      active: r.active,
      target: r.target ? cloneCell(r.target) : null,
    }))
  }

  function pruneExpiredClaims(robot: InternalRobot, now: number): void {
    for (const [key, sc] of robot.signedClaims.entries()) {
      if (now - sc.claim.tick > MAX_RECEIPT_AGE_TICKS) {
        robot.signedClaims.delete(key)
      }
    }
    while (robot.signedClaims.size > MAX_LOCAL_CACHE) {
      const oldestKey = robot.signedClaims.keys().next().value
      if (oldestKey === undefined) break
      robot.signedClaims.delete(oldestKey)
    }
  }

  function pruneDropCache(entries: DropEntry[], now: number): void {
    let writeIdx = 0
    for (let i = 0; i < entries.length; i++) {
      if (now - entries[i].depositedTick <= MAX_RECEIPT_AGE_TICKS) {
        entries[writeIdx++] = entries[i]
      }
    }
    entries.length = writeIdx
    if (entries.length > MAX_DROP_CACHE) {
      entries.splice(0, entries.length - MAX_DROP_CACHE)
    }
  }

  function buildFrame(): Frame {
    const mobStates = toMobilityStates()
    const links = deps.mobility.computeLinks(mobStates, radioRange)
    const detachedRobots: Robot[] = robots.map((r) => ({
      id: r.id,
      cell: cloneCell(r.cell),
      active: r.active,
      target: r.target ? cloneCell(r.target) : null,
      decision: cloneDecision(r.decision),
      evidence: r.evidence.map(cloneReceipt),
    }))

    return {
      tick,
      policy,
      hq: hqOnline,
      range: radioRange,
      size: cloneCell(scenario.size),
      walls: scenario.walls.map(cloneCell),
      drops: scenario.drops.map(cloneCell),
      robots: detachedRobots,
      links: links.map(([a, b]) => [a, b]),
      metrics: { ...metrics },
      rejections: rejections.map((r) => ({ ...r })),
    }
  }

  function applyControls(inputs: Control[]): void {
    for (const input of inputs) {
      switch (input.type) {
        case 'hq': {
          hqOnline = Boolean(input.online)
          break
        }
        case 'range': {
          if (Number.isFinite(input.cells) && input.cells >= 0) {
            radioRange = input.cells
          }
          break
        }
        case 'fault': {
          const target = robotById.get(input.id)
          if (target) {
            target.faulty = Boolean(input.on)
          }
          break
        }
        case 'disable': {
          const target = robotById.get(input.id)
          if (target) {
            target.active = !input.on
          }
          break
        }
        case 'tamper': {
          if (robotById.has(input.id)) {
            pendingTamperIds.add(input.id)
          }
          break
        }
        default: {
          break
        }
      }
    }
  }

  /**
   * Simulate local sensor reading for a robot within sensing distance (Manhattan <= 1)
   * of the contested corridor cell. Ground truth is used ONLY here for simulated sensing
   * and later for observer scoring — never passed to decision or movement logic.
   */
  async function runLocalSensing(now: number): Promise<void> {
    for (const robot of robots) {
      if (!robot.active) continue
      if (manhattan(robot.cell, scenario.corridorCell) > 1) continue

      const trueVote: Vote = scenario.corridorTruth
      const observedVote: Vote = robot.faulty
        ? trueVote === 'clear'
          ? 'blocked'
          : 'clear'
        : trueVote

      // Store raw synthetic reading strictly locally
      robot.privateReadings.push({
        tick: now,
        cell: cloneCell(scenario.corridorCell),
        obstacleIntensity: observedVote === 'blocked' ? 0.92 : 0.08,
      })
      if (robot.privateReadings.length > MAX_LOCAL_CACHE) {
        robot.privateReadings.shift()
      }

      // Emit a fresh claim on first observation or every 4 ticks to avoid flooding
      const alreadySensedRecently = Array.from(robot.signedClaims.values()).some(
        (sc) =>
          sc.claim.origin === robot.id &&
          sameCell(sc.claim.cell, scenario.corridorCell) &&
          sc.claim.vote === observedVote &&
          now - sc.claim.tick < 4
      )
      if (alreadySensedRecently) continue

      const node = security.getNode(robot.id)
      if (!node) continue

      robot.seq += 1
      const claim: Claim = {
        run: scenario.run,
        origin: robot.id,
        seq: robot.seq,
        tick: now,
        cell: cloneCell(scenario.corridorCell),
        vote: observedVote,
      }
      const signedClaim = await node.signClaim(claim)
      const key = claimCacheKey(claim)
      robot.signedClaims.set(key, signedClaim)
      robot.evidence.push({ sender: robot.id, claim: cloneClaim(claim) })
      pruneExpiredClaims(robot, now)
    }
  }

  /**
   * One-hop delivery per tick:
   * - Direct radio transmissions to active neighbors within Euclidean range.
   * - Dead-drop deposits and pickups ONLY when an active robot is physically at a drop cell.
   * All messages flow through Neon 1's sealEnvelope / openEnvelope.
   */
  async function runOneHopDelivery(now: number): Promise<void> {
    const mobStates = toMobilityStates()

    // Snapshot each robot's currently held claims so relays advance strictly one hop per tick
    const outboundByRobot = new Map<string, [string, SignedClaim][]>()
    for (const robot of robots) {
      pruneExpiredClaims(robot, now)
      outboundByRobot.set(robot.id, Array.from(robot.signedClaims.entries()))
    }

    // 1. Direct radio exchanges
    const pendingDirectDeliveries: Array<{ recipientId: string; envelope: Envelope }> = []
    for (const sender of robots) {
      if (!sender.active) continue
      const senderNode = security.getNode(sender.id)
      if (!senderNode) continue

      const neighbors = deps.mobility.getNeighbors(mobStates, sender.id, radioRange)
      const claimsToShare = outboundByRobot.get(sender.id) ?? []
      const selfOriginatedCells = new Set<string>(
        claimsToShare
          .filter(([, sc]) => sc.claim.origin === sender.id)
          .map(([, sc]) => cellKey(sc.claim.cell))
      )

      for (const neighborId of neighbors) {
        for (const [cKey, signedClaim] of claimsToShare) {
          if (signedClaim.claim.origin === neighborId) continue
          // A robot that directly observed a cell broadcasts its own signed claim for that cell
          // rather than re-relaying foreign claims for the same cell (policy-independent).
          if (
            signedClaim.claim.origin !== sender.id &&
            selfOriginatedCells.has(cellKey(signedClaim.claim.cell))
          ) {
            continue
          }
          const sendKey = `${cKey}->${neighborId}`
          if (sender.sentToPeer.has(sendKey)) continue

          const envelope = await senderNode.sealEnvelope(signedClaim, neighborId)
          sender.sentToPeer.add(sendKey)
          metrics.sent += 1

          // One-shot tamper control: alter ciphertext of an intercepted copy in transit so the
          // recipient rejects it as tampered_envelope without entering evidence, while legitimate
          // traffic continues cleanly.
          if (pendingTamperIds.has(sender.id)) {
            pendingTamperIds.delete(sender.id)
            const tamperedEnvelope: Envelope = {
              ...envelope,
              ciphertext: mutateCiphertext(envelope.ciphertext),
            }
            pendingDirectDeliveries.push({ recipientId: neighborId, envelope: tamperedEnvelope })
          }

          pendingDirectDeliveries.push({ recipientId: neighborId, envelope })
        }
      }
    }

    // Deliver direct radio envelopes
    for (const delivery of pendingDirectDeliveries) {
      const recipient = robotById.get(delivery.recipientId)
      if (!recipient || !recipient.active) continue
      const recipientNode = security.getNode(recipient.id)
      if (!recipientNode) continue

      const result = await recipientNode.openEnvelope(delivery.envelope)
      if (!result.ok) {
        metrics.rejected += 1
        rejections.push({
          tick: now,
          sender: delivery.envelope.sender,
          recipient: delivery.recipientId,
          reason: result.reason,
        })
        if (rejections.length > MAX_LOCAL_CACHE) {
          rejections.shift()
        }
        continue
      }
      const receivedKey = claimCacheKey(result.signedClaim.claim)
      recipient.evidence.push(cloneReceipt(result.receipt))
      recipient.signedClaims.set(receivedKey, result.signedClaim)
      // Split-horizon: do not echo a claim back to the immediate sender who just delivered it.
      recipient.sentToPeer.add(`${receivedKey}->${delivery.envelope.sender}`)
      pruneExpiredClaims(recipient, now)
    }

    // 2. Dead-drop deposits & pickups (strictly on visit via mobility.canAccessDrop)
    for (const dropCell of scenario.drops) {
      const dKey = cellKey(dropCell)
      const cache = dropCaches.get(dKey)
      if (!cache) continue
      pruneDropCache(cache, now)

      // Deposits from active robots currently visiting this drop
      for (const depositor of robots) {
        const mobState: RobotMobilityState = {
          id: depositor.id,
          cell: depositor.cell,
          active: depositor.active,
          target: depositor.target,
        }
        if (!deps.mobility.canAccessDrop(mobState, dropCell)) continue
        const depositorNode = security.getNode(depositor.id)
        if (!depositorNode) continue

        const claimsToDeposit = outboundByRobot.get(depositor.id) ?? []
        const selfOriginatedCells = new Set<string>(
          claimsToDeposit
            .filter(([, sc]) => sc.claim.origin === depositor.id)
            .map(([, sc]) => cellKey(sc.claim.cell))
        )
        for (const [cKey, signedClaim] of claimsToDeposit) {
          if (
            signedClaim.claim.origin !== depositor.id &&
            selfOriginatedCells.has(cellKey(signedClaim.claim.cell))
          ) {
            continue
          }
          const depKey = `${cKey}@${dKey}`
          if (depositor.depositedAtDrop.has(depKey)) continue
          depositor.depositedAtDrop.add(depKey)

          // Seal one per-recipient copy for each authorized peer (checkpoint holds no keys)
          for (const peerId of robotIds) {
            if (peerId === depositor.id || peerId === signedClaim.claim.origin) continue
            const envelope = await depositorNode.sealEnvelope(signedClaim, peerId)
            metrics.sent += 1
            cache.push({ depositedTick: now, envelope })
          }
          pruneDropCache(cache, now)
        }
      }

      // Pickups by active robots currently visiting this drop
      for (const visitor of robots) {
        const mobState: RobotMobilityState = {
          id: visitor.id,
          cell: visitor.cell,
          active: visitor.active,
          target: visitor.target,
        }
        if (!deps.mobility.canAccessDrop(mobState, dropCell)) continue
        const visitorNode = security.getNode(visitor.id)
        if (!visitorNode) continue

        const remaining: DropEntry[] = []
        for (const entry of cache) {
          if (entry.envelope.recipient !== visitor.id) {
            remaining.push(entry)
            continue
          }
          const result = await visitorNode.openEnvelope(entry.envelope)
          if (!result.ok) {
            metrics.rejected += 1
            rejections.push({
              tick: now,
              sender: entry.envelope.sender,
              recipient: visitor.id,
              reason: result.reason,
            })
            if (rejections.length > MAX_LOCAL_CACHE) {
              rejections.shift()
            }
            continue
          }
          visitor.evidence.push(cloneReceipt(result.receipt))
          visitor.signedClaims.set(claimCacheKey(result.signedClaim.claim), result.signedClaim)
          pruneExpiredClaims(visitor, now)
        }
        cache.length = 0
        cache.push(...remaining)
      }
    }
  }

  /**
   * Local decisions + movement + fixed-tick scoring.
   */
  function runDecisionsMoveAndScore(now: number): void {
    // 1. Each active robot computes its local decision for the contested corridor cell
    for (const robot of robots) {
      if (!robot.active) continue
      robot.decision = deps.decide(
        robot.evidence,
        scenario.corridorCell,
        now,
        policy,
        scenario.run
      )
    }

    // 2. Score robot F at fixed scheduled decision ticks (wrong vs unresolved counted separately).
    // Skip scoring when F is disabled so inactive robots do not accumulate stale decisions.
    if (scenario.decisionTicks.includes(now)) {
      const subject = robotById.get('F')
      if (subject && subject.active) {
        if (subject.decision.value === 'unknown') {
          metrics.unresolved += 1
        } else if (subject.decision.value !== scenario.corridorTruth) {
          metrics.wrong += 1
        }
      }
    }

    // 3. Move each active robot one four-way step using ONLY local data
    for (const robot of robots) {
      if (!robot.active) continue

      // Advance HQ waypoint if reached while HQ is online
      const waypoints = scenario.hqWaypoints[robot.id] ?? []
      if (hqOnline && waypoints.length > 0) {
        while (
          robot.waypointIdx < waypoints.length - 1 &&
          sameCell(robot.cell, waypoints[robot.waypointIdx])
        ) {
          robot.waypointIdx += 1
        }
      }
      const hqWaypoint =
        hqOnline && waypoints.length > 0 ? cloneCell(waypoints[robot.waypointIdx]) : null

      // Derive locally believed blocked cells from this robot's own local evidence
      const blockedCells: Cell[] = []
      if (robot.decision.value === 'blocked') {
        blockedCells.push(cloneCell(scenario.corridorCell))
      }

      const visitedList: Cell[] = Array.from(robot.visitedCells).map((k) => {
        const [xStr, zStr] = k.split(',')
        return [Number(xStr), Number(zStr)] as Cell
      })

      const stepRes = deps.mobility.chooseNextStep({
        robot: {
          id: robot.id,
          cell: cloneCell(robot.cell),
          active: robot.active,
          target: robot.target ? cloneCell(robot.target) : null,
        },
        map,
        hqOnline,
        hqWaypoint,
        blockedCells,
        visitedCells: visitedList,
        tick: now,
      })

      // Enforce physical safety boundary (never step out of bounds or into walls)
      if (isInBounds(stepRes.nextCell, scenario.size) && !isWall(stepRes.nextCell, scenario.walls)) {
        robot.cell = cloneCell(stepRes.nextCell)
        const vKey = cellKey(robot.cell)
        robot.visitedCells.add(vKey)
        globalVisited.add(vKey)
      }
      robot.target = stepRes.nextTarget ? cloneCell(stepRes.nextTarget) : null
    }

    metrics.visited = globalVisited.size
  }

  let stepQueue: Promise<void> = Promise.resolve()

  return {
    snapshot(): Frame {
      return buildFrame()
    },
    step(inputs: Control[]): Promise<Frame> {
      const clonedInputs: Control[] = inputs.map((c) => ({ ...c }))
      const resultPromise = stepQueue.then(async () => {
        applyControls(clonedInputs)
        tick += 1
        await runLocalSensing(tick)
        await runOneHopDelivery(tick)
        runDecisionsMoveAndScore(tick)
        return buildFrame()
      })
      stepQueue = resultPromise.then(
        () => undefined,
        () => undefined
      )
      return resultPromise
    },
  }
}
