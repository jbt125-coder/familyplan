const test = require('node:test'), assert = require('node:assert/strict');
const { load } = require('./fake-google');
const PW = 'correct horse';
const setup = () => { const a = load({ password: PW }); return { ...a, token: a.g.signIn(PW, 'Ann').token }; };

test('nothing is readable or writable without the password', () => {
  const { g } = setup();
  for (const t of [undefined, '', 'x', null, {}]) {
    assert.equal(g.getState(t, -1).signedOut, true);
    assert.equal(g.change(t, 'X', { type: 'setDate', date: '2026-01-01' }).signedOut, true);
  }
  assert.ok(g.signIn('wrong', 'X').error);
  assert.throws(() => g.setUp()); assert.throws(() => g.changePassword());
});
test('before setup, an empty token is refused', () => {
  const { g } = load();
  assert.equal(g.getState(undefined, -1).signedOut, true);
  assert.ok(g.signIn('', 'X').error);
});
test('repeated wrong passwords lock sign-in, but not people already in', () => {
  const { g, token } = setup();
  for (let i = 0; i < 10; i++) g.signIn('wrong', 'X');
  assert.match(g.signIn(PW, 'X').error, /Too many/);
  assert.ok(g.getState(token, -1).state);
});
test('changing the password signs everyone out', () => {
  const { g, token } = setup();
  g.savePassword_('another one');
  assert.equal(g.getState(token, -1).signedOut, true);
});
test('add, retry, edit, delete and restore an item', () => {
  const { g, token } = setup();
  const n = g.getState(token, -1).state.items.length;
  const op = { type: 'addItem', id: 'item-0001', fields: { title: '=HYPERLINK("x")', section: 'Taxes', due: '2026-12-31' } };
  g.change(token, 'Ann', op);
  let s = g.change(token, 'Ann', op).state;
  assert.equal(s.items.length, n + 1);
  assert.equal(s.items.at(-1).title, '=HYPERLINK("x")');
  g.change(token, 'Ann', { type: 'updateItem', id: 'item-0001', fields: { assignee: 'Bob' } });
  s = g.change(token, 'Bob', { type: 'updateItem', id: 'item-0001', fields: { status: 'done' } }).state;
  assert.equal(s.items.at(-1).assignee, 'Bob'); assert.equal(s.items.at(-1).status, 'done');
  s = g.change(token, 'Bob', { type: 'updateItem', id: 'item-0001', fields: { deleted: true } }).state;
  assert.equal(s.items.at(-1).deleted, 'yes');
  s = g.change(token, 'Bob', { type: 'updateItem', id: 'item-0001', fields: { deleted: false } }).state;
  assert.equal(s.items.at(-1).deleted, '');
});
test('bad input is refused', () => {
  const { g, token } = setup();
  const id = g.getState(token, -1).state.items[0].id;
  for (const op of [{ type: 'constructor' }, {}, null, { type: 'addItem', id: 'item-0001', fields: { title: ' ' } },
    { type: 'updateItem', id, fields: { status: 'nope' } }, { type: 'updateItem', id, fields: { due: '2026-02-31' } },
    { type: 'setDate', date: 5 }, { type: 'updateItem', id: 'missing-id', fields: {} }]) assert.ok(g.change(token, 'A', op).error, JSON.stringify(op));
});
test('unchanged list is not sent again', () => {
  const { g, token } = setup();
  const { rev } = g.getState(token, -1).state;
  assert.equal(g.getState(token, rev).same, true);
  g.onEdit();
  assert.ok(g.getState(token, rev).state);
});
test('numbers stay with an item and are never reused', () => {
  const { g, token } = setup();
  const add = (who, id) => g.change(token, who, { type: 'addItem', id, fields: { title: id } }).state.items.at(-1).num;
  const n = g.starterItems_().length;
  assert.equal(g.getState(token, -1).state.items[n - 1].num, String(n));
  assert.equal(add('Ann', 'item-0001'), n + 1 + '-A');
  g.change(token, 'Ann', { type: 'updateItem', id: 'item-0001', fields: { deleted: true } });
  assert.equal(add('Abe', 'item-0002'), n + 2 + '-AB');
});
test('done records who and when; putting it back clears that', () => {
  const { g, token } = setup();
  const id = g.getState(token, -1).state.items[0].id;
  let s = g.change(token, 'Ann', { type: 'updateItem', id, fields: { status: 'done', doneBy: 'Bob' }, note: 'ok', noteId: 'note-0001' }).state;
  assert.equal(s.items[0].doneBy, 'Bob'); assert.ok(s.items[0].doneAt); assert.equal(s.notes[0].who, 'Bob');
  s = g.change(token, 'Ann', { type: 'updateItem', id, fields: { status: 'todo' } }).state;
  assert.equal(s.items[0].doneBy + s.items[0].doneAt, '');
});
test('the notes box keeps dates and replaces edited notes', () => {
  const { g, token } = setup();
  const add = op => g.change(token, 'Ann', { type: 'addNote', itemId: 'family-board', ...op });
  assert.ok(add({ id: 'note-0001', text: 'x', date: '2026-02-31' }).error);
  add({ id: 'note-0001', text: 'Meeting', date: '2027-01-05' });
  const { notes } = add({ id: 'note-0002', text: 'Meeting at 3', date: '2027-01-06', replaces: 'note-0001' }).state;
  assert.equal(notes.map(n => n.text + n.date).join(), 'Meeting at 32027-01-06');
});
test('finished extras keep their time and name when edited', () => {
  const { g, token } = setup();
  const add = op => g.change(token, 'Ann', { type: 'addNote', itemId: 'family-done', ...op }).state.notes;
  const [first] = add({ id: 'note-0001', text: 'Returned the car', by: 'Bob' });
  assert.equal(first.who, 'Bob');
  const now = add({ id: 'note-0002', text: 'Returned the rental car', by: 'Bob', replaces: 'note-0001' });
  assert.equal(now.length, 1); assert.equal(now[0].at, first.at);
});
test('people have colors', () => {
  const { g, token } = setup();
  let s = g.change(token, 'Ann', { type: 'savePerson', name: 'Bob', color: 'yellow', isNew: true }).state;
  assert.equal(s.people.map(p => p.name + p.color).join(), 'Annblue,Bobyellow');
  assert.ok(g.change(token, 'Ann', { type: 'savePerson', name: 'bob', color: 'pink', isNew: true }).error);
  assert.ok(g.change(token, 'Ann', { type: 'savePerson', name: 'Cy', color: 'x', isNew: true }).error);
  s = g.change(token, 'Ann', { type: 'removePerson', name: 'Bob' }).state;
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
