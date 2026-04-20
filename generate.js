#!/usr/bin/env node
// generate.js — import a GEDCOM file (and optional media folder) into the
// canonical family.json store. Also writes data.js as a static mirror.
//
// Usage:
//   node generate.js [--input sample.ged] [--media media] [--family family.meta.json]
//                    [--merge | --overwrite]
//
// Defaults:
//   --input     sample.ged
//   --media     media
//   --family    family.meta.json    (optional; missing is fine)
//   --merge     (default) preserve user-edited bio/narrative/role/color from
//               existing family.json; overwrite structural fields.
//   --overwrite replace family.json entirely with the GEDCOM import.
//
// Media convention:
//   media/<personId>/
//     portrait.{jpg|jpeg|png|webp|svg}
//     photos/*.{jpg|...}
//     documents/*
//     meta.json      { "role": "...", "bio": "...", "narrative": "...", "color": "#hex" }
//
// Family meta (optional):
//   family.meta.json — { "surname": "...", "origin": "...", "motto": "...", "crest": "..." }

const fs = require('fs');
const path = require('path');

const store = require('./lib/family-store');

// ---------- args ----------
const args = (() => {
  const out = { input: 'sample.ged', media: 'media', family: 'family.meta.json', mode: 'merge' };
  const a = process.argv.slice(2);
  for (let i = 0; i < a.length; i++) {
    const k = a[i];
    if (k === '--input') out.input = a[++i];
    else if (k === '--media') out.media = a[++i];
    else if (k === '--family') out.family = a[++i];
    else if (k === '--merge') out.mode = 'merge';
    else if (k === '--overwrite') out.mode = 'overwrite';
    else if (k === '--help' || k === '-h') { printHelp(); process.exit(0); }
    else { console.error(`Unknown arg: ${k}`); process.exit(1); }
  }
  return out;
})();

function printHelp() {
  console.log(fs.readFileSync(__filename, 'utf8').split('\n').slice(2, 28).map(l => l.replace(/^\/\/ ?/, '')).join('\n'));
}

// ---------- GEDCOM parser ----------
function parseGedcom(text) {
  const lines = text.split(/\r?\n/);
  const roots = [];
  const stack = [{ level: -1, children: roots }];
  for (const raw of lines) {
    if (!raw.trim()) continue;
    const m = raw.match(/^(\d+)\s+(?:(@[^@]+@)\s+)?(\S+)(?:\s(.*))?$/);
    if (!m) continue;
    const [, levelStr, xref, tag, value] = m;
    const level = parseInt(levelStr, 10);
    const node = { level, xref: xref || null, tag, value: value == null ? '' : value, children: [] };
    while (stack[stack.length - 1].level >= level) stack.pop();
    stack[stack.length - 1].children.push(node);
    stack.push(node);
  }
  return roots;
}

const find = (node, tag) => node.children.find(c => c.tag === tag);
const findAll = (node, tag) => node.children.filter(c => c.tag === tag);

function resolveConcat(node) {
  let text = node.value || '';
  for (const c of node.children) {
    if (c.tag === 'CONC') text += c.value;
    else if (c.tag === 'CONT') text += '\n' + c.value;
  }
  return text.trim();
}

function extractYear(dateStr) {
  if (!dateStr) return null;
  const m = dateStr.match(/\b(\d{4})\b/);
  return m ? parseInt(m[1], 10) : null;
}

function extractName(rawName) {
  const surnameMatch = rawName.match(/\/([^/]+)\//);
  const surname = surnameMatch ? surnameMatch[1].trim() : '';
  const clean = rawName.replace(/\//g, '').replace(/\s+/g, ' ').trim();
  return { display: clean || rawName.trim(), surname };
}

// ---------- deterministic color palette ----------
const PALETTE = [
  '#8a6f3b', '#6b7a4f', '#7a5a3c', '#9a7a4a', '#5a6a4a',
  '#6a5a3a', '#8a5a4a', '#5a4a3a', '#4a5a6a', '#7a6a5a',
  '#9a6a5a', '#3a5a6a', '#5a7a5a', '#6a4a3a', '#4a6a5a',
  '#7a5a6a', '#5a6a3a', '#6a7a5a', '#5a5a7a', '#8a5a5a',
  '#7a6a4a', '#6a8a5a', '#9a7a6a', '#5a6a7a'
];
function hashId(s) {
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0;
  return h;
}
const assignColor = id => PALETTE[hashId(id) % PALETTE.length];

// ---------- per-person meta.json scan (for overrides during import) ----------
function readPersonMetaOverrides(mediaRoot, personIds) {
  const out = {};
  if (!fs.existsSync(mediaRoot)) return out;
  for (const id of personIds) {
    const metaPath = path.join(mediaRoot, id, 'meta.json');
    if (fs.existsSync(metaPath)) {
      try { out[id] = JSON.parse(fs.readFileSync(metaPath, 'utf8')); }
      catch (e) { console.warn(`  ! bad meta.json for ${id}: ${e.message}`); }
    }
  }
  return out;
}

// ---------- GEDCOM → records ----------
function buildRecords(gedcom) {
  const indis = {}, fams = {};
  for (const node of gedcom) {
    if (node.tag === 'INDI' && node.xref) indis[node.xref] = node;
    else if (node.tag === 'FAM' && node.xref) fams[node.xref] = node;
  }

  const personIdByXref = buildGedcomIdMap(indis);

  const people = {};
  for (const [xref, node] of Object.entries(indis)) {
    const id = personIdByXref[xref];
    const nameNode = find(node, 'NAME');
    const { display: name, surname } = extractName(nameNode ? nameNode.value : '');

    const birth = find(node, 'BIRT');
    const death = find(node, 'DEAT');
    const sex = find(node, 'SEX');
    const occu = find(node, 'OCCU');
    const notes = findAll(node, 'NOTE').map(resolveConcat).filter(Boolean);

    const birthYear = birth ? extractYear((find(birth, 'DATE') || {}).value) : null;
    const deathYear = death ? extractYear((find(death, 'DATE') || {}).value) : null;
    const birthPlace = birth ? (find(birth, 'PLAC') || {}).value || '' : '';
    const deathPlace = death ? (find(death, 'PLAC') || {}).value || '' : '';

    const famc = findAll(node, 'FAMC').map(n => n.value);
    const fams_ = findAll(node, 'FAMS').map(n => n.value);

    people[id] = {
      id, xref,
      name: name || 'Unknown',
      surname,
      sex: sex ? sex.value : null,
      birth: birthYear, death: deathYear,
      birthPlace, deathPlace,
      role: occu ? occu.value : '',
      notes,
      famcXrefs: famc, famsXrefs: fams_
    };
  }

  const families = {};
  for (const [xref, node] of Object.entries(fams)) {
    const husb = (find(node, 'HUSB') || {}).value || null;
    const wife = (find(node, 'WIFE') || {}).value || null;
    const children = findAll(node, 'CHIL').map(n => personIdByXref[n.value]).filter(Boolean);
    const marr = find(node, 'MARR');
    const marrYear = marr ? extractYear((find(marr, 'DATE') || {}).value) : null;
    families[xref] = {
      xref,
      husband: husb ? (personIdByXref[husb] || null) : null,
      wife: wife ? (personIdByXref[wife] || null) : null,
      children, marriageYear: marrYear
    };
  }

  // Derive parents/children/spouse on each person
  for (const p of Object.values(people)) {
    const parents = [];
    for (const fx of p.famcXrefs) {
      const f = families[fx];
      if (!f) continue;
      if (f.husband) parents.push(f.husband);
      if (f.wife) parents.push(f.wife);
    }
    p.parents = [...new Set(parents.filter(x => x && x !== p.id))];

    const children = [];
    for (const fx of p.famsXrefs) {
      const f = families[fx];
      if (!f) continue;
      for (const c of f.children) if (c !== p.id) children.push(c);
    }
    p.children = [...new Set(children)];

    const spouseCandidates = [];
    for (const fx of p.famsXrefs) {
      const f = families[fx];
      if (!f) continue;
      const sp = f.husband === p.id ? f.wife : f.husband;
      if (sp && sp !== p.id) spouseCandidates.push({ sp, year: f.marriageYear || 0 });
    }
    spouseCandidates.sort((a, b) => b.year - a.year);
    p.spouse = spouseCandidates.length ? spouseCandidates[0].sp : null;
  }

  return { people, families };
}

function buildGedcomIdMap(individuals) {
  const used = new Set();
  const mapping = {};
  let fallback = 1;

  for (const xref of Object.keys(individuals)) {
    const raw = xref.replace(/@/g, '');
    let id = raw;
    if (!store.isValidPersonId(id) || used.has(id)) {
      do { id = `g${fallback++}`; } while (used.has(id));
    }
    mapping[xref] = id;
    used.add(id);
  }

  return mapping;
}

// ---------- narrative / bio derivation ----------
function deriveBioAndNarrative(p) {
  if (!p.notes.length) return { bio: '', narrative: '' };
  const first = p.notes[0];
  const bioCandidate = first.split(/(?<=[.!?])\s+/)[0];
  const bio = bioCandidate.length <= 160 ? bioCandidate : first.slice(0, 157).trim() + '…';
  const narrative = p.notes.join('\n\n');
  return { bio, narrative };
}

// ---------- build imported snapshot (canonical shape, no media) ----------
function buildImported({ people, generations, metaOverrides, familyMeta }) {
  const surnameCounts = {};
  for (const p of Object.values(people)) {
    if (p.surname) surnameCounts[p.surname] = (surnameCounts[p.surname] || 0) + 1;
  }
  const inferredSurname = Object.entries(surnameCounts).sort((a, b) => b[1] - a[1])[0]?.[0] || 'Family';

  const family = Object.assign({
    surname: inferredSurname, origin: '', motto: '', crest: ''
  }, familyMeta || {});

  const outPeople = {};
  for (const p of Object.values(people)) {
    const { bio, narrative } = deriveBioAndNarrative(p);
    const place = p.birthPlace || p.deathPlace || '';
    const meta = metaOverrides[p.id] || {};

    outPeople[p.id] = {
      id: p.id,
      name: p.name,
      sex: (p.sex === 'M' || p.sex === 'F') ? p.sex : null,
      birth: p.birth,
      death: p.death,
      gen: generations[p.id] || 1,
      role: meta.role || p.role || '',
      place: meta.place || place,
      color: meta.color || assignColor(p.id),
      bio: meta.bio || bio,
      narrative: meta.narrative || narrative,
      parents: p.parents,
      spouse: p.spouse,
      children: p.children
    };
  }

  return { family, people: outPeople };
}

// ---------- main ----------
function main() {
  const cwd = process.cwd();
  const inputPath = path.resolve(cwd, args.input);
  const mediaPath = path.resolve(cwd, args.media);
  const familyMetaPath = path.resolve(cwd, args.family);

  if (!fs.existsSync(inputPath)) {
    console.error(`GEDCOM not found: ${inputPath}`);
    process.exit(1);
  }

  console.log(`→ reading ${path.relative(cwd, inputPath)}`);
  const gedcom = parseGedcom(fs.readFileSync(inputPath, 'utf8'));
  const { people: gedPeople } = buildRecords(gedcom);

  console.log(`→ reading per-person meta overrides from ${path.relative(cwd, mediaPath)}/`);
  const metaOverrides = readPersonMetaOverrides(mediaPath, Object.keys(gedPeople));

  let familyMeta = null;
  if (fs.existsSync(familyMetaPath)) {
    try { familyMeta = JSON.parse(fs.readFileSync(familyMetaPath, 'utf8')); }
    catch (e) { console.warn(`  ! bad ${args.family}: ${e.message}`); }
  }

  const imported = buildImported({
    people: gedPeople,
    generations: store.computeGenerations(gedPeople),
    metaOverrides,
    familyMeta
  });

  // Merge with existing or overwrite
  let final;
  if (args.mode === 'overwrite') {
    console.log('→ overwriting existing family.json');
    final = imported;
  } else {
    const existing = store.loadFamily(cwd);
    const existingCount = Object.keys(existing.people || {}).length;
    console.log(`→ merging with existing family.json (${existingCount} existing people)`);
    final = store.mergeImport(existing, imported);
  }

  // Persist canonical (no media) + mirror (with media overlay)
  final = store.saveFamily(cwd, final);

  // For the data.js mirror, overlay live media so static mode still sees portraits.
  const mirror = store.buildResponse(cwd);
  store.writeDataJsMirror(cwd, mirror);

  // Summary
  const gens = new Set(Object.values(final.people).map(p => p.gen));
  const living = Object.values(final.people).filter(p => p.death == null).length;
  const mediaResponse = store.buildResponse(cwd);
  const withPhoto = Object.values(mediaResponse.people).filter(p => p.photo).length;
  const withDocs = Object.values(mediaResponse.people).filter(p => (p.documents || []).length > 0).length;

  console.log(`✓ wrote family.json and data.js`);
  console.log(`  ${Object.keys(final.people).length} people · ${gens.size} generations · ${living} living`);
  console.log(`  ${withPhoto} with portraits · ${withDocs} with documents`);
}

main();
