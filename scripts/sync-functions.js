const fs = require('node:fs');
const path = require('node:path');

const rootDir = path.resolve(__dirname, '..');
const serverDir = path.join(rootDir, 'server');
const targetDir = path.join(rootDir, 'functions', 'app');
const seedSrc = path.join(rootDir, 'src', 'assets', 'data', 'seed-products.json');

fs.rmSync(targetDir, { recursive: true, force: true });
fs.mkdirSync(targetDir, { recursive: true });

for (const entry of fs.readdirSync(serverDir)) {
  if (!entry.endsWith('.js') || entry === 'test-crypto-auth.js') {
    continue;
  }
  fs.copyFileSync(path.join(serverDir, entry), path.join(targetDir, entry));
}

if (fs.existsSync(seedSrc)) {
  fs.copyFileSync(seedSrc, path.join(targetDir, 'seed-products.json'));
}

console.log(`Synced backend modules into ${targetDir}`);
