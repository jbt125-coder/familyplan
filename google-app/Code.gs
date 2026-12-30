/**
 * Family Checklist: a shared, password-protected list stored in this Google Sheet.
 *
 * Every function whose name does NOT end in "_" can be called by any visitor to
 * the web page, so each of those must check the token or be harmless without one.
 *
 * @OnlyCurrentDoc
 */

const TABLES = {
  Items: ['id', 'section', 'title', 'details', 'link', 'status', 'assignee', 'due', 'rule', 'kind',
    'createdBy', 'updatedBy', 'updatedAt', 'deleted', 'num', 'doneBy', 'doneAt', 'times'],
  Notes: ['id', 'itemId', 'who', 'at', 'text', 'deleted', 'date'],
  Contacts: ['id', 'name', 'role', 'phone', 'email', 'info', 'updatedBy', 'updatedAt', 'deleted'],
  Activity: ['at', 'who', 'text'],
};
const STATUSES = { todo: 'To do', doing: 'In progress', waiting: 'Waiting', done: 'Done', na: "Doesn't apply" };
// Parts of an item that remember separately when they last changed (the "times" column, in seconds).
const TIMED = ['title', 'section', 'details', 'assignee', 'due', 'status', 'deleted'];
const COLORS = ['blue', 'yellow', 'purple', 'green', 'orange', 'pink', 'teal', 'gray'];
const BOARD = 'family-board'; // the itemId of notes in the box at the top of the list
const EXTRAS = 'family-done'; // ...and of finished things that were never on the checklist
const LIMITS = {
  doneBy: 40,
  title: 200, section: 80, details: 3000, assignee: 40, text: 3000,
  name: 100, role: 100, phone: 40, email: 120, info: 2000,
};
const MIN_PASSWORD = 8;
const MAX_TRIES = 10;
const LOCKOUT_SECONDS = 600;

/* ---------- Web page ---------- */

function doGet() {
  return HtmlService.createHtmlOutputFromFile('Index')
    .setTitle('Family Checklist')
    .addMetaTag('viewport', 'width=device-width, initial-scale=1');
}

/* ---------- Menu in the Google Sheet (owner only: getUi() fails on the web page) ---------- */

function onOpen() {
  SpreadsheetApp.getUi().createMenu('Family Checklist')
    .addItem('Set up the checklist', 'setUp')
    .addItem('Change the password', 'changePassword')
    .addToUi();
}

function setUp() {
  const ui = SpreadsheetApp.getUi();
  if (props_().getProperty('hash')) {
    ui.alert('The checklist is already set up. To pick a new password, use "Change the password".');
    return;
  }
  if (!askForPassword_(ui)) return;
  createTables_();
  ui.alert('The checklist is ready. Next, go back to the setup guide and do the "Deploy" step.');
}

function changePassword() {
  const ui = SpreadsheetApp.getUi();
  if (askForPassword_(ui)) ui.alert('Password changed. Everyone will need to sign in again with the new one.');
}

function askForPassword_(ui) {
  const answer = ui.prompt('Choose a family password',
    'At least ' + MIN_PASSWORD + ' characters. Avoid names and birthdays.', ui.ButtonSet.OK_CANCEL);
  if (answer.getSelectedButton() !== ui.Button.OK) return false;
  const password = answer.getResponseText().trim();
  if (password.length < MIN_PASSWORD) {
    ui.alert('That password is too short, so nothing was changed. Please try again.');
    return false;
  }
  savePassword_(password);
  return true;
}

/** Someone typed directly in the Sheet: make open pages reload. */
function onEdit() {
  bumpRev_();
}

/* ---------- Called by the web page ---------- */

function signIn(password, name) {
  name = clean_(name, LIMITS.assignee);
  if (!name) return { error: 'Please type your name.' };
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(10000)) return { error: 'The list is busy. Please try again.' };
  try {
    const p = props_().getProperties();
    if (!p.hash) return { error: 'The checklist has not been set up yet.' };
    const cache = CacheService.getScriptCache();
    const tries = Number(cache.get('tries') || 0);
    if (tries >= MAX_TRIES) return { error: 'Too many wrong passwords. Please wait 10 minutes and try again.' };
    if (hash_(String(password || '').trim(), p.salt) !== p.hash) {
      cache.put('tries', String(tries + 1), LOCKOUT_SECONDS);
      return { error: 'That password is not right. Please check it and try again.' };
    }
    cache.remove('tries');
    migrate_();
    name = ensurePerson_(name).name;
    return { token: p.token, name: name, state: state_() };
  } finally {
    lock.releaseLock();
  }
}

function getState(token, rev) {
  const p = props_().getProperties();
  if (!allowed_(p, token)) return { signedOut: true };
  return p.rev === String(rev) ? { same: true } : { state: state_() };
}

/** Every change goes through here, one at a time, so two people can't overwrite each other's rows. */
function change(token, name, op) {
  if (!allowed_(props_().getProperties(), token)) return { signedOut: true };
  name = clean_(name, LIMITS.assignee) || 'Someone';
  op = op || {};
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(15000)) return { error: 'The list is busy. Please try again.' };
  try {
    const action = Object.prototype.hasOwnProperty.call(ACTIONS_, op.type) && ACTIONS_[op.type];
    if (!action) return { error: 'Unknown change.' };
    const problem = action(name, op);
    if (problem) return { error: problem };
    SpreadsheetApp.flush();
    bumpRev_();
    return { state: state_() };
  } finally {
    lock.releaseLock();
  }
}

/* ---------- Changes ---------- */

const ACTIONS_ = {
  addItem: function (who, op) {
    const f = pick_(op.fields, ['title', 'section', 'details', 'assignee', 'due']);
    if (!f.title) return 'Please give the item a name.';
    if (!validId_(op.id) || !validDue_(f.due)) return 'That item could not be added.';
    if (find_('Items', op.id)) return; // a retry of an add that already worked
    const item = Object.assign({ id: op.id, status: 'todo', createdBy: who, num: nextNumber_(read_('Items'), who) },
      stamp_(who), f, { section: f.section || 'Other' });
    item.times = touch_('', TIMED);
    append_('Items', [item]);
    log_(who, 'added ' + label_(item));
  },
  updateItem: function (who, op) {
    const row = find_('Items', op.id);
    if (!row) return 'That item could not be found.';
    const f = pick_(op.fields, ['title', 'section', 'details', 'assignee', 'due', 'status', 'deleted', 'doneBy']);
    if ('title' in f && !f.title) return 'Please give the item a name.';
    if ('due' in f && !validDue_(f.due)) return 'That date is not valid.';
    if ('status' in f && !STATUSES[f.status]) return 'That status is not valid.';
    if ('deleted' in f) f.deleted = f.deleted ? 'yes' : '';
    const note = clean_(op.note, LIMITS.text);
    if (note && !validId_(op.noteId)) return 'That note could not be added.';
    f.times = touch_(row.data.times, TIMED.filter(function (k) { return k in f; }));
    if (f.status) {
      const over = f.status === 'done' || f.status === 'na';
      f.doneBy = over ? f.doneBy || who : '';
      f.doneAt = over ? new Date().toISOString() : '';
    } else {
      delete f.doneBy;
    }
    update_('Items', row, Object.assign(f, stamp_(who)));
    if (note && !find_('Notes', op.noteId)) {
      append_('Notes', [{ id: op.noteId, itemId: op.id, who: f.doneBy || who, at: new Date().toISOString(), text: note }]);
    }
    const title = label_(Object.assign({}, row.data, f));
    if ('deleted' in f) log_(who, (f.deleted ? 'deleted ' : 'restored ') + title);
    else if ('status' in f) log_(who, 'marked ' + title + ' as ' + STATUSES[f.status].toLowerCase() +
      (f.doneBy && f.doneBy !== who ? ', completed by ' + f.doneBy : ''));
    else if (f.assignee && f.assignee !== row.data.assignee) log_(who, 'assigned ' + title + ' to ' + f.assignee);
    else log_(who, 'edited ' + title);
  },
  addNote: function (who, op) {
    const board = op.itemId === BOARD;
    const extra = op.itemId === EXTRAS;
    const item = board || extra || find_('Items', op.itemId);
    const text = clean_(op.text, LIMITS.text);
    const date = board && op.date ? op.date : '';
    if (date && !isDate_(date)) return 'That date is not valid.';
    if (!item || !validId_(op.id)) return 'That item could not be found.';
    if (!text) return 'Please type a note first.';
    if (find_('Notes', op.id)) return;
    const old = (board || extra) && op.replaces && find_('Notes', op.replaces); // editing = a new note in place of the old one
    const by = extra && clean_(op.by, LIMITS.assignee) || who;
    const at = extra && old ? old.data.at : new Date().toISOString(); // fixing a typo doesn't change when it was finished
    append_('Notes', [{ id: op.id, itemId: op.itemId, who: by, at: at, text: text, date: date }]);
    if (old) update_('Notes', old, { deleted: 'yes' });
    log_(who, board || extra ? (old ? 'changed' : 'added') + (board ? ' an upcoming event or note' : ' something completed') : 'added a note to ' + label_(item.data));
  },
  /** Puts a note on another calendar day, or takes it off ('none'). A new copy replaces it, so other phones pick it up. */
  moveNote: function (who, op) {
    const row = find_('Notes', op.id);
    if (!row) return 'That note could not be found.';
    if (!validId_(op.newId) || !(op.date === 'none' || isDate_(op.date))) return 'Please choose a date.';
    if (find_('Notes', op.newId)) return;
    append_('Notes', [Object.assign({}, row.data, { id: op.newId, date: op.date, deleted: '' })]);
    update_('Notes', row, { deleted: 'yes' });
    log_(who, op.date === 'none' ? 'took a note off the calendar' : 'moved a note on the calendar');
  },
  deleteNote: function (who, op) {
    const row = find_('Notes', op.id);
    if (!row) return 'That note could not be found.';
    update_('Notes', row, { deleted: 'yes' });
    log_(who, 'removed a note');
  },
  saveContact: function (who, op) {
    const f = pick_(op.fields, ['name', 'role', 'phone', 'email', 'info', 'deleted']);
    if ('name' in f && !f.name) return 'Please give the contact a name.';
    if ('deleted' in f) f.deleted = f.deleted ? 'yes' : '';
    const row = find_('Contacts', op.id);
    if (row) {
      update_('Contacts', row, Object.assign(f, stamp_(who)));
    } else {
      if (!validId_(op.id) || !f.name) return 'Please give the contact a name.';
      append_('Contacts', [Object.assign({ id: op.id }, f, stamp_(who))]);
    }
    const verb = 'deleted' in f ? (f.deleted ? 'deleted' : 'restored') : (row ? 'edited' : 'added');
    log_(who, verb + ' the contact "' + (f.name || row.data.name) + '"');
  },
  savePerson: function (who, op) {
    const name = clean_(op.name, LIMITS.assignee);
    if (!name) return 'Please type a name.';
    if (COLORS.indexOf(op.color) < 0) return 'Please choose a color.';
    const people = people_();
    const old = person_(people, name);
    if (op.isNew && old && !old.deleted) return old.name + ' is already on the list.';
    if (old) Object.assign(old, { name: op.isNew ? name : old.name, color: op.color, deleted: '', at: Math.max(secs_(), old.at + 1) });
    else people.push({ name: name, color: op.color, tag: newTag_(people, name), at: secs_(), deleted: '' });
    savePeople_(people);
    log_(who, (op.isNew ? 'added ' : 'changed the color for ') + name);
  },
  removePerson: function (who, op) {
    const people = people_();
    const old = person_(people, op.name);
    if (!old) return 'That person could not be found.';
    Object.assign(old, { deleted: 'yes', at: Math.max(secs_(), old.at + 1) });
    savePeople_(people);
    log_(who, 'removed ' + old.name + ' from the names');
  },
  setDate: function (who, op) {
    if (op.date !== '' && !isDate_(op.date)) return 'That date is not valid.';
    props_().setProperty('dateOfDeath', op.date);
    log_(who, op.date ? 'set the date of death' : 'cleared the date of death');
  },
};

/* ---------- People, colors and item numbers ---------- */

/** Everyone ever added: { name, color, tag, at, deleted }. "at" is 0 when the app picked the color itself. */
function people_() {
  return JSON.parse(props_().getProperty('people') || '[]').reduce(function (all, p) {
    all.push(typeof p === 'string' ? { name: p, color: freeColor_(all), tag: newTag_(all, p), at: 0, deleted: '' } : p);
    return all;
  }, []);
}

function savePeople_(people) { props_().setProperty('people', JSON.stringify(people)); }

function person_(people, name) {
  const key = String(name || '').toLowerCase();
  return people.filter(function (p) { return p.name.toLowerCase() === key; })[0];
}

function ensurePerson_(name) {
  const people = people_();
  let p = person_(people, name);
  if (p && !p.deleted) return p;
  if (p) {
    p.deleted = '';
    p.at = Math.max(secs_(), p.at + 1);
  } else {
    p = { name: name, color: freeColor_(people), tag: newTag_(people, name), at: 0, deleted: '' };
    people.push(p);
  }
  savePeople_(people);
  bumpRev_();
  return p;
}

function freeColor_(people) {
  const used = people.filter(function (p) { return !p.deleted; }).map(function (p) { return p.color; });
  return COLORS.filter(function (c) { return used.indexOf(c) < 0; })[0] || COLORS[people.length % COLORS.length];
}

/** The letters after an added item's number: an initial, or more letters if that one is taken. */
function newTag_(people, name) {
  const used = people.map(function (p) { return p.tag; });
  const letters = name.toUpperCase().replace(/[^A-Z0-9]/g, '') || 'X';
  for (let n = 1; n <= letters.length; n++) {
    if (used.indexOf(letters.slice(0, n)) < 0) return letters.slice(0, n);
  }
  let i = 2;
  while (used.indexOf(letters + i) >= 0) i++;
  return letters + i;
}

/** Counts deleted items too, so a number is never used twice. */
function nextNumber_(items, name) {
  const top = items.reduce(function (max, i) { return Math.max(max, parseInt(i.num, 10) || 0); }, 0);
  return (top + 1) + '-' + ensurePerson_(name).tag;
}

function label_(item) { return '#' + item.num + ' "' + item.title + '"'; }

function secs_(iso) { return Math.floor((iso ? new Date(iso) : new Date()).getTime() / 1000) || 0; }

function times_(text) { try { return JSON.parse(text) || {}; } catch (e) { return {}; } }

function touch_(old, fields) {
  const times = times_(old);
  fields.forEach(function (f) { times[f] = Math.max(secs_(), (times[f] || 0) + 1); });
  return JSON.stringify(times);
}

/** Fills in what lists made by an earlier version don't have yet. */
function migrate_() {
  const items = read_('Items');
  const starters = starterItems_();
  items.forEach(function (item, i) {
    if (item.num) return;
    const base = starters[i] || {};
    item.num = i < starters.length ? String(i + 1) : nextNumber_(items, item.createdBy || 'Someone');
    if (item.updatedAt) {
      const times = {};
      TIMED.forEach(function (f) {
        if (i >= starters.length || item[f] !== (f === 'status' ? 'todo' : base[f] || '')) times[f] = secs_(item.updatedAt);
      });
      item.times = JSON.stringify(times);
      if (item.status === 'done' || item.status === 'na') {
        item.doneBy = item.updatedBy;
        item.doneAt = item.updatedAt;
      }
    }
    if (item.assignee) ensurePerson_(item.assignee);
    write_('Items', i + 2, [item]);
  });
  savePeople_(people_());
}

/* ---------- Reading and writing the Sheet ---------- */

function state_() {
  const p = props_().getProperties(); // read before the rows, so a later change is never missed
  const live = function (r) { return !r.deleted; };
  return {
    rev: Number(p.rev || 0),
    dateOfDeath: p.dateOfDeath || '',
    people: people_().filter(live),
    items: read_('Items'),
    notes: read_('Notes').filter(live),
    contacts: read_('Contacts'),
    activity: recentActivity_(60),
  };
}

function sheet_(name) {
  const sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(name);
  if (!sheet) throw new Error('The "' + name + '" tab is missing from the Google Sheet.');
  return sheet;
}

function createTables_() {
  const book = SpreadsheetApp.getActiveSpreadsheet();
  Object.keys(TABLES).forEach(function (name) {
    if (book.getSheetByName(name)) return;
    const cols = TABLES[name];
    const sheet = book.insertSheet(name);
    sheet.getRange(1, 1, 1, cols.length).setValues([cols]).setFontWeight('bold');
    sheet.setFrozenRows(1);
    if (name === 'Items') {
      append_('Items', starterItems_().map(function (item, i) {
        return Object.assign({ id: Utilities.getUuid(), status: 'todo', num: String(i + 1) }, item);
      }));
    }
  });
  bumpRev_();
}

function toRecord_(cols, row) {
  const record = {};
  cols.forEach(function (col, i) { record[col] = fromCell_(row[i]); });
  return record;
}

function read_(name) {
  const rows = sheet_(name).getDataRange().getDisplayValues();
  return rows.slice(1).map(function (row) { return toRecord_(TABLES[name], row); })
    .filter(function (r) { return r.id; });
}

function recentActivity_(count) {
  const sheet = sheet_('Activity');
  const last = sheet.getLastRow();
  const n = Math.min(count, last - 1);
  if (n < 1) return [];
  return sheet.getRange(last - n + 1, 1, n, TABLES.Activity.length).getDisplayValues()
    .map(function (row) { return toRecord_(TABLES.Activity, row); }).reverse();
}

function find_(name, id) {
  if (!id) return null;
  const rows = sheet_(name).getDataRange().getDisplayValues();
  for (let i = 1; i < rows.length; i++) {
    if (rows[i][0] === id) return { number: i + 1, data: toRecord_(TABLES[name], rows[i]) };
  }
  return null;
}

function write_(name, firstRow, records) {
  const cols = TABLES[name];
  const sheet = sheet_(name);
  const missing = firstRow + records.length - 1 - sheet.getMaxRows();
  if (missing > 0) sheet.insertRowsAfter(sheet.getMaxRows(), missing);
  sheet.getRange(firstRow, 1, records.length, cols.length)
    .setNumberFormat('@') // plain text, so Sheets doesn't reformat dates or phone numbers
    .setValues(records.map(function (r) {
      return cols.map(function (col) { return toCell_(r[col]); });
    }));
}

function append_(name, records) { write_(name, sheet_(name).getLastRow() + 1, records); }

function update_(name, row, fields) { write_(name, row.number, [Object.assign({}, row.data, fields)]); }

function log_(who, text) { append_('Activity', [{ at: new Date().toISOString(), who: who, text: text }]); }

/** Text such as "=1+1" would run as a formula. An invisible first character keeps it as text. */
function toCell_(value) {
  const s = value === undefined || value === null ? '' : String(value);
  return /^[=+\-@']/.test(s) ? '\u200B' + s : s;
}

function fromCell_(value) { return String(value === undefined ? '' : value).replace(/^\u200B/, ''); }

/* ---------- Small helpers ---------- */

function props_() { return PropertiesService.getScriptProperties(); }

function bumpRev_() {
  props_().setProperty('rev', String(Number(props_().getProperty('rev') || 0) + 1));
}

function allowed_(p, token) { return Boolean(p.token) && typeof token === 'string' && token === p.token; }

function savePassword_(password) {
  const salt = Utilities.getUuid();
  props_().setProperties({
    salt: salt,
    hash: hash_(password, salt),
    token: Utilities.getUuid() + Utilities.getUuid(), // a new token signs everyone out
  });
}

function hash_(password, salt) {
  let bytes = Utilities.computeHmacSha256Signature(password, salt);
  const key = Utilities.newBlob(salt).getBytes();
  for (let i = 0; i < 200; i++) bytes = Utilities.computeHmacSha256Signature(bytes, key);
  return Utilities.base64Encode(bytes);
}

function clean_(value, max) {
  return String(value === undefined || value === null ? '' : value).trim().slice(0, max);
}

function pick_(fields, names) {
  const out = {};
  names.forEach(function (n) {
    if (!fields || !Object.prototype.hasOwnProperty.call(fields, n)) return;
    out[n] = n === 'deleted' ? Boolean(fields[n]) : clean_(fields[n], LIMITS[n] || 20);
  });
  return out;
}

function stamp_(who) { return { updatedBy: who, updatedAt: new Date().toISOString() }; }

function validId_(id) { return typeof id === 'string' && /^[\w-]{8,64}$/.test(id); }

function isDate_(s) {
  if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const d = new Date(s + 'T00:00:00Z');
  return !isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}

/** '' = use the item's own rule, 'none' = no date, otherwise YYYY-MM-DD. */
function validDue_(s) { return !s || s === 'none' || isDate_(s); }

/* ---------- Starter checklist ----------
 * rule: when it's due, counted from the date of death (d = days, m = months, y = years,
 *       tax = April 15 of the next year, mar1 = the next March 1).
 * kind: 'deadline' for a real deadline; otherwise the date is only a suggestion.
 */
function starterItems_() {
  const out = [];
  let section = '';
  const add = function (title, details, extra) {
    out.push(Object.assign({ section: section, title: title, details: details }, extra));
  };

  section = 'First few days';
  add('Look for the original will',
    'Check home files, a safe, a safe deposit box, his email, and any attorney he used. Also ask the county clerk whether a will was already deposited. Keep the original intact: do not remove staples or write on it.',
    { rule: 'd5' });
  add('Deposit the original will with the clerk of court',
    'Florida requires whoever holds the original will to deposit it with the clerk in the county handling the estate within 10 days of learning of the death. A copy does not count, and this does not open probate by itself. The date shown counts from the date of death to be safe. If it has passed, deposit the will right away. If there is no will, mark this "Doesn\'t apply".',
    { rule: 'd10', kind: 'deadline', link: 'https://www.flsenate.gov/Laws/Statutes/2025/732.901' });
  add('Order certified death certificates',
    'The funeral home can usually order these. Many families get 8 to 12. Florida issues them with and without the cause of death: life insurers often want the version with it, while other offices often accept the version without it.',
    { rule: 'd7', link: 'https://www.floridahealth.gov/certificates-records/death-certificates/' });
  add('Look for prepaid funeral or burial arrangements',
    'Check his papers for a prepaid funeral contract, cemetery plot or cremation plan before paying for new arrangements. Keep every funeral receipt, because the estate may be able to repay whoever paid.',
    { rule: 'd3' });
  add('Confirm Social Security was notified',
    'The funeral home often reports the death, but confirm it by calling 1-800-772-1213. Social Security is not paid for the month of death, so leave any payment for that month or later in the bank, because it has to be returned.',
    { rule: 'd7' });
  add('Secure the home, vehicles, mail and valuables',
    'Lock up the home and vehicles, collect spare keys, bring in or forward the mail, and put cash, jewelry, medications, firearms and documents somewhere safe. Arrange care for any pets.',
    { rule: 'd3' });
  add('Stop using his cards, accounts and power of attorney',
    'A power of attorney ends at death. Do not use cards or accounts in his name alone, move money out of them, or give away belongings until it is clear who has legal authority.',
    { rule: 'd3' });
  add('Notify his employer or former employer',
    'If he was working, ask about his final paycheck, unused vacation, life insurance, retirement plan and health coverage for his spouse.',
    { rule: 'd7' });

  section = 'Papers to find';
  add('Look for a trust',
    'Look for a trust document, deeds or accounts titled in the name of a trust, or letters from an attorney. If there is one, the person named as trustee has separate legal duties and should talk to an attorney.',
    { rule: 'd14' });
  add('Gather bank, investment and retirement statements',
    'Collect recent statements and watch the mail and email for a few months. Last year\'s tax return is a good map of accounts, because it lists interest, dividends and pensions.',
    { rule: 'd21' });
  add('Gather insurance policies',
    'Look for life, home, auto, boat, health and long-term care policies. Bank and card statements can reveal premium payments.',
    { rule: 'd21' });
  add('Gather deeds, titles and loan papers',
    'Find the deed to the home, vehicle and boat titles, and mortgage or loan statements. How each one is titled decides whether it needs probate.',
    { rule: 'd21' });
  add('Gather personal records and recent tax returns',
    'Birth certificate, marriage certificate, any divorce papers, and the last three years of tax returns. Do not type Social Security numbers into this app.',
    { rule: 'd21' });
  add('Keep his phone and email working for now',
    'Security codes and bills may still go there. Keep his phone line active until all important accounts are handled.');

  section = 'Money coming in';
  add('Claim life insurance',
    'Call each insurer for its claim form. Ask about coverage through his job, a union, a credit card, a bank or the mortgage. The free NAIC policy locator can search for policies you do not know about.',
    { rule: 'd30', link: 'https://eapps.naic.org/life-policy-locator/' });
  add('Ask about Social Security survivor benefits',
    'A surviving spouse may qualify for monthly benefits. Call 1-800-772-1213 and ask what is available now versus later, since the timing can change the amount.',
    { rule: 'd30' });
  add('Apply for the $255 Social Security death payment',
    'This one-time payment is for an eligible spouse or child. It is not always automatic, and you must apply within 2 years of the death.',
    { rule: 'y2', kind: 'deadline', link: 'https://www.ssa.gov/personal-record/when-someone-dies/lump-sum-death-payment' });
  add('Contact retirement plans and pensions',
    'For each 401(k), IRA, pension and annuity, ask who the beneficiary is and what forms are needed. Ask about survivor pension payments and whether this year\'s required withdrawal was taken. Get tax advice before cashing anything out, because a spouse often has better options.',
    { rule: 'd45' });
  add('Handle joint and payable-on-death bank accounts',
    'These usually pass directly to the other owner or the named beneficiary with a death certificate. Ask the bank what it needs.',
    { rule: 'd30' });
  add('Collect his final paycheck and any refunds',
    'Include unused vacation, and refunds from insurance, subscriptions, deposits or memberships.',
    { rule: 'd45' });
  add('Search for unclaimed property',
    'Florida\'s official site is free. Search other states where he lived too, and avoid anyone who charges a fee to do it.',
    { rule: 'd90', link: 'https://www.fltreasurehunt.gov' });

  section = 'Bills, debts and accounts';
  add('List all bills and debts',
    'Mortgage, cards, loans, medical bills, taxes and utilities. For each, note who owes it, the monthly amount and whether it is on autopay.',
    { rule: 'd21' });
  add('Do not pay his personal debts yet',
    'His debts are normally paid from his estate, not by relatives. A co-signer or joint account holder may still owe, and a spouse should ask an attorney. Do not let a collector pressure anyone into paying or accepting responsibility.',
    { link: 'https://consumer.ftc.gov/articles/debts-and-deceased-relatives' });
  add('Keep essential bills current',
    'Keep up the mortgage, home and auto insurance, utilities, property taxes and HOA dues. Keep a record of who paid what so they can ask to be repaid.',
    { rule: 'd14' });
  add('Notify banks and credit card companies',
    'Ask them to close or freeze accounts in his name only. Before closing a bank account, check for deposits and automatic payments still using it.',
    { rule: 'd30' });
  add('Notify the three credit bureaus',
    'Ask Equifax, Experian and TransUnion to mark his file as deceased, which helps prevent identity theft. Request a copy of his credit report too, because it can reveal unknown debts.',
    { rule: 'd30' });
  add('Cancel subscriptions, memberships and phone service',
    'Look through recent statements for repeating charges. Leave the phone until last.',
    { rule: 'd60' });
  add('Handle online accounts',
    'Email, photos, social media, shopping and payment apps. Save family photos before closing anything.',
    { rule: 'd90' });
  add('Handle Medicare and other health coverage',
    'Social Security normally tells Medicare. Separately contact any drug, Advantage, supplement or employer plan, and ask about refunds.',
    { rule: 'd30' });

  section = 'The home';
  add('Tell the homeowners insurance company',
    'Ask what is needed to keep the home covered. If nobody will be living there, say so, because coverage can be limited for a vacant home.',
    { rule: 'd14' });
  add('Check how the home is titled',
    'A home owned by both spouses usually passes to the surviving spouse. If it was in his name alone, talk to an attorney before selling, moving out or signing anything, because Florida homestead rules are strict.',
    { rule: 'd30' });
  add('Decide on the surviving spouse\'s homestead choice, if it applies',
    'If the home was in his name alone, the surviving spouse may receive the right to live there for life, with his children owning the rest. The spouse can choose a one-half ownership share instead. That choice generally must be made within 6 months of the death and cannot be undone. Get legal advice well before the date.',
    { rule: 'm6', kind: 'deadline', link: 'https://www.flsenate.gov/Laws/Statutes/2024/732.401' });
  add('Contact the mortgage company',
    'Ask what it needs to speak with the spouse or executor, and whether there was mortgage life insurance. Keep making payments.',
    { rule: 'd30' });
  add('Update the homestead property tax exemption',
    'Call the county property appraiser. Ask whether the surviving spouse needs to file anything to keep the exemption, and whether a widow or widower exemption is available. March 1 is the usual yearly filing date.',
    { rule: 'mar1' });
  add('Get the home\'s value as of the date of death',
    'Ask a CPA whether to get an appraisal. The date-of-death value can lower taxes if the home is later sold.',
    { rule: 'd90' });

  section = 'Vehicles and boats';
  add('Update vehicle and boat insurance',
    'Tell the insurer before anyone keeps driving. Ask who is covered and keep the policy active until the vehicle is transferred or sold.',
    { rule: 'd14' });
  add('Transfer vehicle titles',
    'A surviving spouse can use Florida form HSMV 82152 with a certified death certificate to move the title into their name without a title fee. Registration fees may still apply. The county tax collector handles this and can explain other situations.',
    { rule: 'd60', link: 'https://www.flhsmv.gov/pdf/forms/82152.pdf' });
  add('Transfer or sell boats and trailers',
    'Ask the county tax collector which forms are needed for the title and registration. Also notify any marina or storage facility.',
    { rule: 'd90' });
  add('Cancel his driver license, toll account and parking permits',
    'Ask the tax collector\'s office about the license and any disabled parking permit. Close or transfer SunPass and request the balance.',
    { rule: 'd60' });

  section = 'Probate and legal';
  add('Talk to a Florida probate attorney',
    'Bring the will, death certificate, a list of assets with how each is titled, and a list of debts. Ask what needs probate, what it will cost, and what the surviving spouse is entitled to. Many offer a first consultation.',
    { rule: 'd21' });
  add('Confirm who will be in charge of the estate',
    'Florida calls this person the personal representative. A will usually names them, but they have no authority until the court appoints them. Without a will, a surviving spouse has first preference.',
    { rule: 'd30' });
  add('Find out which kind of probate is needed, if any',
    'Joint accounts and assets with a named beneficiary usually skip probate. On July 1, 2026, Florida raised the limit for its simpler process, summary administration, from $75,000 to $150,000. Ask the attorney whether it fits.',
    { rule: 'd45', link: 'https://www.flsenate.gov/Committees/BillSummaries/2026/html/1337' });
  add('If there is no will, learn who inherits',
    'Florida law decides who inherits when there is no will. The shares depend on whether all of his children are also the surviving spouse\'s children, and on any children the spouse has from another relationship. Ask the attorney.',
    { rule: 'd45' });
  add('Ask about the surviving spouse\'s rights',
    'Ask about the elective share, family allowance and exempt property. Each has its own deadline.',
    { rule: 'd60' });
  add('Handle the notice to creditors',
    'In a formal probate, a notice is published and known creditors are notified. Most creditors then have about 3 months to file a claim. Ask the attorney when it is safe to pay debts and hand out property.');
  add('Before turning down an inheritance, get advice',
    'If someone may want an inheritance to pass to the next person instead, a tax-qualified disclaimer is generally due within 9 months, and they must not accept the property first.',
    { rule: 'm9', kind: 'deadline' });

  section = 'Taxes';
  add('Choose a CPA or tax preparer',
    'Find someone who has handled returns for people who have died and for estates.',
    { rule: 'd60' });
  add('File his final federal income tax return',
    'It covers January 1 through the date of death. A surviving spouse can usually file jointly for that year. Also check whether the previous year\'s return was filed. Florida has no personal income tax.',
    { rule: 'tax', kind: 'deadline', link: 'https://www.irs.gov/taxtopics/tc356' });
  add('Ask whether the estate needs its own tax return',
    'If the estate or a trust earns income after the death, it may need its own tax ID number and a Form 1041.',
    { rule: 'd90' });
  add('Ask about a federal estate tax return',
    'Most estates owe no federal estate tax, and Florida has no estate or inheritance tax. A surviving spouse may still want to file Form 706 to keep his unused exemption, called portability. It is normally due 9 months after the death, though extra time may be available.',
    { rule: 'm9', kind: 'deadline' });
  add('Record investment values as of the date of death',
    'Ask each brokerage for a date-of-death value and confirm that it updates the cost basis.',
    { rule: 'd90' });

  section = 'Looking after the surviving spouse';
  add('Check health insurance',
    'If the spouse was covered through his job, ask right away about COBRA, Marketplace and Medicare choices. The sign-up windows can be 60 days or less.',
    { rule: 'd30' });
  add('Make a new monthly budget',
    'Compare income that will continue with regular bills. A household usually keeps only the larger of two Social Security benefits, not both.',
    { rule: 'd60' });
  add('Update beneficiaries, will and power of attorney',
    'Update the spouse\'s own will, health care surrogate, power of attorney, and the beneficiaries on insurance, retirement and bank accounts.',
    { rule: 'd120' });
  add('Watch for scams',
    'Families are often targeted after an obituary. Be wary of surprise debts, calls claiming to be from Social Security, and pressure to invest or sell. Check with another family member before paying.');
  add('Wait on big decisions when you can',
    'Selling the home, large gifts and new investments can usually wait. Grief support is available through hospices, faith groups and doctors.');

  return out;
}
