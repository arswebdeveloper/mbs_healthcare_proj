const crypto = require('node:crypto');
const { subtle } = globalThis.crypto;

const HANDSHAKE_TTL_MS = 5 * 60 * 1000;
const keyStore = new Map();

function b64Encode(buf) {
  return Buffer.from(buf).toString('base64');
}

function b64Decode(str) {
  return new Uint8Array(Buffer.from(str, 'base64'));
}

async function sha256Hex(text) {
  const bytes = new TextEncoder().encode(text);
  const digest = await subtle.digest('SHA-256', bytes);
  return Buffer.from(digest).toString('hex');
}

function hashPasswordSalted(passwordSha256Hex, salt) {
  return crypto
    .createHash('sha256')
    .update(`${salt}:${passwordSha256Hex}`)
    .digest('hex');
}

function hashPasswordScrypt(passwordSha256Hex, salt) {
  const derived = crypto
    .scryptSync(String(passwordSha256Hex), String(salt), 64)
    .toString('hex');
  return `scrypt$v1$${derived}`;
}

function verifyStoredPassword(passwordSha256Hex, salt, storedHash) {
  if (typeof storedHash !== 'string' || !storedHash) {
    return { valid: false, needsUpgrade: false };
  }
  if (storedHash.startsWith('scrypt$v1$')) {
    const expected = hashPasswordScrypt(passwordSha256Hex, salt);
    if (expected.length !== storedHash.length) {
      return { valid: false, needsUpgrade: false };
    }
    const ok = crypto.timingSafeEqual(
      Buffer.from(expected, 'utf8'),
      Buffer.from(storedHash, 'utf8')
    );
    return { valid: ok, needsUpgrade: false };
  }
  const legacy = hashPasswordSalted(passwordSha256Hex, salt);
  if (legacy.length !== storedHash.length) {
    return { valid: false, needsUpgrade: false };
  }
  const ok = crypto.timingSafeEqual(
    Buffer.from(legacy, 'utf8'),
    Buffer.from(storedHash, 'utf8')
  );
  return { valid: ok, needsUpgrade: ok };
}

function hashOtpSalted(otp, salt) {
  return crypto
    .createHash('sha256')
    .update(`${salt}:${otp}`)
    .digest('hex');
}

async function createHandshakeKey(keyRepo) {
  const now = Date.now();
  if (!keyRepo) {
    for (const [k, v] of keyStore.entries()) {
      if (v.expiresAt < now) keyStore.delete(k);
    }
  }

  const keyPair = await subtle.generateKey(
    { name: 'ECDH', namedCurve: 'P-256' },
    true,
    ['deriveBits']
  );

  const publicJwk = await subtle.exportKey('jwk', keyPair.publicKey);
  const privateJwk = await subtle.exportKey('jwk', keyPair.privateKey);
  const keyId = crypto.randomUUID();
  const expiresAt = now + HANDSHAKE_TTL_MS;

  if (keyRepo) {
    await keyRepo.set(keyId, { privateJwk, expiresAt });
  } else {
    keyStore.set(keyId, { privateJwk, expiresAt });
  }

  return { keyId, serverPublicKeyJwk: publicJwk, expiresAt };
}

async function deriveSharedAesKey(serverPrivateKey, clientPubJwk, keyId) {
  const clientPublicKey = await subtle.importKey(
    'jwk',
    clientPubJwk,
    { name: 'ECDH', namedCurve: 'P-256' },
    false,
    []
  );

  const sharedBits = await subtle.deriveBits(
    { name: 'ECDH', public: clientPublicKey },
    serverPrivateKey,
    256
  );

  const contextBytes = new TextEncoder().encode(`|${keyId}`);
  const combined = new Uint8Array(sharedBits.byteLength + contextBytes.byteLength);
  combined.set(new Uint8Array(sharedBits), 0);
  combined.set(contextBytes, sharedBits.byteLength);

  const derivedRaw = await subtle.digest('SHA-256', combined);
  return subtle.importKey(
    'raw',
    derivedRaw,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
}

async function decryptRequestEnvelope(envelope, keyRepo) {
  const { keyId, clientPub, iv, ct, digest } = envelope || {};
  if (!keyId || !clientPub || !iv || !ct || !digest) {
    throw new Error('Malformed encrypted payload.');
  }

  const entry = keyRepo ? await keyRepo.get(keyId) : keyStore.get(keyId);
  if (!entry || entry.expiresAt < Date.now()) {
    throw new Error('Security handshake expired. Please retry.');
  }

  const expectedDigest = await sha256Hex(`${iv}.${ct}.${keyId}`);
  if (expectedDigest !== digest) {
    throw new Error('Payload integrity verification failed.');
  }

  const serverPrivateKey = await subtle.importKey(
    'jwk',
    entry.privateJwk,
    { name: 'ECDH', namedCurve: 'P-256' },
    false,
    ['deriveBits']
  );
  const aesKey = await deriveSharedAesKey(serverPrivateKey, clientPub, keyId);
  const plainBuf = await subtle.decrypt(
    { name: 'AES-GCM', iv: b64Decode(iv) },
    aesKey,
    b64Decode(ct)
  );

  const data = JSON.parse(new TextDecoder().decode(plainBuf));
  return { data, aesKey, keyId };
}

async function encryptResponsePayload(payloadObj, aesKey, keyId) {
  const iv = crypto.randomBytes(12);
  const plainBytes = new TextEncoder().encode(JSON.stringify(payloadObj));
  const cipherBuf = await subtle.encrypt(
    { name: 'AES-GCM', iv },
    aesKey,
    plainBytes
  );
  const ivB64 = b64Encode(iv);
  const ctB64 = b64Encode(cipherBuf);
  const digest = await sha256Hex(`${ivB64}.${ctB64}.${keyId}`);
  return { iv: ivB64, ct: ctB64, digest };
}

module.exports = {
  sha256Hex,
  hashPasswordSalted,
  hashPasswordScrypt,
  verifyStoredPassword,
  hashOtpSalted,
  createHandshakeKey,
  decryptRequestEnvelope,
  encryptResponsePayload,
};
