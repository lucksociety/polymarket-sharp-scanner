// Research: light ways to list finished game markets, and paging limits for positions by market.
const DATA = 'https://data-api.polymarket.com', GAMMA = 'https://gamma-api.polymarket.com';
const show = async (label, url, n = 500) => { try { const t0 = Date.now(); const r = await fetch(url, { signal: AbortSignal.timeout(60000), headers: { Accept: 'application/json', 'User-Agent': 'LuckSociety-Polysharp/1.0 (probe)' } }); const t = await r.text(); let j = null; try { j = JSON.parse(t); } catch {}
  const arr = Array.isArray(j) ? j : Array.isArray(j?.data) ? j.data : null;
  console.log(`PROBE ${label} -> ${r.status} len ${t.length} ${Date.now() - t0}ms ${arr ? 'rows ' + arr.length : ''} pagination ${JSON.stringify(j?.pagination || null).slice(0, 90)}\n      first ${(JSON.stringify(arr ? arr[0] ?? null : j) || '').slice(0, n)}`); return j; } catch (e) { console.log(`PROBE ${label} -> ERROR ${e.message}`); return null; } };
const brief = (ms) => JSON.stringify((ms || []).slice(0, 6).map((m) => [m.slug, m.sportsMarketType, m.gameStartTime, Math.round(m.volumeNum || 0), m.outcomePrices, m.closed]));
for (const [l, q] of [
  ['markets nba moneyline window', 'tag_slug=nba&closed=true&sports_market_types=moneyline&end_date_min=2026-11-20T00:00:00Z&end_date_max=2026-11-23T00:00:00Z&limit=500'],
  ['markets nba window no type', 'tag_slug=nba&closed=true&end_date_min=2026-11-20T00:00:00Z&end_date_max=2026-11-21T00:00:00Z&limit=500'],
  ['markets tag_id sports moneyline', 'tag_id=1&closed=true&sports_market_types=moneyline&end_date_min=2026-11-20T00:00:00Z&end_date_max=2026-11-21T00:00:00Z&limit=500'],
  ['markets tag_id sports moneyline offset', 'tag_id=1&closed=true&sports_market_types=moneyline&end_date_min=2026-11-20T00:00:00Z&end_date_max=2026-11-21T00:00:00Z&limit=500&offset=500'],
  ['markets game_start window', 'closed=true&sports_market_types=moneyline&game_start_time_min=2026-11-20T00:00:00Z&game_start_time_max=2026-11-21T00:00:00Z&limit=500'],
  ['markets volume filter', 'tag_id=1&closed=true&volume_num_min=5000&end_date_min=2026-11-20T00:00:00Z&end_date_max=2026-11-21T00:00:00Z&limit=500'],
]) { const j = await show(l, `${GAMMA}/markets?${q}`, 0); if (Array.isArray(j)) { const types = {}; for (const m of j) types[m.sportsMarketType || 'none'] = (types[m.sportsMarketType || 'none'] || 0) + 1; console.log('      types', JSON.stringify(types), 'withStart', j.filter((m) => m.gameStartTime).length, 'vol>=5k', j.filter((m) => (m.volumeNum || 0) >= 5000).length, 'sample', brief(j), 'event tags?', JSON.stringify(j[0]?.events?.[0] ? Object.keys(j[0].events[0]).slice(0, 12) : null), 'evslug', j[0]?.events?.[0]?.slug); } }
const c = '0xc0314ef22bcc412b2445a83109b3274429e4f6c68d0117e61819463ad9c5d286';
for (const [l, q] of [['limit 1000', 'limit=1000'], ['limit 5000', 'limit=5000'], ['status CLOSED limit 1000', 'status=CLOSED&limit=1000'], ['status REDEEMABLE', 'status=REDEEMABLE&limit=3'], ['status OPEN', 'status=OPEN&limit=3'], ['status list', 'status=REDEEMABLE,CLOSED&limit=3'], ['sort TOTAL_COST', 'sort_by=TOTAL_COST&limit=3'], ['sort CURRENT_VALUE', 'sort_by=CURRENT_VALUE&limit=3'], ['sort TOTAL_PNL', 'sort_by=TOTAL_PNL&limit=3'], ['min size', 'size_threshold=100&limit=3'], ['filter amount', 'filter_type=TOKENS&filter_amount=1000&limit=3']]) {
  const j = await show('positions ' + l, `${DATA}/v2/positions?condition=${c}&${q}`, 0);
  if (j?.data?.length) console.log('      statuses', JSON.stringify(j.data.reduce((a, x) => { a[x.status] = (a[x.status] || 0) + 1; return a; }, {})), 'first sizes', JSON.stringify(j.data.slice(0, 3).map((x) => [x.total_size, x.avg_price, x.total_pnl, x.first_entry_at])), j.error || '');
  else if (j?.error) console.log('      error', j.error);
}
// how many positions in total on this busy market
let n = 0, cur = null, pages = 0; for (const st of ['', 'CLOSED']) { cur = null; do { const u = `${DATA}/v2/positions?condition=${c}&limit=1000${st ? '&status=' + st : ''}${cur ? '&cursor=' + encodeURIComponent(cur) : ''}`; const r = await fetch(u); const j = await r.json(); n += j.data?.length || 0; pages++; cur = j.pagination?.next_cursor; } while (cur && pages < 60); console.log('PROBE total positions after', st || 'default', n, 'pages', pages); }
