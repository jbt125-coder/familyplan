/**
 * Family Checklist: keeps everyone's list the same, in a Google Sheet you own.
 * Setup steps are in SETUP.md. The passcode is NOT in this file: it lives in
 * Project Settings > Script properties, as PASSCODE.
 *
 * The website runs this same file inside the page, against the phone's own storage,
 * and the two copies are combined by sync_ below. So whenever this file changes, also
 * paste it into Google and deploy a new version.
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
const FOCUS = "Today's focus"; // the section of items made for that box
const EXTRAS = 'family-done'; // ...and of finished things that were never on the checklist
const CONTACT_FIELDS = ['name', 'role', 'phone', 'email', 'info', 'updatedBy', 'deleted'];
const LIMITS = {
  doneBy: 40,
  title: 200, section: 80, details: 3000, assignee: 40, text: 3000,
  name: 100, role: 100, phone: 40, email: 120, info: 2000,
};
const MIN_PASSCODE = 8;
const MAX_MISSES = 30;
// Starter items are known to phones by their position in the list ("n"), which works because rows are
// never removed. If the starter list is ever reordered, raise this, or older copies would be mixed up.
const VERSION = 2;

/* ---------- Google web app ---------- */

/** Run this once from the editor. It makes the Google Sheet and its tabs. */
function setup() {
  const pass = String(props_().getProperty('PASSCODE') || '').trim();
  if (pass.length < MIN_PASSCODE) {
    throw new Error('Almost done: under Project Settings > Script properties, add PASSCODE with at least ' + MIN_PASSCODE + ' characters. Then run setup again.');
  }
  createTables_();
}

function doGet() {
  return ContentService.createTextOutput('This is where the Family Checklist saves. Please open the website instead.');
}

function doPost(e) {
  let r;
  try {
    r = sync_(JSON.parse(e.postData.contents));
  } catch (err) {
    console.error(err);
    r = { ok: false, error: 'The Google Sheet could not save that. It will try again.' };
  }
  return ContentService.createTextOutput(JSON.stringify(r)).setMimeType(ContentService.MimeType.JSON);
}

/** A phone sends what it has (if anything changed) and gets back what it's missing (if anything did). */
function sync_(b) {
  const no = refuse_(b.pass);
  if (no) return { ok: false, auth: true, error: no };
  if (!b.pack && b.rev && String(b.rev) === props_().getProperty('rev')) return { ok: true, rev: b.rev };
  const sent = b.pack ? check_(b.pack) : null;
  // Only reading: no need to wait for anyone. The number is read first, so a save in progress is fetched next time.
  if (!sent) {
    const rev = props_().getProperty('rev');
    return { ok: true, rev: rev, pack: pack_('', true, true) };
  }
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) return { ok: false, error: 'The list is busy. It will try again.' };
  try {
    kept_ = {};
    if (merge_(sent).touched) {
      bumpRev_();
      SpreadsheetApp.flush();
    }
    return { ok: true, rev: props_().getProperty('rev'), pack: pack_('', true, true) };
  } finally {
    kept_ = null;
    lock.releaseLock();
  }
}

function refuse_(pass) {
  const right = String(props_().getProperty('PASSCODE') || '').trim();
  if (right.length < MIN_PASSCODE) return 'The family passcode has not been set up yet.';
  const cache = CacheService.getScriptCache();
  const misses = Number(cache.get('misses') || 0);
  if (misses >= MAX_MISSES) return 'Too many wrong passcodes. Please wait ten minutes and try again.';
  if (typeof pass === 'string' && pass.trim() === right) return '';
  cache.put('misses', String(misses + 1), 600);
  return 'That passcode is not right. Please try again.';
}

/** Makes one change and returns the new list, or { error }. */
function change_(who, op) {
  who = clean_(who, LIMITS.assignee) || 'Someone';
  op = op || {};
  const action = Object.prototype.hasOwnProperty.call(ACTIONS_, op.type) && ACTIONS_[op.type];
  if (!action) return { error: 'Unknown change.' };
  const problem = action(who, op);
  if (problem) return { error: problem };
  bumpRev_();
  return { state: state_() };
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
  /**
   * Puts a checklist item in Today's focus, or takes it off (no date). The mark is a note on the item that has a
   * date, so it travels between phones like any note. Items made for Today's focus use their due date instead.
   */
  focusItem: function (who, op) {
    const row = find_('Items', op.id);
    if (!row) return 'That item could not be found.';
    if (op.date && (!isDate_(op.date) || !validId_(op.noteId))) return 'Please choose a date.';
    if (op.date && find_('Notes', op.noteId)) return;
    const notes = read_('Notes');
    notes.forEach(function (n) {
      if (n.itemId === op.id && n.date && !n.deleted && n.text.indexOf(FOCUS) === 0) n.deleted = 'yes';
    });
    if (op.date) {
      const time = clean_(op.time, 10);
      notes.push({ id: op.noteId, itemId: op.id, who: who, at: new Date().toISOString(), text: FOCUS + (time ? ', ' + time : ''), date: op.date });
    }
    if (notes.length) write_('Notes', 2, notes);
    log_(who, (op.date ? 'put ' : 'took ') + label_(row.data) + (op.date ? " in Today's focus" : " off Today's focus"));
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
    props_().setProperty('dateAt', String(Math.max(secs_(), Number(props_().getProperty('dateAt') || 0) + 1)));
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

/* ---------- Combining two copies of the list ---------- */

function starters_() {
  return starterItems_().map(function (item, n) { return Object.assign({ status: 'todo', num: String(n + 1) }, item); });
}

/** Everything that differs from a fresh list. extras: notes and contacts too. log: recent changes too. */
function pack_(by, extras, log) {
  const items = read_('Items');
  const count = starterItems_().length;
  const p = props_().getProperties();
  const place = {};
  items.forEach(function (item, n) { place[item.id] = n; });
  const out = {
    v: VERSION, by: by, date: p.dateOfDeath || '', dateAt: Number(p.dateAt) || 0, people: people_(), notes: [], contacts: [],
    items: items.map(function (r, n) {
      const t = times_(r.times);
      const keys = Object.keys(t);
      if (!keys.length) return null;
      const o = n < count ? { n: n } : { id: r.id, num: r.num, by: r.createdBy };
      o.t = t;
      o.f = {};
      keys.forEach(function (k) { o.f[k] = r[k]; });
      if (r.doneAt) Object.assign(o, { doneBy: r.doneBy, doneAt: secs_(r.doneAt) });
      return o;
    }).filter(Boolean),
  };
  if (extras) {
    out.notes = read_('Notes').map(function (r) {
      const n = place[r.itemId];
      const o = { id: r.id, who: r.who, at: secs_(r.at), text: r.deleted ? '' : r.text, deleted: r.deleted };
      if (n < count) o.n = n; else o.item = r.itemId;
      if (r.date) o.date = r.date;
      return o;
    });
    out.contacts = read_('Contacts').map(function (r) {
      const o = { id: r.id, at: secs_(r.updatedAt) };
      CONTACT_FIELDS.forEach(function (c) { if (r[c]) o[c] = r[c]; });
      return o;
    });
  }
  if (log) out.log = recentActivity_(60);
  return out;
}

/** What arrives could have been written by anyone, so keep only known fields with sensible values. */
function check_(p) {
  const list = Array.isArray;
  if (!p || (p.v !== 1 && p.v !== VERSION) || !list(p.items) || !list(p.notes) || !list(p.contacts)) throw new Error('unreadable');
  const starters = starters_();
  const now = secs_();
  const at = function (x) { return Math.min(Math.max(Math.floor(Number(x)) || 0, 0), now); };
  const thing = function (r) { return r && typeof r === 'object'; };
  const starter = function (r) { return Number.isInteger(r.n) && r.n >= 0 && r.n < starters.length; };
  const has = function (o, k) { return Object.prototype.hasOwnProperty.call(o, k); };
  const fields = function (r, cols) {
    const out = {};
    cols.forEach(function (c) { if (has(r, c)) out[c] = c === 'deleted' ? (r[c] ? 'yes' : '') : clean_(r[c], LIMITS[c] || 40); });
    return out;
  };
  const by = clean_(p.by, 40) || 'Someone';
  return {
    by: by, date: isDate_(p.date) ? p.date : '', dateAt: at(p.dateAt),
    people: (list(p.people) ? p.people : []).slice(0, 50).filter(thing).map(function (x) {
      return { name: clean_(x.name, 40), color: x.color, tag: clean_(x.tag, 45), at: at(x.at), deleted: x.deleted ? 'yes' : '' };
    }).filter(function (x) { return x.name && COLORS.indexOf(x.color) >= 0 && /^[A-Z0-9]+$/.test(x.tag); }),
    items: p.items.slice(0, 1000).filter(function (r) { return thing(r) && (starter(r) || validId_(r.id)); }).map(function (r) {
      const old = p.v === 1; // had a single time for the whole item
      const own = !starter(r);
      const f = fields(old ? Object.assign(own ? { status: 'todo', section: 'Other' } : {}, r) : r.f || {}, TIMED);
      const t = {};
      Object.keys(f).forEach(function (k) { t[k] = at(old ? r.at : (r.t || {})[k]); });
      const over = f.status === 'done' || f.status === 'na';
      return {
        n: own ? -1 : r.n, id: r.id, num: /^\d{1,5}-[A-Z0-9]{1,45}$/.test(r.num) ? r.num : '', by: clean_(old ? r.createdBy : r.by, 40) || by, f: f, t: t,
        doneBy: over ? clean_(old ? r.updatedBy : r.doneBy, 40) || by : '', doneAt: over ? at(old ? r.at : r.doneAt) : 0,
      };
    }).filter(function (r) {
      return (r.n >= 0 || (r.f.title && r.f.section)) && r.f.title !== '' && r.f.section !== '' &&
        (!has(r.f, 'status') || has(STATUSES, r.f.status)) && validDue_(r.f.due);
    }),
    notes: p.notes.slice(0, 3000).filter(function (r) { return thing(r) && validId_(r.id) && (starter(r) || validId_(r.item)); }).map(function (r) {
      return {
        id: r.id, n: starter(r) ? r.n : -1, item: r.item, who: clean_(r.who, 40), at: at(r.at), text: clean_(r.text, LIMITS.text),
        deleted: r.deleted ? 'yes' : '', date: r.date === 'none' || isDate_(r.date) ? r.date : '',
      };
    }),
    contacts: p.contacts.slice(0, 500).filter(function (r) { return thing(r) && validId_(r.id) && r.name; }).map(function (r) {
      return { id: r.id, at: at(r.at), f: fields(r, CONTACT_FIELDS) };
    }),
    log: (list(p.log) ? p.log : []).slice(0, 100).filter(thing).map(function (r) {
      return { at: at(secs_(r.at)) ? new Date(r.at).toISOString() : '', who: clean_(r.who, 40), text: clean_(r.text, 300) };
    }).filter(function (r) { return r.at && r.text; }),
  };
}

/**
 * Each part of an item (done, who, date, name...) is compared on its own, and the newest wins.
 * trust: p came from the Google Sheet, which settles numbers and automatic colors for everyone.
 * Returns changed (things a person would notice) and touched (whether anything was written).
 */
function merge_(p, trust) {
  const iso = function (n) { return new Date(n * 1000).toISOString(); };
  let changed = mergePeople_(p.people, trust);
  let touched = changed > 0;
  const items = read_('Items');
  const where = {};
  items.forEach(function (item, i) { where[item.id] = i; });
  let wrote = false;
  p.items.forEach(function (r) {
    let i = r.n >= 0 ? r.n : where[r.id];
    const isNew = i === undefined;
    if (isNew) {
      i = items.length;
      items.push({ id: r.id, status: 'todo', createdBy: r.by, num: r.num || nextNumber_(items, r.by) });
      where[r.id] = i;
    }
    const item = items[i];
    const times = times_(item.times);
    let differs = isNew;
    let newer = isNew;
    Object.keys(r.f).forEach(function (k) {
      const mine = times[k] || 0;
      const had = item[k] || '';
      // On an exact tie both copies must pick the same answer, so it can't depend on whose copy it is.
      if (r.t[k] < mine || (r.t[k] === mine && r.f[k] <= had)) return;
      if (had !== r.f[k]) differs = true;
      newer = true;
      item[k] = r.f[k];
      times[k] = r.t[k];
      if (k === 'status') {
        item.doneBy = r.doneBy;
        item.doneAt = r.doneAt ? iso(r.doneAt) : '';
      }
      if (k === 'assignee' && r.f[k]) ensurePerson_(r.f[k]);
    });
    if (!isNew && r.n < 0 && r.num && r.num !== item.num) {
      const a = parseInt(r.num, 10);
      const b = parseInt(item.num, 10);
      if (trust || a < b || (a === b && r.num < item.num)) {
        item.num = r.num;
        differs = newer = true;
      }
    }
    if (!newer) return;
    wrote = true;
    item.times = JSON.stringify(times);
    if (differs) {
      changed++;
      item.updatedBy = p.by;
      item.updatedAt = iso(Object.keys(times).reduce(function (max, k) { return Math.max(max, times[k]); }, 0));
    }
  });
  if (settleNumbers_(items)) wrote = true;
  if (wrote) write_('Items', 2, items);
  touched = touched || wrote;

  const notes = read_('Notes');
  const noteAt = {};
  notes.forEach(function (n, i) { noteAt[n.id] = i; });
  wrote = false;
  p.notes.forEach(function (r) {
    const old = notes[noteAt[r.id]];
    if (old) {
      if (!r.deleted || old.deleted) return;
      old.deleted = 'yes';
      changed++;
    } else {
      const itemId = r.n >= 0 ? items[r.n].id : r.item;
      if (itemId !== BOARD && itemId !== EXTRAS && where[itemId] === undefined) return;
      noteAt[r.id] = notes.length;
      notes.push({ id: r.id, itemId: itemId, who: r.who, at: iso(r.at), text: r.text, deleted: r.deleted, date: r.date });
      if (!r.deleted) changed++;
    }
    wrote = true;
  });
  if (wrote) write_('Notes', 2, notes);
  touched = touched || wrote;

  const contacts = read_('Contacts');
  wrote = false;
  p.contacts.forEach(function (r) {
    const old = contacts.filter(function (c) { return c.id === r.id; })[0];
    if (old && secs_(old.updatedAt) >= r.at) return;
    const next = Object.assign({ id: r.id }, r.f, { updatedAt: iso(r.at) });
    if (old) contacts[contacts.indexOf(old)] = next; else contacts.push(next);
    wrote = true;
    changed++;
  });
  if (wrote) write_('Contacts', 2, contacts);
  touched = touched || wrote;

  const dateAt = Number(props_().getProperty('dateAt')) || 0;
  const date = props_().getProperty('dateOfDeath') || '';
  if (p.date !== date && (p.dateAt > dateAt || (p.date && !date && !dateAt))) {
    props_().setProperty('dateOfDeath', p.date);
    props_().setProperty('dateAt', String(p.dateAt));
    changed++;
    touched = true;
  }

  if (p.log && p.log.length) {
    const key = function (r) { return r.at + '|' + r.who + '|' + r.text; };
    const seen = {};
    recentActivity_(300).forEach(function (r) { seen[key(r)] = true; });
    const fresh = p.log.filter(function (r) { return !seen[key(r)]; }).reverse();
    if (fresh.length) {
      append_('Activity', fresh);
      touched = true;
    }
  }
  return { changed: changed, touched: touched, by: p.by };
}

function mergePeople_(theirs, trust) {
  const all = people_();
  const before = JSON.stringify(all);
  theirs.forEach(function (p) {
    const old = person_(all, p.name);
    if (!old) {
      const clash = all.some(function (x) { return x.tag === p.tag; });
      all.push(Object.assign({}, p, clash ? { tag: newTag_(all, p.name) } : {}));
    } else if (p.at > old.at || (trust && p.at === old.at)) {
      Object.assign(old, { name: p.name, color: p.color, deleted: p.deleted, at: p.at });
    }
  });
  // A color the app picked by itself gives way to one somebody chose.
  all.forEach(function (p) {
    if (!p.at && !p.deleted && all.some(function (x) { return x !== p && !x.deleted && x.color === p.color; })) p.color = freeColor_(all);
  });
  if (JSON.stringify(all) === before) return 0;
  savePeople_(all);
  return 1;
}

/** Two people can share an initial on different phones. The same item gives way in every copy. */
function settleNumbers_(items) {
  const count = starterItems_().length;
  const seen = {};
  let moved = false;
  items.slice(0, count).concat(items.slice(count).sort(function (a, b) { return a.id < b.id ? -1 : 1; })).forEach(function (item) {
    const own = item.num;
    for (let k = 2; seen[item.num]; k++) item.num = own + k;
    seen[item.num] = true;
    if (item.num !== own) moved = true;
  });
  return moved;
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

// Each trip to the Google Sheet is slow, so it is opened once per run, and a save reads each tab once.
let opened_ = null;
let kept_ = null;

/** The Sheet this script belongs to. If it has none, one is made in Drive. */
function book_() {
  if (!opened_) opened_ = open_();
  return opened_;
}

function open_() {
  const own = SpreadsheetApp.getActiveSpreadsheet();
  if (own) return own;
  const id = props_().getProperty('SHEET');
  if (id) return SpreadsheetApp.openById(id);
  const made = SpreadsheetApp.create('Family Checklist');
  props_().setProperty('SHEET', made.getId());
  return made;
}

function sheet_(name) {
  const sheet = book_().getSheetByName(name);
  if (!sheet) throw new Error('The "' + name + '" tab is missing from the Google Sheet.');
  return sheet;
}

function createTables_() {
  const book = book_();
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
  if (!kept_ || !kept_[name]) {
    const rows = sheet_(name).getDataRange().getDisplayValues();
    const records = rows.slice(1).map(function (row) { return toRecord_(TABLES[name], row); })
      .filter(function (r) { return r.id; });
    if (!kept_) return records;
    kept_[name] = records;
  }
  return kept_[name].map(function (r) { return Object.assign({}, r); });
}

function recentActivity_(count) {
  const sheet = sheet_('Activity');
  const last = sheet.getLastRow();
  const n = Math.min(count, last - 1);
  if (n < 1) return [];
  return sheet.getRange(last - n + 1, 1, n, TABLES.Activity.length).getDisplayValues()
    .map(function (row) { return toRecord_(TABLES.Activity, row); })
    .sort(function (a, b) { return a.at < b.at ? 1 : a.at > b.at ? -1 : 0; });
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
  const max = sheet.getMaxRows();
  const missing = firstRow + records.length - 1 - max;
  if (missing > 0) sheet.insertRowsAfter(max, missing);
  const cells = records.map(function (r) {
    return cols.map(function (col) { return toCell_(r[col]); });
  });
  sheet.getRange(firstRow, 1, records.length, cols.length)
    .setNumberFormat('@') // plain text, so Sheets doesn't reformat dates or phone numbers
    .setValues(cells);
  // A whole tab was written, so there is no need to read it back.
  if (kept_) kept_[name] = firstRow === 2 && name !== 'Activity' ? cells.map(function (row) { return toRecord_(cols, row); }) : null;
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
