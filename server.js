// server.js — Express app + auth + upload API for the family tree.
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
const readline = require('readline');
const vm = require('vm');

const express = require('express');
const session = require('express-session');
const bcrypt = require('bcryptjs');
const multer = require('multer');
const rateLimit = require('express-rate-limit');

const ROOT = __dirname;
const USERS_FILE = path.join(ROOT, 'users.json');
const SECRET_FILE = path.join(ROOT, '.session-secret');
const DATA_FILE = path.join(ROOT, 'data.js');
const MEDIA_ROOT = path.join(ROOT, 'media');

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

// ---------- FAMILY_DATA loader ----------
function loadFamilyData() {
  if (!fs.existsSync(DATA_FILE)) {
    return { family: { surname: 'Family', origin: '', motto: '', crest: '' }, people: {} };
  }
  const src = fs.readFileSync(DATA_FILE, 'utf8');
  const ctx = { window: {} };
  vm.createContext(ctx);
  try { vm.runInContext(src, ctx, { filename: 'data.js', timeout: 2000 }); }
  catch (e) { console.error('Failed to eval data.js:', e.message); return { family: {}, people: {} }; }
  return ctx.window.FAMILY_DATA || { family: {}, people: {} };
}

// ---------- media scan ----------
const IMAGE_EXTS = new Set(['.jpg', '.jpeg', '.png', '.webp', '.gif', '.svg']);

function scanMediaFor(personId) {
  const dir = path.join(MEDIA_ROOT, personId);
  if (!fs.existsSync(dir) || !fs.statSync(dir).isDirectory()) {
    return { portrait: null, photos: [], documents: [] };
  }
  const out = { portrait: null, photos: [], documents: [] };
  const relBase = `media/${personId}`;

  for (const name of fs.readdirSync(dir)) {
    const full = path.join(dir, name);
    const stat = fs.statSync(full);
    const ext = path.extname(name).toLowerCase();
    if (stat.isFile()) {
      if (/^portrait\./i.test(name) && IMAGE_EXTS.has(ext)) {
        out.portrait = `${relBase}/${name}`;
      }
    } else if (stat.isDirectory()) {
      if (name === 'photos') {
        for (const f of fs.readdirSync(full)) {
          if (IMAGE_EXTS.has(path.extname(f).toLowerCase())) {
            out.photos.push(`${relBase}/photos/${f}`);
          }
        }
      } else if (name === 'documents') {
        for (const f of fs.readdirSync(full)) {
          out.documents.push({ name: f, path: `${relBase}/documents/${f}` });
        }
      }
    }
  }
  return out;
}

function buildFamilyResponse() {
  const data = loadFamilyData();
  const people = {};
  for (const [id, p] of Object.entries(data.people || {})) {
    const media = scanMediaFor(id);
    people[id] = { ...p, photo: media.portrait, photos: media.photos, documents: media.documents };
  }
  return { family: data.family || {}, people };
}

// ---------- CLI: create-user / list-users / delete-user ----------
function promptPassword(question) {
  return new Promise(resolve => {
    process.stdout.write(question);
    if (!process.stdin.isTTY) {
      // non-TTY (piped input) — read a line plainly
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
        if (c === '\u0003') process.exit(130); // Ctrl-C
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
    username,
    hash,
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

// ---------- Express app ----------
function createApp() {
  const app = express();

  if (IS_PROD) app.set('trust proxy', 1); // when behind Nginx/Caddy

  app.use(express.json({ limit: '1mb' }));

  app.use(session({
    name: 'ft.sid',
    secret: getSessionSecret(),
    resave: false,
    saveUninitialized: false,
    rolling: true,
    cookie: {
      httpOnly: true,
      sameSite: 'lax',
      secure: IS_PROD,
      maxAge: 1000 * 60 * 60 * 24 * 7 // 7 days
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
    // Always run bcrypt to keep timing constant even when user doesn't exist
    const hash = record?.hash || '$2a$12$invalidinvalidinvalidinvalidinvalidinvalidinvalidinvalid';
    const ok = await bcrypt.compare(password, hash);
    if (!record || !ok) return res.status(401).json({ error: 'Invalid username or password.' });

    req.session.regenerate(err => {
      if (err) return res.status(500).json({ error: 'Login failed.' });
      req.session.user = { username: record.username };
      res.json({ user: { username: record.username } });
    });
  });

  app.post('/api/auth/logout', (req, res) => {
    req.session.destroy(() => {
      res.clearCookie('ft.sid');
      res.json({ ok: true });
    });
  });

  function requireAuth(req, res, next) {
    if (!req.session.user) return res.status(401).json({ error: 'Authentication required.' });
    next();
  }

  // ---------- family data ----------
  app.get('/api/family', (req, res) => {
    try { res.json(buildFamilyResponse()); }
    catch (e) { console.error(e); res.status(500).json({ error: 'Failed to load family data.' }); }
  });

  // ---------- portrait upload ----------
  const EXT_BY_MIME = {
    'image/jpeg': '.jpg',
    'image/png': '.png',
    'image/webp': '.webp',
    'image/gif': '.gif'
  };

  const upload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: 10 * 1024 * 1024 }, // 10 MB
    fileFilter: (_req, file, cb) => {
      if (!EXT_BY_MIME[file.mimetype]) return cb(new Error('Unsupported image type.'));
      cb(null, true);
    }
  });

  app.post('/api/people/:id/portrait', requireAuth, upload.single('portrait'), (req, res) => {
    const rawId = req.params.id;
    if (!/^[A-Za-z0-9_-]{1,64}$/.test(rawId)) return res.status(400).json({ error: 'Bad person id.' });

    // Verify the person exists in current data
    const data = loadFamilyData();
    if (!data.people || !data.people[rawId]) return res.status(404).json({ error: 'Unknown person.' });

    if (!req.file) return res.status(400).json({ error: 'No file uploaded.' });
    const ext = EXT_BY_MIME[req.file.mimetype];
    const dir = path.join(MEDIA_ROOT, rawId);
    fs.mkdirSync(dir, { recursive: true });

    // Remove any existing portrait.* (regardless of prior extension)
    for (const name of fs.readdirSync(dir)) {
      if (/^portrait\./i.test(name)) {
        try { fs.unlinkSync(path.join(dir, name)); } catch (e) { /* ignore */ }
      }
    }

    const outPath = path.join(dir, `portrait${ext}`);
    fs.writeFileSync(outPath, req.file.buffer);
    res.json({ ok: true, path: `media/${rawId}/portrait${ext}` });
  });

  // Multer errors → JSON
  app.use((err, _req, res, next) => {
    if (err instanceof multer.MulterError || err?.message === 'Unsupported image type.') {
      return res.status(400).json({ error: err.message });
    }
    next(err);
  });

  // Root → the main HTML file (filename has a space, so redirect for pretty URLs)
  app.get('/', (_req, res) => res.sendFile(path.join(ROOT, 'Family Tree.html')));

  // ---------- static files ----------
  // Deny direct download of sensitive files
  app.use((req, res, next) => {
    if (/^\/(users\.json|\.session-secret|\.env|package(-lock)?\.json|server\.js|generate\.js)$/.test(req.path)) {
      return res.status(404).end();
    }
    next();
  });
  app.use(express.static(ROOT, {
    extensions: ['html'],
    setHeaders: (res, filePath) => {
      // Don't cache app code so edits are picked up during dev
      if (/\.(html|js|jsx|css)$/.test(filePath)) res.setHeader('Cache-Control', 'no-cache');
    }
  }));

  // 404 for unknown routes under /api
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
