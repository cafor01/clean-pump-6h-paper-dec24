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
(95 + 30 bps each way) plus base/priority lamports, so entries are rare and gated, sized for a
tournament payoff, and protected by stops and breakers:

1. **Conviction entries (gated).** A coin is eligible only when its real SOL reserve is mature
   enough for the per-order size cap to allow a real position (`>= 40 SOL`, capped below `82 SOL`),
   it has enough recorded trades, it is young but not brand new (age in slots within `[20, 250]`),
   and recent flow shows real accumulation: at least `25` distinct buyers and a buy/total flow
   ratio of at least `0.85` over the last `60` slots, with non-parabolic price strength
   (`+2% .. +50%` over 12 slots). First buy is `0.25 SOL`, capped by the protocol's `100 bps of
   real reserve` rule (the order is sized to `99%` of `state.maxBuyLamports` so it passes that
   cap) and by a `0.60 SOL` per-coin cap. At most one add-on of `0.20 SOL` is allowed, and only
   while the position is up `6%..40%` and the signal still holds.
2. **Risk management on every position.** Hard stop `-9%`, trailing stop `-7%` from peak once the
   position is up `4%`, flow-reversal exit when recent 60-slot flow turns sell-dominated
   (`ratio < 0.35` with at least 8 sells), take profit `+15%`, and time stop `60` slots. An equity
   drawdown breaker at `-8%` of starting capital freezes new buys. At most `5` open positions
   (protocol cap) and at most `2.5 SOL` total deployed conviction exposure.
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
| Official grade (net PnL) | **`+0.008210380` SOL** (return +0.0821%, 90% bootstrap interval `-0.045173247 .. 0.065742781` SOL). Positive on dev, statistically near zero. |
| Fills / coins / round trips | 91 fills, 40 distinct coins, 43 round trips; 0 rejected, 4 failed txs |
| Win rate / fees | win rate 0.2093; fees 0.090844434 SOL curve + 0.009975000 SOL tx |
| Guardrails | **met**: 40 coins hold a round trip >= 0.01 SOL, over 43 such round trips; max drawdown `0.006924959` (0.692% of capital, well under 50%); 0 rejected orders |
| Concentration | 3 best coins made 88% of gains; net without top 3 = `-0.033084105 SOL` |
| Cost stress (2x fees, official cost-sensitivity replay) | net PnL `-0.091718869 SOL` (drawdown `0.010778` at 2x; graceful, no blow-up) |
| Cost stress (3x fees, local replay) | net PnL `-0.189480683 SOL` (local mirror, linear degradation, drawdown `0.019369`) |
| Stress (`--stress 8`, block surrogates) | median `-0.08` SOL, p10 `-0.29`, p90 `-0.02`; 8 of 8 copies lost money; the dev score is above 8 of 8 copies. **Warning: the positive dev result leans on a few coins in this window and does not generalise to the surrogates.** |
| Drawdown | `0.006924959` on dev (0.692% of 10 SOL), design target <= 8%, hard breaker at 8% in code |
| Probe robustness (local replay with every `block_time` set to null) | net `+0.010907683` SOL, 91 fills, 40 counted coins, 43 counted round trips, 0 rejects — slot-based fallback pacing keeps the >=20-coin guardrail satisfied without `block_time` |
| Trade count / min notional / rejects | 91 fills on 40 coins; probe buys 0.011 SOL >= 0.01 SOL minimum; max order well under the 100 bps cap; 0 rejects |
| Determinism | L1 regrade reproduced byte for byte; action_log_sha256 `5ae31ae25f6248b416cdd8230e04d47cf8a3109ead63f5aedb3190fb6c23fbd4` |

### Parameter sensitivity (+/-30% around chosen values, local replay)

| Parameter | -30% net SOL | base net SOL | +30% net SOL |
| --- | --- | --- | --- |
| minRealSol (40 -> 28 / 52 SOL) | +0.005726 | +0.008210 | -0.022560 |
| minBuyers (25 -> 18 / 32) | -0.008673 | +0.008210 | -0.020798 |
| minBuyRatio (0.85 -> 0.595 / 0.98) | -0.708854 | +0.008210 | +0.020111 |
| minMom (0.02 -> 0.014 / 0.026) | +0.011270 | +0.008210 | +0.003412 |
| maxMom (0.50 -> 0.35 / 0.65) | -0.033094 | +0.008210 | +0.008210 |
| takeProfitBps (1500 -> 1050 / 1950) | -0.043194 | +0.008210 | -0.030686 |
| hardStopBps (900 -> 630 / 1170) | +0.029668 | +0.008210 | +0.095786 |
| trailBps (700 -> 490 / 910) | +0.008210 | +0.008210 | +0.008210 |
| timeStopSlots (60 -> 42 / 78) | -0.005634 | +0.008210 | +0.036141 |
| firstLamports (250M -> 175M / 325M) | +0.010624 | +0.008210 | +0.005776 |
| addLamports (200M -> 140M / 260M) | -0.000800 | +0.008210 | +0.017210 |
| maxPerCoinLamports (600M -> 420M / 780M) | +0.003707 | +0.008210 | +0.008210 |
| maxDeployedLamports (2.5 -> 1.75 / 3.25 SOL) | +0.008210 | +0.008210 | +0.008210 |
| probeIntervalSeconds (600 -> 420 / 780) | +0.008340 | +0.008210 | +0.007040 |

Every variant stayed guardrail-compliant (>= 20 counted coins, drawdown far below the 50% cap,
zero rejects). The single knife-edge is the buy-pressure ratio: loosening it by 30% (to 0.595)
adds many lower-quality entries and costs ~0.717 SOL; the reviewed compromise value of 0.85 is
kept. Other knobs move net PnL by at most ~0.11 SOL and never break guardrails.

### Review tuning history

- **Round-2 tournament tuning (final):** first buy `0.25 SOL`, add-on `0.20 SOL`, per-coin cap
  `0.60 SOL`, total deployed cap `2.5 SOL`; hard stop `-9%`, trailing stop `-7%` (trail start
  unchanged at +4%); entry gates `minBuyRatio 0.85`, `maxMom 0.50`; probe program unchanged.
  Result: net `+0.008210380 SOL` (above the -0.15 SOL revert threshold, so kept), 91 fills,
  40 counted coins / 43 counted round trips, max drawdown `0.006924959` (0.69%), guardrails met.
  The positive-tail sizing raised absolute PnL volatility (2x-fee net `-0.092 SOL`, stress median
  `-0.08 SOL`) — accepted deliberately as tournament variance; the drawdown breaker and stops
  still keep dev drawdown well under 10%.
- **Review fixes (previous commit):** probe pacing falls back to slot counting when `block_time`
  is absent/null (verified: 40 counted coins / 43 round trips with all `block_time` null),
  `probeMaxAttempts` 60, `probeMaxOpens` 34; dead `probeExitPending` branch removed;
  `boughtLamports` starts at `0n` and increments only on filled buy fills (no double count,
  pending buys block adds via `hasPending`); flow-reversal exit retained.

## Assumptions and honest caveats

- Validation is on the dev window only. The positive dev result is concentrated in a few coins
  (top 3 = 88% of gains; net without them = `-0.033 SOL`), and all eight stress surrogates lost
  money with median `-0.08 SOL`, so the dev score is **window-specific** and no score or place is
  claimed. Larger tournament sizing was chosen to give a shot at a high-PnL paid place while the
  8% equity breaker and stops bound drawdown; on the dev window drawdown is 0.69%.
- The strategy relies on the probe program to satisfy the >=20-coin guardrail. Each probe is
  roughly a `0.011 SOL` round trip; the probe bill is part of the ~0.10 SOL total fee cost on dev.
- `--driver process` was used because Docker is not available here; the official server grade
  uses the docker sandbox and Node 22.23.4, which changes `result_sha256` only, not the logic.
- Fees are taken from the protocol `hello` message and the SDK; slippage tolerances are wide on
  exits to avoid latency-driven rejections, at the cost of occasional worse fills.
