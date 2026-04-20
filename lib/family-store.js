// lib/family-store.js - shared storage, media scan, and graph helpers.
//
// Canonical store is family.json at project root. data.js is a static mirror
// (for dev without a server) - the generator writes both; the server writes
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
const PERSON_ID_RE = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;
const DEFAULT_COLOR = '#6b7a4f';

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
    catch (_e) { return emptyFamily(); }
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

function familyMtime(root) {
  const familyPath = path.join(root, FAMILY_JSON);
  try { return fs.statSync(familyPath).mtimeMs; }
  catch (_e) { return 0; }
}

// Atomic write: write to .tmp then rename.
function saveFamily(root, data) {
  const finalData = finalizeFamilyData(data);
  const familyPath = path.join(root, FAMILY_JSON);
  const tmp = familyPath + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(stripMedia(finalData), null, 2) + '\n');
  fs.renameSync(tmp, familyPath);
  return finalData;
}

function writeDataJsMirror(root, data) {
  const dataPath = path.join(root, DATA_JS);
  const header = `// Auto-generated mirror of family.json for static-mode dev.\n` +
                 `// Run \`node generate.js\` or edit via the server to regenerate.\n\n`;
  fs.writeFileSync(dataPath, header + `window.FAMILY_DATA = ${JSON.stringify(data, null, 2)};\n`);
}

// ---------- ids / normalization ----------
function isValidPersonId(id) {
  return typeof id === 'string' && PERSON_ID_RE.test(id);
}

function normalizeText(value) {
  return typeof value === 'string' ? value : '';
}

function normalizeYear(value) {
  return Number.isInteger(value) && value >= 0 && value <= 9999 ? value : null;
}

function normalizePersonRecord(id, person) {
  if (!isValidPersonId(id)) throw new Error(`Invalid person id '${id}'.`);
  const p = person || {};
  return {
    id,
    name: normalizeText(p.name).trim() || 'Unknown',
    sex: p.sex === 'M' || p.sex === 'F' ? p.sex : null,
    birth: normalizeYear(p.birth),
    death: normalizeYear(p.death),
    gen: Number.isInteger(p.gen) && p.gen >= 1 ? p.gen : 1,
    role: normalizeText(p.role),
    place: normalizeText(p.place),
    color: normalizeText(p.color) || DEFAULT_COLOR,
    bio: normalizeText(p.bio),
    narrative: normalizeText(p.narrative),
    parents: Array.isArray(p.parents) ? [...p.parents] : [],
    spouse: typeof p.spouse === 'string' ? p.spouse : null,
    children: Array.isArray(p.children) ? [...p.children] : []
  };
}

function uniqueExistingIds(ids, people, selfId) {
  const out = [];
  const seen = new Set();
  for (const id of ids || []) {
    if (typeof id !== 'string') continue;
    if (id === selfId) continue;
    if (!people[id]) continue;
    if (seen.has(id)) continue;
    seen.add(id);
    out.push(id);
  }
  return out;
}

function reconcileSpouses(people) {
  for (const [id, person] of Object.entries(people)) {
    if (!person.spouse || person.spouse === id || !people[person.spouse]) {
      person.spouse = null;
    }
  }

  for (const [id, person] of Object.entries(people)) {
    if (!person.spouse) continue;
    const spouse = people[person.spouse];
    if (spouse && !spouse.spouse) spouse.spouse = id;
  }

  for (const [id, person] of Object.entries(people)) {
    if (!person.spouse) continue;
    const spouse = people[person.spouse];
    if (!spouse || spouse.spouse !== id) person.spouse = null;
  }
}

function normalizeFamilyData(data) {
  const out = {
    family: {
      surname: normalizeText(data?.family?.surname).trim() || 'Family',
      origin: normalizeText(data?.family?.origin),
      motto: normalizeText(data?.family?.motto),
      crest: normalizeText(data?.family?.crest)
    },
    people: {}
  };

  for (const [id, person] of Object.entries(data?.people || {})) {
    out.people[id] = normalizePersonRecord(id, person);
  }

  for (const [id, person] of Object.entries(out.people)) {
    person.parents = uniqueExistingIds(person.parents, out.people, id);
    person.children = uniqueExistingIds(person.children, out.people, id);
  }

  reconcileSpouses(out.people);

  for (const [id, person] of Object.entries(out.people)) {
    for (const childId of person.children) {
      const child = out.people[childId];
      if (!child.parents.includes(id)) child.parents.push(id);
    }
    for (const parentId of person.parents) {
      const parent = out.people[parentId];
      if (!parent.children.includes(id)) parent.children.push(id);
    }
  }

  for (const [id, person] of Object.entries(out.people)) {
    person.parents = uniqueExistingIds(person.parents, out.people, id);
    person.children = uniqueExistingIds(person.children, out.people, id);
  }

  return out;
}

// ---------- derivations ----------
function initialsOf(name) {
  const parts = (name || '').split(/\s+/).filter(Boolean);
  if (!parts.length) return '??';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

function buildSpouseComponents(people) {
  const parent = {};

  function find(id) {
    if (parent[id] !== id) parent[id] = find(parent[id]);
    return parent[id];
  }

  function union(a, b) {
    const ra = find(a);
    const rb = find(b);
    if (ra !== rb) parent[rb] = ra;
  }

  for (const id of Object.keys(people)) parent[id] = id;

  for (const [id, person] of Object.entries(people)) {
    if (person.spouse && people[person.spouse]?.spouse === id) union(id, person.spouse);
  }

  const componentOf = {};
  const membersOf = {};
  for (const id of Object.keys(people)) {
    const root = find(id);
    componentOf[id] = root;
    (membersOf[root] = membersOf[root] || []).push(id);
  }

  return { componentOf, membersOf };
}

// ---------- graph / generations ----------
// Collapse spouse-linked people into components, then compute the longest path
// from ancestor components to descendant components. This preserves the current
// "spouses share a row" behavior while rejecting ancestry cycles cleanly.
function computeGenerations(people) {
  const ids = Object.keys(people || {});
  if (!ids.length) return {};

  const { componentOf, membersOf } = buildSpouseComponents(people);
  const edges = {};
  const indegree = {};
  const compGen = {};

  for (const compId of Object.keys(membersOf)) {
    edges[compId] = new Set();
    indegree[compId] = 0;
    compGen[compId] = 1;
  }

  for (const [id, person] of Object.entries(people)) {
    const childComp = componentOf[id];
    for (const parentId of person.parents || []) {
      if (!people[parentId]) continue;
      const parentComp = componentOf[parentId];
      if (parentComp === childComp) {
        throw new Error(`Invalid family graph: '${id}' is both spouse-linked and ancestor-linked.`);
      }
      if (!edges[parentComp].has(childComp)) {
        edges[parentComp].add(childComp);
        indegree[childComp]++;
      }
    }
  }

  const queue = Object.keys(indegree).filter(id => indegree[id] === 0);
  let processed = 0;

  while (queue.length) {
    const compId = queue.shift();
    processed++;
    for (const childComp of edges[compId]) {
      if (compGen[compId] + 1 > compGen[childComp]) compGen[childComp] = compGen[compId] + 1;
      indegree[childComp]--;
      if (indegree[childComp] === 0) queue.push(childComp);
    }
  }

  if (processed !== Object.keys(indegree).length) {
    throw new Error('Invalid family graph: ancestry cycle detected.');
  }

  const gen = {};
  for (const id of ids) gen[id] = compGen[componentOf[id]];
  return gen;
}

// Sync generations back onto every person record.
function recomputeGenerations(data) {
  const gen = computeGenerations(data.people || {});
  for (const id of Object.keys(data.people || {})) data.people[id].gen = gen[id];
  return data;
}

function finalizeFamilyData(data) {
  const normalized = normalizeFamilyData(data || emptyFamily());
  return recomputeGenerations(normalized);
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
    try { stat = fs.statSync(full); } catch (_e) { continue; }
    const ext = path.extname(name).toLowerCase();
    if (stat.isFile()) {
      if (/^portrait\./i.test(name) && IMAGE_EXTS.has(ext)) out.portrait = `${relBase}/${name}`;
    } else if (stat.isDirectory()) {
      if (name === 'photos') {
        for (const file of fs.readdirSync(full)) {
          if (IMAGE_EXTS.has(path.extname(file).toLowerCase())) out.photos.push(`${relBase}/photos/${file}`);
        }
      } else if (name === 'documents') {
        for (const file of fs.readdirSync(full)) out.documents.push({ name: file, path: `${relBase}/documents/${file}` });
      }
    }
  }

  out.photos.sort();
  out.documents.sort((a, b) => a.name.localeCompare(b.name));
  return out;
}

// ---------- default portrait placeholders (admin-managed) ----------
// media/_defaults/male/* and media/_defaults/female/*
function scanDefaults(root) {
  const out = { male: [], female: [] };
  for (const sex of ['male', 'female']) {
    const dir = path.join(root, MEDIA_DIR, '_defaults', sex);
    if (!fs.existsSync(dir) || !fs.statSync(dir).isDirectory()) continue;
    for (const name of fs.readdirSync(dir)) {
      if (IMAGE_EXTS.has(path.extname(name).toLowerCase())) out[sex].push({ name, path: `${MEDIA_DIR}/_defaults/${sex}/${name}` });
    }
    out[sex].sort((a, b) => a.name.localeCompare(b.name));
  }
  return out;
}

function buildPersonResponse(root, data, id) {
  const person = data?.people?.[id];
  if (!person) return null;
  const media = scanMediaFor(root, id);
  return {
    ...person,
    initials: person.initials || initialsOf(person.name),
    photo: media.portrait,
    photos: media.photos,
    documents: media.documents
  };
}

// ---------- build API response (stored data + media + derived) ----------
function buildResponse(root) {
  const data = finalizeFamilyData(loadFamily(root));
  const people = {};
  for (const id of Object.keys(data.people || {})) people[id] = buildPersonResponse(root, data, id);
  return { family: data.family || {}, people, defaults: scanDefaults(root) };
}

// ---------- merge-aware import (used by generate.js --merge) ----------
// Imported = fresh parse of GEDCOM. Existing = prior family.json.
// Structural fields come from imported; user-editable fields are preserved from
// existing when the existing value is non-empty. Existing local p<n> people are
// preserved when they are not present in the fresh import.
function mergeImport(existing, imported) {
  const people = {};
  const existingPeople = existing.people || {};
  const importedPeople = imported.people || {};

  for (const [id, imp] of Object.entries(importedPeople)) {
    const old = existingPeople[id] || {};
    const merged = { ...imp };
    for (const field of USER_EDITABLE_FIELDS) {
      if (old[field] != null && old[field] !== '') merged[field] = old[field];
    }
    people[id] = merged;
  }

  for (const [id, old] of Object.entries(existingPeople)) {
    if (importedPeople[id]) continue;
    if (!/^p\d+$/i.test(id)) continue;
    people[id] = { ...old };
  }

  const family = (existing.family && existing.family.surname && existing.family.surname !== 'Family')
    ? existing.family
    : imported.family;

  return { family, people };
}

// ---------- reference integrity ----------
// Remove references to a deleted person from everyone else.
function scrubReferences(data, removedId) {
  for (const person of Object.values(data.people || {})) {
    if (person.spouse === removedId) person.spouse = null;
    if (Array.isArray(person.parents)) person.parents = person.parents.filter(id => id !== removedId);
    if (Array.isArray(person.children)) person.children = person.children.filter(id => id !== removedId);
  }
}

// Ensure parent/child relationships are consistent after ad-hoc edits.
function enforceBidirectional(data) {
  const normalized = normalizeFamilyData(data);
  data.family = normalized.family;
  data.people = normalized.people;
  return data;
}

// ---------- audit log ----------
function appendAudit(root, entry) {
  const line = JSON.stringify({ ts: new Date().toISOString(), ...entry }) + '\n';
  try { fs.appendFileSync(path.join(root, AUDIT_LOG), line); }
  catch (e) { console.error('audit log write failed:', e.message); }
}

// ---------- id generation ----------
// IDs look like "p<n>" for generated people (distinct from imported ids).
function nextPersonId(people) {
  let n = 1;
  while (people[`p${n}`]) n++;
  return `p${n}`;
}

module.exports = {
  // constants
  FAMILY_JSON, DATA_JS, MEDIA_DIR, AUDIT_LOG, IMAGE_EXTS, USER_EDITABLE_FIELDS, PERSON_ID_RE, DEFAULT_COLOR,
  // io
  loadFamily, saveFamily, writeDataJsMirror, emptyFamily, stripMedia, familyMtime,
  // normalize / validate
  isValidPersonId, normalizeFamilyData, finalizeFamilyData,
  // derive / respond
  initialsOf, scanMediaFor, scanDefaults, buildPersonResponse, buildResponse,
  // graph
  computeGenerations, recomputeGenerations, mergeImport,
  scrubReferences, enforceBidirectional,
  // misc
  appendAudit, nextPersonId
};
