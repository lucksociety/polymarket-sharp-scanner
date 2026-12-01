# Sports scanner: candidates and watched positions

> **Transport repair (1 Dec 2026; policy unchanged).** Wallet and observation jobs share a Durable Object API admission queue: at most one Polymarket Data API request per second, with a shared cooldown taken from `Retry-After` on 429/503 responses. Each request has at most three paced attempts and live-wallet waits remain bounded by the original scan deadline. Gamma and final CLOB books use their existing paths. This stops independent wallet jobs from retrying into the same server cooldown. Public health reports completed/incomplete status, wallet and position counts, and the reason a timed scan posted nothing. No roster, ranking, freshness, price, card-count or bettor eligibility thresholds change.

> **Policy `timely-cards-v3` (30 Nov 2026), held through 21 Dec 2026.** Keep the roster and qualification thresholds fixed for three weeks of forward evaluation. This includes the 12 probation bettors merged in PR #7, with no further recruiting. Daily statistical record updates and operational repairs continue; they do not rewrite a card's frozen policy or history.
>
> Unproven bettors require a measured sport-specific long-run win rate of at least 60%; proven bettors retain the existing evidence requirements. High/Solid trust is still required. Both ranked watchlist and model-qualified cards show the bettor's win rate and average entry price in that sport. All ranked cards require a filled executable quote fetched within 30 seconds, including modeled fees and depth, no more than 2¢ above the bettor's average entry. Alerts additionally require a verified net buy in the last 30 minutes, worth at least the larger of $25 and 5% of the open entry cost, and an all-in price no more than 2¢ above that latest buy. Missing activity, future timestamps, sells, tiny additions, unknown prices and partial scans do not promote cards.
>
> A single SQLite Durable Object atomically reserves at most two cards per bettor per Eastern calendar day across slash commands, dashboard scans and automatic alerts. Reservations are idempotent by run and asset. Existing posted cards seed the day's counter; only cards retained after Discord length trimming reserve slots. A failed or ambiguous delivery conservatively consumes its reservation; non-idempotent Discord webhook POSTs have no automatic retry. Final books are fetched directly in durable steps, with no KV result-cache delay, for at most ten displayed assets. Alerts also check prior reservations/posts for the same wallet and asset for 14 days. The object retains the publication ledger so concurrent KV append operations cannot lose posted cards from the scorecard.
>
> Worker batches use per-instance admission results, retry transient creation failures, freeze the retry roster for durable replay, and split batches at 100 jobs. Worker Cron runs the alert Workflow every 15 minutes directly; GitHub's watcher is manual fallback only. Public `/alert` remains rate limited; the internal timer is not subject to its 16-per-day budget. `/health` exposes timer queue/completion timestamps and lateness. Daily scorecard refresh and the Monday post remain at 13:23 UTC.
>
> `/scorecard` now includes closing-price coverage and CLV by policy, even for started games still awaiting results. A valid closing bucket must finish strictly before the frozen scheduled start, within 15 minutes of it. Net CLV compares this probability with the published executable all-in entry; raw CLV excludes entry fees. Older raw execution prices are recovered only from matching immutable paper journals; missing values remain unknown. Indicative prices, missing buckets, void results and post-start data are excluded from CLV averages. Report coverage alongside the average; a small or incomplete sample cannot establish profitability. Nov 24 cards and older policies retain their own cohorts.

> **Policy `sharp-sport-v2` (24 Nov 2026).** Bettors are listed sport by sport and each edge is marked down for luck (see the root README). A bet earns credit only inside a sport the bettor is listed in, must be at least their usual size, and is posted only when rated High or Solid; Lean bets are held back. The scorecard reports cards chosen under these rules separately from earlier ones (`byRules`) and adds results by bettor (`byBettor`).
>
> **Policy `sharp-trust-v1` (17 Nov 2026).** Bet size is no longer a gate. Any real bet from a ranked bettor is scored for trust (see the root README) and cards are ordered by that score. Ledger rows carry the trust rating and estimated win chance; the scorecard reports results by rating.
>
> **Policy `sharp-size-v2` (17 Nov 2026).** Adds two filters for ranked bettors: no card in a sport where the bettor is behind price over 20+ bets, and no card when the price is more than 6¢ above the bettor's entry. Alert-triggered posts are journalled with source `alert`. A compact ledger (`ledger/v1/<month>`) and daily scorecard (`scorecard/v1/latest`) are derived from posted cards.
>
> **Policy `sharp-size-v1` (16 Nov 2026).** The default scan now uses the daily bettor leaderboard instead of the fixed 75-wallet roster, and the watched section is ranked by bet size relative to the bettor's usual bet (minimum 2×) instead of open-book concentration. Journal entries carry `sizeMultiple` and the bettor's leaderboard record. Results under this policy must be evaluated separately from `sport-price-v1`. The model-qualified candidate rules below are unchanged.

The default `/polysharp` scan uses all 75 roster wallets. It produces two separate sections:

- **Qualified model candidates · paper testing:** only entries passing the history, current-price, buying and exposure gates. There can be zero candidates. This is not a claim of demonstrated forward profitability.
- **Watched positions · not recommendations:** a maximum of one position per game, ranked by concentration in the wallet's remaining open entry cost. A large percentage alone cannot qualify a bet.

Both sections show prices and link the dashboard. The existing command options remain compatible; default output is up to ten games rather than a forced list of ten recommendations. The updated registration definition also permits an explicit limit from 1 to 10; existing Discord registrations may retain their old 1–5 option range until re-registered. The default of ten does not depend on re-registration.

## Qualification policy `sport-price-v1`

Existing sport-specific historical requirements remain: at least 100 prior games over at least 90 days, positive modeled fixed-stake P&L and average closing-price advantage, and profit remaining after removing the largest winning game. The Polymarket-only probability model additionally requires 100 prior games within 10 cents of the executable price and subtracts a Wilson uncertainty margin and buffer. These are observational historical estimates, not independently verified fair odds.

Additional default gates:

- At least 20 settled observations in the same sport within the preceding 30 days, with positive recent P&L.
- Positive net buying within 120 minutes, worth at least the greater of $500 or 5% of the remaining position entry cost. This prevents a tiny top-up from refreshing an old large holding.
- The best available ask cannot be over 2 cents above the latest observed buy price. Liquidity, spread, fee parameters, full stake depth, conservative modeled edge and quote freshness are checked separately.
- At least two materially exposed, historically qualified supporting wallets. Known linked wallets are collapsed; unknown common ownership remains a limitation. Material visible opposition in the same market blocks a candidate, even if that opposing wallet is unverified.
- Complete roster scan; fresh position snapshot; upcoming game; one candidate per game, including alternate markets and `-more-markets` variants.

The full roster remains watched. No wallet is removed solely because of a few losses. The more-markets grouping is a practical correlation control, not a guarantee that every underlying matchup or linked bet is recognized.

## History completeness

Historical first-buy entries are hypothetical $100 holds at observed trader prices with an explicit assumed fee curve. They do not reproduce followers' executable fills, actual wallet P&L, order timing or hedges elsewhere. History now carries a `ready` flag. Missing API cohorts, missing market metadata, failed resolution requests, or selectively missing closing-price records prevent that cohort from qualifying. Old caches are invalidated by the `history-v6` prefix. Only complete caches less than 24 hours old can qualify. Missing histories warm in the background; they do not produce fallback candidates while unavailable.

## Permanent private paper log

Before a result is posted, the Workflow writes an application-level append-only record in its existing private KV binding:

- `signals/v1/YYYY-MM-DD/<run-id>`: exact rendered payload, policy, settings, scan completeness, wallet/sport/market/side, indicative mark, consumed executable order-book levels, fee/depth calculation, qualification or rejection reasons, and references to immutable historical evidence.
- The same key plus `/publication`: delivery receipt, message ID when available, timestamp and whether observation jobs were queued. A prepared record without a receipt is not counted as a published signal.
- `evidence/v1/<wallet>/<built-at>`: immutable historical model inputs used by the qualification step, separate from expiring working caches.
- `closes/v1/<asset>/<scheduled-start-ms>`: a strictly pregame price bucket, where available. Closing is evaluated at the scheduled game time frozen in the signal; reschedules require separate review.
- `settlements/v1/<condition>`: independently observed resolution and outcome payouts. Pending or unavailable results remain unknown; they are not losses.

No interaction token, bot token or channel webhook is saved in the signal record. There is no public journal endpoint. Existing historical Discord posts cannot supply missing executable quotes and are not inserted into the forward paper cohort. Entries, evidence and observations have no expiry; transient scan caches still expire normally.

Closing observations and settlement checks run as background Workflow jobs. Settlement checks retry up to eight days. Retries fetch fresh resolution observations instead of replaying a cached pending response. Missing data remains explicitly unknown. No real orders are placed.

## Read-only audit

A local export can be summarized with:

```sh
node cloudflare/audit.mjs private-journal-export.json
```

For a private remote export, supply `CLOUDFLARE_API_TOKEN` (or `CLOUDFLARE_OAUTH_TOKEN`), `CLOUDFLARE_ACCOUNT_ID` and `POLYSHARP_KV_ID` through the environment, then run:

```sh
node cloudflare/audit.mjs --remote /private/tmp/polysharp-journal.json
```

The command performs reads only. It reports the first published executable observation per policy and game, with candidate and watchlist baselines kept separate. Unpublished, incomplete, stale, retrospective or unpriced observations do not become qualified paper returns. Results include ROI, closing coverage and breakdowns by wallet and sport. Quote-based paper returns are still not actual fills or a guarantee of future profits.

Do not tune a policy on a period and describe performance in that same period as independent validation. Freeze a new policy version when material qualification rules change and evaluate it on later signals. Early small samples should remain inconclusive.
