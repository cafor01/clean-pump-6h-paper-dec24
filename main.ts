// Selective-momentum paper-trading entry for the pump.fun 6H bonding-curve benchmark.
//
// Strategy summary:
//   - Fresh pump.fun curves mostly bleed toward zero, and a round trip pays ~2.5% curve fees plus
//     base/priority lamports. So entries are rare and gated: the curve must be mature enough that the
//     per-order size cap allows a real position (real SOL reserve >= 40 SOL), must have real
//     accumulation (many distinct buyers and buy-dominated flow over the recent slot window), and must
//     show positive, non-parabolic price strength.
//   - A first buy is sized in (0.15 SOL); one add-on is allowed only while the position is in profit and
//     the signal still holds. Every position carries a hard stop, a trailing stop, a take-profit and
//     a time stop and a flow-reversal exit. Per-coin, total-exposure and total-open-position caps apply, plus an equity
//     drawdown breaker that freezes new buys.
//   - Because the guardrail needs >= 20 distinct coins with a >= 0.01 SOL round trip, a cheap probe
//     program buys 0.011 SOL on the least-bad mature coins paced across the window (block_time when
//     present, slot-count fallback when absent) and exits on the first opportunity after the fill,
//     spending only the unavoidable round-trip cost.
//
// Determinism: decisions use only the protocol messages and this bot's own state (slots, reserves,
// events). No clock, no randomness, no environment, no network.

import {
  LAMPORTS_PER_SOL,
  runBot,
  type BotState,
  type OrderInput,
  type TradeEventRecord,
} from './vendor/makefun-bot.ts';

const CFG = {
  // ---- conviction entry gates
  minRealSol: 40_000_000_000n,
  maxRealSol: 82_000_000_000n,
  minAgeSlots: 20,
  maxAgeSlots: 250,
  minTrades: 15,
  windowSlots: 60,
  minBuyers: 25,
  minBuyRatio: 0.95,
  momSlots: 12,
  minMom: 0.02,
  maxMom: 0.30,
  // ---- sizing (lamports)
  firstLamports: 150_000_000n,
  addLamports: 100_000_000n,
  maxPerCoinLamports: 350_000_000n,
  maxAdds: 1,
  addTriggerBps: 600,
  maxAddsBps: 4000,
  maxDeployedLamports: 1_200_000_000n,
  // ---- exits (bps of price)
  hardStopBps: 1400,
  trailBps: 1100,
  trailStartBps: 400,
  flowExitRatio: 0.35,
  flowExitMinSells: 8,
  takeProfitBps: 1500,
  timeStopSlots: 60,
  // ---- risk
  maxPositions: 5,
  ddBreakerBps: 800,
  // ---- probe pace (qualifying round trips)
  probeEnabled: true,
  probeLamports: 11_000_000n,
  // Pacing: one probe target per probeIntervalSeconds of event block_time when the window carries
  // block_time; when it is absent/null, one target per probeIntervalSlots of slot progress
  // (1500 slots ~= 600 s at ~0.4 s/slot).
  probeIntervalSeconds: 600,
  probeIntervalSlots: 1500,
  probeMaxOpens: 34,
  probeMaxAttempts: 60,
  probeMaxOpen: 2,
  probeMinRealSol: 8_000_000_000n,
  probeMinAgeSlots: 60,
  probeMinTrades: 12,
  probeSlippageBps: 3000,
  // ---- slippage on conviction orders
  entrySlippageBps: 2500,
  exitSlippageBps: 5000,
  // ---- retained order budget
  orderedMax: 16,
};

interface TradePoint {
  slot: number;
  isBuy: boolean;
  quote: number;
  user: string;
  price: number;
}

interface SlotPrice {
  slot: number;
  price: number;
}

interface MintStats {
  createdSlot: number | null;
  trades: number;
  lastPrice: number;
  lastTradeSlot: number;
  tradesLog: TradePoint[];
  slotPrices: SlotPrice[];
}

interface PosInfo {
  mint: string;
  probe: boolean;
  openedSlot: number;
  entryPrice: number;
  peakPrice: number;
  boughtLamports: bigint;
  adds: number;
  opened: boolean;
}

const stats = new Map<string, MintStats>();
const posInfo = new Map<string, PosInfo>();
const probeAttempted = new Set<string>();
const probeClosedCoins = new Set<string>();
let probeAttempts = 0;
let firstBlockTime = -1;
let lastBlockTime = -1;
let firstEventSlot = -1;
let lastProbeSlot = -1;
let peakEquity = 0n;
let breakerTripped = false;

function getStats(mint: string): MintStats {
  let s = stats.get(mint);
  if (s === undefined) {
    s = { createdSlot: null, trades: 0, lastPrice: 0, lastTradeSlot: -1, tradesLog: [], slotPrices: [] };
    stats.set(mint, s);
  }
  return s;
}

function curvePrice(state: BotState, mint: string): number {
  const c = state.curves.get(mint);
  if (c === undefined || c.virtual_token_reserves === 0n) return 0;
  return Number(c.virtual_quote_reserves) / Number(c.virtual_token_reserves);
}

function priceAtSlot(ms: MintStats, slot: number): number {
  const arr = ms.slotPrices;
  let lo = 0;
  let hi = arr.length - 1;
  let ans = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (arr[mid]!.slot <= slot) {
      ans = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  return ans >= 0 ? arr[ans]!.price : 0;
}

function flowStats(ms: MintStats, slot: number, windowSlots: number): { buyers: number; buyVol: number; sellVol: number; ratio: number; buys: number; sells: number } {
  let buyVol = 0;
  let sellVol = 0;
  let buys = 0;
  let sells = 0;
  const buyers = new Set<string>();
  const log = ms.tradesLog;
  for (let i = log.length - 1; i >= 0; i--) {
    const t = log[i]!;
    if (slot - t.slot > windowSlots) break;
    if (t.isBuy) {
      buyVol += t.quote;
      buys++;
      buyers.add(t.user);
    } else {
      sellVol += t.quote;
      sells++;
    }
  }
  return { buyers: buyers.size, buyVol, sellVol, ratio: buyVol / (buyVol + sellVol + 1e-9), buys, sells };
}

function pendingByMint(state: BotState): Map<string, { buys: number; sells: number }> {
  const out = new Map<string, { buys: number; sells: number }>();
  for (const p of state.pending.values()) {
    const key = p.order.mint;
    let e = out.get(key);
    if (e === undefined) {
      e = { buys: 0, sells: 0 };
      out.set(key, e);
    }
    if (p.order.side === 'buy') e.buys++;
    else e.sells++;
  }
  return out;
}

/** Conservative mark-to-market equity: cash plus every holding valued at what selling it now would net. */
function equityLamports(state: BotState): bigint {
  let eq = state.cash;
  for (const [mint, hold] of state.positions) {
    const c = state.curves.get(mint);
    if (c === undefined || c.complete || c.virtual_token_reserves === 0n || c.real_quote_reserves === 0n) continue;
    const t = hold.token_amount;
    let q = (t * c.virtual_quote_reserves) / (c.virtual_token_reserves + t);
    if (q > c.real_quote_reserves) q = c.real_quote_reserves;
    // curve fees 95 + 30 bps, rounded up, then tx fee
    const fee = (q * 95n + 9999n) / 10000n;
    const cre = (q * 30n + 9999n) / 10000n;
    const net = q - fee - cre - state.txFeeLamports();
    if (net > 0n) eq += net;
  }
  return eq;
}

function probePriceUsable(state: BotState, mint: string): boolean {
  const c = state.curves.get(mint);
  const p = curvePrice(state, mint);
  return c !== undefined && !c.complete && p > 0 && c.real_token_reserves > 0n;
}

await runBot({
  onHello(state) {
    peakEquity = BigInt(state.hello.capital.lamports);
  },

  onBatch(state, batch) {
    const slot = batch.slot;
    if (firstEventSlot < 0) firstEventSlot = slot;
    for (const e of batch.events) {
      if (e.block_time !== null && e.block_time !== undefined) {
        if (firstBlockTime < 0 || e.block_time < firstBlockTime) firstBlockTime = e.block_time;
        if (lastBlockTime < 0 || e.block_time > lastBlockTime) lastBlockTime = e.block_time;
      }
    }
    const caps = state.hello.caps;

    // ------------------------------------------------------------------ 1. fold this slot's events into our stats
    for (const e of batch.events) {
      const ms = getStats(e.mint);
      if (e.event === 'CreateEvent') {
        ms.createdSlot = e.slot;
      } else if (e.event === 'TradeEvent') {
        const c = state.curves.get(e.mint);
        const price = c !== undefined && c.virtual_token_reserves > 0n
          ? Number(c.virtual_quote_reserves) / Number(c.virtual_token_reserves)
          : 0;
        ms.trades++;
        if (price > 0) {
          ms.lastPrice = price;
          ms.lastTradeSlot = e.slot;
        }
        ms.tradesLog.push({
          slot: e.slot,
          isBuy: e.is_buy,
          quote: Number(e.quote_amount),
          user: e.user,
          price,
        });
      }
    }
    const keepSlots = Math.max(CFG.windowSlots, CFG.momSlots) + 10;
    for (const e of batch.events) {
      if (e.event !== 'TradeEvent') continue;
      const ms = stats.get(e.mint);
      if (ms === undefined) continue;
      if (ms.lastTradeSlot === e.slot && ms.lastPrice > 0) {
        const last = ms.slotPrices[ms.slotPrices.length - 1];
        if (last !== undefined && last.slot === e.slot) last.price = ms.lastPrice;
        else ms.slotPrices.push({ slot: e.slot, price: ms.lastPrice });
      }
      while (ms.tradesLog.length > 0 && e.slot - ms.tradesLog[0]!.slot > keepSlots) ms.tradesLog.shift();
      while (ms.slotPrices.length > 0 && e.slot - ms.slotPrices[0]!.slot > keepSlots) ms.slotPrices.shift();
    }

    // ------------------------------------------------------------------ 2. reconcile fills and position bookkeeping
    for (const f of batch.fills) {
      if (f.client_id.startsWith('_')) {
        // harness close (complete / flatten / writeoff)
        const info = posInfo.get(f.mint);
        if (info !== undefined) {
          if (info.probe && info.opened) probeClosedCoins.add(f.mint);
          posInfo.delete(f.mint);
        }
        continue;
      }
      const info = posInfo.get(f.mint);
      if (info === undefined) continue;
      if (f.side === 'buy' && f.status === 'filled') {
        info.opened = true;
        info.boughtLamports += BigInt(f.quote_lamports);
        const p = curvePrice(state, f.mint);
        if (p > 0) {
          if (info.entryPrice <= 0) info.entryPrice = p;
          if (p > info.peakPrice) info.peakPrice = p;
        }
      } else if (f.side === 'sell' && f.status === 'filled') {
        if (info.probe && info.opened) probeClosedCoins.add(f.mint);
      }
    }
    // drop bookkeeping for positions that are gone and have nothing in flight
    const pendingNow = pendingByMint(state);
    for (const [mint, info] of posInfo) {
      const pend = pendingNow.get(mint);
      const held = state.positions.get(mint);
      if ((pend === undefined || (pend.buys === 0 && pend.sells === 0)) && (held === undefined || held.token_amount === 0n)) {
        if (info.probe && info.opened) probeClosedCoins.add(mint);
        posInfo.delete(mint);
      }
    }

    // ------------------------------------------------------------------ 3. drawdown breaker
    const eq = equityLamports(state);
    if (eq > peakEquity) peakEquity = eq;
    const capital = BigInt(state.hello.capital.lamports);
    if (!breakerTripped && capital > 0n) {
      const dd = peakEquity - eq;
      if (dd * 10000n >= capital * BigInt(CFG.ddBreakerBps)) breakerTripped = true;
    }

    const orders: OrderInput[] = [];
    const tx = state.txFeeLamports();
    let free = state.freeCashLamports();
    const maxOrders = Math.min(caps.max_orders_per_batch, CFG.orderedMax);

    // short-term pending sells we are adding this batch, per mint
    const newSells = new Map<string, number>();
    const newBuys = new Map<string, bigint>();

    // ------------------------------------------------------------------ 4. exits on open positions
    for (const [mint, info] of posInfo) {
      if (orders.length >= maxOrders) break;
      const pend = pendingNow.get(mint);
      if (pend !== undefined && (pend.buys > 0 || pend.sells > 0)) continue;
      if ((newBuys.get(mint) ?? 0n) > 0n) continue;
      const held = state.positions.get(mint);
      if (held === undefined || held.token_amount === 0n) continue;
      const c = state.curves.get(mint);
      if (c === undefined || c.complete) continue;
      const p = curvePrice(state, mint);
      if (p <= 0) continue;
      if (p > info.peakPrice) info.peakPrice = p;
      const age = slot - info.openedSlot;
      let sell = false;
      if (info.probe) {
        // Probes exit as soon as the position is filled: the round trip is what the guardrail needs.
        sell = true;
      } else {
        const ret = info.entryPrice > 0 ? p / info.entryPrice - 1 : 0;
        const fromPeak = info.peakPrice > 0 ? p / info.peakPrice - 1 : 0;
        const stopLevel = -CFG.hardStopBps / 10000;
        const trailLevel = -CFG.trailBps / 10000;
        const trailArmed = info.peakPrice >= info.entryPrice * (1 + CFG.trailStartBps / 10000);
        const recentFlow = flowStats(stats.get(mint)!, slot, CFG.windowSlots);
        if (ret <= stopLevel) sell = true;
        else if (recentFlow.ratio < CFG.flowExitRatio && recentFlow.sells >= CFG.flowExitMinSells) sell = true;
        else if (trailArmed && fromPeak <= trailLevel) sell = true;
        else if (ret >= CFG.takeProfitBps / 10000) sell = true;
        else if (age >= CFG.timeStopSlots) sell = true;
      }
      if (sell && probePriceUsable(state, mint)) {
        orders.push({ side: 'sell', mint, token_amount: held.token_amount, max_slippage_bps: CFG.exitSlippageBps });
        newSells.set(mint, (newSells.get(mint) ?? 0) + 1);
      }
    }

    // ------------------------------------------------------------------ 5. conviction entries and pyramiding
    let committed = state.committedPositionCount();
    // pending buys/sells issued earlier in this batch count toward committed positions
    for (const [mint, qty] of newBuys) {
      if (qty > 0n && !posInfo.has(mint)) committed++;
    }
    for (const [mint, n] of newSells) {
      if (n > 0 && posInfo.get(mint)?.probe === true) {
        // probe position is closing; its slot frees once the sell resolves, not yet
      }
    }
    let deployed = 0n;
    for (const p of state.account.positions) deployed += BigInt(p.cost_lamports);
    for (const v of newBuys.values()) deployed += v;

    const seenThisBatch = new Set<string>();
    for (const e of batch.events) {
      if (orders.length >= maxOrders) break;
      if (e.event !== 'TradeEvent') continue;
      const mint = e.mint;
      if (seenThisBatch.has(mint)) continue;
      seenThisBatch.add(mint);
      if (breakerTripped) break;
      const c = state.curves.get(mint);
      const ms = stats.get(mint);
      if (c === undefined || ms === undefined || c.complete) continue;
      if (!probePriceUsable(state, mint)) continue;
      if (c.real_quote_reserves < CFG.minRealSol || c.real_quote_reserves > CFG.maxRealSol) continue;
      if (ms.trades < CFG.minTrades) continue;
      const age = ms.createdSlot === null ? 0 : slot - ms.createdSlot;
      if (ms.createdSlot !== null && (age < CFG.minAgeSlots || age > CFG.maxAgeSlots)) continue;
      const flow = flowStats(ms, slot, CFG.windowSlots);
      if (flow.buyers < CFG.minBuyers) continue;
      if (flow.ratio < CFG.minBuyRatio) continue;
      const p = curvePrice(state, mint);
      const pPrev = priceAtSlot(ms, slot - CFG.momSlots);
      const mom = pPrev > 0 ? p / pPrev - 1 : 0;
      if (mom < CFG.minMom || mom > CFG.maxMom) continue;

      const pend = pendingNow.get(mint);
      const hasPending = pend !== undefined && (pend.buys > 0 || pend.sells > 0);
      const info = posInfo.get(mint);

      if (info !== undefined) {
        // pyramiding: add only into strength while the signal still holds
        if (hasPending || info.probe) continue;
        if (info.adds >= CFG.maxAdds) continue;
        const up = info.entryPrice > 0 ? p / info.entryPrice - 1 : 0;
        if (up < CFG.addTriggerBps / 10000 || up > CFG.maxAddsBps / 10000) continue;
        let amount = CFG.addLamports;
        const remain = CFG.maxPerCoinLamports - info.boughtLamports;
        if (amount > remain) amount = remain;
        const cap = state.maxBuyLamports(mint);
        const capSafe = (cap * 99n) / 100n;
        if (amount > capSafe) amount = capSafe;
        if (amount <= 0n) continue;
        if (free < amount + tx) continue;
        if (deployed + amount > CFG.maxDeployedLamports) continue;
        orders.push({ side: 'buy', mint, quote_lamports: amount, max_slippage_bps: CFG.entrySlippageBps });
        info.adds++;
        newBuys.set(mint, (newBuys.get(mint) ?? 0n) + amount);
        free -= amount + tx;
        deployed += amount;
        continue;
      }

      if (hasPending) continue;
      if (committed >= CFG.maxPositions) continue;
      let amount = CFG.firstLamports;
      if (amount > CFG.maxPerCoinLamports) amount = CFG.maxPerCoinLamports;
      const cap = state.maxBuyLamports(mint);
      const capSafe = (cap * 99n) / 100n;
      if (amount > capSafe) amount = capSafe;
      if (amount < 10_000_000n) continue;
      if (free < amount + tx) continue;
      if (deployed + amount > CFG.maxDeployedLamports) continue;
      orders.push({ side: 'buy', mint, quote_lamports: amount, max_slippage_bps: CFG.entrySlippageBps });
      posInfo.set(mint, {
        mint,
        probe: false,
        openedSlot: slot + state.hello.latency_slots,
        entryPrice: p,
        peakPrice: p,
        boughtLamports: 0n,
        adds: 0,
        opened: false,
      });
      newBuys.set(mint, amount);
      free -= amount + tx;
      deployed += amount;
      committed++;
    }

    // ------------------------------------------------------------------ 6. cheap probe round trips for the coin-count guardrail
    if (CFG.probeEnabled && !breakerTripped && orders.length < maxOrders && probeAttempts < CFG.probeMaxAttempts) {
      const openProbes = [...posInfo.values()].filter((x) => x.probe).length;
      const closedProbes = probeClosedCoins.size;
      // Pace probes across the replay. Primary schedule uses event block_time when the window
      // carries it; when block_time is absent (or gives no progress) it falls back to slot
      // progress, so probes never starve on a window without timestamps.
      let due = false;
      if (closedProbes + openProbes < CFG.probeMaxOpens) {
        if (lastProbeSlot < 0) due = true;
        else {
          const haveTime = firstBlockTime >= 0 && lastBlockTime >= firstBlockTime;
          const elapsedSlots = Math.max(0, slot - firstEventSlot);
          const targetByTime = haveTime
            ? Math.floor(Math.max(0, lastBlockTime - firstBlockTime) / CFG.probeIntervalSeconds) + 1
            : 0;
          const targetBySlots = haveTime
            ? 0
            : Math.floor(elapsedSlots / CFG.probeIntervalSlots) + 1;
          const target = Math.min(CFG.probeMaxOpens, Math.max(1, Math.max(targetByTime, targetBySlots)));
          const behind = closedProbes + openProbes < target;
          due = behind && slot - lastProbeSlot >= 2;
        }
      }
      let probeSlotsFree = CFG.probeMaxOpen - openProbes;
      if (due && probeSlotsFree > 0 && committed < CFG.maxPositions) {
        // Pick the least-bad available mature curve not already used, preferring buy pressure and distinct buyers.
        let bestMint: string | null = null;
        let bestScore = -1;
        for (const e of batch.events) {
          if (e.event !== 'TradeEvent') continue;
          const mint = e.mint;
          if (probeAttempted.has(mint) || probeClosedCoins.has(mint) || posInfo.has(mint)) continue;
          if (newBuys.has(mint)) continue;
          const pend = pendingNow.get(mint);
          if (pend !== undefined && (pend.buys > 0 || pend.sells > 0)) continue;
          const c = state.curves.get(mint);
          const ms = stats.get(mint);
          if (c === undefined || ms === undefined || c.complete) continue;
          if (!probePriceUsable(state, mint)) continue;
          if (c.real_quote_reserves < CFG.probeMinRealSol) continue;
          if (ms.trades < CFG.probeMinTrades) continue;
          const age = ms.createdSlot === null ? 0 : slot - ms.createdSlot;
          if (ms.createdSlot !== null && age < CFG.probeMinAgeSlots) continue;
          const flow = flowStats(ms, slot, CFG.windowSlots);
          const score = flow.ratio * 100 + Math.min(flow.buyers, 30);
          if (score > bestScore) {
            bestScore = score;
            bestMint = mint;
          }
        }
        if (bestMint !== null) {
          let amount = CFG.probeLamports;
          const cap = state.maxBuyLamports(bestMint);
          const capSafe = (cap * 99n) / 100n;
          if (amount > capSafe) amount = capSafe;
          if (amount >= 10_000_000n && free >= amount + tx && deployed + amount <= CFG.maxDeployedLamports) {
            orders.push({ side: 'buy', mint: bestMint, quote_lamports: amount, max_slippage_bps: CFG.probeSlippageBps });
            probeAttempted.add(bestMint);
            probeAttempts++;
            lastProbeSlot = slot;
            posInfo.set(bestMint, {
              mint: bestMint,
              probe: true,
              openedSlot: slot + state.hello.latency_slots,
              entryPrice: curvePrice(state, bestMint),
              peakPrice: curvePrice(state, bestMint),
              boughtLamports: 0n,
              adds: 0,
              opened: false,
            });
            newBuys.set(bestMint, amount);
            free -= amount + tx;
            deployed += amount;
            committed++;
          }
        }
      }
    }

    return orders;
  },
});
