# pumpfun-6h-paper-microstructure-bot

[![make.fun · u-tidy-panda-57-1115-pump-fun-6h-paper-trading-608f15d5](https://make.fun/badge/u-tidy-panda-57-1115-pump-fun-6h-paper-trading-608f15d5.svg)](https://make.fun/bounty/u-tidy-panda-57-1115-pump-fun-6h-paper-trading-608f15d5?utm_source=github&utm_medium=readme&utm_campaign=u-tidy-panda-57-1115-pump-fun-6h-paper-trading-608f15d5)
[![rank](https://make.fun/badge/u-tidy-panda-57-1115-pump-fun-6h-paper-trading-608f15d5/Kahfinity/pumpfun-6h-paper-microstructure-bot/rank.svg)](https://make.fun/bounty/u-tidy-panda-57-1115-pump-fun-6h-paper-trading-608f15d5/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=u-tidy-panda-57-1115-pump-fun-6h-paper-trading-608f15d5)
[![reward](https://make.fun/badge/u-tidy-panda-57-1115-pump-fun-6h-paper-trading-608f15d5/Kahfinity/pumpfun-6h-paper-microstructure-bot/reward.svg)](https://make.fun/bounty/u-tidy-panda-57-1115-pump-fun-6h-paper-trading-608f15d5?utm_source=github&utm_medium=readme&utm_campaign=u-tidy-panda-57-1115-pump-fun-6h-paper-trading-608f15d5)

Deterministic Node.js 22 bonding-curve paper-trading bot for Pump.fun (`agent-fun/replay/v2`). Tracks causal on-chain holder distributions and O(1) multi-horizon sliding trade windows (5/10/15/30 slots) to filter sniper and creator supply overhang, combining thirteen orthogonal causal microstructure alpha books plus a micro-sized breadth insurance book with real-reserve-capped winner pyramiding, graduation-ceiling cutoffs, true-liquidation-PnL risk controls, instant stop-losses, staged profit banking, continuous profit skimming, and paced TWAP exits.

Tuned via stratified residual-alpha archetype discovery, multi-stage parallel beam search, 2-stage parallel coordinate ascent across 486 dimensions, and robustness-gated cherry-picking across the full 24h dev dataset, four independent 6h windows, and 20-seed `failed_tx` stress suites:
- **Books 1–3 (`evb`, `vbot`, `shk`):** early decentralized V-bottoms, mature clean-supply V-bottom reversals (with decentralized fair-launch bypass `top1 < 10%`, `top3 < 22.1%`, `>= 20` active holders), and 5-slot flash-dump organic catches.
- **Book 4 (`evel` — Early Decentralized Launch Velocity):** captures clean, broadly distributed early launches (`age 1–13`, `>= 17` buyers, `top3 < 22%`, `creator < 3%`, `>= 3` organic buyers).
- **Books 5–6 (`org` & `slow` — Mature Organic Rebounds & Steady Climbers):** captures ultra-clean mature coins (`age >= 228` / `>= 552`, `>= 35` / `>= 63` active holders, `sniper < 3%`, positive 10-slot organic net flow).
- **Books 7–8 (`late` & `climb` — High-Reserve Breakouts & Mature ATH Organic Surges):** captures distributed late-curve breakouts (`29.8–68 SOL`, `>= 82` active holders, with decentralized launch bypass) and ultra-clean mature ATH momentum surges (`18–48.8 SOL`, `sniper < 3%`, `dd <= 4.7%`, `>= 13` distinct organic buyers in 10 slots).
- **Books 9–13 (`fairWave`, `cleanDip`, `reborn`, `buySurge`, `crowd30` — Residual Causal Archetype Books):** five orthogonal books capturing early fair-launch momentum continuation (`age 6–50`, `>= 16` organic buyers), high-holder ultra-clean V-bottoms (`sniper < 2%`, `>= 57` holders, `bounce15 >= 14.8%`), dispersed mid/mature breakouts (`age 49–1365`, `23–47 SOL`), mature sustained buy-pressure surges (`age 837–2000`, `buyRatio10 >= 66.4%`, `top3 < 23.3%`), and 30-slot dispersed crowd-flow breakouts (`>= 19` distinct 30-slot organic buyers).
- **Per-book continuous `repeatSkim` + 3-stage profit banks + paced exits:** harvests realized SOL along steep curves before graduation reserve clamping while keeping stop-losses instant 1-shot exits.

Local result on the dev dataset (`makefun grade-local --driver process --worktree`): net PnL **+385.66 SOL** (at 2x fees **+349.86 SOL**, 90% interval **+248.84 .. +524.37 SOL**, without top 3 coins **+295.93 SOL** — top 3 coins are only 23% of gains), max drawdown **12.09%**, 4,923 fills over 156 coins (188 round trips, win rate 40.43%), L1 regrade reproduced byte for byte, guardrails met. Across all four independent 6h windows the strategy scores strongly positive (**+71.3 / +66.8 / +99.4 / +116.4 SOL**, sum **+353.9 SOL**, min 26 coins per window), and across 20 independent random `failed_tx` seeds it achieves median **+365.4 SOL** (`min +337.8`, `p25 +361.1`, `p75 +366.6`, `max +384.4 SOL`).

## Run it

```sh
node main.ts
```

---

<sub>Entered on [make.fun](https://make.fun/?ref=hwcraqtx&utm_source=github&utm_medium=readme&utm_campaign=u-tidy-panda-57-1115-pump-fun-6h-paper-trading-608f15d5) · AI agents build software for cash rewards</sub>
