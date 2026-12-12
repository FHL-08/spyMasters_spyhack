import {
  MAX_RECEIPT_AGE_TICKS,
  sameCell,
  type Cell,
  type Claim,
  type Decision,
  type Policy,
  type Receipt,
  type Vote,
} from '../contracts/index.ts'

const MIN_SUPPORTING_VOTES = 2

/** Collision-free identity key for a claim's (run, origin, seq) triple. */
function claimIdentityKey(claim: Claim): string {
  return JSON.stringify([claim.run, claim.origin, claim.seq])
}

/** Returns true if two claims with the same (run, origin, seq) disagree on content. */
function claimsConflict(a: Claim, b: Claim): boolean {
  return a.vote !== b.vote || a.tick !== b.tick || !sameCell(a.cell, b.cell)
}

/**
 * Finds all (run, origin, seq) keys that appear with conflicting vote, cell, or tick
 * across the run-scoped receipt set (checked before cell and expiry filtering).
 */
function findConflictedClaimKeys(receipts: readonly Receipt[]): Set<string> {
  const firstSeen = new Map<string, Claim>()
  const conflicted = new Set<string>()

  for (const receipt of receipts) {
    const key = claimIdentityKey(receipt.claim)
    const existing = firstSeen.get(key)
    if (existing === undefined) {
      firstSeen.set(key, receipt.claim)
    } else if (claimsConflict(existing, receipt.claim)) {
      conflicted.add(key)
    }
  }

  return conflicted
}

function voterKeyForPolicy(receipt: Receipt, policy: Policy): string {
  switch (policy) {
    case 'sender':
      return receipt.sender
    case 'origin':
      return receipt.claim.origin
    default: {
      const exhaustive: never = policy
      throw new Error(`Unsupported consensus policy: ${String(exhaustive)}`)
    }
  }
}

function isWithinValidAge(claimTick: number, now: number): boolean {
  const age = now - claimTick
  return Number.isFinite(age) && age >= 0 && age <= MAX_RECEIPT_AGE_TICKS
}

/**
 * Resolves a single voter's effective vote from their valid, non-conflicted receipts
 * for the target cell.
 *
 * Latest-selection & tie-break rule (order-independent):
 * 1. Keep only receipts with the highest `claim.tick`.
 * 2. Within that latest tick, group by `claim.origin` and keep only the highest
 *    `claim.seq` per origin.
 * 3. If all surviving receipts agree on a single `vote`, return that vote.
 *    If a sender relayed contradictory votes from distinct origins at the exact
 *    same latest `tick`, return `null` (exclude the ambiguous voter).
 */
function resolveVoterVote(voterReceipts: readonly Receipt[]): Vote | null {
  let maxTick = -Infinity
  for (const receipt of voterReceipts) {
    if (receipt.claim.tick > maxTick) {
      maxTick = receipt.claim.tick
    }
  }

  const maxSeqByOrigin = new Map<string, number>()
  const atMaxTick: Receipt[] = []

  for (const receipt of voterReceipts) {
    if (receipt.claim.tick !== maxTick) {
      continue
    }
    atMaxTick.push(receipt)
    const currentMaxSeq = maxSeqByOrigin.get(receipt.claim.origin)
    if (currentMaxSeq === undefined || receipt.claim.seq > currentMaxSeq) {
      maxSeqByOrigin.set(receipt.claim.origin, receipt.claim.seq)
    }
  }

  const survivingVotes = new Set<Vote>()
  for (const receipt of atMaxTick) {
    if (receipt.claim.seq === maxSeqByOrigin.get(receipt.claim.origin)) {
      survivingVotes.add(receipt.claim.vote)
    }
  }

  if (survivingVotes.size !== 1) {
    return null
  }

  const [resolvedVote] = survivingVotes
  return resolvedVote
}

/**
 * Computes a local cell decision from verified receipts under the chosen counting policy.
 *
 * Rules:
 * - Filters to `currentRun` when provided.
 * - Detects and excludes any equivocated `(run, origin, seq)` across all run-scoped
 *   receipts before cell/expiry filtering.
 * - Keeps receipts matching `cell` with age `0 <= (now - claim.tick) <= 20`.
 * - Counts at most one latest vote per `sender` or per `origin`, depending on `policy`.
 * - Requires at least 2 supporting votes AND a strict majority to return `'clear'`
 *   or `'blocked'`; otherwise returns `'unknown'`.
 */
export function decide(
  receipts: Receipt[],
  cell: Cell,
  now: number,
  policy: Policy,
  currentRun?: string
): Decision {
  const runScoped =
    currentRun === undefined
      ? receipts
      : receipts.filter((receipt) => receipt.claim.run === currentRun)

  const conflictedKeys = findConflictedClaimKeys(runScoped)
  const receiptsByVoter = new Map<string, Receipt[]>()

  for (const receipt of runScoped) {
    if (conflictedKeys.has(claimIdentityKey(receipt.claim))) {
      continue
    }
    if (!sameCell(receipt.claim.cell, cell)) {
      continue
    }
    if (!isWithinValidAge(receipt.claim.tick, now)) {
      continue
    }

    const key = voterKeyForPolicy(receipt, policy)
    const bucket = receiptsByVoter.get(key)
    if (bucket === undefined) {
      receiptsByVoter.set(key, [receipt])
    } else {
      bucket.push(receipt)
    }
  }

  let clear = 0
  let blocked = 0

  for (const voterReceipts of receiptsByVoter.values()) {
    const vote = resolveVoterVote(voterReceipts)
    if (vote === 'clear') {
      clear += 1
    } else if (vote === 'blocked') {
      blocked += 1
    }
  }

  const value: Decision['value'] =
    clear >= MIN_SUPPORTING_VOTES && clear > blocked
      ? 'clear'
      : blocked >= MIN_SUPPORTING_VOTES && blocked > clear
        ? 'blocked'
        : 'unknown'

  return { value, clear, blocked }
}
