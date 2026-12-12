// Operation Dead Drop — Canonical Interface v1 & Internal Module Contracts
// Owned by Neon lead (neon/engine). Coordinate on #message-board before modifying.

export type Cell = [number, number] // x,z grid coordinates, north is -z
export type Vote = 'clear' | 'blocked'
export type Policy = 'sender' | 'origin'
export type Claim = {
  run: string
  origin: string
  seq: number
  tick: number
  cell: Cell
  vote: Vote
}
export type Receipt = { sender: string; claim: Claim } // verified, local only
export type Decision = { value: Vote | 'unknown'; clear: number; blocked: number }
export type Robot = {
  id: string
  cell: Cell
  active: boolean
  target: Cell | null
  decision: Decision
  evidence: Receipt[]
}
export type RejectionEvent = {
  tick: number
  sender: string
  recipient: string
  reason: RejectReason
}
export type Frame = {
  tick: number
  policy: Policy
  hq: boolean
  range: number
  size: Cell
  walls: Cell[]
  drops: Cell[]
  robots: Robot[]
  links: [string, string][]
  metrics: {
    wrong: number
    unresolved: number
    visited: number
    sent: number
    rejected: number
  }
  rejections?: RejectionEvent[]
}
export type Control =
  | { type: 'hq'; online: boolean }
  | { type: 'range'; cells: number }
  | { type: 'fault' | 'disable'; id: string; on: boolean }
  | { type: 'tamper'; id: string }

export interface Engine {
  snapshot(): Frame
  step(inputs: Control[]): Promise<Frame>
}

export type Factory = (seed: number, policy: Policy) => Promise<Engine>

// ---------------------------------------------------------------------------
// Internal Module Contracts (Neon 1–3)
// ---------------------------------------------------------------------------

export const DEFAULT_SEED = 42
export const ROBOT_IDS = ['A', 'B', 'C', 'D', 'E', 'F'] as const
export const MAX_RECEIPT_AGE_TICKS = 20

/** Neon 1 — CC1 Transport (src/security/index.ts) */
export interface SignedClaim {
  readonly claim: Claim
  readonly originSignature: string
}

export interface Envelope {
  readonly run: string
  readonly envelopeId: string
  readonly sender: string
  readonly recipient: string
  readonly iv: string
  readonly ciphertext: string
  readonly senderSignature: string
}

export type RejectReason =
  | 'invalid_sender'
  | 'invalid_origin'
  | 'wrong_recipient'
  | 'wrong_run'
  | 'tampered_envelope'
  | 'tampered_claim'
  | 'replay'
  | 'malformed'

export type VerifyResult =
  | {
      readonly ok: true
      readonly receipt: Receipt
      readonly signedClaim: SignedClaim
    }
  | {
      readonly ok: false
      readonly reason: RejectReason
    }

export interface SecurityNode {
  readonly id: string
  readonly run: string
  /** Sign an immutable local claim with this robot's private origin key. */
  signClaim(claim: Claim): Promise<SignedClaim>
  /** Seal a SignedClaim (original or forwarded) into an authenticated encrypted envelope for one recipient. */
  sealEnvelope(signedClaim: SignedClaim, recipient: string): Promise<Envelope>
  /** Verify sender auth, decrypt, verify origin signature, and enforce run/recipient/replay checks. */
  openEnvelope(envelope: Envelope): Promise<VerifyResult>
}

export interface SecurityNetwork {
  readonly run: string
  readonly robotIds: readonly string[]
  getNode(id: string): SecurityNode | undefined
}

export type CreateSecurityNetwork = (
  run: string,
  robotIds: readonly string[]
) => Promise<SecurityNetwork>

/** Neon 2 — CP6 Mobility (src/mobility/index.ts) */
export interface GridMap {
  readonly size: Cell
  readonly walls: readonly Cell[]
  readonly drops: readonly Cell[]
}

export interface RobotMobilityState {
  readonly id: string
  readonly cell: Cell
  readonly active: boolean
  readonly target: Cell | null
}

export interface LocalMoveInput {
  readonly robot: RobotMobilityState
  readonly map: GridMap
  readonly hqOnline: boolean
  readonly hqWaypoint: Cell | null
  readonly blockedCells: readonly Cell[]
  readonly visitedCells: readonly Cell[]
  readonly tick: number
}

export interface MoveStepResult {
  readonly nextCell: Cell
  readonly nextTarget: Cell | null
}

export interface MobilityApi {
  computeLinks(robots: readonly RobotMobilityState[], range: number): [string, string][]
  getNeighbors(robots: readonly RobotMobilityState[], robotId: string, range: number): string[]
  canAccessDrop(robot: RobotMobilityState, dropCell: Cell): boolean
  chooseNextStep(input: LocalMoveInput): MoveStepResult
}

/** Neon 3 — Local Decision Logic (src/consensus/index.ts) */
export type DecideFn = (
  receipts: Receipt[],
  cell: Cell,
  now: number,
  policy: Policy,
  currentRun?: string
) => Decision

/** Utility helpers for Cell equality / keys */
export function sameCell(a: Cell, b: Cell): boolean {
  return a[0] === b[0] && a[1] === b[1]
}

export function cellKey(cell: Cell): string {
  return `${cell[0]},${cell[1]}`
}
