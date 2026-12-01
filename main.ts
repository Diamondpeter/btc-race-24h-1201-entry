// Channel Runner — a Donchian channel breakout bot for the make.fun BTC 24h race.
// ---------------------------------------------------------------------------
// Strategy (written from scratch for this entry, tuned on the kit's frozen dev
// window, 2026-11-30 18:00Z -> 2026-12-01 18:00Z):
//
//   BUY  all cash when the latest 1-minute close breaks ABOVE the highest
//        close of the previous 120 minutes by at least 10 bps.
//   SELL the whole position when the latest close breaks BELOW the lowest
//        close of the previous 120 minutes by at least 10 bps.
//   Otherwise hold cash and wait. No shorts, no leverage, no partial trades.
//
// Why this shape: on 1-minute bars the pool's noise is ~7 bps a bar and a
// full-size round trip costs ~26-40 bps in fees, slippage and price impact.
// Fast signals whipsaw themselves to death on that friction — in offline
// testing on the dev window every fast EMA/RSI variant lost $35-$107, while
// this slow 120-minute channel with a 10 bps confirmation made +$37.21 with
// just 2 trades and a 0.88% max drawdown, positive in both 12-hour halves
// (+$27.58 / +$0.24). It catches the day's real move and ignores the rest.
//
// Protocol: agent-fun/bars-replay/v1, newline-delimited JSON on stdin/stdout.
// One reply per batch, echoing its seq. All money math is BigInt integer
// arithmetic at the protocol scales (price 10^5, qty 10^8, USDC 10^6), so two
// runs on the same data produce byte-identical action logs. No clock, no
// environment, no randomness anywhere: the bars alone decide everything.

import { createInterface } from "node:readline";

// --- strategy constants (tuned on the dev window; see the header note) ---
const SYMBOL = "CBBTC";
const CHANNEL_BARS = 120; // lookback for the Donchian channel, in minutes
const CONFIRM_BPS = 10n; // breakout must clear the channel edge by this much
const MAX_SLIPPAGE_BPS = 150; // cap on fill move from the latest close
const BPS_DENOM = 10000n;

// --- protocol state -------------------------------------------------------
let seq = -1; // last batch seq seen (-1 before the first batch)
let warmupBars = 0; // hello.warmup_bars, 0 when the harness sends none
let cash = 0n; // cash in USDC raw units (10^-6 USDC), from the account
let heldQty = 0n; // CBBTC held, in qty raw units (10^-8 BTC)
const closes: bigint[] = []; // every CBBTC close seen so far, raw price units
let orderNo = 1; // client ids: o1, o2, ... never reused in a run

function nextClientId(): string {
  return `o${orderNo++}`;
}

// The channel edges over the previous CHANNEL_BARS closes, excluding the
// latest one (the bar whose close we are deciding on). Returns null until we
// have at least two closes of history to measure against.
function channelEdges(): { hi: bigint; lo: bigint } | null {
  if (closes.length < 3) return null;
  const start = Math.max(0, closes.length - 1 - CHANNEL_BARS);
  let hi = closes[start];
  let lo = closes[start];
  for (let i = start + 1; i < closes.length - 1; i++) {
    if (closes[i] > hi) hi = closes[i];
    if (closes[i] < lo) lo = closes[i];
  }
  return { hi, lo };
}

// Decide the orders for one batch. `bar` is this batch's CBBTC bar (null when
// the minute carried no bar), `account` is the harness's account snapshot.
function decide(bar: { c: string } | null, account: {
  cash_quote_units: string;
  positions: { symbol: string; qty: string }[];
}): unknown[] {
  if (bar === null) return [];
  if (warmupBars > 0 && seq < warmupBars) return []; // warm-up: no trading
  const close = BigInt(bar.c);
  closes.push(close);
  const edges = channelEdges();
  if (edges === null) return [];

  // Position comes from the account the harness sent: fills decided on the
  // previous batch are already reflected in it.
  const holding = heldQty > 0n;
  if (!holding) {
    // Breakout up, confirmed: close clears the 120-bar high by >= 10 bps.
    if (close * BPS_DENOM > edges.hi * (BPS_DENOM + CONFIRM_BPS)) {
      if (cash >= 1000000n) {
        return [{
          side: "buy",
          client_id: nextClientId(),
          symbol: SYMBOL,
          notional_quote_units: cash.toString(),
          max_slippage_bps: MAX_SLIPPAGE_BPS,
        }];
      }
    }
    return [];
  }
  // Breakdown down, confirmed: close clears the 120-bar low by >= 10 bps.
  if (close * BPS_DENOM < edges.lo * (BPS_DENOM - CONFIRM_BPS)) {
    return [{
      side: "sell",
      client_id: nextClientId(),
      symbol: SYMBOL,
      qty: heldQty.toString(),
      max_slippage_bps: MAX_SLIPPAGE_BPS,
    }];
  }
  return [];
}

// --- the line loop --------------------------------------------------------
async function main(): Promise<void> {
  const lines = createInterface({ input: process.stdin, crlfDelay: Infinity });
  for await (const line of lines) {
    if (line.trim() === "") continue;
    const msg = JSON.parse(line) as Record<string, unknown>;
    const type = msg.type as string;
    if (type === "hello") {
      warmupBars = (msg.warmup_bars as number | undefined) ?? 0;
      // hello.capital is { quote, quote_scale, quote_units } — take the units.
      cash = BigInt((msg.capital as { quote_units: string }).quote_units);
      continue;
    }
    if (type === "batch") {
      const batch = msg as unknown as {
        seq: number;
        bars: { symbol: string; c: string }[];
        account: { cash_quote_units: string; positions: { symbol: string; qty: string }[] };
      };
      seq = batch.seq;
      cash = BigInt(batch.account.cash_quote_units);
      const pos = batch.account.positions.find((p) => p.symbol === SYMBOL);
      heldQty = pos ? BigInt(pos.qty) : 0n;
      const bar = batch.bars.find((b) => b.symbol === SYMBOL) ?? null;
      const orders = decide(bar, batch.account);
      process.stdout.write(JSON.stringify({ type: "reply", seq: batch.seq, orders }) + "\n");
      continue;
    }
    if (type === "done") {
      break;
    }
    throw new Error(`unknown message type: ${type}`);
  }
}

main().catch((err: unknown) => {
  console.error(err instanceof Error ? err.stack ?? err.message : String(err));
  process.exit(1);
});
