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
(95 + 30 bps each way) plus base/priority lamports, so the entry is deliberately **selective**,
with capital preservation enforced by stops and breakers rather than by tiny sizing:

1. **Conviction entries (rare, gated).** A coin is eligible only when its real SOL reserve is
   mature enough for the per-order size cap to allow a real position (`>= 40 SOL`, capped below
   `82 SOL`), it has enough recorded trades, it is young but not brand new (age in slots within
   `[20, 250]`), and recent flow shows real accumulation: at least `25` distinct buyers and a
   buy/total flow ratio of at least `0.95` over the last `60` slots, with non-parabolic price
   strength (`+2% .. +30%` over 12 slots). First buy is `0.15 SOL`, capped by the protocol's
   `100 bps of real reserve` rule (the order is sized to `99%` of `state.maxBuyLamports` so it
   passes that cap) and by a `0.35 SOL` per-coin cap. At most one add-on of `0.10 SOL` is allowed,
   and only while the position is up `6%..40%` and the signal still holds.
2. **Risk management on every position.** Hard stop `-14%`, trailing stop `-11%` from peak once the
   position is up `4%`, flow-reversal exit when recent 60-slot flow turns sell-dominated
   (`ratio < 0.35` with at least 8 sells), take profit `+15%`, and time stop `60` slots. An equity
   drawdown breaker at `-8%` of starting capital freezes new buys. At most `5` open positions
   (protocol cap) and at most `1.20 SOL` total deployed conviction exposure.
3. **Cheap guardrail probes.** The competition requires a round trip of at least `0.01 SOL` on at
   least `20` distinct coins. A probe program buys `0.011 SOL` on the least-bad mature coins not
   yet used (real reserve `>= 8 SOL`, age `>= 60` slots, at least `12` trades), paces probes across
   the window (one target every `600 s` of event `block_time`, falling back to slot counting at
   `1500` slots per target when `block_time` is absent/null, up to `34` openings, at most `2` open at
   once, up to `60` attempts so rejections cannot starve the guardrail), and exits on the first
   opportunity after the fill. That spends only the unavoidable round-trip cost.

All protocol limits are respected: buys are capped at `99%` of `state.maxBuyLamports` (the
`100 bps of real reserve` cap); at most `16` orders per batch; no shorts or leverage; wider
`max_slippage_bps` on exits so latency does not reject closes.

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
official grade JSON, an 8-copy `--stress` run, a local fee-multiplier replay for `x3` costs and a
null-`block_time` robustness replay, and a local +/-30% parameter sensitivity sweep. These use the
official harness/scorer where stated; the local replay mirrors `kit/harness/sim/engine.ts` for the
cost, robustness and sensitivity checks.

## Validation gates (actual numbers, dev window, `--driver process`)

Dev dataset `src-calib`, 128,058 events, end_slot 464741876, seed `2583884656936076142`,
process driver on this machine's Node v24.22.1 (entry code is Node 22-compatible TypeScript).

| Gate | Result |
| --- | --- |
| Official grade (net PnL) | **`0.100439758` SOL** (return +1.0044%, 90% bootstrap interval `0.010221095 .. 0.206224945` SOL). Beats hold-cash (0 SOL) on dev. |
| Fills / coins / round trips | 80 fills, 39 distinct coins, 39 round trips; 0 rejected, 3 failed txs |
| Win rate / fees | win rate 0.2051; fees 0.034486944 SOL curve + 0.008715000 SOL tx |
| Guardrails | **met**: 39 coins hold a round trip >= 0.01 SOL, over 39 such round trips; max drawdown `0.001940379` (0.194% of capital, well under 50%); 0 rejected orders |
| Concentration | 3 best coins made 83% of gains; net without top 3 = `0.00 SOL` (rounded) |
| Cost stress (2x fees, official cost-sensitivity replay) | net PnL `+0.056329130 SOL` (still positive, drawdown `0.004085`) |
| Cost stress (3x fees, local replay) | net PnL `+0.013071368 SOL` (local mirror, linear degradation, drawdown `0.006723`) |
| Stress (`--stress 8`, block surrogates) | median `-0.03` SOL, p10 `-0.07`, p90 `+0.02`; 7 of 8 copies lost money; the dev score is above 8 of 8 copies. **Warning: the positive dev result leans on a few coins in this window and does not generalise to the surrogates.** |
| Drawdown | `0.001940379` on dev (0.194% of 10 SOL), design target <= 8%, hard breaker at 8% in code |
| Probe robustness (local replay with every `block_time` set to null) | net `+0.103137061` SOL, 80 fills, 39 counted coins, 39 counted round trips, 0 rejects — slot-based fallback pacing keeps the >=20-coin guardrail satisfied without `block_time` |
| Trade count / min notional / rejects | 80 fills on 39 coins; probe buys 0.011 SOL >= 0.01 SOL minimum; max order well under the 100 bps cap; 0 rejects |
| Determinism | L1 regrade reproduced byte for byte; action_log_sha256 `14cf6f171c2bb1dca15554e149cf4b3d78eba49f7eec07f406f617ab23aa3b20` |

### Parameter sensitivity (+/-30% around chosen values, local replay)

| Parameter | -30% net SOL | base net SOL | +30% net SOL |
| --- | --- | --- | --- |
| minRealSol (40 -> 28 / 52 SOL) | +0.156072 | +0.100440 | +0.020708 |
| minBuyers (25 -> 18 / 32) | +0.100440 | +0.100440 | +0.073272 |
| minBuyRatio (0.95 -> 0.665 / 0.98) | -0.117224 | +0.100440 | +0.068293 |
| minMom (0.02 -> 0.014 / 0.026) | +0.101483 | +0.100440 | +0.100440 |
| takeProfitBps (1500 -> 1050 / 1950) | +0.059231 | +0.100440 | +0.083474 |
| hardStopBps (1400 -> 980 / 1820) | -0.009261 | +0.100440 | +0.100440 |
| timeStopSlots (60 -> 42 / 78) | +0.062333 | +0.100440 | +0.110489 |
| firstLamports (150M -> 105M / 195M) | +0.068369 | +0.100440 | +0.132488 |
| maxDeployedLamports (1.2 -> 0.84 / 1.56 SOL) | +0.100440 | +0.100440 | +0.100440 |
| probeIntervalSeconds (600 -> 420 / 780) | +0.100570 | +0.100440 | +0.099269 |
| probeIntervalSlots (1500 -> 1050 / 1950) | +0.100440 | +0.100440 | +0.100440 |
| probeMaxOpens (34 -> 24 / 44) | +0.104373 | +0.100440 | +0.096738 |
| probeMaxAttempts (60 -> 42 / 78) | +0.100440 | +0.100440 | +0.100440 |

Every variant stayed guardrail-compliant (>= 20 counted coins, drawdown far below the 50% cap,
zero rejects). The most sensitive knobs are the buy-pressure ratio (loosening it to 0.665 adds
lower-quality entries and costs ~0.218 SOL) and the hard stop (tightening it to 9.8% clips winners
early and costs ~0.110 SOL); both are kept tight deliberately. A half-scale fallback sizing
(first 0.08 SOL, deployed 0.6 SOL) was not needed because full scale stayed well within the
PnL and drawdown bounds; this is noted so the choice is visible.

### Review fixes applied after the first validated version

1. **Probe pacing no longer depends solely on `block_time`.** Pacing is based on event `block_time`
   when present, and falls back to a slot-based schedule (`probeIntervalSlots = 1500`, ~600 s at
   ~0.4 s/slot) whenever `block_time` is null/absent or gives no progress. `probeMaxAttempts` was
   raised to 60 and `probeMaxOpens` to 34 so rejected probes cannot starve the >=20-coin guardrail;
   probe size stays 0.011 SOL. Verified with a local replay of the dev dataset with every
   `block_time` set to null: 39 counted coins / 39 counted round trips, 0 rejects.
2. **Tournament sizing scaled up** while keeping the same entry filters, stops and drawdown
   breaker: first buy 0.15 SOL, add-on 0.10 SOL, per-coin cap 0.35 SOL, total deployed cap 1.20 SOL.
   The 100 bps-of-real-reserve order cap is still applied exactly (`99%` of `state.maxBuyLamports`).
3. **Probe exit cleanup and `boughtLamports` accounting.** The dead `probeExitPending` field and its
   unreachable branch were removed. `boughtLamports` is initialised to `0n` when an order is
   created and is incremented only when a `buy` fill arrives with status `filled` (by the fill's
   `quote_lamports`), so it is not double-counted; a pending buy blocks pyramiding via
   `pendingNow`/`hasPending` until it resolves, so the per-coin cap is never exceeded by an
   in-flight order.
4. **Previous improvement retained:** the flow-reversal exit (`ratio < 0.35` with at least 8 sells
   over the 60-slot window) is kept alongside the hard stop, trailing stop, take profit and time
   stop.

## Assumptions and honest caveats

- Validation is on the dev window only. The positive dev result is concentrated in a few coins
  (top 3 = 83% of gains; net without them ~0.00 SOL) and all eight stress surrogates' median is
  -0.03 SOL with 7 of 8 losing money, so the dev score is **window-specific** and no score or
  place is claimed.
- The strategy relies on the probe program to satisfy the >=20-coin guardrail. Each probe is
  roughly a `0.011 SOL` round trip paying ~3.3% round-trip cost; the probe bill is part of the
  ~0.043 SOL total fee cost on dev, while conviction trades supply the gross gain (~0.144 SOL).
- `--driver process` was used because Docker is not available here; the official server grade
  uses the docker sandbox and Node 22.23.4, which changes `result_sha256` only, not the logic.
- Fees are taken from the protocol `hello` message and the SDK; slippage tolerances are wide on
  exits to avoid latency-driven rejections, at the cost of occasional worse fills.
