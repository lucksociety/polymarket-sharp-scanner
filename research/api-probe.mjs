// Research: fields and paging of the per-market endpoints, on a busy resolved game.
const DATA = 'https://data-api.polymarket.com', GAMMA = 'https://gamma-api.polymarket.com';
const show = async (label, url, n = 700) => { try { const r = await fetch(url, { signal: AbortSignal.timeout(25000), headers: { Accept: 'application/json', 'User-Agent': 'LuckSociety-Polysharp/1.0 (probe)' } }); const t = await r.text(); let j = null; try { j = JSON.parse(t); } catch {}
  const arr = Array.isArray(j) ? j : Array.isArray(j?.data) ? j.data : null;
  console.log(`PROBE ${label} -> ${r.status} len ${t.length} ${arr ? 'rows ' + arr.length : ''} pagination ${JSON.stringify(j?.pagination || null).slice(0, 110)}\n      first ${(JSON.stringify(arr ? arr[0] ?? null : j) || '').slice(0, n)}`); return j; } catch (e) { console.log(`PROBE ${label} -> ERROR ${e.message}`); return null; } };
for (const slug of ['nba-phi-hou-2026-11-28', 'nhl-utah-dal-2026-11-28']) {
  const ev = await show('event ' + slug, `${GAMMA}/events?slug=${slug}`, 120); const e = (ev || [])[0]; if (!e) continue;
  console.log('PROBE markets', JSON.stringify((e.markets || []).map((m) => [m.slug, m.conditionId?.slice(0, 10), m.gameStartTime, Math.round(m.volumeNum || m.volume || 0), m.sportsMarketType || m.groupItemTitle || ''])).slice(0, 1500));
  console.log('PROBE event fields', JSON.stringify({ tags: (e.tags || []).map((t) => t.slug), volume: e.volume, startTime: e.startTime, gameId: e.gameId, seriesSlug: e.seriesSlug }));
  const m = [...(e.markets || [])].sort((a, b) => (b.volumeNum || 0) - (a.volumeNum || 0))[0], c = m.conditionId;
  console.log('PROBE chosen', m.slug, c, 'volume', m.volumeNum, 'outcomes', m.outcomes, 'prices', m.outcomePrices, 'start', m.gameStartTime);
  const t1 = await show('trades condition', `${DATA}/v2/trades?condition=${c}&limit=1000`);
  if (t1?.pagination?.next_cursor) await show('trades page 2', `${DATA}/v2/trades?condition=${c}&limit=1000&cursor=${encodeURIComponent(t1.pagination.next_cursor)}`, 200);
  if (t1?.data?.length) { const ts = t1.data.map((x) => x.timestamp); console.log('PROBE trades page time span', new Date(Math.min(...ts) * 1000).toISOString(), new Date(Math.max(...ts) * 1000).toISOString(), 'sides', JSON.stringify(t1.data.reduce((a, x) => { a[x.side] = (a[x.side] || 0) + 1; return a; }, {})), 'wallets', new Set(t1.data.map((x) => x.proxy_wallet)).size); }
  await show('trades condition BUY asc', `${DATA}/v2/trades?condition=${c}&side=BUY&sort_direction=ASC&limit=3`);
  await show('trades condition before game', `${DATA}/v2/trades?condition=${c}&end=${Math.floor(Date.parse(m.gameStartTime) / 1000)}&limit=3`);
  await show('holders condition', `${DATA}/v2/holders?condition=${c}&limit=5`, 1200);
  await show('positions condition', `${DATA}/v2/positions?condition=${c}&limit=5`, 1200);
  await show('positions condition closed', `${DATA}/v2/positions?condition=${c}&status=CLOSED&limit=5`, 1200);
  await show('positions condition all sorted', `${DATA}/v2/positions?condition=${c}&status=ALL&sort_by=TOTAL_COST&limit=5`, 1200);
}
await show('gamma events paging by offset', `${GAMMA}/events?tag_slug=nba&closed=true&limit=100&offset=100&order=startDate&ascending=false`, 150);
await show('gamma sports list', `${GAMMA}/sports`, 600);
