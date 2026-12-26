import test from "node:test";
import assert from "node:assert/strict";
import { evaluateStockShieldSecurityGate } from "../src/stockshield-security-gate.mjs";

const STOCK = "0x1111111111111111111111111111111111111111";
const OTHER = "0x9999999999999999999999999999999999999999";

function b20State(tokenAddress = STOCK, chainId = 8453, transferStatus = "VERIFIED_CLEAR") {
  return {
    status: "READ",
    chain_id: chainId,
    token_address: tokenAddress,
    transfer_state: { status: transferStatus }
  };
}

function inspection(overrides = {}) {
  return {
    evidence: {
      authenticity: { status: "VERIFIED", registered_asset: { address: STOCK, symbol: "AAPLc", decimals: 8 } },
      liquidity: { status: "LIQUIDITY_WITHIN_CONFIGURED_THRESHOLDS" },
      oracle: { status: "NO_DIVERGENCE_DETECTED" },
      market_manipulation: { status: "NO_ABNORMAL_MARKET_SIGNAL" },
      b20_state: b20State(),
      ...overrides
    }
  };
}

function contractAudit(status = "NO_CONTRACT_RISK_SIGNAL_DETECTED", tokenAddress = STOCK, chainId = 8453) {
  return {
    status: 200,
    body: {
      status,
      token_address: tokenAddress,
      chain_id: chainId,
      buy_tax_pct: 0,
      sell_tax_pct: 0,
      evidence: ["TEST_CONTRACT_AUDIT_EVIDENCE"]
    }
  };
}

test("central StockShield gate passes only exact identity and every clean evidence channel", () => {
  const result = evaluateStockShieldSecurityGate({
    stockAddress: STOCK,
    inspection: inspection(),
    contractSecurity: contractAudit()
  });
  assert.equal(result.status, "PASS");
  assert.deepEqual(result.blockedBy, []);
  assert.deepEqual(result.checks.map(item => item.status), ["PASS", "PASS", "PASS", "PASS", "PASS", "PASS"]);
  assert.equal(result.checks.find(item => item.id === "token_restrictions").status, "PASS");
  assert.equal(result.contractSecurity.status, "NO_CONTRACT_RISK_SIGNAL_DETECTED");
  assert.equal(result.readOnly, true);
  assert.equal(result.safetyProof, false);
});

test("central StockShield gate blocks an unverified or mismatched issuer identity", () => {
  for (const [address, body] of [
    [STOCK, inspection({ authenticity: { status: "UNVERIFIED", registered_asset: { address: STOCK } } })],
    [OTHER, inspection()]
  ]) {
    const result = evaluateStockShieldSecurityGate({
      stockAddress: address,
      inspection: body,
      contractSecurity: contractAudit()
    });
    assert.equal(result.status, "BLOCKED");
    assert.ok(result.blockedBy.includes("stock_identity"));
  }
});

test("central StockShield gate blocks liquidity, oracle and market-manipulation risks", () => {
  for (const [key, status] of [
    ["liquidity", "ZERO_LIQUIDITY_REPORTED"],
    ["oracle", "ORACLE_STALE"],
    ["market_manipulation", "POSSIBLE_MANIPULATION_SIGNAL"]
  ]) {
    const result = evaluateStockShieldSecurityGate({
      stockAddress: STOCK,
      inspection: inspection({ [key]: { status } }),
      contractSecurity: contractAudit()
    });
    assert.equal(result.status, "BLOCKED");
    assert.ok(result.blockedBy.includes("stock_" + key));
  }
});

test("central StockShield gate blocks contract audit risk and caution statuses", () => {
  for (const status of ["CONTRACT_SECURITY_RISK", "CONTRACT_SECURITY_CAUTION"]) {
    const result = evaluateStockShieldSecurityGate({
      stockAddress: STOCK,
      inspection: inspection(),
      contractSecurity: contractAudit(status)
    });
    assert.equal(result.status, "BLOCKED");
    assert.ok(result.blockedBy.includes("stock_contract_security"));
  }
});

test("missing, unknown, wrong-address and wrong-chain contract audits never pass", () => {
  for (const contractSecurity of [
    null,
    contractAudit("UNVERIFIED"),
    contractAudit("NO_CONTRACT_RISK_SIGNAL_DETECTED", OTHER, 8453),
    contractAudit("NO_CONTRACT_RISK_SIGNAL_DETECTED", STOCK, 84532),
    { status: 503, body: null }
  ]) {
    const result = evaluateStockShieldSecurityGate({
      stockAddress: STOCK,
      inspection: inspection(),
      contractSecurity
    });
    assert.equal(result.status, "BLOCKED");
    assert.ok(result.blockedBy.includes("stock_contract_security"));
    assert.equal(result.checks.find(item => item.id === "stock_contract_security").status, "UNKNOWN");
  }
});

test("missing and unknown inspection evidence remains UNKNOWN, never PASS", () => {
  const result = evaluateStockShieldSecurityGate({
    stockAddress: STOCK,
    inspection: inspection({
      liquidity: { status: "NOT_CHECKED" },
      oracle: null,
      market_manipulation: { status: "UNAVAILABLE" }
    }),
    contractSecurity: contractAudit()
  });
  assert.equal(result.status, "BLOCKED");
  assert.deepEqual(result.blockedBy, ["stock_liquidity", "stock_oracle", "stock_market_manipulation"]);
  assert.ok(result.checks.filter(item => item.status === "UNKNOWN").every(item => item.detail.includes("unknown evidence blocks")));
});

test("a labelled last-good liquidity cache can pass, and a live UNVERIFIED read cannot", () => {
  const cached = evaluateStockShieldSecurityGate({
    stockAddress: STOCK,
    inspection: inspection({
      liquidity: {
        status: "LIQUIDITY_WITHIN_CONFIGURED_THRESHOLDS",
        evidence_freshness: "CACHED_LAST_GOOD",
        cache_age_seconds: 90,
        live_status: "UNVERIFIED"
      }
    }),
    contractSecurity: contractAudit()
  });
  assert.equal(cached.checks.find(item => item.id === "stock_liquidity").status, "PASS");
  assert.match(cached.checks.find(item => item.id === "stock_liquidity").detail, /not a conversion of the live UNKNOWN into PASS/);

  const live = evaluateStockShieldSecurityGate({
    stockAddress: STOCK,
    inspection: inspection({ liquidity: { status: "UNVERIFIED", evidence_freshness: "LIVE" } }),
    contractSecurity: contractAudit()
  });
  assert.equal(live.checks.find(item => item.id === "stock_liquidity").status, "UNKNOWN");

  const coded = evaluateStockShieldSecurityGate({
    stockAddress: STOCK,
    inspection: inspection({ liquidity: { status: "UNVERIFIED", failure_code: "MISSING_POOL_DEPTH" } }),
    contractSecurity: contractAudit()
  });
  const liquidity = coded.checks.find(item => item.id === "stock_liquidity");
  assert.equal(liquidity.status, "UNKNOWN");
  assert.match(liquidity.detail, /failure_code=MISSING_POOL_DEPTH/);
  assert.ok(coded.blockedBy.includes("stock_liquidity"));
});


test("token restrictions use token-bound Base B20 transfer state and both audit tax values", () => {
  const paused = evaluateStockShieldSecurityGate({
    stockAddress: STOCK,
    inspection: inspection({ b20_state: b20State(STOCK, 8453, "VERIFIED_PAUSED") }),
    contractSecurity: contractAudit()
  });
  assert.equal(paused.checks.find(item => item.id === "token_restrictions").status, "FAIL");
  assert.ok(paused.blockedBy.includes("token_restrictions"));

  const wrongToken = evaluateStockShieldSecurityGate({
    stockAddress: STOCK,
    inspection: inspection({ b20_state: b20State(OTHER, 8453, "VERIFIED_CLEAR") }),
    contractSecurity: contractAudit()
  });
  assert.equal(wrongToken.checks.find(item => item.id === "token_restrictions").status, "UNKNOWN");
  assert.ok(wrongToken.blockedBy.includes("token_restrictions"));

  const wrongChain = evaluateStockShieldSecurityGate({
    stockAddress: STOCK,
    inspection: inspection({ b20_state: b20State(STOCK, 84532, "VERIFIED_CLEAR") }),
    contractSecurity: contractAudit()
  });
  assert.equal(wrongChain.checks.find(item => item.id === "token_restrictions").status, "UNKNOWN");

  const unavailablePause = evaluateStockShieldSecurityGate({
    stockAddress: STOCK,
    inspection: inspection({ b20_state: b20State(STOCK, 8453, "UNVERIFIED") }),
    contractSecurity: contractAudit()
  });
  assert.equal(unavailablePause.checks.find(item => item.id === "token_restrictions").status, "UNKNOWN");

  const taxed = evaluateStockShieldSecurityGate({
    stockAddress: STOCK,
    inspection: inspection(),
    contractSecurity: {
      ...contractAudit(),
      body: { ...contractAudit().body, buy_tax_pct: 1 }
    }
  });
  assert.equal(taxed.checks.find(item => item.id === "token_restrictions").status, "FAIL");
});
