// server.js - Express app + auth + edit API for the family tree.
//
// Modes:
//   node server.js                         -> start HTTP server
//   node server.js create-user <username>  -> create or reset a user (prompts for password)
//   node server.js list-users              -> list users
//   node server.js delete-user <username>  -> delete a user
//
// Env:
//   PORT           -> default 8765
//   NODE_ENV       -> if 'production', cookies set Secure + trust proxy enabled
//   SESSION_SECRET -> override; otherwise read/written from .session-secret

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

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
const COLOR_RE = /^#[0-9a-fA-F]{6}$/;
const DUMMY_BCRYPT_HASH = '$2a$12$C6UzMDM.H6dfI/f/IKcEe.6St3oFQfGd1YQ8KcS9bMtbZr6SO9vTe';
const PUBLIC_FILES = new Map([
  ['/styles.css', 'styles.css'],
  ['/layout.js', 'layout.js'],
  ['/tree.jsx', 'tree.jsx'],
  ['/ui.jsx', 'ui.jsx'],
  ['/app.jsx', 'app.jsx'],
  ['/data.js', 'data.js']
]);
const DOC_EXTS = new Set([
  '.pdf', '.jpg', '.jpeg', '.png', '.webp', '.gif', '.heic',
  '.tif', '.tiff', '.txt', '.md', '.doc', '.docx', '.rtf'
]);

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
  const secret = crypto.randomBytes(48).toString('hex');
  fs.writeFileSync(SECRET_FILE, secret, { mode: 0o600 });
  console.log('Generated new session secret -> .session-secret');
  return secret;
}

// ---------- validation helpers ----------
function badId(id) { return !store.isValidPersonId(id); }

function sanitizeFilename(name) {
  const base = path.basename(name).replace(/[^A-Za-z0-9._ \-()]/g, '_');
  return base.slice(0, 180);
}

function httpError(status, message) {
  const err = new Error(message);
  err.status = status;
  return err;
}

function validatePersonPatch(patch) {
  const allowed = new Set(['name', 'bio', 'narrative', 'role', 'place', 'birth', 'death', 'color', 'sex']);
  const out = {};
  for (const [key, value] of Object.entries(patch || {})) {
    if (!allowed.has(key)) return { error: `Unknown field: ${key}` };
    if (key === 'birth' || key === 'death') {
      if (value !== null && !(Number.isInteger(value) && value >= 0 && value <= 9999)) {
        return { error: `${key} must be an integer or null.` };
      }
      out[key] = value;
    } else if (key === 'color') {
      if (value !== null && value !== '' && !COLOR_RE.test(value)) return { error: 'color must be a #RRGGBB hex.' };
      out[key] = value || null;
    } else if (key === 'sex') {
      if (value !== null && value !== 'M' && value !== 'F') return { error: "sex must be 'M', 'F', or null." };
      out[key] = value;
    } else {
      if (typeof value !== 'string') return { error: `${key} must be a string.` };
      if (key === 'name' && value.trim() === '') return { error: 'name cannot be empty.' };
      out[key] = value;
    }
  }
  return { patch: out };
}

function validateDocumentName(originalName) {
  const base = sanitizeFilename(originalName || 'document');
  const ext = path.extname(base).toLowerCase();
  if (!DOC_EXTS.has(ext)) throw httpError(400, 'Unsupported document type.');
  return base;
}

function isSafeChildPath(rootDir, fullPath) {
  return path.resolve(fullPath).startsWith(path.resolve(rootDir) + path.sep);
}

function setNoCache(res, filePath) {
  if (/\.(html|js|jsx|css)$/i.test(filePath)) res.setHeader('Cache-Control', 'no-cache');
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
    console.error('Username must be 2-32 chars, letters/numbers/._- only.'); process.exit(1);
  }
  const existing = getUser(username);
  if (existing) console.log(`User '${username}' already exists - resetting password.`);
  const envPw = process.env.FAMILY_TREE_PW;
  const pw = envPw || await promptPassword('Password: ');
  if (pw.length < 8) { console.error('Password must be at least 8 characters.'); process.exit(1); }
  const pw2 = envPw || await promptPassword('Confirm:  ');
  if (pw !== pw2) { console.error('Passwords do not match.'); process.exit(1); }
  const hash = await bcrypt.hash(pw, 12);
  setUser(username, {
    username,
    hash,
    createdAt: existing?.createdAt || new Date().toISOString(),
    updatedAt: new Date().toISOString()
  });
  console.log(`Saved user '${username}'.`);
  process.exit(0);
}

function cliListUsers() {
  const users = readUsers();
  const names = Object.keys(users).sort();
  if (!names.length) { console.log('(no users)'); process.exit(0); }
  for (const name of names) console.log(`${name}\tcreated ${users[name].createdAt}`);
  process.exit(0);
}

function cliDeleteUser(username) {
  if (!username) { console.error('Usage: node server.js delete-user <username>'); process.exit(1); }
  username = username.trim().toLowerCase();
  if (!getUser(username)) { console.error(`No such user: ${username}`); process.exit(1); }
  removeUser(username);
  console.log(`Deleted user '${username}'.`);
  process.exit(0);
}

// ---------- audit helper bound to ROOT ----------
function audit(req, action, target, extra) {
  store.appendAudit(ROOT, {
    user: req.session?.user?.username || null,
    action,
    target,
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

  let familyRevision = 0;
  let mediaRevision = 0;
  let defaultsRevision = 0;
  let mutationQueue = Promise.resolve();
  let familyCache = { key: null, payload: null };

  function bumpFamilyRevision() {
    familyRevision++;
    familyCache = { key: null, payload: null };
  }

  function bumpMediaRevision() {
    mediaRevision++;
    familyCache = { key: null, payload: null };
  }

  function bumpDefaultsRevision() {
    defaultsRevision++;
    familyCache = { key: null, payload: null };
  }

  function getCachedFamilyResponse() {
    const key = [store.familyMtime(ROOT), familyRevision, mediaRevision, defaultsRevision].join(':');
    if (familyCache.key !== key) {
      familyCache = { key, payload: store.buildResponse(ROOT) };
    }
    return familyCache.payload;
  }

  function runQueuedMutation(work) {
    const task = mutationQueue.then(() => work());
    mutationQueue = task.then(() => undefined, () => undefined);
    return task;
  }

  function loadCurrentFamily() {
    return store.finalizeFamilyData(store.loadFamily(ROOT));
  }

  function saveCurrentFamily(data) {
    try {
      const saved = store.saveFamily(ROOT, data);
      bumpFamilyRevision();
      return saved;
    } catch (err) {
      if (/Invalid family graph|Invalid person id/i.test(err.message)) {
        throw httpError(400, err.message);
      }
      throw err;
    }
  }

  function requireAuth(req, res, next) {
    if (!req.session.user) return res.status(401).json({ error: 'Authentication required.' });
    next();
  }

  function personDir(id) { return path.join(MEDIA_ROOT, id); }

  function personResponse(data, id) {
    return store.buildPersonResponse(ROOT, data, id);
  }

  function assertPersonExists(res, id) {
    const data = loadCurrentFamily();
    if (!data.people[id]) {
      res.status(404).json({ error: 'Unknown person.' });
      return false;
    }
    return true;
  }

  function sendPublicFile(fileName) {
    return (_req, res) => {
      setNoCache(res, fileName);
      res.sendFile(path.join(ROOT, fileName));
    };
  }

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

  app.post('/api/auth/login', loginLimiter, async (req, res, next) => {
    try {
      const { username, password } = req.body || {};
      if (typeof username !== 'string' || typeof password !== 'string') {
        return res.status(400).json({ error: 'Missing credentials.' });
      }
      const record = getUser(username);
      const ok = await bcrypt.compare(password, record?.hash || DUMMY_BCRYPT_HASH);
      if (!record || !ok) return res.status(401).json({ error: 'Invalid username or password.' });

      req.session.regenerate(err => {
        if (err) return next(httpError(500, 'Login failed.'));
        req.session.user = { username: record.username };
        audit(req, 'login', record.username);
        res.json({ user: { username: record.username } });
      });
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/auth/logout', (req, res) => {
    const username = req.session.user?.username;
    req.session.destroy(() => {
      res.clearCookie('ft.sid');
      if (username) store.appendAudit(ROOT, { user: username, action: 'logout', target: username });
      res.json({ ok: true });
    });
  });

  // ---------- rate limits ----------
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
    const user = username.trim().toLowerCase();
    if (!/^[a-z0-9_.-]{2,32}$/.test(user)) {
      return res.status(400).json({ error: 'Username must be 2-32 chars, letters/numbers/._- only.' });
    }
    if (password.length < 8) return res.status(400).json({ error: 'Password must be at least 8 characters.' });
    if (getUser(user)) return res.status(409).json({ error: `User '${user}' already exists.` });
    const hash = await bcrypt.hash(password, 12);
    setUser(user, {
      username: user,
      hash,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString()
    });
    audit(req, 'create-user', user);
    res.status(201).json({ user: { username: user } });
  });

  app.delete('/api/users/:username', requireAuth, mutationLimiter, (req, res) => {
    const user = req.params.username.toLowerCase();
    if (user === req.session.user.username) {
      return res.status(400).json({ error: "You can't delete the account you're signed in as." });
    }
    if (!getUser(user)) return res.status(404).json({ error: 'User not found.' });
    if (Object.keys(readUsers()).length <= 1) {
      return res.status(400).json({ error: 'Cannot delete the last user.' });
    }
    removeUser(user);
    audit(req, 'delete-user', user);
    res.json({ ok: true });
  });

  app.put('/api/users/:username/password', requireAuth, loginLimiter, async (req, res) => {
    const user = req.params.username.toLowerCase();
    const { password } = req.body || {};
    if (typeof password !== 'string' || password.length < 8) {
      return res.status(400).json({ error: 'Password must be at least 8 characters.' });
    }
    const record = getUser(user);
    if (!record) return res.status(404).json({ error: 'User not found.' });
    const hash = await bcrypt.hash(password, 12);
    setUser(user, { ...record, hash, updatedAt: new Date().toISOString() });
    audit(req, 'reset-password', user);
    res.json({ ok: true });
  });

  // ---------- family data ----------
  app.get('/api/family', (_req, res, next) => {
    try { res.json(getCachedFamilyResponse()); }
    catch (err) { next(err); }
  });

  // ---------- person: update / create / delete ----------
  app.put('/api/people/:id', requireAuth, mutationLimiter, (req, res, next) => {
    const id = req.params.id;
    if (badId(id)) return res.status(400).json({ error: 'Bad person id.' });

    const { error, patch } = validatePersonPatch(req.body);
    if (error) return res.status(400).json({ error });

    runQueuedMutation(async () => {
      const data = loadCurrentFamily();
      const person = data.people[id];
      if (!person) throw httpError(404, 'Unknown person.');

      Object.assign(person, patch);
      const saved = saveCurrentFamily(data);
      audit(req, 'update-person', id, { changes: patch });
      return { person: personResponse(saved, id) };
    }).then(payload => res.json(payload)).catch(next);
  });

  app.post('/api/people', requireAuth, mutationLimiter, (req, res, next) => {
    const body = req.body || {};
    if (typeof body.name !== 'string' || body.name.trim() === '') {
      return res.status(400).json({ error: 'name is required.' });
    }

    runQueuedMutation(async () => {
      const data = loadCurrentFamily();
      const id = (typeof body.id === 'string' && body.id.trim()) ? body.id.trim() : store.nextPersonId(data.people);
      if (badId(id)) throw httpError(400, 'Bad person id.');
      if (data.people[id]) throw httpError(409, `Person '${id}' already exists.`);

      const scalarFields = ['name', 'bio', 'narrative', 'role', 'place', 'birth', 'death', 'color', 'sex'];
      const patchCandidate = {};
      for (const key of scalarFields) if (key in body) patchCandidate[key] = body[key];
      const { error, patch } = validatePersonPatch(patchCandidate);
      if (error) throw httpError(400, error);

      const parents = Array.isArray(body.parents)
        ? body.parents.filter(value => typeof value === 'string' && data.people[value])
        : [];
      const spouse = (typeof body.spouse === 'string' && data.people[body.spouse]) ? body.spouse : null;

      data.people[id] = {
        id,
        ...patch,
        parents,
        spouse,
        children: [],
        bio: patch.bio || '',
        narrative: patch.narrative || '',
        role: patch.role || '',
        place: patch.place || '',
        color: patch.color || store.DEFAULT_COLOR
      };

      if (spouse) {
        const prior = data.people[spouse].spouse;
        if (prior && data.people[prior] && prior !== id) data.people[prior].spouse = null;
        data.people[spouse].spouse = id;
      }

      const saved = saveCurrentFamily(data);
      audit(req, 'create-person', id, { name: body.name });
      return { person: personResponse(saved, id) };
    }).then(payload => res.status(201).json(payload)).catch(next);
  });

  app.delete('/api/people/:id', requireAuth, mutationLimiter, (req, res, next) => {
    const id = req.params.id;
    if (badId(id)) return res.status(400).json({ error: 'Bad person id.' });

    runQueuedMutation(async () => {
      const data = loadCurrentFamily();
      if (!data.people[id]) throw httpError(404, 'Unknown person.');

      const snapshot = { name: data.people[id].name };
      delete data.people[id];
      store.scrubReferences(data, id);
      saveCurrentFamily(data);
      audit(req, 'delete-person', id, snapshot);
      return { ok: true };
    }).then(payload => res.json(payload)).catch(next);
  });

  // ---------- relationships ----------
  app.put('/api/people/:id/relationships', requireAuth, mutationLimiter, (req, res, next) => {
    const id = req.params.id;
    if (badId(id)) return res.status(400).json({ error: 'Bad person id.' });

    runQueuedMutation(async () => {
      const data = loadCurrentFamily();
      const person = data.people[id];
      if (!person) throw httpError(404, 'Unknown person.');

      const body = req.body || {};
      const before = {
        spouse: person.spouse,
        parents: [...(person.parents || [])],
        children: [...(person.children || [])]
      };

      if ('spouse' in body) {
        const spouse = body.spouse;
        if (spouse != null && (typeof spouse !== 'string' || !data.people[spouse] || spouse === id)) {
          throw httpError(400, 'spouse must be an existing person id or null.');
        }
        if (person.spouse && data.people[person.spouse]) data.people[person.spouse].spouse = null;
        person.spouse = spouse || null;
        if (spouse) {
          const prior = data.people[spouse].spouse;
          if (prior && prior !== id && data.people[prior]) data.people[prior].spouse = null;
          data.people[spouse].spouse = id;
        }
      }

      if ('parents' in body) {
        if (!Array.isArray(body.parents)) throw httpError(400, 'parents must be an array.');
        const invalid = body.parents.find(value => typeof value !== 'string' || !data.people[value] || value === id);
        if (invalid !== undefined) throw httpError(400, `Unknown parent id: ${invalid}`);
        for (const oldParent of (person.parents || [])) {
          if (data.people[oldParent]) {
            data.people[oldParent].children = (data.people[oldParent].children || []).filter(childId => childId !== id);
          }
        }
        person.parents = [...body.parents];
        for (const parentId of body.parents) {
          data.people[parentId].children = data.people[parentId].children || [];
          if (!data.people[parentId].children.includes(id)) data.people[parentId].children.push(id);
        }
      }

      if ('children' in body) {
        if (!Array.isArray(body.children)) throw httpError(400, 'children must be an array.');
        const invalid = body.children.find(value => typeof value !== 'string' || !data.people[value] || value === id);
        if (invalid !== undefined) throw httpError(400, `Unknown child id: ${invalid}`);
        for (const oldChild of (person.children || [])) {
          if (data.people[oldChild]) {
            data.people[oldChild].parents = (data.people[oldChild].parents || []).filter(parentId => parentId !== id);
          }
        }
        person.children = [...body.children];
        for (const childId of body.children) {
          data.people[childId].parents = data.people[childId].parents || [];
          if (!data.people[childId].parents.includes(id)) data.people[childId].parents.push(id);
        }
      }

      const saved = saveCurrentFamily(data);
      audit(req, 'update-relationships', id, {
        before,
        after: { spouse: saved.people[id].spouse, parents: saved.people[id].parents, children: saved.people[id].children }
      });
      return { person: personResponse(saved, id) };
    }).then(payload => res.json(payload)).catch(next);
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

  const docUpload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: 50 * 1024 * 1024 },
    fileFilter: (_req, file, cb) => {
      try {
        validateDocumentName(file.originalname || 'document');
        cb(null, true);
      } catch (err) {
        cb(err);
      }
    }
  });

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
        try { fs.unlinkSync(path.join(dir, name)); } catch (_e) {}
      }
    }
    fs.writeFileSync(path.join(dir, `portrait${ext}`), req.file.buffer);
    bumpMediaRevision();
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
          try { fs.unlinkSync(path.join(dir, name)); } catch (_e) {}
        }
      }
    }
    bumpMediaRevision();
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
    const fileName = `${Date.now()}-${crypto.randomBytes(3).toString('hex')}${ext}`;
    fs.writeFileSync(path.join(dir, fileName), req.file.buffer);
    bumpMediaRevision();
    audit(req, 'upload-photo', id, { filename: fileName, bytes: req.file.size });
    res.status(201).json({ ok: true, path: `${store.MEDIA_DIR}/${id}/photos/${fileName}`, name: fileName });
  });

  app.delete('/api/people/:id/photos/:name', requireAuth, mutationLimiter, (req, res) => {
    const id = req.params.id;
    const name = req.params.name;
    if (badId(id)) return res.status(400).json({ error: 'Bad person id.' });
    if (!assertPersonExists(res, id)) return;
    if (name.includes('/') || name.includes('\\') || name.startsWith('.')) {
      return res.status(400).json({ error: 'Bad file name.' });
    }
    const photosRoot = path.join(personDir(id), 'photos');
    const fullPath = path.join(photosRoot, name);
    if (!isSafeChildPath(photosRoot, fullPath)) return res.status(400).json({ error: 'Bad file name.' });
    if (!fs.existsSync(fullPath)) return res.status(404).json({ error: 'Photo not found.' });
    fs.unlinkSync(fullPath);
    bumpMediaRevision();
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

    const base = validateDocumentName(req.file.originalname || 'document');
    let finalName = base;
    let n = 1;
    while (fs.existsSync(path.join(dir, finalName))) {
      const ext = path.extname(base);
      const stem = base.slice(0, base.length - ext.length);
      finalName = `${stem}-${n++}${ext}`;
    }

    fs.writeFileSync(path.join(dir, finalName), req.file.buffer);
    bumpMediaRevision();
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
    const fullPath = path.join(docsRoot, name);
    if (!isSafeChildPath(docsRoot, fullPath)) return res.status(400).json({ error: 'Bad file name.' });
    if (!fs.existsSync(fullPath)) return res.status(404).json({ error: 'Document not found.' });
    fs.unlinkSync(fullPath);
    bumpMediaRevision();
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
    const fileName = `${Date.now()}-${crypto.randomBytes(3).toString('hex')}${ext}`;
    fs.writeFileSync(path.join(dir, fileName), req.file.buffer);
    bumpDefaultsRevision();
    audit(req, 'upload-default', sex, { filename: fileName, bytes: req.file.size });
    res.status(201).json({ ok: true, name: fileName, path: `${store.MEDIA_DIR}/_defaults/${sex}/${fileName}` });
  });

  app.delete('/api/defaults/:sex/:name', requireAuth, mutationLimiter, (req, res) => {
    const sex = req.params.sex;
    const name = req.params.name;
    if (!VALID_SEX_DIRS.has(sex)) return res.status(400).json({ error: "sex must be 'male' or 'female'." });
    if (name.includes('/') || name.includes('\\') || name.startsWith('.')) {
      return res.status(400).json({ error: 'Bad file name.' });
    }
    const dir = path.join(DEFAULTS_ROOT, sex);
    const fullPath = path.join(dir, name);
    if (!isSafeChildPath(dir, fullPath)) return res.status(400).json({ error: 'Bad file name.' });
    if (!fs.existsSync(fullPath)) return res.status(404).json({ error: 'Default not found.' });
    fs.unlinkSync(fullPath);
    bumpDefaultsRevision();
    audit(req, 'delete-default', sex, { filename: name });
    res.json({ ok: true });
  });

  // ---------- public files ----------
  app.use('/media', express.static(MEDIA_ROOT, {
    setHeaders: (res, filePath) => {
      if (filePath.includes(`${path.sep}documents${path.sep}`)) {
        const fileName = path.basename(filePath).replace(/"/g, '');
        res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);
        res.setHeader('X-Content-Type-Options', 'nosniff');
      }
    }
  }));

  app.get('/', sendPublicFile('Family Tree.html'));
  for (const [routePath, fileName] of PUBLIC_FILES) app.get(routePath, sendPublicFile(fileName));

  app.use('/api', (_req, res) => res.status(404).json({ error: 'Not found.' }));

  // API errors -> JSON
  app.use((err, req, res, next) => {
    if (!req.path.startsWith('/api')) return next(err);
    if (res.headersSent) return next(err);
    if (err instanceof multer.MulterError) return res.status(400).json({ error: err.message });
    if (err.status) return res.status(err.status).json({ error: err.message });
    if (/Unsupported image type|Unsupported document type/i.test(err?.message || '')) {
      return res.status(400).json({ error: err.message });
    }
    console.error(err);
    res.status(500).json({ error: 'Internal server error.' });
  });

  app.use((_req, res) => res.status(404).end());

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
      console.log('  (no users yet - create one with: node server.js create-user <name>)');
    }
  });
}

main().catch(err => { console.error(err); process.exit(1); });
