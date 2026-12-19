const path = require('node:path');
const fs = require('node:fs');
const crypto = require('node:crypto');

require('dotenv').config({ path: path.join(__dirname, '.env') });

const express = require('express');
const {
  hashPasswordSalted,
  hashPasswordScrypt,
  verifyStoredPassword,
  createHandshakeKey,
  decryptRequestEnvelope,
  encryptResponsePayload,
} = require('./crypto-envelope');
const {
  readStoreAsync,
  writeStoreAsync,
  setFirestoreDb,
  loadSeedProducts,
  getMonthKey,
  getMonthLabel,
} = require('./store');
const { sendEnquiryNotification } = require('./mailer');
const { sendDedicatedOtpEmail } = require('./otp-mailer');

const app = express();
app.disable('x-powered-by');
const PORT = Number(process.env.PORT || 3000);

// Global Security Headers (all routes)
app.use((req, res, next) => {
  res.removeHeader('X-Powered-By');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader(
    'Permissions-Policy',
    'camera=(), microphone=(), geolocation=(), payment=(), usb=()'
  );
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
  res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
  res.setHeader(
    'Strict-Transport-Security',
    'max-age=63072000; includeSubDomains; preload'
  );
  res.setHeader(
    'Content-Security-Policy',
    "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; connect-src 'self' https://api.emailjs.com; form-action 'self'; frame-ancestors 'none'; base-uri 'self'; object-src 'none'"
  );
  if (req.path.startsWith('/api/')) {
    res.setHeader('Cache-Control', 'no-store');
  }

  const origin = req.headers.origin;
  if (origin && /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(origin)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Access-Control-Allow-Credentials', 'true');
    res.setHeader(
      'Access-Control-Allow-Headers',
      'Content-Type, Authorization, X-MBS-CSRF'
    );
    res.setHeader(
      'Access-Control-Allow-Methods',
      'GET, POST, PUT, PATCH, DELETE, OPTIONS'
    );
  }
  if (req.method === 'OPTIONS') {
    res.sendStatus(204);
    return;
  }
  next();
});

app.use(express.json({ limit: '12mb' }));

// Ephemeral state (backed by Firestore when running inside Firebase Cloud Functions)
const inMemoryHandshakeKeys = new Map();
const inMemorySessions = new Map();
const SESSION_TTL_MS = 12 * 60 * 60 * 1000;
const inMemoryOtpChallenges = new Map();
const OTP_TTL_MS = 15 * 60 * 1000;
const lastTestOtpByChallenge = new Map();
const rateBuckets = new Map();

let firestoreDb = null;

function configureCloudBackend(db) {
  firestoreDb = db || null;
  setFirestoreDb(firestoreDb);
}

const handshakeKeyRepo = {
  async get(keyId) {
    if (!firestoreDb) {
      return inMemoryHandshakeKeys.get(keyId) || null;
    }
    const snap = await firestoreDb
      .collection('mbs_ephemeral')
      .doc(`hs_${keyId}`)
      .get();
    return snap.exists ? snap.data() : null;
  },
  async set(keyId, entry) {
    if (!firestoreDb) {
      inMemoryHandshakeKeys.set(keyId, entry);
      if (inMemoryHandshakeKeys.size > 300) {
        const now = Date.now();
        for (const [k, v] of inMemoryHandshakeKeys.entries()) {
          if (v.createdAt < now - 10 * 60 * 1000) inMemoryHandshakeKeys.delete(k);
        }
      }
      return;
    }
    await firestoreDb
      .collection('mbs_ephemeral')
      .doc(`hs_${keyId}`)
      .set({
        kind: 'handshake',
        privateJwk: entry.privateJwk,
        createdAt: entry.createdAt,
      });
  },
};

const sessionRepo = {
  async get(token) {
    if (!firestoreDb) {
      return inMemorySessions.get(token) || null;
    }
    const snap = await firestoreDb
      .collection('mbs_ephemeral')
      .doc(`sess_${token}`)
      .get();
    return snap.exists ? snap.data() : null;
  },
  async set(token, sess) {
    if (!firestoreDb) {
      inMemorySessions.set(token, sess);
      return;
    }
    await firestoreDb
      .collection('mbs_ephemeral')
      .doc(`sess_${token}`)
      .set({ kind: 'session', ...sess });
  },
  async delete(token) {
    if (!firestoreDb) {
      inMemorySessions.delete(token);
      return;
    }
    await firestoreDb.collection('mbs_ephemeral').doc(`sess_${token}`).delete();
  },
  async revokeByUserId(userId) {
    if (!firestoreDb) {
      for (const [tok, s] of inMemorySessions.entries()) {
        if (s.userId === userId) inMemorySessions.delete(tok);
      }
      return;
    }
    const qs = await firestoreDb
      .collection('mbs_ephemeral')
      .where('kind', '==', 'session')
      .where('userId', '==', userId)
      .get();
    if (qs.empty) return;
    const batch = firestoreDb.batch();
    qs.forEach((doc) => batch.delete(doc.ref));
    await batch.commit();
  },
};

const otpRepo = {
  async get(challengeId) {
    if (!firestoreDb) {
      return inMemoryOtpChallenges.get(challengeId) || null;
    }
    const snap = await firestoreDb
      .collection('mbs_ephemeral')
      .doc(`otp_${challengeId}`)
      .get();
    return snap.exists ? snap.data() : null;
  },
  async set(challengeId, data) {
    if (!firestoreDb) {
      inMemoryOtpChallenges.set(challengeId, data);
      return;
    }
    await firestoreDb
      .collection('mbs_ephemeral')
      .doc(`otp_${challengeId}`)
      .set({ kind: 'otp', ...data });
  },
  async delete(challengeId) {
    if (!firestoreDb) {
      inMemoryOtpChallenges.delete(challengeId);
      return;
    }
    await firestoreDb.collection('mbs_ephemeral').doc(`otp_${challengeId}`).delete();
  },
};

function checkRateLimit(bucketKey, maxAttempts, windowMs) {
  const now = Date.now();
  const entry = rateBuckets.get(bucketKey);
  if (!entry || entry.resetAt <= now) {
    rateBuckets.set(bucketKey, { count: 1, resetAt: now + windowMs });
    return true;
  }
  if (entry.count >= maxAttempts) {
    return false;
  }
  entry.count += 1;
  return true;
}

function getClientIp(req) {
  const xff = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim();
  return xff || req.socket?.remoteAddress || 'local';
}

function stripCrLf(val, maxLen = 200) {
  return String(val || '')
    .replace(/[\r\n\t\u0000-\u001f\u007f]+/g, ' ')
    .trim()
    .slice(0, maxLen);
}

function maskEmailAddress(email) {
  const [local, domain] = String(email).split('@');
  if (!local || !domain) return email;
  const visible = local.slice(0, Math.min(2, local.length));
  return `${visible}${'*'.repeat(Math.max(2, local.length - visible.length))}@${domain}`;
}

function maskPhoneNumber(phone) {
  const str = String(phone || '').trim();
  if (str.length <= 4) return '****';
  return `${str.slice(0, Math.min(3, str.length - 4))} ******${str.slice(-4)}`;
}

function maskMailDto(m) {
  return {
    id: m.id,
    name: m.name,
    phone: maskPhoneNumber(m.phone),
    email: m.email ? maskEmailAddress(m.email) : undefined,
    product: m.product,
    quantity: m.quantity,
    message: m.message,
    source: m.source,
    createdAt: m.createdAt,
    status: m.status,
    isMasked: true,
  };
}

function parseCookies(req) {
  const raw = String(req.headers.cookie || '');
  const out = {};
  for (const part of raw.split(';')) {
    const idx = part.indexOf('=');
    if (idx > 0) {
      out[part.slice(0, idx).trim()] = decodeURIComponent(part.slice(idx + 1).trim());
    }
  }
  return out;
}

function isHttpsRequest(req) {
  return Boolean(
    req.secure || String(req.headers['x-forwarded-proto'] || '').toLowerCase() === 'https'
  );
}

function setSessionCookie(req, res, token) {
  // Firebase Hosting strips every cookie except "__session" before forwarding to Cloud Functions
  const parts = [
    `__session=${encodeURIComponent(token)}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Strict',
    `Max-Age=${Math.floor(SESSION_TTL_MS / 1000)}`,
  ];
  if (isHttpsRequest(req)) {
    parts.push('Secure');
  }
  res.setHeader('Set-Cookie', parts.join('; '));
}

function clearSessionCookie(req, res) {
  const parts = [
    '__session=',
    'Path=/',
    'HttpOnly',
    'SameSite=Strict',
    'Max-Age=0',
  ];
  if (isHttpsRequest(req)) {
    parts.push('Secure');
  }
  res.setHeader('Set-Cookie', parts.join('; '));
}

function recordSecurityEvent(store, { type, email, name, detail }) {
  if (!store.analytics) {
    store.analytics = { monthly: [], mails: [], productInterests: [], securityEvents: [] };
  }
  if (!Array.isArray(store.analytics.securityEvents)) {
    store.analytics.securityEvents = [];
  }
  store.analytics.securityEvents.unshift({
    id: `sec-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`,
    type,
    email,
    name: name || email,
    detail,
    timestamp: new Date().toISOString(),
  });
  store.analytics.securityEvents = store.analytics.securityEvents.slice(0, 30);
}

function timingSafeHexEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) {
    return false;
  }
  return crypto.timingSafeEqual(Buffer.from(a, 'utf8'), Buffer.from(b, 'utf8'));
}

async function getSessionFromHeader(req) {
  const cookies = parseCookies(req);
  let token = cookies.__session || cookies.mbs_admin_sid || '';
  let fromCookie = Boolean(token);

  if (!token) {
    const auth = req.headers.authorization || '';
    const m = auth.match(/^Bearer\s+(.+)$/i);
    if (m) {
      token = m[1].trim();
      fromCookie = false;
    }
  }
  if (!token) return null;

  const sess = await sessionRepo.get(token);
  if (!sess || sess.expiresAt < Date.now()) {
    await sessionRepo.delete(token);
    return null;
  }

  // Enforce CSRF header check for state-changing requests authenticated by HttpOnly cookie
  if (
    fromCookie &&
    ['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method) &&
    sess.csrfToken &&
    req.headers['x-mbs-csrf'] !== sess.csrfToken
  ) {
    return null;
  }

  const store = await readStoreAsync();
  const user = store.users.find(
    (u) => u.id === sess.userId && u.hasAccess === true
  );
  if (!user) {
    await sessionRepo.delete(token);
    return null;
  }
  return { token, sess, user, store };
}

async function requireAuth(req, res, next) {
  try {
    const ctx = await getSessionFromHeader(req);
    if (!ctx) {
      res.status(401).json({ ok: false, error: 'Unauthorized or access revoked.' });
      return;
    }
    req.authCtx = ctx;
    next();
  } catch (err) {
    next(err);
  }
}

async function handleEncrypted(req, res, handler) {
  let decrypted;
  try {
    decrypted = await decryptRequestEnvelope(req.body, handshakeKeyRepo);
  } catch (err) {
    res.status(400).json({ ok: false, error: err.message || 'Invalid encrypted request.' });
    return;
  }

  const { data, aesKey, keyId } = decrypted;
  try {
    const result = await handler(data);
    const encResp = await encryptResponsePayload(result, aesKey, keyId);
    res.json(encResp);
  } catch (err) {
    const status = err.statusCode || 400;
    const encErr = await encryptResponsePayload(
      { ok: false, message: err.message || 'Request failed.' },
      aesKey,
      keyId
    );
    res.status(status).json(encErr);
  }
}

// ---------------------------------------------------------------------------
// 1. CRYPTO HANDSHAKE, SHA-256 EMAIL+PASSWORD LOGIN & IN-APP PASSWORD UPDATE
// ---------------------------------------------------------------------------

app.get('/api/auth/handshake', async (_req, res) => {
  try {
    const payload = await createHandshakeKey(handshakeKeyRepo);
    res.json(payload);
  } catch (err) {
    res.status(500).json({ ok: false, message: err.message });
  }
});

app.post('/api/auth/login', async (req, res) => {
  await handleEncrypted(req, res, async (data) => {
    const email = String(data.email || '').trim().toLowerCase();
    const passwordSha256 = String(data.passwordHash || '').trim().toLowerCase();
    const ip = getClientIp(req);

    if (!checkRateLimit(`login:${ip}:${email}`, 6, 15 * 60 * 1000)) {
      const err = new Error('Too many login attempts. Please wait 15 minutes and try again.');
      err.statusCode = 429;
      throw err;
    }

    if (!email || !passwordSha256) {
      const err = new Error('Email ID and password are required.');
      err.statusCode = 400;
      throw err;
    }

    const store = await readStoreAsync();
    const userIdx = store.users.findIndex(
      (u) => u.email.toLowerCase() === email
    );
    if (userIdx === -1) {
      const err = new Error('Access denied. Contact your administrator.');
      err.statusCode = 403;
      throw err;
    }

    const user = store.users[userIdx];
    if (!user.hasAccess) {
      const err = new Error('Access denied. Contact your administrator.');
      err.statusCode = 403;
      throw err;
    }

    const pwCheck = verifyStoredPassword(passwordSha256, user.salt, user.passwordHash);
    if (!pwCheck.valid) {
      const err = new Error('Invalid email ID or password.');
      err.statusCode = 401;
      throw err;
    }

    if (pwCheck.needsUpgrade) {
      const newSalt = crypto.randomBytes(16).toString('hex');
      user.salt = newSalt;
      user.passwordHash = hashPasswordScrypt(passwordSha256, newSalt);
    }

    user.lastLoginAt = new Date().toISOString();
    await writeStoreAsync(store);

    const token = crypto.randomBytes(32).toString('hex');
    const csrfToken = crypto.randomBytes(24).toString('hex');
    await sessionRepo.set(token, {
      userId: user.id,
      email: user.email,
      csrfToken,
      expiresAt: Date.now() + SESSION_TTL_MS,
    });
    setSessionCookie(req, res, token);

    return {
      ok: true,
      csrfToken,
      user: {
        id: user.id,
        name: user.name,
        email: user.email,
        role: user.role,
      },
    };
  });
});

app.post('/api/auth/forgot-password/request', async (req, res) => {
  await handleEncrypted(req, res, async (data) => {
    const email = String(data.email || '').trim().toLowerCase();
    const ip = getClientIp(req);
    if (!checkRateLimit(`otp-req:${ip}`, 6, 15 * 60 * 1000)) {
      const err = new Error('Too many OTP requests. Please wait 15 minutes and try again.');
      err.statusCode = 429;
      throw err;
    }

    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      const err = new Error('Please enter a valid Email ID.');
      err.statusCode = 400;
      throw err;
    }

    const store = await readStoreAsync();
    const user = store.users.find((u) => u.email.toLowerCase() === email);
    if (!user || !user.hasAccess) {
      const err = new Error('Access denied. Contact your administrator.');
      err.statusCode = 403;
      throw err;
    }

    const otp = String(crypto.randomInt(100000, 1000000));
    const otpSha256 = crypto.createHash('sha256').update(otp).digest('hex');
    const otpSalt = crypto.randomBytes(16).toString('hex');
    const otpHash = hashPasswordSalted(otpSha256, otpSalt);
    const challengeId = `otp-${Date.now()}-${crypto.randomBytes(6).toString('hex')}`;

    const expiresAt = Date.now() + OTP_TTL_MS;
    await otpRepo.set(challengeId, {
      id: challengeId,
      userId: user.id,
      email: user.email,
      name: user.name,
      otpSalt,
      otpHash,
      expiresAt,
      attempts: 0,
    });

    recordSecurityEvent(store, {
      type: 'otp_requested',
      email: user.email,
      name: user.name,
      detail: 'Password reset 6-digit OTP requested via server OTP service',
    });
    await writeStoreAsync(store);

    const expiresAtTime = new Date(expiresAt).toLocaleTimeString('en-US', {
      hour: '2-digit',
      minute: '2-digit',
    });

    if (process.env.MBS_OTP_TEST_MODE === '1') {
      lastTestOtpByChallenge.set(challengeId, otp);
      return {
        ok: true,
        challengeId,
        expiresInSec: Math.round(OTP_TTL_MS / 1000),
        maskedEmail: maskEmailAddress(user.email),
        deliveredVia: 'test',
      };
    }

    let delivery;
    try {
      delivery = await sendDedicatedOtpEmail({
        name: user.name,
        toEmail: user.email,
        otp,
        expiresAtTime,
      });
    } catch (err) {
      await otpRepo.delete(challengeId);
      throw err;
    }

    return {
      ok: true,
      challengeId,
      expiresInSec: Math.round(OTP_TTL_MS / 1000),
      maskedEmail: maskEmailAddress(user.email),
      deliveredVia: delivery.deliveredVia,
    };
  });
});

app.post('/api/auth/forgot-password/verify', async (req, res) => {
  await handleEncrypted(req, res, async (data) => {
    const ip = getClientIp(req);
    if (!checkRateLimit(`otp-ver:${ip}`, 10, 15 * 60 * 1000)) {
      const err = new Error('Too many verification attempts. Please try again later.');
      err.statusCode = 429;
      throw err;
    }

    const challengeId = String(data.challengeId || '').trim();
    const email = String(data.email || '').trim().toLowerCase();
    const otpSha256 = String(data.otpHash || '').trim().toLowerCase();

    if (!challengeId || !email || otpSha256.length !== 64) {
      const err = new Error('Valid OTP verification details are required.');
      err.statusCode = 400;
      throw err;
    }

    const ch = await otpRepo.get(challengeId);
    if (!ch || ch.email.toLowerCase() !== email) {
      const err = new Error('OTP session not found or expired. Please request a new OTP.');
      err.statusCode = 400;
      throw err;
    }
    if (ch.expiresAt < Date.now()) {
      await otpRepo.delete(challengeId);
      const err = new Error('This OTP has expired. Please request a new 6-digit OTP.');
      err.statusCode = 400;
      throw err;
    }
    if (ch.attempts >= 5) {
      await otpRepo.delete(challengeId);
      const err = new Error('Too many failed OTP attempts. Please request a new OTP.');
      err.statusCode = 429;
      throw err;
    }

    const computed = hashPasswordSalted(otpSha256, ch.otpSalt);
    if (!timingSafeHexEqual(computed, ch.otpHash)) {
      ch.attempts += 1;
      await otpRepo.set(challengeId, ch);
      const err = new Error('Invalid 6-digit OTP. Please check your email and try again.');
      err.statusCode = 401;
      throw err;
    }

    const store = await readStoreAsync();
    const user = store.users.find(
      (u) => u.id === ch.userId && u.hasAccess === true
    );
    if (!user) {
      await otpRepo.delete(challengeId);
      const err = new Error('Access denied. Contact your administrator.');
      err.statusCode = 403;
      throw err;
    }

    await otpRepo.delete(challengeId);
    user.lastLoginAt = new Date().toISOString();
    recordSecurityEvent(store, {
      type: 'otp_verified',
      email: user.email,
      name: user.name,
      detail: 'Email OTP verified; redirected to Update Password page',
    });
    await writeStoreAsync(store);

    const token = crypto.randomBytes(32).toString('hex');
    const csrfToken = crypto.randomBytes(24).toString('hex');
    await sessionRepo.set(token, {
      userId: user.id,
      email: user.email,
      csrfToken,
      otpResetAuthorized: true,
      expiresAt: Date.now() + SESSION_TTL_MS,
    });
    setSessionCookie(req, res, token);

    return {
      ok: true,
      csrfToken,
      otpResetAuthorized: true,
      user: {
        id: user.id,
        name: user.name,
        email: user.email,
        role: user.role,
      },
    };
  });
});

app.post('/api/auth/change-password', requireAuth, async (req, res) => {
  await handleEncrypted(req, res, async (data) => {
    const viaOtpReset = data.viaOtpReset === true;
    const currentPasswordSha256 = String(data.currentPasswordHash || '')
      .trim()
      .toLowerCase();
    const newPasswordSha256 = String(data.newPasswordHash || '')
      .trim()
      .toLowerCase();

    if (newPasswordSha256.length !== 64) {
      const err = new Error('Valid SHA-256 new password hash is required.');
      err.statusCode = 400;
      throw err;
    }

    const canSkipCurrent =
      viaOtpReset && req.authCtx.sess.otpResetAuthorized === true;
    if (!canSkipCurrent && currentPasswordSha256.length !== 64) {
      const err = new Error('Valid SHA-256 password hashes are required.');
      err.statusCode = 400;
      throw err;
    }

    const store = await readStoreAsync();
    const userIdx = store.users.findIndex(
      (u) => u.id === req.authCtx.user.id && u.hasAccess === true
    );
    if (userIdx === -1) {
      const err = new Error('Access denied. Contact your administrator.');
      err.statusCode = 403;
      throw err;
    }

    const user = store.users[userIdx];
    if (!canSkipCurrent) {
      const pwCheck = verifyStoredPassword(
        currentPasswordSha256,
        user.salt,
        user.passwordHash
      );
      if (!pwCheck.valid) {
        const err = new Error('Current password is incorrect.');
        err.statusCode = 401;
        throw err;
      }
    }

    const nowIso = new Date().toISOString();
    const newSalt = crypto.randomBytes(16).toString('hex');
    user.salt = newSalt;
    user.passwordHash = hashPasswordScrypt(newPasswordSha256, newSalt);
    user.passwordUpdatedAt = nowIso;
    req.authCtx.sess.otpResetAuthorized = false;
    await sessionRepo.set(req.authCtx.token, req.authCtx.sess);

    recordSecurityEvent(store, {
      type: canSkipCurrent ? 'password_reset_otp' : 'password_changed',
      email: user.email,
      name: user.name,
      detail: canSkipCurrent
        ? 'Password reset & updated after Email OTP verification'
        : 'Password updated from Account Security',
    });
    await writeStoreAsync(store);

    return {
      ok: true,
      message: 'Your password has been updated securely and recorded in Dashboard.',
    };
  });
});

app.get('/api/auth/session', requireAuth, (req, res) => {
  const { user, sess } = req.authCtx;
  res.json({
    ok: true,
    csrfToken: sess.csrfToken,
    otpResetAuthorized: Boolean(sess.otpResetAuthorized),
    user: {
      id: user.id,
      name: user.name,
      email: user.email,
      role: user.role,
    },
  });
});

app.post('/api/auth/logout', async (req, res) => {
  const cookies = parseCookies(req);
  if (cookies.__session) {
    await sessionRepo.delete(cookies.__session);
  }
  if (cookies.mbs_admin_sid) {
    await sessionRepo.delete(cookies.mbs_admin_sid);
  }
  const auth = req.headers.authorization || '';
  const m = auth.match(/^Bearer\s+(.+)$/i);
  if (m) await sessionRepo.delete(m[1].trim());
  clearSessionCookie(req, res);
  res.json({ ok: true });
});

// ---------------------------------------------------------------------------
// 2. ADMIN USERS ACCESS CONTROL TABLE (ENCRYPTED REQUESTS & RESPONSES)
// ---------------------------------------------------------------------------

function sanitizeUser(u) {
  return {
    id: u.id,
    name: u.name,
    email: u.email,
    role: u.role,
    hasAccess: Boolean(u.hasAccess),
    isPrimary: Boolean(u.isPrimary),
    createdAt: u.createdAt,
    lastLoginAt: u.lastLoginAt || null,
  };
}

app.post('/api/admin/users/list', requireAuth, async (req, res) => {
  await handleEncrypted(req, res, async () => {
    const store = await readStoreAsync();
    return {
      ok: true,
      users: store.users.map(sanitizeUser),
    };
  });
});

app.post('/api/admin/users/add', requireAuth, async (req, res) => {
  await handleEncrypted(req, res, async (data) => {
    const name = String(data.name || '').trim();
    const email = String(data.email || '').trim().toLowerCase();
    const role = String(data.role || 'Admin').trim() || 'Admin';
    const passwordSha256 = String(data.passwordHash || '').trim().toLowerCase();
    const hasAccess = data.hasAccess !== false;

    if (
      !name ||
      !email ||
      !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ||
      passwordSha256.length !== 64
    ) {
      const err = new Error('Valid name, email ID, and password are required.');
      err.statusCode = 400;
      throw err;
    }

    const store = await readStoreAsync();
    if (store.users.some((u) => u.email.toLowerCase() === email)) {
      const err = new Error('An admin user with this email already exists.');
      err.statusCode = 409;
      throw err;
    }

    const salt = crypto.randomBytes(16).toString('hex');
    const passwordHash = hashPasswordScrypt(passwordSha256, salt);
    const created = {
      id: `usr-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`,
      name,
      email,
      role,
      salt,
      passwordHash,
      hasAccess,
      isPrimary: false,
      createdAt: new Date().toISOString(),
      lastLoginAt: null,
    };

    store.users.push(created);
    await writeStoreAsync(store);

    return { ok: true, user: sanitizeUser(created) };
  });
});

app.post('/api/admin/users/toggle-access', requireAuth, async (req, res) => {
  await handleEncrypted(req, res, async (data) => {
    const userId = String(data.id || '').trim();
    const store = await readStoreAsync();
    const target = store.users.find((u) => u.id === userId);
    if (!target) {
      const err = new Error('User not found.');
      err.statusCode = 404;
      throw err;
    }
    if (target.isPrimary && target.hasAccess) {
      const err = new Error('Primary super-admin access cannot be revoked.');
      err.statusCode = 400;
      throw err;
    }

    target.hasAccess = !target.hasAccess;
    await writeStoreAsync(store);

    if (!target.hasAccess) {
      await sessionRepo.revokeByUserId(target.id);
    }

    return { ok: true, user: sanitizeUser(target) };
  });
});

app.post('/api/admin/users/reset-password', requireAuth, async (req, res) => {
  await handleEncrypted(req, res, async (data) => {
    const userId = String(data.id || '').trim();
    const newPasswordSha256 = String(data.newPasswordHash || '')
      .trim()
      .toLowerCase();

    if (newPasswordSha256.length !== 64) {
      const err = new Error('Valid SHA-256 password hash is required.');
      err.statusCode = 400;
      throw err;
    }

    const store = await readStoreAsync();
    const target = store.users.find((u) => u.id === userId);
    if (!target) {
      const err = new Error('User not found.');
      err.statusCode = 404;
      throw err;
    }

    const newSalt = crypto.randomBytes(16).toString('hex');
    target.salt = newSalt;
    target.passwordHash = hashPasswordScrypt(newPasswordSha256, newSalt);
    target.passwordUpdatedAt = new Date().toISOString();
    recordSecurityEvent(store, {
      type: 'admin_reset_password',
      email: target.email,
      name: target.name,
      detail: `Password reset by ${req.authCtx.user.email}`,
    });
    await writeStoreAsync(store);

    return { ok: true, user: sanitizeUser(target) };
  });
});

app.post('/api/admin/users/remove', requireAuth, async (req, res) => {
  await handleEncrypted(req, res, async (data) => {
    const userId = String(data.id || '').trim();
    const store = await readStoreAsync();
    const target = store.users.find((u) => u.id === userId);
    if (!target) {
      const err = new Error('User not found.');
      err.statusCode = 404;
      throw err;
    }
    if (target.isPrimary) {
      const err = new Error('Primary super-admin cannot be deleted.');
      err.statusCode = 400;
      throw err;
    }

    store.users = store.users.filter((u) => u.id !== userId);
    await writeStoreAsync(store);

    await sessionRepo.revokeByUserId(userId);

    return { ok: true };
  });
});

// ---------------------------------------------------------------------------
// 3. PRODUCTS API (ASK PRICE STANDARDIZED)
// ---------------------------------------------------------------------------

app.get('/api/products', async (_req, res) => {
  const store = await readStoreAsync();
  res.json({ ok: true, products: store.products });
});

app.post('/api/products', requireAuth, async (req, res) => {
  const b = req.body || {};
  const store = await readStoreAsync();
  const created = {
    id: `prod-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`,
    name: String(b.name || '').trim(),
    category: String(b.category || 'Medical Gauze').trim(),
    price: null,
    unit: String(b.unit || 'Pack').trim() || 'Pack',
    description: String(b.description || '').trim(),
    specs: Array.isArray(b.specs) ? b.specs : [],
    features: Array.isArray(b.features) ? b.features : [],
    images: Array.isArray(b.images) ? b.images : [],
    inStock: Boolean(b.inStock),
    updatedAt: new Date().toISOString(),
  };
  store.products.unshift(created);
  await writeStoreAsync(store);
  res.json({ ok: true, product: created });
});

app.put('/api/products/:id', requireAuth, async (req, res) => {
  const store = await readStoreAsync();
  const idx = store.products.findIndex((p) => p.id === req.params.id);
  if (idx === -1) {
    res.status(404).json({ ok: false, message: 'Product not found.' });
    return;
  }
  const cur = store.products[idx];
  const b = req.body || {};
  store.products[idx] = {
    ...cur,
    name: b.name !== undefined ? String(b.name).trim() : cur.name,
    category: b.category !== undefined ? String(b.category).trim() : cur.category,
    price: null,
    unit: b.unit !== undefined ? String(b.unit).trim() || 'Pack' : cur.unit,
    description:
      b.description !== undefined ? String(b.description).trim() : cur.description,
    specs: Array.isArray(b.specs) ? b.specs : cur.specs,
    features: Array.isArray(b.features) ? b.features : cur.features,
    images: Array.isArray(b.images) ? b.images : cur.images,
    inStock: b.inStock !== undefined ? Boolean(b.inStock) : cur.inStock,
    updatedAt: new Date().toISOString(),
  };
  await writeStoreAsync(store);
  res.json({ ok: true, product: store.products[idx] });
});

app.patch('/api/products/:id/toggle-stock', requireAuth, async (req, res) => {
  const store = await readStoreAsync();
  const prod = store.products.find((p) => p.id === req.params.id);
  if (!prod) {
    res.status(404).json({ ok: false, message: 'Product not found.' });
    return;
  }
  prod.inStock = !prod.inStock;
  prod.updatedAt = new Date().toISOString();
  await writeStoreAsync(store);
  res.json({ ok: true, product: prod });
});

app.delete('/api/products/:id', requireAuth, async (req, res) => {
  const store = await readStoreAsync();
  store.products = store.products.filter((p) => p.id !== req.params.id);
  await writeStoreAsync(store);
  res.json({ ok: true });
});

app.post('/api/products/reset', requireAuth, async (_req, res) => {
  const store = await readStoreAsync();
  store.products = loadSeedProducts();
  await writeStoreAsync(store);
  res.json({ ok: true, products: store.products });
});

// ---------------------------------------------------------------------------
// 4. REAL ANALYTICS & ENQUIRY MAILS API (ZERO DUMMY DATA)
// ---------------------------------------------------------------------------

function ensureCurrentMonthBucket(store) {
  const now = new Date();
  const key = getMonthKey(now);
  let bucket = store.analytics.monthly.find((m) => m.monthKey === key);
  if (!bucket) {
    bucket = {
      monthKey: key,
      label: getMonthLabel(now),
      visitorsCount: 0,
      interestsCount: 0,
      mailsCount: 0,
    };
    store.analytics.monthly.push(bucket);
    store.analytics.monthly = store.analytics.monthly.slice(-12);
  }
  return bucket;
}

app.get('/api/analytics', requireAuth, async (_req, res) => {
  const store = await readStoreAsync();
  ensureCurrentMonthBucket(store);
  res.json({
    ok: true,
    analytics: {
      monthly: store.analytics.monthly,
      mails: (store.analytics.mails || []).map(maskMailDto),
      productInterests: store.analytics.productInterests || [],
      securityEvents: store.analytics.securityEvents || [],
    },
  });
});

app.post('/api/mails/:id/reveal', requireAuth, async (req, res) => {
  const store = await readStoreAsync();
  const mail = store.analytics.mails.find((m) => m.id === req.params.id);
  if (!mail) {
    res.status(404).json({ ok: false, message: 'Enquiry not found.' });
    return;
  }
  recordSecurityEvent(store, {
    type: 'pii_revealed',
    email: req.authCtx.user.email,
    name: req.authCtx.user.name,
    detail: `Revealed customer contact for enquiry ${mail.id}`,
  });
  await writeStoreAsync(store);
  res.json({
    ok: true,
    id: mail.id,
    phone: mail.phone,
    email: mail.email || '',
  });
});

app.post('/api/analytics/visit', async (req, res) => {
  if (!checkRateLimit(`visit:${getClientIp(req)}`, 60, 60 * 1000)) {
    res.status(429).json({ ok: false });
    return;
  }
  const store = await readStoreAsync();
  const bucket = ensureCurrentMonthBucket(store);
  bucket.visitorsCount += 1;
  await writeStoreAsync(store);
  res.json({ ok: true });
});

app.post('/api/analytics/interest', async (req, res) => {
  if (!checkRateLimit(`interest:${getClientIp(req)}`, 60, 60 * 1000)) {
    res.status(429).json({ ok: false });
    return;
  }
  const { productId, productName, kind } = req.body || {};
  const cleanProductName = stripCrLf(productName, 160);
  if (!cleanProductName) {
    res.status(400).json({ ok: false });
    return;
  }
  const store = await readStoreAsync();
  const bucket = ensureCurrentMonthBucket(store);
  bucket.interestsCount += 1;

  const nowIso = new Date().toISOString();
  const cleanId = stripCrLf(productId, 80);
  const existing = store.analytics.productInterests.find(
    (p) => p.productId === cleanId || p.productName === cleanProductName
  );
  if (existing) {
    if (kind === 'view') existing.views += 1;
    if (kind === 'enquiry') existing.enquiries += 1;
    existing.lastInterestedAt = nowIso;
  } else {
    store.analytics.productInterests.push({
      productId: cleanId || `prod-${Date.now()}`,
      productName: cleanProductName,
      views: kind === 'view' ? 1 : 0,
      enquiries: kind === 'enquiry' ? 1 : 0,
      lastInterestedAt: nowIso,
    });
  }

  await writeStoreAsync(store);
  res.json({ ok: true });
});

app.post('/api/mails', async (req, res) => {
  const ip = getClientIp(req);
  if (!checkRateLimit(`mail:${ip}`, 10, 15 * 60 * 1000)) {
    res.status(429).json({ ok: false, message: 'Too many enquiries submitted. Please try again later.' });
    return;
  }

  const b = req.body || {};
  if (b.website && String(b.website).trim()) {
    res.status(400).json({ ok: false, message: 'Invalid submission.' });
    return;
  }

  const name = stripCrLf(b.name, 120);
  const phone = stripCrLf(b.phone, 24).replace(/[^0-9+\-\s()]/g, '');
  const message = stripCrLf(b.message, 1500);
  const email = b.email ? stripCrLf(b.email, 160) : undefined;
  if (!name || phone.length < 7 || !message) {
    res.status(400).json({ ok: false, message: 'Valid name, phone and message are required.' });
    return;
  }

  const store = await readStoreAsync();
  const bucket = ensureCurrentMonthBucket(store);
  bucket.mailsCount += 1;
  bucket.interestsCount += 1;

  const created = {
    id: `mail-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`,
    name,
    phone,
    email,
    product: b.product ? stripCrLf(b.product, 160) : undefined,
    quantity: b.quantity ? stripCrLf(b.quantity, 80) : undefined,
    message,
    source: b.source === 'quote' || b.source === 'callback' ? b.source : 'contact',
    createdAt: new Date().toISOString(),
    status: 'New',
  };

  store.analytics.mails.unshift(created);

  if (created.product) {
    const existing = store.analytics.productInterests.find(
      (p) => p.productName === created.product
    );
    if (existing) {
      existing.enquiries += 1;
      existing.lastInterestedAt = created.createdAt;
    } else {
      store.analytics.productInterests.push({
        productId: `custom-${Date.now()}`,
        productName: created.product,
        views: 1,
        enquiries: 1,
        lastInterestedAt: created.createdAt,
      });
    }
  }

  await writeStoreAsync(store);
  await sendEnquiryNotification(created);
  // Minimal DTO: do not echo submitted customer PII back in HTTP response
  res.json({ ok: true, id: created.id, createdAt: created.createdAt });
});

app.patch('/api/mails/:id', requireAuth, async (req, res) => {
  const status = req.body?.status;
  if (!['New', 'Quoted', 'Replied'].includes(status)) {
    res.status(400).json({ ok: false });
    return;
  }
  const store = await readStoreAsync();
  const mail = store.analytics.mails.find((m) => m.id === req.params.id);
  if (!mail) {
    res.status(404).json({ ok: false });
    return;
  }
  mail.status = status;
  await writeStoreAsync(store);
  res.json({ ok: true, mail });
});

app.delete('/api/mails/:id', requireAuth, async (req, res) => {
  const store = await readStoreAsync();
  store.analytics.mails = store.analytics.mails.filter(
    (m) => m.id !== req.params.id
  );
  await writeStoreAsync(store);
  res.json({ ok: true });
});

// Serve built Angular app in local production if present (disabled inside Cloud Functions)
const distBrowserDir = path.join(__dirname, '..', 'dist', 'mbs-healthcare', 'browser');
if (!process.env.FUNCTION_TARGET && !process.env.K_SERVICE && fs.existsSync(distBrowserDir)) {
  app.use(
    express.static(distBrowserDir, {
      setHeaders(res, filePath) {
        if (filePath.endsWith('index.html')) {
          res.setHeader('Cache-Control', 'no-cache');
        } else if (/\-[A-Za-z0-9]{8}\.(js|css)$/.test(filePath)) {
          res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
        }
      },
    })
  );
  app.get('/{*splat}', (_req, res) => {
    res.setHeader('Cache-Control', 'no-cache');
    res.sendFile(path.join(distBrowserDir, 'index.html'));
  });
}

app.use((err, _req, res, _next) => {
  const status = err?.statusCode || 500;
  res.status(status).json({
    ok: false,
    message: status < 500 ? err.message : 'Internal server error.',
  });
});

if (require.main === module) {
  app.listen(PORT, () => {
    console.log(`MBS Healthcare API running on http://localhost:${PORT}`);
  });
}

module.exports = { app, lastTestOtpByChallenge, configureCloudBackend };
