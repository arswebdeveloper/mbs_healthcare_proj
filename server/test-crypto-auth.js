const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const { subtle } = globalThis.crypto;

// Isolate test store, set test-only seed password, & enable backend-only OTP test capture
const TEST_STORE = path.join(__dirname, 'data', 'store.test.json');
const TEST_INIT_PASS = 'TestInitPass#2026';
process.env.MBS_STORE_PATH = TEST_STORE;
process.env.MBS_OTP_TEST_MODE = '1';
process.env.INITIAL_ADMIN_PASSWORD = TEST_INIT_PASS;
if (fs.existsSync(TEST_STORE)) {
  fs.rmSync(TEST_STORE);
}

const { app, lastTestOtpByChallenge } = require('./index');

async function sha256Hex(text) {
  const digest = await subtle.digest('SHA-256', new TextEncoder().encode(text));
  return Buffer.from(digest).toString('hex');
}

function extractSidCookie(setCookieHeader) {
  if (!setCookieHeader) return '';
  const m = String(setCookieHeader).match(/mbs_admin_sid=([^;]+)/);
  return m ? `mbs_admin_sid=${m[1]}` : '';
}

async function encryptedPost(baseUrl, endpoint, payload, session) {
  const hsRes = await fetch(`${baseUrl}/api/auth/handshake`);
  assert.equal(hsRes.status, 200);
  const hs = await hsRes.json();

  const clientPair = await subtle.generateKey(
    { name: 'ECDH', namedCurve: 'P-256' },
    true,
    ['deriveBits']
  );
  const serverPub = await subtle.importKey(
    'jwk',
    hs.serverPublicKeyJwk,
    { name: 'ECDH', namedCurve: 'P-256' },
    false,
    []
  );
  const sharedBits = await subtle.deriveBits(
    { name: 'ECDH', public: serverPub },
    clientPair.privateKey,
    256
  );
  const ctxBytes = new TextEncoder().encode(`|${hs.keyId}`);
  const combined = new Uint8Array(sharedBits.byteLength + ctxBytes.byteLength);
  combined.set(new Uint8Array(sharedBits), 0);
  combined.set(ctxBytes, sharedBits.byteLength);
  const aesRaw = await subtle.digest('SHA-256', combined);
  const aesKey = await subtle.importKey(
    'raw',
    aesRaw,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );

  const clientPub = await subtle.exportKey('jwk', clientPair.publicKey);
  const iv = globalThis.crypto.getRandomValues(new Uint8Array(12));
  const ctBuf = await subtle.encrypt(
    { name: 'AES-GCM', iv },
    aesKey,
    new TextEncoder().encode(JSON.stringify(payload))
  );
  const ivB64 = Buffer.from(iv).toString('base64');
  const ctB64 = Buffer.from(ctBuf).toString('base64');
  const digest = await sha256Hex(`${ivB64}.${ctB64}.${hs.keyId}`);

  const rawBodyStr = JSON.stringify({
    keyId: hs.keyId,
    clientPub,
    iv: ivB64,
    ct: ctB64,
    digest,
  });

  if (payload.email) assert.equal(rawBodyStr.includes(payload.email), false);
  if (payload.passwordHash) assert.equal(rawBodyStr.includes(payload.passwordHash), false);
  if (payload.otpHash) assert.equal(rawBodyStr.includes(payload.otpHash), false);

  const headers = { 'Content-Type': 'application/json' };
  if (session?.cookie) headers['Cookie'] = session.cookie;
  if (session?.csrfToken) headers['X-MBS-CSRF'] = session.csrfToken;

  const resp = await fetch(`${baseUrl}${endpoint}`, {
    method: 'POST',
    headers,
    body: rawBodyStr,
  });

  const respText = await resp.text();
  assert.equal(respText.includes('sales.mbshealthcare@gmail.com'), false);
  assert.equal(respText.includes('challengeId'), false);

  const env = JSON.parse(respText);
  const decBuf = await subtle.decrypt(
    { name: 'AES-GCM', iv: new Uint8Array(Buffer.from(env.iv, 'base64')) },
    aesKey,
    new Uint8Array(Buffer.from(env.ct, 'base64'))
  );
  const parsed = JSON.parse(new TextDecoder().decode(decBuf));
  const setCookie = resp.headers.get('set-cookie');
  const cookie = extractSidCookie(setCookie);
  return {
    status: resp.status,
    headers: resp.headers,
    data: parsed,
    cookie,
  };
}

async function run() {
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    // 0. Verify security headers & X-Powered-By absent
    const hdrRes = await fetch(`${baseUrl}/api/products`);
    assert.equal(hdrRes.headers.get('x-powered-by'), null);
    assert.equal(hdrRes.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(hdrRes.headers.get('x-frame-options'), 'DENY');
    assert.equal(hdrRes.headers.get('cache-control'), 'no-store');
    assert.ok(hdrRes.headers.get('content-security-policy'));

    // 1. Unauthorized email rejected
    const defaultPwHash = await sha256Hex(TEST_INIT_PASS);
    const unauth = await encryptedPost(baseUrl, '/api/auth/login', {
      email: 'stranger@example.com',
      passwordHash: defaultPwHash,
    });
    assert.equal(unauth.status, 403);
    assert.equal(unauth.data.message, 'Access denied. Contact your administrator.');

    // 2. Authorized admin logs in -> receives HttpOnly cookie + CSRF token
    const loginRes = await encryptedPost(baseUrl, '/api/auth/login', {
      email: 'shaikhaslame0@gmail.com',
      passwordHash: defaultPwHash,
    });
    assert.equal(loginRes.status, 200);
    assert.ok(loginRes.cookie.includes('mbs_admin_sid='));
    assert.ok(loginRes.headers.get('set-cookie').includes('HttpOnly'));
    assert.ok(loginRes.headers.get('set-cookie').includes('SameSite=Strict'));
    assert.ok(loginRes.data.csrfToken);
    assert.equal(loginRes.data.token, undefined);

    const session1 = { cookie: loginRes.cookie, csrfToken: loginRes.data.csrfToken };

    // 3. In-app Change Password (while logged in) -> stored as scrypt$v1$
    const updatedPwHash = await sha256Hex('MbsSecure#2026');
    const changeRes = await encryptedPost(
      baseUrl,
      '/api/auth/change-password',
      {
        currentPasswordHash: defaultPwHash,
        newPasswordHash: updatedPwHash,
      },
      session1
    );
    assert.equal(changeRes.status, 200);

    const diskAfterPw = JSON.parse(fs.readFileSync(TEST_STORE, 'utf8'));
    const updatedUser = diskAfterPw.users.find((u) => u.email === 'shaikhaslame0@gmail.com');
    assert.ok(updatedUser.passwordHash.startsWith('scrypt$v1$'));

    // Old password rejected, new password succeeds
    const oldLogin = await encryptedPost(baseUrl, '/api/auth/login', {
      email: 'shaikhaslame0@gmail.com',
      passwordHash: defaultPwHash,
    });
    assert.equal(oldLogin.status, 401);

    const newLogin = await encryptedPost(baseUrl, '/api/auth/login', {
      email: 'shaikhaslame0@gmail.com',
      passwordHash: updatedPwHash,
    });
    assert.equal(newLogin.status, 200);
    const activeSession = {
      cookie: newLogin.cookie,
      csrfToken: newLogin.data.csrfToken,
    };

    // 4. POST /api/mails returns minimal DTO (no PII echoed) + /api/analytics masks PII + /reveal audits
    const mailPost = await fetch(`${baseUrl}/api/mails`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'KIMS Hospital',
        phone: '+91 98200 12345',
        email: 'procurement@kimshospital.example',
        message: 'Need sterile gauze quote',
        source: 'quote',
      }),
    });
    assert.equal(mailPost.status, 200);
    const mailJson = await mailPost.json();
    assert.equal(mailJson.ok, true);
    assert.ok(mailJson.id);
    assert.equal(mailJson.mail, undefined);
    assert.equal(mailJson.phone, undefined);

    const anRes = await fetch(`${baseUrl}/api/analytics`, {
      headers: { Cookie: activeSession.cookie },
    });
    const anJson = await anRes.json();
    assert.equal(anJson.analytics.mails.length, 1);
    assert.equal(anJson.analytics.mails[0].isMasked, true);
    assert.ok(anJson.analytics.mails[0].phone.includes('******'));
    assert.ok(anJson.analytics.mails[0].email.includes('***@'));

    // CSRF required on POST reveal
    const badCsrfReveal = await fetch(
      `${baseUrl}/api/mails/${encodeURIComponent(mailJson.id)}/reveal`,
      {
        method: 'POST',
        headers: { Cookie: activeSession.cookie },
      }
    );
    assert.equal(badCsrfReveal.status, 401);

    const goodReveal = await fetch(
      `${baseUrl}/api/mails/${encodeURIComponent(mailJson.id)}/reveal`,
      {
        method: 'POST',
        headers: {
          Cookie: activeSession.cookie,
          'X-MBS-CSRF': activeSession.csrfToken,
        },
      }
    );
    assert.equal(goodReveal.status, 200);
    const revData = await goodReveal.json();
    assert.equal(revData.phone, '+91 98200 12345');

    // 5. Add new user, deactivate user -> Access Denied even with correct password
    const addedUser = await encryptedPost(
      baseUrl,
      '/api/admin/users/add',
      {
        name: 'Test Manager',
        email: 'manager@mbshealthcare.com',
        role: 'Manager',
        passwordHash: defaultPwHash,
        hasAccess: true,
      },
      activeSession
    );
    assert.equal(addedUser.status, 200);
    const userId = addedUser.data.user.id;

    const toggled = await encryptedPost(
      baseUrl,
      '/api/admin/users/toggle-access',
      { id: userId },
      activeSession
    );
    assert.equal(toggled.data.user.hasAccess, false);

    const blocked = await encryptedPost(baseUrl, '/api/auth/login', {
      email: 'manager@mbshealthcare.com',
      passwordHash: defaultPwHash,
    });
    assert.equal(blocked.status, 403);
    assert.equal(blocked.data.message, 'Access denied. Contact your administrator.');

    const resetPwHash = await sha256Hex('ResetPass#99');
    const adminReset = await encryptedPost(
      baseUrl,
      '/api/admin/users/reset-password',
      { id: userId, newPasswordHash: resetPwHash },
      activeSession
    );
    assert.equal(adminReset.status, 200);

    const removed = await encryptedPost(
      baseUrl,
      '/api/admin/users/remove',
      { id: userId },
      activeSession
    );
    assert.equal(removed.data.ok, true);

    // 6. Product CRUD persistence test
    const addProdRes = await fetch(`${baseUrl}/api/products`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: activeSession.cookie,
        'X-MBS-CSRF': activeSession.csrfToken,
      },
      body: JSON.stringify({
        name: 'Persistence Test Swab',
        category: 'Medical Gauze',
        price: null,
        unit: 'Pack',
        inStock: true,
        description: 'Persistent catalog item',
        images: [],
        specs: [],
        features: [],
      }),
    });
    assert.equal(addProdRes.status, 200);
    const addedProd = await addProdRes.json();
    const prodId = addedProd.product.id;

    const delProdRes = await fetch(`${baseUrl}/api/products/${encodeURIComponent(prodId)}`, {
      method: 'DELETE',
      headers: {
        Cookie: activeSession.cookie,
        'X-MBS-CSRF': activeSession.csrfToken,
      },
    });
    assert.equal(delProdRes.status, 200);

    // 7. Forgot Password OTP request -> verify -> update password -> verify recorded in dashboard analytics
    const otpReq = await encryptedPost(
      baseUrl,
      '/api/auth/forgot-password/request',
      { email: 'sales.mbshealthcare@gmail.com' }
    );
    assert.equal(otpReq.status, 200);
    assert.equal(otpReq.data.otpForOtpService, undefined);
    const issuedOtp = lastTestOtpByChallenge.get(otpReq.data.challengeId);
    assert.ok(issuedOtp && issuedOtp.length === 6);

    const otpHash = await sha256Hex(issuedOtp);
    const otpVerify = await encryptedPost(
      baseUrl,
      '/api/auth/forgot-password/verify',
      {
        challengeId: otpReq.data.challengeId,
        email: 'sales.mbshealthcare@gmail.com',
        otpHash,
      }
    );
    assert.equal(otpVerify.status, 200);
    assert.equal(otpVerify.data.otpResetAuthorized, true);
    const otpSession = {
      cookie: otpVerify.cookie,
      csrfToken: otpVerify.data.csrfToken,
    };

    const newOtpPwHash = await sha256Hex('OtpUpdated#2026');
    const otpPwUpdate = await encryptedPost(
      baseUrl,
      '/api/auth/change-password',
      { newPasswordHash: newOtpPwHash, viaOtpReset: true },
      otpSession
    );
    assert.equal(otpPwUpdate.status, 200);

    const analyticsRes = await fetch(`${baseUrl}/api/analytics`, {
      headers: { Cookie: otpSession.cookie },
    });
    assert.equal(analyticsRes.status, 200);
    const analyticsJson = await analyticsRes.json();
    assert.ok(
      analyticsJson.analytics.securityEvents.some(
        (ev) => ev.type === 'password_reset_otp'
      )
    );
    assert.ok(
      analyticsJson.analytics.securityEvents.some(
        (ev) => ev.type === 'pii_revealed'
      )
    );

    console.log('ALL_BACKEND_CRYPTO_AND_PASSWORD_POLICY_TESTS_PASSED');
  } finally {
    server.close();
    if (fs.existsSync(TEST_STORE)) {
      fs.rmSync(TEST_STORE);
    }
  }
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
