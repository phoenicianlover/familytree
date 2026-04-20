// Main App - wires everything together.

const { useState, useEffect, useMemo, useCallback } = React;

function branchMembersForPerson(people, id) {
  if (!people[id]) return [];
  const spouseId = people[id].spouse && people[people[id].spouse] ? people[id].spouse : null;
  return spouseId ? [id, spouseId].sort() : [id];
}

function branchMembersFromKey(people, key) {
  return (key ? key.split('|') : []).filter(id => people[id]);
}

function branchKeyForPerson(people, id) {
  const members = branchMembersForPerson(people, id);
  return members.length ? members.join('|') : null;
}

function branchChildIds(people, branchKey) {
  const childIds = new Set();
  branchMembersFromKey(people, branchKey).forEach(id => {
    (people[id].children || []).forEach(childId => {
      if (people[childId]) childIds.add(childId);
    });
  });
  return [...childIds];
}

function branchHasDescendants(people, branchKey) {
  return branchChildIds(people, branchKey).length > 0;
}

function collectBranchDescendants(people, branchKey) {
  const rootIds = branchMembersFromKey(people, branchKey);
  const excluded = new Set(rootIds);
  const hidden = new Set();
  const queue = branchChildIds(people, branchKey);

  while (queue.length) {
    const id = queue.shift();
    if (!people[id] || excluded.has(id) || hidden.has(id)) continue;
    hidden.add(id);

    const spouseId = people[id].spouse;
    if (spouseId && people[spouseId] && !excluded.has(spouseId) && !hidden.has(spouseId)) {
      hidden.add(spouseId);
      queue.push(spouseId);
    }

    (people[id].children || []).forEach(childId => {
      if (people[childId] && !excluded.has(childId) && !hidden.has(childId)) queue.push(childId);
    });
  }

  return hidden;
}

function collectCollapsedDescendants(people, collapsedBranchKeys) {
  const hidden = new Set();
  collapsedBranchKeys.forEach(branchKey => {
    collectBranchDescendants(people, branchKey).forEach(id => hidden.add(id));
  });
  return hidden;
}

function filterPeopleByIds(people, includedIds) {
  const visibleIds = includedIds instanceof Set ? includedIds : new Set(includedIds || []);
  const filtered = {};

  Object.values(people).forEach(person => {
    if (!visibleIds.has(person.id)) return;
    filtered[person.id] = {
      ...person,
      parents: (person.parents || []).filter(id => visibleIds.has(id)),
      children: (person.children || []).filter(id => visibleIds.has(id)),
      spouse: person.spouse && visibleIds.has(person.spouse) ? person.spouse : null
    };
  });

  return filtered;
}

function filterPeopleForLayout(people, hiddenIds) {
  const visibleIds = new Set(Object.keys(people).filter(id => !hiddenIds.has(id)));
  return filterPeopleByIds(people, visibleIds);
}

function collectDescendantLineIds(people, rootId) {
  if (!rootId || !people[rootId]) return null;

  const visible = new Set([rootId]);
  const queue = [rootId];
  const descendants = new Set([rootId]);

  while (queue.length) {
    const id = queue.shift();
    const person = people[id];
    if (!person) continue;

    const spouseId = person.spouse;
    if (spouseId && people[spouseId]) visible.add(spouseId);

    (person.children || []).forEach(childId => {
      if (!people[childId]) return;
      visible.add(childId);

      const childSpouseId = people[childId].spouse;
      if (childSpouseId && people[childSpouseId]) visible.add(childSpouseId);

      if (!descendants.has(childId)) {
        descendants.add(childId);
        queue.push(childId);
      }
    });
  }

  return visible;
}

function normalizeScopedGenerations(people, rootId) {
  if (!rootId || !people[rootId]) return people;

  const relativeGen = new Map([[rootId, 1]]);
  const queue = [rootId];

  while (queue.length) {
    const id = queue.shift();
    const person = people[id];
    if (!person) continue;

    const currentGen = relativeGen.get(id) || 1;
    const spouseId = person.spouse;
    if (spouseId && people[spouseId] && !relativeGen.has(spouseId)) {
      relativeGen.set(spouseId, currentGen);
    }

    (person.children || []).forEach(childId => {
      if (!people[childId]) return;
      const nextGen = currentGen + 1;
      const existing = relativeGen.get(childId);
      if (existing == null || nextGen < existing) {
        relativeGen.set(childId, nextGen);
        queue.push(childId);
      }
    });
  }

  const normalized = {};
  Object.values(people).forEach(person => {
    normalized[person.id] = {
      ...person,
      gen: relativeGen.get(person.id) || person.gen
    };
  });

  return normalized;
}

function matchesActiveFilters(person, filter, year) {
  if (filter.generation !== 'all' && person.gen !== filter.generation) return false;
  if (filter.living === 'living' && person.death != null) return false;
  if (filter.living === 'deceased' && person.death == null) return false;
  if (person.birth != null && year < person.birth) return false;
  return true;
}

function normalizeSearchQuery(query) {
  return query.trim().toLowerCase();
}

function getSearchMatchMeta(person, query) {
  const name = (person.name || '').toLowerCase();
  const role = (person.role || '').toLowerCase();
  const place = (person.place || '').toLowerCase();

  let rank = null;
  if (name === query) rank = 0;
  else if (name.startsWith(query)) rank = 1;
  else if (name.includes(query)) rank = 2;
  else if (role.startsWith(query)) rank = 3;
  else if (role.includes(query)) rank = 4;
  else if (place.startsWith(query)) rank = 5;
  else if (place.includes(query)) rank = 6;

  if (rank == null) return null;
  return {
    id: person.id,
    rank,
    birth: person.birth == null ? Number.MAX_SAFE_INTEGER : person.birth,
    name: person.name || ''
  };
}

function compareSearchMatches(a, b) {
  return a.rank - b.rank ||
    a.birth - b.birth ||
    a.name.localeCompare(b.name) ||
    a.id.localeCompare(b.id);
}

function expandCollapsedBranchesForPerson(people, collapsedBranchKeys, personId) {
  return collapsedBranchKeys.filter(branchKey => !collectBranchDescendants(people, branchKey).has(personId));
}

function readStoredOrientation() {
  const value = localStorage.getItem('ft_orientation');
  return value === 'horizontal' || value === 'vertical' ? value : 'vertical';
}

function App() {
  const initialData = window.FAMILY_DATA || {
    family: { surname: 'Family', origin: '' },
    people: {},
    defaults: { male: [], female: [] }
  };

  // Seed from window.FAMILY_DATA for instant render; the server's /api/family
  // then overlays fresh media.
  const [data, setData] = useState(() => initialData);
  const [layoutPeople, setLayoutPeople] = useState(() => initialData.people || {});
  const [auth, setAuth] = useState({ user: null });
  const [hasServer, setHasServer] = useState(false);
  const [collapsedBranchKeys, setCollapsedBranchKeys] = useState([]);
  const [lineScopeRootId, setLineScopeRootId] = useState(null);
  const [activeSearchId, setActiveSearchId] = useState(null);

  const people = data.people || {};
  const structuralPeople = layoutPeople || {};
  const defaults = data.defaults || { male: [], female: [] };

  // Year range (empty-safe)
  const years = Object.values(people).flatMap(p => [p.birth, p.death].filter(Boolean));
  const currentYear = new Date().getFullYear();
  const minYear = years.length ? Math.min(...years) - 5 : currentYear - 100;
  const maxYear = years.length ? Math.max(currentYear, ...years) : currentYear;

  // Persisted UI state - first-time default honors the OS dark-mode preference
  const [palette, setPalette] = useState(() => {
    const saved = localStorage.getItem('ft_palette');
    if (saved) return saved;
    return window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'ink' : 'sage';
  });
  const [font, setFont] = useState(() => localStorage.getItem('ft_font') || 'editorial');
  const [orientation, setOrientation] = useState(() => readStoredOrientation());
  const [year, setYear] = useState(() => parseInt(localStorage.getItem('ft_year'), 10) || maxYear);
  const [selectedId, setSelectedId] = useState(() => localStorage.getItem('ft_selected') || null);
  const [filter, setFilter] = useState({ generation: 'all', living: 'all' });
  const [searchQuery, setSearchQuery] = useState('');
  const [showTweaks, setShowTweaks] = useState(false);
  const [showAddPerson, setShowAddPerson] = useState(false);

  useEffect(() => localStorage.setItem('ft_palette', palette), [palette]);
  useEffect(() => localStorage.setItem('ft_font', font), [font]);
  useEffect(() => localStorage.setItem('ft_orientation', orientation), [orientation]);
  useEffect(() => localStorage.setItem('ft_year', year), [year]);
  useEffect(() => {
    if (selectedId) localStorage.setItem('ft_selected', selectedId);
    else localStorage.removeItem('ft_selected');
  }, [selectedId]);

  useEffect(() => {
    document.documentElement.setAttribute('data-palette', palette);
    document.documentElement.setAttribute('data-font', font);
    document.documentElement.setAttribute('data-orientation', orientation);
  }, [palette, font, orientation]);

  useEffect(() => {
    document.title = data.family?.surname ? `The ${data.family.surname} Family` : 'Family Tree';
  }, [data.family?.surname]);

  const patchData = useCallback((updater, opts = {}) => {
    setData(current => {
      const next = updater(current);
      if (opts.structural) setLayoutPeople(next.people || {});
      return next;
    });
  }, []);

  // ---------- server integration ----------
  const refreshFamily = useCallback(async () => {
    try {
      const r = await fetch('/api/family', { credentials: 'same-origin' });
      if (!r.ok) return null;
      const next = await r.json();
      setData(next);
      setLayoutPeople(next.people || {});
      return next;
    } catch (_e) {
      return null;
    }
  }, []);

  const replacePersonLocal = useCallback((person, opts = {}) => {
    patchData(current => ({
      ...current,
      people: { ...current.people, [person.id]: person }
    }), opts);
  }, [patchData]);

  const patchPersonLocal = useCallback((id, updater, opts = {}) => {
    patchData(current => {
      if (!current.people[id]) return current;
      return {
        ...current,
        people: { ...current.people, [id]: updater(current.people[id]) }
      };
    }, opts);
  }, [patchData]);

  const removePersonLocal = useCallback((id, opts = {}) => {
    patchData(current => {
      if (!current.people[id]) return current;
      const nextPeople = { ...current.people };
      delete nextPeople[id];
      return { ...current, people: nextPeople };
    }, opts);
  }, [patchData]);

  const patchDefaultsLocal = useCallback(updater => {
    patchData(current => ({
      ...current,
      defaults: updater(current.defaults || { male: [], female: [] })
    }));
  }, [patchData]);

  const login = useCallback(async (username, password) => {
    try {
      const r = await fetch('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify({ username, password })
      });
      if (!r.ok) {
        const j = await r.json().catch(() => ({}));
        return { ok: false, error: j.error || 'Login failed.' };
      }
      const j = await r.json();
      setAuth({ user: j.user });
      await refreshFamily();
      return { ok: true };
    } catch (_e) {
      return { ok: false, error: 'Network error.' };
    }
  }, [refreshFamily]);

  const logout = useCallback(async () => {
    try { await fetch('/api/auth/logout', { method: 'POST', credentials: 'same-origin' }); }
    catch (_e) { /* ignore */ }
    setAuth({ user: null });
  }, []);

  // On mount: try to fetch family data + auth state (both silently fail in static mode).
  useEffect(() => {
    (async () => {
      const [familyRes, authRes] = await Promise.all([
        fetch('/api/family', { credentials: 'same-origin' }).then(r => r.ok ? r.json() : null).catch(() => null),
        fetch('/api/auth/me', { credentials: 'same-origin' }).then(r => r.ok ? r.json() : null).catch(() => null)
      ]);
      if (familyRes) {
        setData(familyRes);
        setLayoutPeople(familyRes.people || {});
      }
      if (authRes) {
        setAuth(authRes);
        setHasServer(true);
      }
    })();
  }, []);

  // ---------- derived ----------
  const lineScopeIds = useMemo(
    () => collectDescendantLineIds(structuralPeople, lineScopeRootId),
    [structuralPeople, lineScopeRootId]
  );
  const viewStructuralPeople = useMemo(() => {
    if (!lineScopeIds) return structuralPeople;
    return normalizeScopedGenerations(
      filterPeopleByIds(structuralPeople, lineScopeIds),
      lineScopeRootId
    );
  }, [structuralPeople, lineScopeIds, lineScopeRootId]);
  const viewPeople = useMemo(() => {
    if (!lineScopeIds) return people;
    return normalizeScopedGenerations(
      filterPeopleByIds(people, lineScopeIds),
      lineScopeRootId
    );
  }, [people, lineScopeIds, lineScopeRootId]);
  const viewGens = useMemo(() => {
    const s = new Set(Object.values(viewPeople).map(p => p.gen));
    return [...s].sort((a, b) => a - b);
  }, [viewPeople]);

  useEffect(() => {
    if (!lineScopeRootId || structuralPeople[lineScopeRootId]) return;
    setLineScopeRootId(null);
  }, [structuralPeople, lineScopeRootId]);

  useEffect(() => {
    setCollapsedBranchKeys(current => {
      const next = current.filter(branchKey => (
        branchMembersFromKey(viewStructuralPeople, branchKey).length > 0 &&
        branchHasDescendants(viewStructuralPeople, branchKey)
      ));
      return next.length === current.length && next.every((branchKey, index) => branchKey === current[index])
        ? current
        : next;
    });
  }, [viewStructuralPeople]);

  useEffect(() => {
    if (!selectedId || viewPeople[selectedId]) return;
    const fallbackId = lineScopeRootId && viewPeople[lineScopeRootId] ? lineScopeRootId : null;
    setSelectedId(fallbackId);
  }, [selectedId, viewPeople, lineScopeRootId]);

  useEffect(() => {
    if (filter.generation === 'all' || viewGens.includes(filter.generation)) return;
    setFilter(current => (
      current.generation === 'all' || viewGens.includes(current.generation)
        ? current
        : { ...current, generation: 'all' }
    ));
  }, [filter.generation, viewGens]);

  const hiddenBranchIds = useMemo(
    () => collectCollapsedDescendants(viewStructuralPeople, collapsedBranchKeys),
    [viewStructuralPeople, collapsedBranchKeys]
  );
  const layoutInputPeople = useMemo(
    () => filterPeopleForLayout(viewStructuralPeople, hiddenBranchIds),
    [viewStructuralPeople, hiddenBranchIds]
  );
  const layout = useMemo(
    () => window.computeLayout(layoutInputPeople, { orientation }),
    [layoutInputPeople, orientation]
  );
  const branchControls = useMemo(() => {
    const controls = {};
    const seen = new Set();
    Object.values(viewStructuralPeople).forEach(person => {
      const branchKey = branchKeyForPerson(viewStructuralPeople, person.id);
      if (!branchKey || seen.has(branchKey)) return;
      seen.add(branchKey);
      controls[branchKey] = {
        branchKey,
        collapsed: collapsedBranchKeys.includes(branchKey),
        hasDescendants: branchHasDescendants(viewStructuralPeople, branchKey)
      };
    });
    return controls;
  }, [viewStructuralPeople, collapsedBranchKeys]);
  const normalizedSearchQuery = useMemo(() => normalizeSearchQuery(searchQuery), [searchQuery]);
  const searchResults = useMemo(() => {
    if (!normalizedSearchQuery) return [];
    return Object.values(viewPeople)
      .filter(person => matchesActiveFilters(person, filter, year))
      .map(person => getSearchMatchMeta(person, normalizedSearchQuery))
      .filter(Boolean)
      .sort(compareSearchMatches)
      .map(match => match.id);
  }, [viewPeople, filter, year, normalizedSearchQuery]);
  const activeSearchIndex = useMemo(() => {
    const currentId = (
      activeSearchId && searchResults.includes(activeSearchId)
        ? activeSearchId
        : selectedId && searchResults.includes(selectedId)
          ? selectedId
          : null
    );
    return currentId ? searchResults.indexOf(currentId) : -1;
  }, [searchResults, activeSearchId, selectedId]);
  const selected = selectedId ? viewPeople[selectedId] : null;
  const lineScopePerson = lineScopeRootId
    ? viewPeople[lineScopeRootId] || people[lineScopeRootId] || structuralPeople[lineScopeRootId]
    : null;

  useEffect(() => {
    if (!normalizedSearchQuery) {
      setActiveSearchId(null);
      return;
    }
    setActiveSearchId(current => (current && searchResults.includes(current)) ? current : null);
  }, [normalizedSearchQuery, searchResults]);

  const handleSearchChange = useCallback(value => {
    setSearchQuery(value);
    setActiveSearchId(null);
  }, []);

  const handleSearchSubmit = useCallback(() => {
    if (!searchResults.length) return;
    const currentId = (
      activeSearchId && searchResults.includes(activeSearchId)
        ? activeSearchId
        : selectedId && searchResults.includes(selectedId)
          ? selectedId
          : null
    );
    const currentIndex = currentId ? searchResults.indexOf(currentId) : -1;
    const nextIndex = currentIndex >= 0 ? (currentIndex + 1) % searchResults.length : 0;
    const nextId = searchResults[nextIndex];
    const nextCollapsedBranchKeys = expandCollapsedBranchesForPerson(viewStructuralPeople, collapsedBranchKeys, nextId);
    if (nextCollapsedBranchKeys.length !== collapsedBranchKeys.length) {
      setCollapsedBranchKeys(nextCollapsedBranchKeys);
    }
    setActiveSearchId(nextId);
    setSelectedId(nextId);
  }, [searchResults, activeSearchId, selectedId, viewStructuralPeople, collapsedBranchKeys]);

  const handleToggleBranch = useCallback((branchKey, focusId) => {
    if (!branchKey || !branchHasDescendants(viewStructuralPeople, branchKey)) return;
    const isCollapsed = collapsedBranchKeys.includes(branchKey);
    const nextCollapsedBranchKeys = isCollapsed
      ? collapsedBranchKeys.filter(existing => existing !== branchKey)
      : [...collapsedBranchKeys, branchKey];
    setCollapsedBranchKeys(nextCollapsedBranchKeys);
    if (!isCollapsed && selectedId) {
      const nextHiddenIds = collectCollapsedDescendants(viewStructuralPeople, nextCollapsedBranchKeys);
      if (nextHiddenIds.has(selectedId)) setSelectedId(null);
    }
  }, [viewStructuralPeople, collapsedBranchKeys, selectedId]);

  const handleActivateLineScope = useCallback(id => {
    if (!id || !structuralPeople[id]) return;
    setLineScopeRootId(id);
    setCollapsedBranchKeys([]);
    setActiveSearchId(null);
    setSelectedId(id);
  }, [structuralPeople]);

  const handleClearLineScope = useCallback(() => {
    setLineScopeRootId(null);
    setActiveSearchId(null);
  }, []);

  // Tweaks protocol - expose tweaks toggle
  useEffect(() => {
    const handler = e => {
      if (e.data?.type === '__activate_edit_mode') setShowTweaks(true);
      if (e.data?.type === '__deactivate_edit_mode') setShowTweaks(false);
    };
    window.addEventListener('message', handler);
    window.parent.postMessage({ type: '__edit_mode_available' }, '*');
    return () => window.removeEventListener('message', handler);
  }, []);

  const authValue = {
    user: auth.user,
    hasServer,
    login,
    logout,
    refreshFamily,
    defaults,
    replacePersonLocal,
    patchPersonLocal,
    removePersonLocal,
    patchDefaultsLocal
  };

  return (
    <AuthContext.Provider value={authValue}>
      <div className="app">
        <Header
          family={data.family}
          searchQuery={searchQuery}
          searchResultCount={searchResults.length}
          activeSearchIndex={activeSearchIndex}
          onSearch={handleSearchChange}
          onSearchSubmit={handleSearchSubmit}
          onClearSelection={() => setSelectedId(null)}
          onAddPerson={() => setShowAddPerson(true)}
        />
        <FilterBar
          filter={filter}
          setFilter={setFilter}
          gens={viewGens}
          lineScopeName={lineScopePerson?.name || ''}
          onClearLineScope={lineScopePerson ? handleClearLineScope : null}
        />
        <TreeCanvas
          people={viewPeople}
          layout={layout}
          year={year}
          filter={filter}
          selectedId={selectedId}
          searchQuery={searchQuery}
          onSelectPerson={id => setSelectedId(id)}
          onActivateLineScope={handleActivateLineScope}
          onClearLineScope={handleClearLineScope}
          lineScopeRootId={lineScopeRootId}
          showPhotos={true}
          defaults={defaults}
          branchControls={branchControls}
          onToggleBranch={handleToggleBranch}
        />
        <TimelineScrubber
          year={year}
          setYear={setYear}
          minYear={minYear}
          maxYear={maxYear}
          people={viewPeople}
        />
        <div className="site-footer">
          <div className="motto">{data.family.motto}</div>
          <div>{Object.keys(viewPeople).length} souls{lineScopePerson ? ' in view' : ''} | {viewGens.length} generations</div>
        </div>

        {selected && (
          <SidePanel
            person={selected}
            people={viewPeople}
            defaults={defaults}
            onClose={() => setSelectedId(null)}
            onSelect={id => setSelectedId(id)}
          />
        )}

        <TweaksPanel
          palette={palette}
          font={font}
          orientation={orientation}
          setPalette={setPalette}
          setFont={setFont}
          setOrientation={setOrientation}
          visible={showTweaks}
          onClose={() => setShowTweaks(false)}
        />
        {showAddPerson && (
          <AddPersonModal
            people={people}
            onClose={() => setShowAddPerson(false)}
            onAdded={async id => {
              await refreshFamily();
              setSelectedId(id);
              setShowAddPerson(false);
            }}
          />
        )}

        {!showTweaks && (
          <button className="tweaks-trigger" onClick={() => setShowTweaks(true)} title="Open tweaks">
            <svg viewBox="0 0 20 20" width="18" height="18">
              <g fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round">
                <circle cx="6" cy="6" r="2" />
                <circle cx="14" cy="14" r="2" />
                <line x1="6" y1="10" x2="6" y2="18" />
                <line x1="14" y1="2" x2="14" y2="10" />
              </g>
            </svg>
          </button>
        )}
      </div>
    </AuthContext.Provider>
  );
}

ReactDOM.createRoot(document.getElementById('root')).render(<App />);
