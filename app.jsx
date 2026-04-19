// Main App — wires everything together.

const { useState, useEffect, useMemo, useCallback } = React;

function App() {
  // Seed from window.FAMILY_DATA (generated into data.js) for instant render;
  // the server's /api/family then overlays fresh media.
  const [data, setData] = useState(() => window.FAMILY_DATA || { family: { surname: 'Family', origin: '' }, people: {} });
  const [auth, setAuth] = useState({ user: null });
  const [hasServer, setHasServer] = useState(false);

  const people = data.people;
  const defaults = data.defaults || { male: [], female: [] };

  // Year range (empty-safe)
  const years = Object.values(people).flatMap(p => [p.birth, p.death].filter(Boolean));
  const currentYear = new Date().getFullYear();
  const minYear = years.length ? Math.min(...years) - 5 : currentYear - 100;
  const maxYear = years.length ? Math.max(currentYear, ...years) : currentYear;

  // Persisted UI state — first-time default honors the OS dark-mode preference
  const [palette, setPalette] = useState(() => {
    const saved = localStorage.getItem('ft_palette');
    if (saved) return saved;
    return window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'ink' : 'sage';
  });
  const [font, setFont] = useState(() => localStorage.getItem('ft_font') || 'editorial');
  const [year, setYear] = useState(() => parseInt(localStorage.getItem('ft_year')) || maxYear);
  const [selectedId, setSelectedId] = useState(() => localStorage.getItem('ft_selected') || null);
  const [filter, setFilter] = useState({ generation: 'all', living: 'all' });
  const [searchQuery, setSearchQuery] = useState('');
  const [showTweaks, setShowTweaks] = useState(false);
  const [showAddPerson, setShowAddPerson] = useState(false);

  useEffect(() => localStorage.setItem('ft_palette', palette), [palette]);
  useEffect(() => localStorage.setItem('ft_font', font), [font]);
  useEffect(() => localStorage.setItem('ft_year', year), [year]);
  useEffect(() => {
    if (selectedId) localStorage.setItem('ft_selected', selectedId);
    else localStorage.removeItem('ft_selected');
  }, [selectedId]);

  useEffect(() => {
    document.documentElement.setAttribute('data-palette', palette);
    document.documentElement.setAttribute('data-font', font);
  }, [palette, font]);

  useEffect(() => {
    document.title = data.family?.surname ? `The ${data.family.surname} Family` : 'Family Tree';
  }, [data.family?.surname]);

  // ---------- server integration ----------
  const refreshFamily = useCallback(async () => {
    try {
      const r = await fetch('/api/family', { credentials: 'same-origin' });
      if (r.ok) setData(await r.json());
    } catch (e) { /* offline / static mode */ }
  }, []);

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
    } catch (e) {
      return { ok: false, error: 'Network error.' };
    }
  }, [refreshFamily]);

  const logout = useCallback(async () => {
    try { await fetch('/api/auth/logout', { method: 'POST', credentials: 'same-origin' }); }
    catch (e) { /* ignore */ }
    setAuth({ user: null });
  }, []);

  // On mount: try to fetch family data + auth state (both silently fail in static mode).
  useEffect(() => {
    (async () => {
      const [familyRes, authRes] = await Promise.all([
        fetch('/api/family', { credentials: 'same-origin' }).then(r => r.ok ? r.json() : null).catch(() => null),
        fetch('/api/auth/me', { credentials: 'same-origin' }).then(r => r.ok ? r.json() : null).catch(() => null)
      ]);
      if (familyRes) setData(familyRes);
      if (authRes) { setAuth(authRes); setHasServer(true); }
    })();
  }, []);

  // ---------- derived ----------
  const gens = useMemo(() => {
    const s = new Set(Object.values(people).map(p => p.gen));
    return [...s].sort((a, b) => a - b);
  }, [people]);

  const layout = useMemo(() => window.computeLayout(people), [people]);

  const selected = selectedId ? people[selectedId] : null;

  // Tweaks protocol — expose tweaks toggle
  useEffect(() => {
    const handler = e => {
      if (e.data?.type === '__activate_edit_mode') setShowTweaks(true);
      if (e.data?.type === '__deactivate_edit_mode') setShowTweaks(false);
    };
    window.addEventListener('message', handler);
    window.parent.postMessage({ type: '__edit_mode_available' }, '*');
    return () => window.removeEventListener('message', handler);
  }, []);

  const authValue = { user: auth.user, hasServer, login, logout, refreshFamily };

  return (
    <AuthContext.Provider value={authValue}>
      <div className="app">
        <Header
          family={data.family}
          searchQuery={searchQuery}
          onSearch={setSearchQuery}
          onClearSelection={() => setSelectedId(null)}
          onAddPerson={() => setShowAddPerson(true)}
        />
        <FilterBar filter={filter} setFilter={setFilter} gens={gens} />
        <TreeCanvas
          people={people}
          layout={layout}
          year={year}
          filter={filter}
          selectedId={selectedId}
          searchQuery={searchQuery}
          onSelectPerson={id => setSelectedId(id)}
          showPhotos={true}
          defaults={defaults}
        />
        <TimelineScrubber
          year={year}
          setYear={setYear}
          minYear={minYear}
          maxYear={maxYear}
          people={people}
        />
        <div className="site-footer">
          <div className="motto">{data.family.motto}</div>
          <div>{Object.keys(people).length} souls · {gens.length} generations</div>
        </div>

        {selected && (
          <SidePanel
            person={selected}
            people={people}
            defaults={defaults}
            onClose={() => setSelectedId(null)}
            onSelect={id => setSelectedId(id)}
          />
        )}

        <TweaksPanel
          palette={palette}
          font={font}
          setPalette={setPalette}
          setFont={setFont}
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
                <circle cx="6" cy="6" r="2"/>
                <circle cx="14" cy="14" r="2"/>
                <line x1="6" y1="10" x2="6" y2="18"/>
                <line x1="14" y1="2" x2="14" y2="10"/>
              </g>
            </svg>
          </button>
        )}
      </div>
    </AuthContext.Provider>
  );
}

ReactDOM.createRoot(document.getElementById('root')).render(<App />);
