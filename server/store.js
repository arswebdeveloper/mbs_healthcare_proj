const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { hashPasswordScrypt } = require('./crypto-envelope');

const DATA_DIR = path.join(__dirname, 'data');
const STORE_PATH = process.env.MBS_STORE_PATH
  ? path.resolve(process.env.MBS_STORE_PATH)
  : path.join(DATA_DIR, 'store.json');
const STORE_DIR = path.dirname(STORE_PATH);
const SEED_PRODUCTS_PATH = fs.existsSync(
  path.join(__dirname, 'seed-products.json')
)
  ? path.join(__dirname, 'seed-products.json')
  : path.join(__dirname, '..', 'src', 'assets', 'data', 'seed-products.json');

function getInitialAdminPassword() {
  return (
    process.env.INITIAL_ADMIN_PASSWORD ||
    crypto.randomBytes(18).toString('base64url')
  );
}

function getMonthKey(date = new Date()) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  return `${y}-${m}`;
}

function getMonthLabel(date = new Date()) {
  return date.toLocaleDateString('en-US', { month: 'short', year: 'numeric' });
}

function makeHashedPasswordRecord(rawPassword) {
  const pwSha256 = crypto
    .createHash('sha256')
    .update(rawPassword)
    .digest('hex');
  const salt = crypto.randomBytes(16).toString('hex');
  const passwordHash = hashPasswordScrypt(pwSha256, salt);
  return { salt, passwordHash };
}

function loadSeedProducts() {
  try {
    const raw = fs.readFileSync(SEED_PRODUCTS_PATH, 'utf8');
    const parsed = JSON.parse(raw);
    return parsed.map((p) => ({
      ...p,
      price: null, // Ask Price standardized across all products
    }));
  } catch {
    return [];
  }
}

function createInitialStore() {
  const email = (
    process.env.INITIAL_ADMIN_EMAIL || 'sales.mbshealthcare@gmail.com'
  )
    .trim()
    .toLowerCase();
  const name = process.env.INITIAL_ADMIN_NAME || 'MBS Super Admin';
  const initialPw = getInitialAdminPassword();
  const pw1 = makeHashedPasswordRecord(initialPw);
  const pw2 = makeHashedPasswordRecord(initialPw);

  const now = new Date();
  return {
    users: [
      {
        id: 'usr-super-1',
        name,
        email,
        role: 'Super Admin',
        salt: pw1.salt,
        passwordHash: pw1.passwordHash,
        hasAccess: true,
        isPrimary: true,
        createdAt: now.toISOString(),
        lastLoginAt: null,
      },
      {
        id: 'usr-admin-2',
        name: 'Shaikh Aslam',
        email: 'shaikhaslame0@gmail.com',
        role: 'Admin',
        salt: pw2.salt,
        passwordHash: pw2.passwordHash,
        hasAccess: true,
        isPrimary: false,
        createdAt: now.toISOString(),
        lastLoginAt: null,
      },
    ],
    products: loadSeedProducts(),
    analytics: {
      monthly: [
        {
          monthKey: getMonthKey(now),
          label: getMonthLabel(now),
          visitorsCount: 0,
          interestsCount: 0,
          mailsCount: 0,
        },
      ],
      mails: [],
      productInterests: [],
      securityEvents: [],
    },
  };
}

function readStore() {
  fs.mkdirSync(STORE_DIR, { recursive: true });
  if (!fs.existsSync(STORE_PATH)) {
    const initial = createInitialStore();
    fs.writeFileSync(STORE_PATH, JSON.stringify(initial, null, 2), 'utf8');
    return initial;
  }
  const raw = fs.readFileSync(STORE_PATH, 'utf8');
  const store = JSON.parse(raw);
  let dirty = false;

  // Ensure every user has a salted SHA-256 passwordHash
  if (Array.isArray(store.users)) {
    for (const u of store.users) {
      if (!u.passwordHash || !u.salt) {
        const rec = makeHashedPasswordRecord(getInitialAdminPassword());
        u.salt = rec.salt;
        u.passwordHash = rec.passwordHash;
        dirty = true;
      }
    }
  }

  // Ensure current month bucket exists
  const now = new Date();
  const key = getMonthKey(now);
  if (!store.analytics) {
    store.analytics = {
      monthly: [],
      mails: [],
      productInterests: [],
      securityEvents: [],
    };
    dirty = true;
  }
  if (!Array.isArray(store.analytics.securityEvents)) {
    store.analytics.securityEvents = [];
    dirty = true;
  }
  if (!Array.isArray(store.analytics.monthly)) {
    store.analytics.monthly = [];
    dirty = true;
  }
  if (!store.analytics.monthly.some((m) => m.monthKey === key)) {
    store.analytics.monthly.push({
      monthKey: key,
      label: getMonthLabel(now),
      visitorsCount: 0,
      interestsCount: 0,
      mailsCount: 0,
    });
    store.analytics.monthly = store.analytics.monthly.slice(-12);
    dirty = true;
  }

  if (dirty) {
    writeStore(store);
  }
  return store;
}

function writeStore(store) {
  fs.mkdirSync(STORE_DIR, { recursive: true });
  fs.writeFileSync(STORE_PATH, JSON.stringify(store, null, 2), 'utf8');
}

let firestoreDb = null;
function setFirestoreDb(db) {
  firestoreDb = db;
}

function normalizeLoadedStore(store) {
  let dirty = false;
  if (Array.isArray(store.users)) {
    for (const u of store.users) {
      if (!u.passwordHash || !u.salt) {
        const rec = makeHashedPasswordRecord(getInitialAdminPassword());
        u.salt = rec.salt;
        u.passwordHash = rec.passwordHash;
        dirty = true;
      }
    }
  }
  const now = new Date();
  const key = getMonthKey(now);
  if (!store.analytics) {
    store.analytics = {
      monthly: [],
      mails: [],
      productInterests: [],
      securityEvents: [],
    };
    dirty = true;
  }
  if (!Array.isArray(store.analytics.securityEvents)) {
    store.analytics.securityEvents = [];
    dirty = true;
  }
  if (!Array.isArray(store.analytics.monthly)) {
    store.analytics.monthly = [];
    dirty = true;
  }
  if (!store.analytics.monthly.some((m) => m.monthKey === key)) {
    store.analytics.monthly.push({
      monthKey: key,
      label: getMonthLabel(now),
      visitorsCount: 0,
      interestsCount: 0,
      mailsCount: 0,
    });
    store.analytics.monthly = store.analytics.monthly.slice(-12);
    dirty = true;
  }
  return { store, dirty };
}

async function readStoreAsync() {
  if (!firestoreDb) {
    return readStore();
  }
  const docRef = firestoreDb.collection('mbs_portal').doc('state');
  const snap = await docRef.get();
  if (!snap.exists) {
    const initial = createInitialStore();
    await docRef.set(initial);
    return initial;
  }
  const { store, dirty } = normalizeLoadedStore(snap.data());
  if (dirty) {
    await docRef.set(store);
  }
  return store;
}

async function writeStoreAsync(store) {
  if (!firestoreDb) {
    writeStore(store);
    return;
  }
  await firestoreDb.collection('mbs_portal').doc('state').set(store);
}

module.exports = {
  readStore,
  writeStore,
  readStoreAsync,
  writeStoreAsync,
  setFirestoreDb,
  loadSeedProducts,
  getMonthKey,
  getMonthLabel,
};
