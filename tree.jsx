// TreeCanvas — renders the tree with pan/zoom, nodes, and organic connecting lines.

const { useRef, useState, useEffect, useLayoutEffect, useMemo, useCallback } = React;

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

const MIN_SCALE = 0.2;
const MAX_SCALE = 2.5;
const WHEEL_ZOOM_SPEED = 0.004;

function clampScale(scale) {
  return Math.max(MIN_SCALE, Math.min(MAX_SCALE, scale));
}

function midpoint(a, b) {
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
}

function distance(a, b) {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

function minVisibleStroke(baseWidth, zoomScale, minPixels = 1) {
  const safeScale = Math.max(zoomScale || 1, 0.001);
  return Math.max(baseWidth, minPixels / safeScale);
}

function fitTransform(viewport, layout) {
  if (!viewport || !layout) return { x: 0, y: 0, scale: 1 };
  const scale = clampScale(
    Math.min(viewport.clientWidth / layout.bounds.width, viewport.clientHeight / layout.bounds.height, 1) * 0.95
  );
  return {
    x: (viewport.clientWidth - layout.bounds.width * scale) / 2,
    y: (viewport.clientHeight - layout.bounds.height * scale) / 2,
    scale
  };
}

function isTreeGestureTarget(target) {
  return !(target instanceof Element) || !target.closest('.node, .zoom-controls, .branch-toggle, .tree-context-menu');
}

function PersonNode({ person, pos, nodeW, nodeH, onClick, onContextMenu, dimmed, highlighted, hidden, year, showPhoto, defaults, selected }) {
  const isLiving = person.death == null;
  const isAlive = year >= person.birth && (person.death == null || year <= person.death);
  const isBorn = year >= person.birth;
  const opacity = hidden ? 0 : (dimmed ? 0.22 : (isBorn ? 1 : 0.18));
  const inactive = !isAlive;
  const years = [person.birth == null ? '?' : person.birth, person.death == null ? 'present' : person.death].join(' to ');
  const role = person.role ? `. ${person.role}` : '';

  return (
    <button
      type="button"
      className={`node ${selected ? 'selected' : ''} ${highlighted ? 'highlighted' : ''} ${inactive ? 'inactive' : ''}`}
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
      onContextMenu={e => onContextMenu?.(person.id, e)}
      tabIndex={hidden ? -1 : 0}
      aria-hidden={hidden ? 'true' : undefined}
      aria-pressed={selected}
      aria-label={`${person.name}. ${years}${role}`}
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
    </button>
  );
}

function TreeContextMenu({
  person,
  x,
  y,
  hasLineScope,
  isCurrentLineRoot,
  onShowDescendants,
  onShowFullTree
}) {
  if (!person) return null;

  return (
    <div
      className="tree-context-menu"
      style={{ left: x, top: y }}
      onPointerDown={e => e.stopPropagation()}
      onContextMenu={e => e.preventDefault()}
    >
      <div className="tree-context-title">{person.name}</div>
      <button
        type="button"
        className="tree-context-action"
        onClick={() => onShowDescendants(person.id)}
        disabled={isCurrentLineRoot}
      >
        {isCurrentLineRoot ? 'Showing descendants only' : 'Show descendants only'}
      </button>
      {hasLineScope && (
        <button
          type="button"
          className="tree-context-action"
          onClick={onShowFullTree}
        >
          Show full tree
        </button>
      )}
    </div>
  );
}

function BranchToggle({ branchKey, collapsed, focusId, x, y, zoomScale, onToggle }) {
  return (
    <button
      type="button"
      className={`branch-toggle ${collapsed ? 'collapsed' : ''}`}
      style={{
        left: x,
        top: y,
        transform: `scale(${1 / Math.max(zoomScale || 1, 0.001)})`,
        transformOrigin: '12px 12px'
      }}
      onClick={e => {
        e.stopPropagation();
        onToggle(branchKey, focusId, x + 12, y + 12);
      }}
      aria-label={`${collapsed ? 'Expand' : 'Collapse'} descendants`}
      title={collapsed ? 'Expand descendants' : 'Collapse descendants'}
    >
      {collapsed ? '+' : '-'}
    </button>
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

function Connections({ layout, people, visibleIds, highlightedIds, year, zoomScale }) {
  const { positions, units, nodeW, nodeH } = layout;
  const isHorizontal = layout.orientation === 'horizontal';
  const coupleStroke = minVisibleStroke(1.2, zoomScale, 1);
  const branchStroke = minVisibleStroke(1.4, zoomScale, 1);
  const hotStroke = minVisibleStroke(2, zoomScale, 1.2);
  const lines = [];

  // Couple connector (thin horizontal line between spouses)
  Object.values(units).forEach(u => {
    if (u.members.length === 2) {
      const [a, b] = u.members;
      if (!visibleIds.has(a) || !visibleIds.has(b)) return;
      const pa = positions[a], pb = positions[b];
      const x1 = isHorizontal ? pa.x + nodeW * 0.28 : pa.x + nodeW;
      const y1 = isHorizontal ? pa.y + nodeH : pa.y + nodeH * 0.28;
      const x2 = isHorizontal ? x1 : pb.x;
      const y2 = isHorizontal ? pb.y : y1;
      lines.push(
        <g key={`couple-${u.id}`} className="couple-line">
          <line
            x1={x1}
            y1={y1}
            x2={x2}
            y2={y2}
            style={{ strokeWidth: coupleStroke, vectorEffect: 'non-scaling-stroke' }}
          />
          <circle cx={(x1 + x2) / 2} cy={(y1 + y2) / 2} r="3" />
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
    const parentX = isHorizontal
      ? firstMember.x + nodeW
      : (firstMember.x + lastMember.x + nodeW) / 2;
    const parentY = isHorizontal
      ? (firstMember.y + lastMember.y + nodeH) / 2
      : firstMember.y + nodeH;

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
        x: isHorizontal ? cp.x : cp.x + nodeW / 2,
        y: isHorizontal ? cp.y + nodeH / 2 : cp.y
      };
    }).filter(Boolean);
    if (!childPoints.length) return;

    const childAxis = isHorizontal ? childPoints[0].x : childPoints[0].y;
    const busAxis = isHorizontal
      ? parentX + (childAxis - parentX) * 0.55
      : parentY + (childAxis - parentY) * 0.55;

    childPoints.forEach(cp => {
      const hot = highlightedIds.has(cp.bloodId) || u.members.some(m => highlightedIds.has(m));
      const d = isHorizontal
        ? `M ${parentX} ${parentY} L ${busAxis} ${parentY} L ${busAxis} ${cp.y} L ${cp.x} ${cp.y}`
        : `M ${(firstMember.x + lastMember.x + nodeW) / 2} ${parentY} L ${(firstMember.x + lastMember.x + nodeW) / 2} ${busAxis} L ${cp.x} ${busAxis} L ${cp.x} ${childAxis}`;
      lines.push(
        <g key={`line-${u.id}-${cp.cid}`} className={`branch-line ${hot ? 'hot' : ''}`}>
          <path
            d={d}
            style={{
              strokeWidth: hot ? hotStroke : branchStroke,
              vectorEffect: 'non-scaling-stroke'
            }}
          />
        </g>
      );
    });

    // Tiny leaf at the parent-to-bus junction — a subtle botanical marker at
    // the crown of the bus, unique per family rather than per child.
    lines.push(
      <ellipse
        key={`leaf-${u.id}`}
        cx={isHorizontal ? busAxis : parentX}
        cy={isHorizontal ? parentY : busAxis}
        rx={isHorizontal ? '3.5' : '2.5'}
        ry={isHorizontal ? '2.5' : '3.5'}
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

function TreeCanvas({
  people,
  layout,
  year,
  filter,
  selectedId,
  searchQuery,
  onSelectPerson,
  onActivateLineScope,
  onClearLineScope,
  lineScopeRootId,
  showPhotos,
  defaults,
  branchControls,
  onToggleBranch
}) {
  const viewportRef = useRef(null);
  const [transform, setTransform] = useState({ x: 0, y: 0, scale: 0.75 });
  const transformRef = useRef(transform);
  const [isDragging, setIsDragging] = useState(false);
  const [contextMenu, setContextMenu] = useState(null);
  const pointersRef = useRef(new Map());
  const gestureRef = useRef(null);
  const didAutoFitRef = useRef(false);
  const lastOrientationRef = useRef(null);
  const pendingBranchAnchorRef = useRef(null);

  useEffect(() => {
    transformRef.current = transform;
  }, [transform]);

  const closeContextMenu = useCallback(() => {
    setContextMenu(null);
  }, []);

  const openContextMenu = useCallback((personId, event) => {
    event.preventDefault();
    event.stopPropagation();

    const viewport = viewportRef.current;
    if (!viewport) return;

    const rect = viewport.getBoundingClientRect();
    const x = Math.min(Math.max(event.clientX - rect.left, 12), Math.max(rect.width - 220, 12));
    const y = Math.min(Math.max(event.clientY - rect.top, 12), Math.max(rect.height - 140, 12));

    setContextMenu({ personId, x, y });
    onSelectPerson(personId);
  }, [onSelectPerson]);

  useEffect(() => {
    if (!contextMenu) return;

    const onKeyDown = e => {
      if (e.key === 'Escape') setContextMenu(null);
    };
    const onWindowResize = () => setContextMenu(null);

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('resize', onWindowResize);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('resize', onWindowResize);
    };
  }, [contextMenu]);

  const startPanGesture = point => {
    gestureRef.current = {
      mode: 'pan',
      startPoint: point,
      startTransform: transformRef.current
    };
    setIsDragging(true);
  };

  const startPinchGesture = points => {
    const [a, b] = points;
    gestureRef.current = {
      mode: 'pinch',
      startDistance: Math.max(distance(a, b), 1),
      startTransform: transformRef.current
    };
    setIsDragging(true);
  };

  const onPointerDown = e => {
    if (contextMenu && !(e.target instanceof Element && e.target.closest('.tree-context-menu'))) {
      setContextMenu(null);
    }
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    if (!isTreeGestureTarget(e.target)) return;
    const viewport = viewportRef.current;
    if (!viewport) return;
    viewport.setPointerCapture?.(e.pointerId);
    pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const points = Array.from(pointersRef.current.values());
    if (points.length >= 2) startPinchGesture(points);
    else if (points.length === 1) startPanGesture(points[0]);
  };

  const onPointerMove = e => {
    if (!pointersRef.current.has(e.pointerId)) return;
    pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const points = Array.from(pointersRef.current.values());
    if (!points.length) return;

    if (points.length >= 2) {
      if (gestureRef.current?.mode !== 'pinch') startPinchGesture(points);
      const viewport = viewportRef.current;
      if (!viewport) return;
      const [a, b] = points;
      const currentMidpoint = midpoint(a, b);
      const rect = viewport.getBoundingClientRect();
      const mx = currentMidpoint.x - rect.left;
      const my = currentMidpoint.y - rect.top;
      setTransform(() => {
        const gesture = gestureRef.current;
        const newScale = clampScale(gesture.startTransform.scale * (distance(a, b) / gesture.startDistance));
        const ratio = newScale / gesture.startTransform.scale;
        return {
          scale: newScale,
          x: mx - (mx - gesture.startTransform.x) * ratio,
          y: my - (my - gesture.startTransform.y) * ratio
        };
      });
      return;
    }

    if (gestureRef.current?.mode !== 'pan') startPanGesture(points[0]);
    const gesture = gestureRef.current;
    setTransform({
      ...transformRef.current,
      x: gesture.startTransform.x + (points[0].x - gesture.startPoint.x),
      y: gesture.startTransform.y + (points[0].y - gesture.startPoint.y)
    });
  };

  const endPointer = e => {
    const viewport = viewportRef.current;
    if (!pointersRef.current.has(e.pointerId)) return;
    pointersRef.current.delete(e.pointerId);
    if (viewport?.hasPointerCapture?.(e.pointerId)) viewport.releasePointerCapture(e.pointerId);
    const points = Array.from(pointersRef.current.values());
    if (!points.length) {
      gestureRef.current = null;
      setIsDragging(false);
      return;
    }
    if (points.length >= 2) startPinchGesture(points);
    else startPanGesture(points[0]);
  };

  // Zoom
  const onWheel = e => {
    e.preventDefault();
    if (contextMenu) setContextMenu(null);
    const viewport = viewportRef.current;
    const rect = viewport.getBoundingClientRect();
    const mx = e.clientX - rect.left;
    const my = e.clientY - rect.top;
    const deltaY = e.deltaMode === 1
      ? e.deltaY * 16
      : e.deltaMode === 2
        ? e.deltaY * viewport.clientHeight
        : e.deltaY;
    setTransform(t => {
      const zoomFactor = Math.exp(-deltaY * WHEEL_ZOOM_SPEED);
      const newScale = clampScale(t.scale * zoomFactor);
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
  }, [layout, contextMenu]);

  // Center on selection
  useEffect(() => {
    if (!selectedId || !layout) return;
    const p = layout.positions[selectedId];
    if (!p) return;
    const v = viewportRef.current;
    if (!v) return;
    const vw = v.clientWidth;
    const vh = v.clientHeight;
    const targetScale = Math.max(0.8, transformRef.current.scale);
    const cx = p.x + layout.nodeW / 2;
    const cy = p.y + layout.nodeH / 2;
    setTransform({
      scale: targetScale,
      x: vw / 2 - cx * targetScale - 180, // offset for side panel
      y: vh / 2 - cy * targetScale
    });
  }, [selectedId, layout]);

  // Visibility
  const visibleIds = useMemo(() => {
    const s = new Set();
    Object.values(people).forEach(p => {
      if (!layout.positions[p.id]) return;
      if (filter.generation !== 'all' && p.gen !== filter.generation) return;
      if (filter.living === 'living' && p.death != null) return;
      if (filter.living === 'deceased' && p.death == null) return;
      if (year < p.birth) return; // not yet born
      s.add(p.id);
    });
    return s;
  }, [people, layout, filter, year]);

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
  const renderedPeople = useMemo(
    () => Object.values(people).filter(person => layout.positions[person.id]),
    [people, layout]
  );
  const branchToggles = useMemo(() => {
    return Object.values(layout.units).map(unit => {
      const branchKey = unit.members.slice().sort().join('|');
      const control = branchControls[branchKey];
      if (!control?.hasDescendants) return null;
      if (!unit.members.some(id => visibleIds.has(id))) return null;

      const firstMember = layout.positions[unit.members[0]];
      const lastMember = layout.positions[unit.members[unit.members.length - 1]];
      const isHorizontal = layout.orientation === 'horizontal';
      return {
        branchKey,
        focusId: unit.members.find(id => (people[id]?.parents || []).length || (people[id]?.children || []).length) || unit.members[0],
        collapsed: control.collapsed,
        x: isHorizontal
          ? firstMember.x + layout.nodeW - 12
          : ((firstMember.x + lastMember.x + layout.nodeW) / 2) - 12,
        y: isHorizontal
          ? ((firstMember.y + lastMember.y + layout.nodeH) / 2) - 12
          : firstMember.y + layout.nodeH - 12
      };
    }).filter(Boolean);
  }, [layout, branchControls, visibleIds]);
  const contextMenuPerson = contextMenu ? people[contextMenu.personId] : null;

  useLayoutEffect(() => {
    if (!viewportRef.current || !layout) return;
    const orientationChanged = lastOrientationRef.current != null && lastOrientationRef.current !== layout.orientation;

    if (!didAutoFitRef.current || orientationChanged) {
      setTransform(fitTransform(viewportRef.current, layout));
      didAutoFitRef.current = true;
    } else if (pendingBranchAnchorRef.current) {
      const anchor = pendingBranchAnchorRef.current;
      const nextToggle = branchToggles.find(toggle => toggle.branchKey === anchor.branchKey);
      if (nextToggle) {
        setTransform(current => ({
          ...current,
          x: anchor.screenX - (nextToggle.x + 12) * current.scale,
          y: anchor.screenY - (nextToggle.y + 12) * current.scale
        }));
      }
    }

    lastOrientationRef.current = layout.orientation;
    pendingBranchAnchorRef.current = null;
  }, [layout, branchToggles]);

  useEffect(() => {
    if (!contextMenu || contextMenuPerson) return;
    setContextMenu(null);
  }, [contextMenu, contextMenuPerson]);

  const dimmed = id => {
    if (highlightedIds.size > 0) return !highlightedIds.has(id);
    if (selectedId) return id !== selectedId && !isRelated(people, id, selectedId);
    return false;
  };

  const handleBranchToggle = useCallback((branchKey, focusId, anchorX, anchorY) => {
    pendingBranchAnchorRef.current = {
      branchKey,
      screenX: transformRef.current.x + anchorX * transformRef.current.scale,
      screenY: transformRef.current.y + anchorY * transformRef.current.scale
    };
    onToggleBranch(branchKey, focusId);
  }, [onToggleBranch]);

  const handleShowDescendants = useCallback(id => {
    setContextMenu(null);
    onActivateLineScope?.(id);
  }, [onActivateLineScope]);

  const handleShowFullTree = useCallback(() => {
    setContextMenu(null);
    onClearLineScope?.();
  }, [onClearLineScope]);

  return (
    <div
      ref={viewportRef}
      className={`tree-viewport ${isDragging ? 'dragging' : ''}`}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={endPointer}
      onPointerCancel={endPointer}
    >
      <div className="tree-world" style={{
        transform: `translate(${transform.x}px, ${transform.y}px) scale(${transform.scale})`,
        transformOrigin: '0 0',
        width: layout.bounds.width,
        height: layout.bounds.height,
        transition: isDragging ? 'none' : 'transform 800ms cubic-bezier(.2,.7,.2,1)'
      }}>
        <TreeBackground width={layout.bounds.width} height={layout.bounds.height} />
        <Connections
          layout={layout}
          people={people}
          visibleIds={visibleIds}
          highlightedIds={highlightedIds}
          year={year}
          zoomScale={transform.scale}
        />
        {branchToggles.map(toggle => (
          <BranchToggle
            key={toggle.branchKey}
            branchKey={toggle.branchKey}
            collapsed={toggle.collapsed}
            focusId={toggle.focusId}
            x={toggle.x}
            y={toggle.y}
            zoomScale={transform.scale}
            onToggle={handleBranchToggle}
          />
        ))}
        {renderedPeople.map(p => (
          <PersonNode
            key={p.id}
            person={p}
            pos={layout.positions[p.id]}
            nodeW={layout.nodeW}
            nodeH={layout.nodeH}
            onClick={id => {
              closeContextMenu();
              onSelectPerson(id);
            }}
            onContextMenu={openContextMenu}
            dimmed={dimmed(p.id)}
            highlighted={highlightedIds.has(p.id) || selectedId === p.id}
            selected={selectedId === p.id}
            hidden={!visibleIds.has(p.id) && year >= p.birth ? true : false}
            year={year}
            showPhoto={showPhotos}
            defaults={defaults}
          />
        ))}
      </div>
      <ZoomControls transform={transform} setTransform={setTransform} viewportRef={viewportRef} layout={layout} />
      {contextMenu && contextMenuPerson && (
        <TreeContextMenu
          person={contextMenuPerson}
          x={contextMenu.x}
          y={contextMenu.y}
          hasLineScope={Boolean(lineScopeRootId)}
          isCurrentLineRoot={lineScopeRootId === contextMenuPerson.id}
          onShowDescendants={handleShowDescendants}
          onShowFullTree={handleShowFullTree}
        />
      )}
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
      const newScale = clampScale(t.scale * (1 + delta));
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
    setTransform(fitTransform(v, layout));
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

