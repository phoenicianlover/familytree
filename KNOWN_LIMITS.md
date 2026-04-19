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

### Occupation / role is often verbose
The importer takes the first `OCCU` event (GEDCOM) or first occupation
row in `EventTable` (RootsMagic) and trims to the first sentence, capped
at 80 chars. RootsMagic entries often look like
`"Marriage registration : Rank or Profession - Mariner"` — technically
a fact about a marriage record that mentions an occupation, not a clean
occupation field.

- **Workaround:** inline-edit the `role` field to clean up.
- **Possible fix:** ship a small cleanup pass that strips common prefixes
  (`"Marriage registration : "`, `"Occupation listed as "`, etc.) and
  picks the shortest candidate from multiple occupation events.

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

### Spouse references can be asymmetric
`enforceBidirectional` in `lib/family-store.js:221-240` propagates
parent↔child both ways but only patches spouse references in one
direction. On the Touesnard RootsMagic import, 44 couples have both
members pointing at parents already in the tree, and 13 spouse-refs
are asymmetric (`A.spouse = B` but `B.spouse ≠ A`). The layout mostly
papers over this via its unit-formation heuristic; the remaining
artifact is that a few couples attach to the "wrong" ancestor side.

- **Why skipped:** hard to fix cleanly without deciding how to handle
  multi-marriages (a person can validly have two primary spouses across
  their lifetime). Our data model stores one.
- **Possible fix:** extend the person record to store a spouses array
  (ordered by marriage year). Keep `person.spouse` as a derived
  shortcut to the most recent for back-compat. Layout would pick the
  spouse that produces the cleanest visual — typically the one with
  shared children in the tree.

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
