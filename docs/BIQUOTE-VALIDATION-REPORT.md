# Biquote Live Market-Data Validation

**Validation date:** 2026-12-04  
**Scope:** Read-only technical test of Biquote EURUSD and GBPUSD data for the public EconomicLab project. No changes were made to production, DNS, Netlify, the staging Worker, frontend code, databases, or the authenticated application.

## Executive result

The documented SignalR feed was reachable, returned bid/ask/mid snapshots, and delivered ticks for both symbols during a 30-minute test. Two 15-minute connections completed without an unexpected disconnect. After a deliberate reconnect, the test retrieved new snapshots and confirmed both subscriptions again.

The observed data does **not** support a claim of one-second updates or consistent sub-second freshness:

- EURUSD received about **0.44 ticks/second** and GBPUSD about **0.33 ticks/second** across this limited sample.
- Receipt gaps were bursty. The 95th-percentile gaps were about **10.3 seconds** for EURUSD and **13.1 seconds** for GBPUSD; the largest observed gaps were about **44.0 seconds** and **38.8 seconds**.
- Provider timestamps had **one-second precision**. Measured local receipt minus provider timestamp had a median near 0.9 seconds, but a 95th percentile of 6.3–9.3 seconds and maxima above 54 seconds. This is not a pure network-latency measurement.
- One-second OHLC can be calculated from observed mid-price ticks in memory, but most seconds in the observed windows had no tick. This yields sparse observed-tick bars, not a continuous one-second candle series.
- SignalR tick messages and `GetLatestTick` snapshots did not include market-state fields. A separate REST snapshot reported `marketState: open`, `stale: false`, and a one-second quote age for both symbols during the open-market check. Closed-market behavior was not tested.

**Recommendation:** Biquote is technically usable for a controlled, low-volume **snapshot display** if the UI clearly labels quotes as indicative and displays provider freshness. Do not describe this feed as consistently real-time or suitable for one-second charts. Before any public display, confirm upstream rights and expected concurrent-user capacity with Biquote. Do not use it as the future AI data foundation or expose it through an EconomicLab public raw-data API. Investigate commercially licensed providers in parallel.

## Test method and boundaries

- Reviewed the current [Biquote SignalR documentation](https://biquote.io/docs/) and [Terms of Use](https://biquote.io/terms.html). The terms page said it was last updated 2026-09-30.
- Used Node.js 24.19.0’s built-in WebSocket support and the documented SignalR JSON protocol. A negotiate request advertised WebSockets, Server-Sent Events, and Long Polling; the WebSocket transport was used.
- Opened one connection, completed the SignalR handshake, called `GetLatestTick` for both symbols, subscribed to both, and checked `GetSubscriptions`.
- Kept tick data in process memory only. Printed and retained aggregate counts/statistics, not raw quote values or payloads. No raw-feed archive, file, database, public relay, model input, or training data was created.
- Ran two approximately 15-minute connections. The first was closed deliberately; a fresh connection was negotiated and both symbols were subscribed again. A 15-second SignalR ping was sent during each connection.
- Ran a separate 60-second follow-up to verify that the native SignalR `mid` field was numeric and consistent with bid/ask, without printing quote values.
- Made one current REST snapshot request per symbol with `allowStale=false` to inspect quote freshness and market-state metadata. Only metadata and field presence are included below.
- Did **not** route the test through the staging Worker. It has no Biquote adapter, and adding or deploying a public relay would conflict with the explicit restriction not to expose Biquote raw data. Direct single-client access was the narrower read-only test.
- Did not test other provider clients, simulate an actual outage, or test market closures.

### Test window

| Connection | UTC window | Duration | EURUSD ticks in 15-minute sample | GBPUSD ticks in 15-minute sample | Result |
| --- | --- | ---: | ---: | ---: | --- |
| Initial | 2026-12-03 23:39:29–23:54:30 | 903.2 s | 268 | 204 | Handshake and subscriptions succeeded; no unexpected close. |
| Deliberate reconnect | 2026-12-03 23:54:34–2026-12-04 00:09:35 | 902.7 s | 529 | 387 | New handshake, latest snapshots and subscriptions succeeded; no unexpected close. |

The total-event figures below include two additional events per symbol received during connection setup outside the 15-minute sample windows; the table reports only events received inside each window.

This was one short overnight FX window around the UTC date boundary, corresponding to late Thursday in New York and early Friday in Asia. It was **not** a multi-day test and did not cover separate London, New York and Asian sessions. The gap between the two connections was deliberate, not a provider failure.

## Measured results

### Connection and reconnect

- The negotiate endpoint returned HTTP 200 in the initial check and both test connections completed the SignalR handshake.
- Both connection sessions stayed open for approximately 15 minutes. They ended with planned close code `1000`; no spontaneous close or protocol error was recorded.
- `GetLatestTick` returned objects for both pairs before and after reconnect. The objects included `bid`, `ask`, `mid`, `timestamp`, and `source`.
- `GetSubscriptions` returned EURUSD and GBPUSD after each subscription, including after reconnect. Both feeds then delivered ticks during the second window.
- Reconnect restoration is therefore **demonstrated for a fresh connection followed by explicit resubscription**. The test does not show that SignalR automatically restores subscriptions; Biquote documentation says subscriptions do not survive a reconnect.
- No long-duration availability guarantee can be inferred from two 15-minute connections.

### Update frequency and delivery gaps

The following values cover the approximately 30-minute connected sample. Inter-arrival statistics use consecutive arrivals, including bursty delivery. The provider-event timestamp is only precise to whole seconds in this sample.

| Metric | EURUSD | GBPUSD |
| --- | ---: | ---: |
| Total received events | 799 | 593 |
| Average observed events per second | 0.44 | 0.33 |
| Local receipt inter-arrival median | 165 ms | 1,476 ms |
| Local receipt inter-arrival p95 | 10,303 ms | 13,085 ms |
| Maximum local receipt inter-arrival gap | 44,038 ms | 38,800 ms |
| Provider event-time gap median | 0 ms | 2,000 ms |
| Provider event-time gap p95 | 10,000 ms | 12,000 ms |
| Maximum provider event-time gap | 44,000 ms | 39,000 ms |
| Out-of-order provider timestamps observed | 0 | 0 |

The 165 ms EURUSD receipt-gap median reflects bursts; it does not mean the feed updates every 165 ms. The high p95 and maximum gaps are more relevant to a continuously updating interface. Repeated identical whole-second event timestamps also prevent precise ordering of multiple ticks within the same second.

### Provider event time versus local receipt time

“Receipt minus event time” is calculated from the provider’s `timestamp` and the local machine’s receipt clock. No independent clock-offset/NTP calibration was performed. Provider timestamps had no fractional-second component, and the underlying source-generation delay is unknown; therefore these values are approximate **event-age observations**, not isolated network latency.

| Metric | EURUSD | GBPUSD |
| --- | ---: | ---: |
| Events with parseable provider timestamp | 799 / 799 | 593 / 593 |
| Median local receipt minus provider timestamp | 922 ms | 900 ms |
| p95 local receipt minus provider timestamp | 6,313 ms | 9,314 ms |
| Maximum local receipt minus provider timestamp | 54,326 ms | 55,325 ms |

The maxima indicate that some delivered records were already tens of seconds older than local receipt time. The test cannot distinguish upstream source delay, server batching, transport delay, or clock offset as the cause.

### Bid, ask, mid and source quality

| Check | EURUSD | GBPUSD |
| --- | ---: | ---: |
| Events with positive bid, ask and mid | 799 / 799 | 593 / 593 |
| Crossed bid/ask events | 0 | 0 |
| Mid outside bid/ask | 0 | 0 |
| Median observed spread | 0.5 pips | 0.5 pips |
| p95 observed spread | 0.5 pips | 0.5 pips |
| Maximum observed spread | 0.5 pips | 0.9 pips |

The provider-reported source field was `ScoreCM.com` for EURUSD and `Broker 1` for GBPUSD throughout this sample. That difference is material: Biquote is aggregating indicative third-party sources, not presenting a single consolidated FX tape. Zero invalid/crossed quotes in this sample does not establish accuracy or execution quality.

A separate 60-second follow-up received 47 ticks for each symbol. All 47 per symbol had finite bid, ask and provider-supplied mid values; no quote was crossed, no mid fell outside bid/ask, and the reported mid matched the arithmetic bid/ask midpoint to floating-point precision. This is a consistency check, not an independent verification against an executable market.

### Market state and stale quotes

- The SignalR tick messages and `GetLatestTick` results did not contain a market-state or stale-status field.
- A separate REST snapshot for each symbol returned HTTP 200 with `marketState: open`, `stale: false`, and `quoteAgeSeconds: 1` during the open-market check.
- This was consistent with the broad FX schedule at the time, but no independent venue/source status was available to verify the provider label.
- No market closure occurred during the test. Consequently, whether the feed returns stale last-known quotes at weekend/holiday close, how quickly the stale flag changes, and whether `allowStale=false` reliably rejects closed-market values remain **unverified**.
- Biquote’s documentation and terms say closed markets may return last-known prices unless `allowStale=false`; that is a vendor statement, not a result observed in this test.

### One-second OHLC and missing ticks

For feasibility testing only, the in-memory process bucketed observed ticks by provider timestamp second and used mid as the price basis. It checked the OHLC bounds (`high >= open/close`, `low <= open/close`, `high >= low`). No bars or ticks were written to storage.

| Result | EURUSD | GBPUSD |
| --- | ---: | ---: |
| One-second buckets with at least one observed tick | 394 | 542 |
| Buckets containing multiple ticks | 378 | 38 |
| Empty seconds inside first-to-last provider-time span | 1,411 | 1,272 |
| Constructed-bar OHLC bound checks passed | 394 / 394 | 542 / 542 |

Thus, one-second OHLC is **computationally constructible from received mid ticks**, but most seconds in the observed spans were empty. A faithful chart must leave those gaps visible; filling them with repeated prices would fabricate candles. Since timestamps are only second-resolution and no sequence number was present, the true within-second tick order and precise open/close are not guaranteed when multiple updates share a second. These bars were not compared with provider-issued one-second bars because Biquote does not document a one-second candle interval.

## Vendor claims versus measured findings

| Topic | Biquote documentation / terms | This test |
| --- | --- | --- |
| Tick delivery | `ReceiveTick` fires when subscribed symbols receive updates; no fixed per-symbol interval is promised. | Received approximately 0.44 EURUSD and 0.33 GBPUSD events/second on average, with p95 receipt gaps over 10 seconds and maxima near 39–44 seconds. |
| SignalR limits | Stream currently not metered; terms may change. | One two-symbol connection at a time worked. Concurrent connection capacity and public-site scale were not tested. |
| Candles | Provider OHLC intervals are 1m–1d; candle values use mid. | Locally constructed sparse one-second bars passed basic OHLC bounds, but were not continuous or provider-validated. |
| Staleness | Closed markets can return last-known data; `allowStale=false` can reject old data. | Current open-market REST snapshots were not stale. Closure behavior was not observed. |
| Commercial use | Posted terms permit display in commercial products, including to paying users, subject to rights Biquote can grant. | No licensing determination beyond the posted terms; no test data was publicly displayed. |
| Raw redistribution | Terms prohibit exposing raw quotes/OHLC through an EconomicLab public API or redistributing the feed. | No relay, public endpoint, fan-out, archive or downstream use was created. |
| Reliability | Free service has no SLA and can change or be suspended without notice. | Two 15-minute sessions had no unexpected disconnect; this is too small a sample to establish reliability. |

## Technical and licensing limitations

1. **No production-grade cadence demonstrated.** The feed was event-driven and bursty. The measured p95 and maximum gaps are incompatible with promises of one-second updates.
2. **Timestamp precision is coarse.** Whole-second provider timestamps cannot reliably order ticks within the same second or precisely establish transport latency.
3. **Market status is not in the live tick shape.** REST can report a market state and staleness snapshot, but alignment between REST and stream, and behavior during market closure, were not tested.
4. **No sequence/replay behavior was demonstrated.** A fresh connection can be resubscribed and `GetLatestTick` called, but the test did not establish recovery of missed ticks or gap-free historical continuity.
5. **Source differs by symbol.** EURUSD and GBPUSD reported different source labels. Source aggregation and any changes over time must be represented in provenance.
6. **No high-concurrency or SLA assurance.** The provider publishes no uptime SLA, maximum concurrent socket count, or guaranteed unlimited public audience. Terms allow throttling and changes.
7. **Display is not redistribution.** Current terms permit commercial product display but explicitly prohibit raw-feed exposure through EconomicLab’s public API. The provider says upstream third-party terms may further limit its grant.
8. **No AI use was performed.** The restriction against AI training and downstream redistribution was followed. Any future AI use is outside this validation and would require separate user approval and a licensing review first.

## Suitability and recommendation

### Temporary public display

**Conditionally suitable for a limited temporary snapshot display, not for a “real-time” or one-second chart claim.** The published terms currently permit commercial display, including to paying users, but this test found material delivery gaps and did not assess concurrent traffic. A launch would require:

- Clear “indicative data” attribution and provider/source disclosure.
- Visible provider event time, stale/open/closed/unavailable state, and no implication that these are executable prices.
- A conservative refresh/display policy that does not conceal long gaps.
- Written confirmation from Biquote that the intended audience/concurrency and any proposed display implementation are covered, plus confirmation of relevant upstream rights.
- A rollback path to the existing Twelve Data behavior; do not replace it as part of this validation.

### Future AI data infrastructure

**Not suitable as the sole or authoritative foundation.** No Biquote data should be used for AI in this validation. Any separate future internal experiment would require explicit user approval and licensing review first. The sampled timestamps, bursty gaps, changing upstream source labels, lack of demonstrated replay, limited OHLC history and no SLA make it inadequate as the only input to a professional AI or backtesting platform. The raw redistribution restriction also conflicts with the future Data API objective.

### Next direction

**Do not proceed to a public Biquote integration yet. Investigate commercially licensed alternatives in parallel and request written Biquote clarification for any limited display pilot.** If the immediate product requirement accepts clearly labeled, intermittent indicative snapshots, a separately approved, low-volume temporary display pilot could be reconsidered after rights and concurrency are confirmed. If the requirement is dependable live pricing, continuous candles, AI history, or paid API distribution, wait for a commercially licensed provider and validate that provider against the same measurements.

## Repository and infrastructure status

- No application source, configuration, staging Worker, DNS, Netlify setting, database, or secret was changed.
- No packages were installed, and no deployment, commit, or push was made.
- The only file created for this task is this report.
- Pre-existing uncommitted Stage 3 changes remain preserved.
- `app.economiclab.co.za` and its data/authentication infrastructure were not accessed or modified.

## Sources

- [Biquote SignalR, quote and OHLC documentation](https://biquote.io/docs/)
- [Biquote Terms of Use](https://biquote.io/terms.html)
- [Cloudflare Workers WebSockets documentation](https://developers.cloudflare.com/workers/runtime-apis/websockets/)
