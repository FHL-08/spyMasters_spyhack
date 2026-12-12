import type {
  Claim,
  CreateSecurityNetwork,
  Envelope,
  Receipt,
  RejectReason,
  SecurityNetwork,
  SecurityNode,
  SignedClaim,
  VerifyResult,
  Vote,
} from '../contracts/index.ts'

const EC_CURVE = 'P-256'
const HASH_ALGORITHM = 'SHA-256'
const AES_KEY_LENGTH_BITS = 256
const ECDH_SHARED_BITS = 256
const IV_BYTE_LENGTH = 12
const ENVELOPE_ID_BYTE_LENGTH = 16
const GCM_TAG_LENGTH_BITS = 128
const GCM_MIN_CIPHERTEXT_BYTES = GCM_TAG_LENGTH_BITS / 8

const DOMAIN_CLAIM = 'odd-v1-claim'
const DOMAIN_ENVELOPE = 'odd-v1-envelope'
const DOMAIN_AAD = 'odd-v1-aad'
const DOMAIN_HKDF_INFO = 'odd-v1-hkdf-info'
const DOMAIN_HKDF_SALT = 'odd-v1-hkdf-salt'

const BASE64URL_ALPHABET =
  'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_'

const BASE64URL_LOOKUP = (() => {
  const table = new Int16Array(128).fill(-1)
  for (let i = 0; i < BASE64URL_ALPHABET.length; i += 1) {
    table[BASE64URL_ALPHABET.charCodeAt(i)] = i
  }
  return table
})()

const textEncoder = new TextEncoder()
const textDecoder = new TextDecoder('utf-8', { fatal: true })

interface PublicIdentity {
  readonly id: string
  readonly verifyKey: CryptoKey
  readonly ecdhPublicKey: CryptoKey
}

interface PrivateIdentity {
  readonly id: string
  readonly signKey: CryptoKey
  readonly ecdhPrivateKey: CryptoKey
}

function getWebCrypto(): Crypto {
  const cryptoApi = globalThis.crypto
  if (
    !cryptoApi ||
    typeof cryptoApi.getRandomValues !== 'function' ||
    !cryptoApi.subtle
  ) {
    throw new Error('Web Crypto API (crypto.subtle and crypto.getRandomValues) is unavailable')
  }
  return cryptoApi
}

function encodeUtf8(value: string): Uint8Array<ArrayBuffer> {
  const encoded = textEncoder.encode(value)
  const copy = new Uint8Array(new ArrayBuffer(encoded.byteLength))
  copy.set(encoded)
  return copy
}

function bytesToBase64Url(bytes: Uint8Array): string {
  let output = ''
  const length = bytes.length

  for (let i = 0; i < length; i += 3) {
    const b0 = bytes[i]
    const hasB1 = i + 1 < length
    const hasB2 = i + 2 < length
    const b1 = hasB1 ? bytes[i + 1] : 0
    const b2 = hasB2 ? bytes[i + 2] : 0

    const triple = (b0 << 16) | (b1 << 8) | b2
    output += BASE64URL_ALPHABET[(triple >> 18) & 0x3f]
    output += BASE64URL_ALPHABET[(triple >> 12) & 0x3f]
    if (hasB1) {
      output += BASE64URL_ALPHABET[(triple >> 6) & 0x3f]
    }
    if (hasB2) {
      output += BASE64URL_ALPHABET[triple & 0x3f]
    }
  }

  return output
}

function base64UrlToBytes(encoded: string): Uint8Array<ArrayBuffer> | null {
  if (encoded.length === 0 || encoded.length % 4 === 1) {
    return null
  }

  const outputLength = Math.floor((encoded.length * 3) / 4)
  const output = new Uint8Array(new ArrayBuffer(outputLength))
  let outIndex = 0

  for (let i = 0; i < encoded.length; i += 4) {
    const c0 = decodeBase64UrlChar(encoded, i)
    const c1 = decodeBase64UrlChar(encoded, i + 1)
    if (c0 < 0 || c1 < 0) {
      return null
    }

    const hasC2 = i + 2 < encoded.length
    const hasC3 = i + 3 < encoded.length
    const c2 = hasC2 ? decodeBase64UrlChar(encoded, i + 2) : 0
    const c3 = hasC3 ? decodeBase64UrlChar(encoded, i + 3) : 0
    if (c2 < 0 || c3 < 0) {
      return null
    }

    if (!hasC2 && (c1 & 0x0f) !== 0) {
      return null
    }
    if (hasC2 && !hasC3 && (c2 & 0x03) !== 0) {
      return null
    }

    const triple = (c0 << 18) | (c1 << 12) | (c2 << 6) | c3
    output[outIndex] = (triple >> 16) & 0xff
    outIndex += 1
    if (hasC2) {
      output[outIndex] = (triple >> 8) & 0xff
      outIndex += 1
    }
    if (hasC3) {
      output[outIndex] = triple & 0xff
      outIndex += 1
    }
  }

  return output
}

function decodeBase64UrlChar(input: string, index: number): number {
  const code = input.charCodeAt(index)
  if (code >= BASE64URL_LOOKUP.length) {
    return -1
  }
  return BASE64URL_LOOKUP[code]
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0
}

function isValidVote(value: unknown): value is Vote {
  return value === 'clear' || value === 'blocked'
}

function normalizeNumber(value: number): number {
  return Object.is(value, -0) ? 0 : value
}

function parseClaim(value: unknown): Claim | null {
  if (typeof value !== 'object' || value === null) {
    return null
  }
  const candidate = value as Record<string, unknown>
  if (
    !isNonEmptyString(candidate.run) ||
    !isNonEmptyString(candidate.origin) ||
    typeof candidate.seq !== 'number' ||
    !Number.isSafeInteger(candidate.seq) ||
    candidate.seq < 0 ||
    typeof candidate.tick !== 'number' ||
    !Number.isSafeInteger(candidate.tick) ||
    candidate.tick < 0 ||
    !isValidVote(candidate.vote) ||
    !Array.isArray(candidate.cell) ||
    candidate.cell.length !== 2 ||
    typeof candidate.cell[0] !== 'number' ||
    typeof candidate.cell[1] !== 'number' ||
    !Number.isFinite(candidate.cell[0]) ||
    !Number.isFinite(candidate.cell[1])
  ) {
    return null
  }

  return {
    run: candidate.run,
    origin: candidate.origin,
    seq: normalizeNumber(candidate.seq),
    tick: normalizeNumber(candidate.tick),
    cell: [
      normalizeNumber(candidate.cell[0]),
      normalizeNumber(candidate.cell[1]),
    ],
    vote: candidate.vote,
  }
}

function parseSignedClaim(value: unknown): SignedClaim | null {
  if (typeof value !== 'object' || value === null) {
    return null
  }
  const candidate = value as Record<string, unknown>
  if (!isNonEmptyString(candidate.originSignature)) {
    return null
  }
  const claim = parseClaim(candidate.claim)
  if (!claim) {
    return null
  }
  return {
    claim,
    originSignature: candidate.originSignature,
  }
}

function isValidEnvelopeStructure(value: unknown): value is Envelope {
  if (typeof value !== 'object' || value === null) {
    return false
  }
  const candidate = value as Record<string, unknown>
  return (
    isNonEmptyString(candidate.run) &&
    isNonEmptyString(candidate.envelopeId) &&
    isNonEmptyString(candidate.sender) &&
    isNonEmptyString(candidate.recipient) &&
    isNonEmptyString(candidate.iv) &&
    isNonEmptyString(candidate.ciphertext) &&
    isNonEmptyString(candidate.senderSignature)
  )
}

function canonicalClaimBytes(claim: Claim): Uint8Array<ArrayBuffer> {
  return encodeUtf8(
    JSON.stringify([
      DOMAIN_CLAIM,
      claim.run,
      claim.origin,
      claim.seq,
      claim.tick,
      claim.cell[0],
      claim.cell[1],
      claim.vote,
    ])
  )
}

function canonicalEnvelopeAuthBytes(envelope: {
  readonly run: string
  readonly envelopeId: string
  readonly sender: string
  readonly recipient: string
  readonly iv: string
  readonly ciphertext: string
}): Uint8Array<ArrayBuffer> {
  return encodeUtf8(
    JSON.stringify([
      DOMAIN_ENVELOPE,
      envelope.run,
      envelope.envelopeId,
      envelope.sender,
      envelope.recipient,
      envelope.iv,
      envelope.ciphertext,
    ])
  )
}

function buildAadBytes(
  run: string,
  envelopeId: string,
  sender: string,
  recipient: string
): Uint8Array<ArrayBuffer> {
  return encodeUtf8(
    JSON.stringify([DOMAIN_AAD, run, envelopeId, sender, recipient])
  )
}

function reject(reason: RejectReason): VerifyResult {
  return { ok: false, reason }
}

async function generateNodeKeys(
  subtle: SubtleCrypto,
  id: string
): Promise<{ publicIdentity: PublicIdentity; privateIdentity: PrivateIdentity }> {
  const [signingKeyPair, exchangeKeyPair] = await Promise.all([
    subtle.generateKey(
      { name: 'ECDSA', namedCurve: EC_CURVE },
      false,
      ['sign', 'verify']
    ),
    subtle.generateKey(
      { name: 'ECDH', namedCurve: EC_CURVE },
      false,
      ['deriveBits']
    ),
  ])

  return {
    publicIdentity: {
      id,
      verifyKey: signingKeyPair.publicKey,
      ecdhPublicKey: exchangeKeyPair.publicKey,
    },
    privateIdentity: {
      id,
      signKey: signingKeyPair.privateKey,
      ecdhPrivateKey: exchangeKeyPair.privateKey,
    },
  }
}

async function deriveEnvelopeAesKey(
  subtle: SubtleCrypto,
  hkdfBaseKey: CryptoKey,
  run: string,
  sender: string,
  recipient: string,
  envelopeId: string,
  usage: 'encrypt' | 'decrypt'
): Promise<CryptoKey> {
  const salt = encodeUtf8(JSON.stringify([DOMAIN_HKDF_SALT, run, envelopeId]))
  const info = encodeUtf8(
    JSON.stringify([DOMAIN_HKDF_INFO, run, sender, recipient, envelopeId])
  )

  return subtle.deriveKey(
    {
      name: 'HKDF',
      hash: HASH_ALGORITHM,
      salt,
      info,
    },
    hkdfBaseKey,
    {
      name: 'AES-GCM',
      length: AES_KEY_LENGTH_BITS,
    },
    false,
    [usage]
  )
}

function createSecurityNode(
  cryptoApi: Crypto,
  run: string,
  privateIdentity: PrivateIdentity,
  publicDirectory: ReadonlyMap<string, PublicIdentity>
): SecurityNode {
  const subtle = cryptoApi.subtle
  const seenEnvelopeIds = new Set<string>()
  const pairwiseHkdfCache = new Map<string, Promise<CryptoKey>>()

  function getPairwiseHkdfKey(peerId: string): Promise<CryptoKey> {
    const cached = pairwiseHkdfCache.get(peerId)
    if (cached) {
      return cached
    }

    const peer = publicDirectory.get(peerId)
    if (!peer) {
      throw new Error(`Unknown peer identity: ${peerId}`)
    }

    const derived = subtle
      .deriveBits(
        {
          name: 'ECDH',
          public: peer.ecdhPublicKey,
        },
        privateIdentity.ecdhPrivateKey,
        ECDH_SHARED_BITS
      )
      .then((sharedBits) =>
        subtle.importKey('raw', sharedBits, 'HKDF', false, ['deriveKey'])
      )

    pairwiseHkdfCache.set(peerId, derived)
    return derived
  }

  async function signClaim(claim: Claim): Promise<SignedClaim> {
    const parsed = parseClaim(claim)
    if (!parsed) {
      throw new Error('Cannot sign malformed claim')
    }
    if (parsed.run !== run) {
      throw new Error(
        `Claim run "${parsed.run}" does not match node run "${run}"`
      )
    }
    if (parsed.origin !== privateIdentity.id) {
      throw new Error(
        `Claim origin "${parsed.origin}" does not match signing node "${privateIdentity.id}"`
      )
    }

    const signatureBuffer = await subtle.sign(
      { name: 'ECDSA', hash: HASH_ALGORITHM },
      privateIdentity.signKey,
      canonicalClaimBytes(parsed)
    )

    return Object.freeze({
      claim: parsed,
      originSignature: bytesToBase64Url(new Uint8Array(signatureBuffer)),
    })
  }

  async function sealEnvelope(
    signedClaim: SignedClaim,
    recipient: string
  ): Promise<Envelope> {
    const parsed = parseSignedClaim(signedClaim)
    if (!parsed) {
      throw new Error('Cannot seal malformed signed claim')
    }
    if (!publicDirectory.has(recipient)) {
      throw new Error(`Unknown recipient "${recipient}" in run "${run}"`)
    }

    const envelopeIdBytes = new Uint8Array(new ArrayBuffer(ENVELOPE_ID_BYTE_LENGTH))
    cryptoApi.getRandomValues(envelopeIdBytes)
    const envelopeId = bytesToBase64Url(envelopeIdBytes)

    const ivBytes = new Uint8Array(new ArrayBuffer(IV_BYTE_LENGTH))
    cryptoApi.getRandomValues(ivBytes)
    const iv = bytesToBase64Url(ivBytes)

    const hkdfBaseKey = await getPairwiseHkdfKey(recipient)
    const aesKey = await deriveEnvelopeAesKey(
      subtle,
      hkdfBaseKey,
      run,
      privateIdentity.id,
      recipient,
      envelopeId,
      'encrypt'
    )

    const rawPlaintext = encodeUtf8(
      JSON.stringify({
        claim: parsed.claim,
        originSignature: parsed.originSignature,
      })
    )
    const PADDED_PLAINTEXT_BYTES = 512
    if (4 + rawPlaintext.byteLength > PADDED_PLAINTEXT_BYTES) {
      throw new Error('SignedClaim exceeds fixed padded plaintext budget')
    }
    const paddedBuffer = new ArrayBuffer(PADDED_PLAINTEXT_BYTES)
    const paddedView = new DataView(paddedBuffer)
    paddedView.setUint32(0, rawPlaintext.byteLength, false)
    const plaintext = new Uint8Array(paddedBuffer)
    plaintext.set(rawPlaintext, 4)

    const aad = buildAadBytes(run, envelopeId, privateIdentity.id, recipient)

    const ciphertextBuffer = await subtle.encrypt(
      {
        name: 'AES-GCM',
        iv: ivBytes,
        additionalData: aad,
        tagLength: GCM_TAG_LENGTH_BITS,
      },
      aesKey,
      plaintext
    )
    const ciphertext = bytesToBase64Url(new Uint8Array(ciphertextBuffer))

    const unsignedEnvelope = {
      run,
      envelopeId,
      sender: privateIdentity.id,
      recipient,
      iv,
      ciphertext,
    }
    const senderSigBuffer = await subtle.sign(
      { name: 'ECDSA', hash: HASH_ALGORITHM },
      privateIdentity.signKey,
      canonicalEnvelopeAuthBytes(unsignedEnvelope)
    )

    return Object.freeze({
      ...unsignedEnvelope,
      senderSignature: bytesToBase64Url(new Uint8Array(senderSigBuffer)),
    })
  }

  async function openEnvelope(envelope: Envelope): Promise<VerifyResult> {
    if (!isValidEnvelopeStructure(envelope)) {
      return reject('malformed')
    }

    if (envelope.run !== run) {
      return reject('wrong_run')
    }

    if (envelope.recipient !== privateIdentity.id) {
      return reject('wrong_recipient')
    }

    const senderIdentity = publicDirectory.get(envelope.sender)
    if (!senderIdentity) {
      return reject('invalid_sender')
    }

    const senderSigBytes = base64UrlToBytes(envelope.senderSignature)
    if (!senderSigBytes) {
      return reject('tampered_envelope')
    }

    const senderValid = await subtle.verify(
      { name: 'ECDSA', hash: HASH_ALGORITHM },
      senderIdentity.verifyKey,
      senderSigBytes,
      canonicalEnvelopeAuthBytes(envelope)
    )
    if (!senderValid) {
      return reject('tampered_envelope')
    }

    if (seenEnvelopeIds.has(envelope.envelopeId)) {
      return reject('replay')
    }

    const ivBytes = base64UrlToBytes(envelope.iv)
    const ciphertextBytes = base64UrlToBytes(envelope.ciphertext)
    if (
      !ivBytes ||
      ivBytes.byteLength !== IV_BYTE_LENGTH ||
      !ciphertextBytes ||
      ciphertextBytes.byteLength < GCM_MIN_CIPHERTEXT_BYTES
    ) {
      return reject('tampered_envelope')
    }

    let plaintextBytes: ArrayBuffer
    try {
      const hkdfBaseKey = await getPairwiseHkdfKey(envelope.sender)
      const aesKey = await deriveEnvelopeAesKey(
        subtle,
        hkdfBaseKey,
        envelope.run,
        envelope.sender,
        envelope.recipient,
        envelope.envelopeId,
        'decrypt'
      )
      const aad = buildAadBytes(
        envelope.run,
        envelope.envelopeId,
        envelope.sender,
        envelope.recipient
      )
      plaintextBytes = await subtle.decrypt(
        {
          name: 'AES-GCM',
          iv: ivBytes,
          additionalData: aad,
          tagLength: GCM_TAG_LENGTH_BITS,
        },
        aesKey,
        ciphertextBytes
      )
    } catch {
      return reject('tampered_envelope')
    }

    let parsedPayload: unknown
    try {
      const PADDED_PLAINTEXT_BYTES = 512
      if (plaintextBytes.byteLength !== PADDED_PLAINTEXT_BYTES) {
        return reject('malformed')
      }
      const paddedView = new DataView(plaintextBytes)
      const rawLength = paddedView.getUint32(0, false)
      if (4 + rawLength > PADDED_PLAINTEXT_BYTES) {
        return reject('malformed')
      }
      const decodedText = textDecoder.decode(new Uint8Array(plaintextBytes, 4, rawLength))
      parsedPayload = JSON.parse(decodedText) as unknown
    } catch {
      return reject('malformed')
    }

    const signedClaim = parseSignedClaim(parsedPayload)
    if (!signedClaim) {
      return reject('malformed')
    }

    if (signedClaim.claim.run !== run) {
      return reject('wrong_run')
    }

    const originIdentity = publicDirectory.get(signedClaim.claim.origin)
    if (!originIdentity) {
      return reject('invalid_origin')
    }

    const originSigBytes = base64UrlToBytes(signedClaim.originSignature)
    if (!originSigBytes) {
      return reject('tampered_claim')
    }

    const originValid = await subtle.verify(
      { name: 'ECDSA', hash: HASH_ALGORITHM },
      originIdentity.verifyKey,
      originSigBytes,
      canonicalClaimBytes(signedClaim.claim)
    )
    if (!originValid) {
      return reject('tampered_claim')
    }

    seenEnvelopeIds.add(envelope.envelopeId)

    const receipt: Receipt = {
      sender: envelope.sender,
      claim: {
        run: signedClaim.claim.run,
        origin: signedClaim.claim.origin,
        seq: signedClaim.claim.seq,
        tick: signedClaim.claim.tick,
        cell: [signedClaim.claim.cell[0], signedClaim.claim.cell[1]],
        vote: signedClaim.claim.vote,
      },
    }

    return {
      ok: true,
      receipt,
      signedClaim,
    }
  }

  return Object.freeze({
    id: privateIdentity.id,
    run,
    signClaim,
    sealEnvelope,
    openEnvelope,
  })
}

export const createSecurityNetwork: CreateSecurityNetwork = async (
  run: string,
  robotIds: readonly string[]
): Promise<SecurityNetwork> => {
  if (!isNonEmptyString(run) || run.trim().length === 0) {
    throw new Error('Run identifier must be a non-empty string')
  }
  if (!Array.isArray(robotIds) || robotIds.length === 0) {
    throw new Error('robotIds must be a non-empty array of robot identifiers')
  }

  const uniqueIds: string[] = []
  const idSet = new Set<string>()
  for (const id of robotIds) {
    if (!isNonEmptyString(id) || id.trim().length === 0) {
      throw new Error('Each robot identifier must be a non-empty string')
    }
    if (idSet.has(id)) {
      throw new Error(`Duplicate robot identifier: "${id}"`)
    }
    idSet.add(id)
    uniqueIds.push(id)
  }

  const cryptoApi = getWebCrypto()
  const generated = await Promise.all(
    uniqueIds.map((id) => generateNodeKeys(cryptoApi.subtle, id))
  )

  const publicDirectory = new Map<string, PublicIdentity>()
  for (const entry of generated) {
    publicDirectory.set(entry.publicIdentity.id, entry.publicIdentity)
  }

  const nodes = new Map<string, SecurityNode>()
  for (const entry of generated) {
    nodes.set(
      entry.privateIdentity.id,
      createSecurityNode(cryptoApi, run, entry.privateIdentity, publicDirectory)
    )
  }

  const frozenIds = Object.freeze([...uniqueIds])

  return Object.freeze({
    run,
    robotIds: frozenIds,
    getNode(id: string): SecurityNode | undefined {
      return nodes.get(id)
    },
  })
}
