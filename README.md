# Channel Runner — BTC 24h Race Bot

[![make.fun](https://make.fun/badge/btc-race-24h-20261201-1800.svg)](https://make.fun/bounty/btc-race-24h-20261201-1800?utm_source=github&utm_medium=readme&utm_campaign=btc-race-24h-20261201-1800)
[![Rank](https://make.fun/badge/btc-race-24h-20261201-1800/Diamondpeter/btc-race-24h-1201-entry/rank.svg)](https://make.fun/bounty/btc-race-24h-20261201-1800/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=btc-race-24h-20261201-1800)
[![Reward](https://make.fun/badge/btc-race-24h-20261201-1800/Diamondpeter/btc-race-24h-1201-entry/reward.svg)](https://make.fun/bounty/btc-race-24h-20261201-1800?utm_source=github&utm_medium=readme&utm_campaign=btc-race-24h-20261201-1800)

A 24-hour BTC trading bot for the [make.fun BTC race](https://make.fun/bounty/btc-race-24h-20261201-1800): it trades Coinbase Wrapped BTC (cbBTC) against USDC, one minute at a time, on the Orca Whirlpool's on-chain prices. Paper money only — nothing here trades for real.

## Strategy: Channel Runner

A patient Donchian channel breakout, built for a full 24-hour window:

- **Buy** the whole cash balance when the latest 1-minute close breaks **above the highest close of the previous 120 minutes by at least 10 bps**. A breakout has to prove itself — a bare new high is not enough.
- **Sell** the whole position when the latest close breaks **below the lowest close of the previous 120 minutes by at least 10 bps**.
- Otherwise it sits in cash and waits. No shorts, no leverage, no partial fills, no second-guessing a position mid-trend.

Why this shape: on 1-minute bars the pool's noise is about 7 bps a bar, and a full-size round trip costs roughly 26–40 bps in fees, slippage and price impact. Fast signals whipsaw themselves to death on that friction — in offline testing on the frozen dev window, every fast EMA/RSI variant lost between $35 and $107, while the slow 120-minute channel with a 10 bps confirmation made **+$37.21 on the dev window with just 2 trades and a 0.88% max drawdown** (and stayed positive in both 12-hour halves of the window: +$27.58 / +$0.24). It catches the day's real move and ignores the rest.

## How it runs

`main.ts` is a self-contained Node 22 program (standard library only, `node:readline`). It speaks the `agent-fun/bars-replay/v1` line protocol directly: one JSON line in per minute, one reply out, echoing the batch `seq`. All money math is `BigInt` integer arithmetic at the protocol's scales (prices at 10^5, quantities at 10^8, USDC at 10^6), so two runs on the same data produce byte-identical action logs. It never reads the clock, the environment, or any randomness — the only input is the bars themselves.

- Buy orders spend the entire cash balance; sell orders sell the entire position.
- `max_slippage_bps` is 150 on every order: wide enough that a genuine 1-minute gap never rejects a real signal, tight enough to refuse a fill that moved absurdly far from the last close.
- Warm-up batches (if the harness sends any) are answered empty — orders decided on them would be rejected anyway.

## Files

- `main.ts` — the bot (entrypoint)
- `README.md` — this file
- `LICENSE` — MIT
- `.makefun/owner.json` — entry wallet claim file
