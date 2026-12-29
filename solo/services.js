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
    return { getState, change, createTables_, state_ };
  })({ getActiveSpreadsheet: () => book, flush() {} }, { getScriptProperties: () => props },
    { getScriptLock: () => ({ tryLock: () => true, releaseLock() {} }) },
    { getUuid: () => 'x' + Array.from(crypto.getRandomValues(new Uint8Array(16)), b => b.toString(16).padStart(2, '0')).join('') });

  if (!data.props.token) { data.props.token = 'solo'; app.createTables_(); keep(); }

  const api = {
    getState: app.getState,
    change(...a) { const r = app.change(...a); keep(); return r; },
    signIn(password, name) { // no password: nobody else can see this copy
      name = name.trim().slice(0, 40);
      if (!name) return { error: 'Please type your name.' };
      data.props.people = JSON.stringify([...new Set([...JSON.parse(data.props.people || '[]'), name])]);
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
