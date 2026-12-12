import { describe, expect, it } from 'vitest'
import { ROBOT_IDS } from '../contracts/index.ts'
import type { Claim, Envelope, SignedClaim } from '../contracts/index.ts'
import { createSecurityNetwork } from './index.ts'

function flipBase64UrlChar(value: string, index = 0): string {
  const targetIndex = Math.min(index, value.length - 1)
  const original = value[targetIndex]
  const replacement = original === 'A' ? 'B' : 'A'
  return value.slice(0, targetIndex) + replacement + value.slice(targetIndex + 1)
}

function makeClaim(overrides: Partial<Claim> = {}): Claim {
  return {
    run: 'run-42',
    origin: 'A',
    seq: 1,
    tick: 5,
    cell: [3, 2],
    vote: 'clear',
    ...overrides,
  }
}

describe('CC1 Security & Transport (createSecurityNetwork)', () => {
  it('completes an authorised direct round trip (origin === sender) and encrypts payload', async () => {
    const net = await createSecurityNetwork('run-42', ROBOT_IDS)
    const nodeA = net.getNode('A')!
    const nodeB = net.getNode('B')!

    const claim = makeClaim({ origin: 'A', cell: [4, 7], vote: 'clear' })
    const signed = await nodeA.signClaim(claim)
    const envelope = await nodeA.sealEnvelope(signed, 'B')

    expect(envelope.run).toBe('run-42')
    expect(envelope.sender).toBe('A')
    expect(envelope.recipient).toBe('B')
    expect(envelope.ciphertext).not.toContain('clear')
    expect(envelope.ciphertext).not.toContain('run-42')

    const opened = await nodeB.openEnvelope(envelope)
    expect(opened.ok).toBe(true)
    if (!opened.ok) {
      throw new Error(`Unexpected rejection: ${opened.reason}`)
    }

    expect(opened.receipt.sender).toBe('A')
    expect(opened.receipt.claim).toEqual(claim)
    expect(opened.signedClaim.originSignature).toBe(signed.originSignature)
  })

  it('preserves immutable origin and originSignature across multi-hop forwarding (origin !== sender)', async () => {
    const net = await createSecurityNetwork('run-42', ROBOT_IDS)
    const nodeA = net.getNode('A')!
    const nodeB = net.getNode('B')!
    const nodeC = net.getNode('C')!
    const nodeF = net.getNode('F')!

    const claim = makeClaim({ origin: 'A', seq: 2, tick: 8, vote: 'blocked' })
    const originalSigned = await nodeA.signClaim(claim)

    const envAB = await nodeA.sealEnvelope(originalSigned, 'B')
    const openedB = await nodeB.openEnvelope(envAB)
    expect(openedB.ok).toBe(true)
    if (!openedB.ok) {
      throw new Error(`Unexpected rejection at B: ${openedB.reason}`)
    }

    const envBC = await nodeB.sealEnvelope(openedB.signedClaim, 'C')
    expect(envBC.sender).toBe('B')
    expect(envBC.recipient).toBe('C')
    expect(envBC.envelopeId).not.toBe(envAB.envelopeId)
    expect(envBC.iv).not.toBe(envAB.iv)

    const openedC = await nodeC.openEnvelope(envBC)
    expect(openedC.ok).toBe(true)
    if (!openedC.ok) {
      throw new Error(`Unexpected rejection at C: ${openedC.reason}`)
    }
    expect(openedC.receipt.sender).toBe('B')
    expect(openedC.receipt.claim.origin).toBe('A')
    expect(openedC.signedClaim.originSignature).toBe(
      originalSigned.originSignature
    )

    const envCF = await nodeC.sealEnvelope(openedC.signedClaim, 'F')
    const openedF = await nodeF.openEnvelope(envCF)
    expect(openedF.ok).toBe(true)
    if (!openedF.ok) {
      throw new Error(`Unexpected rejection at F: ${openedF.reason}`)
    }
    expect(openedF.receipt.sender).toBe('C')
    expect(openedF.receipt.claim).toEqual(claim)
    expect(openedF.signedClaim.originSignature).toBe(
      originalSigned.originSignature
    )
  })

  it('supports per-recipient sealed dead-drop copies without giving the checkpoint any keys', async () => {
    const net = await createSecurityNetwork('run-42', ROBOT_IDS)
    const nodeA = net.getNode('A')!
    const nodeB = net.getNode('B')!
    const nodeD = net.getNode('D')!
    const nodeE = net.getNode('E')!

    // A originates a claim and sends it to B; B deposits per-recipient sealed copies at a passive drop.
    const claim = makeClaim({ origin: 'A', cell: [2, 5], vote: 'clear' })
    const signedByA = await nodeA.signClaim(claim)
    const openedByB = await nodeB.openEnvelope(
      await nodeA.sealEnvelope(signedByA, 'B')
    )
    expect(openedByB.ok).toBe(true)
    if (!openedByB.ok) {
      throw new Error(`Unexpected rejection: ${openedByB.reason}`)
    }

    // Passive dead-drop checkpoint stores only opaque sealed envelopes, no keys or identity.
    const deadDropCache: Envelope[] = [
      await nodeB.sealEnvelope(openedByB.signedClaim, 'D'),
      await nodeB.sealEnvelope(openedByB.signedClaim, 'E'),
    ]

    expect(deadDropCache[0].envelopeId).not.toBe(deadDropCache[1].envelopeId)
    expect(deadDropCache[0].iv).not.toBe(deadDropCache[1].iv)
    expect(deadDropCache[0].ciphertext).not.toBe(deadDropCache[1].ciphertext)

    // D opens D's copy (depositor B is preserved as sender, A as origin) and cannot open E's copy.
    const dOpensOwn = await nodeD.openEnvelope(deadDropCache[0])
    expect(dOpensOwn.ok).toBe(true)
    if (dOpensOwn.ok) {
      expect(dOpensOwn.receipt.sender).toBe('B')
      expect(dOpensOwn.receipt.claim.origin).toBe('A')
      expect(dOpensOwn.signedClaim.originSignature).toBe(
        signedByA.originSignature
      )
    }
    const dOpensOther = await nodeD.openEnvelope(deadDropCache[1])
    expect(dOpensOther).toEqual({ ok: false, reason: 'wrong_recipient' })

    // E opens E's copy and cannot open D's copy.
    const eOpensOwn = await nodeE.openEnvelope(deadDropCache[1])
    expect(eOpensOwn.ok).toBe(true)
    if (eOpensOwn.ok) {
      expect(eOpensOwn.receipt.sender).toBe('B')
      expect(eOpensOwn.receipt.claim.origin).toBe('A')
    }
    const eOpensOther = await nodeE.openEnvelope(deadDropCache[0])
    expect(eOpensOther).toEqual({ ok: false, reason: 'wrong_recipient' })
  })

  it('rejects envelopes addressed to a different recipient with wrong_recipient', async () => {
    const net = await createSecurityNetwork('run-42', ROBOT_IDS)
    const nodeA = net.getNode('A')!
    const nodeC = net.getNode('C')!

    const signed = await nodeA.signClaim(makeClaim({ origin: 'A' }))
    const envForB = await nodeA.sealEnvelope(signed, 'B')

    const result = await nodeC.openEnvelope(envForB)
    expect(result).toEqual({ ok: false, reason: 'wrong_recipient' })
  })

  it('rejects tampered ciphertext, IV, header, or senderSignature with tampered_envelope', async () => {
    const net = await createSecurityNetwork('run-42', ROBOT_IDS)
    const nodeA = net.getNode('A')!
    const nodeB = net.getNode('B')!

    const signed = await nodeA.signClaim(makeClaim({ origin: 'A' }))
    const valid = await nodeA.sealEnvelope(signed, 'B')

    const tamperedCiphertext: Envelope = {
      ...valid,
      ciphertext: flipBase64UrlChar(valid.ciphertext, 4),
    }
    expect(await nodeB.openEnvelope(tamperedCiphertext)).toEqual({
      ok: false,
      reason: 'tampered_envelope',
    })

    const tamperedIv: Envelope = {
      ...valid,
      iv: flipBase64UrlChar(valid.iv, 2),
    }
    expect(await nodeB.openEnvelope(tamperedIv)).toEqual({
      ok: false,
      reason: 'tampered_envelope',
    })

    const tamperedEnvelopeId: Envelope = {
      ...valid,
      envelopeId: flipBase64UrlChar(valid.envelopeId, 1),
    }
    expect(await nodeB.openEnvelope(tamperedEnvelopeId)).toEqual({
      ok: false,
      reason: 'tampered_envelope',
    })

    const spoofedSender: Envelope = {
      ...valid,
      sender: 'C',
    }
    expect(await nodeB.openEnvelope(spoofedSender)).toEqual({
      ok: false,
      reason: 'tampered_envelope',
    })

    const tamperedSig: Envelope = {
      ...valid,
      senderSignature: flipBase64UrlChar(valid.senderSignature, 3),
    }
    expect(await nodeB.openEnvelope(tamperedSig)).toEqual({
      ok: false,
      reason: 'tampered_envelope',
    })

    // Original untampered envelope is still accepted because rejected attempts do not pollute replay cache.
    const accepted = await nodeB.openEnvelope(valid)
    expect(accepted.ok).toBe(true)
  })

  it('rejects modified inner claim content or altered originSignature with tampered_claim', async () => {
    const net = await createSecurityNetwork('run-42', ROBOT_IDS)
    const nodeA = net.getNode('A')!
    const nodeB = net.getNode('B')!
    const nodeC = net.getNode('C')!

    const signed = await nodeA.signClaim(
      makeClaim({ origin: 'A', cell: [1, 1], vote: 'clear' })
    )

    // Compromised forwarder B alters the inner vote and seals a valid outer envelope to C.
    const mutatedVoteClaim: SignedClaim = {
      claim: { ...signed.claim, vote: 'blocked' },
      originSignature: signed.originSignature,
    }
    const envMutatedVote = await nodeB.sealEnvelope(mutatedVoteClaim, 'C')
    expect(await nodeC.openEnvelope(envMutatedVote)).toEqual({
      ok: false,
      reason: 'tampered_claim',
    })

    // Compromised forwarder alters the inner cell.
    const mutatedCellClaim: SignedClaim = {
      claim: { ...signed.claim, cell: [9, 9] },
      originSignature: signed.originSignature,
    }
    const envMutatedCell = await nodeB.sealEnvelope(mutatedCellClaim, 'C')
    expect(await nodeC.openEnvelope(envMutatedCell)).toEqual({
      ok: false,
      reason: 'tampered_claim',
    })

    // Compromised forwarder alters originSignature.
    const mutatedOriginSig: SignedClaim = {
      claim: signed.claim,
      originSignature: flipBase64UrlChar(signed.originSignature, 5),
    }
    const envMutatedSig = await nodeB.sealEnvelope(mutatedOriginSig, 'C')
    expect(await nodeC.openEnvelope(envMutatedSig)).toEqual({
      ok: false,
      reason: 'tampered_claim',
    })
  })

  it('rejects envelopes and forwarded claims from an old or different run with wrong_run', async () => {
    const oldRun = await createSecurityNetwork('run-old', ROBOT_IDS)
    const newRun = await createSecurityNetwork('run-new', ROBOT_IDS)

    const oldA = oldRun.getNode('A')!
    const newB = newRun.getNode('B')!
    const newC = newRun.getNode('C')!

    const oldSigned = await oldA.signClaim(
      makeClaim({ run: 'run-old', origin: 'A' })
    )
    const oldEnvelope = await oldA.sealEnvelope(oldSigned, 'B')

    // Outer envelope from old run rejected as wrong_run.
    expect(await newB.openEnvelope(oldEnvelope)).toEqual({
      ok: false,
      reason: 'wrong_run',
    })

    // Rewriting the outer run header fails because run-new has fresh ephemeral keys.
    const forgedRunHeader: Envelope = {
      ...oldEnvelope,
      run: 'run-new',
    }
    expect(await newB.openEnvelope(forgedRunHeader)).toEqual({
      ok: false,
      reason: 'tampered_envelope',
    })

    // Inner SignedClaim from old run re-sealed in new run is still rejected as wrong_run.
    const crossRunRelay = await newB.sealEnvelope(oldSigned, 'C')
    expect(await newC.openEnvelope(crossRunRelay)).toEqual({
      ok: false,
      reason: 'wrong_run',
    })
  })

  it('rejects exact envelope replay while accepting a fresh re-authenticated relay of a current claim', async () => {
    const net = await createSecurityNetwork('run-42', ROBOT_IDS)
    const nodeA = net.getNode('A')!
    const nodeB = net.getNode('B')!
    const nodeC = net.getNode('C')!

    const signed = await nodeA.signClaim(makeClaim({ origin: 'A', seq: 7 }))
    const firstEnvelope = await nodeA.sealEnvelope(signed, 'B')

    const firstOpen = await nodeB.openEnvelope(firstEnvelope)
    expect(firstOpen.ok).toBe(true)

    // Exact replay of the same envelope is rejected.
    const replayAttempt = await nodeB.openEnvelope(firstEnvelope)
    expect(replayAttempt).toEqual({ ok: false, reason: 'replay' })

    // Fresh re-authenticated seal by A (new envelopeId + IV + senderSignature) is accepted.
    const freshResend = await nodeA.sealEnvelope(signed, 'B')
    expect(freshResend.envelopeId).not.toBe(firstEnvelope.envelopeId)
    const resendOpen = await nodeB.openEnvelope(freshResend)
    expect(resendOpen.ok).toBe(true)

    // Fresh relay of the same SignedClaim from C to B is also accepted with sender === 'C'.
    const relayFromC = await nodeC.sealEnvelope(signed, 'B')
    const relayOpen = await nodeB.openEnvelope(relayFromC)
    expect(relayOpen.ok).toBe(true)
    if (relayOpen.ok) {
      expect(relayOpen.receipt.sender).toBe('C')
      expect(relayOpen.receipt.claim.origin).toBe('A')
    }
  })

  it('rejects unknown sender (invalid_sender) and unknown origin (invalid_origin)', async () => {
    const net = await createSecurityNetwork('run-42', ROBOT_IDS)
    const nodeA = net.getNode('A')!
    const nodeB = net.getNode('B')!
    const nodeC = net.getNode('C')!

    const signed = await nodeA.signClaim(makeClaim({ origin: 'A' }))
    const validEnv = await nodeA.sealEnvelope(signed, 'B')

    const unknownSenderEnv: Envelope = {
      ...validEnv,
      sender: 'ROGUE',
    }
    expect(await nodeB.openEnvelope(unknownSenderEnv)).toEqual({
      ok: false,
      reason: 'invalid_sender',
    })

    const unknownOriginClaim: SignedClaim = {
      claim: makeClaim({ origin: 'ROGUE' }),
      originSignature: signed.originSignature,
    }
    const envWithUnknownOrigin = await nodeB.sealEnvelope(
      unknownOriginClaim,
      'C'
    )
    expect(await nodeC.openEnvelope(envWithUnknownOrigin)).toEqual({
      ok: false,
      reason: 'invalid_origin',
    })
  })

  it('rejects structurally malformed envelopes with malformed', async () => {
    const net = await createSecurityNetwork('run-42', ROBOT_IDS)
    const nodeB = net.getNode('B')!

    const malformed = { run: 'run-42', sender: 'A' } as unknown as Envelope
    expect(await nodeB.openEnvelope(malformed)).toEqual({
      ok: false,
      reason: 'malformed',
    })
  })

  it('demonstrates authenticity != truth: a valid signed faulty sensor reading still passes verification', async () => {
    const net = await createSecurityNetwork('run-42', ROBOT_IDS)
    const nodeA = net.getNode('A')!
    const nodeB = net.getNode('B')!
    const nodeC = net.getNode('C')!
    const nodeF = net.getNode('F')!

    // Ground truth for corridor cell [3, 2] is 'clear', but authorised robot A's sensor is faulty and reports 'blocked'.
    const groundTruthVote = 'clear'
    const faultyClaim = makeClaim({
      origin: 'A',
      cell: [3, 2],
      vote: 'blocked',
    })
    expect(faultyClaim.vote).not.toBe(groundTruthVote)

    const signedFaulty = await nodeA.signClaim(faultyClaim)

    // B and C relay A's signed claim to F.
    const bOpened = await nodeB.openEnvelope(
      await nodeA.sealEnvelope(signedFaulty, 'B')
    )
    const cOpened = await nodeC.openEnvelope(
      await nodeA.sealEnvelope(signedFaulty, 'C')
    )
    expect(bOpened.ok && cOpened.ok).toBe(true)
    if (!bOpened.ok || !cOpened.ok) {
      throw new Error('Expected relays to verify')
    }

    const fromA = await nodeF.openEnvelope(
      await nodeA.sealEnvelope(signedFaulty, 'F')
    )
    const fromB = await nodeF.openEnvelope(
      await nodeB.sealEnvelope(bOpened.signedClaim, 'F')
    )
    const fromC = await nodeF.openEnvelope(
      await nodeC.sealEnvelope(cOpened.signedClaim, 'F')
    )

    expect(fromA.ok).toBe(true)
    expect(fromB.ok).toBe(true)
    expect(fromC.ok).toBe(true)
    if (fromA.ok && fromB.ok && fromC.ok) {
      // Transport proves authenticity (who sent and who originated), not sensor truth;
      // downstream origin-counting consensus uses origin === 'A' to avoid triple-counting.
      expect([
        fromA.receipt.sender,
        fromB.receipt.sender,
        fromC.receipt.sender,
      ]).toEqual(['A', 'B', 'C'])
      expect([
        fromA.receipt.claim.origin,
        fromB.receipt.claim.origin,
        fromC.receipt.claim.origin,
      ]).toEqual(['A', 'A', 'A'])
      expect(fromA.receipt.claim.vote).toBe('blocked')
    }
  })

  it('keeps private keys strictly encapsulated and enforces local origin signing', async () => {
    const net = await createSecurityNetwork('run-42', ROBOT_IDS)
    const nodeA = net.getNode('A')!

    expect(Object.keys(nodeA).sort()).toEqual([
      'id',
      'openEnvelope',
      'run',
      'sealEnvelope',
      'signClaim',
    ])
    expect(Object.keys(net).sort()).toEqual(['getNode', 'robotIds', 'run'])

    await expect(
      nodeA.signClaim(makeClaim({ origin: 'B' }))
    ).rejects.toThrow()
    await expect(
      nodeA.signClaim(makeClaim({ run: 'other-run', origin: 'A' }))
    ).rejects.toThrow()
  })

  it('pads ciphertexts to a constant length so passive observers cannot distinguish clear vs blocked', async () => {
    const net = await createSecurityNetwork('run-42', ROBOT_IDS)
    const nodeA = net.getNode('A')!

    const clearSingle = await nodeA.signClaim(
      makeClaim({ origin: 'A', seq: 1, tick: 2, cell: [3, 4], vote: 'clear' })
    )
    const blockedDouble = await nodeA.signClaim(
      makeClaim({ origin: 'A', seq: 99, tick: 42, cell: [11, 10], vote: 'blocked' })
    )

    const envClear = await nodeA.sealEnvelope(clearSingle, 'F')
    const envBlocked = await nodeA.sealEnvelope(blockedDouble, 'F')

    expect(envClear.ciphertext.length).toBe(envBlocked.ciphertext.length)
  })
})
