// Research: who did best on one league's finished games in the last N days? Pre-game bets only, from every wallet's position.
import fs from 'node:fs';
const DATA = 'https://data-api.polymarket.com', GAMMA = 'https://gamma-api.polymarket.com';
const PREFIX = process.env.PREFIX || 'nfl-', DAYS = +process.env.DAYS || 7, now = Date.now(), iso = (t) => new Date(t).toISOString().slice(0, 19) + 'Z';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms)); let requests = 0;
async function get(url, tries = 5) { for (let i = 0; ; i++) { requests++; try { const r = await fetch(url, { signal: AbortSignal.timeout(60000), headers: { Accept: 'application/json' } }); if (r.ok) return await r.json(); if (i >= tries - 1 || (r.status !== 429 && r.status < 500)) throw Error('HTTP ' + r.status); } catch (e) { if (i >= tries - 1 || /HTTP 4(?!29)/.test(e.message)) throw e; } await sleep(1500 * 2 ** i); } }
async function pool(items, n, fn) { let next = 0; await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => { while (next < items.length) { const i = next++; await fn(items[i], i); } })); }
const markets = new Map();
for (const type of ['moneyline', 'spreads', 'totals']) for (let d = DAYS + 1; d > 0; d--) for (let offset = 0; offset < 5000; offset += 100) {
  const page = await get(`${GAMMA}/markets?closed=true&sports_market_types=${type}&volume_num_min=1000&end_date_min=${iso(now - d * 864e5)}&end_date_max=${iso(now - (d - 1) * 864e5)}&limit=100&offset=${offset}`);
  if (!Array.isArray(page) || !page.length) break;
  for (const m of page) { const slug = m.events?.[0]?.slug || m.slug, game = Date.parse(m.gameStartTime); let p = null; try { p = JSON.parse(m.outcomePrices).map(Number); } catch {}
    if (!String(slug).startsWith(PREFIX) || !Number.isFinite(game) || game < now - DAYS * 864e5 || !p) continue; const pay = p[0] === 1 && p[1] === 0 ? [1, 0] : p[0] === 0 && p[1] === 1 ? [0, 1] : null; if (!pay) continue;
    markets.set(m.conditionId, { c: m.conditionId, game, pay, event: String(slug).replace(/-more-markets$/, ''), type, q: m.question || m.slug, vol: m.volumeNum }); }
  if (page.length < 100) break;
}
const games = [...new Set([...markets.values()].map((m) => m.event))].sort();
console.log(`WEEK ${markets.size} finished ${PREFIX} markets in ${games.length} games · ${requests} requests`); console.log('WEEK games', games.join(' '));
const W = new Map(); let positions = 0;
await pool([...markets.values()], 5, async (m) => { const rows = [];
  for (const status of ['', 'CLOSED']) { let cursor = null, pages = 0; do { const j = await get(`${DATA}/v2/positions?condition=${m.c}&limit=1000${status ? '&status=' + status : ''}${cursor ? '&cursor=' + encodeURIComponent(cursor) : ''}`); rows.push(...(j.data || [])); cursor = j.pagination?.next_cursor; pages++; } while (cursor && pages < 200); }
  positions += rows.length;
  const sides = new Map(); for (const r of rows) { if (!(+r.avg_price * +r.total_size >= 5)) continue; const s = sides.get(r.proxy_wallet) || new Set(); s.add(r.outcome_index); sides.set(r.proxy_wallet, s); }
  for (const r of rows) { const price = +r.avg_price, cost = price * +r.total_size, t = r.first_entry_at * 1000;
    if (!(price > 0 && price < 1) || !(cost >= 20) || !(r.outcome_index === 0 || r.outcome_index === 1) || !(t < m.game) || sides.get(r.proxy_wallet)?.size !== 1) continue;
    const w = String(r.proxy_wallet).toLowerCase(), a = W.get(w) || { name: '', bets: [] }; if (r.name) a.name = String(r.name).slice(0, 30);
    a.bets.push({ event: m.event, type: m.type, q: String(m.q).slice(0, 60), out: r.outcome, price, cost, win: m.pay[r.outcome_index], pnl: +r.total_pnl || 0, early: t <= m.game - 2 * 36e5 }); W.set(w, a); } });
const rows = [...W.entries()].map(([wallet, a]) => { const byGame = new Map(); for (const b of a.bets) { const p = byGame.get(b.event); if (!p || p.cost < b.cost) byGame.set(b.event, b); } const main = [...byGame.values()];
  const cost = a.bets.reduce((s, b) => s + b.cost, 0), pnl = a.bets.reduce((s, b) => s + b.pnl, 0), held = a.bets.reduce((s, b) => s + b.cost * (b.win / b.price - 1), 0);
  return { wallet, name: a.name || wallet.slice(0, 6) + '…' + wallet.slice(-4), bets: a.bets.length, wins: a.bets.filter((b) => b.win).length, games: main.length, gameWins: main.filter((b) => b.win).length, cost: Math.round(cost), pnl: Math.round(pnl), heldPnl: Math.round(held), roi: +(held / cost).toFixed(3), avgPrice: +(a.bets.reduce((s, b) => s + b.price, 0) / a.bets.length).toFixed(3), early: a.bets.filter((b) => b.early).length, sample: main.sort((x, y) => y.cost - x.cost).slice(0, 6).map((b) => `${b.win ? 'W' : 'L'} ${b.out} (${b.q}) $${Math.round(b.cost)}@${Math.round(100 * b.price)}`) }; });
fs.mkdirSync('data', { recursive: true }); fs.writeFileSync('data/week.json', JSON.stringify({ generatedAt: new Date(now).toISOString(), prefix: PREFIX, days: DAYS, games, markets: markets.size, positions, wallets: rows.length, rows: rows.filter((r) => r.games >= 3 || Math.abs(r.heldPnl) >= 5000).sort((a, b) => b.heldPnl - a.heldPnl) }));
console.log(`WEEK ${positions} positions · ${rows.length} wallets with a pre-game bet of $20+ · ${requests} requests`);
