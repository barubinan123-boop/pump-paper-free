// Pump.fun paper sprint bot: diversified small momentum entries, fast exits.
// Deterministic: decisions depend only on hello/batch data, never on the clock or randomness.
import { runBot } from './vendor/makefun-bot.ts';
import type { Batch, BotState, OrderInput } from './vendor/makefun-bot.ts';

const LAMPORTS = 1_000_000_000;

// --- Tunable strategy constants (iterated against grade-local + stress) ---
const TARGET_BUY_SOL = 0.25; // per-position size before the reserve cap
const MIN_BUY_SOL = 0.05; // skip entries the 1%-of-reserve cap squeezes below this
const MIN_REAL_RESERVE_SOL = 4; // curve must already hold real SOL (some traction)
const MAX_REAL_RESERVE_SOL = 65; // stay clear of near-complete curves
const MAX_AGE_SLOTS = 900; // only young curves (~6 minutes at 0.4s/slot)
const MIN_BUYERS = 8; // distinct buyer wallets seen
const MIN_TRADES = 12;
const MIN_BUY_SELL_RATIO = 2.0; // buy volume vs sell volume so far
const MAX_RUNUP = 3.0; // price vs first seen price; do not chase a vertical top
const MIN_RUNUP = 1.15; // require the curve to actually be moving up
const TAKE_PROFIT = 1.35; // mark value / cost
const STOP_LOSS = 0.82;
const TRAIL_ARM = 1.2; // trailing stop arms once peak ratio reaches this
const TRAIL_DROP = 0.88; // sell when ratio falls to this share of the peak
const MAX_HOLD_SLOTS = 1800; // ~12 minutes, then rotate capital
const STALE_SLOTS = 375; // no trades for ~2.5 minutes while held: exit
const BUY_SLIPPAGE_BPS = 800;
const SELL_SLIPPAGE_BPS = 2000;

interface MintStats {
  buyers: Set<string>;
  buyVol: number; // SOL
  sellVol: number;
  buys: number;
  sells: number;
  firstPrice: number;
  lastTradeSlot: number;
  creator: string;
  creatorSold: boolean;
}

interface HeldInfo {
  entrySlot: number;
  peakRatio: number;
  lastTradeSlot: number;
}

const stats = new Map<string, MintStats>();
const held = new Map<string, HeldInfo>();
const exited = new Set<string>(); // one round trip per mint, keep rotating to fresh coins
const pendingSell = new Set<string>();

function priceOf(virtualQuote: bigint, virtualToken: bigint): number {
  if (virtualToken === 0n) return 0;
  // Scale to keep float precision: quote lamports per 1e6 token base units.
  return Number((virtualQuote * 1_000_000n) / virtualToken) / LAMPORTS;
}

function statsFor(mint: string): MintStats {
  let s = stats.get(mint);
  if (s === undefined) {
    s = {
      buyers: new Set<string>(),
      buyVol: 0,
      sellVol: 0,
      buys: 0,
      sells: 0,
      firstPrice: 0,
      lastTradeSlot: -1,
      creator: '',
      creatorSold: false,
    };
    stats.set(mint, s);
  }
  return s;
}

function ingest(batch: Batch): string[] {
  const touched: string[] = [];
  const seen = new Set<string>();
  for (const e of batch.events) {
    if (e.event === 'CreateEvent') {
      const s = statsFor(e.mint);
      s.creator = e.creator;
      if (s.firstPrice === 0) {
        s.firstPrice = priceOf(BigInt(e.virtual_quote_reserves), BigInt(e.virtual_token_reserves));
      }
      s.lastTradeSlot = e.slot;
    } else if (e.event === 'TradeEvent') {
      const s = statsFor(e.mint);
      const sol = Number(BigInt(e.sol_amount)) / LAMPORTS;
      if (e.is_buy) {
        s.buys += 1;
        s.buyVol += sol;
        s.buyers.add(e.user);
      } else {
        s.sells += 1;
        s.sellVol += sol;
        if (s.creator !== '' && e.user === s.creator) s.creatorSold = true;
      }
      if (s.firstPrice === 0) {
        s.firstPrice = priceOf(BigInt(e.virtual_quote_reserves), BigInt(e.virtual_token_reserves));
      }
      s.lastTradeSlot = e.slot;
      const h = held.get(e.mint);
      if (h !== undefined) h.lastTradeSlot = e.slot;
    }
    if (!seen.has(e.mint)) {
      seen.add(e.mint);
      touched.push(e.mint);
    }
  }
  for (const f of batch.fills) {
    if (f.status === 'filled' && f.side === 'buy' && !held.has(f.mint)) {
      held.set(f.mint, { entrySlot: batch.slot, peakRatio: 1, lastTradeSlot: batch.slot });
    }
    if (f.side === 'sell') {
      pendingSell.delete(f.mint);
      if (f.status === 'filled') {
        held.delete(f.mint);
        exited.add(f.mint);
      }
    }
  }
  return touched;
}

function exitOrders(state: BotState, batch: Batch): OrderInput[] {
  const orders: OrderInput[] = [];
  for (const [mint, pos] of state.positions) {
    if (pendingSell.has(mint)) continue;
    const curve = state.curves.get(mint);
    if (curve === undefined || curve.complete) continue;
    const info = held.get(mint) ?? { entrySlot: batch.slot, peakRatio: 1, lastTradeSlot: batch.slot };
    held.set(mint, info);
    const markValue = (Number(pos.token_amount) / 1_000_000) * priceOf(curve.virtual_quote_reserves, curve.virtual_token_reserves) * LAMPORTS;
    const cost = Number(pos.cost_lamports);
    const ratio = cost > 0 ? markValue / cost : 1;
    if (ratio > info.peakRatio) info.peakRatio = ratio;
    const age = batch.slot - info.entrySlot;
    const stale = batch.slot - info.lastTradeSlot;
    const shouldExit =
      ratio >= TAKE_PROFIT ||
      ratio <= STOP_LOSS ||
      (info.peakRatio >= TRAIL_ARM && ratio <= info.peakRatio * TRAIL_DROP) ||
      age >= MAX_HOLD_SLOTS ||
      stale >= STALE_SLOTS;
    if (shouldExit && pos.token_amount > 0n) {
      pendingSell.add(mint);
      orders.push({ side: 'sell', mint, token_amount: pos.token_amount, max_slippage_bps: SELL_SLIPPAGE_BPS });
    }
  }
  return orders;
}

interface Candidate {
  mint: string;
  score: number;
  sizeLamports: bigint;
}

function entryCandidates(state: BotState, batch: Batch, touched: string[]): Candidate[] {
  const out: Candidate[] = [];
  for (const mint of touched) {
    if (exited.has(mint) || held.has(mint) || state.positions.has(mint)) continue;
    const curve = state.curves.get(mint);
    const s = stats.get(mint);
    if (curve === undefined || s === undefined || curve.complete) continue;
    if (curve.created_slot === null) continue;
    const age = batch.slot - curve.created_slot;
    if (age < 0 || age > MAX_AGE_SLOTS) continue;
    const realReserve = Number(curve.real_quote_reserves) / LAMPORTS;
    if (realReserve < MIN_REAL_RESERVE_SOL || realReserve > MAX_REAL_RESERVE_SOL) continue;
    if (s.buyers.size < MIN_BUYERS) continue;
    if (s.buys + s.sells < MIN_TRADES) continue;
    if (s.creatorSold) continue;
    const ratio = s.buyVol / Math.max(s.sellVol, 0.001);
    if (ratio < MIN_BUY_SELL_RATIO) continue;
    const price = priceOf(curve.virtual_quote_reserves, curve.virtual_token_reserves);
    if (s.firstPrice <= 0 || price <= 0) continue;
    const runup = price / s.firstPrice;
    if (runup < MIN_RUNUP || runup > MAX_RUNUP) continue;
    const cap = state.maxBuyLamports(mint);
    const target = BigInt(Math.round(TARGET_BUY_SOL * LAMPORTS));
    const size = cap < target ? (cap * 95n) / 100n : target;
    if (size < BigInt(Math.round(MIN_BUY_SOL * LAMPORTS))) continue;
    // Score: broad buyer base + buy pressure, penalise how far it already ran.
    const score = s.buyers.size * 2 + ratio * 3 + Math.min(realReserve, 30) - (runup - 1) * 10;
    out.push({ mint, score, sizeLamports: size });
  }
  out.sort((a, b) => b.score - a.score || (a.mint < b.mint ? -1 : 1));
  return out;
}

await runBot({
  onBatch(state: BotState, batch: Batch): OrderInput[] {
    const touched = ingest(batch);
    const orders = exitOrders(state, batch);
    let slots = state.hello.caps.max_open_positions - state.committedPositionCount();
    // Positions we just decided to sell still occupy a slot until the fill lands.
    let cash = state.freeCashLamports();
    for (const c of entryCandidates(state, batch, touched)) {
      if (slots <= 0 || orders.length >= state.hello.caps.max_orders_per_batch) break;
      const need = c.sizeLamports + state.txFeeLamports();
      if (need > cash) continue;
      cash -= need;
      slots -= 1;
      orders.push({ side: 'buy', mint: c.mint, quote_lamports: c.sizeLamports, max_slippage_bps: BUY_SLIPPAGE_BPS });
    }
    return orders;
  },
});
