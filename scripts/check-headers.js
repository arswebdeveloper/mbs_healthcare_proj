const assert = require('node:assert/strict');
const http = require('node:http');
const { app } = require('../server/index');

const REQUIRED_HEADERS = [
  'strict-transport-security',
  'content-security-policy',
  'x-content-type-options',
  'referrer-policy',
  'permissions-policy',
  'cross-origin-opener-policy',
  'cross-origin-resource-policy',
  'x-frame-options',
];

async function checkHeaders(targetUrl) {
  const resp = await fetch(targetUrl);
  assert.equal(resp.headers.get('x-powered-by'), null, 'X-Powered-By must be absent');
  assert.equal(resp.headers.get('server'), null, 'Server banner must be absent');

  for (const h of REQUIRED_HEADERS) {
    const val = resp.headers.get(h);
    assert.ok(val && val.length > 0, `Missing required security header: ${h}`);
  }

  const apiResp = await fetch(`${targetUrl.replace(/\/$/, '')}/api/products`);
  assert.equal(apiResp.headers.get('cache-control'), 'no-store');
  console.log(`HEADERS_OK (${targetUrl})`);
}

async function run() {
  const explicitUrl = process.argv[2];
  if (explicitUrl) {
    await checkHeaders(explicitUrl);
    return;
  }

  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  try {
    await checkHeaders(`http://127.0.0.1:${port}/`);
  } finally {
    server.close();
  }
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
