import { describe, expect, it } from "vitest";
import { buildGuardedPortfolio, defaultMandate, demoDiscovery, validateMandate } from "./guardedPortfolio";

describe("guarded portfolio policy", () => {
  it("builds a deterministic review proposal and preserves cash", () => {
    const result = buildGuardedPortfolio(demoDiscovery, defaultMandate);
    expect(result.status).toBe("REVIEW");
    expect(result.proposal.map(asset => asset.symbol)).toEqual(["NVDAc", "MSFTc", "AMDc"]);
    expect(result.proposal.every(asset => asset.weightPct <= 40)).toBe(true);
    expect(result.cashReservePct).toBe(10);
    expect(result.executionEnabled).toBe(false);
  });

  it("blocks unknown contracts and stale or divergent evidence", () => {
    const result = buildGuardedPortfolio(demoDiscovery, defaultMandate);
    expect(result.blocked.map(asset => asset.blockReason)).toEqual([
      "CONTRACT_NOT_IN_ISSUER_DIRECTORY",
      "PRICE_DATA_STALE",
    ]);
  });

  it("rejects unsafe mandates", () => {
    expect(validateMandate({ ...defaultMandate, maxSingleWeightPct: 101 })).toContain("MAX_WEIGHT_OUT_OF_RANGE");
    expect(buildGuardedPortfolio(demoDiscovery, { ...defaultMandate, minLiquidityUsd: -1 }).status).toBe("REJECTED");
  });

  it("caps equal weights when the mandate cap prevents full allocation", () => {
    const result = buildGuardedPortfolio(demoDiscovery.slice(0, 2), { ...defaultMandate, maxSingleWeightPct: 30 });
    expect(result.proposal.every(asset => asset.weightPct === 30)).toBe(true);
    expect(result.cashReservePct).toBe(40);
  });
});
