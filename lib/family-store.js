// lib/family-store.js — shared storage, media scan, and graph helpers.
//
// Canonical store is family.json at project root. data.js is a static mirror
// (for dev without a server) — the generator writes both; the server writes
// only family.json. Media (portrait, photos, documents) is scanned from
// media/<personId>/ at read time and overlaid onto responses.

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const FAMILY_JSON = 'family.json';
const DATA_JS = 'data.js';
const MEDIA_DIR = 'media';
const AUDIT_LOG = 'audit.log';

const IMAGE_EXTS = new Set(['.jpg', '.jpeg', '.png', '.webp', '.gif', '.svg']);

const USER_EDITABLE_FIELDS = ['bio', 'narrative', 'role', 'color', 'sex'];

// ---------- load / save ----------
function loadFamily(root) {
  const familyPath = path.join(root, FAMILY_JSON);
  if (fs.existsSync(familyPath)) {
    try { return JSON.parse(fs.readFileSync(familyPath, 'utf8')); }
    catch (e) { throw new Error(`Corrupt ${FAMILY_JSON}: ${e.message}`); }
  }
  // First-run migration: read from data.js if present.
  const dataPath = path.join(root, DATA_JS);
  if (fs.existsSync(dataPath)) {
    const ctx = { window: {} };
    vm.createContext(ctx);
    try { vm.runInContext(fs.readFileSync(dataPath, 'utf8'), ctx, { filename: 'data.js', timeout: 2000 }); }
    catch (e) { return emptyFamily(); }
    return stripMedia(ctx.window.FAMILY_DATA || emptyFamily());
  }
  return emptyFamily();
}

function emptyFamily() {
  return { family: { surname: 'Family', origin: '', motto: '', crest: '' }, people: {} };
}

// Media fields are derived at read time; don't store them in family.json.
function stripMedia(data) {
  const out = { family: data.family || {}, people: {} };
  for (const [id, p] of Object.entries(data.people || {})) {
    const { photo, photos, documents, initials, ...rest } = p;
    out.people[id] = rest;
  }
  return out;
}

// Atomic write: write to .tmp then rename.
function saveFamily(root, data) {
  const familyPath = path.join(root, FAMILY_JSON);
  const tmp = familyPath + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(stripMedia(data), null, 2) + '\n');
  fs.renameSync(tmp, familyPath);
}

function writeDataJsMirror(root, data) {
  const dataPath = path.join(root, DATA_JS);
  const header = `// Auto-generated mirror of family.json for static-mode dev.\n` +
                 `// Run \`node generate.js\` or edit via the server to regenerate.\n\n`;
  fs.writeFileSync(dataPath, header + `window.FAMILY_DATA = ${JSON.stringify(data, null, 2)};\n`);
}

// ---------- derivations ----------
function initialsOf(name) {
  const parts = (name || '').split(/\s+/).filter(Boolean);
  if (!parts.length) return '??';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

// ---------- media scan ----------
function scanMediaFor(root, personId) {
  const out = { portrait: null, photos: [], documents: [] };
  const dir = path.join(root, MEDIA_DIR, personId);
  if (!fs.existsSync(dir) || !fs.statSync(dir).isDirectory()) return out;
  const relBase = `${MEDIA_DIR}/${personId}`;

  for (const name of fs.readdirSync(dir)) {
    const full = path.join(dir, name);
    let stat;
    try { stat = fs.statSync(full); } catch { continue; }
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
  out.photos.sort();
  out.documents.sort((a, b) => a.name.localeCompare(b.name));
  return out;
}

// ---------- default portrait placeholders (admin-managed) ----------
// media/_defaults/male/*  and  media/_defaults/female/*
function scanDefaults(root) {
  const out = { male: [], female: [] };
  for (const sex of ['male', 'female']) {
    const dir = path.join(root, MEDIA_DIR, '_defaults', sex);
    if (!fs.existsSync(dir) || !fs.statSync(dir).isDirectory()) continue;
    for (const name of fs.readdirSync(dir)) {
      if (IMAGE_EXTS.has(path.extname(name).toLowerCase())) {
        out[sex].push({ name, path: `${MEDIA_DIR}/_defaults/${sex}/${name}` });
      }
    }
    out[sex].sort((a, b) => a.name.localeCompare(b.name));
  }
  return out;
}

// ---------- build API response (stored data + media + derived) ----------
function buildResponse(root) {
  const data = loadFamily(root);
  const people = {};
  for (const [id, p] of Object.entries(data.people || {})) {
    const media = scanMediaFor(root, id);
    people[id] = {
      ...p,
      initials: p.initials || initialsOf(p.name),
      photo: media.portrait,
      photos: media.photos,
      documents: media.documents
    };
  }
  return { family: data.family || {}, people, defaults: scanDefaults(root) };
}

// ---------- graph / generations ----------
// Iterative relaxation. Everyone starts at gen 1, then two rules are applied
// to a fixed point: (a) gen(person) ≥ max(gen(parent)) + 1, and (b) spouses
// share the same generation (always the higher of the two). Only ever lifts,
// never lowers, so convergence is guaranteed for any acyclic family.
//
// The older first-visit BFS produced wrong gens whenever a person was
// reachable via multiple paths (diamond ancestry, spouse-chain races). This
// version keeps the classic spouse-sync visual while guaranteeing a child is
// strictly deeper than all of its known ancestors.
function computeGenerations(people) {
  const gen = {};
  const ids = Object.keys(people);
  for (const id of ids) gen[id] = 1;

  const MAX_ITER = 100; // sufficient for any realistic family depth
  let pass = 0;
  let changed = true;
  while (changed && pass++ < MAX_ITER) {
    changed = false;

    // Rule A: push every child below its deepest known parent.
    for (const id of ids) {
      const parents = people[id]?.parents || [];
      if (!parents.length) continue;
      let maxParentGen = 0;
      for (const pid of parents) {
        if (people[pid] && gen[pid] > maxParentGen) maxParentGen = gen[pid];
      }
      if (maxParentGen > 0 && maxParentGen + 1 > gen[id]) {
        gen[id] = maxParentGen + 1;
        changed = true;
      }
    }

    // Rule B: pull spouses onto the same row (the higher of the two).
    for (const id of ids) {
      const sp = people[id]?.spouse;
      if (!sp || !people[sp]) continue;
      const target = Math.max(gen[id], gen[sp]);
      if (gen[id] < target) { gen[id] = target; changed = true; }
      if (gen[sp] < target) { gen[sp] = target; changed = true; }
    }
  }

  return gen;
}

// Sync generations back onto every person record.
function recomputeGenerations(data) {
  const gen = computeGenerations(data.people);
  for (const id of Object.keys(data.people)) data.people[id].gen = gen[id];
}

// ---------- merge-aware import (used by generate.js --merge) ----------
// Imported = fresh parse of GEDCOM. Existing = prior family.json.
// Structural fields (name, dates, parents, spouse, children, place, gen) come
// from imported; user-editable fields (bio, narrative, role, color) are
// preserved from existing when the existing value is non-empty.
function mergeImport(existing, imported) {
  const people = {};
  const existingPeople = existing.people || {};
  for (const [id, imp] of Object.entries(imported.people || {})) {
    const old = existingPeople[id] || {};
    const merged = { ...imp };
    for (const field of USER_EDITABLE_FIELDS) {
      if (old[field] != null && old[field] !== '') merged[field] = old[field];
    }
    people[id] = merged;
  }
  // Preserve existing family metadata if user has customized it.
  const family = (existing.family && existing.family.surname && existing.family.surname !== 'Family')
    ? existing.family
    : imported.family;
  return { family, people };
}

// ---------- reference integrity ----------
// Remove references to a deleted person from everyone else.
function scrubReferences(data, removedId) {
  for (const p of Object.values(data.people)) {
    if (p.spouse === removedId) p.spouse = null;
    if (Array.isArray(p.parents)) p.parents = p.parents.filter(x => x !== removedId);
    if (Array.isArray(p.children)) p.children = p.children.filter(x => x !== removedId);
  }
}

// Ensure bidirectional relationships are consistent:
//   If A.spouse = B, then B.spouse = A.
//   If A.children includes B, then B.parents includes A.
function enforceBidirectional(data) {
  const people = data.people;
  for (const [id, p] of Object.entries(people)) {
    if (p.spouse && people[p.spouse] && people[p.spouse].spouse !== id) {
      people[p.spouse].spouse = id;
    }
    for (const cid of (p.children || [])) {
      const c = people[cid];
      if (!c) continue;
      c.parents = c.parents || [];
      if (!c.parents.includes(id)) c.parents.push(id);
    }
    for (const pid of (p.parents || [])) {
      const par = people[pid];
      if (!par) continue;
      par.children = par.children || [];
      if (!par.children.includes(id)) par.children.push(id);
    }
  }
}

// ---------- audit log ----------
function appendAudit(root, entry) {
  const line = JSON.stringify({ ts: new Date().toISOString(), ...entry }) + '\n';
  try { fs.appendFileSync(path.join(root, AUDIT_LOG), line); }
  catch (e) { console.error('audit log write failed:', e.message); }
}

// ---------- id generation ----------
// IDs look like "p<n>" for generated people (distinct from GEDCOM "I<n>" imports).
function nextPersonId(people) {
  let n = 1;
  while (people[`p${n}`]) n++;
  return `p${n}`;
}

module.exports = {
  // constants
  FAMILY_JSON, DATA_JS, MEDIA_DIR, AUDIT_LOG, IMAGE_EXTS, USER_EDITABLE_FIELDS,
  // io
  loadFamily, saveFamily, writeDataJsMirror, emptyFamily, stripMedia,
  // derive / respond
  initialsOf, scanMediaFor, scanDefaults, buildResponse,
  // graph
  computeGenerations, recomputeGenerations, mergeImport,
  scrubReferences, enforceBidirectional,
  // misc
  appendAudit, nextPersonId
};
