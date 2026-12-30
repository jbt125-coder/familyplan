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
    return { getState, change, createTables_, state_, starterItems_, onEdit, clean_, validId_, validDue_, isDate_, secs_, times_, read_, write_, append_, migrate_,
      people_, savePeople_, person_, ensurePerson_, newTag_, freeColor_, nextNumber_, TIMED, STATUSES, LIMITS, COLORS, BOARD, EXTRAS };
  })({ getActiveSpreadsheet: () => book, flush() {} }, { getScriptProperties: () => props },
    { getScriptLock: () => ({ tryLock: () => true, releaseLock() {} }) },
    { getUuid: () => 'x' + Array.from(crypto.getRandomValues(new Uint8Array(16)), b => b.toString(16).padStart(2, '0')).join('') });

  if (!data.props.token) { data.props.token = 'solo'; app.createTables_(); }
  app.migrate_(); keep();

  /* Links hold only what changed. Starter items are known by their position in the list ("n"),
     which works because rows are never removed. If the starter list in Code.gs is ever reordered,
     raise VERSION and refuse older links, or they would be mixed up. */
  const VERSION = 2; // 1 had a single time per item, and is still read
  const { TIMED, LIMITS, clean_, secs_: secs } = app;
  const toIso = n => new Date(n * 1000).toISOString();
  const records = name => app.read_(name);
  const starters = app.starterItems_().map((i, n) => ({ status: 'todo', num: String(n + 1), ...i }));
  const CONTACT = ['name', 'role', 'phone', 'email', 'info', 'updatedBy', 'deleted'];
  const put = (name, i, rec) => app.write_(name, i + 2, [rec]);
  const filled = (rec, cols) => Object.fromEntries(cols.filter(c => rec[c]).map(c => [c, rec[c]]));
  const numOk = s => /^\d{1,5}-[A-Z0-9]{1,45}$/.test(s);

  window.solo = {
    waiting: null,
    people: () => app.people_().filter(p => !p.deleted),
    pack(by, extras) {
      const items = records('Items');
      return {
        v: VERSION, by, date: data.props.dateOfDeath || '', dateAt: Number(data.props.dateAt) || 0,
        people: app.people_(),
        items: items.map((r, n) => {
          const t = app.times_(r.times);
          if (!Object.keys(t).length) return null;
          return {
            ...(n < starters.length ? { n } : { id: r.id, num: r.num, by: r.createdBy }), t,
            f: Object.fromEntries(Object.keys(t).map(k => [k, r[k]])),
            ...(r.doneAt ? { doneBy: r.doneBy, doneAt: secs(r.doneAt) } : {}),
          };
        }).filter(Boolean),
        notes: extras ? records('Notes').map(r => {
          const n = items.findIndex(i => i.id === r.itemId);
          return { id: r.id, ...(n >= 0 && n < starters.length ? { n } : { item: r.itemId }), who: r.who, at: secs(r.at), text: r.deleted ? '' : r.text, deleted: r.deleted, ...(r.date ? { date: r.date } : {}) };
        }) : [],
        contacts: extras ? records('Contacts').map(r => ({ id: r.id, at: secs(r.updatedAt), ...filled(r, CONTACT) })) : [],
      };
    },
    /** A link can be written by anyone, so keep only known fields with sensible values. */
    check(p) {
      if (![1, VERSION].includes(p?.v) || ![p.items, p.notes, p.contacts].every(Array.isArray)) throw new Error('unreadable');
      const now = secs(), at = x => Math.min(Math.max(Math.floor(Number(x)) || 0, 0), now);
      const starter = r => Number.isInteger(r?.n) && r.n >= 0 && r.n < starters.length;
      const fields = (r, cols) => Object.fromEntries(cols.filter(c => c in r).map(c =>
        [c, c === 'deleted' ? (r[c] ? 'yes' : '') : clean_(r[c], LIMITS[c] || 40)]));
      const by = clean_(p.by, 40) || 'Someone';
      return {
        by, date: app.isDate_(p.date) ? p.date : '', dateAt: at(p.dateAt),
        people: (Array.isArray(p.people) ? p.people : []).slice(0, 50).map(x => ({ name: clean_(x?.name, 40), color: x?.color, tag: clean_(x?.tag, 45), at: at(x?.at), deleted: x?.deleted ? 'yes' : '' }))
          .filter(x => x.name && app.COLORS.includes(x.color) && /^[A-Z0-9]+$/.test(x.tag)),
        items: p.items.slice(0, 1000).filter(r => starter(r) || app.validId_(r?.id)).map(r => {
          const old = p.v === 1, own = !starter(r);
          const f = fields(old ? { ...(own ? { status: 'todo', section: 'Other' } : {}), ...r } : r.f || {}, TIMED);
          const t = Object.fromEntries(Object.keys(f).map(k => [k, at(old ? r.at : r.t?.[k])]));
          const over = f.status === 'done' || f.status === 'na';
          return { n: own ? -1 : r.n, id: r.id, num: numOk(r.num) ? r.num : '', by: clean_(old ? r.createdBy : r.by, 40) || by, f, t,
            doneBy: over ? clean_(old ? r.updatedBy : r.doneBy, 40) || by : '', doneAt: over ? at(old ? r.at : r.doneAt) : 0 };
        }).filter(r => (r.n >= 0 || (r.f.title && r.f.section)) && r.f.title !== '' && r.f.section !== ''
          && (!('status' in r.f) || Object.hasOwn(app.STATUSES, r.f.status)) && app.validDue_(r.f.due)),
        notes: p.notes.slice(0, 2000).filter(r => app.validId_(r?.id) && (starter(r) || app.validId_(r.item))).map(r =>
          ({ id: r.id, n: starter(r) ? r.n : -1, item: r.item, who: clean_(r.who, 40), at: at(r.at), text: clean_(r.text, LIMITS.text), deleted: r.deleted ? 'yes' : '', date: r.date === 'none' || app.isDate_(r.date) ? r.date : '' })),
        contacts: p.contacts.slice(0, 500).filter(r => app.validId_(r?.id) && r.name).map(r => ({ id: r.id, at: at(r.at), f: fields(r, CONTACT) })),
      };
    },
    /** Each part of an item (done, who, date, name...) is compared on its own, and the newest wins. */
    merge(p) {
      let changed = mergePeople(p.people);
      for (const r of p.items) {
        const rows = records('Items');
        let i = r.n >= 0 ? r.n : rows.findIndex(x => x.id === r.id);
        const isNew = i < 0;
        if (isNew) i = rows.length;
        const item = isNew ? { id: r.id, status: 'todo', createdBy: r.by, num: r.num || app.nextNumber_(rows, r.by) } : rows[i];
        const times = app.times_(item.times);
        let differs = isNew;
        for (const k of Object.keys(r.f)) {
          const mine = times[k] || 0;
          // On an exact tie both phones must pick the same answer, so the choice can't depend on whose phone it is.
          if (r.t[k] < mine || (r.t[k] === mine && r.f[k] <= item[k])) continue;
          if (item[k] !== r.f[k]) differs = true;
          item[k] = r.f[k]; times[k] = r.t[k];
          if (k === 'status') {
            const doneAt = r.doneAt ? toIso(r.doneAt) : '';
            item.doneBy = r.doneBy; item.doneAt = doneAt;
          }
          if (r.f[k] && k === 'assignee') app.ensurePerson_(r.f[k]);
        }
        if (!isNew && r.n < 0 && r.num && r.num !== item.num && parseInt(r.num, 10) <= parseInt(item.num, 10) && (parseInt(r.num, 10) < parseInt(item.num, 10) || r.num < item.num)) { item.num = r.num; differs = true; }
        item.times = JSON.stringify(times);
        if (differs) { item.updatedBy = p.by; item.updatedAt = toIso(Math.max(0, ...Object.values(times))); changed++; }
        put('Items', i, item);
      }
      settleNumbers();
      for (const r of p.notes) {
        const rows = records('Notes'), i = rows.findIndex(x => x.id === r.id), items = records('Items');
        const itemId = r.n >= 0 ? items[r.n].id : r.item;
        if (i >= 0) { if (r.deleted && !rows[i].deleted) { put('Notes', i, { ...rows[i], deleted: 'yes' }); changed++; } continue; }
        if (![app.BOARD, app.EXTRAS].includes(itemId) && !items.some(x => x.id === itemId)) continue;
        put('Notes', rows.length, { id: r.id, itemId, who: r.who, at: toIso(r.at), text: r.text, deleted: r.deleted, date: r.date });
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
        app.append_('Activity', [{ at: new Date().toISOString(), who: p.by, text: 'sent an updated checklist' }]);
        app.onEdit();
      }
      keep();
      return { changed, by: p.by };
    },
  };

  function mergePeople(theirs) {
    const all = app.people_();
    let changed = 0;
    for (const p of theirs) {
      const old = app.person_(all, p.name);
      if (!old) {
        if (all.some(x => x.tag === p.tag)) p.tag = app.newTag_(all, p.name);
        all.push({ ...p }); changed++;
      } else if (p.at > old.at) {
        if (old.color !== p.color || old.deleted !== p.deleted) changed++;
        Object.assign(old, { name: p.name, color: p.color, deleted: p.deleted, at: p.at });
      }
    }
    // A color the app picked by itself gives way to one somebody chose.
    for (const p of all) if (!p.at && all.some(x => x !== p && !x.deleted && x.color === p.color)) p.color = app.freeColor_(all);
    app.savePeople_(all);
    return changed;
  }
  /** Two people can share an initial on different phones. The same item gives way on every phone. */
  function settleNumbers() {
    const seen = new Set();
    records('Items').map((r, i) => ({ r, i })).sort((a, b) => a.i < starters.length || b.i < starters.length ? a.i - b.i : a.r.id < b.r.id ? -1 : 1).forEach(({ r, i }) => {
      let num = r.num, k = 2;
      while (seen.has(num)) num = r.num + k++;
      seen.add(num);
      if (num !== r.num) put('Items', i, { ...r, num });
    });
  }

  const api = {
    getState: app.getState,
    change(...a) {
      const r = app.change(...a);
      if (a[2]?.type === 'setDate' && r.state) data.props.dateAt = String(secs());
      keep(); return r;
    },
    signIn(password, name) { // no password: nobody else can see this copy
      name = name.trim().slice(0, 40);
      if (!name) return { error: 'Please type your name.' };
      if (window.solo.waiting) { window.solo.merge(window.solo.waiting); window.solo.waiting = null; }
      name = app.ensurePerson_(name).name;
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
