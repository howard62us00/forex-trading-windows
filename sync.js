'use strict';
const REPO = 'howard62us00/forex-trading-windows';
const PATH = 'data/mfb_week.json';
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

fetch('bookmarklet.txt', { cache: 'no-cache' }).then((r) => r.text()).then((t) => { $('code').value = t.trim(); $('dragLink').href = t.trim(); });
$('dragLink').addEventListener('click', (e) => { e.preventDefault(); alert('Drag this button onto your bookmarks bar instead of clicking it. Then use it on the Myfxbook calendar page.'); });
$('copyBtn').onclick = async () => {
  try { await navigator.clipboard.writeText($('code').value); $('copyBtn').textContent = 'Copied'; }
  catch (_) { $('code').select(); document.execCommand('copy'); $('copyBtn').textContent = 'Copied'; }
};
$('forgetBtn').onclick = () => { localStorage.removeItem('ghToken'); $('forgetBtn').textContent = 'Key forgotten'; };

let week = null;
const m = location.hash.match(/#w=([A-Za-z0-9_-]+)/);
if (m) {
  try {
    const b64 = m[1].replace(/-/g, '+').replace(/_/g, '/');
    week = JSON.parse(decodeURIComponent(escape(atob(b64))));
  } catch (_) { week = null; }
  history.replaceState(null, '', location.pathname);
}
if (week && Array.isArray(week.events) && week.events.length) {
  const times = week.events.map((e) => Date.parse(e.time)).sort((a, b) => a - b);
  const fmt = (t) => new Date(t).toLocaleDateString('en-US', { timeZone: 'America/New_York', weekday: 'short', month: 'short', day: 'numeric' });
  const high = week.events.filter((e) => e.impact === 'high').length;
  $('received').hidden = false;
  $('recTitle').textContent = `Found ${week.events.length} medium and high-impact events`;
  $('recBody').innerHTML = `${esc(fmt(times[0]))} to ${esc(fmt(times[times.length - 1]))} · ${high} high, ${week.events.length - high} medium`;
  $('tokenBox').hidden = !!localStorage.getItem('ghToken');
} else if (m) {
  $('received').hidden = false;
  $('recTitle').textContent = 'Nothing came through';
  $('recBody').textContent = 'Open the Myfxbook calendar for this week, then run FX Sync again.';
  $('sendBtn').hidden = true;
}

const b64utf8 = (s) => btoa(unescape(encodeURIComponent(s)));
async function gh(method, url, token, body) {
  const res = await fetch('https://api.github.com/repos/' + REPO + '/contents/' + url, {
    method, headers: { Authorization: 'Bearer ' + token, Accept: 'application/vnd.github+json' },
    body: body ? JSON.stringify(body) : undefined, cache: 'no-store',
  });
  return res;
}
$('sendBtn').onclick = async () => {
  const token = localStorage.getItem('ghToken') || $('token').value.trim();
  if (!token) { $('status').innerHTML = '<span class="err">Paste your GitHub key first (see One-time setup).</span>'; return; }
  $('sendBtn').disabled = true; $('status').textContent = 'Sending…';
  try {
    const cur = await gh('GET', PATH + '?ref=main', token);
    if (cur.status === 401 || cur.status === 403) throw new Error('GitHub didn’t accept the key. Check it has Contents: Read and write on forex-trading-windows.');
    const sha = cur.ok ? (await cur.json()).sha : undefined;
    const put = await gh('PUT', PATH, token, {
      message: 'Sync Myfxbook week (' + week.events.length + ' events)',
      content: b64utf8(JSON.stringify(week, null, 1)), sha, branch: 'main',
    });
    if (!put.ok) throw new Error('GitHub said ' + put.status + ': ' + ((await put.json()).message || 'unknown error'));
    localStorage.setItem('ghToken', token);
    $('tokenBox').hidden = true;
    $('status').innerHTML = '<span class="ok">Sent.</span> Every device will show the full Myfxbook week in about 2 minutes. <a href="./">Back to the app</a>';
  } catch (err) {
    $('status').innerHTML = '<span class="err">' + esc(err.message) + '</span>';
    $('sendBtn').disabled = false;
  }
};
