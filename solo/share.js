/* ---- Sending the list as a link (added by solo/build.js) ---- */
const HOME = 'https://jbt125-coder.github.io/familyplan/';
const flow = async (bytes, stream) => new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(stream)).arrayBuffer());
// The data sits after "#", a part of the address that browsers never send to the website.
async function makeLink(extras) {
  const bytes = await flow(new TextEncoder().encode(JSON.stringify(solo.pack(me, extras))), new CompressionStream('deflate-raw'));
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  // The final "E" shows the link arrived whole, and keeps it from ending in punctuation.
  return HOME + '#u=' + btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '') + 'E';
}
async function readLink(text) {
  const code = /#u=([\w-]+)E(?![\w-])/.exec(text);
  if (!code) throw new Error('incomplete');
  const raw = atob(code[1].replace(/-/g, '+').replace(/_/g, '/'));
  const bytes = await flow(Uint8Array.from(raw, c => c.charCodeAt(0)), new DecompressionStream('deflate-raw'));
  return solo.check(JSON.parse(new TextDecoder().decode(bytes)));
}
const BAD_LINK = "That link is incomplete or can't be read. Ask for it to be sent again.";
const mergedText = r => r.changed ? 'Updated with ' + r.by + "'s latest changes." : 'You already have everything from ' + r.by + '.';

function gateNames(people) {
  $('gate-names').replaceChildren(...people.map(p => el('button', { type: 'button', className: 'c-' + p.color, onclick() { $('g-name').value = p.name; $('signin').requestSubmit(); } }, p.name)));
}

/** Runs before the page starts. Someone new signs in first; then signIn adds the update. */
async function takeLink() {
  gateNames(solo.people());
  if (!location.hash.startsWith('#u=')) return '';
  const text = location.hash;
  history.replaceState(null, '', location.pathname + location.search);
  let pack;
  try { pack = await readLink(text); } catch { return BAD_LINK; }
  if (token) return mergedText(solo.merge(pack));
  solo.waiting = pack;
  $('gate-text').textContent = pack.by + ' sent you the family checklist. Tap or type your name to open it.';
  gateNames(pack.people.filter(p => !p.deleted));
  return '';
}
addEventListener('hashchange', () => { if (location.hash.startsWith('#u=')) location.reload(); });

function openShare() {
  let link = '';
  const extras = el('input', { id: 'd-extras', type: 'checkbox', checked: true, style: 'width:24px;height:24px;margin:0;flex:none', onchange: () => build() });
  const send = el('button', { className: 'main', disabled: true }, navigator.share ? 'Text or send it' : 'Copy the link');
  const copy = navigator.share ? el('button', { type: 'button', disabled: true, onclick: copyLink }, 'Copy') : '';
  const size = el('p', { className: 'soft', style: 'margin-top:12px' });
  async function build() {
    link = ''; send.disabled = true; if (copy) copy.disabled = true;
    const wanted = extras.checked;
    try {
      const made = await makeLink(wanted);
      if (wanted !== extras.checked) return;
      link = made;
    } catch { return dialogError('This browser is too old to make the link. Update it and try again.'); }
    send.disabled = false; if (copy) copy.disabled = false;
    size.textContent = link.length > 4000 ? 'This link is long, so some texting apps may cut it off. Email is safer, or leave out the notes and contacts.' : '';
  }
  async function copyLink() {
    try { await navigator.clipboard.writeText(link); $('dlg').close(); toast('Link copied. Paste it into a text message.'); }
    catch { dialogError("Couldn't copy the link here. Try opening the checklist in Safari or Chrome."); }
  }
  openDialog([
    el('h2', {}, 'Send my latest checklist'),
    el('p', { className: 'details' }, 'Makes a link holding everything you have marked off, assigned, added or changed, plus the date of death. Whoever opens it sees your list as it is right now.'),
    el('label', { className: 'row', style: 'flex-wrap:nowrap' }, extras, el('span', { style: 'margin:0' }, 'Include notes and contacts')),
    el('p', { className: 'details' }, 'It does not update by itself, so send a new link after you make changes. Anyone who gets the link can read what is in it.'),
    size,
    el('div', { className: 'actions' }, send, copy, cancelButton()),
  ], async () => {
    if (!link) return 'One moment, the link is still being made.';
    if (!navigator.share) { await copyLink(); return $('dlg').open ? $('d-error').textContent : ''; }
    try { await navigator.share({ title: 'Family Checklist', url: link }); return ''; }
    catch (e) { return e.name === 'AbortError' ? 'Not sent yet.' : "Sharing didn't work here. Tap Copy and paste the link into a text."; }
  });
  build();
}
$('share').onclick = $('share2').onclick = openShare;
$('paste-go').onclick = async () => {
  try {
    const r = solo.merge(await readLink($('paste').value));
    $('paste').value = ''; await poll(); toast(mergedText(r));
  } catch { toast(BAD_LINK); }
};

