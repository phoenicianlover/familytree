// server.js — Express app + auth + edit API for the family tree.
//
// Modes:
//   node server.js                         → start HTTP server
//   node server.js create-user <username>  → create or reset a user (prompts for password)
//   node server.js list-users              → list users
//   node server.js delete-user <username>  → delete a user
//
// Env:
//   PORT           — default 8765
//   NODE_ENV       — if 'production', cookies set Secure + trust proxy enabled
//   SESSION_SECRET — override; otherwise read/written from .session-secret

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const vm = require('vm');

const express = require('express');
const session = require('express-session');
const SQLiteStore = require('better-sqlite3-session-store')(session);
const Database = require('better-sqlite3');
const bcrypt = require('bcryptjs');
const multer = require('multer');
const rateLimit = require('express-rate-limit');

const store = require('./lib/family-store');

const ROOT = __dirname;
const USERS_FILE = path.join(ROOT, 'users.json');
const SECRET_FILE = path.join(ROOT, '.session-secret');
const SESSIONS_DB = path.join(ROOT, 'sessions.db');
const MEDIA_ROOT = path.join(ROOT, store.MEDIA_DIR);

const PORT = parseInt(process.env.PORT || '8765', 10);
const IS_PROD = process.env.NODE_ENV === 'production';

// ---------- users store (JSON file) ----------
function readUsers() {
  if (!fs.existsSync(USERS_FILE)) return {};
  try { return JSON.parse(fs.readFileSync(USERS_FILE, 'utf8')); }
  catch (e) { console.error('Corrupt users.json:', e.message); process.exit(1); }
}
function writeUsers(users) {
  fs.writeFileSync(USERS_FILE, JSON.stringify(users, null, 2) + '\n', { mode: 0o600 });
}
function getUser(username) {
  return readUsers()[username.toLowerCase()] || null;
}
function setUser(username, record) {
  const users = readUsers();
  users[username.toLowerCase()] = record;
  writeUsers(users);
}
function removeUser(username) {
  const users = readUsers();
  delete users[username.toLowerCase()];
  writeUsers(users);
}

// ---------- session secret ----------
function getSessionSecret() {
  if (process.env.SESSION_SECRET) return process.env.SESSION_SECRET;
  if (fs.existsSync(SECRET_FILE)) return fs.readFileSync(SECRET_FILE, 'utf8').trim();
  const s = crypto.randomBytes(48).toString('hex');
  fs.writeFileSync(SECRET_FILE, s, { mode: 0o600 });
  console.log('Generated new session secret → .session-secret');
  return s;
}

// ---------- validation helpers ----------
const ID_RE = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;  // no leading _, reserved for system dirs
const COLOR_RE = /^#[0-9a-fA-F]{6}$/;

function badId(id) { return !ID_RE.test(id); }

function sanitizeFilename(name) {
  // Strip path parts, leave base; replace unsafe chars.
  const base = path.basename(name).replace(/[^A-Za-z0-9._ \-()]/g, '_');
  return base.slice(0, 180);
}

function validatePersonPatch(patch) {
  const allowed = new Set(['name', 'bio', 'narrative', 'role', 'place', 'birth', 'death', 'color', 'sex']);
  const out = {};
  for (const [k, v] of Object.entries(patch || {})) {
    if (!allowed.has(k)) return { error: `Unknown field: ${k}` };
    if (k === 'birth' || k === 'death') {
      if (v !== null && !(Number.isInteger(v) && v >= 0 && v <= 9999)) return { error: `${k} must be an integer or null.` };
      out[k] = v;
    } else if (k === 'color') {
      if (v !== null && v !== '' && !COLOR_RE.test(v)) return { error: 'color must be a #RRGGBB hex.' };
      out[k] = v || null;
    } else if (k === 'sex') {
      if (v !== null && v !== 'M' && v !== 'F') return { error: "sex must be 'M', 'F', or null." };
      out[k] = v;
    } else {
      if (typeof v !== 'string') return { error: `${k} must be a string.` };
      if (k === 'name' && v.trim() === '') return { error: 'name cannot be empty.' };
      out[k] = v;
    }
  }
  return { patch: out };
}

// ---------- CLI: create-user / list-users / delete-user ----------
function promptPassword(question) {
  return new Promise(resolve => {
    process.stdout.write(question);
    if (!process.stdin.isTTY) {
      let buf = '';
      process.stdin.setEncoding('utf8');
      const onData = chunk => {
        buf += chunk;
        const nl = buf.indexOf('\n');
        if (nl >= 0) {
          process.stdin.removeListener('data', onData);
          resolve(buf.slice(0, nl).replace(/\r$/, ''));
        }
      };
      process.stdin.on('data', onData);
      return;
    }
    process.stdin.resume();
    process.stdin.setRawMode(true);
    let buf = '';
    const handler = data => {
      for (const c of data.toString('utf8')) {
        if (c === '\n' || c === '\r' || c === '\u0004') {
          process.stdin.setRawMode(false);
          process.stdin.pause();
          process.stdin.removeListener('data', handler);
          process.stdout.write('\n');
          return resolve(buf);
        }
        if (c === '\u0003') process.exit(130);
        if (c === '\u007f' || c === '\b') {
          if (buf.length) { buf = buf.slice(0, -1); process.stdout.write('\b \b'); }
        } else {
          buf += c;
          process.stdout.write('*');
        }
      }
    };
    process.stdin.on('data', handler);
  });
}

async function cliCreateUser(username) {
  if (!username) { console.error('Usage: node server.js create-user <username>'); process.exit(1); }
  username = username.trim().toLowerCase();
  if (!/^[a-z0-9_.-]{2,32}$/.test(username)) {
    console.error('Username must be 2–32 chars, letters/numbers/._- only.'); process.exit(1);
  }
  const existing = getUser(username);
  if (existing) console.log(`User '${username}' already exists — resetting password.`);
  const envPw = process.env.FAMILY_TREE_PW;
  const pw = envPw || await promptPassword('Password: ');
  if (pw.length < 8) { console.error('Password must be at least 8 characters.'); process.exit(1); }
  const pw2 = envPw || await promptPassword('Confirm:  ');
  if (pw !== pw2) { console.error('Passwords do not match.'); process.exit(1); }
  const hash = await bcrypt.hash(pw, 12);
  setUser(username, {
    username, hash,
    createdAt: existing?.createdAt || new Date().toISOString(),
    updatedAt: new Date().toISOString()
  });
  console.log(`✓ User '${username}' saved.`);
  process.exit(0);
}

function cliListUsers() {
  const users = readUsers();
  const names = Object.keys(users).sort();
  if (!names.length) { console.log('(no users)'); process.exit(0); }
  for (const n of names) console.log(`${n}\tcreated ${users[n].createdAt}`);
  process.exit(0);
}

function cliDeleteUser(username) {
  if (!username) { console.error('Usage: node server.js delete-user <username>'); process.exit(1); }
  username = username.trim().toLowerCase();
  if (!getUser(username)) { console.error(`No such user: ${username}`); process.exit(1); }
  removeUser(username);
  console.log(`✓ Deleted user '${username}'.`);
  process.exit(0);
}

// ---------- audit helper bound to ROOT ----------
function audit(req, action, target, extra) {
  store.appendAudit(ROOT, {
    user: req.session?.user?.username || null,
    action, target,
    ...(extra || {})
  });
}

// ---------- Express app ----------
function createApp() {
  const app = express();

  if (IS_PROD) app.set('trust proxy', 1);

  app.use(express.json({ limit: '1mb' }));

  const sessionDb = new Database(SESSIONS_DB);
  app.use(session({
    name: 'ft.sid',
    secret: getSessionSecret(),
    resave: false,
    saveUninitialized: false,
    rolling: true,
    store: new SQLiteStore({
      client: sessionDb,
      expired: { clear: true, intervalMs: 15 * 60 * 1000 }
    }),
    cookie: {
      httpOnly: true,
      sameSite: 'lax',
      secure: IS_PROD,
      maxAge: 1000 * 60 * 60 * 24 * 7
    }
  }));

  // ---------- auth ----------
  const loginLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 20,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: 'Too many login attempts. Try again later.' }
  });

  app.get('/api/auth/me', (req, res) => {
    if (req.session.user) return res.json({ user: { username: req.session.user.username } });
    res.json({ user: null });
  });

  app.post('/api/auth/login', loginLimiter, async (req, res) => {
    const { username, password } = req.body || {};
    if (typeof username !== 'string' || typeof password !== 'string') {
      return res.status(400).json({ error: 'Missing credentials.' });
    }
    const record = getUser(username);
    const hash = record?.hash || '$2a$12$invalidinvalidinvalidinvalidinvalidinvalidinvalidinvalid';
    const ok = await bcrypt.compare(password, hash);
    if (!record || !ok) return res.status(401).json({ error: 'Invalid username or password.' });

    req.session.regenerate(err => {
      if (err) return res.status(500).json({ error: 'Login failed.' });
      req.session.user = { username: record.username };
      audit(req, 'login', record.username);
      res.json({ user: { username: record.username } });
    });
  });

  app.post('/api/auth/logout', (req, res) => {
    const u = req.session.user?.username;
    req.session.destroy(() => {
      res.clearCookie('ft.sid');
      if (u) store.appendAudit(ROOT, { user: u, action: 'logout', target: u });
      res.json({ ok: true });
    });
  });

  function requireAuth(req, res, next) {
    if (!req.session.user) return res.status(401).json({ error: 'Authentication required.' });
    next();
  }

  // Mutation rate limit (per-IP) — shared by all state-changing endpoints
  const mutationLimiter = rateLimit({
    windowMs: 60 * 1000,
    max: 60,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: 'Rate limit exceeded.' }
  });

  // ---------- user management ----------
  app.get('/api/users', requireAuth, (_req, res) => {
    const users = readUsers();
    const list = Object.entries(users).map(([username, rec]) => ({
      username,
      createdAt: rec.createdAt,
      updatedAt: rec.updatedAt
    })).sort((a, b) => a.username.localeCompare(b.username));
    res.json({ users: list });
  });

  app.post('/api/users', requireAuth, loginLimiter, async (req, res) => {
    const { username, password } = req.body || {};
    if (typeof username !== 'string' || typeof password !== 'string') {
      return res.status(400).json({ error: 'username and password required.' });
    }
    const u = username.trim().toLowerCase();
    if (!/^[a-z0-9_.-]{2,32}$/.test(u)) {
      return res.status(400).json({ error: 'Username must be 2–32 chars, letters/numbers/._- only.' });
    }
    if (password.length < 8) {
      return res.status(400).json({ error: 'Password must be at least 8 characters.' });
    }
    if (getUser(u)) return res.status(409).json({ error: `User '${u}' already exists.` });
    const hash = await bcrypt.hash(password, 12);
    setUser(u, {
      username: u, hash,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString()
    });
    audit(req, 'create-user', u);
    res.status(201).json({ user: { username: u } });
  });

  app.delete('/api/users/:username', requireAuth, mutationLimiter, (req, res) => {
    const u = req.params.username.toLowerCase();
    if (u === req.session.user.username) {
      return res.status(400).json({ error: "You can't delete the account you're signed in as." });
    }
    if (!getUser(u)) return res.status(404).json({ error: 'User not found.' });
    if (Object.keys(readUsers()).length <= 1) {
      return res.status(400).json({ error: 'Cannot delete the last user.' });
    }
    removeUser(u);
    audit(req, 'delete-user', u);
    res.json({ ok: true });
  });

  app.put('/api/users/:username/password', requireAuth, loginLimiter, async (req, res) => {
    const u = req.params.username.toLowerCase();
    const { password } = req.body || {};
    if (typeof password !== 'string' || password.length < 8) {
      return res.status(400).json({ error: 'Password must be at least 8 characters.' });
    }
    const rec = getUser(u);
    if (!rec) return res.status(404).json({ error: 'User not found.' });
    const hash = await bcrypt.hash(password, 12);
    setUser(u, { ...rec, hash, updatedAt: new Date().toISOString() });
    audit(req, 'reset-password', u);
    res.json({ ok: true });
  });

  // ---------- family data ----------
  app.get('/api/family', (_req, res) => {
    try { res.json(store.buildResponse(ROOT)); }
    catch (e) { console.error(e); res.status(500).json({ error: 'Failed to load family data.' }); }
  });

  // ---------- person: update / create / delete ----------
  app.put('/api/people/:id', requireAuth, mutationLimiter, (req, res) => {
    const id = req.params.id;
    if (badId(id)) return res.status(400).json({ error: 'Bad person id.' });

    const { error, patch } = validatePersonPatch(req.body);
    if (error) return res.status(400).json({ error });

    const data = store.loadFamily(ROOT);
    const person = data.people[id];
    if (!person) return res.status(404).json({ error: 'Unknown person.' });

    const before = {};
    for (const k of Object.keys(patch)) before[k] = person[k];
    Object.assign(person, patch);

    store.saveFamily(ROOT, data);
    audit(req, 'update-person', id, { changes: patch });

    const resp = store.buildResponse(ROOT);
    res.json({ person: resp.people[id] });
  });

  app.post('/api/people', requireAuth, mutationLimiter, (req, res) => {
    const body = req.body || {};
    if (typeof body.name !== 'string' || body.name.trim() === '') {
      return res.status(400).json({ error: 'name is required.' });
    }

    const data = store.loadFamily(ROOT);

    const id = (typeof body.id === 'string' && body.id.trim()) ? body.id.trim() : store.nextPersonId(data.people);
    if (badId(id)) return res.status(400).json({ error: 'Bad person id.' });
    if (data.people[id]) return res.status(409).json({ error: `Person '${id}' already exists.` });

    // Validate scalar fields via the patch validator, then add relationships separately.
    const scalarFields = ['name', 'bio', 'narrative', 'role', 'place', 'birth', 'death', 'color', 'sex'];
    const patchCandidate = {};
    for (const k of scalarFields) if (k in body) patchCandidate[k] = body[k];
    const { error, patch } = validatePersonPatch(patchCandidate);
    if (error) return res.status(400).json({ error });

    // Relationships
    const parents = Array.isArray(body.parents) ? body.parents.filter(x => typeof x === 'string' && data.people[x]) : [];
    const spouse = (typeof body.spouse === 'string' && data.people[body.spouse]) ? body.spouse : null;

    data.people[id] = {
      id, ...patch,
      parents, spouse, children: []
    };

    // Fill in non-set scalar defaults
    if (data.people[id].bio == null) data.people[id].bio = '';
    if (data.people[id].narrative == null) data.people[id].narrative = '';
    if (data.people[id].role == null) data.people[id].role = '';
    if (data.people[id].place == null) data.people[id].place = '';
    if (data.people[id].color == null) data.people[id].color = '#6b7a4f';

    store.enforceBidirectional(data);
    store.recomputeGenerations(data);
    store.saveFamily(ROOT, data);
    audit(req, 'create-person', id, { name: body.name });

    const resp = store.buildResponse(ROOT);
    res.status(201).json({ person: resp.people[id] });
  });

  app.delete('/api/people/:id', requireAuth, mutationLimiter, (req, res) => {
    const id = req.params.id;
    if (badId(id)) return res.status(400).json({ error: 'Bad person id.' });

    const data = store.loadFamily(ROOT);
    if (!data.people[id]) return res.status(404).json({ error: 'Unknown person.' });

    const snapshot = { name: data.people[id].name };
    delete data.people[id];
    store.scrubReferences(data, id);
    store.recomputeGenerations(data);
    store.saveFamily(ROOT, data);
    audit(req, 'delete-person', id, snapshot);

    res.json({ ok: true });
  });

  // ---------- relationships ----------
  app.put('/api/people/:id/relationships', requireAuth, mutationLimiter, (req, res) => {
    const id = req.params.id;
    if (badId(id)) return res.status(400).json({ error: 'Bad person id.' });

    const data = store.loadFamily(ROOT);
    const person = data.people[id];
    if (!person) return res.status(404).json({ error: 'Unknown person.' });

    const body = req.body || {};
    const before = { spouse: person.spouse, parents: [...(person.parents || [])], children: [...(person.children || [])] };

    // spouse
    if ('spouse' in body) {
      const sp = body.spouse;
      if (sp != null && (typeof sp !== 'string' || !data.people[sp])) {
        return res.status(400).json({ error: 'spouse must be an existing person id or null.' });
      }
      // Detach old bidirectional link
      if (person.spouse && data.people[person.spouse]) data.people[person.spouse].spouse = null;
      person.spouse = sp || null;
      if (sp) {
        // Detach the new spouse's prior partner
        if (data.people[sp].spouse && data.people[sp].spouse !== id) {
          data.people[data.people[sp].spouse].spouse = null;
        }
        data.people[sp].spouse = id;
      }
    }

    // parents (array of ids)
    if ('parents' in body) {
      if (!Array.isArray(body.parents)) return res.status(400).json({ error: 'parents must be an array.' });
      const invalid = body.parents.find(x => typeof x !== 'string' || !data.people[x]);
      if (invalid !== undefined) return res.status(400).json({ error: `Unknown parent id: ${invalid}` });
      // Remove from old parents' children lists
      for (const oldP of (person.parents || [])) {
        if (data.people[oldP]) {
          data.people[oldP].children = (data.people[oldP].children || []).filter(c => c !== id);
        }
      }
      person.parents = [...body.parents];
      for (const np of body.parents) {
        data.people[np].children = data.people[np].children || [];
        if (!data.people[np].children.includes(id)) data.people[np].children.push(id);
      }
    }

    // children (array of ids) — handled symmetrically
    if ('children' in body) {
      if (!Array.isArray(body.children)) return res.status(400).json({ error: 'children must be an array.' });
      const invalid = body.children.find(x => typeof x !== 'string' || !data.people[x]);
      if (invalid !== undefined) return res.status(400).json({ error: `Unknown child id: ${invalid}` });
      for (const oldC of (person.children || [])) {
        if (data.people[oldC]) {
          data.people[oldC].parents = (data.people[oldC].parents || []).filter(p => p !== id);
        }
      }
      person.children = [...body.children];
      for (const nc of body.children) {
        data.people[nc].parents = data.people[nc].parents || [];
        if (!data.people[nc].parents.includes(id)) data.people[nc].parents.push(id);
      }
    }

    store.recomputeGenerations(data);
    store.saveFamily(ROOT, data);
    audit(req, 'update-relationships', id, { before, after: { spouse: person.spouse, parents: person.parents, children: person.children } });

    const resp = store.buildResponse(ROOT);
    res.json({ person: resp.people[id] });
  });

  // ---------- media uploads ----------
  const EXT_BY_MIME = {
    'image/jpeg': '.jpg',
    'image/png': '.png',
    'image/webp': '.webp',
    'image/gif': '.gif'
  };

  const portraitUpload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: 10 * 1024 * 1024 },
    fileFilter: (_req, file, cb) => {
      if (!EXT_BY_MIME[file.mimetype]) return cb(new Error('Unsupported image type.'));
      cb(null, true);
    }
  });

  const photoUpload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: 15 * 1024 * 1024 },
    fileFilter: (_req, file, cb) => {
      if (!EXT_BY_MIME[file.mimetype]) return cb(new Error('Unsupported image type.'));
      cb(null, true);
    }
  });

  // Documents: allow anything up to 50MB, block executables.
  const docUpload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: 50 * 1024 * 1024 },
    fileFilter: (_req, file, cb) => {
      const name = file.originalname || '';
      if (/\.(exe|bat|cmd|com|scr|msi|ps1|sh|js|vbs|jar|app|dll)$/i.test(name)) {
        return cb(new Error('Executable files are not allowed.'));
      }
      cb(null, true);
    }
  });

  function personDir(id) { return path.join(MEDIA_ROOT, id); }

  function assertPersonExists(res, id) {
    const data = store.loadFamily(ROOT);
    if (!data.people[id]) { res.status(404).json({ error: 'Unknown person.' }); return false; }
    return true;
  }

  // Portrait: upload, replace, delete
  app.post('/api/people/:id/portrait', requireAuth, mutationLimiter, portraitUpload.single('portrait'), (req, res) => {
    const id = req.params.id;
    if (badId(id)) return res.status(400).json({ error: 'Bad person id.' });
    if (!assertPersonExists(res, id)) return;
    if (!req.file) return res.status(400).json({ error: 'No file uploaded.' });

    const ext = EXT_BY_MIME[req.file.mimetype];
    const dir = personDir(id);
    fs.mkdirSync(dir, { recursive: true });
    for (const name of fs.readdirSync(dir)) {
      if (/^portrait\./i.test(name)) {
        try { fs.unlinkSync(path.join(dir, name)); } catch {}
      }
    }
    const outPath = path.join(dir, `portrait${ext}`);
    fs.writeFileSync(outPath, req.file.buffer);
    audit(req, 'upload-portrait', id, { bytes: req.file.size, ext });

    res.json({ ok: true, path: `${store.MEDIA_DIR}/${id}/portrait${ext}` });
  });

  app.delete('/api/people/:id/portrait', requireAuth, mutationLimiter, (req, res) => {
    const id = req.params.id;
    if (badId(id)) return res.status(400).json({ error: 'Bad person id.' });
    if (!assertPersonExists(res, id)) return;
    const dir = personDir(id);
    if (fs.existsSync(dir)) {
      for (const name of fs.readdirSync(dir)) {
        if (/^portrait\./i.test(name)) {
          try { fs.unlinkSync(path.join(dir, name)); } catch {}
        }
      }
    }
    audit(req, 'delete-portrait', id);
    res.json({ ok: true });
  });

  // Photos (gallery): upload, delete
  app.post('/api/people/:id/photos', requireAuth, mutationLimiter, photoUpload.single('photo'), (req, res) => {
    const id = req.params.id;
    if (badId(id)) return res.status(400).json({ error: 'Bad person id.' });
    if (!assertPersonExists(res, id)) return;
    if (!req.file) return res.status(400).json({ error: 'No file uploaded.' });

    const ext = EXT_BY_MIME[req.file.mimetype];
    const dir = path.join(personDir(id), 'photos');
    fs.mkdirSync(dir, { recursive: true });
    const filename = `${Date.now()}-${crypto.randomBytes(3).toString('hex')}${ext}`;
    fs.writeFileSync(path.join(dir, filename), req.file.buffer);
    audit(req, 'upload-photo', id, { filename, bytes: req.file.size });

    res.status(201).json({ ok: true, path: `${store.MEDIA_DIR}/${id}/photos/${filename}`, name: filename });
  });

  app.delete('/api/people/:id/photos/:name', requireAuth, mutationLimiter, (req, res) => {
    const id = req.params.id;
    const name = req.params.name;
    if (badId(id)) return res.status(400).json({ error: 'Bad person id.' });
    if (!assertPersonExists(res, id)) return;
    if (name.includes('/') || name.includes('\\') || name.startsWith('.')) {
      return res.status(400).json({ error: 'Bad file name.' });
    }
    const full = path.join(personDir(id), 'photos', name);
    // Ensure the resolved path is actually under the photos dir (defense-in-depth)
    const photosRoot = path.join(personDir(id), 'photos');
    if (!path.resolve(full).startsWith(path.resolve(photosRoot) + path.sep)) {
      return res.status(400).json({ error: 'Bad file name.' });
    }
    if (!fs.existsSync(full)) return res.status(404).json({ error: 'Photo not found.' });
    fs.unlinkSync(full);
    audit(req, 'delete-photo', id, { filename: name });
    res.json({ ok: true });
  });

  // Documents: upload, delete
  app.post('/api/people/:id/documents', requireAuth, mutationLimiter, docUpload.single('document'), (req, res) => {
    const id = req.params.id;
    if (badId(id)) return res.status(400).json({ error: 'Bad person id.' });
    if (!assertPersonExists(res, id)) return;
    if (!req.file) return res.status(400).json({ error: 'No file uploaded.' });

    const dir = path.join(personDir(id), 'documents');
    fs.mkdirSync(dir, { recursive: true });
    // Preserve a friendly-ish filename while avoiding collisions
    let base = sanitizeFilename(req.file.originalname || 'document');
    let finalName = base;
    let n = 1;
    while (fs.existsSync(path.join(dir, finalName))) {
      const ext = path.extname(base);
      const stem = base.slice(0, base.length - ext.length);
      finalName = `${stem}-${n++}${ext}`;
    }
    fs.writeFileSync(path.join(dir, finalName), req.file.buffer);
    audit(req, 'upload-document', id, { filename: finalName, bytes: req.file.size });

    res.status(201).json({ ok: true, name: finalName, path: `${store.MEDIA_DIR}/${id}/documents/${finalName}` });
  });

  app.delete('/api/people/:id/documents/:name', requireAuth, mutationLimiter, (req, res) => {
    const id = req.params.id;
    const name = req.params.name;
    if (badId(id)) return res.status(400).json({ error: 'Bad person id.' });
    if (!assertPersonExists(res, id)) return;
    if (name.includes('/') || name.includes('\\') || name.startsWith('.')) {
      return res.status(400).json({ error: 'Bad file name.' });
    }
    const docsRoot = path.join(personDir(id), 'documents');
    const full = path.join(docsRoot, name);
    if (!path.resolve(full).startsWith(path.resolve(docsRoot) + path.sep)) {
      return res.status(400).json({ error: 'Bad file name.' });
    }
    if (!fs.existsSync(full)) return res.status(404).json({ error: 'Document not found.' });
    fs.unlinkSync(full);
    audit(req, 'delete-document', id, { filename: name });
    res.json({ ok: true });
  });

  // ---------- default portrait placeholders ----------
  const DEFAULTS_ROOT = path.join(MEDIA_ROOT, '_defaults');
  const VALID_SEX_DIRS = new Set(['male', 'female']);

  app.post('/api/defaults/:sex', requireAuth, mutationLimiter, portraitUpload.single('placeholder'), (req, res) => {
    const sex = req.params.sex;
    if (!VALID_SEX_DIRS.has(sex)) return res.status(400).json({ error: "sex must be 'male' or 'female'." });
    if (!req.file) return res.status(400).json({ error: 'No file uploaded.' });

    const ext = EXT_BY_MIME[req.file.mimetype];
    const dir = path.join(DEFAULTS_ROOT, sex);
    fs.mkdirSync(dir, { recursive: true });
    const filename = `${Date.now()}-${crypto.randomBytes(3).toString('hex')}${ext}`;
    fs.writeFileSync(path.join(dir, filename), req.file.buffer);
    audit(req, 'upload-default', sex, { filename, bytes: req.file.size });

    res.status(201).json({ ok: true, name: filename, path: `${store.MEDIA_DIR}/_defaults/${sex}/${filename}` });
  });

  app.delete('/api/defaults/:sex/:name', requireAuth, mutationLimiter, (req, res) => {
    const sex = req.params.sex;
    const name = req.params.name;
    if (!VALID_SEX_DIRS.has(sex)) return res.status(400).json({ error: "sex must be 'male' or 'female'." });
    if (name.includes('/') || name.includes('\\') || name.startsWith('.')) {
      return res.status(400).json({ error: 'Bad file name.' });
    }
    const dir = path.join(DEFAULTS_ROOT, sex);
    const full = path.join(dir, name);
    if (!path.resolve(full).startsWith(path.resolve(dir) + path.sep)) {
      return res.status(400).json({ error: 'Bad file name.' });
    }
    if (!fs.existsSync(full)) return res.status(404).json({ error: 'Default not found.' });
    fs.unlinkSync(full);
    audit(req, 'delete-default', sex, { filename: name });
    res.json({ ok: true });
  });

  // Multer errors → JSON
  app.use((err, _req, res, next) => {
    if (err instanceof multer.MulterError || /Unsupported image type|Executable files/.test(err?.message || '')) {
      return res.status(400).json({ error: err.message });
    }
    next(err);
  });

  // Root → the main HTML file
  app.get('/', (_req, res) => res.sendFile(path.join(ROOT, 'Family Tree.html')));

  // ---------- static files ----------
  app.use((req, res, next) => {
    if (/^\/(users\.json|\.session-secret|sessions\.db|\.env|package(-lock)?\.json|server\.js|generate\.js|audit\.log|family\.json|lib\/.*)$/.test(req.path)) {
      return res.status(404).end();
    }
    next();
  });
  app.use(express.static(ROOT, {
    extensions: ['html'],
    setHeaders: (res, filePath) => {
      if (/\.(html|js|jsx|css)$/.test(filePath)) res.setHeader('Cache-Control', 'no-cache');
    }
  }));

  app.use('/api', (_req, res) => res.status(404).json({ error: 'Not found.' }));

  return app;
}

// ---------- main ----------
async function main() {
  const [, , cmd, arg1] = process.argv;
  if (cmd === 'create-user') return cliCreateUser(arg1);
  if (cmd === 'list-users') return cliListUsers();
  if (cmd === 'delete-user') return cliDeleteUser(arg1);

  const app = createApp();
  app.listen(PORT, () => {
    console.log(`Family Tree server on http://localhost:${PORT}`);
    console.log(`  NODE_ENV=${process.env.NODE_ENV || 'development'}`);
    if (!Object.keys(readUsers()).length) {
      console.log('  (no users yet — create one with: node server.js create-user <name>)');
    }
  });
}

main().catch(e => { console.error(e); process.exit(1); });
