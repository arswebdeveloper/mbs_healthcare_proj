const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');

const distDir = path.join(__dirname, '..', 'dist', 'mbs-healthcare', 'browser');
assert.ok(fs.existsSync(distDir), `Build output directory missing: ${distDir}`);

const FORBIDDEN_PATTERNS = [
  { name: 'Hardcoded default password MBS@yrs#26', re: /MBS@yrs#26/ },
  { name: 'EmailJS private key', re: /TJtSNsCzUjZ6/ },
  { name: 'OTP payload relay field', re: /otpForOtpService|otpForMailRelay/ },
];

const files = fs.readdirSync(distDir);
for (const file of files) {
  assert.ok(!file.endsWith('.map'), `Source map found in dist/: ${file}`);
  assert.ok(!file.startsWith('.env'), `Env file found in dist/: ${file}`);
  if (file === 'index.html') {
    const html = fs.readFileSync(path.join(distDir, file), 'utf8');
    assert.ok(!/\bonload\s*=/.test(html), 'Inline onload handler in index.html breaks strict CSP');
    assert.ok(!/media=["']print["']/.test(html), 'media="print" stylesheet trap breaks CSP rendering');
  }
  if (/\.(js|html|css|json)$/i.test(file)) {
    const content = fs.readFileSync(path.join(distDir, file), 'utf8');
    for (const pat of FORBIDDEN_PATTERNS) {
      assert.ok(!pat.re.test(content), `${pat.name} leaked in ${file}`);
    }
  }
}

console.log(`BUILD_SECRET_SCAN_OK (${files.length} top-level files checked, 0 maps, 0 leaked secrets)`);
