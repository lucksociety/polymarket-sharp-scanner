// Research: open NFL positions of chosen wallets on games that have not started yet.
import fs from 'node:fs';
const DATA = 'https://data-api.polymarket.com', GAMMA = 'https://gamma-api.polymarket.com', now = Date.now();
const get = async (u) => { for (let i = 0; ; i++) { let last = ''; try { const r = await fetch(u, { signal: AbortSignal.timeout(40000), headers: { Accept: 'application/json', 'User-Agent': 'LuckSociety-Polysharp/1.0' } }); if (r.ok) return await r.json(); last = 'HTTP ' + r.status + ' retry-after ' + r.headers.get('retry-after') + ' ' + (await r.text()).slice(0, 160); } catch (e) { last = e.message; } if (i >= 6) throw Error(last); await new Promise((r) => setTimeout(r, 4000 * 2 ** Math.min(i, 4))); } };
const wallets = JSON.parse(fs.readFileSync('data/nfl-wallets.json', 'utf8')), found = [], starts = new Map();
for (const w of wallets) { await new Promise((r) => setTimeout(r, 1500)); const rows = []; let cursor = null, pages = 0;
  try { do { const j = await get(`${DATA}/v2/positions?user=${w.wallet}&status=OPEN&limit=1000&filter_type=TOKENS&filter_amount=0&sort_by=CURRENT_VALUE${cursor ? '&cursor=' + encodeURIComponent(cursor) : ''}`); rows.push(...(j.data || [])); cursor = j.pagination?.next_cursor; pages++; } while (cursor && pages < 10); } catch (e) { console.log('TONIGHT failed', w.name, e.message); continue; }
  const nfl = rows.filter((p) => String(p.event_slug || '').startsWith('nfl-') && !p.redeemable && p.current_price > 0.002 && p.current_price < 0.998 && p.current_value >= 1);
  console.log(`TONIGHT ${w.name}: ${rows.length} open positions, ${nfl.length} on NFL games`);
  for (const p of nfl) found.push({ name: w.name, slug: p.event_slug, title: p.title, outcome: p.outcome, cond: p.condition_id, size: p.current_size, avg: p.avg_price, cost: p.entry_cost_usdc, now: p.current_price, value: p.current_value, first: p.first_entry_at, last: p.last_event_at }); }
for (const slug of new Set(found.map((f) => f.slug))) { try { const e = (await get(`${GAMMA}/events?slug=${encodeURIComponent(slug)}`))[0]; for (const m of e?.markets || []) if (m.gameStartTime) starts.set(m.conditionId, Date.parse(m.gameStartTime)); starts.set(slug, Date.parse(e?.startTime || e?.markets?.find((m) => m.gameStartTime)?.gameStartTime)); } catch {} }
const up = found.map((f) => ({ ...f, game: starts.get(f.cond) ?? starts.get(f.slug) })).filter((f) => Number.isFinite(f.game) && f.game > now).sort((a, b) => a.game - b.game || b.cost - a.cost);
console.log('TONIGHT upcoming games', JSON.stringify([...new Set(up.map((f) => f.slug + ' @ ' + new Date(f.game).toISOString()))]));
for (const f of up) console.log(`TONIGHT BET ${f.slug} | ${f.name} | ${f.title} | ${f.outcome} | $${Math.round(f.cost)} at ${(100 * f.avg).toFixed(1)}¢ | now ${(100 * f.now).toFixed(1)}¢ | first ${new Date(f.first * 1000).toISOString().slice(5, 16)} last ${new Date(f.last * 1000).toISOString().slice(5, 16)}`);
// tonight's markets and prices, for context
const ms = await get(`${GAMMA}/markets?closed=false&sports_market_types=moneyline&limit=100&order=gameStartTime&ascending=true&game_start_time_min=${new Date(now).toISOString()}`).catch(() => []);
for (const m of (Array.isArray(ms) ? ms : []).filter((m) => String(m.slug).startsWith('nfl-')).slice(0, 6)) console.log('TONIGHT MARKET', m.slug, m.gameStartTime, m.outcomes, m.outcomePrices, Math.round(m.volumeNum || 0));
