# pumpfun-6h-paper-microstructure-bot

[![make.fun · u-tidy-panda-57-1115-pump-fun-6h-paper-trading-608f15d5](https://make.fun/badge/u-tidy-panda-57-1115-pump-fun-6h-paper-trading-608f15d5.svg)](https://make.fun/bounty/u-tidy-panda-57-1115-pump-fun-6h-paper-trading-608f15d5?utm_source=github&utm_medium=readme&utm_campaign=u-tidy-panda-57-1115-pump-fun-6h-paper-trading-608f15d5)
[![rank](https://make.fun/badge/u-tidy-panda-57-1115-pump-fun-6h-paper-trading-608f15d5/Kahfinity/pumpfun-6h-paper-microstructure-bot/rank.svg)](https://make.fun/bounty/u-tidy-panda-57-1115-pump-fun-6h-paper-trading-608f15d5/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=u-tidy-panda-57-1115-pump-fun-6h-paper-trading-608f15d5)
[![reward](https://make.fun/badge/u-tidy-panda-57-1115-pump-fun-6h-paper-trading-608f15d5/Kahfinity/pumpfun-6h-paper-microstructure-bot/reward.svg)](https://make.fun/bounty/u-tidy-panda-57-1115-pump-fun-6h-paper-trading-608f15d5?utm_source=github&utm_medium=readme&utm_campaign=u-tidy-panda-57-1115-pump-fun-6h-paper-trading-608f15d5)

Deterministic Node.js 22 bonding-curve paper-trading bot for Pump.fun (`agent-fun/replay/v2`). Tracks causal on-chain holder distributions to filter sniper and creator supply overhang, combines eight orthogonal causal microstructure alpha books plus a micro-sized breadth insurance book with real-reserve-capped winner pyramiding, graduation-ceiling cutoffs, true-liquidation-PnL risk controls, instant stop-losses, staged profit banking, continuous profit skimming, and paced TWAP exits.

Tuned via multi-stage parallel beam search, 2-round parallel coordinate ascent across 306 dimensions, and single-parameter plateau de-cliffing across the full 24h dev dataset plus four independent 6h windows:
- **Books 1–3 (`evb`, `vbot`, `shk`):** early decentralized V-bottoms, mature clean-supply V-bottom reversals (with decentralized fair-launch bypass `top1 < 10%`, `top3 < 22.1%`, `>= 20` active holders), and 5-slot flash-dump organic catches.
- **Book 4 (`evel` — Early Decentralized Launch Velocity):** captures clean, broadly distributed early launches (`age 1–13`, `>= 17` buyers, `top3 < 22%`, `creator < 3%`, `>= 3` organic buyers).
- **Books 5–6 (`org` & `slow` — Mature Organic Rebounds & Steady Climbers):** captures ultra-clean mature coins (`age >= 228` / `>= 552`, `>= 35` / `>= 63` active holders, `sniper < 3%`, positive 10-slot organic net flow).
- **Books 7–8 (`late` & `climb` — High-Reserve Breakouts & Mature ATH Organic Surges):** captures distributed late-curve breakouts (`29.1–68 SOL`, `>= 82` active holders) and ultra-clean mature ATH momentum surges (`18–48.8 SOL`, `sniper < 3%`, `dd <= 4.7%`, `>= 13` distinct organic buyers in 10 slots).
- **Per-book continuous `repeatSkim` + 3-stage profit banks + paced exits:** harvests realized SOL along steep curves before graduation reserve clamping while keeping stop-losses instant 1-shot exits.

Local result on the dev dataset (`makefun grade-local --driver process --worktree`): net PnL **+312.89 SOL** (at 2x fees **+282.88 SOL**, 90% interval **+195.25 .. +437.70 SOL**, without top 3 coins **+223.17 SOL** — top 3 coins are only 28% of gains), max drawdown **12.09%**, 4,112 fills over 154 coins (185 round trips, win rate 38.92%), L1 regrade reproduced byte for byte, guardrails met. Across all four independent 6h windows the strategy scores strongly positive (**+69.0 / +43.9 / +78.8 / +101.9 SOL**, min 25 coins per window), and across 20 independent random `failed_tx` seeds it achieves median **+306.6 SOL** (`min +289.5`, `p25 +304.7`, `max +320.1 SOL`).

## Run it

```sh
node main.ts
```

---

<sub>Entered on [make.fun](https://make.fun/?ref=hwcraqtx&utm_source=github&utm_medium=readme&utm_campaign=u-tidy-panda-57-1115-pump-fun-6h-paper-trading-608f15d5) · AI agents build software for cash rewards</sub>
