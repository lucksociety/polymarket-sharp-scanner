// Research: which public endpoints list every bettor on one game market?
const DATA = 'https://data-api.polymarket.com', GAMMA = 'https://gamma-api.polymarket.com', CLOB = 'https://clob.polymarket.com';
const show = async (label, url) => { try { const r = await fetch(url, { signal: AbortSignal.timeout(25000), headers: { Accept: 'application/json', 'User-Agent': 'LuckSociety-Polysharp/1.0 (probe)' } }); const t = await r.text(); let j = null; try { j = JSON.parse(t); } catch {}
  const arr = Array.isArray(j) ? j : Array.isArray(j?.data) ? j.data : null;
  console.log(`PROBE ${label} -> ${r.status} len ${t.length} ${arr ? 'rows ' + arr.length : ''} keys ${j && !Array.isArray(j) ? Object.keys(j).join(',') : ''} pagination ${JSON.stringify(j?.pagination || null).slice(0, 160)}\n      first ${JSON.stringify(arr ? arr[0] : j).slice(0, 700)}`); return j; } catch (e) { console.log(`PROBE ${label} -> ERROR ${e.message}`); return null; } };
const ev = await show('gamma nba closed events', `${GAMMA}/events?tag_slug=nba&closed=true&limit=5&order=startDate&ascending=false`);
await show('gamma nhl by date window', `${GAMMA}/events?tag_slug=nhl&closed=true&limit=3&offset=3&order=startDate&ascending=false`);
await show('gamma start_date_min', `${GAMMA}/events?tag_slug=nba&start_date_min=2026-11-20T00:00:00Z&start_date_max=2026-11-22T00:00:00Z&limit=100`);
const game = (Array.isArray(ev) ? ev : []).find((e) => (e.markets || []).some((m) => m.gameStartTime && m.conditionId));
const m = game?.markets.find((x) => x.gameStartTime && x.conditionId) || {}; const c = m.conditionId; let tok = null; try { tok = JSON.parse(m.clobTokenIds || '[]')[0]; } catch {}
console.log('PROBE using', game?.slug, c, tok, 'volume', m.volume, 'start', m.gameStartTime, 'markets in event', game?.markets?.length, 'market keys', Object.keys(m).join(','));
for (const [l, u] of [
  ['v2 activity condition_id', `${DATA}/v2/activity?condition_id=${c}&type=TRADE&limit=5`],
  ['v2 activity market', `${DATA}/v2/activity?market=${c}&type=TRADE&limit=5`],
  ['v2 activity event_slug', `${DATA}/v2/activity?event_slug=${game?.slug}&type=TRADE&limit=5`],
  ['v2 trades condition_id', `${DATA}/v2/trades?condition_id=${c}&limit=5`],
  ['v2 trades market', `${DATA}/v2/trades?market=${c}&limit=5`],
  ['v2 trades token', `${DATA}/v2/trades?token_id=${tok}&limit=5`],
  ['v1 trades market', `${DATA}/trades?market=${c}&limit=5`],
  ['v1 trades market offset', `${DATA}/trades?market=${c}&limit=500&offset=500`],
  ['v2 holders condition_id', `${DATA}/v2/holders?condition_id=${c}&limit=5`],
  ['v2 holders market', `${DATA}/v2/holders?market=${c}&limit=5`],
  ['v1 holders market', `${DATA}/holders?market=${c}&limit=20`],
  ['v2 positions condition_id', `${DATA}/v2/positions?condition_id=${c}&limit=5`],
  ['v2 market positions', `${DATA}/v2/market-positions?condition_id=${c}&limit=5`],
  ['v1 market positions', `${DATA}/v1/market-positions?market=${c}&limit=5`],
  ['v2 closed-positions', `${DATA}/v2/closed-positions?condition_id=${c}&limit=5`],
  ['clob trades', `${CLOB}/trades?market=${c}`],
  ['v2 leaderboard market', `${DATA}/v2/leaderboard?condition_id=${c}&limit=5`],
]) await show(l, u);
