export type Mandate = {
  theme: string;
  maxSingleWeightPct: number;
  minLiquidityUsd: number;
  maxPriceAgeHours: number;
  excludedSymbols: string[];
  cashReservePct: number;
};

export type DiscoveryAsset = {
  symbol: string;
  name: string;
  issuer: string;
  contractAddress: string;
  officialContractAddress?: string;
  chainId: number;
  priceUsd?: number;
  priceAgeHours?: number;
  liquidityUsd: number;
  eligibleLiquidityUsd: number;
  oracleStatus: "HEALTHY" | "DIVERGENT" | "UNAVAILABLE";
  theme: string;
  corporateAction?: string;
};

export type AssetDecision = DiscoveryAsset & {
  status: "ELIGIBLE_FOR_REVIEW" | "BLOCKED_BY_POLICY";
  weightPct: number;
  reasons: string[];
  blockReason?: string;
};

export type GuardedProposal = {
  status: "REVIEW" | "REJECTED";
  chainId: 8453;
  mandate: Mandate;
  proposal: AssetDecision[];
  blocked: AssetDecision[];
  cashReservePct: number;
  approvalRequired: true;
  executionEnabled: false;
  advisoryOnly: true;
  evidence: string[];
  checkedAt: string;
};

export const demoDiscovery: DiscoveryAsset[] = [
  {
    symbol: "NVDAc",
    name: "NVIDIA Corporation",
    issuer: "Coinbase Wrapped Assets",
    contractAddress: "0x8b3c…f21a",
    officialContractAddress: "0x8b3c…f21a",
    chainId: 8453,
    priceUsd: 152.81,
    priceAgeHours: 2.4,
    liquidityUsd: 184000,
    eligibleLiquidityUsd: 125000,
    oracleStatus: "HEALTHY",
    theme: "AI infrastructure",
  },
  {
    symbol: "MSFTc",
    name: "Microsoft Corporation",
    issuer: "Coinbase Wrapped Assets",
    contractAddress: "0x4d9e…c04b",
    officialContractAddress: "0x4d9e…c04b",
    chainId: 8453,
    priceUsd: 517.2,
    priceAgeHours: 4.1,
    liquidityUsd: 109000,
    eligibleLiquidityUsd: 83000,
    oracleStatus: "HEALTHY",
    theme: "AI infrastructure",
  },
  {
    symbol: "AMDc",
    name: "Advanced Micro Devices",
    issuer: "Coinbase Wrapped Assets",
    contractAddress: "0x71aa…19de",
    officialContractAddress: "0x71aa…19de",
    chainId: 8453,
    priceUsd: 211.44,
    priceAgeHours: 5.8,
    liquidityUsd: 92000,
    eligibleLiquidityUsd: 61000,
    oracleStatus: "HEALTHY",
    theme: "AI infrastructure",
  },
  {
    symbol: "UNKNOWNc",
    name: "Unverified tokenized stock",
    issuer: "Unknown issuer",
    contractAddress: "0xdead…beef",
    chainId: 8453,
    priceUsd: 74.2,
    priceAgeHours: 1.2,
    liquidityUsd: 220000,
    eligibleLiquidityUsd: 220000,
    oracleStatus: "HEALTHY",
    theme: "AI infrastructure",
  },
  {
    symbol: "ORCLc",
    name: "Oracle Corporation",
    issuer: "Coinbase Wrapped Assets",
    contractAddress: "0x16af…a993",
    officialContractAddress: "0x16af…a993",
    chainId: 8453,
    priceUsd: 202.18,
    priceAgeHours: 47.6,
    liquidityUsd: 74000,
    eligibleLiquidityUsd: 39000,
    oracleStatus: "DIVERGENT",
    theme: "AI infrastructure",
    corporateAction: "NAV freshness outside mandate window",
  },
];

export const defaultMandate: Mandate = {
  theme: "AI infrastructure",
  maxSingleWeightPct: 40,
  minLiquidityUsd: 50000,
  maxPriceAgeHours: 24,
  excludedSymbols: ["MSTRc"],
  cashReservePct: 10,
};

export function validateMandate(mandate: Mandate): string[] {
  const errors: string[] = [];
  if (!mandate.theme.trim()) errors.push("THEME_REQUIRED");
  if (mandate.maxSingleWeightPct < 1 || mandate.maxSingleWeightPct > 100) errors.push("MAX_WEIGHT_OUT_OF_RANGE");
  if (mandate.minLiquidityUsd < 0) errors.push("MIN_LIQUIDITY_NEGATIVE");
  if (mandate.maxPriceAgeHours <= 0) errors.push("MAX_PRICE_AGE_INVALID");
  if (mandate.cashReservePct < 0 || mandate.cashReservePct > 99) errors.push("CASH_RESERVE_OUT_OF_RANGE");
  if (!Array.isArray(mandate.excludedSymbols) || mandate.excludedSymbols.some(symbol => typeof symbol !== "string")) errors.push("EXCLUSIONS_INVALID");
  if (mandate.cashReservePct + mandate.maxSingleWeightPct < mandate.cashReservePct) errors.push("UNSAFE_WEIGHT_CONFIGURATION");
  return errors;
}

function evaluate(asset: DiscoveryAsset, mandate: Mandate): AssetDecision {
  const reasons: string[] = [];
  let blockReason: string | undefined;
  if (!asset.officialContractAddress || asset.contractAddress !== asset.officialContractAddress) blockReason = "CONTRACT_NOT_IN_ISSUER_DIRECTORY";
  else if (asset.chainId !== 8453) blockReason = "BASE_CHAIN_MISMATCH";
  else if (!asset.priceUsd || asset.priceUsd <= 0) blockReason = "PRICE_DATA_MISSING";
  else if (asset.priceAgeHours === undefined || asset.priceAgeHours > mandate.maxPriceAgeHours) blockReason = "PRICE_DATA_STALE";
  else if (asset.eligibleLiquidityUsd < mandate.minLiquidityUsd) blockReason = "LIQUIDITY_BELOW_POLICY_MINIMUM";
  else if (mandate.excludedSymbols.includes(asset.symbol)) blockReason = "EXCLUDED_BY_USER_MANDATE";
  else if (asset.oracleStatus !== "HEALTHY") blockReason = "ORACLE_DIVERGENCE_ABOVE_LIMIT";
  else {
    reasons.push("ISSUER_CONTRACT_MATCH", "BASE_CHAIN_MATCH", "PRICE_FRESH_WITHIN_POLICY", "ELIGIBLE_LIQUIDITY_ABOVE_POLICY_MINIMUM", "ORACLE_HEALTHY");
  }
  return { ...asset, status: blockReason ? "BLOCKED_BY_POLICY" : "ELIGIBLE_FOR_REVIEW", weightPct: 0, reasons, blockReason };
}

export function buildGuardedPortfolio(discovery: DiscoveryAsset[], mandate: Mandate, checkedAt = "2026-12-12T14:00:00Z"): GuardedProposal {
  const validationErrors = validateMandate(mandate);
  if (validationErrors.length) {
    return { status: "REJECTED", chainId: 8453, mandate, proposal: [], blocked: [], cashReservePct: mandate.cashReservePct, approvalRequired: true, executionEnabled: false, advisoryOnly: true, evidence: validationErrors, checkedAt };
  }
  const decisions = discovery.map(asset => evaluate(asset, mandate));
  const eligible = decisions.filter(asset => asset.status === "ELIGIBLE_FOR_REVIEW");
  const initialWeight = eligible.length ? (100 - mandate.cashReservePct) / eligible.length : 0;
  const weight = Math.min(initialWeight, mandate.maxSingleWeightPct);
  const proposal = eligible.map(asset => ({ ...asset, weightPct: Number(weight.toFixed(1)), reasons: [...asset.reasons, "WITHIN_SINGLE_ASSET_WEIGHT_LIMIT"] }));
  return {
    status: "REVIEW",
    chainId: 8453,
    mandate,
    proposal,
    blocked: decisions.filter(asset => asset.status === "BLOCKED_BY_POLICY"),
    cashReservePct: Number((100 - proposal.reduce((sum, asset) => sum + asset.weightPct, 0)).toFixed(1)),
    approvalRequired: true,
    executionEnabled: false,
    advisoryOnly: true,
    evidence: ["ISSUER_REFERENCE_CHECK", "BASE_CHAIN_VALIDATION", "MARKET_DATA_FRESHNESS_CHECK", "LIQUIDITY_POLICY_CHECK", "ORACLE_HEALTH_CHECK", "CONCENTRATION_POLICY_CHECK"],
    checkedAt,
  };
}
