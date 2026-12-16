// Deterministic Pump.fun bonding-curve trading bot (agent-fun/replay/v2)
// v3: Thirteen-Book Causal Microstructure Portfolio Engine
// Extends the 8 core books (evb, vbot, shk, evel, org, slow, late, climb) with 5 orthogonal
// residual-boosted causal alpha books discovered via Monte Carlo search + beam refinement +
// parallel coordinate ascent + robustness cherry-picking:
//   - Book 9  (fairWave): Early Fair-Launch Momentum Continuation (age 6..50, strong organic net10)
//   - Book 10 (cleanDip): High-Holder Ultra-Clean V-Bottom Reversal (sniper < 2%, holders >= 57)
//   - Book 11 (reborn):   Dispersed Mid/Mature Breakout (age 49..1365, low top1/top3, strong net10)
//   - Book 12 (buySurge): Mature Sustained Buy-Pressure Surge (buys10 >= 13, buyRatio10 >= 66.4%)
//   - Book 13 (crowd30):  30-Slot Dispersed Crowd-Flow Breakout (uob30 >= 19, net30 >= 7.08 SOL)
// Plus winner-only pyramiding caps (winMaxAddRealSol, winAddWinSlots), O(1) sliding-window compaction,
// decentralized launch bypass for late entries, flow-gated time holds, and market-gain stale guards.
// Pure Node.js 22 stdlib, zero external dependencies, zero network access, 100% deterministic.

import * as readline from 'node:readline';

const LAMPORTS_PER_SOL = 1_000_000_000n;
const BPS = 10_000n;
const IS_LAB = Boolean((globalThis as { __MAKEFUN_LAB__?: boolean }).__MAKEFUN_LAB__);

interface HelloPacket {
  type: 'hello';
  protocol: string;
  seed: string;
  capital: { lamports: string };
  caps: {
    max_open_positions: number;
    max_order_bps_of_real_reserve: number;
    max_orders_per_batch: number;
    shorts: boolean;
    leverage: boolean;
  };
  latency_slots: number;
  fees: {
    protocol_bps_fallback: number;
    creator_bps_fallback: number;
    base_fee_lamports: string;
    priority_fee_lamports: string;
    failed_tx_bps: number;
  };
}

interface TradeEvt {
  event: 'TradeEvent';
  mint: string;
  sol_amount: string;
  token_amount: string;
  is_buy: boolean;
  user: string;
  timestamp: string;
  virtual_sol_reserves: string;
  virtual_token_reserves: string;
  real_sol_reserves: string;
  real_token_reserves: string;
  slot: number;
}

interface CreateEvt {
  event: 'CreateEvent';
  mint: string;
  user: string;
  creator?: string;
  slot: number;
}

interface CompleteEvt {
  event: 'CompleteEvent';
  mint: string;
  slot: number;
}

type ReplayEvt = TradeEvt | CreateEvt | CompleteEvt;

interface MarkSnapshot {
  mint: string;
  slot: number;
  virtual_token_reserves: string;
  virtual_quote_reserves: string;
  real_token_reserves: string;
  real_quote_reserves: string;
}

interface FillRecord {
  client_id: string;
  mint: string;
  side: 'buy' | 'sell';
  status: 'filled' | 'rejected' | 'failed';
  reason: string | null;
  decided_slot: number;
  slot: number;
  quote_lamports: string;
  token_amount: string;
  fee_lamports: string;
  tx_fee_lamports: string;
}

interface PositionSnapshot {
  mint: string;
  token_amount: string;
  cost_lamports: string;
}

interface BatchPacket {
  type: 'batch';
  seq: number;
  slot: number;
  events: ReplayEvt[];
  marks: MarkSnapshot[];
  fills: FillRecord[];
  account: {
    cash_lamports: string;
    positions: PositionSnapshot[];
  };
}

interface DonePacket {
  type: 'done';
  seq: number;
  reason: string;
}

type InboundPacket = HelloPacket | BatchPacket | DonePacket;

interface OutBuyOrder {
  side: 'buy';
  client_id: string;
  mint: string;
  quote_lamports: string;
  max_slippage_bps: number;
}

interface OutSellOrder {
  side: 'sell';
  client_id: string;
  mint: string;
  token_amount: string;
  max_slippage_bps: number;
}

type OutOrder = OutBuyOrder | OutSellOrder;

export type BookId =
  | 'evb'
  | 'vbot'
  | 'shk'
  | 'evel'
  | 'org'
  | 'slow'
  | 'late'
  | 'climb'
  | 'fairWave'
  | 'cleanDip'
  | 'reborn'
  | 'buySurge'
  | 'crowd30'
  | 'crowdIgnite1'
  | 'earlyIgnite'
  | 'washout1'
  | 'crowdIgnite2'
  | 'reclaimCup'
  | 'washout2'
  | 'crowdIgnite3'
  | 'breadth';

type ExitKind = '' | 'pgrad' | 'tp' | 'sl' | 'trail' | 'stale' | 'time';

export interface BookConfig {
  posEqFrac: number;
  realSolFrac: number;
  maxAddRealSol: bigint;
  winMaxAddRealSol: bigint;
  initBurstAdds: number;
  maxAdds: number;
  addWinSlots: number;
  winAddWinSlots: number;
  minGreenAddGain: number;
  maxAddGain: number;
  tp: number;
  sl: number;
  trailAct: number;
  trailDrop: number;
  staleSlots: number;
  staleMinGain: number;
  staleMaxMktGain: number;
  maxHoldSlots: number;
  timeKeepNet10: number;
  bank1Gain: number;
  bank1Frac: number;
  bank2Gain: number;
  bank2Frac: number;
  bank3Gain: number;
  bank3Frac: number;
  repeatSkimGain: number;
  repeatSkimFrac: number;
  repeatSkimCd: number;
  sellImpactBps: number;
  defSellImpactBps: number;
  pgradSellImpactBps: number;
  winBoostGain: number;
  winPoolMult: number;
  preGradExitRSol: bigint;
}

const DISABLED_BANKS = {
  bank1Gain: 99,
  bank1Frac: 0,
  bank2Gain: 99,
  bank2Frac: 0,
  bank3Gain: 99,
  bank3Frac: 0,
  repeatSkimGain: 99,
  repeatSkimFrac: 0,
  repeatSkimCd: 999,
};

const NEUTRAL_EXT = {
  staleMaxMktGain: 99,
  timeKeepNet10: 999,
};

export const DEFAULT_BOOK_CFG: Record<BookId, BookConfig> = {
  evb: {
    posEqFrac: 0.854,
    realSolFrac: 0.4877,
    maxAddRealSol: 46_000_000_000n,
    winMaxAddRealSol: 46_000_000_000n,
    initBurstAdds: 2,
    maxAdds: 500,
    addWinSlots: 290,
    winAddWinSlots: 290,
    minGreenAddGain: 0.055,
    maxAddGain: 2.184,
    tp: 3.75,
    sl: 0.19,
    trailAct: 3.4,
    trailDrop: 0.225,
    staleSlots: 95,
    staleMinGain: 0.05,
    maxHoldSlots: 910,
    bank1Gain: 0.5,
    bank1Frac: 0,
    bank2Gain: 3.5,
    bank2Frac: 0,
    bank3Gain: 1.5,
    bank3Frac: 0.15,
    repeatSkimGain: 0.95,
    repeatSkimFrac: 0.15,
    repeatSkimCd: 14,
    sellImpactBps: 185,
    defSellImpactBps: 290,
    pgradSellImpactBps: 185,
    winBoostGain: 0.112,
    winPoolMult: 3.865,
    preGradExitRSol: 77_286_584_000n,
    ...NEUTRAL_EXT,
  },
  vbot: {
    posEqFrac: 1.0,
    realSolFrac: 0.74,
    maxAddRealSol: 64_500_000_000n,
    winMaxAddRealSol: 64_500_000_000n,
    initBurstAdds: 3,
    maxAdds: 500,
    addWinSlots: 211,
    winAddWinSlots: 211,
    minGreenAddGain: -0.09,
    maxAddGain: 1.45,
    tp: 2.65,
    sl: 0.1398,
    trailAct: 0.63,
    trailDrop: 0.3,
    staleSlots: 110,
    staleMinGain: 0.015,
    maxHoldSlots: 400,
    bank1Gain: 0.5748,
    bank1Frac: 0.33,
    bank2Gain: 1.58,
    bank2Frac: 0,
    bank3Gain: 3.5,
    bank3Frac: 0,
    repeatSkimGain: 0.55,
    repeatSkimFrac: 0.5,
    repeatSkimCd: 16,
    sellImpactBps: 142,
    defSellImpactBps: 246,
    pgradSellImpactBps: 225,
    winBoostGain: 0.2656,
    winPoolMult: 1.93,
    preGradExitRSol: 79_600_000_000n,
    staleMaxMktGain: 99,
    timeKeepNet10: 1.5,
  },
  shk: {
    posEqFrac: 0.8184,
    realSolFrac: 1.215,
    maxAddRealSol: 52_000_000_000n,
    winMaxAddRealSol: 52_000_000_000n,
    initBurstAdds: 14,
    maxAdds: 500,
    addWinSlots: 498,
    winAddWinSlots: 498,
    minGreenAddGain: 0.013,
    maxAddGain: 3.771,
    tp: 4.05,
    sl: 0.146,
    trailAct: 0.77,
    trailDrop: 0.0295,
    staleSlots: 118,
    staleMinGain: 0.0467,
    maxHoldSlots: 1650,
    bank1Gain: 1.33,
    bank1Frac: 0,
    bank2Gain: 2.0,
    bank2Frac: 0,
    bank3Gain: 3.5,
    bank3Frac: 0,
    repeatSkimGain: 0.9,
    repeatSkimFrac: 0.15,
    repeatSkimCd: 9,
    sellImpactBps: 650,
    defSellImpactBps: 60,
    pgradSellImpactBps: 165,
    winBoostGain: 0.265,
    winPoolMult: 1.57,
    preGradExitRSol: 79_600_000_000n,
    ...NEUTRAL_EXT,
  },
  evel: {
    posEqFrac: 0.9735,
    realSolFrac: 0.4,
    maxAddRealSol: 46_679_394_760n,
    winMaxAddRealSol: 46_679_394_760n,
    initBurstAdds: 1,
    maxAdds: 500,
    addWinSlots: 518,
    winAddWinSlots: 518,
    minGreenAddGain: -0.19,
    maxAddGain: 3.25,
    tp: 1.62,
    sl: 0.19,
    trailAct: 0.8,
    trailDrop: 0.25,
    staleSlots: 98,
    staleMinGain: 0.032,
    maxHoldSlots: 375,
    bank1Gain: 0.309,
    bank1Frac: 0.25,
    bank2Gain: 1.62,
    bank2Frac: 0.5,
    bank3Gain: 2.95,
    bank3Frac: 0.33,
    repeatSkimGain: 0.9,
    repeatSkimFrac: 0.5,
    repeatSkimCd: 15,
    sellImpactBps: 195,
    defSellImpactBps: 99,
    pgradSellImpactBps: 264,
    winBoostGain: 0.25,
    winPoolMult: 3.0,
    preGradExitRSol: 81_000_000_000n,
    ...NEUTRAL_EXT,
  },
  org: {
    posEqFrac: 1.0,
    realSolFrac: 1.65,
    maxAddRealSol: 52_500_000_000n,
    winMaxAddRealSol: 52_500_000_000n,
    initBurstAdds: 1,
    maxAdds: 500,
    addWinSlots: 259,
    winAddWinSlots: 259,
    minGreenAddGain: -0.135,
    maxAddGain: 3.3,
    tp: 6.5,
    sl: 0.135,
    trailAct: 0.65,
    trailDrop: 0.22,
    staleSlots: 137,
    staleMinGain: 0.03,
    maxHoldSlots: 890,
    bank1Gain: 0.5778,
    bank1Frac: 0.5,
    bank2Gain: 1.8,
    bank2Frac: 0.33,
    bank3Gain: 3.5,
    bank3Frac: 0,
    repeatSkimGain: 0.85,
    repeatSkimFrac: 0.25,
    repeatSkimCd: 45,
    sellImpactBps: 120,
    defSellImpactBps: 62,
    pgradSellImpactBps: 185,
    winBoostGain: 0.35,
    winPoolMult: 1.0,
    preGradExitRSol: 76_000_000_000n,
    ...NEUTRAL_EXT,
  },
  slow: {
    posEqFrac: 0.43,
    realSolFrac: 0.7486,
    maxAddRealSol: 54_735_001_600n,
    winMaxAddRealSol: 54_735_001_600n,
    initBurstAdds: 4,
    maxAdds: 500,
    addWinSlots: 173,
    winAddWinSlots: 173,
    minGreenAddGain: 0.088,
    maxAddGain: 3.32,
    tp: 5.0,
    sl: 0.08,
    trailAct: 0.9759,
    trailDrop: 0.22,
    staleSlots: 90,
    staleMinGain: 0.08,
    maxHoldSlots: 2400,
    bank1Gain: 0.3,
    bank1Frac: 0.33,
    bank2Gain: 1.6,
    bank2Frac: 0.33,
    bank3Gain: 3.0,
    bank3Frac: 0,
    repeatSkimGain: 0.85,
    repeatSkimFrac: 0.25,
    repeatSkimCd: 32,
    sellImpactBps: 255,
    defSellImpactBps: 70,
    pgradSellImpactBps: 200,
    winBoostGain: 0.25,
    winPoolMult: 1.75,
    preGradExitRSol: 80_000_000_000n,
    ...NEUTRAL_EXT,
  },
  late: {
    posEqFrac: 0.9934,
    realSolFrac: 0.64,
    maxAddRealSol: 67_313_216_640n,
    winMaxAddRealSol: 67_313_216_640n,
    initBurstAdds: 5,
    maxAdds: 500,
    addWinSlots: 760,
    winAddWinSlots: 760,
    minGreenAddGain: 0.01,
    maxAddGain: 5.1,
    tp: 3.48,
    sl: 0.2354,
    trailAct: 0.55,
    trailDrop: 0.18,
    staleSlots: 87,
    staleMinGain: 0.0222,
    staleMaxMktGain: 0.22,
    maxHoldSlots: 660,
    timeKeepNet10: 999,
    bank1Gain: 0.22,
    bank1Frac: 0.33,
    bank2Gain: 1.2,
    bank2Frac: 0.33,
    bank3Gain: 2.5,
    bank3Frac: 0,
    repeatSkimGain: 0.45,
    repeatSkimFrac: 0.33,
    repeatSkimCd: 16,
    sellImpactBps: 151,
    defSellImpactBps: 56,
    pgradSellImpactBps: 220,
    winBoostGain: 0.15,
    winPoolMult: 3.953,
    preGradExitRSol: 80_500_000_000n,
  },
  climb: {
    posEqFrac: 0.93,
    realSolFrac: 0.375,
    maxAddRealSol: 71_000_000_000n,
    winMaxAddRealSol: 71_000_000_000n,
    initBurstAdds: 10,
    maxAdds: 500,
    addWinSlots: 215,
    winAddWinSlots: 215,
    minGreenAddGain: -0.1,
    maxAddGain: 4.0,
    tp: 5.35,
    sl: 0.2,
    trailAct: 1.01,
    trailDrop: 0.23,
    staleSlots: 130,
    staleMinGain: 0.057,
    maxHoldSlots: 700,
    bank1Gain: 1.13,
    bank1Frac: 0,
    bank2Gain: 1.3,
    bank2Frac: 0.33,
    bank3Gain: 2.8,
    bank3Frac: 0,
    repeatSkimGain: 0.6,
    repeatSkimFrac: 0.25,
    repeatSkimCd: 16,
    sellImpactBps: 110,
    defSellImpactBps: 171,
    pgradSellImpactBps: 200,
    winBoostGain: 0.325,
    winPoolMult: 2.71,
    preGradExitRSol: 80_000_000_000n,
    ...NEUTRAL_EXT,
  },
  // Book 9: Early Fair-Launch Momentum Continuation
  fairWave: {
    posEqFrac: 0.8601,
    realSolFrac: 3.2,
    maxAddRealSol: 65_000_000_000n,
    winMaxAddRealSol: 71_000_000_000n,
    initBurstAdds: 9,
    maxAdds: 500,
    addWinSlots: 484,
    winAddWinSlots: 150,
    minGreenAddGain: -0.02598,
    maxAddGain: 4.607,
    tp: 6.289,
    sl: 0.0825,
    trailAct: 1.305,
    trailDrop: 0.1862,
    staleSlots: 148,
    staleMinGain: 0.1161,
    maxHoldSlots: 1986,
    bank1Gain: 0.8548,
    bank1Frac: 0.5,
    bank2Gain: 1.2,
    bank2Frac: 0.33,
    bank3Gain: 3.0,
    bank3Frac: 0,
    repeatSkimGain: 99,
    repeatSkimFrac: 0.5,
    repeatSkimCd: 28,
    sellImpactBps: 467,
    defSellImpactBps: 106,
    pgradSellImpactBps: 235,
    winBoostGain: 0.09089,
    winPoolMult: 1.0,
    preGradExitRSol: 76_000_000_000n,
    ...NEUTRAL_EXT,
  },
  // Book 10: High-Holder Ultra-Clean V-Bottom Reversal
  cleanDip: {
    posEqFrac: 0.6008,
    realSolFrac: 3.2,
    maxAddRealSol: 48_000_000_000n,
    winMaxAddRealSol: 52_000_000_000n,
    initBurstAdds: 3,
    maxAdds: 500,
    addWinSlots: 135,
    winAddWinSlots: 423,
    minGreenAddGain: -0.1096,
    maxAddGain: 2.994,
    tp: 2.858,
    sl: 0.108,
    trailAct: 1.266,
    trailDrop: 0.1666,
    staleSlots: 294,
    staleMinGain: 0.01243,
    maxHoldSlots: 1270,
    bank1Gain: 0.6837,
    bank1Frac: 0.25,
    bank2Gain: 1.366,
    bank2Frac: 0.25,
    bank3Gain: 3.0,
    bank3Frac: 0,
    repeatSkimGain: 99,
    repeatSkimFrac: 0,
    repeatSkimCd: 10,
    sellImpactBps: 195,
    defSellImpactBps: 33,
    pgradSellImpactBps: 186,
    winBoostGain: 0.1249,
    winPoolMult: 1.914,
    preGradExitRSol: 76_000_000_000n,
    ...NEUTRAL_EXT,
  },
  // Book 11: Dispersed Mid/Mature Breakout
  reborn: {
    posEqFrac: 0.567,
    realSolFrac: 1.235,
    maxAddRealSol: 57_000_000_000n,
    winMaxAddRealSol: 54_000_000_000n,
    initBurstAdds: 5,
    maxAdds: 500,
    addWinSlots: 189,
    winAddWinSlots: 1116,
    minGreenAddGain: -0.1107,
    maxAddGain: 3.038,
    tp: 4.925,
    sl: 0.1313,
    trailAct: 0.48,
    trailDrop: 0.1526,
    staleSlots: 122,
    staleMinGain: 0.05534,
    maxHoldSlots: 1844,
    bank1Gain: 0.3499,
    bank1Frac: 0,
    bank2Gain: 1.914,
    bank2Frac: 0.5,
    bank3Gain: 3.0,
    bank3Frac: 0,
    repeatSkimGain: 0.55,
    repeatSkimFrac: 0,
    repeatSkimCd: 6,
    sellImpactBps: 251,
    defSellImpactBps: 49,
    pgradSellImpactBps: 179,
    winBoostGain: 0.1303,
    winPoolMult: 1.527,
    preGradExitRSol: 74_060_000_000n,
    ...NEUTRAL_EXT,
  },
  // Book 12: Mature Sustained Buy-Pressure Surge
  buySurge: {
    posEqFrac: 0.9011,
    realSolFrac: 2.45,
    maxAddRealSol: 66_000_000_000n,
    winMaxAddRealSol: 75_000_000_000n,
    initBurstAdds: 6,
    maxAdds: 500,
    addWinSlots: 753,
    winAddWinSlots: 394,
    minGreenAddGain: -0.2101,
    maxAddGain: 2.295,
    tp: 5.587,
    sl: 0.1405,
    trailAct: 0.9816,
    trailDrop: 0.1199,
    staleSlots: 183,
    staleMinGain: 0.02976,
    maxHoldSlots: 1672,
    bank1Gain: 0.6067,
    bank1Frac: 0,
    bank2Gain: 1.262,
    bank2Frac: 0.5,
    bank3Gain: 3.0,
    bank3Frac: 0,
    repeatSkimGain: 99,
    repeatSkimFrac: 0.25,
    repeatSkimCd: 33,
    sellImpactBps: 114,
    defSellImpactBps: 53,
    pgradSellImpactBps: 136,
    winBoostGain: 0.1616,
    winPoolMult: 2.662,
    preGradExitRSol: 78_000_000_000n,
    ...NEUTRAL_EXT,
  },
  // Book 13: 30-Slot Dispersed Crowd-Flow Breakout
  crowd30: {
    posEqFrac: 0.4433,
    realSolFrac: 1.426,
    maxAddRealSol: 68_000_000_000n,
    winMaxAddRealSol: 64_842_723_680n,
    initBurstAdds: 7,
    maxAdds: 500,
    addWinSlots: 776,
    winAddWinSlots: 366,
    minGreenAddGain: -0.08168,
    maxAddGain: 2.381,
    tp: 4.381,
    sl: 0.1663,
    trailAct: 1.235,
    trailDrop: 0.1857,
    staleSlots: 129,
    staleMinGain: 0.06205,
    maxHoldSlots: 690,
    bank1Gain: 0.688,
    bank1Frac: 0.33,
    bank2Gain: 1.357,
    bank2Frac: 0.33,
    bank3Gain: 3.0,
    bank3Frac: 0,
    repeatSkimGain: 99,
    repeatSkimFrac: 0,
    repeatSkimCd: 14,
    sellImpactBps: 141,
    defSellImpactBps: 66,
    pgradSellImpactBps: 252,
    winBoostGain: 0.3063,
    winPoolMult: 2.843,
    preGradExitRSol: 81_000_000_000n,
    ...NEUTRAL_EXT,
  },
  // Book 14: Micro-stake breadth probe (distinct-mint diversity guardrail)
  crowdIgnite1: {
    posEqFrac: 0.5795,
    realSolFrac: 0.9853,
    maxAddRealSol: 52_000_000_000n,
    winMaxAddRealSol: 68_000_000_000n,
    initBurstAdds: 1,
    maxAdds: 400,
    addWinSlots: 290,
    winAddWinSlots: 600,
    minGreenAddGain: 0.009728,
    maxAddGain: 3.5,
    tp: 4.5,
    sl: 0.1248,
    trailAct: 0.75,
    trailDrop: 0.22,
    staleSlots: 72,
    staleMinGain: 0.0161,
    maxHoldSlots: 950,
    bank1Gain: 0.55,
    bank1Frac: 0.33,
    bank2Gain: 1.464,
    bank2Frac: 0.33,
    bank3Gain: 3.0,
    bank3Frac: 0,
    repeatSkimGain: 0.75,
    repeatSkimFrac: 0.5,
    repeatSkimCd: 18,
    sellImpactBps: 102,
    defSellImpactBps: 132,
    pgradSellImpactBps: 191,
    winBoostGain: 0.2,
    winPoolMult: 2.152,
    preGradExitRSol: 75_235_901_000n,
    ...NEUTRAL_EXT,
  },
  earlyIgnite: {
    posEqFrac: 0.6238,
    realSolFrac: 2.285,
    maxAddRealSol: 61_369_494_720n,
    winMaxAddRealSol: 72_000_000_000n,
    initBurstAdds: 5,
    maxAdds: 500,
    addWinSlots: 420,
    winAddWinSlots: 800,
    minGreenAddGain: -0.18,
    maxAddGain: 4.5,
    tp: 5.5,
    sl: 0.1799,
    trailAct: 1.2,
    trailDrop: 0.2,
    staleSlots: 141,
    staleMinGain: 0.02,
    maxHoldSlots: 1300,
    bank1Gain: 0.7,
    bank1Frac: 0.25,
    bank2Gain: 1.8,
    bank2Frac: 0.33,
    bank3Gain: 3.0,
    bank3Frac: 0,
    repeatSkimGain: 99,
    repeatSkimFrac: 0,
    repeatSkimCd: 20,
    sellImpactBps: 120,
    defSellImpactBps: 49,
    pgradSellImpactBps: 199,
    winBoostGain: 0.1918,
    winPoolMult: 3.0,
    preGradExitRSol: 79_000_000_000n,
    ...NEUTRAL_EXT,
  },
  washout1: {
    posEqFrac: 0.5714,
    realSolFrac: 1.104,
    maxAddRealSol: 52_000_000_000n,
    winMaxAddRealSol: 80_000_000_000n,
    initBurstAdds: 1,
    maxAdds: 400,
    addWinSlots: 80,
    winAddWinSlots: 600,
    minGreenAddGain: -0.002759,
    maxAddGain: 2.96,
    tp: 4.5,
    sl: 0.1793,
    trailAct: 1.451,
    trailDrop: 0.22,
    staleSlots: 86,
    staleMinGain: 0.0773,
    maxHoldSlots: 753,
    bank1Gain: 0.55,
    bank1Frac: 0.5,
    bank2Gain: 0.85,
    bank2Frac: 0.33,
    bank3Gain: 3.0,
    bank3Frac: 0,
    repeatSkimGain: 0.75,
    repeatSkimFrac: 0.25,
    repeatSkimCd: 18,
    sellImpactBps: 145,
    defSellImpactBps: 78,
    pgradSellImpactBps: 190,
    winBoostGain: 0.2,
    winPoolMult: 4.237,
    preGradExitRSol: 78_500_000_000n,
    ...NEUTRAL_EXT,
  },
  crowdIgnite2: {
    posEqFrac: 0.4701,
    realSolFrac: 0.7235,
    maxAddRealSol: 53_081_594_800n,
    winMaxAddRealSol: 68_000_000_000n,
    initBurstAdds: 1,
    maxAdds: 400,
    addWinSlots: 338,
    winAddWinSlots: 615,
    minGreenAddGain: -0.1217,
    maxAddGain: 3.5,
    tp: 4.5,
    sl: 0.1359,
    trailAct: 0.75,
    trailDrop: 0.22,
    staleSlots: 137,
    staleMinGain: 0.03,
    maxHoldSlots: 240,
    bank1Gain: 0.3267,
    bank1Frac: 0.5,
    bank2Gain: 1.464,
    bank2Frac: 0.33,
    bank3Gain: 3.0,
    bank3Frac: 0,
    repeatSkimGain: 0.75,
    repeatSkimFrac: 0,
    repeatSkimCd: 18,
    sellImpactBps: 145,
    defSellImpactBps: 40,
    pgradSellImpactBps: 190,
    winBoostGain: 0.1726,
    winPoolMult: 2.152,
    preGradExitRSol: 75_235_901_000n,
    ...NEUTRAL_EXT,
  },
  reclaimCup: {
    posEqFrac: 0.7878,
    realSolFrac: 1.566,
    maxAddRealSol: 58_000_000_000n,
    winMaxAddRealSol: 70_000_000_000n,
    initBurstAdds: 3,
    maxAdds: 500,
    addWinSlots: 380,
    winAddWinSlots: 750,
    minGreenAddGain: -0.02,
    maxAddGain: 4.0,
    tp: 2.841,
    sl: 0.07,
    trailAct: 0.95,
    trailDrop: 0.22,
    staleSlots: 137,
    staleMinGain: 0.04236,
    maxHoldSlots: 1100,
    bank1Gain: 0.65,
    bank1Frac: 0,
    bank2Gain: 1.6,
    bank2Frac: 0.33,
    bank3Gain: 3.0,
    bank3Frac: 0,
    repeatSkimGain: 0.85,
    repeatSkimFrac: 0.25,
    repeatSkimCd: 20,
    sellImpactBps: 135,
    defSellImpactBps: 68,
    pgradSellImpactBps: 185,
    winBoostGain: 0.2401,
    winPoolMult: 2.8,
    preGradExitRSol: 79_000_000_000n,
    ...NEUTRAL_EXT,
  },
  washout2: {
    posEqFrac: 0.4218,
    realSolFrac: 0.7542,
    maxAddRealSol: 52_000_000_000n,
    winMaxAddRealSol: 68_000_000_000n,
    initBurstAdds: 1,
    maxAdds: 400,
    addWinSlots: 320,
    winAddWinSlots: 600,
    minGreenAddGain: 0.01,
    maxAddGain: 3.5,
    tp: 4.5,
    sl: 0.2361,
    trailAct: 0.75,
    trailDrop: 0.22,
    staleSlots: 110,
    staleMinGain: 0.03,
    maxHoldSlots: 950,
    bank1Gain: 0.55,
    bank1Frac: 0.33,
    bank2Gain: 1.5,
    bank2Frac: 0.33,
    bank3Gain: 3.0,
    bank3Frac: 0,
    repeatSkimGain: 0.75,
    repeatSkimFrac: 0.25,
    repeatSkimCd: 18,
    sellImpactBps: 145,
    defSellImpactBps: 75,
    pgradSellImpactBps: 190,
    winBoostGain: 0.2,
    winPoolMult: 2.5,
    preGradExitRSol: 78_500_000_000n,
    ...NEUTRAL_EXT,
  },
  crowdIgnite3: {
    posEqFrac: 0.4483,
    realSolFrac: 1.221,
    maxAddRealSol: 53_369_494_720n,
    winMaxAddRealSol: 65_034_550_400n,
    initBurstAdds: 1,
    maxAdds: 400,
    addWinSlots: 320,
    winAddWinSlots: 600,
    minGreenAddGain: 0.03353,
    maxAddGain: 3.5,
    tp: 4.5,
    sl: 0.1259,
    trailAct: 0.75,
    trailDrop: 0.2304,
    staleSlots: 119,
    staleMinGain: 0.03,
    maxHoldSlots: 950,
    bank1Gain: 0.55,
    bank1Frac: 0.33,
    bank2Gain: 1.215,
    bank2Frac: 0.33,
    bank3Gain: 3.0,
    bank3Frac: 0,
    repeatSkimGain: 0.75,
    repeatSkimFrac: 0.25,
    repeatSkimCd: 22,
    sellImpactBps: 170,
    defSellImpactBps: 60,
    pgradSellImpactBps: 190,
    winBoostGain: 0.1718,
    winPoolMult: 2.794,
    preGradExitRSol: 78_500_000_000n,
    ...NEUTRAL_EXT,
  },
  breadth: {
    posEqFrac: 0.01,
    realSolFrac: 0.05,
    maxAddRealSol: 0n,
    winMaxAddRealSol: 0n,
    initBurstAdds: 1,
    maxAdds: 1,
    addWinSlots: 0,
    winAddWinSlots: 0,
    minGreenAddGain: 1.0,
    maxAddGain: 0.0,
    tp: 0.28,
    sl: 0.2,
    trailAct: 0.18,
    trailDrop: 0.1,
    staleSlots: 70,
    staleMinGain: 0.03,
    maxHoldSlots: 150,
    ...DISABLED_BANKS,
    sellImpactBps: 10000,
    defSellImpactBps: 10000,
    pgradSellImpactBps: 10000,
    winBoostGain: 99,
    winPoolMult: 1.0,
    preGradExitRSol: 90_000_000_000n,
    ...NEUTRAL_EXT,
  },
};

export const DEFAULT_CFG = {
  // On-chain supply-overhang filters
  sniperAgeSlots: 3,
  maxSniperShare: 0.017,
  maxCreatorShare: 0.006,
  decentTop1Max: 0.1,
  decentTop3Max: 0.2213,
  maxWalletPriorMints: 5,
  minHolderDustTok: 1_000n,

  // Book 1: evb
  evbMinAgeSlots: 5,
  evbMaxAgeSlots: 104,
  evbMinSells: 3,
  evbMaxCreatorShare: 0.02,
  evbMaxTop1Share: 0.277,
  evbMaxTop3Share: 0.362,
  evbMinActiveHolders: 5,
  evbMinRSol: 10_750_000_000n,
  evbDdMin: 0.14,
  evbDdMax: 0.68,
  evbMinBounce: 0.225,
  evbMinOrgBuyers10: 1,
  evbCooldownSlots: 64,

  // Book 2: vbot
  vbotWinSlots: 15,
  vbotMinBounce: 0.11,
  vbotMinRSol: 14_300_000_000n,
  vbotMinPeakSol: 19_700_000_000n,
  vbotDdMin: 0.195,
  vbotDdMax: 0.617,
  vbotMaxSincePeak: 162,
  vbotMinOrgBuyers10: 3,
  vbotCooldownSlots: 51,

  // Book 3: shk
  shkWinSlots: 5,
  shkMinDropPct: 0.08,
  shkMinRSol: 15_830_000_000n,
  shkMaxRSol: 43_322_805_600n,
  shkMinAgeSlots: 15,
  shkMinOrgBuySol: 0.292,
  shkMinOrgBuyers10: 2,
  shkCooldownSlots: 160,

  // Book 4: evel
  evelEnabled: 1,
  evelMinAgeSlots: 1,
  evelMaxAgeSlots: 13,
  evelMinRSol: 16_400_000_000n,
  evelMaxRSol: 51_000_000_000n,
  evelMinBuyers: 17,
  evelMinOrgBuyers10: 3,
  evelMaxCreatorShare: 0.03,
  evelMaxTop1Share: 0.312,
  evelMaxTop3Share: 0.22,
  evelMaxDd: 0.298,
  evelCooldownSlots: 136,
  evelReservedSlots: 2,

  // Book 5: org
  orgEnabled: 1,
  orgMinAgeSlots: 228,
  orgMinRSol: 18_850_000_000n,
  orgMaxRSol: 46_350_000_000n,
  orgMaxSniperShare: 0.03,
  orgMaxCreatorShare: 0.02,
  orgMaxTop1Share: 0.08,
  orgMaxTop3Share: 0.238,
  orgMinActiveHolders: 35,
  orgDdMin: 0.15,
  orgDdMax: 0.617,
  orgMinBounce: 0.105,
  orgMinOrgBuyers10: 2,
  orgMinNet10: 0.585,
  orgCooldownSlots: 640,
  orgReservedSlots: 2,

  // Book 6: slow
  slowEnabled: 1,
  slowMinAgeSlots: 552,
  slowMinRSol: 28_400_763_520n,
  slowMaxRSol: 61_117_817_280n,
  slowMaxSniperShare: 0.03,
  slowMaxCreatorShare: 0.02,
  slowMaxTop1Share: 0.11,
  slowMaxTop3Share: 0.201,
  slowMinActiveHolders: 63,
  slowDdMax: 0.1204,
  slowMinOrgBuyers10: 3,
  slowMinNet10: 1.766,
  slowCooldownSlots: 1070,
  slowReservedSlots: 4,

  // Book 7: late
  lateEnabled: 1,
  lateMinAgeSlots: 186,
  lateMinRSol: 29_800_000_000n,
  lateMaxRSol: 68_000_000_000n,
  lateMaxSniperShare: 0.27,
  lateDecentBypass: 1,
  lateMaxCreatorShare: 0.02,
  lateMaxTop1Share: 0.13,
  lateMaxTop3Share: 0.26,
  lateMinActiveHolders: 82,
  lateDdMin: 0.05,
  lateDdMax: 0.576,
  lateMinBounce: 0.032,
  lateMinOrgBuyers10: 5,
  lateMinNet10: 0.365,
  lateCooldownSlots: 300,
  lateReservedSlots: 3,

  // Book 8: climb
  climbEnabled: 1,
  climbMinAgeSlots: 73,
  climbMaxAgeSlots: 1876,
  climbMinRSol: 18_000_000_000n,
  climbMaxRSol: 48_800_000_000n,
  climbMaxSniperShare: 0.03,
  climbMaxCreatorShare: 0.019,
  climbMaxTop1Share: 0.22,
  climbMaxTop3Share: 0.2404,
  climbMinActiveHolders: 37,
  climbDdMax: 0.047,
  climbMinOrgBuyers10: 13,
  climbMinNet10: 1.0,
  climbCooldownSlots: 212,
  climbReservedSlots: 4,

  // Book 9: fairWave (Early Fair-Launch Momentum Continuation)
  fairWaveEnabled: 1,
  fairWaveMinAgeSlots: 6,
  fairWaveMaxAgeSlots: 50,
  fairWaveMinRSol: 19_845_721_600n,
  fairWaveMaxRSol: 62_000_000_000n,
  fairWaveMaxCreatorShare: 0.07541,
  fairWaveMaxTop1Share: 0.1495,
  fairWaveMaxTop3Share: 0.3964,
  fairWaveMinActiveHolders: 9,
  fairWaveMinBuyers: 11,
  fairWaveDdMax: 0.221,
  fairWaveMinOrgBuyers10: 16,
  fairWaveMinNet10: 15.75,
  fairWaveCooldownSlots: 35,
  fairWaveReservedSlots: 3,

  // Book 10: cleanDip (High-Holder Ultra-Clean V-Bottom Reversal)
  cleanDipEnabled: 1,
  cleanDipMinAgeSlots: 13,
  cleanDipMaxAgeSlots: 418,
  cleanDipMinRSol: 16_002_952_000n,
  cleanDipMaxRSol: 63_000_000_000n,
  cleanDipMinPeakSol: 18_000_000_000n,
  cleanDipMaxSniperShare: 0.02,
  cleanDipMaxCreatorShare: 0.01656,
  cleanDipMaxTop1Share: 0.196,
  cleanDipMaxTop3Share: 0.3235,
  cleanDipMinActiveHolders: 57,
  cleanDipDdMin: 0.1667,
  cleanDipDdMax: 0.5607,
  cleanDipMinBounce15: 0.1477,
  cleanDipMinOrgBuyers10: 11,
  cleanDipMinNet10: 0.1804,
  cleanDipCooldownSlots: 135,
  cleanDipReservedSlots: 3,

  // Book 11: reborn (Dispersed Mid/Mature Breakout)
  rebornEnabled: 1,
  rebornMinAgeSlots: 49,
  rebornMaxAgeSlots: 1365,
  rebornMinRSol: 23_000_000_000n,
  rebornMaxRSol: 47_000_000_000n,
  rebornMaxSniperShare: 0.8392,
  rebornMaxCreatorShare: 0.02061,
  rebornMaxTop1Share: 0.1058,
  rebornMaxTop3Share: 0.311,
  rebornMinActiveHolders: 8,
  rebornDdMax: 0.45,
  rebornMinOrgBuyers10: 14,
  rebornMinNet10: 13.83,
  rebornCooldownSlots: 54,
  rebornReservedSlots: 4,

  // Book 12: buySurge (Mature Sustained Buy-Pressure Surge)
  buySurgeEnabled: 1,
  buySurgeMinAgeSlots: 837,
  buySurgeMaxAgeSlots: 2000,
  buySurgeMinRSol: 20_000_000_000n,
  buySurgeMaxRSol: 44_000_000_000n,
  buySurgeMinPeakSol: 24_000_000_000n,
  buySurgeMaxSniperShare: 0.05,
  buySurgeMaxCreatorShare: 0.02173,
  buySurgeMaxTop1Share: 0.08652,
  buySurgeMaxTop3Share: 0.2328,
  buySurgeMinActiveHolders: 51,
  buySurgeDdMax: 0.3216,
  buySurgeMinOrgBuyers10: 7,
  buySurgeMinNet10: 1.614,
  buySurgeMinBuys10: 13,
  buySurgeMinBuyRatio10: 0.6644,
  buySurgeCooldownSlots: 109,
  buySurgeReservedSlots: 3,

  // Book 13: crowd30 (30-Slot Dispersed Crowd-Flow Breakout)
  crowd30Enabled: 1,
  crowd30MinAgeSlots: 339,
  crowd30MaxAgeSlots: 8000,
  crowd30MinRSol: 24_000_000_000n,
  crowd30MaxRSol: 39_000_000_000n,
  crowd30MaxSniperShare: 0.02,
  crowd30MaxCreatorShare: 0.0586,
  crowd30MaxTop1Share: 0.1727,
  crowd30MaxTop3Share: 0.3905,
  crowd30MinActiveHolders: 19,
  crowd30DdMax: 0.1902,
  crowd30MinOrgBuyers10: 8,
  crowd30MinNet10: 5.45,
  crowd30MinUob30: 19,
  crowd30MinNet30: 7.081,
  crowd30CooldownSlots: 618,
  crowd30ReservedSlots: 3,

  // Book 14: crowdIgnite1 (Early Organic Low-CreatorPeak Crowd Ignition)
  crowdIgnite1Enabled: 1,
  crowdIgnite1MinAgeSlots: 0,
  crowdIgnite1MaxAgeSlots: 15,
  crowdIgnite1MinRSol: 11_019_552_575n,
  crowdIgnite1MaxRSol: 18_938_271_600n,
  crowdIgnite1MaxCreatorShare: 0.03366,
  crowdIgnite1MaxCreatorPeak: 0.05252,
  crowdIgnite1MaxTop1Share: 0.3833,
  crowdIgnite1MaxTop3Share: 0.88,
  crowdIgnite1MaxHhi: 0.6124,
  crowdIgnite1MinActiveHolders: 4,
  crowdIgnite1MinHPerSol: 0.3592,
  crowdIgnite1DdMax: 0.04157,
  crowdIgnite1MinBounce15: 1.628,
  crowdIgnite1MinOrgBuyers10: 4,
  crowdIgnite1MinNet10: 12.83,
  crowdIgnite1MinBuyRatio10: 0.9495,
  crowdIgnite1MinBsRatio10: 4.695,
  crowdIgnite1CooldownSlots: 58,
  crowdIgnite1ReservedSlots: 2,

  // Book 15: earlyIgnite (Early-Mid Low-Reserve Volume Ignition)
  earlyIgniteEnabled: 1,
  earlyIgniteMinAgeSlots: 35,
  earlyIgniteMaxAgeSlots: 67,
  earlyIgniteMinRSol: 5_306_479_005n,
  earlyIgniteMaxRSol: 43_845_963_648n,
  earlyIgniteMaxSniperShare: 0.2895,
  earlyIgniteMaxCreatorShare: 0.01218,
  earlyIgniteMaxTop1Share: 0.2531,
  earlyIgniteMaxTop3Share: 0.5163,
  earlyIgniteMinActiveHolders: 16,
  earlyIgniteMinHPerSol: 0.9222,
  earlyIgniteMinBuyers: 20,
  earlyIgniteDdMax: 0.06801,
  earlyIgniteMinBounce15: 0.05,
  earlyIgniteMinOrgBuyers10: 6,
  earlyIgniteMinNet10: 9.314,
  earlyIgniteMinBuyRatio10: 0.8218,
  earlyIgniteCooldownSlots: 180,
  earlyIgniteReservedSlots: 2,

  // Book 16: washout1 (High-Turnover Sniper Washout Reversal)
  washout1Enabled: 1,
  washout1MinAgeSlots: 15,
  washout1MaxAgeSlots: 79,
  washout1MinRSol: 10_289_688_257n,
  washout1MaxRSol: 17_652_320_988n,
  washout1MaxSniperShare: 0.6144,
  washout1MaxCreatorShare: 0.118,
  washout1MaxTop1Share: 0.1673,
  washout1MaxTop3Share: 0.5212,
  washout1MaxHhi: 0.6124,
  washout1MinActiveHolders: 17,
  washout1DdMin: 0.04939,
  washout1DdMax: 0.1115,
  washout1MinBounce15: 0.4989,
  washout1MinOrgBuyers10: 12,
  washout1MinNet10: 3.339,
  washout1MinUob30: 6,
  washout1MinTurnover30: 1.363,
  washout1CooldownSlots: 122,
  washout1ReservedSlots: 2,

  // Book 17: crowdIgnite2 (Creator-Exited Early Crowd Density Breakout)
  crowdIgnite2Enabled: 1,
  crowdIgnite2MinAgeSlots: 3,
  crowdIgnite2MaxAgeSlots: 23,
  crowdIgnite2MinRSol: 7_470_104_179n,
  crowdIgnite2MaxRSol: 54_323_273_877n,
  crowdIgnite2MaxCreatorShare: 0.004,
  crowdIgnite2MaxCreatorPeak: 0.8291,
  crowdIgnite2MaxTop1Share: 0.4215,
  crowdIgnite2MaxTop3Share: 0.7266,
  crowdIgnite2MinActiveHolders: 4,
  crowdIgnite2MinHPerSol: 0.9965,
  crowdIgnite2DdMax: 0.03223,
  crowdIgnite2MinBounce15: 1.529,
  crowdIgnite2MinOrgBuyers10: 8,
  crowdIgnite2MinNet10: 6.053,
  crowdIgnite2MinBuyRatio10: 0.9369,
  crowdIgnite2MinBsRatio10: 3.422,
  crowdIgnite2CooldownSlots: 46,
  crowdIgnite2ReservedSlots: 1,

  // Book 18: reclaimCup (Mid-Age Cup-and-Handle ATH Reclaim)
  reclaimCupEnabled: 1,
  reclaimCupMinAgeSlots: 353,
  reclaimCupMaxAgeSlots: 605,
  reclaimCupMinRSol: 9_093_099_012n,
  reclaimCupMaxRSol: 20_149_489_377n,
  reclaimCupMaxSniperShare: 0.6385,
  reclaimCupMaxCreatorShare: 0.45,
  reclaimCupMaxTop1Share: 0.4425,
  reclaimCupMaxTop3Share: 0.8514,
  reclaimCupMaxHhi: 0.303,
  reclaimCupMinActiveHolders: 11,
  reclaimCupMinMaxDdEver: 0.005237,
  reclaimCupDdMax: 0.1055,
  reclaimCupMinBounce15: 0.1809,
  reclaimCupMinOrgBuyers10: 1,
  reclaimCupMinNet10: 0.1,
  reclaimCupMinTurnover30: 0.1794,
  reclaimCupCooldownSlots: 148,
  reclaimCupReservedSlots: 3,

  // Book 19: washout2 (High-Density Low-Reserve Sniper Washout)
  washout2Enabled: 1,
  washout2MinAgeSlots: 22,
  washout2MaxAgeSlots: 51,
  washout2MinRSol: 7_446_787_596n,
  washout2MaxRSol: 14_008_599_156n,
  washout2MaxSniperShare: 0.8211,
  washout2MaxCreatorShare: 0.1934,
  washout2MaxTop1Share: 0.2337,
  washout2MaxTop3Share: 0.5802,
  washout2MinActiveHolders: 11,
  washout2MinHPerSol: 1.618,
  washout2DdMin: 0.06176,
  washout2DdMax: 0.1088,
  washout2MinBounce15: 0.2494,
  washout2MinOrgBuyers10: 6,
  washout2MinNet10: 0.7144,
  washout2MinUob30: 15,
  washout2MinTurnover30: 2.026,
  washout2CooldownSlots: 164,
  washout2ReservedSlots: 3,

  // Book 20: crowdIgnite3 (Ultra-Early High-Bounce Low-HHI Ignition)
  crowdIgnite3Enabled: 1,
  crowdIgnite3MinAgeSlots: 0,
  crowdIgnite3MaxAgeSlots: 19,
  crowdIgnite3MinRSol: 7_585_668_507n,
  crowdIgnite3MaxRSol: 14_676_050_998n,
  crowdIgnite3MaxCreatorShare: 0.05245,
  crowdIgnite3MaxTop1Share: 0.3546,
  crowdIgnite3MaxTop3Share: 0.88,
  crowdIgnite3MaxHhi: 0.2622,
  crowdIgnite3MinActiveHolders: 5,
  crowdIgnite3DdMax: 0.1322,
  crowdIgnite3MinBounce15: 11.64,
  crowdIgnite3MinOrgBuyers10: 4,
  crowdIgnite3MinNet10: 6.735,
  crowdIgnite3MinBuyRatio10: 0.7263,
  crowdIgnite3MinBsRatio10: 5.264,
  crowdIgnite3CooldownSlots: 328,
  crowdIgnite3ReservedSlots: 3,

  // Book 21: breadth
  breadthMinPeakSol: 5n * LAMPORTS_PER_SOL,
  breadthMaxPeakSol: 22n * LAMPORTS_PER_SOL,
  breadthMinCurSol: 2_200_000_000n,
  breadthMinBuyers: 6,
  breadthMinTriggerBuySol: 0.35,
  breadthMinRecentBuyers: 2,
  breadthDdMin: 0.25,
  breadthDdMax: 0.7,
  breadthMaxStake: 14_000_000n,
  breadthMinSlotsSincePeak: 3,
  breadthMaxSlotsSincePeak: 450,

  // Shared risk & execution
  minAddGainBurst: -0.042,
  cooldownSlots: 15,
  minOrderLamports: 12_000_000n,
  reserveSafetyBps: 99,
  buySlippageBps: 4500,
  sellSlippageBps: 10000,
  primaryReservedSlots: 4,
  equityGuardRatio: 0.45,
};

export type Cfg = typeof DEFAULT_CFG;

export interface BotOverrides {
  cfg?: Partial<Cfg>;
  book?: Partial<Record<BookId, Partial<BookConfig>>>;
}

interface RecentTick {
  slot: number;
  isBuy: boolean;
  user: string;
  sol: number;
  price: number;
  rSol: number;
  priorMints: number;
}

interface HolderRec {
  tok: bigint;
  earlySniper: boolean;
}

interface TokenState {
  mint: string;
  createSlot: number;
  creator: string;
  graduated: boolean;
  chainRealSol: bigint;
  chainRealTok: bigint;
  chainVirtSol: bigint;
  chainVirtTok: bigint;
  chainPrice: number;
  athPrice: number;
  athSlot: number;
  athRealSol: bigint;
  maxDdEver: number;
  creatorPeakShare: number;
  markRealSol: bigint;
  markRealTok: bigint;
  markVirtSol: bigint;
  markVirtTok: bigint;
  distinctBuyers: Set<string>;
  sellCount: number;
  holders: Map<string, HolderRec>;
  circulatingTok: bigint;
  win15: RecentTick[];
  h15: number;
  win10: RecentTick[];
  h10: number;
  win5: RecentTick[];
  h5: number;
  win30: RecentTick[];
  h30: number;
  lastBookSlot: Record<BookId, number>;
  breadthDone: boolean;
  postExitCooldownUntil: number;
}

interface ActivePositionMeta {
  mint: string;
  book: BookId;
  openedSlot: number;
  openChainPrice: number;
  peakChainPrice: number;
  peakLiqGain: number;
  addCount: number;
  lastAddSlot: number;
  unwinding: boolean;
  exitKind: ExitKind;
  bankStage: number;
  lastSkimSlot: number;
}

interface InFlightOrder {
  clientId: string;
  mint: string;
  side: 'buy' | 'sell';
  reservedLamports: bigint;
  book?: BookId;
  opening?: boolean;
}

function emptyCd(): Record<BookId, number> {
  return {
    evb: -999_999,
    vbot: -999_999,
    shk: -999_999,
    evel: -999_999,
    org: -999_999,
    slow: -999_999,
    late: -999_999,
    climb: -999_999,
    fairWave: -999_999,
    cleanDip: -999_999,
    reborn: -999_999,
    buySurge: -999_999,
    crowd30: -999_999,
    crowdIgnite1: -999_999,
    earlyIgnite: -999_999,
    washout1: -999_999,
    crowdIgnite2: -999_999,
    reclaimCup: -999_999,
    washout2: -999_999,
    crowdIgnite3: -999_999,
    breadth: -999_999,
  };
}

function spotPrice(vs: bigint, vt: bigint): number {
  return vs > 0n && vt > 0n ? Number(vs) / Number(vt) : 0;
}

function liquidationGross(tok: bigint, vs: bigint, vt: bigint, rs: bigint): bigint {
  if (tok <= 0n || vs <= 0n || vt <= 0n) return 0n;
  const g = (tok * vs) / (vt + tok);
  return g > rs ? rs : g;
}

function pruneWin(arr: RecentTick[], head: number, slot: number, win: number): [RecentTick[], number] {
  while (head < arr.length && slot - arr[head].slot > win) head++;
  if (head > 64 && head * 2 >= arr.length) return [arr.slice(head), 0];
  return [arr, head];
}

export function createBot(overrides: BotOverrides = {}) {
  const CFG: Cfg = { ...DEFAULT_CFG, ...(overrides.cfg ?? {}) };
  const BOOKS: Record<BookId, BookConfig> = {} as Record<BookId, BookConfig>;
  for (const k of Object.keys(DEFAULT_BOOK_CFG) as BookId[]) {
    BOOKS[k] = { ...DEFAULT_BOOK_CFG[k], ...(overrides.book?.[k] ?? {}) };
  }

  let hello: HelloPacket | null = null;
  let seqCounter = 0;
  let highWaterEquity = 0n;

  const tokens = new Map<string, TokenState>();
  const activePos = new Map<string, ActivePositionMeta>();
  const inflight = new Map<string, InFlightOrder>();
  const walletHistory = new Map<string, Set<string>>();
  const need30 =
    CFG.crowd30Enabled > 0 || CFG.washout1Enabled > 0 || CFG.reclaimCupEnabled > 0 || CFG.washout2Enabled > 0;

  function nextId(tag: string): string {
    seqCounter += 1;
    return `${tag}${seqCounter}`;
  }

  function getOrCreateToken(mint: string, slot: number): TokenState {
    let t = tokens.get(mint);
    if (!t) {
      t = {
        mint,
        createSlot: slot,
        creator: '',
        graduated: false,
        chainRealSol: 0n,
        chainRealTok: 0n,
        chainVirtSol: 0n,
        chainVirtTok: 0n,
        chainPrice: 0,
        athPrice: 0,
        athSlot: slot,
        athRealSol: 0n,
        maxDdEver: 0,
        creatorPeakShare: 0,
        markRealSol: 0n,
        markRealTok: 0n,
        markVirtSol: 0n,
        markVirtTok: 0n,
        distinctBuyers: new Set<string>(),
        sellCount: 0,
        holders: new Map<string, HolderRec>(),
        circulatingTok: 0n,
        win15: [],
        h15: 0,
        win10: [],
        h10: 0,
        win5: [],
        h5: 0,
        win30: [],
        h30: 0,
        lastBookSlot: emptyCd(),
        breadthDone: false,
        postExitCooldownUntil: -999_999,
      };
      tokens.set(mint, t);
    }
    return t;
  }

  function computeSupply(t: TokenState) {
    let sniperTok = 0n;
    let top1 = 0n;
    let top2 = 0n;
    let top3 = 0n;
    let activeCount = 0;
    let hhiSum = 0;
    const circF = Number(t.circulatingTok) || 1;
    const creatorRec = t.creator ? t.holders.get(t.creator) : undefined;
    const creatorTok = creatorRec ? creatorRec.tok : 0n;

    for (const h of t.holders.values()) {
      const bal = h.tok;
      if (bal <= CFG.minHolderDustTok) continue;
      activeCount += 1;
      const shF = Number(bal) / circF;
      hhiSum += shF * shF;
      if (h.earlySniper) sniperTok += bal;
      if (bal > top1) {
        top3 = top2;
        top2 = top1;
        top1 = bal;
      } else if (bal > top2) {
        top3 = top2;
        top2 = bal;
      } else if (bal > top3) {
        top3 = bal;
      }
    }

    const circN = Number(t.circulatingTok);
    const sniperShare = Number(sniperTok) / circN;
    const creatorShare = Number(creatorTok) / circN;
    const top1Share = Number(top1) / circN;
    const top3Share = Number(top1 + top2 + top3) / circN;
    const decentralizedLaunch =
      CFG.decentTop1Max > 0 &&
      top1Share < CFG.decentTop1Max &&
      top3Share < CFG.decentTop3Max &&
      activeCount >= 20;
    const cleanSupply = (sniperShare < CFG.maxSniperShare || decentralizedLaunch) && creatorShare < CFG.maxCreatorShare;

    return { sniperShare, creatorShare, top1Share, top3Share, activeCount, hhi: hhiSum, cleanSupply, decentralizedLaunch };
  }

  function onBatch(batch: BatchPacket): OutOrder[] {
    if (!hello) return [];
    const { caps, fees } = hello;
    const txFee = BigInt(fees.base_fee_lamports) + BigInt(fees.priority_fee_lamports);
    const curveFeeBps = BigInt(fees.protocol_bps_fallback + fees.creator_bps_fallback);
    const slot = batch.slot;

    // 1. Reconcile fills
    for (const f of batch.fills) {
      const po = inflight.get(f.client_id);
      inflight.delete(f.client_id);
      if (f.side === 'buy') {
        const ts = tokens.get(f.mint);
        if (f.status === 'filled') {
          if (!activePos.has(f.mint)) {
            const p0 = ts && ts.chainPrice > 0 ? ts.chainPrice : 0;
            activePos.set(f.mint, {
              mint: f.mint,
              book: po?.book ?? 'vbot',
              openedSlot: f.slot,
              openChainPrice: p0,
              peakChainPrice: p0,
              peakLiqGain: 0,
              addCount: 1,
              lastAddSlot: f.slot,
              unwinding: false,
              exitKind: '',
              bankStage: 0,
              lastSkimSlot: -999_999,
            });
          }
        } else if (ts && po?.opening && !activePos.has(f.mint) && po.book === 'breadth') {
          ts.breadthDone = false;
        }
      }
    }

    // 2. Ingest chain events
    const touchedOrder: string[] = [];
    const touchedSet = new Set<string>();
    const batchPeakBuy = new Map<string, number>();
    const batchPeakOrgBuy = new Map<string, number>();
    const batchNetFlow = new Map<string, number>();

    for (const ev of batch.events) {
      const t = getOrCreateToken(ev.mint, ev.slot);
      if (ev.event === 'CreateEvent') {
        t.createSlot = ev.slot;
        t.creator = ev.creator ?? ev.user;
      } else if (ev.event === 'TradeEvent') {
        let seen = walletHistory.get(ev.user);
        if (!seen) {
          seen = new Set<string>();
          walletHistory.set(ev.user, seen);
        }
        const priorMints = seen.has(ev.mint) ? seen.size - 1 : seen.size;
        seen.add(ev.mint);

        const solNum = Number(ev.sol_amount) / 1e9;
        const tokQty = BigInt(ev.token_amount);
        t.chainRealSol = BigInt(ev.real_sol_reserves);
        t.chainRealTok = BigInt(ev.real_token_reserves);
        t.chainVirtSol = BigInt(ev.virtual_sol_reserves);
        t.chainVirtTok = BigInt(ev.virtual_token_reserves);
        t.chainPrice = spotPrice(t.chainVirtSol, t.chainVirtTok);
        t.markRealSol = t.chainRealSol;
        t.markRealTok = t.chainRealTok;
        t.markVirtSol = t.chainVirtSol;
        t.markVirtTok = t.chainVirtTok;

        if (t.chainPrice > t.athPrice) {
          t.athPrice = t.chainPrice;
          t.athSlot = ev.slot;
        }
        if (t.chainRealSol > t.athRealSol) t.athRealSol = t.chainRealSol;
        if (t.athPrice > 0) {
          const dNow = (t.athPrice - t.chainPrice) / t.athPrice;
          if (dNow > t.maxDdEver) t.maxDdEver = dNow;
        }

        let holder = t.holders.get(ev.user);
        if (ev.is_buy) {
          t.distinctBuyers.add(ev.user);
          if (!holder) {
            holder = { tok: 0n, earlySniper: ev.slot - t.createSlot <= CFG.sniperAgeSlots };
            t.holders.set(ev.user, holder);
          }
          holder.tok += tokQty;
          t.circulatingTok += tokQty;
          if (solNum > (batchPeakBuy.get(ev.mint) ?? 0)) batchPeakBuy.set(ev.mint, solNum);
          if (priorMints <= CFG.maxWalletPriorMints && solNum > (batchPeakOrgBuy.get(ev.mint) ?? 0)) {
            batchPeakOrgBuy.set(ev.mint, solNum);
          }
          batchNetFlow.set(ev.mint, (batchNetFlow.get(ev.mint) ?? 0) + solNum);
        } else {
          t.sellCount += 1;
          if (holder && holder.tok > 0n) {
            const sold = tokQty > holder.tok ? holder.tok : tokQty;
            holder.tok -= sold;
            t.circulatingTok = t.circulatingTok > sold ? t.circulatingTok - sold : 0n;
            if (holder.tok <= CFG.minHolderDustTok) t.holders.delete(ev.user);
          }
          batchNetFlow.set(ev.mint, (batchNetFlow.get(ev.mint) ?? 0) - solNum);
        }
        if (t.circulatingTok > 0n && t.creator) {
          const crRec = t.holders.get(t.creator);
          if (crRec) {
            const crSh = Number(crRec.tok) / Number(t.circulatingTok);
            if (crSh > t.creatorPeakShare) t.creatorPeakShare = crSh;
          }
        }

        const tick: RecentTick = {
          slot: ev.slot,
          isBuy: ev.is_buy,
          user: ev.user,
          sol: solNum,
          price: t.chainPrice,
          rSol: Number(t.chainRealSol) / 1e9,
          priorMints,
        };
        t.win15.push(tick);
        t.win10.push(tick);
        t.win5.push(tick);
        if (need30) t.win30.push(tick);

        if (!touchedSet.has(ev.mint)) {
          touchedSet.add(ev.mint);
          touchedOrder.push(ev.mint);
        }
      } else if (ev.event === 'CompleteEvent') {
        t.graduated = true;
      }
    }

    for (const m of batch.marks) {
      const t = tokens.get(m.mint);
      if (t) {
        t.markRealSol = BigInt(m.real_quote_reserves);
        t.markRealTok = BigInt(m.real_token_reserves);
        t.markVirtSol = BigInt(m.virtual_quote_reserves);
        t.markVirtTok = BigInt(m.virtual_token_reserves);
      }
    }

    // 3. Equity & in-flight reservations
    const cash = BigInt(batch.account.cash_lamports);
    const heldPositions = new Map<string, PositionSnapshot>();
    let markToMarketPos = 0n;
    for (const pos of batch.account.positions) {
      const qty = BigInt(pos.token_amount);
      if (qty <= 0n) continue;
      heldPositions.set(pos.mint, pos);
      const t = tokens.get(pos.mint);
      if (t) markToMarketPos += liquidationGross(qty, t.markVirtSol, t.markVirtTok, t.markRealSol);
    }

    for (const [mint] of activePos) {
      if (!heldPositions.has(mint)) {
        const t = tokens.get(mint);
        if (t) t.postExitCooldownUntil = slot + CFG.cooldownSlots;
        activePos.delete(mint);
      }
    }

    const equity = cash + markToMarketPos;
    if (equity > highWaterEquity) highWaterEquity = equity;

    const orders: OutOrder[] = [];
    const sellingMints = new Set<string>();
    const buyingMints = new Set<string>();
    const inflightCost = new Map<string, bigint>();
    let reservedCash = 0n;

    for (const inf of inflight.values()) {
      if (inf.side === 'sell') {
        sellingMints.add(inf.mint);
      } else {
        buyingMints.add(inf.mint);
        reservedCash += inf.reservedLamports;
        inflightCost.set(inf.mint, (inflightCost.get(inf.mint) ?? 0n) + inf.reservedLamports);
      }
    }
    let freeCash = cash > reservedCash ? cash - reservedCash : 0n;

    // 4. Manage open positions (exits, staged profit banking, skimming, winner-aware pyramiding)
    for (const [mint, pos] of heldPositions) {
      if (orders.length >= caps.max_orders_per_batch) break;
      const t = tokens.get(mint);
      if (!t || t.graduated) continue;

      const qty = BigInt(pos.token_amount);
      const cost = BigInt(pos.cost_lamports);
      let meta = activePos.get(mint);
      if (!meta) {
        meta = {
          mint,
          book: 'vbot',
          openedSlot: slot,
          openChainPrice: t.chainPrice,
          peakChainPrice: t.chainPrice,
          peakLiqGain: 0,
          addCount: 1,
          lastAddSlot: slot,
          unwinding: false,
          exitKind: '',
          bankStage: 0,
          lastSkimSlot: -999_999,
        };
        activePos.set(mint, meta);
      }

      if (meta.openChainPrice <= 0 && t.chainPrice > 0) {
        meta.openChainPrice = t.chainPrice;
        meta.peakChainPrice = t.chainPrice;
      }
      if (t.chainPrice > meta.peakChainPrice) meta.peakChainPrice = t.chainPrice;

      const liqGross = liquidationGross(qty, t.markVirtSol, t.markVirtTok, t.markRealSol);
      const liqNet = (liqGross * (BPS - curveFeeBps)) / BPS;
      const trueGain = cost > 0n ? (Number(liqNet) - Number(cost)) / Number(cost) : 0;
      if (trueGain > meta.peakLiqGain) meta.peakLiqGain = trueGain;

      const mktGain = meta.openChainPrice > 0 ? (t.chainPrice - meta.openChainPrice) / meta.openChainPrice : 0;
      const mktPullback = meta.peakChainPrice > 0 ? (meta.peakChainPrice - t.chainPrice) / meta.peakChainPrice : 0;
      const heldSlots = slot - meta.openedSlot;
      const bp = BOOKS[meta.book];

      if (!meta.unwinding) {
        if (meta.book !== 'breadth' && t.chainRealSol >= bp.preGradExitRSol && trueGain > 0.05) {
          meta.unwinding = true;
          meta.exitKind = 'pgrad';
        } else if (bp.tp > 0 && trueGain >= bp.tp) {
          meta.unwinding = true;
          meta.exitKind = 'tp';
        } else if (trueGain <= -bp.sl) {
          meta.unwinding = true;
          meta.exitKind = 'sl';
        } else if (bp.trailAct > 0 && meta.peakLiqGain >= bp.trailAct && mktPullback >= bp.trailDrop) {
          meta.unwinding = true;
          meta.exitKind = 'trail';
        } else if (bp.staleSlots > 0 && heldSlots >= bp.staleSlots && trueGain < bp.staleMinGain && mktGain < bp.staleMaxMktGain) {
          meta.unwinding = true;
          meta.exitKind = 'stale';
        } else if (heldSlots >= bp.maxHoldSlots) {
          let keepGoing = false;
          if (bp.timeKeepNet10 < 500 && trueGain > 0.05) {
            let n10 = 0;
            for (let i = t.h10; i < t.win10.length; i++) {
              const x = t.win10[i];
              if (slot - x.slot <= 10) n10 += x.isBuy ? x.sol : -x.sol;
            }
            if (n10 >= bp.timeKeepNet10) keepGoing = true;
          }
          if (!keepGoing) {
            meta.unwinding = true;
            meta.exitKind = 'time';
          }
        }
      }

      // Staged profit banks + continuous repeatSkim
      if (!meta.unwinding && !sellingMints.has(mint) && freeCash >= txFee) {
        let trimFrac =
          meta.bankStage === 0 && trueGain >= bp.bank1Gain
            ? bp.bank1Frac
            : meta.bankStage === 1 && trueGain >= bp.bank2Gain
              ? bp.bank2Frac
              : meta.bankStage === 2 && trueGain >= bp.bank3Gain
                ? bp.bank3Frac
                : 0;
        let isSkim = false;
        if (
          trimFrac <= 0 &&
          meta.book !== 'breadth' &&
          bp.repeatSkimGain < 50 &&
          trueGain >= bp.repeatSkimGain &&
          slot - meta.lastSkimSlot >= bp.repeatSkimCd
        ) {
          trimFrac = bp.repeatSkimFrac;
          isSkim = true;
        }
        if (trimFrac > 0) {
          const trimQty = (qty * BigInt(Math.floor(trimFrac * 10_000))) / BPS;
          if (trimQty > 0n) {
            const cid = nextId('k');
            orders.push({ side: 'sell', client_id: cid, mint, token_amount: trimQty.toString(), max_slippage_bps: CFG.sellSlippageBps });
            inflight.set(cid, { clientId: cid, mint, side: 'sell', reservedLamports: 0n });
            sellingMints.add(mint);
            freeCash -= txFee;
          }
          if (!isSkim) meta.bankStage += 1;
          meta.lastSkimSlot = slot;
          continue;
        }
      }

      // Full unwind: instant 1-shot SL; impact-paced TWAP unwind for profit/defensive/pre-grad
      if (meta.unwinding) {
        if (!sellingMints.has(mint) && qty > 0n && freeCash >= txFee) {
          const impactBps =
            meta.exitKind === 'stale' || meta.exitKind === 'time'
              ? bp.defSellImpactBps
              : meta.exitKind === 'pgrad'
                ? bp.pgradSellImpactBps
                : bp.sellImpactBps;
          const trancheCap = (t.markVirtTok * BigInt(impactBps)) / BPS;
          const sellQty =
            meta.exitKind === 'sl' || meta.book === 'breadth' || trancheCap <= 0n || qty <= trancheCap
              ? qty
              : trancheCap;
          const cid = nextId('s');
          orders.push({ side: 'sell', client_id: cid, mint, token_amount: sellQty.toString(), max_slippage_bps: CFG.sellSlippageBps });
          inflight.set(cid, { clientId: cid, mint, side: 'sell', reservedLamports: 0n });
          sellingMints.add(mint);
          freeCash -= txFee;
        }
        continue;
      }

      // Winner-aware pyramiding
      const isWinner = trueGain >= bp.winBoostGain;
      const effMaxAddRealSol =
        isWinner && bp.winMaxAddRealSol > bp.maxAddRealSol ? bp.winMaxAddRealSol : bp.maxAddRealSol;
      const effAddWinSlots =
        isWinner && bp.winAddWinSlots > bp.addWinSlots ? bp.winAddWinSlots : bp.addWinSlots;

      if (
        meta.book !== 'breadth' &&
        !sellingMints.has(mint) &&
        t.chainRealSol <= effMaxAddRealSol &&
        t.markRealTok > 1_000_000n
      ) {
        const eqCap = BigInt(Math.floor(Number(equity) * bp.posEqFrac));
        const poolBoost = isWinner ? bp.winPoolMult : 1.0;
        const poolCap = BigInt(Math.floor(Number(t.chainRealSol) * bp.realSolFrac * poolBoost));
        const maxPosCap = eqCap < poolCap ? eqCap : poolCap;
        const committed = cost + (inflightCost.get(mint) ?? 0n);
        const minAddG = meta.addCount < bp.initBurstAdds ? CFG.minAddGainBurst : bp.minGreenAddGain;

        if (
          meta.addCount < bp.maxAdds &&
          slot - meta.lastAddSlot >= 1 &&
          heldSlots <= effAddWinSlots &&
          mktGain >= minAddG &&
          mktGain <= bp.maxAddGain &&
          committed < maxPosCap
        ) {
          const orderCap =
            (t.markRealSol * BigInt(caps.max_order_bps_of_real_reserve) * BigInt(CFG.reserveSafetyBps)) / (BPS * 100n);
          const room = maxPosCap - committed;
          const spendable = freeCash > txFee * 3n ? freeCash - txFee * 3n : 0n;
          let spend = orderCap < room ? orderCap : room;
          if (spend > spendable) spend = spendable;

          if (spend >= CFG.minOrderLamports) {
            const cid = nextId('a');
            orders.push({ side: 'buy', client_id: cid, mint, quote_lamports: spend.toString(), max_slippage_bps: CFG.buySlippageBps });
            meta.addCount += 1;
            meta.lastAddSlot = slot;
            const reserve = spend + txFee;
            inflight.set(cid, { clientId: cid, mint, side: 'buy', reservedLamports: reserve, book: meta.book });
            freeCash -= reserve;
            inflightCost.set(mint, (inflightCost.get(mint) ?? 0n) + reserve);
          }
        }
      }
    }

    // 5. Screen new entries across all 13 alpha books + breadth
    const drawdownGuardActive = highWaterEquity > 0n && Number(equity) < Number(highWaterEquity) * CFG.equityGuardRatio;
    if (!drawdownGuardActive) {
      const occupied = new Set<string>([...heldPositions.keys(), ...buyingMints]);
      let freeSlots = caps.max_open_positions - occupied.size;
      const candidates: Array<{ mint: string; book: BookId; prio: number; maxStake: bigint; token: TokenState }> = [];

      for (const mint of touchedOrder) {
        const t = tokens.get(mint);
        if (!t || t.graduated || occupied.has(mint) || slot < t.postExitCooldownUntil) continue;
        if (t.athPrice <= 0 || t.circulatingTok <= 0n || t.markRealTok <= 1_000_000n) continue;

        [t.win15, t.h15] = pruneWin(t.win15, t.h15, slot, CFG.vbotWinSlots);
        [t.win10, t.h10] = pruneWin(t.win10, t.h10, slot, 10);
        [t.win5, t.h5] = pruneWin(t.win5, t.h5, slot, CFG.shkWinSlots);
        if (need30) [t.win30, t.h30] = pruneWin(t.win30, t.h30, slot, 30);

        const dd = (t.athPrice - t.chainPrice) / t.athPrice;
        const sinceAth = slot - t.athSlot;
        const age = slot - t.createSlot;
        const curRSol = Number(t.chainRealSol) / 1e9;
        const peakBuy = batchPeakBuy.get(mint) ?? 0;
        const peakOrgBuy = batchPeakOrgBuy.get(mint) ?? 0;
        const netFlow = batchNetFlow.get(mint) ?? 0;

        let minR15 = Infinity;
        for (let i = t.h15; i < t.win15.length; i++) if (t.win15[i].rSol < minR15) minR15 = t.win15[i].rSol;
        const bounce15 = minR15 > 0 && minR15 < Infinity ? (curRSol - minR15) / minR15 : 0;

        const orgBuyers10 = new Set<string>();
        let net10 = 0;
        for (let i = t.h10; i < t.win10.length; i++) {
          const x = t.win10[i];
          if (x.isBuy) {
            net10 += x.sol;
            if (x.priorMints <= CFG.maxWalletPriorMints) orgBuyers10.add(x.user);
          } else {
            net10 -= x.sol;
          }
        }

        const { sniperShare, creatorShare, top1Share, top3Share, activeCount, hhi, cleanSupply, decentralizedLaunch } =
          computeSupply(t);

        let book: BookId | '' = '';
        let prio = 99;

        // Book 1: evb
        if (
          slot - t.lastBookSlot.evb >= CFG.evbCooldownSlots &&
          age >= CFG.evbMinAgeSlots &&
          age <= CFG.evbMaxAgeSlots &&
          t.sellCount >= CFG.evbMinSells &&
          creatorShare < CFG.evbMaxCreatorShare &&
          top1Share < CFG.evbMaxTop1Share &&
          top3Share < CFG.evbMaxTop3Share &&
          activeCount >= CFG.evbMinActiveHolders &&
          t.chainRealSol >= CFG.evbMinRSol &&
          dd >= CFG.evbDdMin &&
          dd <= CFG.evbDdMax &&
          bounce15 >= CFG.evbMinBounce &&
          orgBuyers10.size >= CFG.evbMinOrgBuyers10 &&
          netFlow > 0
        ) {
          book = 'evb';
          prio = 0;
        }

        // Book 2: vbot
        if (
          !book &&
          slot - t.lastBookSlot.vbot >= CFG.vbotCooldownSlots &&
          cleanSupply &&
          t.chainRealSol >= CFG.vbotMinRSol &&
          t.athRealSol >= CFG.vbotMinPeakSol &&
          dd >= CFG.vbotDdMin &&
          dd <= CFG.vbotDdMax &&
          sinceAth <= CFG.vbotMaxSincePeak &&
          bounce15 >= CFG.vbotMinBounce &&
          orgBuyers10.size >= CFG.vbotMinOrgBuyers10 &&
          netFlow > 0
        ) {
          book = 'vbot';
          prio = 1;
        }

        // Book 3: shk
        if (
          !book &&
          slot - t.lastBookSlot.shk >= CFG.shkCooldownSlots &&
          cleanSupply &&
          age >= CFG.shkMinAgeSlots &&
          t.chainRealSol >= CFG.shkMinRSol &&
          t.chainRealSol <= CFG.shkMaxRSol &&
          peakOrgBuy >= CFG.shkMinOrgBuySol &&
          orgBuyers10.size >= CFG.shkMinOrgBuyers10 &&
          netFlow > 0
        ) {
          let maxP5 = 0;
          for (let i = t.h5; i < t.win5.length; i++) if (t.win5[i].price > maxP5) maxP5 = t.win5[i].price;
          if (maxP5 > 0 && (maxP5 - t.chainPrice) / maxP5 >= CFG.shkMinDropPct) {
            book = 'shk';
            prio = 3;
          }
        }

        // Book 4: evel
        if (
          !book &&
          CFG.evelEnabled > 0 &&
          slot - t.lastBookSlot.evel >= CFG.evelCooldownSlots &&
          age >= CFG.evelMinAgeSlots &&
          age <= CFG.evelMaxAgeSlots &&
          t.chainRealSol >= CFG.evelMinRSol &&
          t.chainRealSol <= CFG.evelMaxRSol &&
          t.distinctBuyers.size >= CFG.evelMinBuyers &&
          orgBuyers10.size >= CFG.evelMinOrgBuyers10 &&
          creatorShare < CFG.evelMaxCreatorShare &&
          top1Share < CFG.evelMaxTop1Share &&
          top3Share < CFG.evelMaxTop3Share &&
          dd <= CFG.evelMaxDd &&
          netFlow > 0
        ) {
          book = 'evel';
          prio = 3;
        }

        // Book 5: org
        if (
          !book &&
          CFG.orgEnabled > 0 &&
          slot - t.lastBookSlot.org >= CFG.orgCooldownSlots &&
          age >= CFG.orgMinAgeSlots &&
          t.chainRealSol >= CFG.orgMinRSol &&
          t.chainRealSol <= CFG.orgMaxRSol &&
          sniperShare < CFG.orgMaxSniperShare &&
          creatorShare < CFG.orgMaxCreatorShare &&
          top1Share < CFG.orgMaxTop1Share &&
          top3Share < CFG.orgMaxTop3Share &&
          activeCount >= CFG.orgMinActiveHolders &&
          dd >= CFG.orgDdMin &&
          dd <= CFG.orgDdMax &&
          bounce15 >= CFG.orgMinBounce &&
          orgBuyers10.size >= CFG.orgMinOrgBuyers10 &&
          net10 >= CFG.orgMinNet10 &&
          netFlow > 0
        ) {
          book = 'org';
          prio = 4;
        }

        // Book 6: slow
        if (
          !book &&
          CFG.slowEnabled > 0 &&
          slot - t.lastBookSlot.slow >= CFG.slowCooldownSlots &&
          age >= CFG.slowMinAgeSlots &&
          t.chainRealSol >= CFG.slowMinRSol &&
          t.chainRealSol <= CFG.slowMaxRSol &&
          sniperShare < CFG.slowMaxSniperShare &&
          creatorShare < CFG.slowMaxCreatorShare &&
          top1Share < CFG.slowMaxTop1Share &&
          top3Share < CFG.slowMaxTop3Share &&
          activeCount >= CFG.slowMinActiveHolders &&
          dd <= CFG.slowDdMax &&
          orgBuyers10.size >= CFG.slowMinOrgBuyers10 &&
          net10 >= CFG.slowMinNet10 &&
          netFlow > 0
        ) {
          book = 'slow';
          prio = 5;
        }

        // Book 7: late
        if (
          !book &&
          CFG.lateEnabled > 0 &&
          slot - t.lastBookSlot.late >= CFG.lateCooldownSlots &&
          age >= CFG.lateMinAgeSlots &&
          t.chainRealSol >= CFG.lateMinRSol &&
          t.chainRealSol <= CFG.lateMaxRSol &&
          (sniperShare < CFG.lateMaxSniperShare || (CFG.lateDecentBypass > 0 && decentralizedLaunch)) &&
          creatorShare < CFG.lateMaxCreatorShare &&
          top1Share < CFG.lateMaxTop1Share &&
          top3Share < CFG.lateMaxTop3Share &&
          activeCount >= CFG.lateMinActiveHolders &&
          dd >= CFG.lateDdMin &&
          dd <= CFG.lateDdMax &&
          bounce15 >= CFG.lateMinBounce &&
          orgBuyers10.size >= CFG.lateMinOrgBuyers10 &&
          net10 >= CFG.lateMinNet10 &&
          netFlow > 0
        ) {
          book = 'late';
          prio = 6;
        }

        // Book 8: climb
        if (
          !book &&
          CFG.climbEnabled > 0 &&
          slot - t.lastBookSlot.climb >= CFG.climbCooldownSlots &&
          age >= CFG.climbMinAgeSlots &&
          age <= CFG.climbMaxAgeSlots &&
          t.chainRealSol >= CFG.climbMinRSol &&
          t.chainRealSol <= CFG.climbMaxRSol &&
          sniperShare < CFG.climbMaxSniperShare &&
          creatorShare < CFG.climbMaxCreatorShare &&
          top1Share < CFG.climbMaxTop1Share &&
          top3Share < CFG.climbMaxTop3Share &&
          activeCount >= CFG.climbMinActiveHolders &&
          dd <= CFG.climbDdMax &&
          orgBuyers10.size >= CFG.climbMinOrgBuyers10 &&
          net10 >= CFG.climbMinNet10 &&
          netFlow > 0
        ) {
          book = 'climb';
          prio = 7;
        }

        // Book 9: fairWave (Early Fair-Launch Momentum Continuation)
        if (
          !book &&
          CFG.fairWaveEnabled > 0 &&
          netFlow > 0 &&
          slot - t.lastBookSlot.fairWave >= CFG.fairWaveCooldownSlots &&
          age >= CFG.fairWaveMinAgeSlots &&
          age <= CFG.fairWaveMaxAgeSlots &&
          t.chainRealSol >= CFG.fairWaveMinRSol &&
          t.chainRealSol <= CFG.fairWaveMaxRSol &&
          creatorShare < CFG.fairWaveMaxCreatorShare &&
          top1Share < CFG.fairWaveMaxTop1Share &&
          top3Share < CFG.fairWaveMaxTop3Share &&
          activeCount >= CFG.fairWaveMinActiveHolders &&
          t.distinctBuyers.size >= CFG.fairWaveMinBuyers &&
          dd <= CFG.fairWaveDdMax &&
          orgBuyers10.size >= CFG.fairWaveMinOrgBuyers10 &&
          net10 >= CFG.fairWaveMinNet10
        ) {
          book = 'fairWave';
          prio = 4;
        }

        // Book 10: cleanDip (High-Holder Ultra-Clean V-Bottom Reversal)
        if (
          !book &&
          CFG.cleanDipEnabled > 0 &&
          netFlow > 0 &&
          slot - t.lastBookSlot.cleanDip >= CFG.cleanDipCooldownSlots &&
          age >= CFG.cleanDipMinAgeSlots &&
          age <= CFG.cleanDipMaxAgeSlots &&
          t.chainRealSol >= CFG.cleanDipMinRSol &&
          t.chainRealSol <= CFG.cleanDipMaxRSol &&
          t.athRealSol >= CFG.cleanDipMinPeakSol &&
          sniperShare < CFG.cleanDipMaxSniperShare &&
          creatorShare < CFG.cleanDipMaxCreatorShare &&
          top1Share < CFG.cleanDipMaxTop1Share &&
          top3Share < CFG.cleanDipMaxTop3Share &&
          activeCount >= CFG.cleanDipMinActiveHolders &&
          dd >= CFG.cleanDipDdMin &&
          dd <= CFG.cleanDipDdMax &&
          bounce15 >= CFG.cleanDipMinBounce15 &&
          orgBuyers10.size >= CFG.cleanDipMinOrgBuyers10 &&
          net10 >= CFG.cleanDipMinNet10
        ) {
          book = 'cleanDip';
          prio = 5;
        }

        // Book 11: reborn (Dispersed Mid/Mature Breakout)
        if (
          !book &&
          CFG.rebornEnabled > 0 &&
          netFlow > 0 &&
          slot - t.lastBookSlot.reborn >= CFG.rebornCooldownSlots &&
          age >= CFG.rebornMinAgeSlots &&
          age <= CFG.rebornMaxAgeSlots &&
          t.chainRealSol >= CFG.rebornMinRSol &&
          t.chainRealSol <= CFG.rebornMaxRSol &&
          (sniperShare < CFG.rebornMaxSniperShare || decentralizedLaunch) &&
          creatorShare < CFG.rebornMaxCreatorShare &&
          top1Share < CFG.rebornMaxTop1Share &&
          top3Share < CFG.rebornMaxTop3Share &&
          activeCount >= CFG.rebornMinActiveHolders &&
          dd <= CFG.rebornDdMax &&
          orgBuyers10.size >= CFG.rebornMinOrgBuyers10 &&
          net10 >= CFG.rebornMinNet10
        ) {
          book = 'reborn';
          prio = 2;
        }

        // Book 12: buySurge (Mature Sustained Buy-Pressure Surge)
        if (
          !book &&
          CFG.buySurgeEnabled > 0 &&
          netFlow > 0 &&
          slot - t.lastBookSlot.buySurge >= CFG.buySurgeCooldownSlots &&
          age >= CFG.buySurgeMinAgeSlots &&
          age <= CFG.buySurgeMaxAgeSlots &&
          t.chainRealSol >= CFG.buySurgeMinRSol &&
          t.chainRealSol <= CFG.buySurgeMaxRSol &&
          t.athRealSol >= CFG.buySurgeMinPeakSol &&
          sniperShare < CFG.buySurgeMaxSniperShare &&
          creatorShare < CFG.buySurgeMaxCreatorShare &&
          top1Share < CFG.buySurgeMaxTop1Share &&
          top3Share < CFG.buySurgeMaxTop3Share &&
          activeCount >= CFG.buySurgeMinActiveHolders &&
          dd <= CFG.buySurgeDdMax &&
          orgBuyers10.size >= CFG.buySurgeMinOrgBuyers10 &&
          net10 >= CFG.buySurgeMinNet10
        ) {
          let buys10 = 0;
          let b10 = 0;
          let s10 = 0;
          for (let i = t.h10; i < t.win10.length; i++) {
            const x = t.win10[i];
            if (x.isBuy) {
              buys10 += 1;
              b10 += x.sol;
            } else {
              s10 += x.sol;
            }
          }
          const buyRatio10 = b10 / (b10 + s10 + 0.01);
          if (buys10 >= CFG.buySurgeMinBuys10 && buyRatio10 >= CFG.buySurgeMinBuyRatio10) {
            book = 'buySurge';
            prio = 4;
          }
        }

        // Book 13: crowd30 (30-Slot Dispersed Crowd-Flow Breakout)
        if (
          !book &&
          CFG.crowd30Enabled > 0 &&
          netFlow > 0 &&
          slot - t.lastBookSlot.crowd30 >= CFG.crowd30CooldownSlots &&
          age >= CFG.crowd30MinAgeSlots &&
          age <= CFG.crowd30MaxAgeSlots &&
          t.chainRealSol >= CFG.crowd30MinRSol &&
          t.chainRealSol <= CFG.crowd30MaxRSol &&
          (sniperShare < CFG.crowd30MaxSniperShare || decentralizedLaunch) &&
          creatorShare < CFG.crowd30MaxCreatorShare &&
          top1Share < CFG.crowd30MaxTop1Share &&
          top3Share < CFG.crowd30MaxTop3Share &&
          activeCount >= CFG.crowd30MinActiveHolders &&
          dd <= CFG.crowd30DdMax &&
          orgBuyers10.size >= CFG.crowd30MinOrgBuyers10 &&
          net10 >= CFG.crowd30MinNet10
        ) {
          const u30 = new Set<string>();
          let net30 = 0;
          for (let i = t.h30; i < t.win30.length; i++) {
            const x = t.win30[i];
            if (x.isBuy) {
              net30 += x.sol;
              if (x.priorMints <= CFG.maxWalletPriorMints) u30.add(x.user);
            } else {
              net30 -= x.sol;
            }
          }
          if (u30.size >= CFG.crowd30MinUob30 && net30 >= CFG.crowd30MinNet30) {
            book = 'crowd30';
            prio = 8;
          }
        }

        // Books 14-20: Grand Mosaic orthogonal low-reserve ignition, washout & cup-reclaim books
        if (!book && netFlow > 0) {
          const hPerSol = curRSol > 0 ? activeCount / curRSol : 0;
          let win10Ready = false;
          let buyRatio10 = 0;
          let bsRatio10 = 0;
          let win30Ready = false;
          let u30Size = 0;
          let turnover30 = 0;

          const ensureW10 = () => {
            if (win10Ready) return;
            win10Ready = true;
            const db10 = new Set<string>();
            const ds10 = new Set<string>();
            let b10 = 0;
            let s10 = 0;
            for (let i = t.h10; i < t.win10.length; i++) {
              const x = t.win10[i];
              if (x.isBuy) {
                b10 += x.sol;
                db10.add(x.user);
              } else {
                s10 += x.sol;
                ds10.add(x.user);
              }
            }
            buyRatio10 = b10 / (b10 + s10 + 0.01);
            bsRatio10 = db10.size / (ds10.size + 1);
          };

          const ensureW30 = () => {
            if (win30Ready) return;
            win30Ready = true;
            const u30 = new Set<string>();
            let b30 = 0;
            let s30 = 0;
            for (let i = t.h30; i < t.win30.length; i++) {
              const x = t.win30[i];
              if (x.isBuy) {
                b30 += x.sol;
                if (x.priorMints <= CFG.maxWalletPriorMints) u30.add(x.user);
              } else {
                s30 += x.sol;
              }
            }
            u30Size = u30.size;
            turnover30 = curRSol > 0 ? (b30 + s30) / curRSol : 0;
          };

          // Book 14: crowdIgnite1
          if (
            !book &&
            CFG.crowdIgnite1Enabled > 0 &&
            slot - t.lastBookSlot.crowdIgnite1 >= CFG.crowdIgnite1CooldownSlots &&
            age >= CFG.crowdIgnite1MinAgeSlots &&
            age <= CFG.crowdIgnite1MaxAgeSlots &&
            t.chainRealSol >= CFG.crowdIgnite1MinRSol &&
            t.chainRealSol <= CFG.crowdIgnite1MaxRSol &&
            creatorShare < CFG.crowdIgnite1MaxCreatorShare &&
            t.creatorPeakShare < CFG.crowdIgnite1MaxCreatorPeak &&
            top1Share < CFG.crowdIgnite1MaxTop1Share &&
            top3Share < CFG.crowdIgnite1MaxTop3Share &&
            hhi < CFG.crowdIgnite1MaxHhi &&
            activeCount >= CFG.crowdIgnite1MinActiveHolders &&
            hPerSol >= CFG.crowdIgnite1MinHPerSol &&
            orgBuyers10.size >= CFG.crowdIgnite1MinOrgBuyers10 &&
            net10 >= CFG.crowdIgnite1MinNet10 &&
            dd <= CFG.crowdIgnite1DdMax &&
            bounce15 >= CFG.crowdIgnite1MinBounce15
          ) {
            ensureW10();
            if (bsRatio10 >= CFG.crowdIgnite1MinBsRatio10 && buyRatio10 >= CFG.crowdIgnite1MinBuyRatio10) {
              book = 'crowdIgnite1';
              prio = 8;
            }
          }

          // Book 15: earlyIgnite
          if (
            !book &&
            CFG.earlyIgniteEnabled > 0 &&
            slot - t.lastBookSlot.earlyIgnite >= CFG.earlyIgniteCooldownSlots &&
            age >= CFG.earlyIgniteMinAgeSlots &&
            age <= CFG.earlyIgniteMaxAgeSlots &&
            t.chainRealSol >= CFG.earlyIgniteMinRSol &&
            t.chainRealSol <= CFG.earlyIgniteMaxRSol &&
            sniperShare < CFG.earlyIgniteMaxSniperShare &&
            creatorShare < CFG.earlyIgniteMaxCreatorShare &&
            top1Share < CFG.earlyIgniteMaxTop1Share &&
            top3Share < CFG.earlyIgniteMaxTop3Share &&
            activeCount >= CFG.earlyIgniteMinActiveHolders &&
            hPerSol >= CFG.earlyIgniteMinHPerSol &&
            t.distinctBuyers.size >= CFG.earlyIgniteMinBuyers &&
            orgBuyers10.size >= CFG.earlyIgniteMinOrgBuyers10 &&
            net10 >= CFG.earlyIgniteMinNet10 &&
            dd <= CFG.earlyIgniteDdMax &&
            bounce15 >= CFG.earlyIgniteMinBounce15
          ) {
            ensureW10();
            if (buyRatio10 >= CFG.earlyIgniteMinBuyRatio10) {
              book = 'earlyIgnite';
              prio = 8;
            }
          }

          // Book 16: washout1
          if (
            !book &&
            CFG.washout1Enabled > 0 &&
            slot - t.lastBookSlot.washout1 >= CFG.washout1CooldownSlots &&
            age >= CFG.washout1MinAgeSlots &&
            age <= CFG.washout1MaxAgeSlots &&
            t.chainRealSol >= CFG.washout1MinRSol &&
            t.chainRealSol <= CFG.washout1MaxRSol &&
            (sniperShare < CFG.washout1MaxSniperShare || decentralizedLaunch) &&
            creatorShare < CFG.washout1MaxCreatorShare &&
            top1Share < CFG.washout1MaxTop1Share &&
            top3Share < CFG.washout1MaxTop3Share &&
            hhi < CFG.washout1MaxHhi &&
            activeCount >= CFG.washout1MinActiveHolders &&
            orgBuyers10.size >= CFG.washout1MinOrgBuyers10 &&
            net10 >= CFG.washout1MinNet10 &&
            dd >= CFG.washout1DdMin &&
            dd <= CFG.washout1DdMax &&
            bounce15 >= CFG.washout1MinBounce15
          ) {
            ensureW30();
            if (u30Size >= CFG.washout1MinUob30 && turnover30 >= CFG.washout1MinTurnover30) {
              book = 'washout1';
              prio = 1;
            }
          }

          // Book 17: crowdIgnite2
          if (
            !book &&
            CFG.crowdIgnite2Enabled > 0 &&
            slot - t.lastBookSlot.crowdIgnite2 >= CFG.crowdIgnite2CooldownSlots &&
            age >= CFG.crowdIgnite2MinAgeSlots &&
            age <= CFG.crowdIgnite2MaxAgeSlots &&
            t.chainRealSol >= CFG.crowdIgnite2MinRSol &&
            t.chainRealSol <= CFG.crowdIgnite2MaxRSol &&
            creatorShare < CFG.crowdIgnite2MaxCreatorShare &&
            t.creatorPeakShare < CFG.crowdIgnite2MaxCreatorPeak &&
            top1Share < CFG.crowdIgnite2MaxTop1Share &&
            top3Share < CFG.crowdIgnite2MaxTop3Share &&
            activeCount >= CFG.crowdIgnite2MinActiveHolders &&
            hPerSol >= CFG.crowdIgnite2MinHPerSol &&
            orgBuyers10.size >= CFG.crowdIgnite2MinOrgBuyers10 &&
            net10 >= CFG.crowdIgnite2MinNet10 &&
            dd <= CFG.crowdIgnite2DdMax &&
            bounce15 >= CFG.crowdIgnite2MinBounce15
          ) {
            ensureW10();
            if (bsRatio10 >= CFG.crowdIgnite2MinBsRatio10 && buyRatio10 >= CFG.crowdIgnite2MinBuyRatio10) {
              book = 'crowdIgnite2';
              prio = 4;
            }
          }

          // Book 18: reclaimCup
          if (
            !book &&
            CFG.reclaimCupEnabled > 0 &&
            slot - t.lastBookSlot.reclaimCup >= CFG.reclaimCupCooldownSlots &&
            age >= CFG.reclaimCupMinAgeSlots &&
            age <= CFG.reclaimCupMaxAgeSlots &&
            t.chainRealSol >= CFG.reclaimCupMinRSol &&
            t.chainRealSol <= CFG.reclaimCupMaxRSol &&
            (sniperShare < CFG.reclaimCupMaxSniperShare || decentralizedLaunch) &&
            creatorShare < CFG.reclaimCupMaxCreatorShare &&
            top1Share < CFG.reclaimCupMaxTop1Share &&
            top3Share < CFG.reclaimCupMaxTop3Share &&
            hhi < CFG.reclaimCupMaxHhi &&
            activeCount >= CFG.reclaimCupMinActiveHolders &&
            orgBuyers10.size >= CFG.reclaimCupMinOrgBuyers10 &&
            net10 >= CFG.reclaimCupMinNet10 &&
            t.maxDdEver >= CFG.reclaimCupMinMaxDdEver &&
            dd <= CFG.reclaimCupDdMax &&
            bounce15 >= CFG.reclaimCupMinBounce15
          ) {
            ensureW30();
            if (turnover30 >= CFG.reclaimCupMinTurnover30) {
              book = 'reclaimCup';
              prio = 4;
            }
          }

          // Book 19: washout2
          if (
            !book &&
            CFG.washout2Enabled > 0 &&
            slot - t.lastBookSlot.washout2 >= CFG.washout2CooldownSlots &&
            age >= CFG.washout2MinAgeSlots &&
            age <= CFG.washout2MaxAgeSlots &&
            t.chainRealSol >= CFG.washout2MinRSol &&
            t.chainRealSol <= CFG.washout2MaxRSol &&
            sniperShare < CFG.washout2MaxSniperShare &&
            creatorShare < CFG.washout2MaxCreatorShare &&
            top1Share < CFG.washout2MaxTop1Share &&
            top3Share < CFG.washout2MaxTop3Share &&
            activeCount >= CFG.washout2MinActiveHolders &&
            hPerSol >= CFG.washout2MinHPerSol &&
            orgBuyers10.size >= CFG.washout2MinOrgBuyers10 &&
            net10 >= CFG.washout2MinNet10 &&
            dd >= CFG.washout2DdMin &&
            dd <= CFG.washout2DdMax &&
            bounce15 >= CFG.washout2MinBounce15
          ) {
            ensureW30();
            if (u30Size >= CFG.washout2MinUob30 && turnover30 >= CFG.washout2MinTurnover30) {
              book = 'washout2';
              prio = 6;
            }
          }

          // Book 20: crowdIgnite3
          if (
            !book &&
            CFG.crowdIgnite3Enabled > 0 &&
            slot - t.lastBookSlot.crowdIgnite3 >= CFG.crowdIgnite3CooldownSlots &&
            age >= CFG.crowdIgnite3MinAgeSlots &&
            age <= CFG.crowdIgnite3MaxAgeSlots &&
            t.chainRealSol >= CFG.crowdIgnite3MinRSol &&
            t.chainRealSol <= CFG.crowdIgnite3MaxRSol &&
            creatorShare < CFG.crowdIgnite3MaxCreatorShare &&
            top1Share < CFG.crowdIgnite3MaxTop1Share &&
            top3Share < CFG.crowdIgnite3MaxTop3Share &&
            hhi < CFG.crowdIgnite3MaxHhi &&
            activeCount >= CFG.crowdIgnite3MinActiveHolders &&
            orgBuyers10.size >= CFG.crowdIgnite3MinOrgBuyers10 &&
            net10 >= CFG.crowdIgnite3MinNet10 &&
            dd <= CFG.crowdIgnite3DdMax &&
            bounce15 >= CFG.crowdIgnite3MinBounce15
          ) {
            ensureW10();
            if (bsRatio10 >= CFG.crowdIgnite3MinBsRatio10 && buyRatio10 >= CFG.crowdIgnite3MinBuyRatio10) {
              book = 'crowdIgnite3';
              prio = 8;
            }
          }
        }

        // Book 21: breadth (distinct-mint diversity guardrail)
        if (
          !book &&
          !t.breadthDone &&
          peakBuy >= CFG.breadthMinTriggerBuySol &&
          netFlow > 0 &&
          dd >= CFG.breadthDdMin &&
          dd <= CFG.breadthDdMax &&
          sinceAth >= CFG.breadthMinSlotsSincePeak &&
          sinceAth <= CFG.breadthMaxSlotsSincePeak &&
          t.athRealSol >= CFG.breadthMinPeakSol &&
          t.athRealSol < CFG.breadthMaxPeakSol &&
          t.chainRealSol >= CFG.breadthMinCurSol &&
          t.distinctBuyers.size >= CFG.breadthMinBuyers
        ) {
          const rb = new Set<string>();
          for (let i = t.h15; i < t.win15.length; i++) if (t.win15[i].isBuy) rb.add(t.win15[i].user);
          if (rb.size >= CFG.breadthMinRecentBuyers) {
            book = 'breadth';
            prio = 10;
          }
        }

        if (!book) continue;

        const orderCap =
          (t.markRealSol * BigInt(caps.max_order_bps_of_real_reserve) * BigInt(CFG.reserveSafetyBps)) / (BPS * 100n);
        const maxStake = book === 'breadth' ? (orderCap < CFG.breadthMaxStake ? orderCap : CFG.breadthMaxStake) : orderCap;
        if (maxStake >= CFG.minOrderLamports) {
          candidates.push({ mint, book, prio, maxStake, token: t });
        }
      }

      candidates.sort((a, b) => {
        if (a.prio !== b.prio) return a.prio - b.prio;
        if (b.token.chainRealSol !== a.token.chainRealSol) return b.token.chainRealSol > a.token.chainRealSol ? 1 : -1;
        return a.mint < b.mint ? -1 : a.mint > b.mint ? 1 : 0;
      });

      const reservedSlotsByBook: Partial<Record<BookId, number>> = {
        breadth: CFG.primaryReservedSlots,
        evel: CFG.evelReservedSlots,
        org: CFG.orgReservedSlots,
        slow: CFG.slowReservedSlots,
        late: CFG.lateReservedSlots,
        climb: CFG.climbReservedSlots,
        fairWave: CFG.fairWaveReservedSlots,
        cleanDip: CFG.cleanDipReservedSlots,
        reborn: CFG.rebornReservedSlots,
        buySurge: CFG.buySurgeReservedSlots,
        crowd30: CFG.crowd30ReservedSlots,
        crowdIgnite1: CFG.crowdIgnite1ReservedSlots,
        earlyIgnite: CFG.earlyIgniteReservedSlots,
        washout1: CFG.washout1ReservedSlots,
        crowdIgnite2: CFG.crowdIgnite2ReservedSlots,
        reclaimCup: CFG.reclaimCupReservedSlots,
        washout2: CFG.washout2ReservedSlots,
        crowdIgnite3: CFG.crowdIgnite3ReservedSlots,
      };

      for (const cand of candidates) {
        if (freeSlots <= 0 || orders.length >= caps.max_orders_per_batch) break;
        const needSlots = reservedSlotsByBook[cand.book] ?? 0;
        if (freeSlots <= needSlots) continue;

        const spendable = freeCash > txFee * 3n ? freeCash - txFee * 3n : 0n;
        const spend = cand.maxStake < spendable ? cand.maxStake : spendable;
        if (spend < CFG.minOrderLamports) continue;

        const cid = nextId('b');
        orders.push({ side: 'buy', client_id: cid, mint: cand.mint, quote_lamports: spend.toString(), max_slippage_bps: CFG.buySlippageBps });

        const reserve = spend + txFee;
        inflight.set(cid, {
          clientId: cid,
          mint: cand.mint,
          side: 'buy',
          reservedLamports: reserve,
          book: cand.book,
          opening: true,
        });
        freeCash -= reserve;
        freeSlots -= 1;

        if (cand.book === 'breadth') cand.token.breadthDone = true;
        else cand.token.lastBookSlot[cand.book] = slot;
      }
    }

    return orders;
  }

  return {
    onHello(h: HelloPacket) {
      hello = h;
      highWaterEquity = BigInt(h.capital.lamports);
    },
    onBatch,
  };
}

if (!IS_LAB) {
  const bot = createBot();
  const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
  rl.on('line', (line: string) => {
    if (!line.trim()) return;
    let pkt: InboundPacket;
    try {
      pkt = JSON.parse(line) as InboundPacket;
    } catch {
      return;
    }
    if (pkt.type === 'hello') {
      bot.onHello(pkt);
    } else if (pkt.type === 'batch') {
      const orders = bot.onBatch(pkt);
      process.stdout.write(`${JSON.stringify({ type: 'reply', seq: pkt.seq, orders })}\n`);
    } else if (pkt.type === 'done') {
      rl.close();
    }
  });
}
