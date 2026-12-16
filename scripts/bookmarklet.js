(function () {
  var APP = 'https://howard62us00.github.io/forex-trading-windows/sync.html';
  var rows = Array.prototype.slice.call(document.querySelectorAll('tr.economicCalendarRow'));
  if (!rows.length) { alert('FX Sync: open the Myfxbook economic calendar (this week) first, then tap FX Sync again.'); return; }
  var ADJ = { Germany: 'German', France: 'French', Italy: 'Italian', Spain: 'Spanish' };
  var txt = function (el) { return el ? el.textContent.replace(/\s+/g, ' ').trim() : ''; };
  var ev = [];
  rows.forEach(function (r) {
    var imp = r.querySelector('[class*="impact_"]');
    var m = imp && imp.className.match(/impact_(\w+)/);
    if (!m || (m[1] !== 'high' && m[1] !== 'medium')) return;
    if (/^Myfxbook /i.test(txt(r.querySelector('a.calendar-event-link')))) return;
    var tEl = r.querySelector('[time]');
    var t = tEl && Number(tEl.getAttribute('time'));
    if (!t) return;
    var a = r.querySelector('a.calendar-event-link');
    var cells = r.children;
    var country = (r.querySelector('i[title]') || {}).title || '';
    var title = txt(a);
    if (ADJ[country]) title = ADJ[country] + ' ' + title;
    ev.push({
      title: title, currency: txt(cells[3]), impact: m[1],
      time: new Date(t).toISOString().replace('.000Z', 'Z'),
      previous: txt(r.querySelector('.previousCell')), forecast: txt(r.querySelector('[data-concensus]')),
      url: a ? a.href : location.href
    });
  });
  if (!ev.length) { alert('FX Sync: no medium or high-impact news found on this page.'); return; }
  var json = JSON.stringify({ synced: new Date().toISOString(), events: ev });
  var b64 = btoa(unescape(encodeURIComponent(json))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  location.href = APP + '#w=' + b64;
})();
