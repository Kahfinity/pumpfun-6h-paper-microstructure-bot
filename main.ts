// Deterministic Pump.fun bonding-curve trading bot (agent-fun/replay/v2)
// v2: Eight-Book Causal Microstructure Portfolio tuned via Parallel Beam Search,
// 2-Round Parallel Coordinate Ascent (306 dims), and Single-Parameter Plateau De-Cliffing.
// Pure Node.js 22 stdlib, zero external dependencies, zero network access.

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

export type BookId = 'evb' | 'vbot' | 'shk' | 'evel' | 'org' | 'slow' | 'late' | 'climb' | 'breadth';
type ExitKind = '' | 'pgrad' | 'tp' | 'sl' | 'trail' | 'stale' | 'time';

interface FlowTick {
  slot: number;
  isBuy: boolean;
  user: string;
  sol: number;
  price: number;
  rSol: number;
  priorMints: number;
}

interface HolderLedgerEntry {
  tok: bigint;
  earlySniper: boolean;
}

interface TokenState {
  mint: string;
  createSlot: number;
  creator: string;
  graduated: boolean;
  // Un-shifted on-chain reserves for causal signal generation
  chainRealSol: bigint;
  chainRealTok: bigint;
  chainVirtSol: bigint;
  chainVirtTok: bigint;
  chainPrice: number;
  athPrice: number;
  athSlot: number;
  athRealSol: bigint;
  // Decision-time offset reserves from batch.marks for sizing & liquidation valuation
  markRealSol: bigint;
  markRealTok: bigint;
  markVirtSol: bigint;
  markVirtTok: bigint;
  // Causal on-chain holder table
  holders: Map<string, HolderLedgerEntry>;
  circulatingTok: bigint;
  distinctBuyers: Set<string>;
  sellTrades: number;
  // Rolling microstructure flow buffers
  win15: FlowTick[];
  win10: FlowTick[];
  win5: FlowTick[];
  // Per-book entry cooldowns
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

interface InflightOrder {
  clientId: string;
  mint: string;
  side: 'buy' | 'sell';
  reservedLamports: bigint;
  book?: BookId;
  opening?: boolean;
}

export interface BookConfig {
  posEqFrac: number;
  realSolFrac: number;
  maxAddRealSol: bigint;
  initBurstAdds: number;
  maxAdds: number;
  addWinSlots: number;
  minGreenAddGain: number;
  maxAddGain: number;
  tp: number;
  sl: number;
  trailAct: number;
  trailDrop: number;
  staleSlots: number;
  staleMinGain: number;
  maxHoldSlots: number;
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

export const DEFAULT_BOOK_CFG: Record<BookId, BookConfig> = {
  evb: {
    posEqFrac: 0.854,
    realSolFrac: 0.4877,
    maxAddRealSol: 46_000_000_000n,
    initBurstAdds: 2,
    maxAdds: 300,
    addWinSlots: 290,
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
  },
  vbot: {
    posEqFrac: 1.0,
    realSolFrac: 0.74,
    maxAddRealSol: 64_500_000_000n,
    initBurstAdds: 3,
    maxAdds: 300,
    addWinSlots: 211,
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
    defSellImpactBps: 230,
    pgradSellImpactBps: 225,
    winBoostGain: 0.2656,
    winPoolMult: 1.93,
    preGradExitRSol: 79_600_000_000n,
  },
  shk: {
    posEqFrac: 0.8184,
    realSolFrac: 1.215,
    maxAddRealSol: 52_000_000_000n,
    initBurstAdds: 14,
    maxAdds: 440,
    addWinSlots: 498,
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
  },
  evel: {
    posEqFrac: 0.9735,
    realSolFrac: 0.4,
    maxAddRealSol: 46_679_394_760n,
    initBurstAdds: 1,
    maxAdds: 350,
    addWinSlots: 518,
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
  },
  org: {
    posEqFrac: 1.0,
    realSolFrac: 1.65,
    maxAddRealSol: 52_500_000_000n,
    initBurstAdds: 1,
    maxAdds: 365,
    addWinSlots: 259,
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
    defSellImpactBps: 58,
    pgradSellImpactBps: 185,
    winBoostGain: 0.35,
    winPoolMult: 1.0,
    preGradExitRSol: 76_000_000_000n,
  },
  slow: {
    posEqFrac: 0.43,
    realSolFrac: 0.7486,
    maxAddRealSol: 54_735_001_600n,
    initBurstAdds: 4,
    maxAdds: 400,
    addWinSlots: 173,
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
  },
  late: {
    posEqFrac: 0.9934,
    realSolFrac: 0.64,
    maxAddRealSol: 67_313_216_640n,
    initBurstAdds: 3,
    maxAdds: 350,
    addWinSlots: 760,
    minGreenAddGain: 0.01,
    maxAddGain: 5.1,
    tp: 3.48,
    sl: 0.2354,
    trailAct: 0.55,
    trailDrop: 0.18,
    staleSlots: 87,
    staleMinGain: 0.06,
    maxHoldSlots: 660,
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
    initBurstAdds: 10,
    maxAdds: 300,
    addWinSlots: 215,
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
  },
  breadth: {
    posEqFrac: 0.01,
    realSolFrac: 0.05,
    maxAddRealSol: 0n,
    initBurstAdds: 1,
    maxAdds: 1,
    addWinSlots: 0,
    minGreenAddGain: 1.0,
    maxAddGain: 0.0,
    tp: 0.28,
    sl: 0.20,
    trailAct: 0.18,
    trailDrop: 0.10,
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
  },
};

export const DEFAULT_CFG = {
  // On-chain supply-overhang filters
  sniperAgeSlots: 3,
  maxSniperShare: 0.017,
  maxCreatorShare: 0.006,
  decentTop1Max: 0.10,
  decentTop3Max: 0.2213,
  maxWalletPriorMints: 5,
  minHolderDustTok: 1_000n,

  // Book 1: Early-Age Decentralized Organic V-Bottom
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

  // Book 2: Clean-Supply Mature V-Bottom Reversal
  vbotWinSlots: 15,
  vbotMinBounce: 0.11,
  vbotMinRSol: 14_300_000_000n,
  vbotMinPeakSol: 19_700_000_000n,
  vbotDdMin: 0.195,
  vbotDdMax: 0.617,
  vbotMaxSincePeak: 162,
  vbotMinOrgBuyers10: 3,
  vbotCooldownSlots: 51,

  // Book 3: Clean-Supply 5-Slot Flash-Dump Organic Catch
  shkWinSlots: 5,
  shkMinDropPct: 0.08,
  shkMinRSol: 15_830_000_000n,
  shkMaxRSol: 43_322_805_600n,
  shkMinAgeSlots: 15,
  shkMinOrgBuySol: 0.292,
  shkMinOrgBuyers10: 2,
  shkCooldownSlots: 160,

  // Book 4: Early Decentralized Launch Velocity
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

  // Book 5: Ultra-Clean Mature Organic Dip-Rebound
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

  // Book 6: Ultra-Clean Mature Organic Steady Climber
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

  // Book 7: Clean High-Reserve Breakout
  lateEnabled: 1,
  lateMinAgeSlots: 186,
  lateMinRSol: 29_100_000_000n,
  lateMaxRSol: 68_000_000_000n,
  lateMaxSniperShare: 0.27,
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

  // Book 8: Ultra-Clean Mature ATH Organic Surge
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

  // Book 9: Micro-sized Breadth (ensures >= 20 distinct mints in any 6h forward window)
  breadthMinPeakSol: 5n * LAMPORTS_PER_SOL,
  breadthMaxPeakSol: 22n * LAMPORTS_PER_SOL,
  breadthMinCurSol: 2_200_000_000n,
  breadthMinBuyers: 6,
  breadthMinTriggerBuySol: 0.35,
  breadthMinRecentBuyers: 2,
  breadthDdMin: 0.25,
  breadthDdMax: 0.70,
  breadthMaxStake: 14_000_000n,
  breadthMinSlotsSincePeak: 3,
  breadthMaxSlotsSincePeak: 450,

  // Shared risk & execution parameters
  minAddGainBurst: -0.042,
  cooldownSlots: 15,
  minOrderLamports: 12_000_000n,
  reserveSafetyBps: 99,
  buySlippageBps: 4500,
  sellSlippageBps: 10000,
  primaryReservedSlots: 4,
  equityGuardRatio: 0.45,
};

export type StrategyCfg = typeof DEFAULT_CFG;
export interface BotOverrides {
  cfg?: Partial<StrategyCfg>;
  book?: Partial<Record<BookId, Partial<BookConfig>>>;
}

function emptyCooldowns(): Record<BookId, number> {
  return {
    evb: -999_999,
    vbot: -999_999,
    shk: -999_999,
    evel: -999_999,
    org: -999_999,
    slow: -999_999,
    late: -999_999,
    climb: -999_999,
    breadth: -999_999,
  };
}

function spotPrice(virtSol: bigint, virtTok: bigint): number {
  return virtSol > 0n && virtTok > 0n ? Number(virtSol) / Number(virtTok) : 0;
}

function liquidationGross(tokens: bigint, virtSol: bigint, virtTok: bigint, realSol: bigint): bigint {
  if (tokens <= 0n || virtSol <= 0n || virtTok <= 0n) return 0n;
  const gross = (tokens * virtSol) / (virtTok + tokens);
  return gross > realSol ? realSol : gross;
}

export function createBot(overrides: BotOverrides = {}) {
  const CFG: StrategyCfg = { ...DEFAULT_CFG, ...(overrides.cfg ?? {}) };
  const BOOKS = {} as Record<BookId, BookConfig>;
  for (const key of Object.keys(DEFAULT_BOOK_CFG) as BookId[]) {
    BOOKS[key] = { ...DEFAULT_BOOK_CFG[key], ...(overrides.book?.[key] ?? {}) };
  }

  let hello: HelloPacket | null = null;
  let seqCounter = 0;
  let highWaterEquity = 0n;

  const tokens = new Map<string, TokenState>();
  const activePos = new Map<string, ActivePositionMeta>();
  const inflight = new Map<string, InflightOrder>();
  const walletHistory = new Map<string, Set<string>>();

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
        markRealSol: 0n,
        markRealTok: 0n,
        markVirtSol: 0n,
        markVirtTok: 0n,
        holders: new Map<string, HolderLedgerEntry>(),
        circulatingTok: 0n,
        distinctBuyers: new Set<string>(),
        sellTrades: 0,
        win15: [],
        win10: [],
        win5: [],
        lastBookSlot: emptyCooldowns(),
        breadthDone: false,
        postExitCooldownUntil: 0,
      };
      tokens.set(mint, t);
    }
    return t;
  }

  function summarizeHolders(t: TokenState) {
    let sniperTok = 0n;
    let creatorTok = 0n;
    let activeCount = 0;
    let t1 = 0n;
    let t2 = 0n;
    let t3 = 0n;

    for (const [wallet, h] of t.holders) {
      if (h.tok <= CFG.minHolderDustTok) continue;
      activeCount += 1;
      if (h.earlySniper) sniperTok += h.tok;
      if (wallet === t.creator) creatorTok += h.tok;
      if (h.tok > t1) {
        t3 = t2;
        t2 = t1;
        t1 = h.tok;
      } else if (h.tok > t2) {
        t3 = t2;
        t2 = h.tok;
      } else if (h.tok > t3) {
        t3 = h.tok;
      }
    }

    const circ = Number(t.circulatingTok);
    const sniperShare = circ > 0 ? Number(sniperTok) / circ : 1;
    const creatorShare = circ > 0 ? Number(creatorTok) / circ : 1;
    const top1Share = circ > 0 ? Number(t1) / circ : 1;
    const top3Share = circ > 0 ? Number(t1 + t2 + t3) / circ : 1;
    const decentralizedLaunch =
      CFG.decentTop1Max > 0 &&
      top1Share < CFG.decentTop1Max &&
      top3Share < CFG.decentTop3Max &&
      activeCount >= 20;
    const cleanSupply = (sniperShare < CFG.maxSniperShare || decentralizedLaunch) && creatorShare < CFG.maxCreatorShare;

    return { sniperShare, creatorShare, top1Share, top3Share, activeCount, cleanSupply };
  }

  function onBatch(batch: BatchPacket): OutOrder[] {
    if (!hello) return [];
    const { caps, fees } = hello;
    const txFee = BigInt(fees.base_fee_lamports) + BigInt(fees.priority_fee_lamports);
    const curveFeeBps = BigInt(fees.protocol_bps_fallback + fees.creator_bps_fallback);
    const slot = batch.slot;

    // 1. Reconcile fills from prior batches
    for (const f of batch.fills) {
      const pendingOrder = inflight.get(f.client_id);
      inflight.delete(f.client_id);
      if (f.side === 'buy') {
        const tokState = tokens.get(f.mint);
        if (f.status === 'filled') {
          if (!activePos.has(f.mint)) {
            const p0 = tokState && tokState.chainPrice > 0 ? tokState.chainPrice : 0;
            activePos.set(f.mint, {
              mint: f.mint,
              book: pendingOrder?.book ?? 'vbot',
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
        } else if (tokState && pendingOrder?.opening && !activePos.has(f.mint)) {
          if (pendingOrder.book === 'breadth') tokState.breadthDone = false;
        }
      }
    }

    // 2. Ingest on-chain events and update causal holder & flow tables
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
        if (t.chainRealSol > t.athRealSol) {
          t.athRealSol = t.chainRealSol;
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
          t.sellTrades += 1;
          if (holder && holder.tok > 0n) {
            const sold = tokQty > holder.tok ? holder.tok : tokQty;
            holder.tok -= sold;
            t.circulatingTok = t.circulatingTok > sold ? t.circulatingTok - sold : 0n;
            if (holder.tok <= CFG.minHolderDustTok) t.holders.delete(ev.user);
          }
          batchNetFlow.set(ev.mint, (batchNetFlow.get(ev.mint) ?? 0) - solNum);
        }

        const tick: FlowTick = {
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

        if (!touchedSet.has(ev.mint)) {
          touchedSet.add(ev.mint);
          touchedOrder.push(ev.mint);
        }
      } else if (ev.event === 'CompleteEvent') {
        t.graduated = true;
      }
    }

    // Apply exact decision-time offset reserves from harness marks
    for (const m of batch.marks) {
      const t = tokens.get(m.mint);
      if (t) {
        t.markRealSol = BigInt(m.real_quote_reserves);
        t.markRealTok = BigInt(m.real_token_reserves);
        t.markVirtSol = BigInt(m.virtual_quote_reserves);
        t.markVirtTok = BigInt(m.virtual_token_reserves);
      }
    }

    // 3. Recompute account equity & in-flight reservations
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

    // 4. Manage existing open positions (exits, profit banking, skimming, pyramiding)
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
        } else if (bp.staleSlots > 0 && heldSlots >= bp.staleSlots && trueGain < bp.staleMinGain) {
          meta.unwinding = true;
          meta.exitKind = 'stale';
        } else if (heldSlots >= bp.maxHoldSlots) {
          meta.unwinding = true;
          meta.exitKind = 'time';
        }
      }

      // Staged profit banks + continuous repeatSkim profit harvesting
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

      // Full unwind: stop-losses exit in 1 shot; profit/defensive/pre-grad exits pace by impact bps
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

      // Winner-aware real-reserve-capped pyramiding
      if (
        meta.book !== 'breadth' &&
        !sellingMints.has(mint) &&
        t.chainRealSol <= bp.maxAddRealSol &&
        t.markRealTok > 1_000_000n
      ) {
        const eqCap = BigInt(Math.floor(Number(equity) * bp.posEqFrac));
        const poolBoost = trueGain >= bp.winBoostGain ? bp.winPoolMult : 1.0;
        const poolCap = BigInt(Math.floor(Number(t.chainRealSol) * bp.realSolFrac * poolBoost));
        const maxPosCap = eqCap < poolCap ? eqCap : poolCap;
        const committed = cost + (inflightCost.get(mint) ?? 0n);
        const minAddG = meta.addCount < bp.initBurstAdds ? CFG.minAddGainBurst : bp.minGreenAddGain;

        if (
          meta.addCount < bp.maxAdds &&
          slot - meta.lastAddSlot >= 1 &&
          heldSlots <= bp.addWinSlots &&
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

    // 5. Screen touched tokens for new entries across prioritized alpha books
    const drawdownGuardActive = highWaterEquity > 0n && Number(equity) < Number(highWaterEquity) * CFG.equityGuardRatio;
    if (!drawdownGuardActive) {
      const occupied = new Set<string>([...heldPositions.keys(), ...buyingMints]);
      let freeSlots = caps.max_open_positions - occupied.size;

      const candidates: Array<{ mint: string; book: BookId; prio: number; maxStake: bigint; token: TokenState }> = [];

      for (const mint of touchedOrder) {
        const t = tokens.get(mint);
        if (!t || t.graduated || occupied.has(mint) || slot < t.postExitCooldownUntil) continue;
        if (t.athPrice <= 0 || t.circulatingTok <= 0n || t.markRealTok <= 1_000_000n) continue;

        while (t.win15.length > 0 && slot - t.win15[0].slot > CFG.vbotWinSlots) t.win15.shift();
        while (t.win10.length > 0 && slot - t.win10[0].slot > 10) t.win10.shift();
        while (t.win5.length > 0 && slot - t.win5[0].slot > CFG.shkWinSlots) t.win5.shift();

        const peakBuy = batchPeakBuy.get(mint) ?? 0;
        const peakOrgBuy = batchPeakOrgBuy.get(mint) ?? 0;
        const netFlow = batchNetFlow.get(mint) ?? 0;
        const dd = (t.athPrice - t.chainPrice) / t.athPrice;
        const sinceAth = slot - t.athSlot;
        const age = slot - t.createSlot;

        const { sniperShare, creatorShare, top1Share, top3Share, activeCount, cleanSupply } = summarizeHolders(t);

        let minR15 = Infinity;
        for (const x of t.win15) if (x.rSol < minR15) minR15 = x.rSol;
        const curRSol = Number(t.chainRealSol) / 1e9;
        const bounce15 = minR15 > 0 && minR15 < Infinity ? (curRSol - minR15) / minR15 : 0;

        const orgBuyers10 = new Set<string>();
        let net10 = 0;
        for (const x of t.win10) {
          if (x.isBuy) {
            net10 += x.sol;
            if (x.priorMints <= CFG.maxWalletPriorMints) orgBuyers10.add(x.user);
          } else {
            net10 -= x.sol;
          }
        }

        let book: BookId | null = null;
        let prio = 9;

        // Book 1: Early-Age Decentralized Organic V-Bottom
        if (
          slot - t.lastBookSlot.evb >= CFG.evbCooldownSlots &&
          age >= CFG.evbMinAgeSlots &&
          age <= CFG.evbMaxAgeSlots &&
          t.sellTrades >= CFG.evbMinSells &&
          creatorShare < CFG.evbMaxCreatorShare &&
          top1Share < CFG.evbMaxTop1Share &&
          top3Share < CFG.evbMaxTop3Share &&
          activeCount >= CFG.evbMinActiveHolders &&
          t.chainRealSol >= CFG.evbMinRSol &&
          dd >= CFG.evbDdMin &&
          dd <= CFG.evbDdMax &&
          bounce15 >= CFG.evbMinBounce &&
          netFlow > 0 &&
          orgBuyers10.size >= CFG.evbMinOrgBuyers10
        ) {
          book = 'evb';
          prio = 1;
        }

        // Book 2: Clean-Supply Mature V-Bottom Reversal
        if (
          !book &&
          cleanSupply &&
          slot - t.lastBookSlot.vbot >= CFG.vbotCooldownSlots &&
          t.chainRealSol >= CFG.vbotMinRSol &&
          t.athRealSol >= CFG.vbotMinPeakSol &&
          dd >= CFG.vbotDdMin &&
          dd <= CFG.vbotDdMax &&
          sinceAth <= CFG.vbotMaxSincePeak &&
          bounce15 >= CFG.vbotMinBounce &&
          netFlow > 0 &&
          orgBuyers10.size >= CFG.vbotMinOrgBuyers10
        ) {
          book = 'vbot';
          prio = 2;
        }

        // Book 3: Clean-Supply 5-Slot Flash-Dump Organic Catch
        if (
          !book &&
          cleanSupply &&
          slot - t.lastBookSlot.shk >= CFG.shkCooldownSlots &&
          age >= CFG.shkMinAgeSlots &&
          t.chainRealSol >= CFG.shkMinRSol &&
          t.chainRealSol <= CFG.shkMaxRSol &&
          peakOrgBuy >= CFG.shkMinOrgBuySol &&
          orgBuyers10.size >= CFG.shkMinOrgBuyers10 &&
          netFlow > 0
        ) {
          let maxP5 = 0;
          for (const x of t.win5) if (x.price > maxP5) maxP5 = x.price;
          if (maxP5 > 0 && (maxP5 - t.chainPrice) / maxP5 >= CFG.shkMinDropPct) {
            book = 'shk';
            prio = 3;
          }
        }

        // Book 4: Early Decentralized Launch Velocity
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

        // Book 5: Ultra-Clean Mature Organic Dip-Rebound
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

        // Book 6: Ultra-Clean Mature Organic Steady Climber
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

        // Book 7: Clean High-Reserve Breakout
        if (
          !book &&
          CFG.lateEnabled > 0 &&
          slot - t.lastBookSlot.late >= CFG.lateCooldownSlots &&
          age >= CFG.lateMinAgeSlots &&
          t.chainRealSol >= CFG.lateMinRSol &&
          t.chainRealSol <= CFG.lateMaxRSol &&
          sniperShare < CFG.lateMaxSniperShare &&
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

        // Book 8: Ultra-Clean Mature ATH Organic Surge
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

        // Book 9: Micro-sized Breadth (guardrail insurance on quiet 6h windows)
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
          const recentBuyers = new Set<string>();
          for (const x of t.win15) if (x.isBuy) recentBuyers.add(x.user);
          if (recentBuyers.size >= CFG.breadthMinRecentBuyers) {
            book = 'breadth';
            prio = 8;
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
