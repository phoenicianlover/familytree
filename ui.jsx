// Header, filters, timeline scrubber, side panel, search.

// Shared auth context (used by Header, SidePanel, and App).
const AuthContext = React.createContext({
  user: null,
  hasServer: false,
  login: async () => ({ ok: false, error: 'not wired' }),
  logout: async () => {},
  refreshFamily: async () => {}
});
window.AuthContext = AuthContext;

function Header({ family, onSearch, searchQuery, onClearSelection }) {
  const { user, hasServer, logout } = React.useContext(AuthContext);
  const [showLogin, setShowLogin] = React.useState(false);

  return (
    <header className="site-header">
      <div className="site-brand" onClick={onClearSelection}>
        <div className="brand-mark">
          <svg viewBox="0 0 40 40" width="32" height="32">
            <g fill="none" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round">
              <path d="M20 34 V20" />
              <path d="M20 20 Q14 14 8 10" />
              <path d="M20 20 Q26 14 32 10" />
              <path d="M20 26 Q15 24 10 23" />
              <path d="M20 26 Q25 24 30 23" />
            </g>
            <g fill="currentColor">
              <ellipse cx="8" cy="10" rx="3" ry="2" transform="rotate(-30 8 10)"/>
              <ellipse cx="32" cy="10" rx="3" ry="2" transform="rotate(30 32 10)"/>
              <ellipse cx="10" cy="23" rx="2.2" ry="1.5" transform="rotate(-20 10 23)"/>
              <ellipse cx="30" cy="23" rx="2.2" ry="1.5" transform="rotate(20 30 23)"/>
            </g>
          </svg>
        </div>
        <div>
          <div className="brand-title">The {family.surname} Family</div>
          <div className="brand-subtitle">{family.origin}</div>
        </div>
      </div>
      <div className="site-header-right">
        <div className="site-search">
          <svg viewBox="0 0 16 16" width="14" height="14" className="search-icon">
            <circle cx="7" cy="7" r="5" fill="none" stroke="currentColor" strokeWidth="1.4"/>
            <line x1="11" y1="11" x2="14" y2="14" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round"/>
          </svg>
          <input
            type="text"
            value={searchQuery}
            onChange={e => onSearch(e.target.value)}
            placeholder="Search the family…"
          />
          {searchQuery && <button className="search-clear" onClick={() => onSearch('')}>×</button>}
        </div>
        {hasServer && (
          <div className="site-auth">
            {user ? (
              <div className="auth-user">
                <span className="auth-user-name">{user.username}</span>
                <button className="auth-action" onClick={logout}>Sign out</button>
              </div>
            ) : (
              <button className="auth-action primary" onClick={() => setShowLogin(true)}>Sign in</button>
            )}
          </div>
        )}
      </div>
      {showLogin && <LoginModal onClose={() => setShowLogin(false)} />}
    </header>
  );
}

function LoginModal({ onClose }) {
  const { login } = React.useContext(AuthContext);
  const [username, setUsername] = React.useState('');
  const [password, setPassword] = React.useState('');
  const [error, setError] = React.useState('');
  const [busy, setBusy] = React.useState(false);

  React.useEffect(() => {
    const onKey = e => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  async function onSubmit(e) {
    e.preventDefault();
    setBusy(true); setError('');
    const res = await login(username, password);
    setBusy(false);
    if (res.ok) onClose();
    else setError(res.error || 'Login failed.');
  }

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <form className="modal login-modal" onSubmit={onSubmit} onClick={e => e.stopPropagation()}>
        <div className="modal-title">Sign in</div>
        <label className="modal-field">
          <span>Username</span>
          <input type="text" value={username} autoFocus required autoComplete="username"
            onChange={e => setUsername(e.target.value)} />
        </label>
        <label className="modal-field">
          <span>Password</span>
          <input type="password" value={password} required autoComplete="current-password"
            onChange={e => setPassword(e.target.value)} />
        </label>
        {error && <div className="modal-error">{error}</div>}
        <div className="modal-actions">
          <button type="button" className="modal-btn" onClick={onClose}>Cancel</button>
          <button type="submit" className="modal-btn primary" disabled={busy}>
            {busy ? 'Signing in…' : 'Sign in'}
          </button>
        </div>
      </form>
    </div>
  );
}

function FilterBar({ filter, setFilter, gens }) {
  return (
    <div className="filter-bar">
      <div className="filter-group">
        <label>Generation</label>
        <div className="chip-group">
          <button className={`chip ${filter.generation === 'all' ? 'active' : ''}`} onClick={() => setFilter(f => ({...f, generation: 'all'}))}>All</button>
          {gens.map(g => (
            <button key={g} className={`chip ${filter.generation === g ? 'active' : ''}`}
              onClick={() => setFilter(f => ({...f, generation: g}))}>{toRoman(g)}</button>
          ))}
        </div>
      </div>
      <div className="filter-group">
        <label>Living</label>
        <div className="chip-group">
          <button className={`chip ${filter.living === 'all' ? 'active' : ''}`} onClick={() => setFilter(f => ({...f, living: 'all'}))}>All</button>
          <button className={`chip ${filter.living === 'living' ? 'active' : ''}`} onClick={() => setFilter(f => ({...f, living: 'living'}))}>Living</button>
          <button className={`chip ${filter.living === 'deceased' ? 'active' : ''}`} onClick={() => setFilter(f => ({...f, living: 'deceased'}))}>Deceased</button>
        </div>
      </div>
    </div>
  );
}

function toRoman(n) {
  const table = ['', 'I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII'];
  return table[n] || String(n);
}

function TimelineScrubber({ year, setYear, minYear, maxYear, people }) {
  // Marks: dot per life event
  const marks = [];
  Object.values(people).forEach(p => {
    marks.push({ year: p.birth, kind: 'birth' });
    if (p.death) marks.push({ year: p.death, kind: 'death' });
  });

  const pct = v => ((v - minYear) / (maxYear - minYear)) * 100;

  const trackRef = React.useRef(null);
  const [dragging, setDragging] = React.useState(false);

  const yearFromEvent = e => {
    const rect = trackRef.current.getBoundingClientRect();
    const x = Math.max(0, Math.min(rect.width, e.clientX - rect.left));
    return Math.round(minYear + (x / rect.width) * (maxYear - minYear));
  };

  React.useEffect(() => {
    if (!dragging) return;
    const move = e => setYear(yearFromEvent(e));
    const up = () => setDragging(false);
    window.addEventListener('mousemove', move);
    window.addEventListener('mouseup', up);
    return () => { window.removeEventListener('mousemove', move); window.removeEventListener('mouseup', up); };
  }, [dragging]);

  return (
    <div className="timeline">
      <div className="timeline-label">
        <span className="timeline-word">Anno</span>
        <span className="timeline-year">{year}</span>
      </div>
      <div
        className="timeline-track"
        ref={trackRef}
        onMouseDown={e => { setDragging(true); setYear(yearFromEvent(e)); }}
      >
        <div className="timeline-ticks">
          {Array.from({ length: Math.floor((maxYear - minYear) / 10) + 1 }, (_, i) => {
            const y = minYear + i * 10;
            const isDecade = y % 50 === 0;
            return <div key={y} className={`tick ${isDecade ? 'decade' : ''}`} style={{ left: pct(y) + '%' }}>
              {isDecade && <span className="tick-label">{y}</span>}
            </div>;
          })}
        </div>
        <div className="timeline-fill" style={{ width: pct(year) + '%' }} />
        {marks.map((m, i) => (
          <div
            key={i}
            className={`timeline-mark ${m.kind}`}
            style={{ left: pct(m.year) + '%', opacity: year >= m.year ? 1 : 0.25 }}
          />
        ))}
        <div className="timeline-handle" style={{ left: pct(year) + '%' }}>
          <div className="handle-dot" />
        </div>
      </div>
      <button className="timeline-reset" onClick={() => setYear(maxYear)}>Present</button>
    </div>
  );
}

function SidePanel({ person, people, onClose, onSelect }) {
  if (!person) return null;
  const { user, refreshFamily } = React.useContext(AuthContext);
  const [uploading, setUploading] = React.useState(false);
  const [uploadError, setUploadError] = React.useState('');
  const fileInputRef = React.useRef(null);

  const spouse = person.spouse ? people[person.spouse] : null;
  const parents = (person.parents || []).map(pid => people[pid]).filter(Boolean);
  const children = (person.children || []).map(cid => people[cid]).filter(Boolean);
  const siblings = parents.length
    ? [...new Set(parents.flatMap(p => p.children))]
        .map(id => people[id])
        .filter(p => p && p.id !== person.id)
    : [];

  async function onFileChosen(e) {
    const file = e.target.files && e.target.files[0];
    e.target.value = '';
    if (!file) return;
    setUploading(true); setUploadError('');
    try {
      const fd = new FormData();
      fd.append('portrait', file);
      const r = await fetch(`/api/people/${encodeURIComponent(person.id)}/portrait`, {
        method: 'POST',
        body: fd
      });
      if (!r.ok) {
        const j = await r.json().catch(() => ({}));
        throw new Error(j.error || `Upload failed (${r.status}).`);
      }
      await refreshFamily();
    } catch (err) {
      setUploadError(err.message);
    } finally {
      setUploading(false);
    }
  }

  return (
    <aside className="side-panel" key={person.id}>
      <button className="panel-close" onClick={onClose} aria-label="Close">×</button>

      <div className="panel-header">
        <div className="panel-portrait" style={{ borderColor: person.color + '77' }}>
          {person.photo ? (
            <img className="panel-real-photo" src={person.photo} alt={person.name} />
          ) : (person.id.charCodeAt(1) % 2 === 0) ? (
            <div className="panel-photo" style={{
              background: `radial-gradient(ellipse at 50% 35%, ${person.color}88, ${person.color}cc 50%, ${person.color}44 100%)`
            }}>
              <svg viewBox="0 0 100 100" width="100%" height="100%">
                <ellipse cx="50" cy="40" rx="18" ry="21" fill={person.color} opacity="0.65"/>
                <path d="M 18 100 Q 18 70 50 68 Q 82 70 82 100 Z" fill={person.color} opacity="0.65"/>
              </svg>
              <div className="panel-initials-overlay">{person.initials}</div>
            </div>
          ) : (
            <div className="panel-monogram" style={{ color: person.color }}>
              {person.initials}
            </div>
          )}
        </div>
        <div className="panel-meta">
          <div className="panel-name">{person.name}</div>
          <div className="panel-dates">
            <span>{person.birth}</span>
            <span className="dash">—</span>
            <span>{person.death || '·'}</span>
            {person.death == null && <span className="living-dot">Living</span>}
          </div>
          <div className="panel-role">{person.role}</div>
          <div className="panel-place">{person.place}</div>
          {user && (
            <div className="panel-upload">
              <button
                type="button"
                className="panel-upload-btn"
                onClick={() => fileInputRef.current?.click()}
                disabled={uploading}
              >
                {uploading ? 'Uploading…' : (person.photo ? 'Change portrait' : 'Add portrait')}
              </button>
              <input
                ref={fileInputRef}
                type="file"
                accept="image/jpeg,image/png,image/webp,image/gif"
                style={{ display: 'none' }}
                onChange={onFileChosen}
              />
              {uploadError && <div className="panel-upload-error">{uploadError}</div>}
            </div>
          )}
        </div>
      </div>

      <div className="panel-bio">{person.bio}</div>

      <div className="panel-section">
        <div className="panel-section-label">The story</div>
        <p className="panel-narrative">{person.narrative}</p>
      </div>

      {person.photos && person.photos.length > 0 && (
        <div className="panel-section">
          <div className="panel-section-label">Photographs</div>
          <div className="panel-gallery">
            {person.photos.map(src => (
              <a key={src} href={src} target="_blank" rel="noopener noreferrer">
                <img src={src} alt="" loading="lazy" />
              </a>
            ))}
          </div>
        </div>
      )}

      {person.documents && person.documents.length > 0 && (
        <div className="panel-section">
          <div className="panel-section-label">Documents</div>
          <ul className="panel-documents">
            {person.documents.map(d => (
              <li key={d.path}>
                <a href={d.path} target="_blank" rel="noopener noreferrer">{d.name}</a>
              </li>
            ))}
          </ul>
        </div>
      )}

      {(spouse || parents.length > 0 || children.length > 0 || siblings.length > 0) && (
        <div className="panel-section">
          <div className="panel-section-label">Relations</div>
          <div className="relations">
            {spouse && <RelationRow label="Married to" people={[spouse]} onSelect={onSelect} />}
            {parents.length > 0 && <RelationRow label="Parents" people={parents} onSelect={onSelect} />}
            {siblings.length > 0 && <RelationRow label="Siblings" people={siblings} onSelect={onSelect} />}
            {children.length > 0 && <RelationRow label="Children" people={children} onSelect={onSelect} />}
          </div>
        </div>
      )}
    </aside>
  );
}

function RelationRow({ label, people, onSelect }) {
  return (
    <div className="relation-row">
      <div className="relation-label">{label}</div>
      <div className="relation-people">
        {people.map(p => (
          <button key={p.id} className="relation-chip" onClick={() => onSelect(p.id)}>
            <span className="relation-mono" style={{ background: p.color + '22', color: p.color }}>{p.initials}</span>
            <span className="relation-name">{p.name}</span>
            <span className="relation-dates">{p.birth}{p.death ? `–${p.death}` : '–'}</span>
          </button>
        ))}
      </div>
    </div>
  );
}

function TweaksPanel({ palette, font, setPalette, setFont, visible }) {
  if (!visible) return null;
  const palettes = [
    { id: 'sage', label: 'Sage', swatch: ['#e9e4d4', '#6b7a4f', '#4a5238'] },
    { id: 'parchment', label: 'Parchment', swatch: ['#f3ecd9', '#8b6f3f', '#3a2f1f'] },
    { id: 'forest', label: 'Forest', swatch: ['#1d2a1f', '#7a9a6a', '#d8e0c8'] },
    { id: 'linen', label: 'Linen', swatch: ['#f6f1e7', '#5a6b4a', '#2a2a22'] }
  ];
  const fonts = [
    { id: 'editorial', label: 'Editorial', sample: 'Aa', desc: 'Serif headings' },
    { id: 'botanical', label: 'Botanical', sample: 'Aa', desc: 'Serif + italic' },
    { id: 'modern', label: 'Modern', sample: 'Aa', desc: 'Sans-serif' }
  ];

  return (
    <div className="tweaks-panel">
      <div className="tweaks-title">Tweaks</div>
      <div className="tweaks-section">
        <div className="tweaks-label">Palette</div>
        <div className="palette-options">
          {palettes.map(p => (
            <button key={p.id} className={`palette-option ${palette === p.id ? 'active' : ''}`} onClick={() => setPalette(p.id)}>
              <div className="palette-swatches">
                {p.swatch.map((c, i) => <div key={i} style={{ background: c }} />)}
              </div>
              <div className="palette-label">{p.label}</div>
            </button>
          ))}
        </div>
      </div>
      <div className="tweaks-section">
        <div className="tweaks-label">Typography</div>
        <div className="font-options">
          {fonts.map(f => (
            <button key={f.id} className={`font-option font-preview-${f.id} ${font === f.id ? 'active' : ''}`} onClick={() => setFont(f.id)}>
              <div className="font-sample">{f.sample}</div>
              <div className="font-label">{f.label}</div>
              <div className="font-desc">{f.desc}</div>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}

Object.assign(window, { Header, FilterBar, TimelineScrubber, SidePanel, TweaksPanel, toRoman });
