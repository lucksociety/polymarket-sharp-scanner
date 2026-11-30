// Game-by-game census (research). For every finished game market in a date range, read every wallet's position and keep the bets
// that were first entered 2+ hours before the game. Writes additive per-wallet, per-sport totals so date slices can be merged.
//   env: FROM_DAYS_AGO, TO_DAYS_AGO (slice of days back from now), MIN_VOLUME (default 5000), SHARD (file suffix)
import fs from 'node:fs';
import { classify } from '../cloudflare/roster.mjs';
const DATA = 'https://data-api.polymarket.com', GAMMA = 'https://gamma-api.polymarket.com';
const now = Date.now(), DAY = 864e5, FROM = +process.env.FROM_DAYS_AGO || 15, TO = +process.env.TO_DAYS_AGO || 0, MIN_VOLUME = +process.env.MIN_VOLUME || 5000, SHARD = process.env.SHARD || '0';
const EARLY_MS = 2 * 36e5, MIN_COST = 20, FEE = 0.05, MAX_PAGES = 80;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms)); const counts = { requests: 0, retries: 0, markets: 0, skippedMarkets: 0, positions: 0, bets: 0, truncated: 0, failed: 0 };
async function get(url, tries = 5) { for (let i = 0; ; i++) { counts.requests++; try { const r = await fetch(url, { signal: AbortSignal.timeout(60000), headers: { Accept: 'application/json', 'User-Agent': 'LuckSociety-Polysharp/1.0 (census)' } }); if (r.ok) return await r.json(); if (i >= tries - 1 || (r.status !== 429 && r.status < 500)) throw Error('HTTP ' + r.status); } catch (e) { if (i >= tries - 1 || /HTTP 4(?!29)/.test(e.message)) throw e; } counts.retries++; await sleep(1500 * 2 ** i); } }
async function pool(items, n, fn) { let next = 0; await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => { while (next < items.length) { const i = next++; await fn(items[i], i); } })); }
const iso = (t) => new Date(t).toISOString().slice(0, 19) + 'Z';

// 1) finished moneyline markets, one day at a time
const markets = new Map();
const days = []; for (let d = FROM; d > TO; d--) days.push(d);
await pool(days, 3, async (d) => {
  const a = now - d * DAY, b = a + DAY;
  for (let offset = 0; offset < 20000; offset += 100) {
    let page; try { page = await get(`${GAMMA}/markets?closed=true&sports_market_types=moneyline&volume_num_min=${MIN_VOLUME}&end_date_min=${iso(a)}&end_date_max=${iso(b)}&limit=100&offset=${offset}`); } catch (e) { console.log('listing failed', d, offset, e.message); counts.failed++; break; }
    if (!Array.isArray(page) || !page.length) break;
    for (const m of page) {
      const game = Date.parse(m.gameStartTime); let prices = null; try { prices = JSON.parse(m.outcomePrices).map(Number); } catch {}
      if (!m.conditionId || !Number.isFinite(game) || game >= now || !(m.volumeNum >= MIN_VOLUME) || !prices || prices.length !== 2) continue;
      const pay = prices[0] === 1 && prices[1] === 0 ? [1, 0] : prices[0] === 0 && prices[1] === 1 ? [0, 1] : null; if (!pay) continue;   // void or split: not a win or a loss
      const slug = m.events?.[0]?.slug || m.slug;
      markets.set(m.conditionId, { condition: m.conditionId, game, pay, slug, event: String(slug).replace(/-more-markets$/, ''), volume: m.volumeNum });
    }
    if (page.length < 100) break;
  }
});
console.log(`${markets.size} finished markets with $${MIN_VOLUME}+ traded, ${FROM} to ${TO} days ago · ${counts.requests} requests`);

// 2) sport of each market: known slug prefixes first, otherwise the tags of one event with that prefix
const prefixSport = new Map(), need = new Map();
for (const m of markets.values()) { const s = classify([], m.slug); if (s !== 'Non-sports') { m.sport = s; continue; } const p = m.slug.split('-')[0]; if (!need.has(p)) need.set(p, m.slug); }
await pool([...need.entries()], 4, async ([p, slug]) => { try { const e = (await get(`${GAMMA}/events?slug=${encodeURIComponent(slug)}`))[0]; prefixSport.set(p, e ? classify((e.tags || []).map((t) => t.slug), e.slug) : 'Other sports'); } catch { prefixSport.set(p, 'Other sports'); } });
for (const m of markets.values()) if (!m.sport) m.sport = prefixSport.get(m.slug.split('-')[0]) || 'Other sports';
const bySport = {}; for (const m of markets.values()) bySport[m.sport] = (bySport[m.sport] || 0) + 1;
console.log('markets by sport', JSON.stringify(bySport), `· ${need.size} slug prefixes looked up`);

// 3) every wallet's position in each market; keep each wallet's largest early bet per game
const best = new Map(), names = new Map();          // "wallet|sport|event" -> [price, payout, cost, gameAt]
let done = 0;
await pool([...markets.values()].filter((m) => m.sport !== 'Non-sports'), 5, async (m) => {
  try {
    const rows = [];
    for (const status of ['', 'CLOSED']) { let cursor = null, pages = 0;
      do { const j = await get(`${DATA}/v2/positions?condition=${m.condition}&limit=1000${status ? '&status=' + status : ''}${cursor ? '&cursor=' + encodeURIComponent(cursor) : ''}`); rows.push(...(j.data || [])); cursor = j.pagination?.next_cursor; pages++; } while (cursor && pages < MAX_PAGES);
      if (cursor) { counts.truncated++; return; } }                                     // never use a partly read market: the order is by profit
    counts.markets++; counts.positions += rows.length;
    // A wallet that really bought both outcomes is hedged or making a market: leave it out of this game. Only real money counts here:
    // redeeming a winning bet leaves an empty row on the other outcome, and counting that as "both sides" dropped every redeemed winner.
    const sides = new Map(); for (const r of rows) { if (!(+r.avg_price * +r.total_size >= 5)) continue; const s = sides.get(r.proxy_wallet) || new Set(); s.add(r.outcome_index); sides.set(r.proxy_wallet, s); }
    for (const r of rows) {
      const price = +r.avg_price, size = +r.total_size, cost = price * size, t = r.first_entry_at * 1000;
      if (!(price > 0 && price < 1) || !(cost >= MIN_COST) || !(r.outcome_index === 0 || r.outcome_index === 1) || !Number.isFinite(t) || t > m.game - EARLY_MS || sides.get(r.proxy_wallet)?.size !== 1) continue;
      const w = String(r.proxy_wallet).toLowerCase(), k = w + '|' + m.sport + '|' + m.event, prev = best.get(k);
      if (!prev || prev[2] < cost) best.set(k, [price, m.pay[r.outcome_index], cost, m.game]);
      if (r.name && !names.has(w)) names.set(w, String(r.name).slice(0, 40));
    }
  } catch (e) { counts.skippedMarkets++; }
  if (++done % 500 === 0) console.log(`markets ${done}/${markets.size} · ${counts.requests} requests · ${best.size} bets`);
});
counts.bets = best.size;

// 4) additive totals per wallet and sport
const agg = new Map();
for (const [k, [price, payout, cost, game]] of best) { const [w, sport] = k.split('|'), id = w + '|' + sport, a = agg.get(id) || { n: 0, w: 0, d: 0, d2: 0, p: 0, c: 0, roi: 0, first: Infinity, last: 0 };
  const all = price + FEE * price * (1 - price), d = payout - all; a.n++; a.w += payout; a.d += d; a.d2 += d * d; a.p += price; a.c += cost; a.roi += payout / all - 1; a.first = Math.min(a.first, game); a.last = Math.max(a.last, game); agg.set(id, a); }
const r5 = (x) => +x.toFixed(5);
const pairs = [...agg.entries()].filter(([, a]) => a.n >= 2).map(([id, a]) => [id, a.n, a.w, r5(a.d), r5(a.d2), r5(a.p), Math.round(a.c), r5(a.roi), a.first, a.last, names.get(id.split('|')[0]) || '']);
fs.mkdirSync('out', { recursive: true });
fs.writeFileSync(`out/census-${SHARD}.json`, JSON.stringify({ generatedAt: new Date(now).toISOString(), from: FROM, to: TO, minVolume: MIN_VOLUME, counts, bySport, pairs }));
console.log(JSON.stringify(counts), `wallet-sport pairs with 2+ bets: ${pairs.length} of ${agg.size}`);
