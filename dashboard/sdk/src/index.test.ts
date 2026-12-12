import { describe, expect, it } from "vitest";
import { checkX402Payment, createBaseX402Policy } from "./index";

const baseIntent = { network: "eip155:8453", asset: "0xUSDC", amountAtomic: 1000n, payTo: "0xmerchant", resource: "/report" };

function policy() {
  return createBaseX402Policy({ allowedAssets: ["0xusdc"], allowedPayees: ["0xmerchant"] });
}

describe("PayGuard x402 SDK", () => {
  it("allows a small Base payment within policy", () => {
    const decision = checkX402Payment(baseIntent, policy());
    expect(decision.status).toBe("ALLOWED");
    expect(decision.executionEnabled).toBe(false);
  });

  it("blocks an unapproved network and payee", () => {
    expect(checkX402Payment({ ...baseIntent, network: "eip155:1" }, policy()).code).toBe("X402_NETWORK_NOT_ALLOWED");
    expect(checkX402Payment({ ...baseIntent, payTo: "0xunknown" }, policy()).code).toBe("X402_PAYEE_NOT_ALLOWED");
  });

  it("blocks per-payment and cumulative spend breaches", () => {
    expect(checkX402Payment({ ...baseIntent, amountAtomic: 10001n }, policy()).code).toBe("X402_SPEND_LIMIT_EXCEEDED");
    expect(checkX402Payment({ ...baseIntent, amountAtomic: 2000n }, createBaseX402Policy({ allowedAssets: ["0xusdc"], allowedPayees: ["0xmerchant"], cumulativeSpendAtomic: 49000n })).code).toBe("X402_SPEND_LIMIT_EXCEEDED");
  });

  it("requires approval above the configured threshold", () => {
    const decision = checkX402Payment({ ...baseIntent, amountAtomic: 5000n }, policy());
    expect(decision.status).toBe("REVIEW");
    expect(decision.code).toBe("X402_APPROVAL_REQUIRED");
  });
});
