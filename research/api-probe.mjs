// Research: why do winners go missing from positions-by-market on older games?
const DATA = 'https://data-api.polymarket.com', GAMMA = 'https://gamma-api.polymarket.com';
const J = async (u) => { const r = await fetch(u, { signal: AbortSignal.timeout(60000) }); return { status: r.status, j: await r.json().catch(() => null) }; };
const now = Date.now(), iso = (t) => new Date(t).toISOString().slice(0, 19) + 'Z';
for (const ago of [2, 12, 45]) {
  const { j: ms } = await J(`${GAMMA}/markets?closed=true&sports_market_types=moneyline&volume_num_min=50000&end_date_min=${iso(now - ago * 864e5)}&end_date_max=${iso(now - (ago - 1) * 864e5)}&limit=100`);
  const m = (ms || []).filter((x) => /^(nba|nhl|mlb|nfl)-/.test(x.slug) && x.gameStartTime).sort((a, b) => a.volumeNum - b.volumeNum)[0] || (ms || []).find((x) => x.gameStartTime); if (!m) { console.log('PROBE no market', ago); continue; }
  const game = Date.parse(m.gameStartTime), pay = JSON.parse(m.outcomePrices).map(Number); console.log(`PROBE ${ago}d ago ${m.slug} vol ${Math.round(m.volumeNum)} prices ${m.outcomePrices} closedTime ${m.closedTime}`);
  for (const status of ['', 'CLOSED', 'OPEN', 'REDEEMABLE', 'REDEEMED', 'RESOLVED', 'SETTLED', 'WON', 'LOST', 'ACTIVE', 'ANY', 'all']) {
    let cursor = null, pages = 0, rows = [], code = 0, err = '';
    do { const { status: s, j } = await J(`${DATA}/v2/positions?condition=${m.conditionId}&limit=1000${status ? '&status=' + status : ''}${cursor ? '&cursor=' + encodeURIComponent(cursor) : ''}`); code = s; err = j?.error || ''; rows.push(...(j?.data || [])); cursor = j?.pagination?.next_cursor; pages++; } while (cursor && pages < 40);
    const t = { n: rows.length, st: {}, winEarly: 0, loseEarly: 0, winLate: 0, loseLate: 0, winCost: 0, loseCost: 0 };
    for (const r of rows) { t.st[r.status] = (t.st[r.status] || 0) + 1; const win = pay[r.outcome_index] === 1, early = r.first_entry_at * 1000 <= game - 2 * 36e5, cost = r.total_size * r.avg_price; t[(win ? 'win' : 'lose') + (early ? 'Early' : 'Late')]++; t[win ? 'winCost' : 'loseCost'] += cost; }
    t.winCost = Math.round(t.winCost); t.loseCost = Math.round(t.loseCost);
    console.log(`PROBE   status=${status || '(default)'} http ${code} ${err} ${JSON.stringify(t)}`);
    if (status === 'CLOSED' && rows.length) { const w = rows.filter((r) => pay[r.outcome_index] === 1).slice(0, 2), l = rows.filter((r) => pay[r.outcome_index] === 0).slice(0, 2); for (const r of [...w, ...l]) console.log('        closed sample', JSON.stringify({ out: r.outcome_index, size: r.total_size, cur: r.current_size, avg: r.avg_price, pnl: r.total_pnl, realized: r.realized_pnl, first: r.first_entry_at, last: r.last_event_at, game: game / 1000 })); }
  }
}
