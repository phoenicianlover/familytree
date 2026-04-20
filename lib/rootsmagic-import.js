// lib/rootsmagic-import.js — read a RootsMagic (RM8+) SQLite database and
// build the canonical { family, people } shape used by family.json. Optionally
// copy linked media files into our media/<personId>/ layout.
//
// Works against the schema documented at sqlitetoolsforrootsmagic.com
// (tested against RootsMagic 11). The tables we rely on:
//   PersonTable, NameTable, EventTable, FamilyTable, ChildTable,
//   FactTypeTable (for the FactTypeID constants), PlaceTable,
//   MultimediaTable, MediaLinkTable.

const fs = require('fs');
const path = require('path');
const Database = require('better-sqlite3');

// Standard RM FactType IDs (stable across versions)
const FACT = {
  BIRTH: 1,
  DEATH: 2,
  OCCUPATION: 26,
  MARRIAGE: 300
};

// RM ownership constants for OwnerType columns
const OWNER = {
  PERSON: 0,
  FAMILY: 1,
  EVENT: 2,
  SOURCE: 3,
  CITATION: 4
};

// Deterministic color palette — mirrors generate.js so the two importers
// assign consistent colors if re-imported across formats.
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
const colorForId = id => PALETTE[hashId(String(id)) % PALETTE.length];

// Parse RM's proprietary date string ("D.+YYYYMMDD..+YYYYMMDD..") → year.
// Prefixes [+~<>?] mean exact/about/before/after/estimated — all return the year.
function parseRmDateParts(s) {
  if (!s) return null;
  const m = s.match(/D\.[+~<>?]?(\d{4})(\d{2})?(\d{2})?/);
  if (!m) return null;
  const year = parseInt(m[1], 10);
  const month = m[2] ? parseInt(m[2], 10) : null;
  const day = m[3] ? parseInt(m[3], 10) : null;
  if (!Number.isInteger(year) || year <= 0 || year >= 10000) return null;
  return {
    year,
    month: Number.isInteger(month) && month >= 1 && month <= 12 ? month : null,
    day: Number.isInteger(day) && day >= 1 && day <= 31 ? day : null
  };
}

function parseRmYear(s) {
  return parseRmDateParts(s)?.year ?? null;
}

function rmDateSpecificity(s) {
  const parts = parseRmDateParts(s);
  if (!parts) return 0;
  if (parts.day) return 3;
  if (parts.month) return 2;
  return 1;
}

function rmSortValue(sortDate, fallbackDate) {
  const numeric = Number(sortDate);
  if (Number.isFinite(numeric) && numeric > 0) return numeric;
  const year = parseRmYear(fallbackDate);
  return year ? year * 10000 : 0;
}

function compareLexicographicScores(a, b) {
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const av = a[i] ?? 0;
    const bv = b[i] ?? 0;
    if (av === bv) continue;
    return bv - av;
  }
  return 0;
}

function pickBestLifeEvent(events, { preferLatest = false } = {}) {
  if (!events?.length) return null;
  return [...events].sort((a, b) => {
    const specificityDiff = rmDateSpecificity(b?.Date) - rmDateSpecificity(a?.Date);
    if (specificityDiff) return specificityDiff;

    const placeDiff = Number(!!b?.PlaceID) - Number(!!a?.PlaceID);
    if (placeDiff) return placeDiff;

    const detailDiff = Number(!!String(b?.Details || '').trim()) - Number(!!String(a?.Details || '').trim());
    if (detailDiff) return detailDiff;

    const aSort = rmSortValue(a?.SortDate, a?.Date);
    const bSort = rmSortValue(b?.SortDate, b?.Date);
    if (aSort !== bSort) return preferLatest ? (bSort - aSort) : (aSort - bSort);

    return (a?.EventID || 0) - (b?.EventID || 0);
  })[0];
}

function cleanOccupation(details) {
  let text = String(details || '').trim().replace(/\s+/g, ' ');
  if (!text) return '';

  text = text
    .replace(/^marriage registration\s*:\s*/i, '')
    .replace(/^occupation listed as\s*/i, '')
    .replace(/^rank or profession\s*-\s*/i, '')
    .replace(/^profession\s*-\s*/i, '')
    .replace(/^occupation\s*[:\-]\s*/i, '');

  const genericPrefix = text.match(/^([A-Za-z ]{1,28})\s*-\s*(.+)$/);
  if (genericPrefix && /\b(occupation|profession|trade|rank|job)\b/i.test(genericPrefix[1])) {
    text = genericPrefix[2].trim();
  }

  return text.split(/[.\n]/)[0].trim().slice(0, 80);
}

function pickBestOccupation(events) {
  if (!events?.length) return '';
  const candidates = events
    .map(event => ({ text: cleanOccupation(event?.Details), event }))
    .filter(candidate => candidate.text);
  if (!candidates.length) return '';

  candidates.sort((a, b) => {
    const qualityDiff = compareLexicographicScores(
      [
        Number(!/\b(marriage registration|occupation listed as)\b/i.test(a.text)),
        Number(a.text.length >= 2 && a.text.length <= 60),
        Number(!/[;:]/.test(a.text))
      ],
      [
        Number(!/\b(marriage registration|occupation listed as)\b/i.test(b.text)),
        Number(b.text.length >= 2 && b.text.length <= 60),
        Number(!/[;:]/.test(b.text))
      ]
    );
    if (qualityDiff) return qualityDiff;
    if (a.text.length !== b.text.length) return a.text.length - b.text.length;
    return (a.event?.EventID || 0) - (b.event?.EventID || 0);
  });

  return candidates[0].text;
}

function formatDisplayName(name) {
  if (!name) return '';
  const display = [name.Prefix, name.Given, name.Surname, name.Suffix]
    .map(part => (part || '').trim())
    .filter(Boolean)
    .join(' ');
  return display || (name.Nickname || '').trim();
}

function pickPreferredNameRow(rows) {
  if (!rows?.length) return null;
  return [...rows].sort((a, b) => {
    const scoreDiff = compareLexicographicScores(
      [
        Number(!!a?.IsPrimary),
        Number(!!formatDisplayName(a)),
        Number(!!String(a?.Surname || '').trim()),
        Number(!!String(a?.Given || '').trim()),
        Number(!!a?.BirthYear),
        Number(!!a?.DeathYear),
        Number(!!String(a?.Nickname || '').trim())
      ],
      [
        Number(!!b?.IsPrimary),
        Number(!!formatDisplayName(b)),
        Number(!!String(b?.Surname || '').trim()),
        Number(!!String(b?.Given || '').trim()),
        Number(!!b?.BirthYear),
        Number(!!b?.DeathYear),
        Number(!!String(b?.Nickname || '').trim())
      ]
    );
    if (scoreDiff) return scoreDiff;
    return (a?.RowNum || 0) - (b?.RowNum || 0);
  })[0];
}

function compareFamilyPriority(a, b) {
  return compareLexicographicScores(
    [
      a.children.length,
      rmDateSpecificity(a.marriage?.Date),
      rmSortValue(a.marriage?.SortDate, a.marriage?.Date),
      Number(!!a.marriage?.PlaceID),
      -a.FamilyID
    ],
    [
      b.children.length,
      rmDateSpecificity(b.marriage?.Date),
      rmSortValue(b.marriage?.SortDate, b.marriage?.Date),
      Number(!!b.marriage?.PlaceID),
      -b.FamilyID
    ]
  );
}

function buildPrimarySpouseMap(families) {
  const spouseByPerson = {};
  const rankedFamilies = families
    .filter(f => f.FatherID && f.MotherID)
    .sort(compareFamilyPriority);

  for (const family of rankedFamilies) {
    const a = family.FatherID;
    const b = family.MotherID;
    if (spouseByPerson[a] || spouseByPerson[b]) continue;
    spouseByPerson[a] = b;
    spouseByPerson[b] = a;
  }

  return spouseByPerson;
}

// "ABA - Aba Nigeria" → "Aba Nigeria". Keeps the place itself if no prefix.
function cleanPlace(name) {
  if (!name) return '';
  const m = name.match(/^[A-Z0-9]{1,8}\s*-\s*(.+)$/);
  return (m ? m[1] : name).trim();
}

function isImageExt(filename) {
  return /\.(jpe?g|png|webp|gif|heic|tiff?|svg|bmp|avif)$/i.test(filename || '');
}

// "*\Upload Apr 2026_media" → an absolute dir, resolved relative to the .rmtree path.
function resolveMediaDir(mediaPath, dbDir) {
  if (!mediaPath) return dbDir;
  const rel = mediaPath.replace(/^\*[\\/]/, '').replace(/\\/g, '/');
  if (path.isAbsolute(rel)) return rel;
  return path.join(dbDir, rel);
}

function openDb(rmPath) {
  const db = new Database(rmPath, { readonly: true, fileMustExist: true });
  // RM uses a custom RMNOCASE collation; stub with a case-insensitive compare
  // so queries don't fail if they happen to use it.
  try {
    db.function('RMNOCASE', (a, b) => {
      const x = (a || '').toLowerCase(), y = (b || '').toLowerCase();
      return x < y ? -1 : x > y ? 1 : 0;
    });
  } catch { /* already registered */ }
  return db;
}

// Load the skeleton (people, names, events, places, family links) — everything
// we need to build person records except media.
function loadRmSkeleton(db) {
  const people = db.prepare(`
    SELECT PersonID, Sex, Living, IsPrivate, Note FROM PersonTable
  `).all();

  const nameRows = db.prepare(`
    SELECT rowid AS RowNum, OwnerID, Given, Surname, Prefix, Suffix, Nickname, BirthYear, DeathYear, IsPrimary
    FROM NameTable
    ORDER BY OwnerID, IsPrimary DESC, RowNum
  `).all();
  const namesByPerson = {};
  const nameByPerson = {};
  for (const n of nameRows) {
    (namesByPerson[n.OwnerID] = namesByPerson[n.OwnerID] || []).push(n);
  }
  for (const [personId, rows] of Object.entries(namesByPerson)) {
    nameByPerson[personId] = pickPreferredNameRow(rows);
  }

  const eventRows = db.prepare(`
    SELECT EventID, EventType, OwnerID, Date, SortDate, PlaceID, Details
    FROM EventTable
    WHERE OwnerType = ${OWNER.PERSON}
      AND EventType IN (${FACT.BIRTH}, ${FACT.DEATH}, ${FACT.OCCUPATION})
  `).all();
  const familyEventRows = db.prepare(`
    SELECT EventID, EventType, OwnerID, Date, SortDate, PlaceID, Details
    FROM EventTable
    WHERE OwnerType = ${OWNER.FAMILY}
      AND EventType = ${FACT.MARRIAGE}
  `).all();
  const eventsByPerson = {};
  for (const e of eventRows) {
    const slot = eventsByPerson[e.OwnerID] = eventsByPerson[e.OwnerID] || { births: [], deaths: [], occupations: [] };
    if (e.EventType === FACT.BIRTH) slot.births.push(e);
    else if (e.EventType === FACT.DEATH) slot.deaths.push(e);
    else if (e.EventType === FACT.OCCUPATION) slot.occupations.push(e);
  }
  const marriageEventsByFamily = {};
  for (const e of familyEventRows) {
    (marriageEventsByFamily[e.OwnerID] = marriageEventsByFamily[e.OwnerID] || []).push(e);
  }

  const places = {};
  for (const p of db.prepare('SELECT PlaceID, Name FROM PlaceTable').all()) {
    places[p.PlaceID] = cleanPlace(p.Name);
  }

  // FamilyTable + ChildTable → parent/child/spouse maps
  const families = db.prepare('SELECT FamilyID, FatherID, MotherID FROM FamilyTable').all();
  const familyByID = {};
  for (const f of families) {
    familyByID[f.FamilyID] = {
      ...f,
      children: [],
      marriage: pickBestLifeEvent(marriageEventsByFamily[f.FamilyID], { preferLatest: true })
    };
  }

  const childRows = db.prepare('SELECT ChildID, FamilyID FROM ChildTable').all();
  const parentsByChild = {};
  const childrenByParent = {};
  for (const c of childRows) {
    const f = familyByID[c.FamilyID];
    if (!f) continue;
    if (!f.children.includes(c.ChildID)) f.children.push(c.ChildID);
    const pars = [];
    if (f.FatherID) pars.push(f.FatherID);
    if (f.MotherID) pars.push(f.MotherID);
    if (pars.length) {
      const existingParents = parentsByChild[c.ChildID] = parentsByChild[c.ChildID] || new Set();
      for (const parentId of pars) existingParents.add(parentId);
    }
    for (const par of pars) {
      const existingChildren = childrenByParent[par] = childrenByParent[par] || new Set();
      existingChildren.add(c.ChildID);
    }
  }

  const spouseByPerson = buildPrimarySpouseMap(Object.values(familyByID));
  for (const [childId, set] of Object.entries(parentsByChild)) {
    parentsByChild[childId] = [...set];
  }
  for (const [parentId, set] of Object.entries(childrenByParent)) {
    childrenByParent[parentId] = [...set];
  }

  return { people, nameByPerson, namesByPerson, eventsByPerson, places, parentsByChild, childrenByParent, spouseByPerson };
}

// Shape the raw rows into our canonical people object (same fields as
// generate.js produces).
function buildPeople(skeleton) {
  const {
    people, nameByPerson, namesByPerson, eventsByPerson, places,
    parentsByChild, childrenByParent, spouseByPerson
  } = skeleton;

  const ourId = rmId => 'rm' + rmId;
  const out = {};

  for (const p of people) {
    const id = ourId(p.PersonID);
    const name = nameByPerson[p.PersonID] || pickPreferredNameRow(namesByPerson[p.PersonID] || []);
    const displayName = formatDisplayName(name);

    const ev = eventsByPerson[p.PersonID] || {};
    const birthEvent = pickBestLifeEvent(ev.births, { preferLatest: false });
    const deathEvent = pickBestLifeEvent(ev.deaths, { preferLatest: true });
    const birthYear = parseRmYear(birthEvent?.Date) ?? (name?.BirthYear || null);
    const deathYear = p.Living === 1
      ? null
      : (parseRmYear(deathEvent?.Date) ?? (name?.DeathYear || null));
    const birthPlace = birthEvent?.PlaceID ? places[birthEvent.PlaceID] : '';
    const deathPlace = deathEvent?.PlaceID ? places[deathEvent.PlaceID] : '';

    const role = pickBestOccupation(ev.occupations);

    const sex = p.Sex === 0 ? 'M' : p.Sex === 1 ? 'F' : null;
    const parents = (parentsByChild[p.PersonID] || []).map(ourId);
    const children = (childrenByParent[p.PersonID] || []).map(ourId);
    const spouse = spouseByPerson[p.PersonID] ? ourId(spouseByPerson[p.PersonID]) : null;

    out[id] = {
      id,
      name: displayName || 'Unknown',
      sex,
      birth: birthYear || null,
      death: deathYear || null,
      gen: 1, // recomputed after merge
      role,
      place: birthPlace || deathPlace || '',
      color: colorForId(id),
      bio: '',
      narrative: (p.Note || '').trim(),
      parents,
      spouse,
      children
    };
  }

  return out;
}

// Simple most-common-surname heuristic to pick the family name.
function inferSurname(nameByPerson) {
  const counts = {};
  for (const n of Object.values(nameByPerson)) {
    const s = (n.Surname || '').trim();
    if (s) counts[s] = (counts[s] || 0) + 1;
  }
  const sorted = Object.entries(counts).sort((a, b) => b[1] - a[1]);
  return sorted[0]?.[0] || 'Family';
}

// Load media + compute link set per person. Includes event-linked media
// (OwnerType=2) cascaded to the event's owner person.
function loadRmMedia(db) {
  const mediaByID = {};
  for (const m of db.prepare(`
    SELECT MediaID, MediaType, MediaPath, MediaFile, Caption, Description
    FROM MultimediaTable
  `).all()) {
    mediaByID[m.MediaID] = m;
  }

  const linksByPerson = {};
  const pushLink = (personId, link) => {
    (linksByPerson[personId] = linksByPerson[personId] || []).push(link);
  };

  const direct = db.prepare(`
    SELECT OwnerID, MediaID, IsPrimary, SortOrder
    FROM MediaLinkTable WHERE OwnerType = ${OWNER.PERSON}
    ORDER BY IsPrimary DESC, SortOrder
  `).all();
  for (const l of direct) {
    pushLink(l.OwnerID, { mediaID: l.MediaID, isPrimary: !!l.IsPrimary, viaEvent: false });
  }

  const viaEvent = db.prepare(`
    SELECT ml.MediaID, ml.IsPrimary, ml.SortOrder, ev.OwnerID AS personID, ev.EventType
    FROM MediaLinkTable ml
    JOIN EventTable ev ON ml.OwnerID = ev.EventID
    WHERE ml.OwnerType = ${OWNER.EVENT} AND ev.OwnerType = ${OWNER.PERSON}
    ORDER BY ml.SortOrder
  `).all();
  for (const l of viaEvent) {
    pushLink(l.personID, { mediaID: l.MediaID, isPrimary: false, viaEvent: true });
  }

  return { mediaByID, linksByPerson };
}

// Copy the media files for one person into media/<ourId>/, bucketing
// into portrait / photos / documents.
// Returns { portrait, photos, documents, missing } counts.
function copyPersonMedia({ rmPersonId, ourId, links, mediaByID, dbDir, outRoot }) {
  const stats = { portrait: 0, photos: 0, documents: 0, missing: 0 };
  const destPersonDir = path.join(outRoot, 'media', ourId);
  const destPhotosDir = path.join(destPersonDir, 'photos');
  const destDocsDir = path.join(destPersonDir, 'documents');

  let portraitAssigned = false;
  // Ensure primary-direct links process first (so one becomes the portrait).
  const ordered = [...links].sort((a, b) =>
    (b.isPrimary - a.isPrimary) || (a.viaEvent - b.viaEvent)
  );

  const seenFilenames = { photos: new Set(), documents: new Set() };

  for (const link of ordered) {
    const media = mediaByID[link.mediaID];
    if (!media || !media.MediaFile) continue;

    const dir = resolveMediaDir(media.MediaPath, dbDir);
    const src = path.join(dir, media.MediaFile);
    if (!fs.existsSync(src)) { stats.missing++; continue; }

    const isImg = isImageExt(media.MediaFile);
    const ext = path.extname(media.MediaFile).toLowerCase();

    // Portrait: first image that's a primary direct link to this person
    if (!portraitAssigned && isImg && link.isPrimary && !link.viaEvent) {
      fs.mkdirSync(destPersonDir, { recursive: true });
      // Remove any prior portrait.*
      for (const n of fs.readdirSync(destPersonDir)) {
        if (/^portrait\./i.test(n)) {
          try { fs.unlinkSync(path.join(destPersonDir, n)); } catch {}
        }
      }
      fs.copyFileSync(src, path.join(destPersonDir, 'portrait' + ext));
      stats.portrait++;
      portraitAssigned = true;
      continue;
    }

    const destDir = isImg ? destPhotosDir : destDocsDir;
    const bucketKey = isImg ? 'photos' : 'documents';
    fs.mkdirSync(destDir, { recursive: true });

    let base = path.basename(media.MediaFile).replace(/[^A-Za-z0-9._ \-()]/g, '_');
    if (seenFilenames[bucketKey].has(base)) continue; // same source linked twice to same person — skip
    let finalName = base;
    let n = 1;
    while (fs.existsSync(path.join(destDir, finalName))) {
      const exExt = path.extname(base);
      const stem = base.slice(0, base.length - exExt.length);
      finalName = `${stem}-${n++}${exExt}`;
    }
    fs.copyFileSync(src, path.join(destDir, finalName));
    seenFilenames[bucketKey].add(base);
    if (isImg) stats.photos++; else stats.documents++;
  }

  return stats;
}

module.exports = {
  FACT, OWNER, PALETTE,
  openDb,
  loadRmSkeleton, loadRmMedia,
  buildPeople, inferSurname,
  parseRmYear, cleanPlace, resolveMediaDir, isImageExt, colorForId,
  copyPersonMedia
};
