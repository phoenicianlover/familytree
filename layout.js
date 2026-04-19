// Layout engine — computes x/y positions for every person in the tree.
// Generation = y axis (top = oldest). Within each generation, we cluster
// by family unit and place spouses side-by-side.

window.computeLayout = function computeLayout(people, opts = {}) {
  const NODE_W = opts.nodeW || 160;
  const NODE_H = opts.nodeH || 200;
  const GAP_X = opts.gapX || 40;
  const GAP_Y = opts.gapY || 120;
  const COUPLE_GAP = opts.coupleGap || 12;

  // Group by generation
  const byGen = {};
  Object.values(people).forEach(p => {
    (byGen[p.gen] = byGen[p.gen] || []).push(p);
  });
  const gens = Object.keys(byGen).map(Number).sort((a, b) => a - b);

  // Build couple units. A "unit" is either a single person or a married pair.
  // We display units rather than individuals when arranging horizontally.
  const units = []; // {id, members: [id, ...], parentUnit, children: [unitId]}
  const unitOf = {}; // personId -> unitId

  gens.forEach(g => {
    const placed = new Set();
    byGen[g].forEach(p => {
      if (placed.has(p.id)) return;
      const spouse = p.spouse ? people[p.spouse] : null;
      if (spouse && spouse.gen === g && !placed.has(spouse.id)) {
        // Put blood relative on the side of their parents; spouse-in outside.
        // Heuristic: the one with parents in the tree is the "blood" side.
        const pIsBlood = p.parents && p.parents.length > 0;
        const sIsBlood = spouse.parents && spouse.parents.length > 0;
        let members;
        if (pIsBlood && !sIsBlood) members = [spouse.id, p.id];
        else members = [p.id, spouse.id];
        const unit = { id: `u${units.length}`, gen: g, members, children: [] };
        units.push(unit);
        members.forEach(m => { unitOf[m] = unit.id; placed.add(m); });
      } else {
        const unit = { id: `u${units.length}`, gen: g, members: [p.id], children: [] };
        units.push(unit);
        unitOf[p.id] = unit.id;
        placed.add(p.id);
      }
    });
  });

  const unitById = Object.fromEntries(units.map(u => [u.id, u]));

  // Determine parent unit of each unit (the unit containing the blood parents)
  units.forEach(u => {
    // Find any member with parents
    for (const mid of u.members) {
      const m = people[mid];
      if (m.parents && m.parents.length) {
        const parentUnitId = unitOf[m.parents[0]];
        if (parentUnitId) {
          u.parentUnit = parentUnitId;
          unitById[parentUnitId].children.push(u.id);
          break;
        }
      }
    }
  });

  // Walker-ish tidy tree, but per-generation because spouses complicate things.
  // Approach: recursively compute subtree widths for top-generation units,
  // then assign x positions.
  const widthOf = {};
  function unitWidth(u) {
    const selfW = u.members.length * NODE_W + (u.members.length - 1) * COUPLE_GAP;
    if (!u.children.length) { widthOf[u.id] = selfW; return selfW; }
    const childW = u.children.reduce((s, cid) => s + unitWidth(unitById[cid]), 0) +
                   (u.children.length - 1) * GAP_X;
    const w = Math.max(selfW, childW);
    widthOf[u.id] = w;
    return w;
  }

  // Top roots = units with no parentUnit
  const roots = units.filter(u => !u.parentUnit);
  let cursor = 0;
  const rootPositions = [];
  roots.forEach(r => {
    const w = unitWidth(r);
    rootPositions.push({ root: r, x: cursor, w });
    cursor += w + GAP_X * 2;
  });

  const pos = {}; // personId -> {x, y}

  function place(u, leftX) {
    const w = widthOf[u.id];
    const selfW = u.members.length * NODE_W + (u.members.length - 1) * COUPLE_GAP;

    // Place children first
    let childCursor = leftX;
    if (u.children.length) {
      const childTotalW = u.children.reduce((s, cid) => s + widthOf[cid], 0) +
                          (u.children.length - 1) * GAP_X;
      childCursor = leftX + (w - childTotalW) / 2;
      u.children.forEach(cid => {
        place(unitById[cid], childCursor);
        childCursor += widthOf[cid] + GAP_X;
      });
    }

    // Place self — centered over children if any, otherwise centered in w
    const selfLeft = leftX + (w - selfW) / 2;
    const y = (u.gen - 1) * (NODE_H + GAP_Y);
    u.members.forEach((mid, i) => {
      pos[mid] = {
        x: selfLeft + i * (NODE_W + COUPLE_GAP),
        y,
        unitId: u.id,
        coupleIndex: i,
        coupleSize: u.members.length
      };
    });
    // After children placed, re-center self above children midpoint
    if (u.children.length) {
      const firstChild = unitById[u.children[0]];
      const lastChild = unitById[u.children[u.children.length - 1]];
      const firstChildCenter = (pos[firstChild.members[0]].x +
                                pos[firstChild.members[firstChild.members.length - 1]].x + NODE_W) / 2;
      const lastChildCenter = (pos[lastChild.members[0]].x +
                               pos[lastChild.members[lastChild.members.length - 1]].x + NODE_W) / 2;
      const midChildren = (firstChildCenter + lastChildCenter) / 2;
      const newSelfLeft = midChildren - selfW / 2;
      u.members.forEach((mid, i) => {
        pos[mid].x = newSelfLeft + i * (NODE_W + COUPLE_GAP);
      });
    }
  }

  rootPositions.forEach(({ root, x }) => place(root, x));

  // Compute bounds
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  Object.values(pos).forEach(p => {
    minX = Math.min(minX, p.x);
    maxX = Math.max(maxX, p.x + NODE_W);
    minY = Math.min(minY, p.y);
    maxY = Math.max(maxY, p.y + NODE_H);
  });

  // Normalize to 0-origin + margin
  const MARGIN = 80;
  Object.keys(pos).forEach(id => {
    pos[id].x = pos[id].x - minX + MARGIN;
    pos[id].y = pos[id].y - minY + MARGIN;
  });

  return {
    positions: pos,
    units: unitById,
    unitOf,
    bounds: {
      width: (maxX - minX) + MARGIN * 2,
      height: (maxY - minY) + MARGIN * 2
    },
    nodeW: NODE_W,
    nodeH: NODE_H
  };
};
