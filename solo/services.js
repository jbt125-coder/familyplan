// Runs Code.gs inside the page with this phone's storage, and keeps it the same as the family's Google Sheet.
window.google = (() => {
  const API_URL = '/*API_URL*/'; // from google-app/web-app-url.txt. Empty: the list stays on this device and is sent by link.
  const KEY = 'fc-solo-data';
  let data = { sheets: {}, props: {} };
  try { data = JSON.parse(localStorage.getItem(KEY)) || data; } catch {}
  const keep = () => { try { localStorage.setItem(KEY, JSON.stringify(data)); } catch {} };
  const saved = {
    get: k => { try { return localStorage.getItem(k) || ''; } catch { return ''; } },
    set: (k, v) => { try { v ? localStorage.setItem(k, v) : localStorage.removeItem(k); } catch {} },
  };

  const wrap = rows => ({
    getLastRow: () => rows.length, getMaxRows: () => 1e6, setFrozenRows() {},
    getDataRange: () => ({ getDisplayValues: () => rows.map(r => [...r]) }),
    getRange(r, c, h, w) {
      const range = {
        setNumberFormat: () => range, setFontWeight: () => range,
        setValues(v) { v.forEach((x, i) => { rows[r - 1 + i] = x.map(String); }); return range; },
        getDisplayValues: () => rows.slice(r - 1, r - 1 + h).map(x => x.slice(c - 1, c - 1 + w)),
      };
      return range;
    },
  });
  const book = {
    getSheetByName: n => (data.sheets[n] ? wrap(data.sheets[n]) : null),
    insertSheet: n => wrap(data.sheets[n] = []),
  };
  const props = {
    getProperty: k => data.props[k] ?? null, getProperties: () => ({ ...data.props }),
    setProperty(k, v) { data.props[k] = String(v); },
  };
  const app = (function (SpreadsheetApp, PropertiesService, Utilities) {
/*CODE*/
    return { change_, createTables_, migrate_, state_, pack_, check_, merge_, people_, ensurePerson_, append_, bumpRev_ };
  })({ getActiveSpreadsheet: () => book }, { getScriptProperties: () => props },
    { getUuid: () => 'x' + Array.from(crypto.getRandomValues(new Uint8Array(16)), b => b.toString(16).padStart(2, '0')).join('') });

  if (!data.props.token) { data.props.token = 'solo'; app.createTables_(); }
  app.migrate_();
  // A list that has never been to this Google Sheet is sent in full the first time.
  if (API_URL && data.props.syncedWith !== API_URL) { data.props.unsent = 'yes'; data.props.serverRev = ''; }
  keep();

  /* ---- Saving to the family's Google Sheet ---- */
  let pass = saved.get('fc-pass'), edits = 0, running = null, timer = 0, last = Date.now();
  const tell = (status, text) => window.solo.onstatus(status, text);
  function edited() {
    edits++;
    if (API_URL) { data.props.unsent = 'yes'; later(700); }
    keep();
  }
  function later(ms) { clearTimeout(timer); if (API_URL && pass) timer = setTimeout(sync, ms); }
  const wait = () => (Date.now() - last < 300000 ? 12000 : 60000);

  async function ask(body) {
    const stop = new AbortController(), t = setTimeout(() => stop.abort(), 120000);
    try {
      // Plain text, because Google scripts can't answer the extra question browsers ask before sending JSON.
      const r = await fetch(API_URL, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify(body), signal: stop.signal });
      return await r.json();
    } catch { return { ok: false, offline: true }; } finally { clearTimeout(t); }
  }
  /** Sends what changed and takes in what others changed. Returns the answer, so sign-in can show a problem. */
  function sync() {
    if (running) return running;
    clearTimeout(timer);
    running = (async () => {
      const mine = edits, unsent = data.props.unsent === 'yes', using = pass;
      if (unsent) tell('saving');
      let r = await ask({ pass: using, rev: data.props.serverRev || '', pack: unsent ? app.pack_(saved.get('fc-name'), true, true) : null });
      if (using !== pass) return { ok: false }; // signed out meanwhile
      let changed = 0;
      if (r.ok && r.pack) {
        try { changed = app.merge_(app.check_(r.pack), true); } catch { r = { ok: false, error: 'The list could not be read.' }; }
      }
      if (r.ok) {
        data.props.serverRev = String(r.rev); data.props.syncedWith = API_URL;
        if (mine === edits) data.props.unsent = '';
        if (changed.touched) app.bumpRev_();
        keep();
        tell(data.props.unsent ? 'saving' : 'saved');
        if (changed.touched) window.solo.onchange();
      } else if (!r.auth) tell(r.offline ? 'offline' : 'problem', r.error);
      return r;
    })().catch(() => ({ ok: false, offline: true })).then(r => {
      running = null;
      if (r.auth && pass) { window.solo.forget(); window.solo.onauth(r.error); }
      later(r.ok ? (data.props.unsent ? 700 : wait()) : r.offline ? 15000 : 30000);
      return r;
    });
    return running;
  }
  if (API_URL) {
    addEventListener('online', () => later(0));
    for (const e of ['pointerdown', 'keydown']) addEventListener(e, () => { last = Date.now(); }, true);
    document.addEventListener('visibilitychange', () => {
      last = Date.now();
      if (!document.hidden) later(0);
      else if (data.props.unsent) later(0); // leaving the page: send now
      else clearTimeout(timer);
    });
  }

  window.solo = {
    shared: !!API_URL, waiting: null,
    onchange() {}, onstatus() {}, onauth() {},
    ready: () => !API_URL || !!pass,
    unsent: () => !!API_URL && data.props.unsent === 'yes',
    begin: () => later(0),
    forget() { pass = ''; saved.set('fc-pass', ''); clearTimeout(timer); },
    people: () => app.people_().filter(p => !p.deleted),
    pack: (by, extras) => app.pack_(by, extras),
    check: p => app.check_(p),
    /** Adds a list that arrived by link. */
    merge(p) {
      const r = app.merge_(p);
      if (r.changed) app.append_('Activity', [{ at: new Date().toISOString(), who: p.by, text: 'sent an updated checklist' }]);
      if (r.touched) { app.bumpRev_(); edited(); }
      return r;
    },
  };
  window.soloReset = () => {
    try { for (const k of [KEY, 'fc-token', 'fc-name', 'fc-pass']) localStorage.removeItem(k); } catch {}
    location.reload();
  };

  const api = {
    getState: (token, rev) => (data.props.rev === String(rev) ? { same: true } : { state: app.state_() }),
    change(token, name, op) { const r = app.change_(name, op); if (!r.error) edited(); return r; },
    async signIn(password, name) {
      name = name.trim().slice(0, 40);
      if (!name) return { error: 'Please type your name.' };
      if (API_URL) {
        pass = password.trim();
        if (!pass) return { error: 'Please type the family passcode.' };
        if (running) await running;
        const typed = pass;
        const r = await sync();
        if (!r.ok) {
          window.solo.forget();
          return { error: r.auth ? r.error : r.error || "Couldn't connect. Check your internet and try again." };
        }
        pass = typed; saved.set('fc-pass', pass);
      }
      if (window.solo.waiting) { window.solo.merge(window.solo.waiting); window.solo.waiting = null; }
      const before = JSON.stringify(app.people_());
      name = app.ensurePerson_(name).name;
      if (JSON.stringify(app.people_()) !== before) edited();
      keep();
      return { token: 'solo', name, state: app.state_() };
    },
  };
  return { script: { get run() {
    let ok, bad;
    const p = new Proxy({}, { get: (_, k) =>
      k === 'withSuccessHandler' ? f => (ok = f, p) : k === 'withFailureHandler' ? f => (bad = f, p)
        : (...a) => { setTimeout(async () => { let r; try { r = await api[k](...a); } catch (e) { return bad(e); } ok(JSON.parse(JSON.stringify(r))); }); } });
    return p;
  } } };
})();
