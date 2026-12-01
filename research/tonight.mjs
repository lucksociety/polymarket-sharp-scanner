// Research: one wallet's final result on one game (all its positions in that event, open, redeemable and closed).
const DATA = 'https://data-api.polymarket.com', GAMMA = 'https://gamma-api.polymarket.com', W = '0x67542c3219b37fd1610aad290676ff91cdbfe3bc', EVENT = 'nfl-car-tb-2026-12-01';
const get = async (u) => { for (let i = 0; ; i++) { let last = ''; try { const r = await fetch(u, { signal: AbortSignal.timeout(40000), headers: { Accept: 'application/json', 'User-Agent': 'LuckSociety-Polysharp/1.0' } }); if (r.ok) return await r.json(); last = 'HTTP ' + r.status; } catch (e) { last = e.message; } if (i >= 6) throw Error(last); await new Promise((r) => setTimeout(r, 4000 * 2 ** Math.min(i, 4))); } };
const e = (await get(`${GAMMA}/events?slug=${EVENT}`))[0];
console.log('RESULT event', e?.title, 'closed', e?.closed, 'score', e?.score, 'period', e?.period, 'ended', e?.ended);
const mk = new Map(); for (const m of e?.markets || []) mk.set(m.conditionId, m);
let tot = 0, cost = 0;
for (const m of e?.markets || []) { const rows = [];
  for (const st of ['', 'CLOSED']) { try { const j = await get(`${DATA}/v2/positions?user=${W}&condition=${m.conditionId}&limit=100${st ? '&status=' + st : ''}`); rows.push(...(j.data || [])); } catch (x) { console.log('RESULT failed', m.slug, x.message); } }
  for (const r of rows) { if (!(r.total_size > 0)) continue; tot += +r.total_pnl || 0; cost += r.total_size * r.avg_price;
    console.log(`RESULT ${m.question} | prices ${m.outcomePrices} closed ${m.closed} | ${r.outcome} | bought ${Math.round(r.total_size)} shares at ${(100 * r.avg_price).toFixed(1)}¢ = $${Math.round(r.total_size * r.avg_price)} | still holds ${Math.round(r.current_size)} worth $${Math.round(r.current_value)} | realized ${Math.round(r.realized_pnl)} | total pnl ${Math.round(r.total_pnl)} | ${r.status} | first ${new Date(r.first_entry_at * 1000).toISOString().slice(5, 16)} last ${new Date(r.last_event_at * 1000).toISOString().slice(5, 16)}`); } }
console.log(`RESULT TOTAL bought $${Math.round(cost)} · profit ${Math.round(tot)}`);
