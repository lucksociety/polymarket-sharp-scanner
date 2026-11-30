// Merge the census slices, apply the luck check, and write the shortlist for the copy-price check.
import fs from 'node:fs';
import { upperTail, discoveries, skillPrior, shrink } from '../scripts/leaderboard-stats.mjs';
import { CORE, UNCOPYABLE } from '../cloudflare/roster.mjs';
const files = fs.readdirSync('out').filter((f) => /^census-\d+\.json$/.test(f)), agg = new Map(), counts = {}, bySport = {}; let now = 0;
for (const f of files) { const j = JSON.parse(fs.readFileSync('out/' + f, 'utf8')); now = Math.max(now, Date.parse(j.generatedAt));
  for (const [k, v] of Object.entries(j.counts)) counts[k] = (counts[k] || 0) + v; for (const [k, v] of Object.entries(j.bySport)) bySport[k] = (bySport[k] || 0) + v;
  for (const [id, n, w, d, d2, p, c, roi, first, last, name] of j.pairs) { const a = agg.get(id) || { n: 0, w: 0, d: 0, d2: 0, p: 0, c: 0, roi: 0, first: Infinity, last: 0, name: '' }; a.n += n; a.w += w; a.d += d; a.d2 += d2; a.p += p; a.c += c; a.roi += roi; a.first = Math.min(a.first, first); a.last = Math.max(a.last, last); a.name ||= name; agg.set(id, a); } }
const roster = new Set(CORE.map((t) => t.wallet.toLowerCase())), r4 = (x) => +x.toFixed(4);
const rows = [...agg.entries()].filter(([, a]) => a.n >= 30).map(([id, a]) => { const [wallet, sport] = id.split('|'), edge = a.d / a.n, price = a.p / a.n, sd = Math.sqrt(Math.max(0, (a.d2 - a.n * edge * edge) / (a.n - 1)));
  const pp = Math.min(0.98, Math.max(0.02, price)), se = Math.max(sd / Math.sqrt(a.n), 0.7 * Math.sqrt(pp * (1 - pp) / a.n));       // floor: a run of identical results is not certainty
  return { wallet, sport, name: a.name || wallet.slice(0, 6) + '…' + wallet.slice(-4), games: a.n, wins: a.w, winRate: r4(a.w / a.n), avgPrice: r4(price), edge: r4(edge), se: r4(se), z: +(edge / se).toFixed(2), roi: r4(a.roi / a.n), usualBet: Math.round(a.c / a.n), spanDays: Math.round((a.last - a.first) / 864e5), lastGameAt: a.last, active: now - a.last <= 21 * 864e5, onRoster: roster.has(wallet), blocked: UNCOPYABLE.has(wallet) }; });
const found = discoveries(rows.map((r) => upperTail(r.z)), 0.2); rows.forEach((r, i) => { r.proven = found[i]; });
const prior = skillPrior(rows); for (const r of rows) r.adj = r4(shrink(r.edge, r.se, prior).adj);
const tail = (c) => rows.filter((r) => r.z > c).length, sportsOf = (rs) => rs.reduce((m, r) => { m[r.sport] = (m[r.sport] || 0) + 1; return m; }, {});
const good = rows.filter((r) => r.z >= (+process.env.TARGET_Z || 1.5) && r.avgPrice < 0.9 && r.active && !r.blocked && r.spanDays >= 21).sort((a, b) => b.z - a.z);
const targets = good.slice(0, +process.env.MAX_TARGETS || 250).map((r) => ({ wallet: r.wallet, name: r.name, sport: r.sport, group: 'target' }));
const controls = rows.filter((r) => Math.abs(r.z) < 0.3 && r.games >= 60 && r.active).sort((a, b) => (a.wallet < b.wallet ? -1 : 1)).slice(0, 25).map((r) => ({ wallet: r.wallet, name: r.name, sport: r.sport, group: 'control' }));
fs.mkdirSync('data', { recursive: true });
fs.writeFileSync('data/census-targets.json', JSON.stringify([...targets, ...controls]));
const summary = { generatedAt: new Date(now).toISOString(), slices: files.length, counts, marketsBySport: bySport, walletSportPairs: agg.size, records30: rows.length, wallets30: new Set(rows.map((r) => r.wallet)).size, recordsBySport: sportsOf(rows),
  luck: { averageEdge: r4(prior.mu), skillSpread: r4(Math.sqrt(prior.tau2)), over2: [tail(2), +(rows.length * upperTail(2)).toFixed(1)], over3: [tail(3), +(rows.length * upperTail(3)).toFixed(1)], over4: [tail(4), +(rows.length * upperTail(4)).toFixed(1)], under3: rows.filter((r) => r.z < -3).length, proven: rows.filter((r) => r.proven).length },
  provenBySport: sportsOf(rows.filter((r) => r.proven)), shortlist: good.length, shortlistBySport: sportsOf(good), shortlistNew: good.filter((r) => !r.onRoster).length };
fs.writeFileSync('data/census.json', JSON.stringify({ ...summary, top: rows.filter((r) => r.z >= 1.5 || r.onRoster).sort((a, b) => b.z - a.z).slice(0, 3000) }));
console.log('CENSUS', JSON.stringify(summary));
for (const r of good.slice(0, 40)) console.log(`  ${r.name.padEnd(24)} ${r.sport.padEnd(18)} ${r.wins}-${r.games - r.wins} win ${(100 * r.winRate).toFixed(0)}% at ${(100 * r.avgPrice).toFixed(0)}¢ edge +${(100 * r.edge).toFixed(1)} z ${r.z} usual $${r.usualBet}${r.proven ? ' PROVEN' : ''}${r.onRoster ? ' (on roster)' : ''}`);
