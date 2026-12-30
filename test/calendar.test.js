// Reading dates and times out of notes.
const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('fs'), path = require('path');
const code = /\/\/ \[calendar-parser\]([\s\S]*?)\/\/ \[\/calendar-parser\]/.exec(fs.readFileSync(path.join(__dirname, '..', 'google-app', 'Index.html'), 'utf8'))[1];
const readNote = new Function(code + '; return readNote;')();
const wrote = new Date(2026, 11, 30, 16, 0); // a Wednesday
const read = (text, picked, past) => readNote(text, wrote, picked, past).map(e => [e.date, e.time === null ? '' : Math.floor(e.time / 60) + ':' + String(e.time % 60).padStart(2, '0'), e.words].join(' | '));

const cases = {
  'Meet attorney about the will Jan 5 at 2pm': '2027-01-05 | 14:00 | Meet attorney about the will',
  'January 5th, 2027 2:30 p.m. - CPA appointment': '2027-01-05 | 14:30 | CPA appointment',
  '1/5 10am pick up death certificates': '2027-01-05 | 10:00 | pick up death certificates',
  '1/5/27 at noon lunch with Aunt May': '2027-01-05 | 12:00 | lunch with Aunt May',
  'Call bank Friday at 2': '2027-01-01 | 14:00 | Call bank',
  'Friday, Jan 8 at 9:15am dentist': '2027-01-08 | 9:15 | dentist',
  'Meet the attorney next Friday 11am': '2027-01-08 | 11:00 | Meet the attorney',
  'Wednesday 3pm bank': '2027-01-06 | 15:00 | bank',
  'Movers Sat 8am': '2027-01-02 | 8:00 | Movers',
  'Tomorrow 2-3pm call with Dr. Smith': '2026-12-31 | 14:00 | call with Dr. Smith',
  'Funeral home 11-1pm on 1/4': '2027-01-04 | 11:00 | Funeral home',
  'Service was December 20 at 11 am': '2026-12-20 | 11:00 | Service was',
  'Mortgage due on the 15th': '2027-01-15 |  | Mortgage due',
  'Attorney meeting Jan 5. 2pm at his office.': '2027-01-05 | 14:00 | Attorney meeting',
  '2027-01-05 inspection': '2027-01-05 |  | inspection',
};
for (const [text, want] of Object.entries(cases)) test('reads: ' + text, () => assert.deepEqual(read(text), [want]));

test('one note can hold several events', () => assert.deepEqual(read('Jan 5 2pm attorney, Jan 7 10am bank\nJan 9 movers'),
  ['2027-01-05 | 14:00 | attorney', '2027-01-07 | 10:00 | bank', '2027-01-09 |  | movers']));
test('notes without a date are left off', () => {
  for (const t of ['Called the bank', 'Sat with mom', 'Open 24/7', 'Paid 1/2 of the bill', 'Confirmation 555-0100', 'Call after 2pm', 'We may need 3 copies', 'Office at 12 Oak St', '13/45', 'Feb 31', 'The sun was out', ''])
    assert.deepEqual(read(t), [], t);
});
test('a picked date wins over the text', () => assert.deepEqual(read('Attorney Friday 2pm', '2027-02-01'), ['2027-02-01 | 14:00 | Attorney']));
test('finished things look back, not ahead', () => {
  assert.deepEqual(read('Returned the car Monday', '', true), ['2026-12-28 |  | Returned the car']);
  assert.deepEqual(read('Returned the car Sep 3', '', true), ['2026-09-03 |  | Returned the car']);
});
