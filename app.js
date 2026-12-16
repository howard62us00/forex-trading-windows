/* Forex Trading Windows: merges Forex Factory + Myfxbook news and suggests
   a daily trading window. Rules are in RULES below. */
'use strict';

const RULES = {
  rulesZone: 'America/New_York',   // windows are defined in New York time
  beforeMin: 30,                   // stop trading this long before news
  afterMin: 15,                    // resume this long after news
  minWindowMin: 180,               // need at least 3 hours clear
  tightUnderMin: 210,              // 3:00 to 3:29 shows yellow ("tight")
  // Sessions per weekday (0 = Sunday), in New York time.
  sessions: {
    0: { start: [19, 0], end: [25, 0] },   // Sunday 7:00 PM to 1:00 AM Monday
    1: { start: [2, 0], end: [10, 0] },
    2: { start: [2, 0], end: [10, 0] },
    3: { start: [2, 0], end: [10, 0] },
    4: { start: [2, 0], end: [10, 0] },
    5: { start: [2, 0], end: [10, 0] },
  },
};
const AUTO_REFRESH_MS = 15 * 60 * 1000;
const DATA_URL = 'data/calendar.json';
const MFB_API = 'https://www.myfxbook.com/api/';
const ZONES = [
  ['America/New_York', 'New York (ET)'], ['America/Chicago', 'Chicago (CT)'],
  ['America/Denver', 'Denver (MT)'], ['America/Los_Angeles', 'Los Angeles (PT)'],
  ['Europe/London', 'London'], ['Europe/Berlin', 'Frankfurt / Paris'],
  ['Asia/Dubai', 'Dubai'], ['Asia/Singapore', 'Singapore'], ['Asia/Tokyo', 'Tokyo'],
  ['Australia/Sydney', 'Sydney'], ['UTC', 'UTC'],
];
const MAJORS = ['EURUSD', 'GBPUSD', 'USDJPY', 'AUDUSD', 'USDCAD', 'USDCHF', 'NZDUSD', 'XAUUSD', 'GBPJPY', 'EURJPY'];
const PRIMARY = ['AUD', 'CAD', 'CHF', 'CNY', 'EUR', 'GBP', 'JPY', 'NZD', 'USD'];
const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const state = {
  data: null, days: [], rows: new Map(), selected: null,
  tz: localStorage.getItem('tz') || RULES.rulesZone,
  tab: 'event', sentiment: null, sentErr: '', sentLoading: false,
  session: localStorage.getItem('mfbSession') || '',
  refreshTaps: [],
  filter: JSON.parse(localStorage.getItem('curFilter') || 'null') || { mode: 'primary', picked: PRIMARY.slice() },
};
function activeCurrencies() {
  if (state.filter.mode === 'all') return null;
  if (state.filter.mode === 'primary') return new Set(PRIMARY);
  return new Set(state.filter.picked);
}
function filterLabel() {
  if (state.filter.mode === 'all') return 'All currencies';
  if (state.filter.mode === 'primary') return 'Primary Forex Pairs';
  return state.filter.picked.length ? state.filter.picked.join(', ') : 'None picked';
}

/* ---------- time helpers ---------- */
function parts(date, zone) {
  const f = new Intl.DateTimeFormat('en-US', { timeZone: zone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', weekday: 'short' });
  const o = {};
  for (const p of f.formatToParts(date)) o[p.type] = p.value;
  return { y: +o.year, m: +o.month, d: +o.day, h: +o.hour, min: +o.minute, wd: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(o.weekday) };
}
// UTC ms for a wall-clock time in a zone (handles DST).
function zoned(y, m, d, h, min, zone) {
  let guess = Date.UTC(y, m - 1, d, h, min);
  for (let i = 0; i < 3; i++) {
    const p = parts(new Date(guess), zone);
    const asUtc = Date.UTC(p.y, p.m - 1, p.d, p.h, p.min);
    guess += Date.UTC(y, m - 1, d, h, min) - asUtc;
  }
  return guess;
}
function fmtTime(ms, withAmPm = true) {
  const s = new Intl.DateTimeFormat('en-US', { timeZone: state.tz, hour: 'numeric', minute: '2-digit' }).format(new Date(ms));
  return withAmPm ? s : s.replace(/\s?[AP]M$/, '');
}
function fmtDur(min) { const h = Math.floor(min / 60), m = min % 60; return `${h}h${m ? ' ' + m + 'm' : ''}`; }
function dayKey(p) { return `${p.y}-${String(p.m).padStart(2, '0')}-${String(p.d).padStart(2, '0')}`; }
const toMs = (iso) => Date.parse(iso);

/* ---------- build the week ---------- */
function buildWeek(data) {
  const allowed = activeCurrencies();
  const events = data.events.map((e, i) => ({ ...e, id: i })).filter((e) => !allowed || allowed.has(e.currency)).map((e) => {
    const times = [e.ff, e.mfb].filter(Boolean).map((s) => toMs(s.time));
    const impact = [e.ff, e.mfb].filter(Boolean).some((s) => s.impact === 'high') ? 'high' : 'medium';
    return { ...e, times, first: Math.min(...times), impact };
  });
  // Sunday that starts this week (New York).
  const firstFF = events.filter((e) => e.ff).map((e) => toMs(e.ff.time)).sort((a, b) => a - b)[0] ?? Date.now();
  const p0 = parts(new Date(firstFF + 12 * 3600e3), RULES.rulesZone);
  const sunNoon = zoned(p0.y, p0.m, p0.d, 12, 0, RULES.rulesZone) - p0.wd * 86400e3;
  const days = [];
  for (let i = 0; i < 7; i++) {
    const p = parts(new Date(sunNoon + i * 86400e3), RULES.rulesZone);
    const start = zoned(p.y, p.m, p.d, 0, 0, RULES.rulesZone);
    const pn = parts(new Date(sunNoon + (i + 1) * 86400e3), RULES.rulesZone);
    const end = zoned(pn.y, pn.m, pn.d, 0, 0, RULES.rulesZone);
    days.push({ i, key: dayKey(p), p, start, end, name: DAY_NAMES[i], label: new Date(Date.UTC(p.y, p.m - 1, p.d)).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' }) });
  }
  const today = dayKey(parts(new Date(), RULES.rulesZone));
  for (const d of days) {
    d.isToday = d.key === today;
    // Rows: an event with a time conflict becomes two rows, one per site.
    d.rows = [];
    for (const e of events) {
      const srcs = e.timeConflict ? [['ff', e.ff], ['mfb', e.mfb]] : [[e.ff && e.mfb ? 'both' : (e.ff ? 'ff' : 'mfb'), e.ff || e.mfb]];
      for (const [kind, s] of srcs) {
        const t = toMs(s.time);
        if (t >= d.start && t < d.end) d.rows.push({ e, kind, t, impact: e.timeConflict ? s.impact : e.impact, key: `${e.id}-${kind}` });
      }
    }
    d.rows.sort((a, b) => a.t - b.t || a.e.currency.localeCompare(b.e.currency));
    d.conflicts = new Set(d.rows.filter((r) => r.e.timeConflict).map((r) => r.e.id)).size;
    d.window = computeWindow(d, events);
  }
  return days;
}

function computeWindow(d, events) {
  const sess = RULES.sessions[d.i];
  if (!sess) return { status: 'closed', label: 'Market closed' };
  const s0 = zoned(d.p.y, d.p.m, d.p.d, 0, 0, RULES.rulesZone);
  const at = ([h, m]) => {
    if (h < 24) return zoned(d.p.y, d.p.m, d.p.d, h, m, RULES.rulesZone);
    const np = parts(new Date(s0 + 36 * 3600e3), RULES.rulesZone);
    return zoned(np.y, np.m, np.d, h - 24, m, RULES.rulesZone);
  };
  const start = at(sess.start), end = at(sess.end);
  // Every time either site lists blocks [t - 30 min, t + 15 min].
  const blocks = [];
  for (const e of events) for (const t of e.times) {
    const b0 = t - RULES.beforeMin * 60e3, b1 = t + RULES.afterMin * 60e3;
    if (b1 > start && b0 < end) blocks.push([b0, b1]);
  }
  blocks.sort((a, b) => a[0] - b[0]);
  const free = [];
  let cur = start;
  for (const [b0, b1] of blocks) {
    if (b0 > cur) free.push([cur, Math.min(b0, end)]);
    cur = Math.max(cur, b1);
    if (cur >= end) break;
  }
  if (cur < end) free.push([cur, end]);
  const segs = free.map(([a, b]) => ({ a, b, min: Math.round((b - a) / 60e3) })).filter((s) => s.min > 0).sort((x, y) => y.min - x.min);
  const best = segs[0];
  const others = segs.slice(1).filter((s) => s.min >= RULES.minWindowMin);
  if (!best || best.min < RULES.minWindowMin) {
    return { status: 'none', label: 'No Trading Today', sub: best ? `Best gap ${fmtDur(best.min)}` : 'No clear gap', sessStart: start, sessEnd: end };
  }
  return { status: best.min < RULES.tightUnderMin ? 'tight' : 'ok', a: best.a, b: best.b, min: best.min, others, sessStart: start, sessEnd: end };
}

/* ---------- rendering ---------- */
function winText(w, short = false) {
  if (w.status === 'closed' || w.status === 'none') return w.label;
  return short ? `${fmtTime(w.a, false)} – ${fmtTime(w.b, false)}` : `${fmtTime(w.a)} – ${fmtTime(w.b)}`;
}
function render() {
  const days = state.days;
  if (!days.length) return;
  const first = days[0], last = days[6];
  $('filterLabel').textContent = filterLabel();
  $('weekTitle').textContent = `Week of ${first.label} – ${last.label}, ${last.p.y}`;
  const upd = state.data.updated ? new Date(state.data.updated) : null;
  showRefreshed();
  const synced = state.data.mfbSynced ? ` · Myfxbook week synced ${new Date(state.data.mfbSynced).toLocaleString('en-US', { timeZone: state.tz, weekday: 'short', hour: 'numeric', minute: '2-digit' })}` : '';
  $('updated').textContent = upd ? `News updated ${upd.toLocaleString('en-US', { timeZone: state.tz, weekday: 'short', hour: 'numeric', minute: '2-digit' })} · times shown in ${zoneLabel(state.tz)}${synced}` : '';

  const notes = [];
  if (state.data.errors?.length) notes.push(`Last update had a problem: ${esc(state.data.errors.join('; '))}. Showing the most recent data we have.`);
  const cov = state.data.mfbCoverage;
  if (cov?.from) {
    const wd = (k) => new Date(k + 'T12:00:00Z').toLocaleDateString('en-US', { weekday: 'long', timeZone: 'UTC' });
    const span = cov.from === cov.to ? wd(cov.from) : `${wd(cov.from)} to ${wd(cov.to)}`;
    if (state.days.some((d) => d.window.status !== 'closed' && (d.key < cov.from || d.key > cov.to))) {
      notes.push(`Myfxbook news covers ${esc(span)} so far. Tap <b>Sync week</b> to load Myfxbook's full week; until then, other days show Forex Factory news only.`);
    }
  }
  if (state.tz !== RULES.rulesZone) notes.push('Windows follow New York trading days (2–10 AM ET, Sunday 7 PM–1 AM ET). Times are converted to your time zone.');
  $('notice').hidden = !notes.length;
  $('notice').innerHTML = notes.join('<br>');

  $('chips').innerHTML = days.map((d) => {
    const w = d.window;
    const sub = w.status === 'ok' || w.status === 'tight' ? `${fmtDur(w.min)}${w.status === 'tight' ? ' · tight' : ''}` : (w.sub || (d.i === 0 ? '' : ''));
    return `<button class="chip ${w.status}${d.isToday ? ' today' : ''}" data-day="${d.i}" type="button">
      <span class="d">${d.name.slice(0, 3)} ${esc(d.label)}</span>
      <span class="w">${esc(winText(w, true))}</span>
      <span class="s">${esc(sub || ' ')}</span>
      ${d.conflicts ? `<span class="c">${d.conflicts} news conflict${d.conflicts > 1 ? 's' : ''}</span>` : ''}
    </button>`;
  }).join('');

  state.rows.clear();
  $('days').innerHTML = days.map((d) => {
    const w = d.window;
    const wtag = w.status === 'ok' || w.status === 'tight' ? `Trade ${winText(w)}` : w.label;
    const extra = w.others?.length ? ` <span class="hint">(also ${w.others.map((s) => `${fmtTime(s.a, false)}–${fmtTime(s.b, false)}`).join(', ')})</span>` : '';
    let body;
    if (!d.rows.length) body = `<div class="empty">No medium or high-impact news.</div>`;
    else body = `<table class="ev"><thead><tr><th class="col-time" scope="col">Time</th><th class="col-cur" scope="col">Cur.</th><th class="col-imp" scope="col">Imp.</th><th scope="col">Event</th><th class="col-src" scope="col">Src.</th></tr></thead><tbody>${d.rows.map((r) => {
      state.rows.set(r.key, r);
      const inside = w.sessStart && r.t >= w.sessStart - RULES.afterMin * 60e3 && r.t <= w.sessEnd + RULES.beforeMin * 60e3;
      const cls = [r.e.timeConflict ? 'conf' : '', state.selected === r.key ? 'sel' : '', w.sessStart && !inside ? 'outside' : ''].join(' ');
      const src = srcDots(r.kind === 'both' || r.kind === 'ff', r.kind === 'both' || r.kind === 'mfb');
      let note = '';
      if (r.e.timeConflict) note = `<span class="ev-note">${r.kind === 'ff' ? 'Forex Factory' : 'Myfxbook'} time · other site says ${esc(fmtTime(toMs((r.kind === 'ff' ? r.e.mfb : r.e.ff).time)))}</span>`;
      else if (r.e.impactConflict) note = `<span class="ev-note" style="color:var(--muted)">Impact differs: FF ${r.e.ff.impact}, MFB ${r.e.mfb.impact}</span>`;
      const title = r.kind === 'mfb' ? r.e.mfb.title : r.e.title;
      const b = (inner, extraCls = '') => `<button class="cell ${extraCls}" data-row="${r.key}" type="button">${inner}</button>`;
      return `<tr class="${cls}"><td>${b(esc(fmtTime(r.t)), 't-time')}</td><td>${b(esc(r.e.currency), 't-cur')}</td><td>${b(`<span class="imp ${r.impact}" role="img" aria-label="${r.impact} impact"></span>`)}</td><td>${b(`${esc(title)}${note}`)}</td><td class="t-src">${b(src)}</td></tr>`;
    }).join('')}</tbody></table>`;
    return `<article class="day${d.isToday ? ' is-today' : ''}" id="day-${d.i}">
      <div class="day-head"><div class="day-name">${d.name} <small>${esc(d.label)}</small>${d.isToday ? '<span class="badge-today">TODAY</span>' : ''}</div>
      <div class="day-tags">${d.conflicts ? `<span class="tag-conf">${d.conflicts} news conflict${d.conflicts > 1 ? 's' : ''}</span>` : ''}<span class="tag-win ${w.status}">${esc(wtag)}</span>${extra}</div></div>
      ${body}</article>`;
  }).join('');
  renderPanel();
}

function srcDots(ff, mfb) {
  const lab = ff && mfb ? 'Forex Factory and Myfxbook' : ff ? 'Forex Factory only' : 'Myfxbook only';
  return `<span class="dots" role="img" aria-label="${lab}"><i class="dot ff${ff ? '' : ' off'}"></i><i class="dot mfb${mfb ? '' : ' off'}"></i></span>`;
}
function zoneLabel(z) { return (ZONES.find((x) => x[0] === z) || [z, z])[1]; }
const isWide = () => window.matchMedia('(min-width: 760px)').matches;

function eventHtml(r, closable) {
  if (!r) return `<div class="pb"><div class="hint">Tap any event in the calendar to see what each site says about it.</div>${howShort()}</div>`;
  const e = r.e, ff = e.ff, mfb = e.mfb;
  const d = state.days.find((x) => r.t >= x.start && r.t < x.end);
  const val = (s, k) => (s ? esc(s[k] || '—') : '<span style="color:var(--muted)">not listed</span>');
  const tm = (s) => (s ? esc(fmtTime(toMs(s.time))) : '<span style="color:var(--muted)">not listed</span>');
  const imp = (s) => (s ? (s.impact === 'high' ? 'High' : 'Medium') : '<span style="color:var(--muted)">not listed</span>');
  let call = '';
  if (e.timeConflict) {
    const ts = e.times.slice().sort((a, b) => a - b);
    call = `<div class="callout"><b>Sites disagree on the time.</b> The window stops ${RULES.beforeMin} min before the earlier time (${esc(fmtTime(ts[0] - RULES.beforeMin * 60e3))}) and resumes ${RULES.afterMin} min after the later time (${esc(fmtTime(ts[ts.length - 1] + RULES.afterMin * 60e3))}). Check both before you trade.</div>`;
  } else if (e.impactConflict) {
    call = `<div class="callout info">The sites rate this differently. Both ratings count as news to avoid, so the window is the same either way.</div>`;
  } else if (!ff || !mfb) {
    call = `<div class="callout info">Only ${ff ? 'Forex Factory' : 'Myfxbook'} lists this event. It still blocks the window.</div>`;
  }
  return `<div class="pb">
    <div class="pb-head"><div><div class="sub">${esc(e.currency)} · ${esc(d ? d.name + ' ' + d.label : '')}</div><h2>${esc(e.title)}</h2>${mfb && ff && mfb.title !== e.title ? `<div class="hint">Myfxbook calls it “${esc(mfb.title)}”</div>` : ''}</div>
    ${closable ? '<button class="x" type="button" data-close aria-label="Close">×</button>' : ''}</div>
    ${call}
    <table class="cmp"><thead><tr><th scope="col"></th><th scope="col"><span class="sitehd"><i class="dot ff"></i>Forex Factory</span></th><th scope="col"><span class="sitehd"><i class="dot mfb"></i>Myfxbook</span></th></tr></thead><tbody>
      <tr class="${e.timeConflict ? 'diff' : ''}"><th scope="row">Time</th><td>${tm(ff)}</td><td>${tm(mfb)}</td></tr>
      <tr class="${e.impactConflict ? 'diff' : ''}"><th scope="row">Impact</th><td>${imp(ff)}</td><td>${imp(mfb)}</td></tr>
      <tr><th scope="row">Forecast</th><td>${val(ff, 'forecast')}</td><td>${val(mfb, 'forecast')}</td></tr>
      <tr><th scope="row">Previous</th><td>${val(ff, 'previous')}</td><td>${val(mfb, 'previous')}</td></tr>
    </tbody></table>
    <div class="btns">
      ${ff ? `<a class="ffbtn" href="${esc(ff.url)}" target="_blank" rel="noopener">Open on Forex Factory</a>` : '<a class="off">Not on Forex Factory</a>'}
      ${mfb ? `<a class="mfbbtn" href="${esc(mfb.url)}" target="_blank" rel="noopener">Open on Myfxbook</a>` : '<a class="off">Not on Myfxbook</a>'}
    </div>
    <div class="hint">Forex Factory opens that day on its calendar. Myfxbook opens the event's own page. Both sites block being shown inside other apps, so they open in your browser.</div>
  </div>`;
}
function howShort() {
  return `<div class="hint">Rules: ${RULES.beforeMin} min before and ${RULES.afterMin} min after medium/high news, 3 hours minimum. <button class="linkbtn" data-how type="button">How windows work</button></div>`;
}

function sentimentHtml() {
  if (!state.session) {
    return `<div class="pb"><div><div class="sub">Myfxbook Community Outlook</div><h2>Market sentiment</h2></div>
      <div class="hint">Log in with your Myfxbook account to see how retail traders are positioned on each pair. Your password goes straight to Myfxbook. This app only keeps the session Myfxbook sends back, on this device.</div>
      <form class="form" id="loginForm">
        <label>Myfxbook email<input name="email" type="email" autocomplete="username" required></label>
        <label>Password<input name="password" type="password" autocomplete="current-password" required></label>
        ${state.sentErr ? `<div class="err">${esc(state.sentErr)}</div>` : ''}
        <button class="btn primary" type="submit" style="height:44px;justify-content:center">${state.sentLoading ? 'Logging in…' : 'Log in to Myfxbook'}</button>
      </form>${feedHtml()}</div>`;
  }
  const s = state.sentiment;
  let body = '';
  if (state.sentLoading && !s) body = '<div class="hint">Loading sentiment…</div>';
  else if (state.sentErr) body = `<div class="err">${esc(state.sentErr)}</div>`;
  if (s) {
    const list = s.symbols.slice().sort((a, b) => {
      const ia = MAJORS.indexOf(a.name), ib = MAJORS.indexOf(b.name);
      return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib) || a.name.localeCompare(b.name);
    });
    const majors = list.filter((x) => MAJORS.includes(x.name));
    const extreme = majors.slice().sort((a, b) => Math.max(b.longPercentage, b.shortPercentage) - Math.max(a.longPercentage, a.shortPercentage))[0];
    const pair = (n) => (n.length === 6 ? n.slice(0, 3) + '/' + n.slice(3) : n);
    body += `<div class="stats">
      <div class="stat"><div class="k">Most one-sided major</div><div class="v">${extreme ? `${pair(extreme.name)} ${Math.max(extreme.longPercentage, extreme.shortPercentage)}% ${extreme.longPercentage > extreme.shortPercentage ? 'long' : 'short'}` : '—'}</div></div>
      <div class="stat"><div class="k">Updated</div><div class="v">${esc(new Date(s.at).toLocaleTimeString('en-US', { timeZone: state.tz, hour: 'numeric', minute: '2-digit' }))}</div></div></div>
      <div class="bars">${list.slice(0, 30).map((x) => `<div><div class="bar-top"><b>${esc(pair(x.name))}</b><span><span class="long">${x.longPercentage}% long</span> · <span class="short">${x.shortPercentage}% short</span></span></div><div class="bar"><i style="width:${x.longPercentage}%"></i><i style="width:${x.shortPercentage}%"></i></div></div>`).join('')}</div>`;
  }
  return `<div class="pb"><div class="pb-head"><div><div class="sub">Myfxbook Community Outlook</div><h2>Market sentiment</h2></div>
    <button class="btn" type="button" id="logoutBtn">Log out</button></div>${body}${feedHtml()}</div>`;
}

function feedHtml() {
  const d = state.days.find((x) => x.isToday) || state.days[1];
  if (!d) return '';
  const items = [];
  const w = d.window;
  if (w.status === 'ok' || w.status === 'tight') {
    items.push({ t: w.a, tag: 'Window opens', cls: 'win', txt: `Suggested trading window ${winText(w)} (${fmtDur(w.min)}${w.status === 'tight' ? ', tight' : ''}).` });
    items.push({ t: w.b, tag: 'Window closes', cls: 'win', txt: `Stop ${RULES.beforeMin} min before the next news.` });
  } else if (w.status === 'none') items.push({ t: w.sessStart, tag: 'No Trading Today', cls: 'conf', txt: `${w.sub}. No 3-hour window between news.` });
  const seen = new Set();
  for (const r of d.rows) {
    if (r.e.timeConflict && !seen.has(r.e.id)) {
      seen.add(r.e.id);
      items.push({ t: r.t, tag: 'Conflict', cls: 'conf', txt: `${r.e.currency} ${r.e.title}: Forex Factory ${fmtTime(toMs(r.e.ff.time))}, Myfxbook ${fmtTime(toMs(r.e.mfb.time))}.` });
    } else if (!r.e.timeConflict) items.push({ t: r.t, tag: r.e.currency, cls: 'news', txt: `${r.kind === 'mfb' ? r.e.mfb.title : r.e.title} (${r.impact}).` });
  }
  if (state.sentiment) {
    for (const x of state.sentiment.symbols.filter((s) => MAJORS.includes(s.name) && Math.max(s.longPercentage, s.shortPercentage) >= 70)) {
      items.push({ t: state.sentiment.at, tag: 'Sentiment', cls: 'sent', txt: `${x.name.slice(0, 3)}/${x.name.slice(3)} crowd is ${Math.max(x.longPercentage, x.shortPercentage)}% ${x.longPercentage > x.shortPercentage ? 'long' : 'short'}.` });
    }
  }
  items.sort((a, b) => a.t - b.t);
  return `<div class="feed"><h3>${d.isToday ? 'Today’s feed' : d.name + '’s feed'}</h3>${items.map((i) => `<div class="feed-item"><span class="ft">${esc(fmtTime(i.t))}</span><div><b class="${i.cls}">${esc(i.tag)}</b> · ${esc(i.txt)}</div></div>`).join('') || '<div class="hint">Nothing scheduled.</div>'}</div>`;
}

function renderPanel() {
  $('tabEvent').setAttribute('aria-selected', state.tab === 'event');
  $('tabSent').setAttribute('aria-selected', state.tab === 'sent');
  if (!isWide()) { $('panelBody').innerHTML = ''; return; }
  $('panelBody').innerHTML = state.tab === 'event' ? eventHtml(state.rows.get(state.selected), !!state.selected) : sentimentHtml();
}
function openSheet(html) { $('sheetBody').innerHTML = html; $('sheetWrap').hidden = false; }
function closeSheet() { $('sheetWrap').hidden = true; $('sheetBody').innerHTML = ''; }

function modal(title, bodyHtml, actions) {
  $('modalTitle').textContent = title;
  $('modalBody').innerHTML = bodyHtml;
  $('modalActions').innerHTML = '';
  for (const [label, cls, fn] of actions) {
    const b = document.createElement('button');
    b.type = 'button'; b.className = 'btn ' + cls; b.textContent = label;
    b.onclick = () => { $('modalWrap').hidden = true; fn && fn(); };
    $('modalActions').appendChild(b);
  }
  $('modalWrap').hidden = false;
}
function showHow() {
  modal('How windows work', `<ul>
    <li><b>Trading hours:</b> Monday to Friday, 2:00–10:00 AM New York time. Sunday is special: 7:00 PM to 1:00 AM Monday. Saturday is closed.</li>
    <li><b>Which news counts:</b> only medium (yellow) and high (red) impact news from Forex Factory and Myfxbook. Low and no-impact news is hidden.</li>
    <li><b>Buffers:</b> stop trading ${RULES.beforeMin} minutes before any news, and start again ${RULES.afterMin} minutes after it.</li>
    <li><b>3-hour rule:</b> the suggested window is the longest clear stretch left. It needs at least 3 hours. If there isn't one, the day says <b>No Trading Today</b>.</li>
    <li><b>Colors:</b> green is a window of 3½ hours or more. Yellow is tight (3:00 to 3:29), so proceed with caution. Red means no trading.</li>
    <li><b>When the sites disagree on a time:</b> both times are shown and highlighted yellow, and the day shows “news conflict”. To be safe, the window stops ${RULES.beforeMin} minutes before the earlier time and resumes ${RULES.afterMin} minutes after the later one.</li>
    <li><b>When they disagree on impact:</b> the higher rating is shown. Both medium and high block the window, so the window doesn't change.</li>
    <li><b>Only one site lists it:</b> it still counts, and it's tagged “FF only” or “MFB only”.</li>
    <li><b>Updates:</b> news is pulled every 15 minutes. Myfxbook only publishes about a day ahead, so later days fill in during the week.</li>
  </ul>`, [['Got it', 'primary']]);
}

/* ---------- data ---------- */
async function loadData() {
  const res = await fetch(`${DATA_URL}?t=${Date.now()}`, { cache: 'no-store' });
  if (!res.ok) throw new Error('Could not load news (' + res.status + ')');
  state.data = await res.json();
  state.days = buildWeek(state.data);
  render();
}
async function mfb(path, params) {
  const url = MFB_API + path + '?' + new URLSearchParams(params).toString();
  const res = await fetch(url, { cache: 'no-store' });
  const j = await res.json();
  if (j.error) throw new Error(j.message || 'Myfxbook error');
  return j;
}
async function loadSentiment() {
  if (!state.session) return;
  state.sentLoading = true; state.sentErr = '';
  try {
    const j = await mfb('get-community-outlook.json', { session: state.session });
    state.sentiment = { symbols: j.symbols || [], at: Date.now() };
  } catch (err) {
    state.sentErr = /session/i.test(err.message) ? 'Your Myfxbook session expired. Please log in again.' : err.message;
    if (/session/i.test(err.message)) { state.session = ''; localStorage.removeItem('mfbSession'); }
  }
  state.sentLoading = false;
  refreshOpenViews();
}
function refreshOpenViews() {
  renderPanel();
  if (!$('sheetWrap').hidden && $('sheetBody').dataset.view === 'sent') { $('sheetBody').innerHTML = sentimentHtml(); }
}
async function refreshAll(manual) {
  const btn = $('refreshBtn');
  btn.classList.add('spin');
  try { await loadData(); } catch (err) { $('notice').hidden = false; $('notice').textContent = err.message + '. Showing the last saved copy if there is one.'; }
  await loadSentiment();
  btn.classList.remove('spin');
  state.lastRefresh = Date.now();
  showRefreshed();
  if (manual) toast(`Refreshed ${fmtStamp(state.lastRefresh)}`);
}
function fmtStamp(ms) {
  const d = new Date(ms);
  const day = d.toLocaleDateString('en-US', { timeZone: state.tz, weekday: 'short', month: 'short', day: 'numeric' });
  const t = d.toLocaleTimeString('en-US', { timeZone: state.tz, hour: 'numeric', minute: '2-digit', second: '2-digit' });
  return `${day} at ${t}`;
}
function showRefreshed() {
  if (state.lastRefresh) $('refreshed').textContent = `Refreshed ${fmtStamp(state.lastRefresh)}`;
}
let toastTimer;
function toast(msg) {
  const el = $('toast');
  el.textContent = msg; el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.hidden = true; }, 3500);
}
function manualRefresh() {
  const now = Date.now();
  state.refreshTaps = state.refreshTaps.filter((t) => now - t < 60e3);
  state.refreshTaps.push(now);
  if (state.refreshTaps.length > 3) {
    modal('Slow down on refreshing', `<p style="margin:0">You've refreshed ${state.refreshTaps.length} times in the last minute. The news only updates every 15 minutes, so refreshing more often won't show anything new. Refreshing too often can also get your Myfxbook login rate-limited.</p>`,
      [['Cancel', ''], ['Refresh anyway', 'primary', () => refreshAll(true)]]);
    return;
  }
  refreshAll(true);
}

/* ---------- events ---------- */
function goToday() {
  const d = state.days.find((x) => x.isToday);
  const el = d ? document.getElementById('day-' + d.i) : null;
  if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
  else toast('Today isn\u2019t in this week\u2019s calendar yet.');
}
function selectRow(key) {
  state.selected = key;
  state.tab = 'event';
  document.querySelectorAll('table.ev tr.sel').forEach((tr) => tr.classList.remove('sel'));
  const btn = document.querySelector(`[data-row="${CSS.escape(key)}"]`);
  btn?.closest('tr')?.classList.add('sel');
  if (isWide()) renderPanel();
  else { openSheet(eventHtml(state.rows.get(key), true)); $('sheetBody').dataset.view = 'event'; }
}
document.addEventListener('click', (ev) => {
  const t = ev.target.closest('[data-row],[data-day],[data-close],[data-how],[data-today],#logoutBtn');
  if (!t) return;
  if (t.hasAttribute('data-today')) { goToday(); return; }
  if (t.dataset.row) selectRow(t.dataset.row);
  else if (t.dataset.day) document.getElementById('day-' + t.dataset.day)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  else if (t.hasAttribute('data-close')) { if (isWide()) { state.selected = null; render(); } else closeSheet(); }
  else if (t.hasAttribute('data-how')) showHow();
  else if (t.id === 'logoutBtn') logout();
});
document.addEventListener('submit', async (ev) => {
  if (ev.target.id !== 'loginForm') return;
  ev.preventDefault();
  const f = new FormData(ev.target);
  state.sentLoading = true; state.sentErr = ''; refreshOpenViews();
  try {
    const j = await mfb('login.json', { email: f.get('email'), password: f.get('password') });
    state.session = j.session; localStorage.setItem('mfbSession', j.session);
  } catch (err) { state.sentErr = err.message; }
  state.sentLoading = false;
  await loadSentiment();
});
async function logout() {
  const s = state.session;
  state.session = ''; state.sentiment = null; state.sentErr = ''; localStorage.removeItem('mfbSession');
  refreshOpenViews();
  try { await mfb('logout.json', { session: s }); } catch (_) { /* already logged out */ }
}
$('tabEvent').onclick = () => { state.tab = 'event'; renderPanel(); };
$('tabSent').onclick = () => { state.tab = 'sent'; renderPanel(); };
$('sentimentBtn').onclick = () => {
  closeMenu();
  if (isWide()) { state.tab = 'sent'; renderPanel(); $('tabSent').focus(); }
  else { openSheet(sentimentHtml()); $('sheetBody').dataset.view = 'sent'; }
};
/* ---------- settings menu (gear) ---------- */
function placeMenu() {
  const m = $('settingsMenu'), g = $('gearBtn').getBoundingClientRect();
  const w = m.offsetWidth, vw = document.documentElement.clientWidth;
  m.style.top = `${g.bottom + 6}px`;
  m.style.left = `${Math.max(12, Math.min(g.right - w, vw - w - 12))}px`;
}
function openMenu() { $('settingsMenu').hidden = false; placeMenu(); $('gearBtn').setAttribute('aria-expanded', 'true'); }
function closeMenu() { $('settingsMenu').hidden = true; $('gearBtn').setAttribute('aria-expanded', 'false'); }
$('gearBtn').onclick = (e) => { e.stopPropagation(); $('settingsMenu').hidden ? openMenu() : closeMenu(); };
document.addEventListener('click', (e) => { if (!$('settingsMenu').hidden && !e.target.closest('.gear-wrap')) closeMenu(); });
$('syncBtn').addEventListener('click', () => closeMenu());
window.addEventListener('resize', () => { if (!$('settingsMenu').hidden) placeMenu(); });
window.addEventListener('scroll', () => { if (!$('settingsMenu').hidden) placeMenu(); }, { passive: true });
$('main').addEventListener('scroll', () => { if (!$('settingsMenu').hidden) placeMenu(); }, { passive: true });
function applyTheme(dark) {
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
  document.querySelector('meta[name=theme-color]').setAttribute('content', dark ? '#0f1720' : '#16202b');
  $('darkToggle').checked = dark;
}
applyTheme(localStorage.getItem('theme') === 'dark');
$('darkToggle').onchange = () => { const d = $('darkToggle').checked; localStorage.setItem('theme', d ? 'dark' : 'light'); applyTheme(d); };
$('scrim').onclick = closeSheet;
$('howBtn').onclick = showHow;
$('filterBtn').onclick = () => { closeMenu(); showFilter(); };
function allCurrencies() {
  const set = new Set(PRIMARY);
  if (state.data) for (const e of state.data.events) set.add(e.currency);
  return [...set].sort();
}
function showFilter() {
  const f = state.filter;
  const radio = (v, label, hint) => `<label style="display:flex;gap:10px;align-items:flex-start;min-height:44px;padding:6px 0"><input type="radio" name="fmode" value="${v}" ${f.mode === v ? 'checked' : ''} style="width:20px;height:20px;margin-top:2px"><span><b>${label}</b><br><span class="hint">${hint}</span></span></label>`;
  const boxes = allCurrencies().map((c) => `<label style="display:flex;gap:8px;align-items:center;min-height:44px;border:1px solid var(--line);border-radius:8px;padding:0 10px"><input type="checkbox" name="fcur" value="${c}" ${(f.mode === 'custom' ? f.picked : PRIMARY).includes(c) ? 'checked' : ''} style="width:20px;height:20px"><b>${c}</b></label>`).join('');
  modal('Which currencies count?', `<div style="display:flex;flex-direction:column;gap:4px" id="filterForm">
    ${radio('primary', 'Primary Forex Pairs', PRIMARY.join(', '))}
    ${radio('all', 'All currencies', 'Every currency either site lists')}
    ${radio('custom', 'Pick my own', 'Choose below')}
    <div style="display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:6px;margin-top:6px">${boxes}</div>
    <div class="hint" style="margin-top:6px">Only news for these currencies shows, and only it blocks your trading windows.</div></div>`,
    [['Cancel', ''], ['Apply', 'primary', () => {
      const form = document.getElementById('filterForm');
      const mode = form.querySelector('input[name=fmode]:checked').value;
      const picked = [...form.querySelectorAll('input[name=fcur]:checked')].map((x) => x.value);
      state.filter = { mode, picked };
      localStorage.setItem('curFilter', JSON.stringify(state.filter));
      state.selected = null;
      state.days = buildWeek(state.data); render();
      toast(`Showing: ${filterLabel()}`);
    }]]);
  // ticking a box switches to "Pick my own"
  document.getElementById('filterForm').addEventListener('change', (ev) => {
    if (ev.target.name === 'fcur') document.querySelector('input[name=fmode][value=custom]').checked = true;
  });
}
$('refreshBtn').onclick = manualRefresh;
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') { closeMenu(); closeSheet(); $('modalWrap').hidden = true; } });
window.matchMedia('(min-width: 760px)').addEventListener('change', () => { closeSheet(); renderPanel(); });

const sel = $('tzSelect');
sel.innerHTML = ZONES.map(([z, l]) => `<option value="${z}">${l}</option>`).join('');
if (!ZONES.some(([z]) => z === state.tz)) state.tz = RULES.rulesZone;
sel.value = state.tz;
sel.onchange = () => { state.tz = sel.value; localStorage.setItem('tz', state.tz); state.days = state.data ? buildWeek(state.data) : []; render(); };

refreshAll(false).then(() => {
  const today = state.days.find((d) => d.isToday);
  if (today && today.i > 1 && !/[?&]top\b/.test(location.search)) document.getElementById('day-' + today.i)?.scrollIntoView({ block: 'start' });
});
setInterval(() => refreshAll(false), AUTO_REFRESH_MS);
document.addEventListener('visibilitychange', () => {
  if (!document.hidden && state.data && Date.now() - toMs(state.data.updated) > AUTO_REFRESH_MS) refreshAll(false);
});
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
