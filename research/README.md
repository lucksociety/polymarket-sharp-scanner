# Finding bettors: the census

`.github/workflows/census.yml` (monthly, or run by hand) looks for bettors worth adding to the scanner. It changes nothing in the
scanner by itself; it writes findings to `data/census.json` and `data/census-copy-price.json`.

1. **`census.mjs`** lists every finished moneyline market with $5,000+ traded (Gamma `/markets`) and reads every wallet's position in
   it (Data API `/v2/positions?condition=`, both the default and `CLOSED` status). It keeps each wallet's largest bet per game that was
   first entered 2+ hours before the start and cost $20+. Six 30-day slices run side by side and write additive totals.
2. **`census-merge.mjs`** adds the slices up, scores each wallet in each sport and shortlists active records that stand out.
3. **`copy-price.mjs`** re-reads the shortlisted wallets' own trades (the same method as the daily leaderboard), and for those still
   ahead re-prices every early bet at the market price 30 minutes after they bought and at the last price before the game.

## Reading the findings
- The position data is good for finding candidates and poor for judging them: totals differ from the trade-based record, sometimes a
  lot. Only the figures in `census-copy-price.json` (from trades) count.
- A bettor is worth adding when, on 25+ early bets, they are 2.4+ standard errors ahead at the price 30 minutes later, the price has
  not risen more than 3¢ by then, and their average price is under 90¢.
- Thousands of records are screened, so several will pass by luck. New picks go on the roster **and** in `PROBATION`
  (`cloudflare/roster.mjs`): scanned and listed, never "proven" until their record since listing earns it.
- Bettors whose edge disappears at the later price go in `UNCOPYABLE`.

## Pitfall found on 29 Nov 2026
Redeeming a winning bet leaves an empty row on the other outcome of the same market. Treating that as "bet both sides" drops every
redeemed winner and makes every active bettor look like a heavy loser. Only rows with real cost count as a side.
