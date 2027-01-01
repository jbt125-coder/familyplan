// Runs Code.gs outside Google, with small stand-ins for the Google services it uses.
const fs = require('fs'), path = require('path'), vm = require('vm'), crypto = require('crypto');

exports.load = ({ passcode, code = path.join(__dirname, '..', 'google-app', 'Code.gs') } = {}) => {
  const books = {}, props = {}, cache = {};
  if (passcode) props.PASSCODE = passcode;
  const makeSheet = () => {
    const rows = [];
    let max = 1000;
    const sheet = {
      rows,
      getLastRow: () => rows.length, getMaxRows: () => max, insertRowsAfter: (_, n) => { max += n; }, setFrozenRows() {},
      getDataRange: () => sheet.getRange(1, 1, rows.length, rows[0].length),
      getRange: (r, c, h, w) => {
        const range = {
          setNumberFormat: () => range, setFontWeight: () => range,
          setValues(v) {
            if (v.length !== h || v.some(x => x.length !== w)) throw new Error('size mismatch');
            if (r + h - 1 > max) throw new Error('past the end of the sheet');
            v.forEach((x, i) => { rows[r - 1 + i] = x.map(s => (/^[=+]/.test(s) ? '#FORMULA' : String(s))); });
            return range;
          },
          getDisplayValues: () => rows.slice(r - 1, r - 1 + h).map(x => x.slice(c - 1, c - 1 + w)),
        };
        return range;
      },
    };
    return sheet;
  };
  const makeBook = id => {
    const sheets = {};
    return (books[id] = { getId: () => id, sheets, getSheetByName: n => sheets[n] || null, insertSheet: n => (sheets[n] = makeSheet()) });
  };
  const g = vm.createContext({
    console: { error() {} },
    SpreadsheetApp: { getActiveSpreadsheet: () => null, openById: id => books[id], create: () => makeBook('book1'), flush() {} },
    PropertiesService: { getScriptProperties: () => ({
      getProperty: k => props[k] ?? null, getProperties: () => ({ ...props }), setProperty: (k, v) => { props[k] = String(v); } }) },
    CacheService: { getScriptCache: () => ({ get: k => cache[k] ?? null, put: (k, v) => { cache[k] = v; } }) },
    LockService: { getScriptLock: () => ({ tryLock: () => true, releaseLock() {} }) },
    ContentService: { MimeType: { JSON: 'json' }, createTextOutput: text => ({ text, setMimeType() { return this; } }) },
    Utilities: { getUuid: () => crypto.randomUUID() },
  });
  vm.runInContext(fs.readFileSync(code, 'utf8'), g);
  const post = body => JSON.parse(g.doPost({ postData: { contents: typeof body === 'string' ? body : JSON.stringify(body) } }).text);
  return { g, books, props, cache, post };
};
