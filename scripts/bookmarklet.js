(function () {
  var APP = 'https://howard62us00.github.io/forex-trading-windows/sync.html';
  var ADJ = { Germany: 'German', France: 'French', Italy: 'Italian', Spain: 'Spanish' };
  var txt = function (el) { return el ? el.textContent.replace(/\s+/g, ' ').trim() : ''; };
  /* Desktop layout uses tr.economicCalendarRow. Phone/tablet layouts can differ,
     so also accept any element carrying a row id, and fall back to the row
     around each element that has a [time] stamp. */
  var seen = [], rows = [];
  var add = function (r) { if (r && seen.indexOf(r) < 0) { seen.push(r); rows.push(r); } };
  Array.prototype.forEach.call(document.querySelectorAll('.economicCalendarRow, [data-row-id], [id^="calRow"]'), add);
  if (!rows.length) {
    Array.prototype.forEach.call(document.querySelectorAll('[time]'), function (t) {
      var r = t.closest('tr, li, [class*="Row"], [class*="row"]') || t.parentElement && t.parentElement.parentElement;
      add(r);
    });
  }
  var withTime = 0, ev = [];
  rows.forEach(function (r) {
    var tEl = r.hasAttribute('time') ? r : r.querySelector('[time]');
    var t = tEl && Number(tEl.getAttribute('time'));
    if (!t) return;
    withTime++;
    var level = '';
    var imp = r.querySelector('[class*="impact_"]');
    var m = imp && imp.className.match(/impact_(\w+)/);
    if (m) level = m[1].toLowerCase();
    if (!level) {
      Array.prototype.some.call(r.querySelectorAll('span, div, td, b'), function (el) {
        var s = txt(el).toUpperCase();
        if (el.children.length === 0 && /^(HIGH|MEDIUM|MED|LOW|NONE)$/.test(s)) { level = s === 'MED' ? 'medium' : s.toLowerCase(); return true; }
        return false;
      });
    }
    if (level !== 'high' && level !== 'medium') return;
    var a = r.querySelector('a.calendar-event-link') || r.querySelector('a[href*="economic-calendar/"]') || r.querySelector('a');
    var title = txt(a);
    if (!title || /^Myfxbook /i.test(title)) return;
    var currency = '';
    if (r.tagName === 'TR' && r.children[3] && /^[A-Z]{3}$/.test(txt(r.children[3]))) currency = txt(r.children[3]);
    if (!currency) {
      Array.prototype.some.call(r.querySelectorAll('*'), function (el) {
        var s = txt(el);
        if (el.children.length === 0 && /^[A-Z]{3}$/.test(s) && s !== 'LOW' && s !== 'MED') { currency = s; return true; }
        return false;
      });
    }
    if (!currency) return;
    var flag = r.querySelector('i[title], img[title], span[title]');
    var country = flag ? flag.getAttribute('title') : '';
    if (ADJ[country]) title = ADJ[country] + ' ' + title;
    ev.push({
      title: title, currency: currency, impact: level,
      time: new Date(t).toISOString().replace('.000Z', 'Z'),
      previous: txt(r.querySelector('.previousCell')), forecast: txt(r.querySelector('[data-concensus]')),
      url: a && a.href ? a.href : location.href
    });
  });
  if (!ev.length) {
    if (!/myfxbook\.com/.test(location.hostname)) { alert('FX Sync: open the Myfxbook economic calendar (This Week) first, then tap FX Sync again.'); return; }
    alert('FX Sync could not read this page layout (found ' + rows.length + ' rows, ' + withTime + ' with times).\n\nFix: open Chrome\u2019s \u22ee menu, tick "Desktop site", wait for the calendar to reload on This Week, then tap FX Sync again.');
    return;
  }
  var json = JSON.stringify({ synced: new Date().toISOString(), events: ev });
  var b64 = btoa(unescape(encodeURIComponent(json))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  location.href = APP + '#w=' + b64;
})();
