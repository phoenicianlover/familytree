// TreeCanvas — renders the tree with pan/zoom, nodes, and organic connecting lines.

const { useRef, useState, useEffect, useMemo, useCallback } = React;

// Deterministic pick from the admin-uploaded default portraits for the
// person's sex. Returns null if no sex is recorded or no defaults exist.
function pickDefaultPortrait(person, defaults) {
  if (!person || !defaults) return null;
  const key = person.sex === 'M' ? 'male' : person.sex === 'F' ? 'female' : null;
  if (!key) return null;
  const list = defaults[key] || [];
  if (!list.length) return null;
  let h = 0;
  for (let i = 0; i < person.id.length; i++) h = (h * 31 + person.id.charCodeAt(i)) >>> 0;
  return list[h % list.length].path;
}

function PersonNode({ person, pos, nodeW, nodeH, onClick, dimmed, highlighted, hidden, year, showPhoto, defaults }) {
  const isLiving = person.death == null;
  const isAlive = year >= person.birth && (person.death == null || year <= person.death);
  const isBorn = year >= person.birth;
  const opacity = hidden ? 0 : (dimmed ? 0.22 : (isBorn ? 1 : 0.18));
  const inactive = !isAlive;

  return (
    <div
      className={`node ${highlighted ? 'highlighted' : ''} ${inactive ? 'inactive' : ''}`}
      style={{
        position: 'absolute',
        left: pos.x,
        top: pos.y,
        width: nodeW,
        height: nodeH,
        opacity,
        pointerEvents: hidden ? 'none' : 'auto',
        transition: 'opacity 600ms ease, transform 600ms ease, box-shadow 300ms ease'
      }}
      onClick={() => onClick(person.id)}
    >
      <div className="node-portrait" style={{ background: person.color + '22', borderColor: person.color + '66' }}>
        {(() => {
          if (person.photo) {
            return <img className="node-real-photo" src={person.photo} alt={person.name} loading="lazy" />;
          }
          const fallback = pickDefaultPortrait(person, defaults);
          if (fallback) {
            return <img className="node-real-photo node-default-photo" src={fallback} alt="" loading="lazy" />;
          }
          return showPhoto && (person.id.charCodeAt(1) % 2 === 0)
            ? <PhotoPlaceholder color={person.color} initials={person.initials} />
            : <Monogram color={person.color} initials={person.initials} />;
        })()}
        {!isLiving && <div className="deceased-mark" title={`${person.birth}–${person.death}`} />}
      </div>
      <div className="node-name" title={person.name}>{person.name}</div>
      <div className="node-dates">{person.birth}{person.death ? `–${person.death}` : '–'}</div>
      <div className="node-role" title={person.role}>{person.role}</div>
    </div>
  );
}

function Monogram({ color, initials }) {
  return (
    <div className="monogram" style={{ color }}>
      <span>{initials}</span>
    </div>
  );
}

function PhotoPlaceholder({ color, initials }) {
  // A placeholder "portrait" — soft gradient + initials overlay, looking like a sepia photo.
  return (
    <div className="photo-placeholder" style={{
      background: `radial-gradient(ellipse at 50% 35%, ${color}55, ${color}88 50%, ${color}33 100%)`
    }}>
      <svg viewBox="0 0 80 80" width="100%" height="100%" style={{position:'absolute',inset:0}}>
        <defs>
          <filter id="grain"><feTurbulence baseFrequency="0.9" numOctaves="2" /><feColorMatrix values="0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 0.06 0"/></filter>
        </defs>
        <ellipse cx="40" cy="32" rx="14" ry="16" fill={color} opacity="0.55"/>
        <path d={`M 14 80 Q 14 56 40 54 Q 66 56 66 80 Z`} fill={color} opacity="0.55"/>
        <rect width="80" height="80" filter="url(#grain)"/>
      </svg>
      <div className="photo-initials">{initials}</div>
    </div>
  );
}

function Connections({ layout, people, visibleIds, highlightedIds, year }) {
  const { positions, units, nodeW, nodeH } = layout;
  const lines = [];

  // Couple connector (thin horizontal line between spouses)
  Object.values(units).forEach(u => {
    if (u.members.length === 2) {
      const [a, b] = u.members;
      if (!visibleIds.has(a) || !visibleIds.has(b)) return;
      const pa = positions[a], pb = positions[b];
      const x1 = pa.x + nodeW, x2 = pb.x;
      const y = pa.y + nodeH * 0.28;
      lines.push(
        <g key={`couple-${u.id}`} className="couple-line">
          <line x1={x1} y1={y} x2={x2} y2={y} />
          <circle cx={(x1 + x2) / 2} cy={y} r="3" />
        </g>
      );
    }
  });

  // Parent-child: shared horizontal "bus" with vertical stems. One path per
  // child (sharing the parent stem and bus segment) so highlighting a single
  // lineage still lights up just one line. Rounded stroke-linejoin in CSS
  // softens the right-angle corners without needing explicit arcs.
  Object.values(units).forEach(u => {
    if (!u.children.length) return;
    const firstMember = positions[u.members[0]];
    const lastMember = positions[u.members[u.members.length - 1]];
    const parentCX = (firstMember.x + lastMember.x + nodeW) / 2;
    const parentY = firstMember.y + nodeH;

    const childPoints = u.children.map(cid => {
      const cu = units[cid];
      const bloodMemberId = cu.members.find(m => {
        const mp = people[m];
        return mp.parents && mp.parents.length && mp.parents.some(pp => u.members.includes(pp));
      }) || cu.members[0];
      if (!visibleIds.has(bloodMemberId)) return null;
      const cp = positions[bloodMemberId];
      return {
        cid, bloodId: bloodMemberId,
        cx: cp.x + nodeW / 2,
        cy: cp.y
      };
    }).filter(Boolean);
    if (!childPoints.length) return;

    const childY = childPoints[0].cy;
    const busY = parentY + (childY - parentY) * 0.55;

    childPoints.forEach(cp => {
      const hot = highlightedIds.has(cp.bloodId) || u.members.some(m => highlightedIds.has(m));
      // Parent stem down to the bus, horizontal over, then vertical down to child.
      const d = `M ${parentCX} ${parentY} L ${parentCX} ${busY} L ${cp.cx} ${busY} L ${cp.cx} ${childY}`;
      lines.push(
        <g key={`line-${u.id}-${cp.cid}`} className={`branch-line ${hot ? 'hot' : ''}`}>
          <path d={d} />
        </g>
      );
    });

    // Tiny leaf at the parent-to-bus junction — a subtle botanical marker at
    // the crown of the bus, unique per family rather than per child.
    lines.push(
      <ellipse
        key={`leaf-${u.id}`}
        cx={parentCX}
        cy={busY}
        rx="2.5"
        ry="3.5"
        className="leaf-dot"
      />
    );
  });

  return (
    <svg
      className="connections"
      width={layout.bounds.width}
      height={layout.bounds.height}
      style={{ position: 'absolute', left: 0, top: 0, pointerEvents: 'none' }}
    >
      {lines}
    </svg>
  );
}

function TreeCanvas({ people, layout, year, filter, selectedId, searchQuery, onSelectPerson, showPhotos, defaults }) {
  const viewportRef = useRef(null);
  const [transform, setTransform] = useState({ x: 0, y: 0, scale: 0.75 });
  const [isDragging, setIsDragging] = useState(false);
  const dragRef = useRef({ startX: 0, startY: 0, ox: 0, oy: 0 });

  // Initial fit
  useEffect(() => {
    if (!viewportRef.current || !layout) return;
    const vw = viewportRef.current.clientWidth;
    const vh = viewportRef.current.clientHeight;
    const scale = Math.min(vw / layout.bounds.width, vh / layout.bounds.height, 1) * 0.95;
    setTransform({
      x: (vw - layout.bounds.width * scale) / 2,
      y: (vh - layout.bounds.height * scale) / 2,
      scale
    });
  }, [layout?.bounds.width, layout?.bounds.height]);

  // Pan
  const onMouseDown = e => {
    if (e.target.closest('.node')) return;
    setIsDragging(true);
    dragRef.current = { startX: e.clientX, startY: e.clientY, ox: transform.x, oy: transform.y };
  };
  useEffect(() => {
    if (!isDragging) return;
    const move = e => {
      const dx = e.clientX - dragRef.current.startX;
      const dy = e.clientY - dragRef.current.startY;
      setTransform(t => ({ ...t, x: dragRef.current.ox + dx, y: dragRef.current.oy + dy }));
    };
    const up = () => setIsDragging(false);
    window.addEventListener('mousemove', move);
    window.addEventListener('mouseup', up);
    return () => {
      window.removeEventListener('mousemove', move);
      window.removeEventListener('mouseup', up);
    };
  }, [isDragging]);

  // Zoom
  const onWheel = e => {
    e.preventDefault();
    const rect = viewportRef.current.getBoundingClientRect();
    const mx = e.clientX - rect.left;
    const my = e.clientY - rect.top;
    setTransform(t => {
      const delta = -e.deltaY * 0.0015;
      const newScale = Math.max(0.2, Math.min(2.5, t.scale * (1 + delta)));
      const ratio = newScale / t.scale;
      return {
        scale: newScale,
        x: mx - (mx - t.x) * ratio,
        y: my - (my - t.y) * ratio
      };
    });
  };

  useEffect(() => {
    const v = viewportRef.current;
    if (!v) return;
    v.addEventListener('wheel', onWheel, { passive: false });
    return () => v.removeEventListener('wheel', onWheel);
  }, []);

  // Center on selection
  useEffect(() => {
    if (!selectedId || !layout) return;
    const p = layout.positions[selectedId];
    if (!p) return;
    const v = viewportRef.current;
    if (!v) return;
    const vw = v.clientWidth;
    const vh = v.clientHeight;
    const targetScale = Math.max(0.8, transform.scale);
    const cx = p.x + layout.nodeW / 2;
    const cy = p.y + layout.nodeH / 2;
    setTransform({
      scale: targetScale,
      x: vw / 2 - cx * targetScale - 180, // offset for side panel
      y: vh / 2 - cy * targetScale
    });
  }, [selectedId]);

  // Visibility
  const visibleIds = useMemo(() => {
    const s = new Set();
    Object.values(people).forEach(p => {
      if (filter.generation !== 'all' && p.gen !== filter.generation) return;
      if (filter.living === 'living' && p.death != null) return;
      if (filter.living === 'deceased' && p.death == null) return;
      if (year < p.birth) return; // not yet born
      s.add(p.id);
    });
    return s;
  }, [people, filter, year]);

  // Highlighted (search)
  const highlightedIds = useMemo(() => {
    const s = new Set();
    if (!searchQuery.trim()) return s;
    const q = searchQuery.toLowerCase();
    Object.values(people).forEach(p => {
      if (p.name.toLowerCase().includes(q) || (p.role || '').toLowerCase().includes(q) || (p.place || '').toLowerCase().includes(q)) {
        s.add(p.id);
      }
    });
    return s;
  }, [people, searchQuery]);

  const dimmed = id => {
    if (highlightedIds.size > 0) return !highlightedIds.has(id);
    if (selectedId) return id !== selectedId && !isRelated(people, id, selectedId);
    return false;
  };

  return (
    <div
      ref={viewportRef}
      className={`tree-viewport ${isDragging ? 'dragging' : ''}`}
      onMouseDown={onMouseDown}
    >
      <div className="tree-world" style={{
        transform: `translate(${transform.x}px, ${transform.y}px) scale(${transform.scale})`,
        transformOrigin: '0 0',
        width: layout.bounds.width,
        height: layout.bounds.height,
        transition: isDragging ? 'none' : 'transform 800ms cubic-bezier(.2,.7,.2,1)'
      }}>
        <TreeBackground width={layout.bounds.width} height={layout.bounds.height} />
        <Connections layout={layout} people={people} visibleIds={visibleIds} highlightedIds={highlightedIds} year={year} />
        {Object.values(people).map(p => (
          <PersonNode
            key={p.id}
            person={p}
            pos={layout.positions[p.id]}
            nodeW={layout.nodeW}
            nodeH={layout.nodeH}
            onClick={onSelectPerson}
            dimmed={dimmed(p.id)}
            highlighted={highlightedIds.has(p.id) || selectedId === p.id}
            hidden={!visibleIds.has(p.id) && year >= p.birth ? true : false}
            year={year}
            showPhoto={showPhotos}
            defaults={defaults}
          />
        ))}
      </div>
      <ZoomControls transform={transform} setTransform={setTransform} viewportRef={viewportRef} layout={layout} />
    </div>
  );
}

function isRelated(people, a, b) {
  // BFS outward from b, up to 3 steps, checking parents/children/spouse
  const seen = new Set([b]);
  const queue = [[b, 0]];
  while (queue.length) {
    const [id, d] = queue.shift();
    if (id === a) return true;
    if (d >= 4) continue;
    const p = people[id];
    const neighbors = [...(p.parents || []), ...(p.children || []), p.spouse].filter(Boolean);
    neighbors.forEach(n => { if (!seen.has(n)) { seen.add(n); queue.push([n, d + 1]); } });
  }
  return false;
}

function TreeBackground({ width, height }) {
  // Subtle botanical decorations — faint leaf motifs in background.
  const leaves = [];
  const seed = 1;
  let rng = seed;
  const rand = () => { rng = (rng * 9301 + 49297) % 233280; return rng / 233280; };
  for (let i = 0; i < 40; i++) {
    const x = rand() * width;
    const y = rand() * height;
    const r = 10 + rand() * 30;
    const rot = rand() * 360;
    leaves.push(<ellipse key={i} cx={x} cy={y} rx={r} ry={r * 0.4} transform={`rotate(${rot} ${x} ${y})`} />);
  }
  return (
    <svg width={width} height={height} style={{ position: 'absolute', inset: 0, pointerEvents: 'none' }} className="tree-bg">
      {leaves}
    </svg>
  );
}

function ZoomControls({ transform, setTransform, viewportRef, layout }) {
  const zoom = delta => {
    const v = viewportRef.current;
    if (!v) return;
    const cx = v.clientWidth / 2;
    const cy = v.clientHeight / 2;
    setTransform(t => {
      const newScale = Math.max(0.2, Math.min(2.5, t.scale * (1 + delta)));
      const ratio = newScale / t.scale;
      return {
        scale: newScale,
        x: cx - (cx - t.x) * ratio,
        y: cy - (cy - t.y) * ratio
      };
    });
  };
  const fit = () => {
    const v = viewportRef.current;
    if (!v) return;
    const scale = Math.min(v.clientWidth / layout.bounds.width, v.clientHeight / layout.bounds.height) * 0.95;
    setTransform({
      x: (v.clientWidth - layout.bounds.width * scale) / 2,
      y: (v.clientHeight - layout.bounds.height * scale) / 2,
      scale
    });
  };
  return (
    <div className="zoom-controls">
      <button onClick={() => zoom(0.2)} aria-label="Zoom in">+</button>
      <button onClick={() => zoom(-0.2)} aria-label="Zoom out">−</button>
      <button onClick={fit} className="fit" aria-label="Fit tree">⤢</button>
      <div className="zoom-label">{Math.round(transform.scale * 100)}%</div>
    </div>
  );
}

Object.assign(window, { TreeCanvas, PersonNode, Connections, isRelated, pickDefaultPortrait });
