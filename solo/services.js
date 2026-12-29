// Solo trial: runs Code.gs inside the page, with this browser's storage in place of Google.
window.google = (() => {
  const KEY = 'fc-solo-data';
  let data = { sheets: {}, props: {} };
  try { data = JSON.parse(localStorage.getItem(KEY)) || data; } catch {}
  const keep = () => { try { localStorage.setItem(KEY, JSON.stringify(data)); } catch {} };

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
  const app = (function (SpreadsheetApp, PropertiesService, LockService, Utilities) {
/*CODE*/
    return { getState, change, createTables_, state_, starterItems_, onEdit, clean_, validId_, validDue_, isDate_, TABLES, STATUSES, LIMITS };
  })({ getActiveSpreadsheet: () => book, flush() {} }, { getScriptProperties: () => props },
    { getScriptLock: () => ({ tryLock: () => true, releaseLock() {} }) },
    { getUuid: () => 'x' + Array.from(crypto.getRandomValues(new Uint8Array(16)), b => b.toString(16).padStart(2, '0')).join('') });

  if (!data.props.token) { data.props.token = 'solo'; app.createTables_(); keep(); }

  /* Links hold only what changed. Starter items are known by their position in the list ("n"),
     which works because rows are never removed. If the starter list in Code.gs is ever reordered,
     raise VERSION so older links are refused instead of being mixed up. */
  const VERSION = 1;
  const secs = d => Math.floor(new Date(d).getTime() / 1000) || 0;
  const toIso = n => new Date(n * 1000).toISOString();
  const records = name => data.sheets[name].slice(1).map(row => Object.fromEntries(app.TABLES[name].map((c, i) => [c, row[i].replace(/^\u200B/, '')])));
  const put = (name, i, rec) => {
    data.sheets[name][i + 1] = app.TABLES[name].map(c => { const v = String(rec[c] ?? ''); return /^[=+\-@']/.test(v) ? '\u200B' + v : v; });
  };
  const starters = app.starterItems_().map(i => ({ status: 'todo', ...i }));
  const ITEM = ['section', 'title', 'details', 'status', 'assignee', 'due', 'createdBy', 'updatedBy', 'deleted'];
  const CONTACT = ['name', 'role', 'phone', 'email', 'info', 'updatedBy', 'deleted'];
  const differs = (rec, base, cols) => Object.fromEntries(cols.filter(c => rec[c] !== (base[c] || '')).map(c => [c, rec[c]]));

  window.solo = {
    waiting: null,
    pack(by, extras) {
      return {
        v: VERSION, by, date: data.props.dateOfDeath || '', dateAt: Number(data.props.dateAt) || 0,
        items: records('Items').map((r, n) => r.updatedAt && { ...(n < starters.length ? { n } : { id: r.id }), at: secs(r.updatedAt), ...differs(r, starters[n] || {}, ITEM) }).filter(Boolean),
        notes: extras ? records('Notes').map(r => {
          const n = records('Items').findIndex(i => i.id === r.itemId);
          return { id: r.id, ...(n < starters.length ? { n } : { item: r.itemId }), who: r.who, at: secs(r.at), text: r.deleted ? '' : r.text, deleted: r.deleted };
        }) : [],
        contacts: extras ? records('Contacts').map(r => ({ id: r.id, at: secs(r.updatedAt), ...differs(r, {}, CONTACT) })) : [],
      };
    },
    /** A link can be written by anyone, so keep only known fields with sensible values. */
    check(p) {
      if (p?.v !== VERSION || ![p.items, p.notes, p.contacts].every(Array.isArray)) throw new Error('unreadable');
      const now = secs(new Date());
      const at = x => Math.min(Math.max(Math.floor(Number(x)) || 0, 0), now);
      const starter = r => Number.isInteger(r?.n) && r.n >= 0 && r.n < starters.length;
      const fields = (r, cols) => Object.fromEntries(cols.filter(c => c in r).map(c =>
        [c, c === 'deleted' ? (r[c] ? 'yes' : '') : app.clean_(r[c], app.LIMITS[c] || 40)]));
      return {
        by: app.clean_(p.by, 40) || 'Someone', date: app.isDate_(p.date) ? p.date : '', dateAt: at(p.dateAt),
        items: p.items.slice(0, 1000).filter(r => starter(r) || app.validId_(r?.id)).map(r => {
          const f = { ...(starter(r) ? starters[r.n] : { status: 'todo' }), ...fields(r, ITEM) };
          return { n: starter(r) ? r.n : -1, id: r.id, at: at(r.at), f };
        }).filter(r => r.f.title && r.f.section && Object.hasOwn(app.STATUSES, r.f.status) && app.validDue_(r.f.due)),
        notes: p.notes.slice(0, 2000).filter(r => app.validId_(r?.id) && (starter(r) || app.validId_(r.item))).map(r =>
          ({ id: r.id, n: starter(r) ? r.n : -1, item: r.item, who: app.clean_(r.who, 40), at: at(r.at), text: app.clean_(r.text, app.LIMITS.text), deleted: r.deleted ? 'yes' : '' })),
        contacts: p.contacts.slice(0, 500).filter(r => app.validId_(r?.id) && r.name).map(r => ({ id: r.id, at: at(r.at), f: fields(r, CONTACT) })),
      };
    },
    /** For each item, whichever person changed it last wins. Nothing else on this device is touched. */
    merge(p) {
      let changed = 0;
      for (const r of p.items) {
        const rows = records('Items'), i = r.n >= 0 ? r.n : rows.findIndex(x => x.id === r.id), old = rows[i];
        if (old && secs(old.updatedAt) >= r.at) continue;
        put('Items', old ? i : rows.length, { ...(old || { id: r.id }), assignee: '', due: '', deleted: '', ...r.f, updatedAt: toIso(r.at) });
        changed++;
      }
      for (const r of p.notes) {
        const rows = records('Notes'), i = rows.findIndex(x => x.id === r.id), items = records('Items');
        const itemId = r.n >= 0 ? items[r.n].id : r.item;
        if (i >= 0) { if (r.deleted && !rows[i].deleted) { put('Notes', i, { ...rows[i], deleted: 'yes' }); changed++; } continue; }
        if (!items.some(x => x.id === itemId)) continue;
        put('Notes', rows.length, { id: r.id, itemId, who: r.who, at: toIso(r.at), text: r.text, deleted: r.deleted });
        if (!r.deleted) changed++;
      }
      for (const r of p.contacts) {
        const rows = records('Contacts'), i = rows.findIndex(x => x.id === r.id), old = rows[i];
        if (old && secs(old.updatedAt) >= r.at) continue;
        put('Contacts', old ? i : rows.length, { id: r.id, ...r.f, updatedAt: toIso(r.at) });
        changed++;
      }
      if (p.date && p.date !== data.props.dateOfDeath && (!data.props.dateOfDeath || p.dateAt > (Number(data.props.dateAt) || 0))) {
        data.props.dateOfDeath = p.date; data.props.dateAt = String(p.dateAt); changed++;
      }
      if (changed) {
        put('Activity', data.sheets.Activity.length - 1, { at: new Date().toISOString(), who: p.by, text: 'sent an updated checklist' });
        app.onEdit();
      }
      keep();
      return { changed, by: p.by };
    },
  };

  const api = {
    getState: app.getState,
    change(...a) {
      const r = app.change(...a);
      if (a[2]?.type === 'setDate' && r.state) data.props.dateAt = String(secs(new Date()));
      keep(); return r;
    },
    signIn(password, name) { // no password: nobody else can see this copy
      name = name.trim().slice(0, 40);
      if (!name) return { error: 'Please type your name.' };
      data.props.people = JSON.stringify([...new Set([...JSON.parse(data.props.people || '[]'), name])]);
      if (window.solo.waiting) { window.solo.merge(window.solo.waiting); window.solo.waiting = null; }
      keep();
      return { token: 'solo', name, state: app.state_() };
    },
  };
  window.soloReset = () => {
    try { for (const k of [KEY, 'fc-token', 'fc-name']) localStorage.removeItem(k); } catch {}
    location.reload();
  };
  return { script: { get run() {
    let ok, bad;
    const p = new Proxy({}, { get: (_, k) =>
      k === 'withSuccessHandler' ? f => (ok = f, p) : k === 'withFailureHandler' ? f => (bad = f, p)
        : (...a) => { setTimeout(() => { let r; try { r = api[k](...a); } catch (e) { return bad(e); } ok(JSON.parse(JSON.stringify(r))); }); } });
    return p;
  } } };
})();
