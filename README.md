# Clean Pump 6H Paper Trading Entry

[![make.fun](https://make.fun/badge/u-luna-dev-clean-pump-fun-6h-paper-trading-02211280.svg)](https://make.fun/bounty/u-luna-dev-clean-pump-fun-6h-paper-trading-02211280?utm_source=github&utm_medium=readme&utm_campaign=u-luna-dev-clean-pump-fun-6h-paper-trading-02211280)
[![make.fun rank](https://make.fun/badge/u-luna-dev-clean-pump-fun-6h-paper-trading-02211280/cafor01/clean-pump-6h-paper-dec24/rank.svg)](https://make.fun/bounty/u-luna-dev-clean-pump-fun-6h-paper-trading-02211280?utm_source=github&utm_medium=readme&utm_campaign=u-luna-dev-clean-pump-fun-6h-paper-trading-02211280)
[![make.fun reward](https://make.fun/badge/u-luna-dev-clean-pump-fun-6h-paper-trading-02211280/cafor01/clean-pump-6h-paper-dec24/reward.svg)](https://make.fun/bounty/u-luna-dev-clean-pump-fun-6h-paper-trading-02211280?utm_source=github&utm_medium=readme&utm_campaign=u-luna-dev-clean-pump-fun-6h-paper-trading-02211280)

A deterministic, local-only entry for the **Clean Pump.fun 6H Paper Trading Benchmark (Dec 24)**
(`u-luna-dev-clean-pump-fun-6h-paper-trading-02211280`, scored by net PnL in SOL on a future 6-hour
pump.fun bonding-curve replay, 10 SOL paper capital).

This repository contains the entry code, the required verbatim copy of the SDK shim
(`vendor/makefun-bot.ts`), the MIT license, and this README. No network, no secrets, no clock or
randomness are used by the bot; every decision is a pure function of the protocol messages.

> This README states the development-window numbers only. It claims no score and no rank.

## What the entry is

- `main.ts` - the strategy, speaking `agent-fun/replay/v2` through `runBot` from `vendor/makefun-bot.ts`.
- `vendor/makefun-bot.ts` - byte-identical copy of `kit/sdk/ts/makefun-bot.ts` (required by the layout).
- `LICENSE` - MIT, with `SPDX-License-Identifier: MIT`.

## Strategy

Fresh pump.fun curves mostly bleed toward zero, and a round trip costs about 2.5% curve fees
(95 + 30 bps each way) plus base/priority lamports, so the entry is deliberately **selective and
capital-preserving**:

1. **Conviction entries (rare, gated).** A coin is eligible only when its real SOL reserve is
   mature enough for the per-order size cap to allow a real position (`>= 40 SOL`, capped below
   `82 SOL`), it has enough recorded trades, it is young but not brand new (age in slots within
   `[20, 250]`), and recent flow shows real accumulation: at least `25` distinct buyers and a
   buy/total flow ratio of at least `0.95` over the last `60` slots, with non-parabolic price
   strength (`+2% .. +30%` over 12 slots). First buy is `0.03 SOL`, capped by the protocol's
   `100 bps of real reserve` rule and by a `0.055 SOL` per-coin cap. Only +1 add-on of `0.02 SOL`
   is allowed, and only while the position is up `6%..40%` and the signal still holds.
2. **Risk management on every position.** Hard stop `-14%`, trailing stop `-11%` from peak once the
   position is up `4%`, take profit `+15%`, time stop `60` slots, plus an equity drawdown breaker
   at `-8%` of starting capital that freezes new buys. At most `5` open positions (protocol cap) and
   at most `0.30 SOL` total deployed exposure.
3. **Cheap guardrail probes.** The competition requires a round trip of at least `0.01 SOL` on at
   least `20` distinct coins. A probe program buys `0.011 SOL` on the least-bad mature coins not
   yet used (real reserve `>= 8 SOL`, age `>= 60` slots, at least `12` trades), pacing probes across
   the window (one every `600 s` of event time, up to 28 openings, at most 2 open at once), and
   exits on the first opportunity after the fill. That spends only the unavoidable round-trip cost
   and keeps the >=20-coin guardrail satisfied even when the conviction signal is quiet.

All protocol limits are respected: buys are capped at `99%` of `state.maxBuyLamports` (the
`100 bps of real reserve` cap) so orders pass the size check; at most `16` orders per batch; no
shorts or leverage; wider `max_slippage_bps` on exits so latency does not reject closes.

## How to run

From the kit directory (the entry is a repository directory):

```sh
cp -r /path/to/entry ./entry          # or use this repository as --bot directly
node kit/cli/makefun.mjs grade-local --kit kit --bot entry --driver process
```

The entry runs on Node 22.18+ (the grader uses Node 22.23.4) as `node /bot/main.ts`. Under
`--driver process` there is no sandbox isolation; Docker was not available in the build
environment, so all validation numbers below were produced with `--driver process`.

Validation artifacts produced during the build (kept outside `entry/` in `work/`):
official grade JSON, an 8-copy `--stress` run, a local fee-multiplier replay for `x2`/`x3`
costs, and a local +/-30% parameter sensitivity sweep. These use the official harness/scorer
where stated; the local replay mirrors `kit/harness/sim/engine.ts` for the cost and sensitivity
checks.

## Validation gates (actual numbers, dev window, `--driver process`)

Dev dataset `src-calib`, 128,058 events, end_slot 464741876, seed `2583884656936076142`,
process driver on this machine's Node v24.22.1 (entry code is Node 22-compatible TypeScript).

| Gate | Result |
| --- | --- |
| Official grade (net PnL) | **`0.010591981` SOL** (return +0.1059%, 90% bootstrap interval -0.007691184 .. `0.032079474` SOL). Beats hold-cash (0 SOL) on dev. |
| Fills / coins / round trips | 66 fills, 33 distinct coins, 33 round trips; 0 rejected, 2 failed txs |
| Win rate / fees | win rate 0.2121; fees 0.011676298 SOL curve + 0.007140000 SOL tx |
| Guardrails | **met**: 33 coins hold a round trip >= 0.01 SOL, over 33 such round trips; max drawdown `0.001067649` (0.107% of capital, well under 50%); 0 rejected orders |
| Concentration | 3 best coins made 77% of gains; net without top 3 = `-0.007513474 SOL` |
| Cost stress (2x fees, official cost-sensitivity replay) | net PnL `-0.008298074 SOL` (degrades ~0.019 SOL, no blow-up; the strategy is near break-even at 2x) |
| Cost stress (3x fees, local replay) | net PnL `-0.026904946 SOL` (local mirror, graceful linear degradation) |
| Stress (`--stress 8`, block surrogates) | median `-0.02` SOL, p10 `-0.03`, p90 `-0.01`; 8 of 8 copies lost money; the dev score is above 8 of 8 copies. **Warning: the positive dev result leans on a few coins in this window and does not generalise to the surrogates.** |
| Drawdown | `0.001067649` on dev (0.107% of 10 SOL), design target <= 8%, hard breaker at 8% in code |
| Parameter sensitivity (+/-30%, local replay) | See table below; all variants keep drawdown <= ~0.5% and no guardrail failures. Some variants turn negative; no knife-edge blow-up. |
| Trade count / min notional / rejects | 66 fills on 33 coins; probe buys 0.011 SOL >= 0.01 SOL minimum; max order well under the 100 bps cap; 0 rejects |

### Parameter sensitivity (+/-30% around chosen values, local replay)

| Parameter | -30% net SOL | base net SOL | +30% net SOL |
| --- | --- | --- | --- |
| minRealSol (40 -> 28 / 52 SOL) | +0.019273 | +0.010592 | -0.003410 |
| minBuyers (25 -> 18 / 32) | +0.010592 | +0.010592 | +0.006443 |
| minBuyRatio (0.95 -> 0.665 / 0.98) | -0.037335 | +0.010592 | +0.004326 |
| minMom (0.02 -> 0.014 / 0.026) | +0.010634 | +0.010592 | +0.010592 |
| takeProfitBps (1500 -> 1050 / 1950) | +0.009406 | +0.010592 | +0.008791 |
| hardStopBps (1400 -> 980 / 1820) | -0.011366 | +0.010592 | +0.010592 |
| trailBps (1100 -> 770 / 1430) | +0.010592 | +0.010592 | +0.010592 |
| timeStopSlots (60 -> 42 / 78) | +0.003691 | +0.010592 | +0.012492 |
| firstLamports (30M -> 21M / 39M) | +0.004769 | +0.010592 | +0.017017 |
| probeIntervalSeconds (600 -> 420 / 780) | +0.012344 | +0.010592 | +0.010174 |

Every variant stayed guardrail-compliant (>= 20 counted coins, drawdown far below the 50% cap,
zero or negligible rejects). The most sensitive knob is the buy-pressure ratio (loosening it to
0.665 adds lower-quality entries and costs ~0.038 SOL), which is why it is kept tight.

### Improvement edit

After the first validated version (`0.010591981` SOL), one genuine improvement was made in a
separate edit: a **flow-reversal exit** was added (exit when recent 60-slot flow turns strongly
sell-dominated, `ratio < 0.35` with at least 8 sells, in addition to the hard stop, trailing
stop, take profit and time stop). On the dev window the exact same action log is produced
(`action_log_sha256 c623e8c4d7b96ba2572cb0616a474b8498aedfad023d7543e049fd0778416fd1`,
net PnL unchanged at `0.010591981` SOL), so the change is behaviour-preserving here while adding
early risk protection when open positions meet a sell wall on other windows.

## Assumptions and honest caveats

- Validation is on the dev window only; PnL is tiny and statistically indistinguishable from zero
  (90% interval crosses zero). The stress surrogates all lost money (~ -0.01 to -0.03 SOL), so the
  positive dev result is **window-specific** and no score or place is claimed.
- The strategy relies on the probe program to satisfy the >=20-coin guardrail. Each probe is
  roughly a `0.011 SOL` round trip paying ~3.3% round-trip cost; across ~33 coins that is the
  ~0.019 SOL total fee bill on dev. Conviction trades contribute roughly +0.030 SOL gross on dev.
- `--driver process` was used because Docker is not available here; the official server grade
  uses the docker sandbox and Node 22.23.4, which changes `result_sha256` only, not the logic.
- Fees are taken from the protocol `hello` message and the SDK; slippage tolerances are wide on
  exits to avoid latency-driven rejections, at the cost of occasional worse fills.
