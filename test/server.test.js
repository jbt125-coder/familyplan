const test = require('node:test'), assert = require('node:assert/strict'), vm = require('node:vm');
const { load } = require('./fake-google');
const PASS = 'correct horse';
const setup = () => { const a = load({ passcode: PASS }); a.g.setup(); return a; };
const state = g => g.state_();
const change = (g, who, op) => g.change_(who, op);

test('nothing is readable or writable without the passcode', () => {
  const { post, g } = setup();
  const pack = g.pack_('X', true);
  for (const pass of [undefined, '', 'wrong', null, {}, 5]) {
    const r = post({ pass, pack });
    assert.equal(r.auth, true); assert.equal(r.pack, undefined);
  }
  assert.ok(post('not json').error);
  assert.equal(post({ pass: PASS }).ok, true);
});
test('setup needs a passcode, and an unset one never matches', () => {
  const { g, post } = load();
  assert.throws(() => g.setup(), /PASSCODE/);
  assert.equal(post({ pass: '' }).auth, true);
  assert.throws(() => load({ passcode: 'short' }).g.setup(), /PASSCODE/);
});
test('repeated wrong passcodes are locked out', () => {
  const { post } = setup();
  for (let i = 0; i < 30; i++) post({ pass: 'wrong' });
  assert.match(post({ pass: PASS }).error, /Too many/);
});
test('an unchanged list is not sent again, and bad data is refused', () => {
  const { post, g } = setup();
  const { rev } = post({ pass: PASS });
  assert.equal(post({ pass: PASS, rev }).pack, undefined);
  assert.equal(post({ pass: PASS, rev, pack: { v: 9 } }).ok, false);
  const r = post({ pass: PASS, rev, pack: g.pack_('X', true) }); // nothing new in it
  assert.equal(r.rev, rev);
});
test('a save makes few trips to the Google Sheet, which are slow', () => {
  const { g, post } = setup(), from = setup();
  const items = state(from.g).items;
  items.slice(0, 16).forEach((i, n) => {
    assert.ok(change(from.g, 'Ann', { type: 'addNote', id: 'note-10' + (10 + n), itemId: i.id, text: 'n' + n }).state);
    assert.ok(!change(from.g, 'Ann', { type: 'updateItem', id: i.id, fields: { status: 'done' } }).error);
  });
  assert.ok(change(from.g, 'Ann', { type: 'addItem', id: 'item-0001', fields: { title: 'Call the marina', section: 'Other' } }).state);
  const pack = JSON.parse(JSON.stringify(from.g.pack_('Ann', true, true)));
  let opens = 0, reads = 0, locks = 0;
  const open = g.SpreadsheetApp.openById, lock = g.LockService.getScriptLock;
  vm.runInContext('opened_ = null', g); // Google starts every request fresh
  g.SpreadsheetApp.openById = id => { opens++; const b = open(id); return { getSheetByName: n => { const s = b.getSheetByName(n); return { ...s, getDataRange: () => { reads++; return s.getDataRange(); } }; } }; };
  g.LockService.getScriptLock = () => { locks++; return lock(); };
  const r = post({ pass: PASS, pack });
  assert.equal(r.ok, true); assert.equal(r.pack.items.filter(i => i.f.status === 'done').length, 16); assert.equal(r.pack.notes.length, 16);
  assert.equal(opens, 1); assert.ok(reads <= 3, 'reads ' + reads);
  // What is sent back is what the sheet really holds, and only reading doesn't wait for a save.
  const again = post({ pass: PASS });
  assert.deepEqual(again.pack, r.pack); assert.equal(locks, 1);
});
test('the sheet is made once and used again', () => {
  const { g, books } = setup();
  g.setup();
  assert.equal(Object.keys(books).length, 1);
  assert.equal(books.book1.sheets.Items.rows.length, g.starterItems_().length + 1);
});
test('add, retry, edit, delete and restore an item', () => {
  const { g } = setup();
  const n = state(g).items.length;
  const op = { type: 'addItem', id: 'item-0001', fields: { title: '=HYPERLINK("x")', section: 'Taxes', due: '2026-12-31' } };
  change(g, 'Ann', op);
  let s = change(g, 'Ann', op).state;
  assert.equal(s.items.length, n + 1);
  assert.equal(s.items.at(-1).title, '=HYPERLINK("x")');
  change(g, 'Ann', { type: 'updateItem', id: 'item-0001', fields: { assignee: 'Bob' } });
  s = change(g, 'Bob', { type: 'updateItem', id: 'item-0001', fields: { status: 'done' } }).state;
  assert.equal(s.items.at(-1).assignee, 'Bob'); assert.equal(s.items.at(-1).status, 'done');
  s = change(g, 'Bob', { type: 'updateItem', id: 'item-0001', fields: { deleted: true } }).state;
  assert.equal(s.items.at(-1).deleted, 'yes');
  s = change(g, 'Bob', { type: 'updateItem', id: 'item-0001', fields: { deleted: false } }).state;
  assert.equal(s.items.at(-1).deleted, '');
});
test('bad input is refused', () => {
  const { g } = setup();
  const id = state(g).items[0].id;
  for (const op of [{ type: 'constructor' }, {}, null, { type: 'addItem', id: 'item-0001', fields: { title: ' ' } },
    { type: 'updateItem', id, fields: { status: 'nope' } }, { type: 'updateItem', id, fields: { due: '2026-02-31' } },
    { type: 'setDate', date: 5 }, { type: 'updateItem', id: 'missing-id', fields: {} }]) assert.ok(change(g, 'A', op).error, JSON.stringify(op));
});
test('numbers stay with an item and are never reused', () => {
  const { g } = setup();
  const add = (who, id) => change(g, who, { type: 'addItem', id, fields: { title: id } }).state.items.at(-1).num;
  const n = g.starterItems_().length;
  assert.equal(state(g).items[n - 1].num, String(n));
  assert.equal(add('Ann', 'item-0001'), n + 1 + '-A');
  change(g, 'Ann', { type: 'updateItem', id: 'item-0001', fields: { deleted: true } });
  assert.equal(add('Abe', 'item-0002'), n + 2 + '-AB');
});
test('done records who and when; putting it back clears that', () => {
  const { g } = setup();
  const id = state(g).items[0].id;
  let s = change(g, 'Ann', { type: 'updateItem', id, fields: { status: 'done', doneBy: 'Bob' }, note: 'ok', noteId: 'note-0001' }).state;
  assert.equal(s.items[0].doneBy, 'Bob'); assert.ok(s.items[0].doneAt); assert.equal(s.notes[0].who, 'Bob');
  s = change(g, 'Ann', { type: 'updateItem', id, fields: { status: 'todo' } }).state;
  assert.equal(s.items[0].doneBy + s.items[0].doneAt, '');
});
test('the notes box keeps dates and replaces edited notes', () => {
  const { g } = setup();
  const add = op => change(g, 'Ann', { type: 'addNote', itemId: 'family-board', ...op });
  assert.ok(add({ id: 'note-0001', text: 'x', date: '2026-02-31' }).error);
  add({ id: 'note-0001', text: 'Meeting', date: '2027-01-05' });
  const { notes } = add({ id: 'note-0002', text: 'Meeting at 3', date: '2027-01-06', replaces: 'note-0001' }).state;
  assert.equal(notes.map(n => n.text + n.date).join(), 'Meeting at 32027-01-06');
});
test('finished extras keep their time and name when edited', () => {
  const { g } = setup();
  const add = op => change(g, 'Ann', { type: 'addNote', itemId: 'family-done', ...op }).state.notes;
  const [first] = add({ id: 'note-0001', text: 'Returned the car', by: 'Bob' });
  assert.equal(first.who, 'Bob');
  const now = add({ id: 'note-0002', text: 'Returned the rental car', by: 'Bob', replaces: 'note-0001' });
  assert.equal(now.length, 1); assert.equal(now[0].at, first.at);
});
test('people have colors', () => {
  const { g } = setup();
  g.ensurePerson_('Ann'); // signing in does this
  let s = change(g, 'Ann', { type: 'savePerson', name: 'Bob', color: 'yellow', isNew: true }).state;
  assert.equal(s.people.map(p => p.name + p.color).join(), 'Annblue,Bobyellow');
  assert.ok(change(g, 'Ann', { type: 'savePerson', name: 'bob', color: 'pink', isNew: true }).error);
  assert.ok(change(g, 'Ann', { type: 'savePerson', name: 'Cy', color: 'x', isNew: true }).error);
  s = change(g, 'Ann', { type: 'removePerson', name: 'Bob' }).state;
  assert.equal(s.people.length, 1);
});
test('starter items are well formed', () => {
  const { g } = setup();
  for (const i of g.starterItems_()) {
    assert.ok(i.title.length <= 200 && i.details && i.section, i.title);
    assert.match(i.rule || 'd1', /^([dmy]\d+|tax|mar1)$/);
    if (i.link) assert.match(i.link, /^https:\/\//);
  }
});
