# Forex Trading Windows

**Open the app: https://howard62us00.github.io/forex-trading-windows/**

A small installable web app (PWA) that merges this week's medium and high-impact
news from Forex Factory and Myfxbook and suggests a trading window for each day.

- Mon–Fri window: 2:00–10:00 AM New York. Sunday: 7:00 PM–1:00 AM Monday. Saturday closed.
- Stop 30 min before news, resume 15 min after, need 3 hours clear.
- When the sites disagree on a time, both rows show in yellow and the window uses
  the earlier time for stopping and the later time for resuming.

## How it runs
- `scripts/fetch_news.py` pulls the Forex Factory weekly feed and the Myfxbook calendar
  RSS, merges them and writes `data/calendar.json`. Myfxbook's feed only covers about a
  day ahead, so `data/mfb_store.json` keeps what it has seen during the week.
- `.github/workflows/fetch-news.yml` runs the script every 15 minutes and publishes the
  site to GitHub Pages.
- Sentiment comes from the Myfxbook API, called from your browser after you log in.
  Only the session token is stored, in your browser's local storage.

## Install on a phone or tablet
Open the site, then "Add to Home Screen" (iPhone: Share menu; Android: browser menu).

## Change the rules
Edit `RULES` at the top of `app.js`.
