import test from "node:test";
import assert from "node:assert/strict";
import { evaluateStockShieldSecurityGate } from "../src/stockshield-security-gate.mjs";

const STOCK = "0x1111111111111111111111111111111111111111";
const OTHER = "0x9999999999999999999999999999999999999999";

function inspection(overrides = {}) {
  return {
    evidence: {
      authenticity: { status: "VERIFIED", chain_id: 8453, token_address: STOCK, registered_asset: { address: STOCK, symbol: "AAPLc", decimals: 8 } },
      liquidity: {
        status: "LIQUIDITY_WITHIN_CONFIGURED_THRESHOLDS",
        eligible_total_liquidity_usd: 250_000,
        source: "Aerodrome Base on-chain", verification_status: "ON_CHAIN_VERIFIED",
        policy: {
          normal_min_usd: 200_000,
          medium_min_usd: 100_000,
          high_min_usd: 10_000,
          low_min_usd: 0,
          low_tier_max_usdc: 1_000,
          normal_max_slippage_bps: 300,
          low_tier_max_slippage_bps: 300
        }
      },
      oracle: { status: "NO_DIVERGENCE_DETECTED" },
      market_manipulation: { status: "NO_ABNORMAL_MARKET_SIGNAL" },
      executable_exit: { status: "QUOTED", evidence: ["QUOTE_RETURNED_BY_ETH_CALL"] },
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
      evidence: ["TEST_CONTRACT_AUDIT_EVIDENCE"],
      paused: false,
      pause_evidence: { status: "VERIFIED_UNPAUSED", paused_feature_names: [] },
      buy_tax_pct: 0,
      sell_tax_pct: 0
    }
  };
}


test("exit simulation hard-blocks a confirmed no-route result but warns when evidence is missing", () => {
  const failed = evaluateStockShieldSecurityGate({
    stockAddress: STOCK,
    inspection: inspection({ executable_exit: { status: "UNVERIFIED", chain_id: 8453, evidence: ["NO_SUPPORTED_DIRECT_SELL_POOL_OR_QUOTES_FAILED"] } }),
    contractSecurity: contractAudit()
  });
  assert.equal(failed.checks.find(item => item.id === "stock_executable_exit").status, "FAIL");
  assert.ok(failed.blockedBy.includes("stock_executable_exit"));

  const missing = evaluateStockShieldSecurityGate({
    stockAddress: STOCK,
    inspection: inspection({ executable_exit: undefined }),
    contractSecurity: contractAudit()
  });
  assert.equal(missing.checks.find(item => item.id === "stock_executable_exit").status, "WARNING");
  assert.ok(missing.warningIds.includes("stock_executable_exit"));
});

test("central StockShield gate passes only exact identity and every clean evidence channel", () => {
  const result = evaluateStockShieldSecurityGate({
    stockAddress: STOCK,
    inspection: inspection(),
    contractSecurity: contractAudit()
  });
  assert.equal(result.status, "PASS");
  assert.deepEqual(result.blockedBy, []);
  assert.deepEqual(result.checks.map(item => item.status), ["PASS", "PASS", "PASS", "PASS", "PASS", "PASS", "PASS"]);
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

test("exact-address Base B20 tokens outside Coinbase are warning-only, not identity blocks", () => {
  const result = evaluateStockShieldSecurityGate({
    stockAddress: STOCK,
    inspection: inspection({
      authenticity: { status: "UNVERIFIED", chain_id: 8453, token_address: STOCK, registered_asset: null },
      b20_state: {
        status: "READ", chain_id: 8453, token_address: STOCK, raw_total_supply: "100000000",
        evidence: ["B20_UI_MULTIPLIER_READ", "B20_SCALED_BALANCE_OF_READ", "ERC20_TOTAL_SUPPLY_READ", "ERC20_DECIMALS_READ", "B20_FACTORY_INITIALIZED_CONFIRMED"]
      },
      bstocks: { provider: "BStocks public API" }
    }),
    contractSecurity: contractAudit()
  });
  assert.equal(result.checks.find(item => item.id === "stock_identity").status, "WARNING");
  assert.equal(result.status, "WARNING");
  assert.deepEqual(result.blockedBy, []);
  assert.equal(result.identity.status, "B20_VERIFIED_THIRD_PARTY");
});

test("zero-supply Coinbase registry record remains verified but buy is blocked", () => {
  const result = evaluateStockShieldSecurityGate({
    stockAddress: STOCK,
    inspection: inspection({
      authenticity: {
        status: "VERIFIED", chain_id: 8453, token_address: STOCK,
        registered_asset: { address: STOCK, symbol: "NVDAc", decimals: 8, total_supply: "0" }
      }
    }),
    contractSecurity: contractAudit()
  });
  assert.equal(result.checks.find(item => item.id === "stock_identity").status, "PASS");
  assert.equal(result.checks.find(item => item.id === "stock_supply").status, "FAIL");
  assert.ok(result.blockedBy.includes("stock_supply"));
});

test("central StockShield gate rejects mismatched authenticity chain and token address bindings", () => {
  for (const authenticity of [
    { status: "VERIFIED", chain_id: 84532, token_address: STOCK, registered_asset: { address: STOCK, symbol: "AAPLc", decimals: 8 } },
    { status: "VERIFIED", chain_id: 8453, token_address: OTHER, registered_asset: { address: STOCK, symbol: "AAPLc", decimals: 8 } },
    { status: "VERIFIED", chain_id: 8453, token_address: STOCK, registered_asset: { address: OTHER, symbol: "AAPLc", decimals: 8 } },
    { status: "VERIFIED", registered_asset: { address: STOCK, symbol: "AAPLc", decimals: 8 } }
  ]) {
    const result = evaluateStockShieldSecurityGate({
      stockAddress: STOCK,
      inspection: inspection({ authenticity }),
      contractSecurity: contractAudit()
    });
    assert.equal(result.status, "BLOCKED");
    assert.ok(result.blockedBy.includes("stock_identity"));
  }
});

test("clean liquidity labels without measured eligible depth stay unverified warnings, not fake PASS or hard blocks", () => {
  for (const status of ["VERIFIED", "LIQUIDITY_WITHIN_CONFIGURED_THRESHOLDS"]) {
    const result = evaluateStockShieldSecurityGate({
      stockAddress: STOCK,
      inspection: inspection({ liquidity: { status } }),
      contractSecurity: contractAudit()
    });
    assert.ok(["LOW", "WARNING"].includes(result.checks.find(item => item.id === "stock_liquidity").status));
    assert.ok(!result.blockedBy.includes("stock_liquidity"));
  }
});

test("central StockShield gate warns on zero/unverified liquidity and on NAV/manipulation signals", () => {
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
    if (key === "liquidity") {
      assert.notEqual(result.status, "BLOCKED");
      assert.ok(["LOW", "WARNING"].includes(result.checks.find(item => item.id === "stock_liquidity").status));
      assert.ok(!result.blockedBy.includes("stock_liquidity"));
    } else {
      assert.equal(result.status, "WARNING");
      assert.equal(result.checks.find(item => item.id === "stock_" + key).status, "WARNING");
      assert.ok(result.warningIds.includes("stock_" + key));
    }
  }
});

test("central StockShield gate blocks contract audit risk but warns on caution", () => {
  for (const status of ["CONTRACT_SECURITY_RISK", "CONTRACT_SECURITY_CAUTION"]) {
    const result = evaluateStockShieldSecurityGate({
      stockAddress: STOCK,
      inspection: inspection(),
      contractSecurity: contractAudit(status)
    });
    if (status === "CONTRACT_SECURITY_RISK") {
      assert.equal(result.status, "BLOCKED");
      assert.ok(result.blockedBy.includes("stock_contract_security"));
    } else {
      assert.equal(result.status, "WARNING");
      assert.ok(result.warningIds.includes("stock_contract_security"));
    }
  }
});

test("missing contract audit warns; wrong-address and wrong-chain audit responses block", () => {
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
    const mismatched = contractSecurity?.body?.token_address === OTHER || contractSecurity?.body?.chain_id === 84532;
    assert.equal(result.status, mismatched ? "BLOCKED" : "WARNING");
    assert.equal(result.checks.find(item => item.id === "stock_contract_security").status, mismatched ? "FAIL" : "WARNING");
  }
});

test("missing liquidity evidence remains explicitly unverified and warning-only", () => {
  const result = evaluateStockShieldSecurityGate({
    stockAddress: STOCK,
    inspection: inspection({
      liquidity: { status: "NOT_CHECKED" },
      oracle: null,
      market_manipulation: { status: "UNAVAILABLE" }
    }),
    contractSecurity: contractAudit()
  });
  assert.equal(result.status, "WARNING");
  assert.deepEqual(result.blockedBy, []);
  assert.equal(result.checks.find(item => item.id === "stock_liquidity").status, "LOW");
  assert.equal(result.checks.find(item => item.id === "stock_oracle").status, "WARNING");
  assert.equal(result.checks.find(item => item.id === "stock_market_manipulation").status, "WARNING");
});

test("a labelled last-good liquidity cache can pass, and a live UNVERIFIED read cannot", () => {
  const cached = evaluateStockShieldSecurityGate({
    stockAddress: STOCK,
    inspection: inspection({
      liquidity: {
        status: "LIQUIDITY_WITHIN_CONFIGURED_THRESHOLDS",
        eligible_total_liquidity_usd: 250_000,
        source: "Aerodrome Base on-chain", verification_status: "ON_CHAIN_VERIFIED",
        policy: {
          normal_min_usd: 200_000,
          medium_min_usd: 100_000,
          high_min_usd: 10_000,
          low_min_usd: 0,
          low_tier_max_usdc: 1_000,
          normal_max_slippage_bps: 300,
          low_tier_max_slippage_bps: 300
        },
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
  assert.ok(["LOW", "WARNING"].includes(live.checks.find(item => item.id === "stock_liquidity").status));

  const coded = evaluateStockShieldSecurityGate({
    stockAddress: STOCK,
    inspection: inspection({ liquidity: { status: "UNVERIFIED", failure_code: "MISSING_POOL_DEPTH" } }),
    contractSecurity: contractAudit()
  });
  const liquidity = coded.checks.find(item => item.id === "stock_liquidity");
  assert.ok(["LOW", "WARNING"].includes(liquidity.status));
  assert.ok(!coded.blockedBy.includes("stock_liquidity"));
});

function restrictionsFor(body = {}, audit = contractAudit()) {
  Object.assign(audit.body, body);
  const result = evaluateStockShieldSecurityGate({ stockAddress: STOCK, inspection: inspection(), contractSecurity: audit });
  return { result, check: result.checks.find(item => item.id === "token_restrictions") };
}

test("token_restrictions passes a clean, unpaused, zero-tax token", () => {
  const { result, check } = restrictionsFor();
  assert.equal(check.status, "PASS");
  assert.equal(result.status, "PASS");
});

test("token_restrictions blocks pause and high tax but warns on lower non-zero tax", () => {
  for (const body of [{ paused: true }, { buy_tax_pct: 5 }, { sell_tax_pct: 10 }]) {
    const { result, check } = restrictionsFor(body);
    assert.equal(check.status, "FAIL");
    assert.ok(result.blockedBy.includes("token_restrictions"));
  }
  for (const body of [{ buy_tax_pct: 1 }, { sell_tax_pct: 0.1 }]) {
    const { result, check } = restrictionsFor(body);
    assert.equal(check.status, "WARNING");
    assert.ok(result.warningIds.includes("token_restrictions"));
  }
  const restricted = restrictionsFor({ transfer_restricted: true });
  assert.equal(restricted.check.status, "FAIL");
});

test("verified transfer pauses and authorization restrictions hard-block even when the contract audit is UNVERIFIED", () => {
  const audit = contractAudit("UNVERIFIED");
  audit.body.paused = true;
  audit.body.pause_evidence = { status: "VERIFIED_PAUSED", paused_feature_names: ["TRANSFER"] };
  const contractPause = restrictionsFor({}, audit);
  assert.equal(contractPause.check.status, "FAIL");

  const b20 = {
    chain_id: 8453,
    token_address: STOCK,
    pause_state: { status: "VERIFIED_PAUSED", paused_feature_names: ["TRANSFER"], transfer_paused: true },
    transfer_state: { status: "VERIFIED_PAUSED" },
    authorization_state: { status: "UNVERIFIED" }
  };
  const b20Pause = evaluateStockShieldSecurityGate({
    stockAddress: STOCK,
    inspection: inspection({ b20_state: b20 }),
    contractSecurity: contractAudit()
  });
  assert.equal(b20Pause.checks.find(item => item.id === "token_restrictions").status, "FAIL");

  const restricted = evaluateStockShieldSecurityGate({
    stockAddress: STOCK,
    inspection: inspection({ b20_state: { ...b20, pause_state: { status: "VERIFIED_UNPAUSED", paused_feature_names: [], transfer_paused: false },
      transfer_state: { status: "VERIFIED_CLEAR" }, authorization_state: { status: "VERIFIED_RESTRICTED" } } }),
    contractSecurity: contractAudit()
  });
  assert.equal(restricted.checks.find(item => item.id === "token_restrictions").status, "FAIL");
});

test("a verified non-transfer B20 pause warns but does not pretend holder transfers are paused", () => {
  const audit = contractAudit();
  audit.body.paused = true;
  audit.body.pause_evidence = { status: "VERIFIED_PAUSED", paused_feature_names: ["MINT"] };
  const { result, check } = restrictionsFor({}, audit);
  assert.equal(check.status, "WARNING");
  assert.ok(!result.blockedBy.includes("token_restrictions"));
});

test("token_restrictions is UNKNOWN when the pause read failed", () => {
  for (const paused of [null, undefined, "false"]) {
    const { result, check } = restrictionsFor({ paused });
    assert.equal(check.status, "WARNING");
    assert.ok(result.warningIds.includes("token_restrictions"));
  }
});

test("token_restrictions is UNKNOWN when a tax is missing or invalid", () => {
  for (const body of [{ buy_tax_pct: null }, { sell_tax_pct: undefined }, { buy_tax_pct: "0" }, { sell_tax_pct: -1 }]) {
    assert.equal(restrictionsFor(body).check.status, "WARNING");
  }
});

test("token_restrictions is UNKNOWN for an address or chain mismatch", () => {
  for (const audit of [
    contractAudit("NO_CONTRACT_RISK_SIGNAL_DETECTED", OTHER, 8453),
    contractAudit("NO_CONTRACT_RISK_SIGNAL_DETECTED", STOCK, 84532)
  ]) {
    assert.equal(restrictionsFor({}, audit).check.status, "WARNING");
  }
});

test("an UNVERIFIED audit warns even with a clean pause read", () => {
  const { result, check } = restrictionsFor({}, contractAudit("UNVERIFIED"));
  assert.equal(check.status, "WARNING");
  assert.equal(result.status, "WARNING");
});
