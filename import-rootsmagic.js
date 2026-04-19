#!/usr/bin/env node
// import-rootsmagic.js — build family.json (and optionally copy media) from
// a RootsMagic .rmtree SQLite database.
//
// Usage:
//   node import-rootsmagic.js --input path/to/family.rmtree [options]
//
// Options:
//   --input <path>        Path to the .rmtree file (required)
//   --merge               Preserve user-edited fields in existing family.json (default)
//   --overwrite           Replace family.json entirely
//   --copy-media          Copy linked media into media/<personId>/ (portrait/photos/documents)
//   --clean-media         Remove media folders for person IDs that no longer exist after import
//                         (skips media/_defaults/; only makes sense with --overwrite)
//   --family-meta <path>  Optional JSON with { surname, origin, motto, crest } to override

const fs = require('fs');
const path = require('path');

const store = require('./lib/family-store');
const rm = require('./lib/rootsmagic-import');

// ---------- args ----------
function parseArgs(argv) {
  const out = { mode: 'merge', copyMedia: false, cleanMedia: false };
  for (let i = 0; i < argv.length; i++) {
    const k = argv[i];
    if (k === '--input') out.input = argv[++i];
    else if (k === '--merge') out.mode = 'merge';
    else if (k === '--overwrite') out.mode = 'overwrite';
    else if (k === '--copy-media') out.copyMedia = true;
    else if (k === '--clean-media') out.cleanMedia = true;
    else if (k === '--family-meta') out.familyMeta = argv[++i];
    else if (k === '--help' || k === '-h') { printHelp(); process.exit(0); }
    else { console.error(`Unknown arg: ${k}`); process.exit(1); }
  }
  if (!out.input) { printHelp(); process.exit(1); }
  return out;
}
function printHelp() {
  console.log(fs.readFileSync(__filename, 'utf8').split('\n').slice(2, 20).map(l => l.replace(/^\/\/ ?/, '')).join('\n'));
}

// ---------- orphan media cleanup ----------
function cleanOrphanMediaDirs(outRoot, keptIds) {
  const mediaRoot = path.join(outRoot, 'media');
  if (!fs.existsSync(mediaRoot)) return { removed: 0 };
  const kept = new Set(keptIds);
  let removed = 0;
  for (const name of fs.readdirSync(mediaRoot)) {
    if (name.startsWith('_')) continue;            // _defaults etc. are system
    if (kept.has(name)) continue;
    const full = path.join(mediaRoot, name);
    try {
      fs.rmSync(full, { recursive: true, force: true });
      removed++;
    } catch (e) {
      console.warn(`  ! could not remove ${full}: ${e.message}`);
    }
  }
  return { removed };
}

// ---------- main ----------
function main() {
  const cwd = process.cwd();
  const args = parseArgs(process.argv.slice(2));
  const inputPath = path.resolve(cwd, args.input);

  if (!fs.existsSync(inputPath)) {
    console.error(`RootsMagic file not found: ${inputPath}`);
    process.exit(1);
  }

  const dbDir = path.dirname(inputPath);

  console.log(`→ opening ${path.relative(cwd, inputPath)}`);
  const db = rm.openDb(inputPath);

  console.log('→ reading PersonTable / NameTable / EventTable / families / places');
  const skeleton = rm.loadRmSkeleton(db);
  const people = rm.buildPeople(skeleton);
  const surname = rm.inferSurname(skeleton.nameByPerson);

  console.log(`  found ${Object.keys(people).length} people, most common surname: ${surname}`);

  // Optional family meta override
  let familyMeta = { surname, origin: '', motto: '', crest: '' };
  if (args.familyMeta) {
    try { Object.assign(familyMeta, JSON.parse(fs.readFileSync(args.familyMeta, 'utf8'))); }
    catch (e) { console.warn(`  ! bad ${args.familyMeta}: ${e.message}`); }
  }

  const imported = { family: familyMeta, people };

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

  store.recomputeGenerations(final);
  store.saveFamily(cwd, final);

  // Static mirror for data.js — needs the media overlay from disk.
  const mirror = store.buildResponse(cwd);
  store.writeDataJsMirror(cwd, mirror);

  const gens = new Set(Object.values(final.people).map(p => p.gen));
  const living = Object.values(final.people).filter(p => p.death == null).length;
  console.log(`✓ wrote family.json and data.js`);
  console.log(`  ${Object.keys(final.people).length} people · ${gens.size} generations · ${living} living`);

  // Media copy
  if (args.copyMedia) {
    console.log('→ loading media tables…');
    const { mediaByID, linksByPerson } = rm.loadRmMedia(db);
    const totalPeople = Object.keys(linksByPerson).length;

    console.log(`→ copying media for ${totalPeople} people (${Object.keys(mediaByID).length} total media items)…`);

    const grand = { portrait: 0, photos: 0, documents: 0, missing: 0, peopleTouched: 0 };
    let processed = 0;
    for (const [rmPersonId, links] of Object.entries(linksByPerson)) {
      processed++;
      const ourId = 'rm' + rmPersonId;
      if (!final.people[ourId]) continue; // person didn't survive merge

      const s = rm.copyPersonMedia({
        rmPersonId, ourId, links, mediaByID, dbDir, outRoot: cwd
      });
      grand.portrait += s.portrait;
      grand.photos += s.photos;
      grand.documents += s.documents;
      grand.missing += s.missing;
      if (s.portrait + s.photos + s.documents > 0) grand.peopleTouched++;

      if (processed % 100 === 0) {
        console.log(`  ${processed}/${totalPeople} people processed…`);
      }
    }
    console.log(`✓ media copied: ${grand.portrait} portraits, ${grand.photos} photos, ${grand.documents} documents`);
    console.log(`  for ${grand.peopleTouched} people · ${grand.missing} missing files`);
  }

  if (args.cleanMedia) {
    console.log('→ cleaning orphaned person-media folders');
    const kept = new Set(Object.keys(final.people));
    const { removed } = cleanOrphanMediaDirs(cwd, [...kept]);
    console.log(`  removed ${removed} orphaned media folders`);
  }

  // Regenerate the static mirror now that media has landed on disk.
  const finalMirror = store.buildResponse(cwd);
  store.writeDataJsMirror(cwd, finalMirror);

  db.close();
}

main();
