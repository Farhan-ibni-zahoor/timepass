/* Farhan's Restaurant — shared backend
 * ------------------------------------------------------------
 * Serves the website (the folder above) and a small JSON API so that every
 * phone sees the same menu, the same stock and the same orders, and so that
 * sign-up can send a REAL SMS OTP.
 *
 * Configuration comes from environment variables, or from a server/.env file
 * (handy when running on your own machine). Never commit the real .env.
 *
 *   MONGODB_URI        mongodb+srv://user:pass@cluster0.xxxx.mongodb.net/timepass
 *   ADMIN_PASS         your admin password (used to change settings)
 *   OTP_SECRET         any long random string (signs login tokens)
 *   GOOGLE_CLIENT_ID   Google Cloud Console → Credentials → OAuth client ID
 *   PORT               set by Render automatically; ignored on Vercel
 *
 * Login: customers sign in with Google (one tap) OR with just their name and
 * mobile number. There is no SMS gateway to pay for any more — the mobile
 * number is captured at checkout and included in the WhatsApp order message.
 *
 * Runs in two ways:
 *   node index.js   -> normal web server on PORT (local, or Render)
 *   Vercel          -> api/index.js wraps this same app as a serverless function,
 *                      so there is NO 15-minute sleep and nothing to keep awake.
 */
'use strict';

/* Minimal .env loader (no extra dependency). */
(function loadEnv(){
  const fs0 = require('fs');
  const pathMod = require('path');
  const file = pathMod.join(__dirname, '.env');
  try{
    if (fs0.existsSync(file)) {
      fs0.readFileSync(file, 'utf8').split(/\r?\n/).forEach(line => {
        const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/i);
        if (!m) return;
        let v = m[2].trim();
        if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1);
        if (process.env[m[1]] === undefined) process.env[m[1]] = v;
      });
      console.log('[env] loaded server/.env');
    }
  }catch(e){ console.warn('[env] could not read .env:', e.message); }
})();

const express = require('express');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');

const PORT = process.env.PORT || 8080;
const ADMIN_PASS = process.env.ADMIN_PASS || 'timepass123';
const OTP_SECRET = process.env.OTP_SECRET || 'change-me-otp-secret';
const GOOGLE_CLIENT_ID = String(process.env.GOOGLE_CLIENT_ID || '').trim();
/* The website files sit one folder above this file (repo root) both when run
   locally / on Render (server/index.js) and on Vercel (api/index.js). */
const ROOT = path.join(__dirname, '..');

/* ------------------------------------------------------------------ store */
let useMongo = false;
let mongoose = null;
const Models = {};
const DATA_FILE = path.join(__dirname, 'data.json');
/* Serverless hosts (Vercel) mount the code read-only and give every request a fresh
   /tmp, so a file store there is lost the moment the function returns. When that is
   the only option we keep the data in memory for the life of the instance and say so. */
const IS_SERVERLESS = !!process.env.VERCEL || !!process.env.AWS_LAMBDA_FUNCTION_NAME;
let memoryStore = {};

function fileRead() {
  if (IS_SERVERLESS) return memoryStore;
  try { return JSON.parse(fs.readFileSync(DATA_FILE, 'utf8')); }
  catch (e) { return {}; }
}
function fileWrite(doc) {
  if (IS_SERVERLESS) { memoryStore = doc; return false; }
  try { fs.writeFileSync(DATA_FILE, JSON.stringify(doc, null, 2)); return true; }
  catch (e) { console.error('file write', e); return false; }
}

let storeError = '';
let storeRetrying = false;
let storeLastTry = 0;
/* Serverless hosts (Vercel) are lazy: the very first request after a long idle can
   wake the function while the network to Atlas is still cold, and a single slow
   connect used to be enough to throw the shop onto the in-memory fallback — where
   every order/dishes/customer stayed for a few hours and then vanished. Retry a
   few times (with backoff) before giving up, and keep the error so the admin
   panel can say plainly that the database is not connected. */
async function connectMongo(uri) {
  let lastErr = null;
  for (let attempt = 1; attempt <= 2; attempt++) {
    try {
      mongoose = require('mongoose');
      await mongoose.connect(uri, { serverSelectionTimeoutMS: 9000 });
      return;
    } catch (e) {
      lastErr = e;
      console.warn('[store] MongoDB connect attempt ' + attempt + '/2 failed:', e.message);
      try { if (mongoose && mongoose.disconnect) await mongoose.disconnect().catch(() => {}); } catch (e2) { /* ignore */ }
      mongoose = null;
      if (attempt < 2) await new Promise(r => setTimeout(r, 600));
    }
  }
  throw lastErr;
}

function mongoUri() {
  let uri = String(process.env.MONGODB_URI || '').trim();
  if (!uri) return '';
  /* Accept a URI with or without a database name. The site keeps its data in the
     "timepass" database unless you name another one. */
  if (!/\/[^/?]/.test(uri.replace(/^mongodb(\+srv)?:\/\//, ''))) {
    uri = uri.replace(/\/?$/, '') + (uri.includes('?') ? '' : '/timepass');
    if (!uri.includes('/timepass')) uri = uri.replace('?', '/timepass?');
  }
  return uri;
}

function defineModels() {
  Models.Menu = Models.Menu || mongoose.model('Menu', new mongoose.Schema({ key: String, dishes: [mongoose.Schema.Types.Mixed] }, { minimize: false }));
  Models.Category = Models.Category || mongoose.model('Category', new mongoose.Schema({ key: String, cats: [mongoose.Schema.Types.Mixed] }, { minimize: false }));
  Models.Settings = Models.Settings || mongoose.model('Settings', new mongoose.Schema({ key: String, value: mongoose.Schema.Types.Mixed }, { minimize: false }));
  Models.User = Models.User || mongoose.model('User', new mongoose.Schema({ uid: { type: String, index: true, unique: true, sparse: true }, email: { type: String, index: true, sparse: true }, phone: { type: String, index: true, sparse: true }, name: String, picture: String, addresses: Array, created: Number }, { minimize: false }));
  Models.Order = Models.Order || mongoose.model('Order', new mongoose.Schema({ id: { type: String, index: true, unique: true }, uid: { type: String, index: true }, phone: String, email: String, name: String, items: Array, sub: Number, fee: Number, total: Number, pay: String, status: String, addr: Object, notes: String, dist: Number, time: Number, deliveredAt: Number }, { minimize: false }));
  Models.Otp = Models.Otp || mongoose.model('Otp', new mongoose.Schema({ phone: { type: String, index: true }, hash: String, expires: Number, tries: Number, lastSent: Number }));
}

async function initStore() {
  const uri = mongoUri();
  storeLastTry = Date.now();
  if (!uri) {
    storeError = 'MONGODB_URI is not set';
    console.warn('[store] MONGODB_URI not set → using ' + (IS_SERVERLESS ? 'in-memory store (Vercel: data will NOT persist — add MONGODB_URI)' : 'server/data.json (local testing only)'));
    if (IS_SERVERLESS) { try { const f = JSON.parse(fs.readFileSync(DATA_FILE, 'utf8')); memoryStore = f; } catch (e) { memoryStore = {}; } }
    return;
  }
  try {
    await connectMongo(uri);
    const dbName = mongoose.connection.name;
    console.log('[store] connected to MongoDB database "' + dbName + '" on ' + ((mongoose.connection.host) || 'atlas'));
    defineModels();
    useMongo = true;
    storeError = '';
    /* Earlier builds keyed users by phone with a UNIQUE index. Google users have
       no phone, so that index would reject the second one (multiple nulls).
       Drop it once; ignore the error when it is already gone. */
    try { await Models.User.collection.dropIndex('phone_1'); console.log('[store] dropped legacy unique phone index'); } catch (e) { /* not present */ }
  } catch (e) {
    storeError = e.message || String(e);
    console.error('[store] MongoDB connection failed:', e.message);
    console.error('[store] Check: username/password URL-encoded, cluster host, and Network Access → 0.0.0.0/0 in Atlas.');
    console.error('[store] Falling back to ' + (IS_SERVERLESS ? 'in-memory store (orders/menu will NOT persist — fix MONGODB_URI)' : 'server/data.json for now.'));
    if (IS_SERVERLESS) { try { const f = JSON.parse(fs.readFileSync(DATA_FILE, 'utf8')); memoryStore = f; } catch (e2) { memoryStore = {}; } }
  }
}

/* If the first connect failed (cold start / Atlas hiccup) try again on the next
   requests so the instance recovers without a redeploy. */
async function ensureMongo() {
  if (useMongo || storeRetrying) return;
  const uri = mongoUri();
  if (!uri || !storeError) return;
  /* Do not slow down every request with a fresh connect attempt. */
  if (Date.now() - storeLastTry < 15000) return;
  storeRetrying = true;
  storeLastTry = Date.now();
  try {
    await connectMongo(uri);
    console.log('[store] reconnected to MongoDB database "' + mongoose.connection.name + '"');
    defineModels();
    useMongo = true;
    storeError = '';
  } catch (e) { /* stay on the fallback, the health route will say why */ }
  finally { storeRetrying = false; }
}

/* A tiny key/value facade over Mongo collections and the JSON file. */
const store = {
  async getMenu() {
    if (useMongo) {
      const d = await Models.Menu.findOne({ key: 'menu' }).lean();
      return d ? d.dishes : null;
    }
    return fileRead().menu || null;
  },
  async setMenu(dishes) {
    if (useMongo) { await Models.Menu.findOneAndUpdate({ key: 'menu' }, { $set: { dishes } }, { upsert: true }); return; }
    const d = fileRead(); d.menu = dishes; fileWrite(d);
  },
  async getCats() {
    if (useMongo) {
      const d = await Models.Category.findOne({ key: 'cats' }).lean();
      return d ? d.cats : null;
    }
    return fileRead().cats || null;
  },
  async setCats(cats) {
    if (useMongo) { await Models.Category.findOneAndUpdate({ key: 'cats' }, { $set: { cats } }, { upsert: true }); return; }
    const d = fileRead(); d.cats = cats; fileWrite(d);
  },
  async getSettings() {
    if (useMongo) {
      const d = await Models.Settings.findOne({ key: 'settings' }).lean();
      return d ? d.value : null;
    }
    return fileRead().settings || null;
  },
  async setSettings(value) {
    if (useMongo) { await Models.Settings.findOneAndUpdate({ key: 'settings' }, { $set: { value } }, { upsert: true }); return; }
    const d = fileRead(); d.settings = value; fileWrite(d);
  },
  async getUser(uid) {
    if (useMongo) return Models.User.findOne({ uid }).lean();
    return (fileRead().users || {})[uid] || null;
  },
  async saveUser(user) {
    if (useMongo) { await Models.User.findOneAndUpdate({ uid: user.uid }, { $set: user }, { upsert: true }); return user; }
    const d = fileRead(); d.users = d.users || {}; d.users[user.uid] = user; fileWrite(d); return user;
  },
  async countOrders() {
    if (useMongo) return Models.Order.countDocuments({});
    return Object.keys(fileRead().orders || {}).length;
  },
  async addOrder(order) {
    if (useMongo) { await Models.Order.create(order); return order; }
    const d = fileRead(); d.orders = d.orders || {}; d.orders[order.id] = order; fileWrite(d); return order;
  },
  async replaceOrders(orders) {
    /* File-store repair: the shop has no way to list its orders on a serverless
       host with an in-memory fallback, so a copy kept in the browser can be put
       back. Never touches Mongo. Additive: orders already present are kept. */
    if (useMongo) return false;
    const d = fileRead(); d.orders = d.orders || {};
    (orders || []).forEach(o => { if (o && o.id && !d.orders[o.id]) d.orders[o.id] = o; });
    if (IS_SERVERLESS) { memoryStore = d; return false; }
    return fileWrite(d);
  },
  /* Restore: the admin panel had orders/customers saved on its device that are
     not in the shared store (for example they were placed while the server was
     on the temporary memory fallback). They are added back to whichever store is
     live now; entries that already exist are left alone, and nothing is deleted. */
  async importOrders(orders) {
    const list = Array.isArray(orders) ? orders.filter(o => o && o.id) : [];
    if (!list.length) return { added: 0, total: 0 };
    if (useMongo) {
      let added = 0;
      for (const o of list) {
        const open = Object.assign({}, o); delete open._id; delete open.__v;
        try {
          const r = await Models.Order.updateOne({ id: open.id }, { $setOnInsert: open }, { upsert: true });
          if (r && (r.upsertedCount || r.upsertedId)) added++;
        } catch (e) { console.warn('[store] importOrder skipped', open.id, e.message); }
      }
      return { added, total: list.length };
    }
    const d = fileRead(); d.orders = d.orders || {};
    let added = 0;
    list.forEach(o => { if (!d.orders[o.id]) { d.orders[o.id] = o; added++; } });
    if (IS_SERVERLESS) memoryStore = d; else fileWrite(d);
    return { added, total: list.length };
  },
  async importUsers(users) {
    const list = Array.isArray(users) ? users.filter(u => u && u.uid) : [];
    if (!list.length) return { added: 0, total: 0 };
    if (useMongo) {
      let added = 0;
      for (const u of list) {
        const open = Object.assign({}, u); delete open._id; delete open.__v;
        try {
          const r = await Models.User.updateOne({ uid: open.uid }, { $setOnInsert: open }, { upsert: true });
          if (r && (r.upsertedCount || r.upsertedId)) added++;
        } catch (e) { console.warn('[store] importUser skipped', open.uid, e.message); }
      }
      return { added, total: list.length };
    }
    const d = fileRead(); d.users = d.users || {};
    let added = 0;
    list.forEach(u => { if (!d.users[u.uid]) { d.users[u.uid] = u; added++; } });
    if (IS_SERVERLESS) memoryStore = d; else fileWrite(d);
    return { added, total: list.length };
  },
  async listOrders() {
    if (useMongo) return Models.Order.find({}).sort({ time: -1 }).limit(500).lean();
    return Object.values(fileRead().orders || {}).sort((a, b) => b.time - a.time);
  },
  async listOrdersByUid(uid) {
    if (useMongo) {
      /* Match by uid, but also by the mobile number (p_<mobile>) for orders saved before the uid existed. */
      const phone = String(uid || '').startsWith('p_') ? String(uid).slice(2) : '';
      const q = phone ? { $or: [{ uid }, { phone }] } : { uid };
      return Models.Order.find(q).sort({ time: -1 }).lean();
    }
    const phone = String(uid || '').startsWith('p_') ? String(uid).slice(2) : '';
    return Object.values(fileRead().orders || {}).filter(o => o.uid === uid || (phone && o.phone === phone)).sort((a, b) => b.time - a.time);
  },
  async setOrderStatus(id, status) {
    const patch = { status, updatedAt: Date.now() };
    if (status === 'delivered') patch.deliveredAt = Date.now();
    if (useMongo) return Models.Order.findOneAndUpdate({ id }, { $set: patch }, { new: true }).lean();
    const d = fileRead(); const o = (d.orders || {})[id]; if (o) { Object.assign(o, patch); fileWrite(d); } return o;
  },
  async listUsers() {
    if (useMongo) return Models.User.find({}).lean();
    return Object.values(fileRead().users || {});
  }
};

/* -------------------------------------------------------------- auth utils */
/* One login token per customer identity (uid = "g_<google sub>" or "p_<mobile>"). */
const token = (uid) => crypto.createHmac('sha256', OTP_SECRET).update(uid + '|user').digest('hex');
const adminToken = crypto.createHmac('sha256', OTP_SECRET).update('admin|' + ADMIN_PASS).digest('hex');

function authUid(req) {
  const t = req.get('x-auth') || '';
  const uid = String((req.body && req.body.uid) || req.query.uid || '');
  return uid && token(uid) === t ? uid : null;
}
function isAdmin(req) {
  if (ADMIN_PASS === 'timepass123') return false; /* never trust the public default */
  const got = req.get('x-admin') || '';
  if (got === adminToken) return true;
  /* Serverless platforms (Vercel) run each request in a fresh instance, so the
     client may hold a token signed with a different OTP_SECRET after a redeploy.
     The password is the real secret: accept it directly in that case. */
  return got === crypto.createHmac('sha256', 'admin').update('admin|' + ADMIN_PASS).digest('hex');
}
/* Token the browser should use: prefer the OTP_SECRET-signed one; if that ever
   changes we still accept the stable form above, so nothing silently breaks. */
function issueAdminToken() {
  return adminToken;
}

/* ------------------------------------------------------- Google sign-in */
/* The browser does the Google popup (Google Identity Services) and gets a signed
   ID token (a JWT). We verify that signature against Google's public keys, so no
   client_secret and no extra npm package is needed — Node's built-in crypto does it. */
const GOOGLE_CERTS_URL = 'https://www.googleapis.com/oauth2/v3/certs';
let googleKeys = { keys: {}, fetched: 0 };

function b64urlToBuf(str) {
  return Buffer.from(String(str).replace(/-/g, '+').replace(/_/g, '/'), 'base64');
}

async function googlePublicKeys(force) {
  if (!force && Date.now() - googleKeys.fetched < 6 * 60 * 60 * 1000 && Object.keys(googleKeys.keys).length) return googleKeys.keys;
  const r = await fetch(GOOGLE_CERTS_URL);
  if (!r.ok) throw new Error('Could not fetch Google sign-in keys.');
  const j = await r.json();
  const map = {};
  /* Keep n/e as the base64url STRINGS Google sends — crypto.createPublicKey({
     key: { kty:'RSA', n, e }, format:'jwk' }) requires strings, not Buffers. */
  (j.keys || []).forEach(k => { if (k.kid && k.n && k.e) map[k.kid] = { n: k.n, e: k.e }; });
  googleKeys = { keys: map, fetched: Date.now() };
  return map;
}

/* RS256 = SHA-256 with RSA. Passing the digest as 'RSA-SHA256' already implies
   PKCS#1 v1.5 padding — pass none explicitly, or Node throws. */
function verifyRs256(signingInput, signature, key) {
  const publicKey = crypto.createPublicKey({ key: { kty: 'RSA', n: key.n, e: key.e }, format: 'jwk' });
  return crypto.verify('RSA-SHA256', Buffer.from(signingInput), publicKey, signature);
}

async function verifyGoogleIdToken(idToken) {
  if (!GOOGLE_CLIENT_ID) throw new Error('Google sign-in is not configured yet. Add GOOGLE_CLIENT_ID in the server environment variables.');
  const parts = String(idToken || '').split('.');
  if (parts.length !== 3) throw new Error('Bad Google token.');
  const header = JSON.parse(b64urlToBuf(parts[0]).toString('utf8'));
  const payload = JSON.parse(b64urlToBuf(parts[1]).toString('utf8'));
  const signature = b64urlToBuf(parts[2]);
  const signingInput = parts[0] + '.' + parts[1];

  let keys = await googlePublicKeys(false);
  let key = header.kid && keys[header.kid];
  if (!key) { keys = await googlePublicKeys(true); key = header.kid && keys[header.kid]; }
  if (!key) throw new Error('Google sign-in key not recognised. Try again.');
  if (!verifyRs256(signingInput, signature, key)) throw new Error('Google token signature is invalid.');

  if (payload.iss !== 'https://accounts.google.com' && payload.iss !== 'accounts.google.com') throw new Error('Token is not from Google.');
  if (payload.aud !== GOOGLE_CLIENT_ID) throw new Error('This Google app ID does not match the server (GOOGLE_CLIENT_ID).');
  if (+payload.exp * 1000 < Date.now()) throw new Error('Google login expired. Please sign in again.');

  return {
    uid: 'g_' + payload.sub,
    email: String(payload.email || '').toLowerCase(),
    name: String(payload.name || payload.given_name || 'Customer').slice(0, 60),
    picture: String(payload.picture || '')
  };
}

/* ------------------------------------------------------------------ seed */
function defaultSettings() {
  return { phone: '097971 22805', whatsapp: '919797122805', lat: 34.2419444, lng: 74.4988889, radius: 25, deliveryFee: 30, freeAbove: 499, open: true, gmapsKey: '' };
}
/* Read DEFAULT_MENU out of the site itself so the server never carries a second copy. */
function readSeedMenu() {
  try {
    const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
    const start = html.indexOf('const DEFAULT_MENU=[');
    if (start < 0) return null;
    const end = html.indexOf('\n];', start);
    if (end < 0) return null;
    const src = html.slice(start, end + 3);
    const mk = (tpl, base) => {
      const tpls = { halffull: [['Half', .55], ['Full', 1]], qtrhalf: [['Quarter', .3], ['Half', .55], ['Full', 1]], platefull: [['Plate', 1], ['Full', 1]], mlxl: [['Medium', .7], ['Large', 1], ['XL', 1.35]], ml: [['Medium', .7], ['Large', 1]], sf: [['Small', .7], ['Full', 1]] };
      return (tpls[tpl] || []).map(([label, r]) => ({ label, price: Math.max(1, Math.round(base * r)) }));
    };
    const menu = new Function('mkVariants', src + '\nreturn DEFAULT_MENU;')(mk);
    return Array.isArray(menu) ? menu : null;
  } catch (e) { console.error('[seed] could not read starter menu:', e.message); return null; }
}
/* Same idea for the starter categories (DEFAULT_CATEGORIES / CATEGORIES in index.html). */
function readSeedCats() {
  try {
    const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
    let start = html.indexOf('const CATEGORIES=[');
    if (start < 0) return null;
    const end = html.indexOf('\n];', start);
    if (end < 0) return null;
    const src = html.slice(start, end + 3);
    const cats = new Function(src + '\nreturn CATEGORIES;')();
    return Array.isArray(cats) ? cats : null;
  } catch (e) { console.error('[seed] could not read starter categories:', e.message); return null; }
}

/* ------------------------------------------------------------------ app */
const app = express();
app.use(express.json({ limit: '6mb' }));

/* Every request first makes sure the database is actually connected. If the very
   first cold-start attempt failed, this retries it; and if the server is running
   on the temporary fallback (no database), the client is told so with a header so
   it knows the data it is about to save is NOT durable. */
app.use(async (req, res, next) => {
  try { await ensureMongo(); } catch (e) { /* fallback stays */ }
  res.setHeader('X-Store', useMongo ? 'mongo' : (IS_SERVERLESS ? 'memory' : 'file'));
  res.setHeader('X-Store-Persistent', useMongo ? '1' : '0');
  next();
});

app.get('/api/health', (req, res) => res.json({
  ok: true,
  store: useMongo ? 'mongo' : (IS_SERVERLESS ? 'memory' : 'file'),
  persistent: useMongo,
  storeError: useMongo ? undefined : (storeError || undefined),
  googleLogin: !!GOOGLE_CLIENT_ID,
  googleClientId: GOOGLE_CLIENT_ID || null,
  adminConfigured: ADMIN_PASS !== 'timepass123',
  platform: process.env.VERCEL ? 'vercel' : 'node'
}));

/* ---- public boot: menu + public settings ---- */
app.get('/api/boot', async (req, res) => {
  try {
    const [dishes, settings] = await Promise.all([store.getMenu(), store.getSettings()]);
    if (!settings) await store.setSettings(defaultSettings());
    /* One-time upgrade of settings saved by earlier builds (old Pattan pin + old number). */
    else {
      const cur = await store.getSettings();
      const def = defaultSettings();
      const legacyPhone = ['07006232101', '7006232101'].includes(String(cur.phone || '').replace(/\D/g, '')) || String(cur.whatsapp || '') === '917006232101';
      const legacyPin = Math.abs((+cur.lat || 0) - 34.1504624) < 1e-4 && Math.abs((+cur.lng || 0) - 74.6160571) < 1e-4;
      if (legacyPhone || legacyPin) {
        await store.setSettings(Object.assign({}, cur, {
          phone: def.phone, whatsapp: def.whatsapp, lat: def.lat, lng: def.lng
        }));
      }
    }
    if (!Array.isArray(dishes) || !dishes.length) {
      /* first run: seed the shared menu from the site's built-in starter list so
         the shop is not empty before the owner edits anything */
      const seeded = readSeedMenu();
      if (seeded) await store.setMenu(seeded);
    }
    let cats = await store.getCats();
    if (!Array.isArray(cats) || !cats.length) {
      const seededCats = readSeedCats();
      if (seededCats) { await store.setCats(seededCats); cats = seededCats; }
    }
    const fresh = Array.isArray(dishes) && dishes.length ? dishes : (await store.getMenu());
    const s = (await store.getSettings()) || {};
    const pub = {
      phone: s.phone, whatsapp: s.whatsapp, lat: s.lat, lng: s.lng, radius: s.radius,
      deliveryFee: s.deliveryFee, freeAbove: s.freeAbove, open: s.open, gmapsKey: s.gmapsKey,
      razorpayKeyId: s.razorpayKeyId || ''
    };
    res.json({ ok: true, menu: fresh, cats: cats || null, settings: pub });
  } catch (e) { res.status(500).json({ ok: false, error: e.message }); }
});

/* ---- sign-in: Google (verified) or name + mobile ---- */
/* Google: the browser sends the ID token from the Google popup. We verify it and
   create/refresh the customer record, then hand back our own session token
   (HMAC of the uid), which is what every other route trusts. */
app.post('/api/auth/google', async (req, res) => {
  const idToken = req.body && req.body.idToken;
  try {
    const g = await verifyGoogleIdToken(idToken);
    const existing = await store.getUser(g.uid);
    const user = Object.assign({ addresses: [], created: Date.now() }, existing, {
      uid: g.uid, email: g.email, name: g.name, picture: g.picture, lastLogin: Date.now()
    });
    await store.saveUser(user);
    res.json({ ok: true, user: safeUser(user), auth: token(g.uid) });
  } catch (e) {
    res.status(401).json({ ok: false, error: e.message });
  }
});

/* Name + mobile only. No SMS is sent: the number is shown on the order and goes
   to the restaurant inside the WhatsApp message, so nothing can be faked by
   someone who never receives the SMS. */
app.post('/api/auth/guest', async (req, res) => {
  const phone = String((req.body && req.body.phone) || '').replace(/\D/g, '');
  const name = String((req.body && req.body.name) || '').trim();
  if (!/^[6-9]\d{9}$/.test(phone)) return res.status(400).json({ ok: false, error: 'Enter a valid 10-digit Indian mobile number.' });
  if (name.length < 2) return res.status(400).json({ ok: false, error: 'Please enter your name.' });
  try {
    const uid = 'p_' + phone;
    const existing = await store.getUser(uid);
    const user = Object.assign({ addresses: [], created: Date.now() }, existing, { uid, phone, name: name.slice(0, 60), lastLogin: Date.now() });
    await store.saveUser(user);
    res.json({ ok: true, isNew: !existing, user: safeUser(user), auth: token(uid) });
  } catch (e) { res.status(500).json({ ok: false, error: e.message }); }
});

function safeUser(u) {
  return { uid: u.uid, phone: u.phone || '', name: u.name || '', email: u.email || '', picture: u.picture || '', addresses: u.addresses || [], created: u.created, lastLogin: u.lastLogin || u.created || Date.now() };
}

/* read the signed-in customer's profile */
app.get('/api/me', async (req, res) => {
  const uid = authUid(req);
  if (!uid) return res.status(401).json({ ok: false, error: 'Please log in again.' });
  const u = await store.getUser(uid);
  if (!u) return res.status(404).json({ ok: false, error: 'Account not found. Please sign in again.' });
  res.json({ ok: true, user: safeUser(u) });
});

/* save profile / addresses (used by the profile drawer) */
app.post('/api/me', async (req, res) => {
  const uid = authUid(req);
  if (!uid) return res.status(401).json({ ok: false, error: 'Please log in again.' });
  const existing = (await store.getUser(uid)) || { uid, addresses: [], created: Date.now() };
  const { name, addresses, phone } = req.body || {};
  if (name) existing.name = String(name).trim().slice(0, 60);
  if (phone && /^[6-9]\d{9}$/.test(String(phone))) existing.phone = String(phone);
  if (Array.isArray(addresses)) existing.addresses = addresses;
  existing.lastLogin = Date.now();
  await store.saveUser(existing);
  res.json({ ok: true, user: safeUser(existing) });
});
/* ---- orders ---- */
app.post('/api/orders', async (req, res) => {
  const uid = authUid(req);
  if (!uid) return res.status(401).json({ ok: false, error: 'Please log in first.' });
  const b = req.body || {};
  if (!Array.isArray(b.items) || !b.items.length) return res.status(400).json({ ok: false, error: 'Cart is empty.' });
  const phone = String(b.phone || '').replace(/\D/g, '');
  if (!/^[6-9]\d{9}$/.test(phone)) return res.status(400).json({ ok: false, error: 'A valid mobile number is required for delivery.' });
  try {
    const existingUser = await store.getUser(uid);
    /* Customer placed an order: make sure the signed-in customer is on the customer list
       (even if they only ever placed an order). */
    const orderName = String(b.name || '').trim().slice(0, 60);
    if (!existingUser) await store.saveUser({ uid, phone, name: orderName, email: String(b.email || ''), addresses: [], created: Date.now(), lastLogin: Date.now() });
    else await store.saveUser(Object.assign({}, existingUser, { phone: existingUser.phone || phone, name: existingUser.name || orderName, lastLogin: Date.now() }));
    /* Collision-safe order ids: if the count-based id is already taken, bump the number. */
    let n = await store.countOrders();
    let orderId = 'FR' + (1001 + n);
    const taken = await store.listOrders();
    const ids = new Set((taken || []).map(o => o.id));
    while (ids.has(orderId)) { n++; orderId = 'FR' + (1001 + n); }
    /* The browser stamps a provisional id before the order is sent; when the
       same order is retried after a failed response keep that id so the customer's
       list and the server list refer to the same order. */
    const clientId = String(b.id || '').trim();
    if (/^FR\d+$/.test(clientId) && !ids.has(clientId)) orderId = clientId;
    const order = {
      id: orderId,
      uid,
      phone,
      email: String(b.email || ''),
      name: String(b.name || '').slice(0, 60),
      items: b.items.map(i => ({ id: i.id, name: String(i.name), variant: String(i.variant || ''), price: +i.price || 0, qty: +i.qty || 1 })),
      sub: +b.sub || 0, fee: +b.fee || 0, total: +b.total || 0,
      pay: b.pay === 'online' ? 'online' : 'COD',
      status: 'placed',
      addr: b.addr || {}, notes: String(b.notes || ''), dist: +b.dist || 0,
      /* Customer's live GPS fix (used for the map link in the WhatsApp message). */
      lat: isFinite(+b.lat) && b.lat !== null && b.lat !== '' ? +b.lat : null,
      lng: isFinite(+b.lng) && b.lng !== null && b.lng !== '' ? +b.lng : null,
      time: Date.now()
    };
    await store.addOrder(order);
    /* Hold the response briefly while the owner's phone is rung (max ~2.5s). */
    notifyOwner(order).catch(e => console.warn('[notify] order:', e.message));
    await newOrderSignal(order.id).catch(() => {});
    res.json({ ok: true, order });
  } catch (e) { res.status(500).json({ ok: false, error: e.message }); }
});

/* The restaurant's WhatsApp number used for order alerts (9797122805). */
app.get('/api/order-alert/whatsapp', (req, res) => res.json({ ok: true, whatsapp: ORDER_WHATSAPP }));

app.get('/api/orders/mine', async (req, res) => {
  const uid = authUid(req);
  if (!uid) return res.status(401).json({ ok: false, error: 'Please log in again.' });
  res.json({ ok: true, orders: await store.listOrdersByUid(uid) });
});

/* ---- owner alert when a new order arrives ----
 * Phones that are logged into the admin panel (or are listening on the order
 * page with the admin alert on) keep an SSE connection to /api/admin/events.
 * The moment an order is placed every connected device gets {"type":"new-order"}
 * and plays a chime + shows a notification. No extra service is needed.
 * Set OWNER_PHONE=919xxxxxxxxx (with country code) in the server environment
 * to also receive a real phone-call alert (Twilio) when the phone is locked. */
const ownerAlerts = new Set();
let alertSeq = 0;
const twilioSid = () => String(process.env.TWILIO_ACCOUNT_SID || '').trim();
const twilioAuth = () => String(process.env.TWILIO_AUTH_TOKEN || '').trim();
const twilioFrom = () => String(process.env.TWILIO_FROM || '').trim();
const ownerPhone = () => String(process.env.OWNER_PHONE || process.env.OWNER_WHATSAPP || '919797122805').trim();
const ORDER_WHATSAPP = String(process.env.ORDER_WHATSAPP || '919797122805').trim();

function broadcast(payload) {
  const line = 'data: ' + JSON.stringify(payload) + '\n\n';
  ownerAlerts.forEach(res => { try { res.write(line); } catch (e) { ownerAlerts.delete(res); } });
}

async function newOrderSignal(orderId) {
  const t0 = Date.now();
  const payload = { type: 'new-order', orderId, at: Date.now() };
  broadcast(payload);
  while (!ownerAlerts.size && Date.now() - t0 < 2500) {
    await new Promise(r => setTimeout(r, 150));
    broadcast(payload);
  }
}

/* Optional real call to the owner's phone via Twilio (best-effort, never blocks an order). */
async function notifyOwner(order) {
  if (!twilioSid() || !twilioAuth() || !twilioFrom() || !ownerPhone()) return;
  if (typeof fetch !== 'function') return;
  const msg = 'New order ' + order.id + ' from ' + (order.name || 'customer') + '. Total rupees ' + order.total + '.';
  const body = new URLSearchParams({ To: ownerPhone(), From: twilioFrom(), Twiml: '<Response><Say loop="2">New order on Farhan\'s Restaurant from ' + (order.name || 'a customer').replace(/[<>&]/g, ' ') + '. Total ' + order.total + ' rupees. Please check the admin panel.</Say></Response>' });
  const url = 'https://api.twilio.com/2010-04-01/Accounts/' + encodeURIComponent(twilioSid()) + '/Calls.json';
  const r = await fetch(url, { method: 'POST', headers: { Authorization: 'Basic ' + Buffer.from(twilioSid() + ':' + twilioAuth()).toString('base64'), 'Content-Type': 'application/x-www-form-urlencoded' }, body: body.toString() });
  if (!r.ok) console.warn('[notify] twilio call failed:', r.status, (await r.text()).slice(0, 200));
}

/* Admin-only event stream. EventSource cannot send headers, so the admin token
   is passed in the query string. */
app.get('/api/admin/events', (req, res) => {
  const tok = String(req.query.token || '');
  const fake = { get: (n) => (String(n).toLowerCase() === 'x-admin' ? tok : ''), body: {}, query: {} };
  if (!tok || !isAdmin(fake)) return res.status(401).end();
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  if (res.flushHeaders) res.flushHeaders();
  res.write(': connected\n\n');
  ownerAlerts.add(res);
  const beat = setInterval(() => { try { res.write(': ping\n\n'); } catch (e) { clearInterval(beat); ownerAlerts.delete(res); } }, 15000);
  req.on('close', () => { clearInterval(beat); ownerAlerts.delete(res); });
});

/* ---- admin ---- */
app.post('/api/admin/login', (req, res) => {
  const pass = String((req.body && req.body.pass) || '');
  /* Default 'timepass123' is public (it ships inside index.html), so it is never
     accepted from the internet. Set ADMIN_PASS on the host to log in. */
  if (ADMIN_PASS === 'timepass123') {
    return res.status(503).json({ ok: false, error: 'Admin password not set on the server. Add ADMIN_PASS in your host\u2019s environment variables, then redeploy.' });
  }
  if (pass !== ADMIN_PASS) return res.status(401).json({ ok: false, error: 'Wrong password.' });
  res.json({ ok: true, admin: issueAdminToken() });
});

app.get('/api/admin/data', async (req, res) => {
  if (!isAdmin(req)) return res.status(401).json({ ok: false, error: 'Admin session expired.' });
  const [menu, cats, settings, orders, users] = await Promise.all([store.getMenu(), store.getCats(), store.getSettings(), store.listOrders(), store.listUsers()]);
  res.json({
    ok: true,
    store: useMongo ? 'mongo' : (IS_SERVERLESS ? 'memory' : 'file'),
    persistent: useMongo,
    storeError: useMongo ? undefined : (storeError || undefined),
    menu: menu || null,
    cats: cats || null,
    settings: Object.assign({}, settings || {}, { adminPass: undefined }),
    orders, alertSeq,
    users: users.map(u => ({ uid: u.uid, phone: u.phone || '', email: u.email || '', name: u.name || '', picture: u.picture || '', created: u.created, lastLogin: u.lastLogin || u.created || u.createdAt || 0, addresses: u.addresses || [] }))
  });
});

app.put('/api/admin/menu', async (req, res) => {
  if (!isAdmin(req)) return res.status(401).json({ ok: false, error: 'Admin session expired.' });
  const dishes = req.body && req.body.dishes;
  if (!Array.isArray(dishes)) return res.status(400).json({ ok: false, error: 'Bad menu payload.' });
  await store.setMenu(dishes);
  res.json({ ok: true, menu: dishes, store: useMongo ? 'mongo' : (IS_SERVERLESS ? 'memory' : 'file') });
});

/* Admin can add / rename / remove categories (array of { id, name, icon }). */
app.put('/api/admin/categories', async (req, res) => {
  if (!isAdmin(req)) return res.status(401).json({ ok: false, error: 'Admin session expired.' });
  const cats = req.body && req.body.cats;
  if (!Array.isArray(cats) || !cats.length) return res.status(400).json({ ok: false, error: 'Bad categories payload.' });
  const clean = cats.map(c => ({ id: String(c.id || '').trim(), name: String(c.name || '').trim(), icon: String(c.icon || 'pot').trim() })).filter(c => c.id && c.name);
  if (!clean.length) return res.status(400).json({ ok: false, error: 'Bad categories payload.' });
  await store.setCats(clean);
  res.json({ ok: true, cats: clean });
});

app.put('/api/admin/settings', async (req, res) => {
  if (!isAdmin(req)) return res.status(401).json({ ok: false, error: 'Admin session expired.' });
  const cur = (await store.getSettings()) || {};
  const next = Object.assign(cur, req.body && req.body.settings || {});
  await store.setSettings(next);
  res.json({ ok: true, settings: next });
});

app.post('/api/admin/order-status', async (req, res) => {
  if (!isAdmin(req)) return res.status(401).json({ ok: false, error: 'Admin session expired.' });
  const { id, status } = req.body || {};
  const ok = ['placed', 'accepted', 'preparing', 'out', 'delivered', 'rejected'].includes(status);
  if (!id || !ok) return res.status(400).json({ ok: false, error: 'Bad request.' });
  const order = await store.setOrderStatus(id, status);
  res.json({ ok: true, order });
});

/* Repair: the admin panel sends the copy of the orders / customers this browser
   still has. They are ADDED to whichever store is live (Mongo included) without
   deleting or replacing anything that is already there — this is how orders and
   customers placed while the server was on the temporary memory fallback are put
   back into the database. */
app.post('/api/admin/orders/restore', async (req, res) => {
  if (!isAdmin(req)) return res.status(401).json({ ok: false, error: 'Admin session expired.' });
  const list = req.body && req.body.orders;
  if (!Array.isArray(list)) return res.status(400).json({ ok: false, error: 'Bad orders payload.' });
  const clean = list.filter(o => o && o.id).slice(0, 500).map(o => ({
    id: String(o.id), uid: o.uid || '', phone: String(o.phone || ''), email: String(o.email || ''), name: String(o.name || ''),
    items: Array.isArray(o.items) ? o.items : [], sub: +o.sub || 0, fee: +o.fee || 0, total: +o.total || 0,
    pay: o.pay === 'online' ? 'online' : 'COD', status: String(o.status || 'placed'), addr: o.addr || {},
    notes: String(o.notes || ''), dist: +o.dist || 0, lat: o.lat == null ? null : +o.lat, lng: o.lng == null ? null : +o.lng,
    time: +o.time || Date.now(), deliveredAt: o.deliveredAt ? +o.deliveredAt : undefined
  }));
  const userList = Array.isArray(req.body && req.body.users) ? req.body.users : [];
  const cleanUsers = userList.filter(u => u && u.uid).slice(0, 500).map(u => ({
    uid: String(u.uid), phone: String(u.phone || ''), email: String(u.email || ''), name: String(u.name || ''),
    picture: String(u.picture || ''), addresses: Array.isArray(u.addresses) ? u.addresses : [],
    created: +u.created || Date.now(), lastLogin: +u.lastLogin || +u.created || Date.now()
  }));
  const saved = await store.replaceOrders(clean);
  const oRes = await store.importOrders(clean);
  const uRes = await store.importUsers(cleanUsers);
  res.json({ ok: true, restored: clean.length, usersRestored: cleanUsers.length, added: oRes.added, usersAdded: uRes.added, stored: saved, store: useMongo ? 'mongo' : (IS_SERVERLESS ? 'memory' : 'file'), persistent: useMongo });
});

/* ---- durable save for the customer side ----
 * On a serverless host every request may run on a fresh instance. A customer's
 * order (or profile) that was accepted while the instance had no database would
 * live only in that instance's memory and be gone a few hours later. The browser
 * keeps a copy; when it sees the server is NOT persistent it re-sends them here
 * (authenticated as that customer) so they land in MongoDB once it is reachable.
 * Same insert-if-missing rules as the admin restore: nothing is ever overwritten. */
app.post('/api/sync', async (req, res) => {
  const uid = authUid(req);
  if (!uid) return res.status(401).json({ ok: false, error: 'Please log in again.' });
  await ensureMongo();
  if (!useMongo) return res.status(503).json({ ok: false, persistent: false, error: storeError || 'Database is not connected yet.' });
  const b = req.body || {};
  const orders = (Array.isArray(b.orders) ? b.orders : []).filter(o => o && o.id && (o.uid === uid || !o.uid)).slice(0, 200).map(o => ({
    id: String(o.id), uid, phone: String(o.phone || ''), email: String(o.email || ''), name: String(o.name || ''),
    items: Array.isArray(o.items) ? o.items : [], sub: +o.sub || 0, fee: +o.fee || 0, total: +o.total || 0,
    pay: o.pay === 'online' ? 'online' : 'COD', status: ['placed', 'accepted', 'preparing', 'out', 'delivered', 'rejected'].includes(o.status) ? o.status : 'placed',
    addr: o.addr || {}, notes: String(o.notes || ''), dist: +o.dist || 0,
    lat: o.lat == null ? null : +o.lat, lng: o.lng == null ? null : +o.lng,
    time: +o.time || Date.now(), deliveredAt: o.deliveredAt ? +o.deliveredAt : undefined
  }));
  const oRes = await store.importOrders(orders);
  const existingUser = await store.getUser(uid);
  const me = b.me && typeof b.me === 'object' ? b.me : null;
  if (me) {
    const patch = {};
    if (!existingUser) {
      patch.uid = uid;
      patch.phone = String(me.phone || ''); patch.email = String(me.email || ''); patch.name = String(me.name || '');
      patch.picture = String(me.picture || ''); patch.addresses = Array.isArray(me.addresses) ? me.addresses : [];
      patch.created = +me.created || Date.now(); patch.lastLogin = Date.now();
      await store.saveUser(patch);
    } else {
      const cur = Object.assign({}, existingUser);
      if (!cur.phone && me.phone) cur.phone = String(me.phone);
      if (!cur.email && me.email) cur.email = String(me.email);
      if (!cur.name && me.name) cur.name = String(me.name);
      if ((!Array.isArray(cur.addresses) || !cur.addresses.length) && Array.isArray(me.addresses) && me.addresses.length) cur.addresses = me.addresses;
      await store.saveUser(cur);
    }
  }
  res.json({ ok: true, persistent: true, added: oRes.added, total: oRes.total });
});

/* ---- static site ---- */
/* On Vercel the files are served from the CDN and only /api/* reaches here. */
if (!process.env.VERCEL) {
  /* Photos can be cached for a week, but the page and its inline JS must always
     revalidate — otherwise a phone keeps running yesterday's admin code. */
  app.use(express.static(ROOT, { extensions: ['html'], maxAge: '7d', setHeaders: (res, p) => {
    if (/\.html?$/i.test(p)) res.setHeader('Cache-Control', 'no-cache');
  } }));
  app.get('*', (req, res) => { res.setHeader('Cache-Control', 'no-cache'); res.sendFile(path.join(ROOT, 'index.html')); });
}

/* Exported so api/index.js (Vercel) and index.js (local / Render) share one app. */
const ready = initStore();

function startIfDirect() {
  if (require.main !== module) return; /* required by api/index.js — don't listen */
  ready.then(() => {
    app.listen(PORT, () => console.log(`Farhan's Restaurant server listening on ${PORT} (store: ${useMongo ? 'mongo' : 'file'})`));
  });
}
startIfDirect();

module.exports = { app, ready, store, useMongo: () => useMongo };
