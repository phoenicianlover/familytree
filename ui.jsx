// Header, filters, timeline scrubber, side panel, search.

// Shared auth context (used by Header, SidePanel, and App).
const AuthContext = React.createContext({
  user: null,
  hasServer: false,
  login: async () => ({ ok: false, error: 'not wired' }),
  logout: async () => {},
  refreshFamily: async () => {},
  defaults: { male: [], female: [] },
  replacePersonLocal: () => {},
  patchPersonLocal: () => {},
  removePersonLocal: () => {},
  patchDefaultsLocal: () => {}
});
window.AuthContext = AuthContext;

function prettyFieldLabel(field) {
  return ({
    name: 'name',
    birth: 'birth year',
    death: 'death year',
    role: 'role',
    place: 'place',
    sex: 'sex',
    bio: 'short bio',
    narrative: 'story'
  })[field] || field;
}

function focusableElements(container) {
  if (!container) return [];
  return [...container.querySelectorAll(
    'a[href], button:not([disabled]), textarea:not([disabled]), input:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])'
  )].filter(el => !el.hasAttribute('disabled') && el.getAttribute('aria-hidden') !== 'true');
}

function activateWithKeyboard(e, callback) {
  if (e.key !== 'Enter' && e.key !== ' ') return;
  e.preventDefault();
  callback();
}

function ModalShell({ title, onClose, className, children, contentTag = 'div', initialFocusRef, ...contentProps }) {
  const ContentTag = contentTag;
  const titleId = React.useId();
  const dialogRef = React.useRef(null);
  const openerRef = React.useRef(null);

  React.useEffect(() => {
    openerRef.current = document.activeElement;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const raf = window.requestAnimationFrame(() => {
      const target = initialFocusRef?.current || focusableElements(dialogRef.current)[0] || dialogRef.current;
      target?.focus();
    });
    return () => {
      window.cancelAnimationFrame(raf);
      document.body.style.overflow = prevOverflow;
      if (openerRef.current && openerRef.current.focus) openerRef.current.focus();
    };
  }, []);

  function onKeyDown(e) {
    if (e.key === 'Escape') {
      e.preventDefault();
      onClose();
      return;
    }
    if (e.key !== 'Tab') return;
    const focusables = focusableElements(dialogRef.current);
    if (!focusables.length) {
      e.preventDefault();
      return;
    }
    const first = focusables[0];
    const last = focusables[focusables.length - 1];
    if (e.shiftKey && document.activeElement === first) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && document.activeElement === last) {
      e.preventDefault();
      first.focus();
    }
  }

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <ContentTag
        {...contentProps}
        ref={dialogRef}
        className={`modal ${className || ''}`.trim()}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        onClick={e => e.stopPropagation()}
        onKeyDown={onKeyDown}
        tabIndex={-1}
      >
        <div id={titleId} className="modal-title">{title}</div>
        {children}
      </ContentTag>
    </div>
  );
}

function Header({
  family,
  onSearch,
  onSearchSubmit,
  searchQuery,
  searchResultCount,
  activeSearchIndex,
  onClearSelection,
  onAddPerson
}) {
  const { user, hasServer, logout } = React.useContext(AuthContext);
  const [showLogin, setShowLogin] = React.useState(false);
  const [showAdmin, setShowAdmin] = React.useState(false);
  const searchStatus = searchQuery
    ? (searchResultCount ? `${activeSearchIndex >= 0 ? activeSearchIndex + 1 : 0}/${searchResultCount}` : '0')
    : '';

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
        <form
          className="site-search"
          onSubmit={e => {
            e.preventDefault();
            onSearchSubmit?.();
          }}
        >
          <button type="submit" className="search-submit" aria-label="Find next match" title="Find next match">
            <svg viewBox="0 0 16 16" width="14" height="14" className="search-icon">
              <circle cx="7" cy="7" r="5" fill="none" stroke="currentColor" strokeWidth="1.4"/>
              <line x1="11" y1="11" x2="14" y2="14" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round"/>
            </svg>
          </button>
          <input
            type="text"
            value={searchQuery}
            onChange={e => onSearch(e.target.value)}
            placeholder="Search the family..."
          />
          {searchStatus && <div className="search-status" aria-live="polite">{searchStatus}</div>}
          {searchQuery && <button type="button" className="search-clear" onClick={() => onSearch('')}>&times;</button>}
        </form>
        {user && onAddPerson && (
          <button className="auth-action" onClick={onAddPerson}>+ Add person</button>
        )}
        {hasServer && (
          <div className="site-auth">
            {user ? (
              <div className="auth-user">
                <button className="auth-action" onClick={() => setShowAdmin(true)} title="Manage users">
                  {user.username}
                </button>
                <button className="auth-action" onClick={logout}>Sign out</button>
              </div>
            ) : (
              <button className="auth-action primary" onClick={() => setShowLogin(true)}>Sign in</button>
            )}
          </div>
        )}
      </div>
      {showLogin && <LoginModal onClose={() => setShowLogin(false)} />}
      {showAdmin && user && <AdminModal currentUser={user.username} onClose={() => setShowAdmin(false)} />}
    </header>
  );
}
function AdminModal({ currentUser, onClose }) {
  const { defaults, patchDefaultsLocal } = React.useContext(AuthContext);
  const [users, setUsers] = React.useState(null);
  const [error, setError] = React.useState('');
  const [busy, setBusy] = React.useState(false);
  const [creating, setCreating] = React.useState({ username: '', password: '' });
  const [resetting, setResetting] = React.useState({});
  const [resetDone, setResetDone] = React.useState({});
  const [defaultUploading, setDefaultUploading] = React.useState('');

  async function loadUsers() {
    try {
      const r = await fetch('/api/users', { credentials: 'same-origin' });
      if (!r.ok) throw new Error(`Failed to load users (${r.status}).`);
      setUsers((await r.json()).users);
    } catch (err) { setError(err.message); }
  }

  React.useEffect(() => { loadUsers(); }, []);

  async function uploadDefault(sex, file) {
    if (!file) return;
    setDefaultUploading(sex); setError('');
    try {
      const fd = new FormData();
      fd.append('placeholder', file);
      const r = await fetch(`/api/defaults/${sex}`, {
        method: 'POST', credentials: 'same-origin', body: fd
      });
      if (!r.ok) {
        const j = await r.json().catch(() => ({}));
        throw new Error(j.error || `Upload failed (${r.status}).`);
      }
      const j = await r.json();
      patchDefaultsLocal(current => ({
        ...current,
        [sex]: [...(current[sex] || []), { name: j.name, path: j.path }].sort((a, b) => a.name.localeCompare(b.name))
      }));
    } catch (err) { setError(err.message); }
    finally { setDefaultUploading(''); }
  }

  async function deleteDefault(sex, name) {
    if (!window.confirm('Remove this default portrait?')) return;
    setError('');
    try {
      const r = await fetch(`/api/defaults/${sex}/${encodeURIComponent(name)}`, {
        method: 'DELETE', credentials: 'same-origin'
      });
      if (!r.ok) {
        const j = await r.json().catch(() => ({}));
        throw new Error(j.error || `Delete failed (${r.status}).`);
      }
      patchDefaultsLocal(current => ({
        ...current,
        [sex]: (current[sex] || []).filter(item => item.name !== name)
      }));
    } catch (err) { setError(err.message); }
  }

  async function createUser(e) {
    e.preventDefault();
    setBusy(true); setError('');
    try {
      const r = await fetch('/api/users', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(creating)
      });
      if (!r.ok) {
        const j = await r.json().catch(() => ({}));
        throw new Error(j.error || `Failed (${r.status}).`);
      }
      setCreating({ username: '', password: '' });
      await loadUsers();
    } catch (err) { setError(err.message); }
    finally { setBusy(false); }
  }

  async function deleteUser(username) {
    if (!window.confirm(`Delete user '${username}'? They will immediately lose access.`)) return;
    setError('');
    try {
      const r = await fetch(`/api/users/${encodeURIComponent(username)}`, {
        method: 'DELETE',
        credentials: 'same-origin'
      });
      if (!r.ok) {
        const j = await r.json().catch(() => ({}));
        throw new Error(j.error || `Failed (${r.status}).`);
      }
      await loadUsers();
    } catch (err) { setError(err.message); }
  }

  async function resetPassword(username) {
    const newPw = resetting[username];
    if (!newPw || newPw.length < 8) {
      setError('New password must be at least 8 characters.');
      return;
    }
    setError('');
    try {
      const r = await fetch(`/api/users/${encodeURIComponent(username)}/password`, {
        method: 'PUT',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password: newPw })
      });
      if (!r.ok) {
        const j = await r.json().catch(() => ({}));
        throw new Error(j.error || `Failed (${r.status}).`);
      }
      setResetting(r => ({ ...r, [username]: '' }));
      setResetDone(d => ({ ...d, [username]: true }));
      setTimeout(() => setResetDone(d => ({ ...d, [username]: false })), 2500);
    } catch (err) { setError(err.message); }
  }

  return (
    <ModalShell title="Users" onClose={onClose} className="add-person-modal">

        {users === null ? (
          <div className="field-empty">Loading…</div>
        ) : (
          <div className="users-list">
            {users.map(u => (
              <div key={u.username} className="user-row">
                <div className="user-info">
                  <div className="user-name">
                    {u.username}
                    {u.username === currentUser && <span className="user-you">you</span>}
                  </div>
                  <div className="user-meta">Created {new Date(u.createdAt).toLocaleDateString()}</div>
                </div>
                <div className="user-actions">
                  <input
                    type="password"
                    placeholder="New password"
                    value={resetting[u.username] || ''}
                    onChange={e => setResetting(r => ({ ...r, [u.username]: e.target.value }))}
                    autoComplete="new-password"
                  />
                  <button type="button" onClick={() => resetPassword(u.username)}>
                    {resetDone[u.username] ? 'Reset ✓' : 'Reset'}
                  </button>
                  {u.username !== currentUser && (
                    <button type="button" className="user-delete" onClick={() => deleteUser(u.username)}>Delete</button>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}

        <div className="users-create">
          <div className="users-create-title">Add new user</div>
          <form onSubmit={createUser} className="users-create-form">
            <input
              type="text"
              placeholder="Username"
              value={creating.username}
              onChange={e => setCreating(c => ({ ...c, username: e.target.value }))}
              autoComplete="off"
              required
            />
            <input
              type="password"
              placeholder="Password (min 8)"
              value={creating.password}
              onChange={e => setCreating(c => ({ ...c, password: e.target.value }))}
              autoComplete="new-password"
              required
            />
            <button type="submit" className="modal-btn primary" disabled={busy}>
              {busy ? 'Adding…' : 'Add'}
            </button>
          </form>
        </div>

        <div className="defaults-section">
          <div className="users-create-title">Default portraits</div>
          <div className="defaults-help">Used when a person has no uploaded portrait. Picked by sex.</div>
          <div className="defaults-group">
            {['male', 'female'].map(sex => (
              <div key={sex} className="defaults-col">
                <div className="defaults-col-label">{sex === 'male' ? 'Male' : 'Female'}</div>
                <div className="defaults-grid">
                  {(defaults[sex] || []).map(d => (
                    <div key={d.name} className="defaults-item">
                      <img src={d.path} alt="" />
                      <button
                        type="button"
                        className="defaults-remove"
                        onClick={() => deleteDefault(sex, d.name)}
                        title="Remove"
                        aria-label="Remove"
                      >×</button>
                    </div>
                  ))}
                  <label className={`defaults-add ${defaultUploading === sex ? 'uploading' : ''}`} title={`Add ${sex} default`}>
                    {defaultUploading === sex ? '…' : '+'}
                    <input
                      type="file"
                      accept="image/jpeg,image/png,image/webp,image/gif"
                      style={{ display: 'none' }}
                      onChange={e => { uploadDefault(sex, e.target.files[0]); e.target.value = ''; }}
                    />
                  </label>
                </div>
              </div>
            ))}
          </div>
        </div>

        {error && <div className="modal-error">{error}</div>}

        <div className="modal-actions">
          <button type="button" className="modal-btn" onClick={onClose}>Close</button>
        </div>
    </ModalShell>
  );
}

function RelationshipsModal({ person, people, onClose, onSaved }) {
  const [spouse, setSpouse] = React.useState(person.spouse || '');
  const [parents, setParents] = React.useState([...(person.parents || [])]);
  const [children, setChildren] = React.useState([...(person.children || [])]);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState('');
  const spouseInputRef = React.useRef(null);

  function toggleParent(id) {
    setParents(ps => ps.includes(id) ? ps.filter(p => p !== id) : (ps.length >= 2 ? ps : [...ps, id]));
  }
  function toggleChild(id) {
    setChildren(cs => cs.includes(id) ? cs.filter(c => c !== id) : [...cs, id]);
  }

  async function onSubmit(e) {
    e.preventDefault();
    setBusy(true); setError('');
    try {
      const r = await fetch(`/api/people/${encodeURIComponent(person.id)}/relationships`, {
        method: 'PUT',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ spouse: spouse || null, parents, children })
      });
      if (!r.ok) {
        const j = await r.json().catch(() => ({}));
        throw new Error(j.error || `Save failed (${r.status}).`);
      }
      await onSaved();
      onClose();
    } catch (err) { setError(err.message); }
    finally { setBusy(false); }
  }

  const others = Object.values(people)
    .filter(p => p.id !== person.id)
    .sort((a, b) => (a.name || '').localeCompare(b.name || ''));

  return (
      <ModalShell title={`Relations · ${person.name}`} onClose={onClose} className="add-person-modal" contentTag="form" onSubmit={onSubmit}>

        <label className="modal-field">
          <span>Spouse</span>
          <select ref={spouseInputRef} value={spouse} onChange={e => setSpouse(e.target.value)}>
            <option value="">— none —</option>
            {others.map(p => (
              <option key={p.id} value={p.id}>{p.name}{p.birth ? ` (${p.birth})` : ''}</option>
            ))}
          </select>
        </label>

        <div className="modal-field">
          <span>Parents (up to 2)</span>
          <div className="modal-parent-picker">
            {others.length === 0 && <span className="field-empty">No other people yet.</span>}
            {others.map(p => (
              <label
                key={p.id}
                className={`parent-chip ${parents.includes(p.id) ? 'selected' : ''}`}
                tabIndex={0}
                role="checkbox"
                aria-checked={parents.includes(p.id)}
                onKeyDown={e => activateWithKeyboard(e, () => toggleParent(p.id))}
              >
                <input type="checkbox" checked={parents.includes(p.id)} onChange={() => toggleParent(p.id)} />
                <span>{p.name}</span>
              </label>
            ))}
          </div>
        </div>

        <div className="modal-field">
          <span>Children</span>
          <div className="modal-parent-picker">
            {others.length === 0 && <span className="field-empty">No other people yet.</span>}
            {others.map(p => (
              <label
                key={p.id}
                className={`parent-chip ${children.includes(p.id) ? 'selected' : ''}`}
                tabIndex={0}
                role="checkbox"
                aria-checked={children.includes(p.id)}
                onKeyDown={e => activateWithKeyboard(e, () => toggleChild(p.id))}
              >
                <input type="checkbox" checked={children.includes(p.id)} onChange={() => toggleChild(p.id)} />
                <span>{p.name}</span>
              </label>
            ))}
          </div>
        </div>

        {error && <div className="modal-error">{error}</div>}

        <div className="modal-actions">
          <button type="button" className="modal-btn" onClick={onClose} disabled={busy}>Cancel</button>
          <button type="submit" className="modal-btn primary" disabled={busy}>
            {busy ? 'Saving…' : 'Save relations'}
          </button>
        </div>
      </ModalShell>
  );
}

function AddPersonModal({ people, onClose, onAdded }) {
  const [form, setForm] = React.useState({
    name: '', sex: '', birth: '', death: '', role: '', place: '',
    bio: '', narrative: '', parents: [], spouse: ''
  });
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState('');
  const nameInputRef = React.useRef(null);

  function setField(k, v) { setForm(f => ({ ...f, [k]: v })); }
  function toggleParent(id) {
    setForm(f => {
      if (f.parents.includes(id)) return { ...f, parents: f.parents.filter(p => p !== id) };
      if (f.parents.length >= 2) return f;
      return { ...f, parents: [...f.parents, id] };
    });
  }

  function validYear(s) {
    if (!s) return { ok: true, value: null };
    const n = parseInt(s, 10);
    if (!Number.isInteger(n) || n < 0 || n > 9999) return { ok: false };
    return { ok: true, value: n };
  }

  async function onSubmit(e) {
    e.preventDefault();
    setBusy(true); setError('');
    try {
      if (!form.name.trim()) throw new Error('Name is required.');
      const b = validYear(form.birth.trim());
      const d = validYear(form.death.trim());
      if (!b.ok) throw new Error('Birth year must be 0–9999.');
      if (!d.ok) throw new Error('Death year must be 0–9999.');

      const body = { name: form.name.trim() };
      if (form.sex === 'M' || form.sex === 'F') body.sex = form.sex;
      if (b.value != null) body.birth = b.value;
      if (d.value != null) body.death = d.value;
      if (form.role.trim()) body.role = form.role.trim();
      if (form.place.trim()) body.place = form.place.trim();
      if (form.bio.trim()) body.bio = form.bio.trim();
      if (form.narrative.trim()) body.narrative = form.narrative.trim();
      if (form.parents.length) body.parents = form.parents;
      if (form.spouse) body.spouse = form.spouse;

      const r = await fetch('/api/people', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body)
      });
      if (!r.ok) {
        const j = await r.json().catch(() => ({}));
        throw new Error(j.error || `Failed (${r.status}).`);
      }
      const j = await r.json();
      await onAdded(j.person.id);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  const sortedPeople = Object.values(people).sort((a, b) => (a.name || '').localeCompare(b.name || ''));

  return (
      <ModalShell title="Add a person" onClose={onClose} className="add-person-modal" contentTag="form" onSubmit={onSubmit} initialFocusRef={nameInputRef}>

        <label className="modal-field">
          <span>Name</span>
          <input ref={nameInputRef} type="text" required value={form.name}
            onChange={e => setField('name', e.target.value)} />
        </label>

        <div className="modal-row">
          <label className="modal-field">
            <span>Born</span>
            <input type="text" inputMode="numeric" placeholder="Year" value={form.birth}
              onChange={e => setField('birth', e.target.value)} />
          </label>
          <label className="modal-field">
            <span>Died</span>
            <input type="text" inputMode="numeric" placeholder="Blank if living" value={form.death}
              onChange={e => setField('death', e.target.value)} />
          </label>
        </div>

        <label className="modal-field">
          <span>Sex</span>
          <select value={form.sex} onChange={e => setField('sex', e.target.value)}>
            <option value="">— unknown —</option>
            <option value="M">Male</option>
            <option value="F">Female</option>
          </select>
        </label>

        <label className="modal-field">
          <span>Role</span>
          <input type="text" value={form.role} placeholder="Occupation or note"
            onChange={e => setField('role', e.target.value)} />
        </label>

        <label className="modal-field">
          <span>Place</span>
          <input type="text" value={form.place} placeholder="Where they lived"
            onChange={e => setField('place', e.target.value)} />
        </label>

        {sortedPeople.length > 0 && (
          <label className="modal-field">
            <span>Spouse</span>
            <select value={form.spouse} onChange={e => setField('spouse', e.target.value)}>
              <option value="">— none —</option>
              {sortedPeople.map(p => (
                <option key={p.id} value={p.id}>{p.name}{p.birth ? ` (${p.birth})` : ''}</option>
              ))}
            </select>
          </label>
        )}

        {sortedPeople.length > 0 && (
          <div className="modal-field">
            <span>Parents (choose up to 2)</span>
            <div className="modal-parent-picker">
              {sortedPeople.map(p => (
                <label
                  key={p.id}
                  className={`parent-chip ${form.parents.includes(p.id) ? 'selected' : ''}`}
                  tabIndex={0}
                  role="checkbox"
                  aria-checked={form.parents.includes(p.id)}
                  onKeyDown={e => activateWithKeyboard(e, () => toggleParent(p.id))}
                >
                  <input type="checkbox" checked={form.parents.includes(p.id)}
                    onChange={() => toggleParent(p.id)} />
                  <span>{p.name}</span>
                </label>
              ))}
            </div>
          </div>
        )}

        <label className="modal-field">
          <span>Bio (short)</span>
          <input type="text" value={form.bio}
            onChange={e => setField('bio', e.target.value)} />
        </label>

        <label className="modal-field">
          <span>Narrative</span>
          <textarea rows={4} value={form.narrative}
            onChange={e => setField('narrative', e.target.value)} />
        </label>

        {error && <div className="modal-error">{error}</div>}

        <div className="modal-actions">
          <button type="button" className="modal-btn" onClick={onClose} disabled={busy}>Cancel</button>
          <button type="submit" className="modal-btn primary" disabled={busy}>
            {busy ? 'Saving…' : 'Add person'}
          </button>
        </div>
      </ModalShell>
  );
}

// Inline click-to-edit for a single person field. When the user is logged in,
// the passed child becomes clickable; clicking swaps it for an input/textarea
// with Save/Cancel. PUTs /api/people/:id with { [field]: value } on save.
function EditableField({ person, field, value, number, multi, select, options, placeholder, rows, children }) {
  const { user, replacePersonLocal } = React.useContext(AuthContext);
  const [editing, setEditing] = React.useState(false);
  const [draft, setDraft] = React.useState('');
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState('');
  const inputRef = React.useRef(null);
  const triggerRef = React.useRef(null);

  function restoreFocus() {
    window.requestAnimationFrame(() => triggerRef.current?.focus());
  }

  function startEdit(e) {
    if (!user) return;
    if (e && e.stopPropagation) e.stopPropagation();
    if (e?.currentTarget) triggerRef.current = e.currentTarget;
    setDraft(value == null ? '' : String(value));
    setError('');
    setEditing(true);
  }

  React.useEffect(() => {
    if (editing && inputRef.current) {
      inputRef.current.focus();
      if (!multi && inputRef.current.select) inputRef.current.select();
    }
  }, [editing, multi]);

  async function save() {
    setBusy(true); setError('');
    try {
      let body;
      if (number) {
        const t = draft.trim();
        if (t === '') body = { [field]: null };
        else {
          const n = parseInt(t, 10);
          if (!Number.isInteger(n) || n < 0 || n > 9999) throw new Error('Year must be 0–9999.');
          body = { [field]: n };
        }
      } else if (select) {
        body = { [field]: draft === '' ? null : draft };
      } else {
        if (field === 'name' && !draft.trim()) throw new Error('Name cannot be empty.');
        body = { [field]: draft };
      }
      const r = await fetch(`/api/people/${encodeURIComponent(person.id)}`, {
        method: 'PUT',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body)
      });
      if (!r.ok) {
        const j = await r.json().catch(() => ({}));
        throw new Error(j.error || `Save failed (${r.status}).`);
      }
      const j = await r.json();
      if (j.person) replacePersonLocal(j.person);
      setEditing(false);
      restoreFocus();
    } catch (e) { setError(e.message); }
    finally { setBusy(false); }
  }

  function cancel() {
    setEditing(false);
    setError('');
    restoreFocus();
  }

  function onKeyDown(e) {
    if (e.key === 'Escape') { e.preventDefault(); cancel(); }
    else if (e.key === 'Enter' && !multi) { e.preventDefault(); save(); }
    else if (e.key === 'Enter' && multi && (e.ctrlKey || e.metaKey)) { e.preventDefault(); save(); }
  }

  if (!editing) {
    if (!user) return children;
    const child = React.Children.only(children);
    const label = `Edit ${prettyFieldLabel(field)} for ${person.name}`;
    return React.cloneElement(child, {
      className: `${child.props.className || ''} editable can-edit`.trim(),
      ref: triggerRef,
      tabIndex: 0,
      role: 'button',
      'aria-label': label,
      'aria-keyshortcuts': 'Enter Space',
      onClick: e => {
        child.props.onClick?.(e);
        if (!e.defaultPrevented) startEdit(e);
      },
      onKeyDown: e => {
        child.props.onKeyDown?.(e);
        if (!e.defaultPrevented) activateWithKeyboard(e, () => startEdit(e));
      },
      title: label
    });
  }

  return (
    <div className={`editable-editor ${multi ? 'block' : 'inline'}`}>
      {multi ? (
        <textarea
          ref={inputRef}
          className="editable-textarea"
          value={draft}
          onChange={e => setDraft(e.target.value)}
          onKeyDown={onKeyDown}
          placeholder={placeholder}
          disabled={busy}
          rows={rows || 5}
          aria-label={`Edit ${prettyFieldLabel(field)} for ${person.name}`}
          aria-keyshortcuts="Control+Enter Meta+Enter Escape"
        />
      ) : select ? (
        <select
          ref={inputRef}
          className="editable-input"
          value={draft}
          onChange={e => setDraft(e.target.value)}
          onKeyDown={onKeyDown}
          disabled={busy}
          aria-label={`Edit ${prettyFieldLabel(field)} for ${person.name}`}
          aria-keyshortcuts="Enter Escape"
        >
          {(options || []).map(o => (
            <option key={o.value == null ? 'null' : o.value} value={o.value == null ? '' : o.value}>{o.label}</option>
          ))}
        </select>
      ) : (
        <input
          ref={inputRef}
          className="editable-input"
          type="text"
          inputMode={number ? 'numeric' : undefined}
          value={draft}
          onChange={e => setDraft(e.target.value)}
          onKeyDown={onKeyDown}
          placeholder={placeholder}
          disabled={busy}
          style={number ? { width: '6ch' } : undefined}
          aria-label={`Edit ${prettyFieldLabel(field)} for ${person.name}`}
          aria-keyshortcuts="Enter Escape"
        />
      )}
      <div className="editable-actions">
        <button type="button" className="editable-btn" onClick={cancel} disabled={busy}>Cancel</button>
        <button type="button" className="editable-btn primary" onClick={save} disabled={busy}>
          {busy ? 'Saving…' : 'Save'}
        </button>
      </div>
      {error && <div className="editable-error" role="alert">{error}</div>}
    </div>
  );
}

function LoginModal({ onClose }) {
  const { login } = React.useContext(AuthContext);
  const [username, setUsername] = React.useState('');
  const [password, setPassword] = React.useState('');
  const [error, setError] = React.useState('');
  const [busy, setBusy] = React.useState(false);
  const usernameInputRef = React.useRef(null);

  async function onSubmit(e) {
    e.preventDefault();
    setBusy(true); setError('');
    const res = await login(username, password);
    setBusy(false);
    if (res.ok) onClose();
    else setError(res.error || 'Login failed.');
  }

  return (
    <ModalShell
      title="Sign in"
      onClose={onClose}
      className="login-modal"
      contentTag="form"
      onSubmit={onSubmit}
      initialFocusRef={usernameInputRef}
    >
        <label className="modal-field">
          <span>Username</span>
          <input ref={usernameInputRef} type="text" value={username} required autoComplete="username"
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
    </ModalShell>
  );
}

function FilterBar({ filter, setFilter, gens, lineScopeName, onClearLineScope }) {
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
      {lineScopeName && onClearLineScope && (
        <div className="filter-group filter-group-scope">
          <label>View</label>
          <div className="chip-group chip-group-scope">
            <div className="scope-pill">Descendants of {lineScopeName}</div>
            <button className="chip" onClick={onClearLineScope}>Full tree</button>
          </div>
        </div>
      )}
    </div>
  );
}

function toRoman(n) {
  if (!Number.isInteger(n) || n < 1 || n > 3999) return String(n);
  const map = [
    [1000, 'M'], [900, 'CM'], [500, 'D'], [400, 'CD'],
    [100, 'C'], [90, 'XC'], [50, 'L'], [40, 'XL'],
    [10, 'X'], [9, 'IX'], [5, 'V'], [4, 'IV'], [1, 'I']
  ];
  let out = '';
  for (const [v, s] of map) {
    while (n >= v) { out += s; n -= v; }
  }
  return out;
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

function SidePanel({ person, people, defaults, onClose, onSelect }) {
  if (!person) return null;
  const { user, refreshFamily, patchPersonLocal } = React.useContext(AuthContext);
  const [uploading, setUploading] = React.useState(false);
  const [uploadError, setUploadError] = React.useState('');
  const [removingPortrait, setRemovingPortrait] = React.useState(false);
  const [deleting, setDeleting] = React.useState(false);
  const [deleteError, setDeleteError] = React.useState('');
  const [showRels, setShowRels] = React.useState(false);
  const [photoUploading, setPhotoUploading] = React.useState(false);
  const [photoError, setPhotoError] = React.useState('');
  const [docUploading, setDocUploading] = React.useState(false);
  const [docError, setDocError] = React.useState('');
  const fileInputRef = React.useRef(null);
  const photoInputRef = React.useRef(null);
  const docInputRef = React.useRef(null);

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
        credentials: 'same-origin',
        body: fd
      });
      if (!r.ok) {
        const j = await r.json().catch(() => ({}));
        throw new Error(j.error || `Upload failed (${r.status}).`);
      }
      const j = await r.json();
      patchPersonLocal(person.id, current => ({ ...current, photo: j.path }));
    } catch (err) {
      setUploadError(err.message);
    } finally {
      setUploading(false);
    }
  }

  async function onPortraitRemove() {
    if (!window.confirm('Remove portrait?')) return;
    setRemovingPortrait(true); setUploadError('');
    try {
      const r = await fetch(`/api/people/${encodeURIComponent(person.id)}/portrait`, {
        method: 'DELETE',
        credentials: 'same-origin'
      });
      if (!r.ok) {
        const j = await r.json().catch(() => ({}));
        throw new Error(j.error || `Remove failed (${r.status}).`);
      }
      patchPersonLocal(person.id, current => ({ ...current, photo: null }));
    } catch (err) {
      setUploadError(err.message);
    } finally {
      setRemovingPortrait(false);
    }
  }

  async function onPhotoChosen(e) {
    const file = e.target.files && e.target.files[0];
    e.target.value = '';
    if (!file) return;
    setPhotoUploading(true); setPhotoError('');
    try {
      const fd = new FormData();
      fd.append('photo', file);
      const r = await fetch(`/api/people/${encodeURIComponent(person.id)}/photos`, {
        method: 'POST',
        credentials: 'same-origin',
        body: fd
      });
      if (!r.ok) {
        const j = await r.json().catch(() => ({}));
        throw new Error(j.error || `Upload failed (${r.status}).`);
      }
      const j = await r.json();
      patchPersonLocal(person.id, current => ({
        ...current,
        photos: [...(current.photos || []), j.path].sort()
      }));
    } catch (err) {
      setPhotoError(err.message);
    } finally {
      setPhotoUploading(false);
    }
  }

  async function onPhotoDelete(src) {
    const filename = src.split('/').pop();
    if (!window.confirm('Remove this photograph?')) return;
    setPhotoError('');
    try {
      const r = await fetch(`/api/people/${encodeURIComponent(person.id)}/photos/${encodeURIComponent(filename)}`, {
        method: 'DELETE',
        credentials: 'same-origin'
      });
      if (!r.ok) {
        const j = await r.json().catch(() => ({}));
        throw new Error(j.error || `Delete failed (${r.status}).`);
      }
      patchPersonLocal(person.id, current => ({
        ...current,
        photos: (current.photos || []).filter(path => path !== src && !path.endsWith(`/${filename}`))
      }));
    } catch (err) {
      setPhotoError(err.message);
    }
  }

  async function onDocChosen(e) {
    const file = e.target.files && e.target.files[0];
    e.target.value = '';
    if (!file) return;
    setDocUploading(true); setDocError('');
    try {
      const fd = new FormData();
      fd.append('document', file);
      const r = await fetch(`/api/people/${encodeURIComponent(person.id)}/documents`, {
        method: 'POST',
        credentials: 'same-origin',
        body: fd
      });
      if (!r.ok) {
        const j = await r.json().catch(() => ({}));
        throw new Error(j.error || `Upload failed (${r.status}).`);
      }
      const j = await r.json();
      patchPersonLocal(person.id, current => ({
        ...current,
        documents: [...(current.documents || []), { name: j.name, path: j.path }]
          .sort((a, b) => a.name.localeCompare(b.name))
      }));
    } catch (err) {
      setDocError(err.message);
    } finally {
      setDocUploading(false);
    }
  }

  async function onDeletePerson() {
    const ties = (person.parents?.length || 0) + (person.children?.length || 0) + (person.spouse ? 1 : 0);
    const tieText = ties ? ` This will unlink them from ${ties} connection${ties === 1 ? '' : 's'}.` : '';
    if (!window.confirm(`Delete ${person.name}?${tieText} This cannot be undone.`)) return;
    setDeleting(true); setDeleteError('');
    try {
      const r = await fetch(`/api/people/${encodeURIComponent(person.id)}`, {
        method: 'DELETE',
        credentials: 'same-origin'
      });
      if (!r.ok) {
        const j = await r.json().catch(() => ({}));
        throw new Error(j.error || `Delete failed (${r.status}).`);
      }
      await refreshFamily();
      onClose();
    } catch (err) {
      setDeleteError(err.message);
    } finally {
      setDeleting(false);
    }
  }

  async function onDocDelete(doc) {
    if (!window.confirm(`Remove “${doc.name}”?`)) return;
    setDocError('');
    try {
      const r = await fetch(`/api/people/${encodeURIComponent(person.id)}/documents/${encodeURIComponent(doc.name)}`, {
        method: 'DELETE',
        credentials: 'same-origin'
      });
      if (!r.ok) {
        const j = await r.json().catch(() => ({}));
        throw new Error(j.error || `Delete failed (${r.status}).`);
      }
      patchPersonLocal(person.id, current => ({
        ...current,
        documents: (current.documents || []).filter(item => item.name !== doc.name && item.path !== doc.path)
      }));
    } catch (err) {
      setDocError(err.message);
    }
  }

  return (
    <aside className="side-panel" key={person.id}>
      <button className="panel-close" onClick={onClose} aria-label="Close">×</button>

      <div className="panel-header">
        <div className="panel-portrait" style={{ borderColor: person.color + '77' }}>
          {(() => {
            if (person.photo) {
              return <img className="panel-real-photo" src={person.photo} alt={person.name} />;
            }
            const fallback = window.pickDefaultPortrait && window.pickDefaultPortrait(person, defaults);
            if (fallback) {
              return <img className="panel-real-photo panel-default-photo" src={fallback} alt="" />;
            }
            if (person.id.charCodeAt(1) % 2 === 0) {
              return (
                <div className="panel-photo" style={{
                  background: `radial-gradient(ellipse at 50% 35%, ${person.color}88, ${person.color}cc 50%, ${person.color}44 100%)`
                }}>
                  <svg viewBox="0 0 100 100" width="100%" height="100%">
                    <ellipse cx="50" cy="40" rx="18" ry="21" fill={person.color} opacity="0.65"/>
                    <path d="M 18 100 Q 18 70 50 68 Q 82 70 82 100 Z" fill={person.color} opacity="0.65"/>
                  </svg>
                  <div className="panel-initials-overlay">{person.initials}</div>
                </div>
              );
            }
            return (
              <div className="panel-monogram" style={{ color: person.color }}>
                {person.initials}
              </div>
            );
          })()}
        </div>
        <div className="panel-meta">
          <EditableField person={person} field="name" value={person.name}>
            <div className="panel-name">{person.name}</div>
          </EditableField>
          <div className="panel-dates">
            <EditableField person={person} field="birth" value={person.birth} number placeholder="Year">
              <span>{person.birth == null ? '?' : person.birth}</span>
            </EditableField>
            <span className="dash">—</span>
            <EditableField person={person} field="death" value={person.death} number placeholder="Year">
              <span>{person.death || '·'}</span>
            </EditableField>
            {person.death == null && <span className="living-dot">Living</span>}
          </div>
          <EditableField person={person} field="role" value={person.role} placeholder="Role or profession">
            <div className="panel-role">
              {person.role || (user ? <span className="field-empty">Add role</span> : '')}
            </div>
          </EditableField>
          <EditableField person={person} field="place" value={person.place} placeholder="Place">
            <div className="panel-place">
              {person.place || (user ? <span className="field-empty">Add place</span> : '')}
            </div>
          </EditableField>
          {user && (
            <EditableField
              person={person}
              field="sex"
              value={person.sex}
              select
              options={[
                { value: null, label: '— unknown —' },
                { value: 'M', label: 'Male' },
                { value: 'F', label: 'Female' }
              ]}
            >
              <div className="panel-sex">
                {person.sex === 'M' ? 'Male' : person.sex === 'F' ? 'Female' : <span className="field-empty">Set sex</span>}
              </div>
            </EditableField>
          )}
          {user && (
            <div className="panel-upload">
              <div className="panel-upload-btns">
                <button
                  type="button"
                  className="panel-upload-btn"
                  onClick={() => fileInputRef.current?.click()}
                  disabled={uploading || removingPortrait}
                >
                  {uploading ? 'Uploading…' : (person.photo ? 'Change portrait' : 'Add portrait')}
                </button>
                {person.photo && (
                  <button
                    type="button"
                    className="panel-upload-btn secondary"
                    onClick={onPortraitRemove}
                    disabled={uploading || removingPortrait}
                  >
                    {removingPortrait ? 'Removing…' : 'Remove'}
                  </button>
                )}
              </div>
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

      <EditableField person={person} field="bio" value={person.bio} multi rows={3} placeholder="A short bio">
        <div className="panel-bio">
          {person.bio || (user ? <span className="field-empty">Add a short bio</span> : '')}
        </div>
      </EditableField>

      <div className="panel-section">
        <div className="panel-section-label">The story</div>
        <EditableField person={person} field="narrative" value={person.narrative} multi rows={8} placeholder="A longer story, memories, quotes…">
          <p className="panel-narrative">
            {person.narrative || (user ? <span className="field-empty">Add a longer story</span> : '')}
          </p>
        </EditableField>
      </div>

      {((person.photos && person.photos.length > 0) || user) && (
        <div className="panel-section">
          <div className="panel-section-label">Photographs</div>
          {person.photos && person.photos.length > 0 && (
            <div className="panel-gallery">
              {person.photos.map(src => (
                <div key={src} className="panel-gallery-item">
                  <a href={src} target="_blank" rel="noopener noreferrer">
                    <img src={src} alt="" loading="lazy" />
                  </a>
                  {user && (
                    <button
                      type="button"
                      className="panel-gallery-remove"
                      onClick={() => onPhotoDelete(src)}
                      title="Remove photo"
                      aria-label="Remove photo"
                    >×</button>
                  )}
                </div>
              ))}
            </div>
          )}
          {user && (
            <div className="panel-gallery-add">
              <button
                type="button"
                className="panel-upload-btn"
                onClick={() => photoInputRef.current?.click()}
                disabled={photoUploading}
              >
                {photoUploading ? 'Uploading…' : 'Add photograph'}
              </button>
              <input
                ref={photoInputRef}
                type="file"
                accept="image/jpeg,image/png,image/webp,image/gif"
                style={{ display: 'none' }}
                onChange={onPhotoChosen}
              />
              {photoError && <div className="panel-upload-error">{photoError}</div>}
            </div>
          )}
        </div>
      )}

      {((person.documents && person.documents.length > 0) || user) && (
        <div className="panel-section">
          <div className="panel-section-label">Documents</div>
          {person.documents && person.documents.length > 0 && (
            <ul className="panel-documents">
              {person.documents.map(d => (
                <li key={d.path} className="panel-documents-item">
                  <a href={d.path} target="_blank" rel="noopener noreferrer">{d.name}</a>
                  {user && (
                    <button
                      type="button"
                      className="panel-documents-remove"
                      onClick={() => onDocDelete(d)}
                      title="Remove document"
                      aria-label="Remove document"
                    >×</button>
                  )}
                </li>
              ))}
            </ul>
          )}
          {user && (
            <div className="panel-documents-add">
              <button
                type="button"
                className="panel-upload-btn"
                onClick={() => docInputRef.current?.click()}
                disabled={docUploading}
              >
                {docUploading ? 'Uploading…' : 'Add document'}
              </button>
              <input
                ref={docInputRef}
                type="file"
                accept=".pdf,.jpg,.jpeg,.png,.webp,.gif,.heic,.tif,.tiff,.txt,.md,.doc,.docx,.rtf"
                style={{ display: 'none' }}
                onChange={onDocChosen}
              />
              {docError && <div className="panel-upload-error">{docError}</div>}
            </div>
          )}
        </div>
      )}

      {(spouse || parents.length > 0 || children.length > 0 || siblings.length > 0 || user) && (
        <div className="panel-section">
          <div className="panel-section-label">Relations</div>
          {(spouse || parents.length > 0 || children.length > 0 || siblings.length > 0) && (
            <div className="relations">
              {spouse && <RelationRow label="Married to" people={[spouse]} onSelect={onSelect} />}
              {parents.length > 0 && <RelationRow label="Parents" people={parents} onSelect={onSelect} />}
              {siblings.length > 0 && <RelationRow label="Siblings" people={siblings} onSelect={onSelect} />}
              {children.length > 0 && <RelationRow label="Children" people={children} onSelect={onSelect} />}
            </div>
          )}
          {user && (
            <div className="panel-relations-edit">
              <button
                type="button"
                className="panel-upload-btn"
                onClick={() => setShowRels(true)}
              >
                {(spouse || parents.length > 0 || children.length > 0) ? 'Edit relations' : 'Add relations'}
              </button>
            </div>
          )}
        </div>
      )}

      {user && (
        <div className="panel-danger">
          <button
            type="button"
            className="panel-danger-btn"
            onClick={onDeletePerson}
            disabled={deleting}
          >
            {deleting ? 'Deleting…' : 'Delete this person'}
          </button>
          {deleteError && <div className="panel-upload-error">{deleteError}</div>}
        </div>
      )}

      {showRels && (
        <RelationshipsModal
          person={person}
          people={people}
          onClose={() => setShowRels(false)}
          onSaved={refreshFamily}
        />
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

function TweaksPanel({ palette, font, orientation, setPalette, setFont, setOrientation, visible, onClose }) {
  React.useEffect(() => {
    if (!visible) return;
    const onKey = e => { if (e.key === 'Escape') onClose && onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [visible, onClose]);
  if (!visible) return null;
  const palettes = [
    { id: 'sage', label: 'Sage', swatch: ['#e9e4d4', '#6b7a4f', '#4a5238'] },
    { id: 'parchment', label: 'Parchment', swatch: ['#f3ecd9', '#8b6f3f', '#3a2f1f'] },
    { id: 'forest', label: 'Forest', swatch: ['#1d2a1f', '#7a9a6a', '#d8e0c8'] },
    { id: 'linen', label: 'Linen', swatch: ['#f6f1e7', '#5a6b4a', '#2a2a22'] },
    { id: 'ink', label: 'Ink', swatch: ['#161208', '#d4a65a', '#ebe0c8'] }
  ];
  const fonts = [
    { id: 'editorial', label: 'Editorial', sample: 'Aa', desc: 'Serif headings' },
    { id: 'botanical', label: 'Botanical', sample: 'Aa', desc: 'Serif + italic' },
    { id: 'modern', label: 'Modern', sample: 'Aa', desc: 'Sans-serif' }
  ];
  const orientations = [
    { id: 'vertical', label: 'Vertical', sample: '↕', desc: 'Oldest at top' },
    { id: 'horizontal', label: 'Horizontal', sample: '↔', desc: 'Oldest at left' }
  ];

  return (
    <div className="tweaks-panel">
      {onClose && (
        <button
          type="button"
          className="tweaks-close"
          onClick={onClose}
          aria-label="Close tweaks"
          title="Close tweaks (Esc)"
        >×</button>
      )}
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
      <div className="tweaks-section">
        <div className="tweaks-label">Tree</div>
        <div className="font-options">
          {orientations.map(o => (
            <button key={o.id} className={`font-option ${orientation === o.id ? 'active' : ''}`} onClick={() => setOrientation(o.id)}>
              <div className="font-sample">{o.sample}</div>
              <div className="font-label">{o.label}</div>
              <div className="font-desc">{o.desc}</div>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}

Object.assign(window, { Header, FilterBar, TimelineScrubber, SidePanel, TweaksPanel, toRoman });

