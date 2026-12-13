/* TIME PASS — shared backend
 * ------------------------------------------------------------
 * Serves the website (the folder above) and a small JSON API so that every
 * phone sees the same menu, the same stock and the same orders, and so that
 * sign-up can send a REAL SMS OTP.
 *
 * Configuration comes from environment variables, or from a server/.env file
 * (handy when running on your own machine). Never commit the real .env.
 *
 *   MONGODB_URI   mongodb+srv://user:pass@cluster0.xxxx.mongodb.net/timepass
 *   ADMIN_PASS    your admin password (used to change settings)
 *   OTP_SECRET    any long random string (signs login tokens)
 *   TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN, TWILIO_FROM  (optional: real SMS)
 *   MSG91_AUTH_KEY, MSG91_TEMPLATE_ID, MSG91_SENDER     (optional: India SMS)
 *   PORT          set by Render automatically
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
const ROOT = path.join(__dirname, '..');

/* ------------------------------------------------------------------ store */
let useMongo = false;
let mongoose = null;
const Models = {};
const DATA_FILE = path.join(__dirname, 'data.json');

function fileRead() {
  try { return JSON.parse(fs.readFileSync(DATA_FILE, 'utf8')); }
  catch (e) { return {}; }
}
function fileWrite(doc) {
  try { fs.writeFileSync(DATA_FILE, JSON.stringify(doc, null, 2)); } catch (e) { console.error('file write', e); }
}

async function initStore() {
  let uri = String(process.env.MONGODB_URI || '').trim();
  if (!uri) {
    console.warn('[store] MONGODB_URI not set → using server/data.json (local testing only)');
    return;
  }
  /* Accept a URI with or without a database name. The site keeps its data in the
     "timepass" database unless you name another one. */
  if (!/\/[^/?]/.test(uri.replace(/^mongodb(\+srv)?:\/\//, ''))) {
    uri = uri.replace(/\/?$/, '') + (uri.includes('?') ? '' : '/timepass');
    if (!uri.includes('/timepass')) uri = uri.replace('?', '/timepass?');
  }
  try {
    mongoose = require('mongoose');
    await mongoose.connect(uri, { serverSelectionTimeoutMS: 12000 });
    const dbName = mongoose.connection.name;
    console.log('[store] connected to MongoDB database "' + dbName + '" on ' + ((mongoose.connection.host) || 'atlas'));
    Models.Menu = mongoose.model('Menu', new mongoose.Schema({ key: String, dishes: [mongoose.Schema.Types.Mixed] }, { minimize: false }));
    Models.Settings = mongoose.model('Settings', new mongoose.Schema({ key: String, value: mongoose.Schema.Types.Mixed }, { minimize: false }));
    Models.User = mongoose.model('User', new mongoose.Schema({ phone: { type: String, index: true, unique: true }, name: String, addresses: Array, created: Number }, { minimize: false }));
    Models.Order = mongoose.model('Order', new mongoose.Schema({ id: { type: String, index: true, unique: true }, phone: String, name: String, items: Array, sub: Number, fee: Number, total: Number, pay: String, status: String, addr: Object, notes: String, dist: Number, time: Number, deliveredAt: Number }, { minimize: false }));
    Models.Otp = mongoose.model('Otp', new mongoose.Schema({ phone: { type: String, index: true }, hash: String, expires: Number, tries: Number, lastSent: Number }));
    useMongo = true;
  } catch (e) {
    console.error('[store] MongoDB connection failed:', e.message);
    console.error('[store] Check: username/password URL-encoded, cluster host, and Network Access → 0.0.0.0/0 in Atlas.');
    console.error('[store] Falling back to server/data.json for now.');
  }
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
  async getUser(phone) {
    if (useMongo) return Models.User.findOne({ phone }).lean();
    return (fileRead().users || {})[phone] || null;
  },
  async saveUser(user) {
    if (useMongo) { await Models.User.findOneAndUpdate({ phone: user.phone }, { $set: user }, { upsert: true }); return user; }
    const d = fileRead(); d.users = d.users || {}; d.users[user.phone] = user; fileWrite(d); return user;
  },
  async countOrders() {
    if (useMongo) return Models.Order.countDocuments({});
    return Object.keys(fileRead().orders || {}).length;
  },
  async addOrder(order) {
    if (useMongo) { await Models.Order.create(order); return order; }
    const d = fileRead(); d.orders = d.orders || {}; d.orders[order.id] = order; fileWrite(d); return order;
  },
  async listOrders() {
    if (useMongo) return Models.Order.find({}).sort({ time: -1 }).limit(500).lean();
    return Object.values(fileRead().orders || {}).sort((a, b) => b.time - a.time);
  },
  async listOrdersByPhone(phone) {
    if (useMongo) return Models.Order.find({ phone }).sort({ time: -1 }).lean();
    return Object.values(fileRead().orders || {}).filter(o => o.phone === phone).sort((a, b) => b.time - a.time);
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
  },
  async saveOtp(phone, hash, expires, lastSent) {
    if (useMongo) { await Models.Otp.findOneAndUpdate({ phone }, { $set: { hash, expires, lastSent, tries: 0 } }, { upsert: true }); return; }
    const d = fileRead(); d.otps = d.otps || {}; d.otps[phone] = { hash, expires, lastSent, tries: 0 }; fileWrite(d);
  },
  async getOtp(phone) {
    if (useMongo) return Models.Otp.findOne({ phone }).lean();
    return (fileRead().otps || {})[phone] || null;
  },
  async bumpOtpTries(phone) {
    if (useMongo) { await Models.Otp.updateOne({ phone }, { $inc: { tries: 1 } }); return; }
    const d = fileRead(); if (d.otps && d.otps[phone]) { d.otps[phone].tries = (d.otps[phone].tries || 0) + 1; fileWrite(d); }
  },
  async clearOtp(phone) {
    if (useMongo) { await Models.Otp.deleteOne({ phone }); return; }
    const d = fileRead(); if (d.otps) { delete d.otps[phone]; fileWrite(d); }
  }
};

/* -------------------------------------------------------------- auth utils */
const token = (phone) => crypto.createHmac('sha256', OTP_SECRET).update(phone + '|user').digest('hex');
const adminToken = crypto.createHmac('sha256', OTP_SECRET).update('admin|' + ADMIN_PASS).digest('hex');

function authPhone(req) {
  const t = req.get('x-auth') || '';
  const p = (req.body && req.body.phone) || req.query.phone || '';
  return p && token(p) === t ? p : null;
}
function isAdmin(req) {
  return (req.get('x-admin') || '') === adminToken;
}

/* ------------------------------------------------------------------ SMS */
async function sendSms(phone, code) {
  const to = '+91' + phone;
  // Twilio
  if (process.env.TWILIO_ACCOUNT_SID && process.env.TWILIO_AUTH_TOKEN && process.env.TWILIO_FROM) {
    const sid = process.env.TWILIO_ACCOUNT_SID;
    const body = new URLSearchParams({ To: to, From: process.env.TWILIO_FROM, Body: `Your TIME PASS verification code is ${code}. Do not share it.` });
    const r = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${sid}/Messages.json`, {
      method: 'POST',
      headers: { Authorization: 'Basic ' + Buffer.from(sid + ':' + process.env.TWILIO_AUTH_TOKEN).toString('base64'), 'Content-Type': 'application/x-www-form-urlencoded' },
      body
    });
    if (!r.ok) throw new Error('Twilio: ' + (await r.text()).slice(0, 200));
    return;
  }
  // MSG91 (India, DLT template)
  if (process.env.MSG91_AUTH_KEY && process.env.MSG91_TEMPLATE_ID) {
    const r = await fetch('https://control.msg91.com/api/v5/otp/?' + new URLSearchParams({
      template_id: process.env.MSG91_TEMPLATE_ID,
      mobile: '91' + phone,
      authkey: process.env.MSG91_AUTH_KEY,
      otp: code,
      sender: process.env.MSG91_SENDER || ''
    }));
    if (!r.ok) throw new Error('MSG91: ' + (await r.text()).slice(0, 200));
    return;
  }
  console.warn(`[sms] no gateway configured — OTP for ${phone} is ${code}`);
}

/* ------------------------------------------------------------------ seed */
function defaultSettings() {
  return { phone: '070062 32101', whatsapp: '917006232101', lat: 34.1504624, lng: 74.6160571, radius: 25, deliveryFee: 30, freeAbove: 499, open: true, gmapsKey: '' };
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

/* ------------------------------------------------------------------ app */
const app = express();
app.use(express.json({ limit: '6mb' }));

app.get('/api/health', (req, res) => res.json({ ok: true, store: useMongo ? 'mongo' : 'file', sms: !!(process.env.TWILIO_AUTH_TOKEN || process.env.MSG91_AUTH_KEY) }));

/* ---- public boot: menu + public settings ---- */
app.get('/api/boot', async (req, res) => {
  try {
    const [dishes, settings] = await Promise.all([store.getMenu(), store.getSettings()]);
    if (!settings) await store.setSettings(defaultSettings());
    if (!Array.isArray(dishes) || !dishes.length) {
      /* first run: seed the shared menu from the site's built-in starter list so
         the shop is not empty before the owner edits anything */
      const seeded = readSeedMenu();
      if (seeded) await store.setMenu(seeded);
    }
    const fresh = Array.isArray(dishes) && dishes.length ? dishes : (await store.getMenu());
    const s = (await store.getSettings()) || {};
    const pub = {
      phone: s.phone, whatsapp: s.whatsapp, lat: s.lat, lng: s.lng, radius: s.radius,
      deliveryFee: s.deliveryFee, freeAbove: s.freeAbove, open: s.open, gmapsKey: s.gmapsKey
    };
    res.json({ ok: true, menu: fresh, settings: pub });
  } catch (e) { res.status(500).json({ ok: false, error: e.message }); }
});

/* ---- OTP sign-up / login ---- */
app.post('/api/auth/send-otp', async (req, res) => {
  const phone = String((req.body && req.body.phone) || '').trim();
  if (!/^[6-9]\d{9}$/.test(phone)) return res.status(400).json({ ok: false, error: 'Enter a valid 10-digit Indian mobile number.' });
  try {
    const prev = await store.getOtp(phone);
    if (prev && prev.lastSent && Date.now() - prev.lastSent < 30000) {
      return res.status(429).json({ ok: false, error: 'Please wait a few seconds before asking for another OTP.' });
    }
    const code = String(Math.floor(100000 + Math.random() * 900000));
    const hash = crypto.createHmac('sha256', OTP_SECRET).update(phone + '|' + code).digest('hex');
    await store.saveOtp(phone, hash, Date.now() + 10 * 60 * 1000, Date.now());
    await sendSms(phone, code);
    const dev = !(process.env.TWILIO_AUTH_TOKEN || process.env.MSG91_AUTH_KEY);
    res.json({ ok: true, sms: !dev, demoCode: dev ? code : undefined });
  } catch (e) { res.status(500).json({ ok: false, error: 'Could not send SMS: ' + e.message }); }
});

app.post('/api/auth/verify-otp', async (req, res) => {
  const { phone, code } = req.body || {};
  if (!/^[6-9]\d{9}$/.test(String(phone || ''))) return res.status(400).json({ ok: false, error: 'Invalid number.' });
  try {
    const rec = await store.getOtp(phone);
    if (!rec) return res.status(400).json({ ok: false, error: 'No OTP was requested. Tap Resend.' });
    if (rec.expires < Date.now()) return res.status(400).json({ ok: false, error: 'This OTP has expired. Tap Resend.' });
    if ((rec.tries || 0) >= 5) return res.status(429).json({ ok: false, error: 'Too many wrong attempts. Tap Resend.' });
    const hash = crypto.createHmac('sha256', OTP_SECRET).update(phone + '|' + String(code || '').trim()).digest('hex');
    if (hash !== rec.hash) { await store.bumpOtpTries(phone); return res.status(400).json({ ok: false, error: 'Incorrect OTP. Please try again.' }); }
    await store.clearOtp(phone);
    const user = await store.getUser(phone);
    res.json({ ok: true, isNew: !user, user: user || null, auth: token(phone) });
  } catch (e) { res.status(500).json({ ok: false, error: e.message }); }
});

app.post('/api/auth/signup', async (req, res) => {
  const { phone, name } = req.body || {};
  if (token(phone) !== (req.get('x-auth') || '')) return res.status(401).json({ ok: false, error: 'Please verify your OTP again.' });
  if (!name || String(name).trim().length < 2) return res.status(400).json({ ok: false, error: 'Please enter your name.' });
  const existing = await store.getUser(phone);
  const user = Object.assign({ phone, addresses: [], created: Date.now() }, existing, { name: String(name).trim() });
  await store.saveUser(user);
  res.json({ ok: true, user });
});

/* save profile / addresses (used by the profile drawer) */
app.post('/api/me', async (req, res) => {
  const phone = authPhone(req);
  if (!phone) return res.status(401).json({ ok: false, error: 'Please log in again.' });
  const existing = (await store.getUser(phone)) || { phone, addresses: [], created: Date.now() };
  const { name, addresses } = req.body || {};
  if (name) existing.name = String(name).trim();
  if (Array.isArray(addresses)) existing.addresses = addresses;
  await store.saveUser(existing);
  res.json({ ok: true, user: existing });
});

/* ---- orders ---- */
app.post('/api/orders', async (req, res) => {
  const phone = authPhone(req);
  if (!phone) return res.status(401).json({ ok: false, error: 'Please log in first.' });
  const b = req.body || {};
  if (!Array.isArray(b.items) || !b.items.length) return res.status(400).json({ ok: false, error: 'Cart is empty.' });
  try {
    const n = await store.countOrders();
    const order = {
      id: 'TP' + (1001 + n),
      phone,
      name: String(b.name || '').slice(0, 60),
      items: b.items.map(i => ({ id: i.id, name: String(i.name), variant: String(i.variant || ''), price: +i.price || 0, qty: +i.qty || 1 })),
      sub: +b.sub || 0, fee: +b.fee || 0, total: +b.total || 0,
      pay: b.pay === 'online' ? 'online' : 'COD',
      status: 'placed',
      addr: b.addr || {}, notes: String(b.notes || ''), dist: +b.dist || 0,
      time: Date.now()
    };
    await store.addOrder(order);
    res.json({ ok: true, order });
  } catch (e) { res.status(500).json({ ok: false, error: e.message }); }
});

app.get('/api/orders/mine', async (req, res) => {
  const phone = authPhone(req);
  if (!phone) return res.status(401).json({ ok: false, error: 'Please log in again.' });
  res.json({ ok: true, orders: await store.listOrdersByPhone(phone) });
});

/* ---- admin ---- */
app.post('/api/admin/login', (req, res) => {
  const pass = String((req.body && req.body.pass) || '');
  if (pass !== ADMIN_PASS) return res.status(401).json({ ok: false, error: 'Wrong password.' });
  res.json({ ok: true, admin: adminToken });
});

app.get('/api/admin/data', async (req, res) => {
  if (!isAdmin(req)) return res.status(401).json({ ok: false, error: 'Admin session expired.' });
  const [menu, settings, orders, users] = await Promise.all([store.getMenu(), store.getSettings(), store.listOrders(), store.listUsers()]);
  res.json({
    ok: true,
    menu: menu || null,
    settings: Object.assign({}, settings || {}, { adminPass: undefined }),
    orders,
    users: users.map(u => ({ phone: u.phone, name: u.name, created: u.created, addresses: u.addresses || [] }))
  });
});

app.put('/api/admin/menu', async (req, res) => {
  if (!isAdmin(req)) return res.status(401).json({ ok: false, error: 'Admin session expired.' });
  const dishes = req.body && req.body.dishes;
  if (!Array.isArray(dishes)) return res.status(400).json({ ok: false, error: 'Bad menu payload.' });
  await store.setMenu(dishes);
  res.json({ ok: true, menu: dishes });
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

/* ---- static site ---- */
app.use(express.static(ROOT, { extensions: ['html'], maxAge: '1h' }));
app.get('*', (req, res) => res.sendFile(path.join(ROOT, 'index.html')));

initStore().then(() => {
  app.listen(PORT, () => console.log(`TIME PASS server listening on ${PORT} (store: ${useMongo ? 'mongo' : 'file'})`));
});
