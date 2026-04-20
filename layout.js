// Layout engine — computes x/y positions for every person in the tree.
// Generation = y axis (top = oldest). Within each generation, we cluster
// by family unit and place spouses side-by-side.

window.computeLayout = function computeLayout(people, opts = {}) {
  const NODE_W = opts.nodeW || 160;
  const NODE_H = opts.nodeH || 200;
  const GAP_X = opts.gapX || 40;
  const GAP_Y = opts.gapY || 120;
  const COUPLE_GAP = opts.coupleGap || 12;
  const ORIENTATION = opts.orientation === 'horizontal' ? 'horizontal' : 'vertical';
  const IS_HORIZONTAL = ORIENTATION === 'horizontal';
  const NODE_PRIMARY = IS_HORIZONTAL ? NODE_W : NODE_H;
  const NODE_SECONDARY = IS_HORIZONTAL ? NODE_H : NODE_W;
  const GENERATION_GAP = GAP_Y;
  const SIBLING_GAP = GAP_X;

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
  const breadthOf = {};
  function unitBreadth(u) {
    const selfBreadth = u.members.length * NODE_SECONDARY + (u.members.length - 1) * COUPLE_GAP;
    if (!u.children.length) {
      breadthOf[u.id] = selfBreadth;
      return selfBreadth;
    }
    const childBreadth = u.children.reduce((s, cid) => s + unitBreadth(unitById[cid]), 0) +
      (u.children.length - 1) * SIBLING_GAP;
    const breadth = Math.max(selfBreadth, childBreadth);
    breadthOf[u.id] = breadth;
    return breadth;
  }

  // Top roots = units with no parentUnit
  const roots = units.filter(u => !u.parentUnit);
  let cursor = 0;
  const rootPositions = [];
  roots.forEach(r => {
    const breadth = unitBreadth(r);
    rootPositions.push({ root: r, cross: cursor, breadth });
    cursor += breadth + SIBLING_GAP * 2;
  });

  const pos = {}; // personId -> {x, y}

  function setSecondary(mid, value) {
    if (IS_HORIZONTAL) pos[mid].y = value;
    else pos[mid].x = value;
  }

  function secondaryStart(mid) {
    return IS_HORIZONTAL ? pos[mid].y : pos[mid].x;
  }

  function unitCenter(u) {
    return (
      secondaryStart(u.members[0]) +
      secondaryStart(u.members[u.members.length - 1]) +
      NODE_SECONDARY
    ) / 2;
  }

  function place(u, crossStart) {
    const breadth = breadthOf[u.id];
    const selfBreadth = u.members.length * NODE_SECONDARY + (u.members.length - 1) * COUPLE_GAP;
    const primary = (u.gen - 1) * (NODE_PRIMARY + GENERATION_GAP);

    // Place children first
    let childCursor = crossStart;
    if (u.children.length) {
      const childTotalBreadth = u.children.reduce((s, cid) => s + breadthOf[cid], 0) +
        (u.children.length - 1) * SIBLING_GAP;
      childCursor = crossStart + (breadth - childTotalBreadth) / 2;
      u.children.forEach(cid => {
        place(unitById[cid], childCursor);
        childCursor += breadthOf[cid] + SIBLING_GAP;
      });
    }

    // Place self centered within its subtree breadth.
    const selfCross = crossStart + (breadth - selfBreadth) / 2;
    u.members.forEach((mid, i) => {
      const secondary = selfCross + i * (NODE_SECONDARY + COUPLE_GAP);
      pos[mid] = {
        x: IS_HORIZONTAL ? primary : secondary,
        y: IS_HORIZONTAL ? secondary : primary,
        unitId: u.id,
        coupleIndex: i,
        coupleSize: u.members.length
      };
    });

    // After children are placed, re-center this unit on their midpoint.
    if (u.children.length) {
      const firstChild = unitById[u.children[0]];
      const lastChild = unitById[u.children[u.children.length - 1]];
      const firstChildCenter = unitCenter(firstChild);
      const lastChildCenter = unitCenter(lastChild);
      const midChildren = (firstChildCenter + lastChildCenter) / 2;
      const newSelfCross = midChildren - selfBreadth / 2;
      u.members.forEach((mid, i) => {
        setSecondary(mid, newSelfCross + i * (NODE_SECONDARY + COUPLE_GAP));
      });
    }
  }

  rootPositions.forEach(({ root, cross }) => place(root, cross));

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

  const bounds = {
    width: (maxX - minX) + MARGIN * 2,
    height: (maxY - minY) + MARGIN * 2
  };

  return {
    positions: pos,
    units: unitById,
    unitOf,
    bounds,
    nodeW: NODE_W,
    nodeH: NODE_H,
    orientation: ORIENTATION
  };
};
