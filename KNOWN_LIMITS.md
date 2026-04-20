# Known limits

Tracking the trade-offs and rough edges that are intentional vs. future
work. Not blockers — things to fix or live with.

## Import (GEDCOM and RootsMagic)

### "Living" filter can overcount
People without a death year show up under `Living` even when they were
clearly born too long ago to still be alive. Our data model treats
`death == null` as "still living"; a blank death year looks the same.

- **Source:** genealogical data frequently records a birth year but no
  death year (the person is known to be deceased but the date was never
  transcribed). Neither GEDCOM `DEAT` nor RootsMagic `EventTable` fills
  this in.
- **Workaround:** edit individuals via the side panel — click the death
  field and type the year.
- **Possible fix (not yet done):** heuristic that flags anyone born
  before `currentYear − 110` as deceased-with-unknown-date. Adds a
  `deceasedUnknownDate: true` flag, renders as "—" instead of "Living",
  keeps `death: null` so the timeline still dims them at birth.

### Occupation / role is still noisy
The importer now prefers the shortest cleaned occupation candidate across
multiple RootsMagic occupation rows, stripping common wrappers such as
`"Marriage registration : Rank or Profession - "`. That helps a lot, but
some datasets still encode occupations inside long free-text facts, so
the imported `role` can remain rough.

- **Workaround:** inline-edit the `role` field to clean up.
- **Possible fix:** add a small genealogy-specific dictionary of prefixes
  and suffixes to strip (`"listed as"`, record-book labels, witness
  notes), and preserve the raw occupation facts separately for review.

### Large portraits render dark in a small circle
The node portrait is a 96 px circle with `object-fit: cover`. When the
source image is a very high-resolution, dim historical photograph
(5000×3600+ with a dark subject on a dark studio background), the
cropped circle ends up nearly black.

- **Workaround:** open the side panel — the larger panel portrait shows
  much more of the image.
- **Possible fix:** generate a `portrait-thumb.jpg` at 512 px during
  import, serve that to node circles and keep the original for the
  panel + any future full-screen view. Much better network behavior too
  (currently loading 1–2 MB per visible portrait).

### What isn't imported yet
Out of scope for the first pass of each importer:

- **Sources & citations** — the `SourceTable`/`CitationTable` and their
  GEDCOM equivalents. Rich data, but our data model doesn't have a
  surface to render them yet.
- **Shared events** — events that link to multiple people (RM
  `WitnessTable`) are dropped beyond the primary owner.
- **Alternate names** — only the primary name is imported. Nicknames,
  married names, and maiden names are discarded.
- **Custom fact types** — anything outside the standard BIRT/DEAT/
  OCCU/MARR set.
- **GEDCOM `OBJE` media references** — our generator reads `media/<id>/`
  from disk rather than chasing GEDCOM media pointers. RootsMagic
  import does chase the DB's media links properly.

## Site layout / rendering

### Couple / parent heuristic can leave "floating" branches
When both members of a couple have parents in the dataset, the layout
only connects the couple to *one* set of parents (picked by a blood-
side heuristic). The other set's lineage still renders in the tree but
without an incoming edge to that couple, so it can look disconnected.
This is intentional — the alternative is tangled cross-family lines.

### Large trees pan horizontally very far
With 587 people across 7 generations, the "fit to view" zoom collapses
to ~1%. Users need to pan around. The tree itself is structurally fine;
this is a UX limitation we'd solve with navigation tools (mini-map,
search-to-pan, generation filter buttons — the filters already help).

### 3 GB+ of local media on a full import
A RootsMagic archive with many person-linked photographs inflates when
copied because the same source image often links to multiple people
(e.g. a wedding photo linked to both spouses). Each person ends up with
their own copy. Thumbnails (see portrait note above) would also help
here.

## Infrastructure

### Sessions vs. users
- Sessions live in `sessions.db` (SQLite, persisted across restarts).
- User accounts live in `users.json` (plain file, bcrypt hashes).
- Both are gitignored so private data doesn't leak into commits.
- No role system yet — every logged-in user has full edit rights.

### First-run default palette
New visitors default to `ink` when their OS is in dark mode, else `sage`.
Palette persists in `localStorage` under `ft_palette`. No sync across
devices.

## Queued for later

Skipped in recent fixes because the visual impact was small relative to
the fix I was shipping. Listed here so they don't get forgotten.

### Multi-marriages are still flattened
The store now normalizes spouse links to a mutual pair only, and the
RootsMagic importer picks a single "strongest" family per person
(prioritizing shared children, then marriage detail). That removes the
old asymmetric-spouse bug, but the underlying limitation remains: a
person can still only have one rendered spouse in the current model.

- **Why skipped:** the UI, layout, and graph code all assume a single
  `person.spouse` shortcut.
- **Possible fix:** extend the person record to store a `spouses` array
  (ordered by marriage year). Keep `person.spouse` as a derived
  back-compat field and let layout choose the spouse that best fits the
  currently visible branch.

### No defensive non-overlap pass in `layout.js`
Post-layout there's no final pass that walks each generation row
left-to-right and forces minimum horizontal separation. After the
generation fix that shipped, there are no visible collisions on the
Touesnard tree, but pathological families (sibling set with wildly
different subtree widths) could still overlap.

- **Why skipped:** not currently visible, and the algorithm would need
  care to preserve the visually-nice centering that `place()` already
  does.
- **Possible fix:** after `place()`, for each generation `g` compute
  its positioned nodes, sort by x, and bump each one right by the
  minimum gap it's violating with its predecessor. Cascade downward so
  children stay under parents.

### Three near-duplicate imported people
The Touesnard import produced three `(name, parents)` tuples that look
like the same person entered twice:
  - `rm186` / `rm264` — both "Marguerite Landry"
  - `rm380` / `rm382` — both "Joseph Jamin"
  - `rm540` / `rm541` — both "Pierre Levant"

- **Why skipped:** no visible rendering problem — each is just an
  extra leaf in a corner of the tree.
- **Possible fix:** a dedupe pass in `lib/rootsmagic-import.js` that
  detects exact `(surname, given, parent-id-set)` matches and merges.
  Safer as opt-in (`--dedupe`) so we don't silently drop records.

### `toRoman` for gens ≥ 9
Fixed in the generation commit — was hardcoded up to VIII, now handles
any integer up to 3999. Noting here for completeness.
