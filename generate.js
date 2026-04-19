#!/usr/bin/env node
// generate.js — build data.js from a GEDCOM file + optional media folder.
//
// Usage:
//   node generate.js [--input family.ged] [--media media] [--out data.js] [--family family.meta.json]
//
// Defaults:
//   --input     sample.ged
//   --media     media
//   --out       data.js
//   --family    family.meta.json   (optional; missing is fine)
//
// Media convention:
//   media/<gedcomXref>/              e.g. media/I1/
//     portrait.{jpg|jpeg|png|webp}   primary photo (used as the node portrait)
//     photos/*.{jpg|...}             extra images (gallery, shown in side panel)
//     documents/*                    any file (PDFs, letters, scans) — shown as a list
//     meta.json                      optional per-person overrides:
//       { "role": "...", "bio": "...", "narrative": "...", "color": "#hex" }
//
// Family meta (optional):
//   family.meta.json at project root:
//     { "surname": "...", "origin": "...", "motto": "...", "crest": "..." }

const fs = require('fs');
const path = require('path');

// ---------- args ----------
const args = (() => {
  const out = { input: 'sample.ged', media: 'media', out: 'data.js', family: 'family.meta.json' };
  const a = process.argv.slice(2);
  for (let i = 0; i < a.length; i++) {
    const k = a[i];
    if (k === '--input') out.input = a[++i];
    else if (k === '--media') out.media = a[++i];
    else if (k === '--out') out.out = a[++i];
    else if (k === '--family') out.family = a[++i];
    else if (k === '--help' || k === '-h') { printHelp(); process.exit(0); }
  }
  return out;
})();

function printHelp() {
  console.log(fs.readFileSync(__filename, 'utf8').split('\n').slice(2, 26).map(l => l.replace(/^\/\/ ?/, '')).join('\n'));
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
  // NOTE lines may span via CONC/CONT sub-records.
  let text = node.value || '';
  for (const c of node.children) {
    if (c.tag === 'CONC') text += c.value;
    else if (c.tag === 'CONT') text += '\n' + c.value;
  }
  return text.trim();
}

function extractYear(dateStr) {
  if (!dateStr) return null;
  // Look for a 4-digit year. Handles "3 MAR 1892", "ABT 1900", "BEF 1920", "1892", etc.
  const m = dateStr.match(/\b(\d{4})\b/);
  return m ? parseInt(m[1], 10) : null;
}

function extractName(rawName) {
  // GEDCOM NAME is "Given /Surname/ Suffix". Slashes mark the surname.
  const surnameMatch = rawName.match(/\/([^/]+)\//);
  const surname = surnameMatch ? surnameMatch[1].trim() : '';
  const clean = rawName.replace(/\//g, '').replace(/\s+/g, ' ').trim();
  return { display: clean || rawName.trim(), surname };
}

function makeInitials(name) {
  const parts = name.split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '??';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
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

// ---------- media discovery ----------
const IMAGE_EXTS = new Set(['.jpg', '.jpeg', '.png', '.webp', '.gif', '.svg']);

function discoverMedia(mediaRoot, personXrefs) {
  const out = {};
  if (!fs.existsSync(mediaRoot)) return out;
  for (const xref of personXrefs) {
    const dir = path.join(mediaRoot, xref);
    if (!fs.existsSync(dir) || !fs.statSync(dir).isDirectory()) continue;

    const entry = { portrait: null, photos: [], documents: [], meta: null };

    for (const name of fs.readdirSync(dir)) {
      const full = path.join(dir, name);
      const stat = fs.statSync(full);
      const ext = path.extname(name).toLowerCase();
      const rel = path.posix.join(mediaRoot.replace(/\\/g, '/'), xref, name);

      if (stat.isFile()) {
        if (name === 'meta.json') {
          try { entry.meta = JSON.parse(fs.readFileSync(full, 'utf8')); }
          catch (e) { console.warn(`  ! bad meta.json in ${dir}: ${e.message}`); }
        } else if (/^portrait\./i.test(name) && IMAGE_EXTS.has(ext)) {
          entry.portrait = rel;
        }
      } else if (stat.isDirectory()) {
        if (name === 'photos') {
          for (const f of fs.readdirSync(full)) {
            if (IMAGE_EXTS.has(path.extname(f).toLowerCase())) {
              entry.photos.push(path.posix.join(rel, f));
            }
          }
        } else if (name === 'documents') {
          for (const f of fs.readdirSync(full)) {
            entry.documents.push({
              name: f,
              path: path.posix.join(rel, f)
            });
          }
        }
      }
    }
    out[xref] = entry;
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

  // Individuals: extract flat fields
  const people = {};
  for (const [xref, node] of Object.entries(indis)) {
    const id = xref.replace(/@/g, ''); // "@I1@" → "I1"
    const nameNode = find(node, 'NAME');
    const { display: name, surname } = extractName(nameNode ? nameNode.value : '');

    const birth = find(node, 'BIRT');
    const death = find(node, 'DEAT');
    const sex = find(node, 'SEX');
    const occu = find(node, 'OCCU');
    const notes = findAll(node, 'NOTE').map(n => resolveConcat(n)).filter(Boolean);

    const birthYear = birth ? extractYear((find(birth, 'DATE') || {}).value) : null;
    const deathYear = death ? extractYear((find(death, 'DATE') || {}).value) : null;
    const birthPlace = birth ? (find(birth, 'PLAC') || {}).value || '' : '';
    const deathPlace = death ? (find(death, 'PLAC') || {}).value || '' : '';

    const famc = findAll(node, 'FAMC').map(n => n.value); // family as child
    const fams_ = findAll(node, 'FAMS').map(n => n.value); // family as spouse

    people[id] = {
      id,
      xref,
      name: name || 'Unknown',
      surname,
      sex: sex ? sex.value : null,
      birth: birthYear,
      death: deathYear,
      birthPlace,
      deathPlace,
      role: occu ? occu.value : '',
      notes,
      famcXrefs: famc,
      famsXrefs: fams_
    };
  }

  // Families: spouses + children
  const families = {};
  for (const [xref, node] of Object.entries(fams)) {
    const husb = (find(node, 'HUSB') || {}).value || null;
    const wife = (find(node, 'WIFE') || {}).value || null;
    const children = findAll(node, 'CHIL').map(n => n.value).map(v => v.replace(/@/g, ''));
    const marr = find(node, 'MARR');
    const marrYear = marr ? extractYear((find(marr, 'DATE') || {}).value) : null;
    families[xref] = {
      xref,
      husband: husb ? husb.replace(/@/g, '') : null,
      wife: wife ? wife.replace(/@/g, '') : null,
      children,
      marriageYear: marrYear
    };
  }

  // Link people via the family map: parents, spouse, children
  for (const p of Object.values(people)) {
    // Parents: from FAMC → family's husband/wife
    const parents = [];
    for (const fx of p.famcXrefs) {
      const f = families[fx];
      if (!f) continue;
      if (f.husband) parents.push(f.husband);
      if (f.wife) parents.push(f.wife);
    }
    p.parents = [...new Set(parents.filter(x => x && x !== p.id))];

    // Children: from FAMS → family's children
    const children = [];
    for (const fx of p.famsXrefs) {
      const f = families[fx];
      if (!f) continue;
      for (const c of f.children) if (c !== p.id) children.push(c);
    }
    p.children = [...new Set(children)];

    // Spouse: pick from FAMS. If multiple, prefer the one with most recent MARR date.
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

// ---------- generations ----------
function computeGenerations(people) {
  const gen = {};
  const ids = Object.keys(people);

  // True roots: person has no parents AND no spouse with parents.
  // (A "married-in" spouse of someone with parents should inherit their gen, not be a root.)
  const hasParents = id => people[id].parents.length > 0;
  const roots = ids.filter(id => {
    if (hasParents(id)) return false;
    const sp = people[id].spouse;
    if (sp && hasParents(sp)) return false;
    return true;
  });

  const queue = [];
  for (const id of roots) { gen[id] = 1; queue.push(id); }

  while (queue.length) {
    const id = queue.shift();
    const p = people[id];

    // Spouse inherits the same gen
    if (p.spouse && gen[p.spouse] == null) {
      gen[p.spouse] = gen[id];
      queue.push(p.spouse);
    }
    // Children are gen + 1
    for (const cid of p.children) {
      if (gen[cid] == null) {
        gen[cid] = gen[id] + 1;
        queue.push(cid);
      }
    }
  }

  // Any strays get gen 1 as fallback
  for (const id of ids) if (gen[id] == null) gen[id] = 1;
  return gen;
}

// ---------- narrative / bio derivation ----------
function deriveBioAndNarrative(p) {
  // Heuristic: first NOTE is the short bio (or its first sentence); all NOTEs concatenated are the narrative.
  if (!p.notes.length) return { bio: '', narrative: '' };
  const first = p.notes[0];
  const bioCandidate = first.split(/(?<=[.!?])\s+/)[0];
  const bio = bioCandidate.length <= 160 ? bioCandidate : first.slice(0, 157).trim() + '…';
  const narrative = p.notes.join('\n\n');
  return { bio, narrative };
}

// ---------- build final FAMILY_DATA ----------
function buildData({ people, families, generations, media, familyMeta }) {
  // Family metadata: pick most common surname if not provided
  const surnameCounts = {};
  for (const p of Object.values(people)) {
    if (p.surname) surnameCounts[p.surname] = (surnameCounts[p.surname] || 0) + 1;
  }
  const inferredSurname = Object.entries(surnameCounts).sort((a, b) => b[1] - a[1])[0]?.[0] || 'Family';

  const family = Object.assign({
    surname: inferredSurname,
    origin: '',
    motto: '',
    crest: ''
  }, familyMeta || {});

  const outPeople = {};
  for (const p of Object.values(people)) {
    const { bio, narrative } = deriveBioAndNarrative(p);
    const place = p.birthPlace || p.deathPlace || '';
    const mediaEntry = media[p.id] || {};
    const meta = mediaEntry.meta || {};

    outPeople[p.id] = {
      id: p.id,
      name: p.name,
      birth: p.birth,
      death: p.death,
      gen: generations[p.id] || 1,
      role: meta.role || p.role || '',
      place: meta.place || place,
      initials: makeInitials(p.name),
      color: meta.color || assignColor(p.id),
      bio: meta.bio || bio,
      narrative: meta.narrative || narrative,
      parents: p.parents,
      spouse: p.spouse,
      children: p.children,
      // New: optional media
      photo: mediaEntry.portrait || null,
      photos: mediaEntry.photos || [],
      documents: mediaEntry.documents || []
    };
  }

  return { family, people: outPeople };
}

// ---------- write ----------
function writeDataJs(data, outPath) {
  const header = `// Auto-generated by generate.js — do not edit by hand.\n// Source: GEDCOM + media/. Re-run \`node generate.js\` to regenerate.\n\n`;
  const body = `window.FAMILY_DATA = ${JSON.stringify(data, null, 2)};\n`;
  fs.writeFileSync(outPath, header + body, 'utf8');
}

// ---------- main ----------
function main() {
  const cwd = process.cwd();
  const inputPath = path.resolve(cwd, args.input);
  const mediaPath = path.resolve(cwd, args.media);
  const outPath = path.resolve(cwd, args.out);
  const familyMetaPath = path.resolve(cwd, args.family);

  if (!fs.existsSync(inputPath)) {
    console.error(`GEDCOM not found: ${inputPath}`);
    process.exit(1);
  }

  console.log(`→ reading ${path.relative(cwd, inputPath)}`);
  const text = fs.readFileSync(inputPath, 'utf8');
  const gedcom = parseGedcom(text);
  const { people, families } = buildRecords(gedcom);
  const generations = computeGenerations(people);

  console.log(`→ discovering media in ${path.relative(cwd, mediaPath)}/`);
  const media = discoverMedia(args.media, Object.keys(people));

  let familyMeta = null;
  if (fs.existsSync(familyMetaPath)) {
    try { familyMeta = JSON.parse(fs.readFileSync(familyMetaPath, 'utf8')); }
    catch (e) { console.warn(`  ! bad ${args.family}: ${e.message}`); }
  }

  const data = buildData({ people, families, generations, media, familyMeta });
  writeDataJs(data, outPath);

  // Summary
  const gens = new Set(Object.values(data.people).map(p => p.gen));
  const living = Object.values(data.people).filter(p => p.death == null).length;
  const withPhoto = Object.values(data.people).filter(p => p.photo).length;
  const withDocs = Object.values(data.people).filter(p => p.documents.length > 0).length;

  console.log(`✓ wrote ${path.relative(cwd, outPath)}`);
  console.log(`  ${Object.keys(data.people).length} people · ${gens.size} generations · ${living} living`);
  console.log(`  ${withPhoto} with portraits · ${withDocs} with documents`);
}

main();
