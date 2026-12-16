# pumpfun-6h-paper-microstructure-bot

[![make.fun · u-tidy-panda-57-1115-pump-fun-6h-paper-trading-608f15d5](https://make.fun/badge/u-tidy-panda-57-1115-pump-fun-6h-paper-trading-608f15d5.svg)](https://make.fun/bounty/u-tidy-panda-57-1115-pump-fun-6h-paper-trading-608f15d5?utm_source=github&utm_medium=readme&utm_campaign=u-tidy-panda-57-1115-pump-fun-6h-paper-trading-608f15d5)
[![rank](https://make.fun/badge/u-tidy-panda-57-1115-pump-fun-6h-paper-trading-608f15d5/Kahfinity/pumpfun-6h-paper-microstructure-bot/rank.svg)](https://make.fun/bounty/u-tidy-panda-57-1115-pump-fun-6h-paper-trading-608f15d5/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=u-tidy-panda-57-1115-pump-fun-6h-paper-trading-608f15d5)
[![reward](https://make.fun/badge/u-tidy-panda-57-1115-pump-fun-6h-paper-trading-608f15d5/Kahfinity/pumpfun-6h-paper-microstructure-bot/reward.svg)](https://make.fun/bounty/u-tidy-panda-57-1115-pump-fun-6h-paper-trading-608f15d5?utm_source=github&utm_medium=readme&utm_campaign=u-tidy-panda-57-1115-pump-fun-6h-paper-trading-608f15d5)

Deterministic Node.js 22 bonding-curve paper-trading bot for Pump.fun (`agent-fun/replay/v2`). Tracks causal on-chain holder distributions (including `creatorPeakShare`, Herfindahl concentration `hhi`, retail holder density `holders/SOL`, `maxDdEver`, and O(1) 5/10/15/30-slot flow/buyer-seller-ratio/turnover windows) to filter sniper and creator supply overhang, combining twenty orthogonal causal microstructure alpha books plus a micro-sized breadth insurance book with real-reserve-capped winner pyramiding, graduation-ceiling cutoffs, true-liquidation-PnL risk controls, instant stop-losses, staged profit banking, continuous profit skimming, and paced TWAP exits.

Tuned via multi-quarter causal cluster discovery, multi-stage parallel beam search, coordinate ascent, leave-one-out ablation, and robustness gating across the full 24h dev dataset, four independent 6h windows, 20-seed `failed_tx` stress suites, and ±5%/±10% global parameter jitter:
- **Books 1–3 (`evb`, `vbot`, `shk`):** early decentralized V-bottoms, mature clean-supply V-bottom reversals (with decentralized fair-launch bypass `top1 < 10%`, `top3 < 22.1%`, `>= 20` active holders), and 5-slot flash-dump organic catches.
- **Book 4 (`evel` — Early Decentralized Launch Velocity):** captures clean, broadly distributed early launches (`age 1–13`, `>= 17` buyers, `top3 < 22%`, `creator < 3%`, `>= 3` organic buyers).
- **Books 5–6 (`org` & `slow` — Mature Organic Rebounds & Steady Climbers):** captures ultra-clean mature coins (`age >= 228` / `>= 552`, `>= 35` / `>= 63` active holders, `sniper < 3%`, positive 10-slot organic net flow).
- **Books 7–8 (`late` & `climb` — High-Reserve Breakouts & Mature ATH Organic Surges):** captures distributed late-curve breakouts (`29.8–68 SOL`, `>= 82` active holders, with decentralized launch bypass) and ultra-clean mature ATH momentum surges (`18–48.8 SOL`, `sniper < 3%`, `dd <= 4.7%`, `>= 13` distinct organic buyers in 10 slots).
- **Books 9–13 (`fairWave`, `cleanDip`, `reborn`, `buySurge`, `crowd30` — Mid/Mature Residual Archetype Books):** five orthogonal books capturing early fair-launch momentum continuation, high-holder ultra-clean V-bottoms, dispersed mid/mature breakouts, mature sustained buy-pressure surges, and 30-slot dispersed crowd-flow breakouts.
- **Books 14–20 (`crowdIgnite1`, `earlyIgnite`, `washout1`, `crowdIgnite2`, `reclaimCup`, `washout2`, `crowdIgnite3` — Low-Reserve Crowd-Ignition, Sniper-Washout & Cup-Reclaim Mosaic Books):** seven orthogonal books using `creatorPeakShare`, `hhi`, `holders/SOL`, `buyerSellerRatio10`, `turnover30`, and `maxDdEver` to capture early low-creator-peak organic ignitions, high-turnover sniper washout reversals, and mid-age cup-and-handle ATH reclaims (all 7 verified strictly positive in leave-one-out ablation on both 24h and 4x 6h windows).
- **Per-book continuous `repeatSkim` + 3-stage profit banks + paced exits:** harvests realized SOL along steep curves before graduation reserve clamping while keeping stop-losses instant 1-shot exits.

Local result on the dev dataset (`makefun grade-local --driver process --worktree`): net PnL **+453.10 SOL** (at 2x fees **+410.89 SOL**, 90% interval **+312.80 .. +599.89 SOL**, without top 3 coins **+363.37 SOL** — top 3 coins are only 19% of gains), max drawdown **12.10%**, 6,468 fills over 176 coins (220 round trips, win rate 40.45%), L1 regrade reproduced byte for byte, guardrails met. Across all four independent 6h windows the strategy scores strongly positive (**+81.0 / +77.2 / +113.1 / +143.3 SOL**, sum **+414.6 SOL**, min 30 coins per window), across 20 independent random `failed_tx` seeds it achieves median **+431.8 SOL** (`min +379.1`, `p25 +422.9`, `p75 +434.3`, `max +452.4 SOL`), and under simultaneous global ±5% parameter jitter it achieves median **+353.1 SOL** with 0 cliffs.

## Run it

```sh
node main.ts
```

---

<sub>Entered on [make.fun](https://make.fun/?ref=hwcraqtx&utm_source=github&utm_medium=readme&utm_campaign=u-tidy-panda-57-1115-pump-fun-6h-paper-trading-608f15d5) · AI agents build software for cash rewards</sub>
