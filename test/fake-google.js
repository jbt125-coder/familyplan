// Runs Code.gs outside Google, with small stand-ins for the Google services it uses.
const fs = require('fs'), path = require('path'), vm = require('vm'), http = require('http'), crypto = require('crypto');
const dir = path.join(__dirname, '..', 'google-app');

function load({ password } = {}) {
  const sheets = {}, props = {}, cache = {};
  const signed = b => [...b].map(x => (x > 127 ? x - 256 : x));
  const buf = v => (typeof v === 'string' ? Buffer.from(v) : Buffer.from(v.map(x => x & 255)));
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
  const book = { getSheetByName: n => sheets[n] || null, insertSheet: n => (sheets[n] = makeSheet()) };
  const g = vm.createContext({
    SpreadsheetApp: { getActiveSpreadsheet: () => book, flush() {}, getUi() { throw new Error('no UI on the web'); } },
    PropertiesService: { getScriptProperties: () => ({
      getProperty: k => props[k] ?? null, getProperties: () => ({ ...props }),
      setProperty: (k, v) => { props[k] = String(v); }, setProperties: o => Object.assign(props, o) }) },
    CacheService: { getScriptCache: () => ({ get: k => cache[k] ?? null, put: (k, v) => { cache[k] = v; }, remove: k => { delete cache[k]; } }) },
    LockService: { getScriptLock: () => ({ tryLock: () => true, releaseLock() {} }) },
    Utilities: {
      getUuid: () => crypto.randomUUID(),
      computeHmacSha256Signature: (v, k) => signed(crypto.createHmac('sha256', buf(k)).update(buf(v)).digest()),
      newBlob: s => ({ getBytes: () => signed(Buffer.from(s)) }), base64Encode: b => buf(b).toString('base64') },
  });
  vm.runInContext(fs.readFileSync(path.join(dir, 'Code.gs'), 'utf8'), g);
  if (password) { g.savePassword_(password); g.createTables_(); }
  return { g, sheets, props, cache };
}

function serve(app) {
  const shim = `<script>window.google={script:{get run(){let ok,bad;const p=new Proxy({},{get:(_,k)=>k==='withSuccessHandler'?f=>(ok=f,p):k==='withFailureHandler'?f=>(bad=f,p):(...a)=>{fetch('/call',{method:'POST',body:JSON.stringify([k,a])}).then(async r=>{if(!r.ok)throw Error();ok(await r.json())}).catch(bad)}});return p}}}</script>`;
  return http.createServer((req, res) => {
    if (req.method === 'GET') {
      res.setHeader('content-type', 'text/html; charset=utf-8');
      return res.end(fs.readFileSync(path.join(dir, 'Index.html'), 'utf8').replace('<head>', '<head><meta name="viewport" content="width=device-width, initial-scale=1">' + shim));
    }
    let body = '';
    req.on('data', d => { body += d; }).on('end', () => {
      const [fn, args] = JSON.parse(body);
      try { if (fn.endsWith('_')) throw new Error('private'); res.end(JSON.stringify(app.g[fn](...args))); }
      catch (e) { res.statusCode = 500; res.end(String(e)); }
    });
  });
}
module.exports = { load, serve };
if (require.main === module) serve(load({ password: 'testing123' })).listen(8080, () => console.log('http://localhost:8080  password: testing123'));
