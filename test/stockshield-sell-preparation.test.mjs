import test from "node:test";
import assert from "node:assert/strict";
import {
  prepareStockSellQuote,
  SELL_MAX_USDC_NOTIONAL
} from "../src/stockshield-sell-preparation.mjs";
import { ZEROEX_SETTLER_REGISTRY_BASE, ZEROEX_SETTLER_OWNER_OF_SELECTOR, ZEROEX_SETTLER_PREV_SELECTOR } from "../src/zeroex-settler-registry.mjs";

const STOCK = "0x1111111111111111111111111111111111111111";
const WALLET = "0x2222222222222222222222222222222222222222";
const SETTLER = "0x3333333333333333333333333333333333333333";
const ALLOWANCE_HOLDER = "0x0000000000001ff3684f28c67538d4d072c22734";
const USDC = "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913";
function registryEvidence(target = SETTLER) {
  return {
    status: "VERIFIED", verified: true, target,
    registryAddress: ZEROEX_SETTLER_REGISTRY_BASE, featureId: 2, chainId: "0x2105", blockNumber: "0x1234",
    registeredSettlerAddress: target, matchedBy: "ownerOf", deployment: "CURRENT",
    registryChecks: {
      ownerOf: { selector: ZEROEX_SETTLER_OWNER_OF_SELECTOR, signature: "ownerOf(uint256)", queried: true, result: target, matchesTarget: true },
      prev: { selector: ZEROEX_SETTLER_PREV_SELECTOR, signature: "prev(uint128)", queried: false, result: null, matchesTarget: false }
    }
  };
}

function contractAudit(status = "NO_CONTRACT_RISK_SIGNAL_DETECTED", tokenAddress = STOCK, chainId = 8453) {
  return {
    status: 200,
    body: { paused: false, buy_tax_pct: 0, sell_tax_pct: 0, status, token_address: tokenAddress, chain_id: chainId, evidence: ["TEST_AUDIT"] }
  };
}

function inspection(status = "VERIFIED") {
  return {
    status: 200,
    body: {
      evidence: {
        authenticity: {
          status,
          chain_id: 8453,
          token_address: STOCK,
          registered_asset: { address: STOCK, symbol: "AAPLc", decimals: 8 }
        },
        liquidity: {"status":"LIQUIDITY_WITHIN_CONFIGURED_THRESHOLDS","eligible_total_liquidity_usd":250000,"source":"Aerodrome Base on-chain","verification_status":"ON_CHAIN_VERIFIED","policy":{"normal_min_usd":200000,"medium_min_usd":100000,"high_min_usd":10000,"low_min_usd":0,"low_tier_max_usdc":1000,"normal_max_slippage_bps":300,"low_tier_max_slippage_bps":300}},
        oracle: { status: "NO_DIVERGENCE_DETECTED" },
        market_manipulation: { status: "NO_ABNORMAL_MARKET_SIGNAL" },
        executable_exit: { status: "QUOTED", evidence: ["QUOTE_RETURNED_BY_ETH_CALL"] },
        contract_security: { status: "NO_CONTRACT_RISK_SIGNAL_DETECTED" }
      }
    }
  };
}

function quote(overrides = {}, minOut = "49000000") {
  const normalized = {
    liquidityAvailable: true,
    sellToken: STOCK,
    buyToken: USDC,
    sellAmount: "125000000",
    buyAmount: "50000000",
    minBuyAmount: minOut,
    transaction: { to: ALLOWANCE_HOLDER, value: "0", data: "0x1234" },
    allowanceTarget: ALLOWANCE_HOLDER,
    allowanceIssueSpender: ALLOWANCE_HOLDER,
    issues: { present: true, balance: null, simulationIncomplete: false, allowance: { spender: ALLOWANCE_HOLDER } },
    ...overrides
  };
  return {
    provider: "0x-v2",
    dataStatus: "AVAILABLE",
    verdict: "PASS",
    reasonCodes: [],
    normalized,
    decodedTransaction: {
      operation: "ZEROEX_ALLOWANCE_HOLDER_EXEC",
      decoded: {
        operator: SETTLER,
        token: STOCK,
        amount: "125000000",
        target: SETTLER,
        settlerExecute: { recipient: WALLET, buyToken: USDC, minAmountOut: normalized.minBuyAmount }
      }
    }
  };
}

test("unknown issuer identity returns the exact verified-list rejection before a sell quote", async () => {
  let quoteCalled = false;
  const result = await prepareStockSellQuote(
    { stockAddress: STOCK, taker: WALLET, stockAmount: "1.25" },
    {
      proxy: async args => args.operation === "contractSecurity"
        ? contractAudit()
        : { status: 200, body: { evidence: {
            authenticity: { status: "UNVERIFIED", chain_id: 8453, token_address: STOCK, registered_asset: null },
            liquidity: { status: "UNVERIFIED" },
            oracle: { status: "UNVERIFIED" },
            market_manipulation: { status: "UNVERIFIED" }
          } } },
      quoteInspector: async () => { quoteCalled = true; return quote(); },
      settlerVerifier: async target => registryEvidence(target)
    }
  );
  assert.equal(result.body.decision, "BLOCKED");
  assert.equal(result.body.error, "This token is not in the verified list");
  assert.equal(result.body.transaction, null);
  assert.equal(quoteCalled, false);
});

test("sell quote preparation fixes Base Mainnet and maps exact stock units to USDC", async () => {
  const calls = [];
  const result = await prepareStockSellQuote(
    { stockAddress: STOCK, taker: WALLET, stockAmount: "1.25", slippageBps: 100 },
    {
      proxy: async args => { calls.push({ type: args.operation, args }); return args.operation === "contractSecurity" ? contractAudit() : inspection(); },
      quoteInspector: async args => { calls.push({ type: "quote", args }); return quote(); },
      settlerVerifier: async target => { calls.push({ type: "settler", target }); return registryEvidence(SETTLER); },
      clientIp: "203.0.113.7"
    }
  );
  assert.equal(result.statusCode, 200);
  assert.equal(calls[0].args.operation, "inspect");
  assert.equal(calls[0].args.address, STOCK.toLowerCase());
  assert.equal(calls[0].args.clientIp, "203.0.113.7");
  assert.equal(calls[1].args.operation, "contractSecurity");
  assert.equal(calls[1].args.address, STOCK.toLowerCase());
  assert.equal(calls[2].args.chainId, "8453");
  assert.equal(calls[2].args.sellToken, STOCK.toLowerCase());
  assert.equal(calls[2].args.buyToken, USDC);
  assert.equal(calls[2].args.sellAmount, "125000000");
  assert.equal(calls[2].args.taker, WALLET.toLowerCase());
  assert.equal(calls[3].target, SETTLER);
  assert.equal(result.body.quoteReady, true);
  assert.equal(result.body.decision, "QUOTE_READY_FOR_SEPARATE_WALLET_REVIEW");
  assert.equal(result.body.stock.symbol, "AAPLc");
  assert.equal(result.body.quote.sellAmount, "125000000");
  assert.equal(result.body.quote.minBuyAmount, "49000000");
  assert.equal(result.body.quote.buyAmountUsdc, "50");
  assert.equal(result.body.quote.minBuyAmountUsdc, "49");
  assert.equal(result.body.approval.required, true);
  assert.equal(result.body.approval.token, STOCK.toLowerCase());
  assert.equal(result.body.approval.amount, "125000000");
  assert.equal(result.body.transaction, null);
  assert.equal(result.body.executionEnabled, false);
  assert.ok(Date.parse(result.body.expiresAt) > Date.now());
  assert.equal(result.body.signingEnabled, false);
  assert.equal(result.body.approvalGranted, false);
  assert.equal(result.body.transactionBroadcast, false);
});

test("sell quote accepts Settler operator even when it differs from taker, and blocks mismatches", async () => {
  const valid = await prepareStockSellQuote(
    { stockAddress: STOCK, taker: WALLET, stockAmount: "1.25" },
    {
      proxy: async args => args.operation === "contractSecurity" ? contractAudit() : inspection(),
      quoteInspector: async () => quote(),
      settlerVerifier: async target => registryEvidence(target)
    }
  );
  assert.equal(valid.body.checks.find(item => item.id === "transaction_decoded").status, "PASS");
  assert.equal(valid.body.quoteReady, true);

  const mismatched = await prepareStockSellQuote(
    { stockAddress: STOCK, taker: WALLET, stockAmount: "1.25" },
    {
      proxy: async args => args.operation === "contractSecurity" ? contractAudit() : inspection(),
      quoteInspector: async () => {
        const invalid = quote();
        invalid.decodedTransaction.decoded.operator = WALLET;
        return invalid;
      },
      settlerVerifier: async target => registryEvidence(target)
    }
  );
  assert.equal(mismatched.body.checks.find(item => item.id === "transaction_decoded").status, "FAIL");
  assert.equal(mismatched.body.quoteReady, false);
});

test("sell quote preparation blocks unverified identity before calling 0x", async () => {
  let quoteCalled = false;
  const result = await prepareStockSellQuote(
    { stockAddress: STOCK, taker: WALLET, stockAmount: "1" },
    {
      proxy: async args => args.operation === "contractSecurity" ? contractAudit() : inspection("UNVERIFIED"),
      quoteInspector: async () => { quoteCalled = true; return quote(); },
      settlerVerifier: async () => registryEvidence(SETTLER)
    }
  );
  assert.equal(result.body.quoteReady, false);
  assert.equal(result.body.transaction, null);
  assert.ok(result.body.blockedBy.includes("stock_identity"));
  assert.equal(quoteCalled, false);
});

test("sell quote preparation obtains a real quote when liquidity evidence is unavailable and asks for acknowledgement", async () => {
  let quoteCalled = false;
  const result = await prepareStockSellQuote(
    { stockAddress: STOCK, taker: WALLET, stockAmount: "1.25" },
    {
      proxy: async args => {
        if (args.operation === "contractSecurity") return contractAudit();
        const response = inspection();
        response.body.evidence.liquidity.status = "UNAVAILABLE";
        return response;
      },
      quoteInspector: async () => { quoteCalled = true; return quote(); },
      settlerVerifier: async target => registryEvidence(SETTLER)
    }
  );
  assert.equal(result.body.quoteReady, false);
  assert.equal(result.body.decision, "WARNING", JSON.stringify({ blockedBy: result.body.blockedBy, checks: result.body.checks.filter(item => ["UNKNOWN", "FAIL", "WARNING"].includes(item.status)) }));
  assert.ok(result.body.requiredAcknowledgements.includes("LOW_LIQUIDITY_WARNING"));
  assert.ok(["LOW", "WARNING"].includes(result.body.checks.find(item => item.id === "stock_liquidity").status));
  assert.ok(!result.body.blockedBy.includes("stock_liquidity"));
  assert.equal(result.body.transaction, null);
  assert.equal(quoteCalled, true);
});

test("sell quote preparation blocks an insufficient stock-token balance after clean security", async () => {
  const result = await prepareStockSellQuote(
    { stockAddress: STOCK, taker: WALLET, stockAmount: "1" },
    {
      proxy: async args => args.operation === "contractSecurity" ? contractAudit() : inspection(),
      quoteInspector: async () => quote({ issues: { present: true, balance: "INSUFFICIENT", simulationIncomplete: false, allowance: null } }),
      settlerVerifier: async target => registryEvidence(SETTLER)
    }
  );
  assert.equal(result.body.quoteReady, false);
  assert.ok(result.body.blockedBy.includes("taker_balance"));
  assert.equal(result.body.transaction, null);
});

test("sell quote preparation enforces the 1000 USDC output notional cap", async () => {
  assert.equal(SELL_MAX_USDC_NOTIONAL, 1000);
  const result = await prepareStockSellQuote(
    { stockAddress: STOCK, taker: WALLET, stockAmount: "1.25" },
    {
      proxy: async args => args.operation === "contractSecurity" ? contractAudit() : inspection(),
      quoteInspector: async () => quote({ buyAmount: "1000000001", minBuyAmount: "990000000" }),
      settlerVerifier: async target => registryEvidence(SETTLER)
    }
  );
  assert.equal(result.body.quoteReady, false);
  assert.ok(result.body.blockedBy.includes("max_usdc_notional"));
  assert.equal(result.body.quote, null);
});

test("sell quote preparation rejects malformed inputs without invoking providers", async () => {
  let quoteCalled = false;
  let settlerCalled = false;
  const deps = {
    proxy: async () => inspection(),
    quoteInspector: async () => { quoteCalled = true; return quote(); },
    settlerVerifier: async () => { settlerCalled = true; return { status: "VERIFIED" }; }
  };
  for (const args of [
    { stockAddress: "AAPLc", taker: WALLET, stockAmount: "1" },
    { stockAddress: STOCK, taker: WALLET, stockAmount: "0" },
    { stockAddress: STOCK, taker: WALLET, stockAmount: "1.000000001" },
    { stockAddress: STOCK, taker: WALLET, stockAmount: "1", slippageBps: 301 }
  ]) {
    const result = await prepareStockSellQuote(args, deps);
    assert.equal(result.body.quoteReady, false);
    assert.equal(result.body.transaction, null);
  }
  assert.equal(quoteCalled, false);
  assert.equal(settlerCalled, false);
});

test("sell quote accepts actual FastAPI clean evidence statuses", async () => {
  const result = await prepareStockSellQuote(
    { stockAddress: STOCK, taker: WALLET, stockAmount: "1.25" },
    {
      proxy: async args => args.operation === "contractSecurity" ? contractAudit() : inspection(),
      quoteInspector: async () => quote(),
      settlerVerifier: async target => registryEvidence(SETTLER)
    }
  );
  assert.equal(result.body.quoteReady, true);
  assert.equal(result.body.checks.find(x => x.id === "stock_liquidity").status, "PASS");
  assert.equal(result.body.checks.find(x => x.id === "stock_oracle").status, "PASS");
  assert.equal(result.body.checks.find(x => x.id === "stock_market_manipulation").status, "PASS");
});


test("sell execution quote exposes only a fresh unsigned transaction behind its independent server flag", async () => {
  const result = await prepareStockSellQuote(
    { stockAddress: STOCK, taker: WALLET, stockAmount: "1.25" },
    {
      includeExecution: true,
      featureFlags: { sellExecutionEnabled: true },
      proxy: async args => args.operation === "contractSecurity" ? contractAudit() : inspection(),
      quoteInspector: async () => quote(),
      settlerVerifier: async target => registryEvidence(SETTLER)
    }
  );
  assert.equal(result.body.quoteReady, true);
  assert.equal(result.body.executionEnabled, true);
  assert.equal(result.body.executionPrepared, true);
  assert.equal(result.body.transaction.to, ALLOWANCE_HOLDER);
  assert.equal(result.body.transaction.data, "0x1234");
  assert.equal(result.body.transaction.value, "0");
  assert.equal(result.body.signingEnabled, false);
  assert.equal(result.body.transactionBroadcast, false);
  assert.ok(Date.parse(result.body.expiresAt) > Date.now());
});

test("sell execution flag alone cannot expose transaction data to read-only callers", async () => {
  const result = await prepareStockSellQuote(
    { stockAddress: STOCK, taker: WALLET, stockAmount: "1.25" },
    {
      featureFlags: { sellExecutionEnabled: true },
      proxy: async args => args.operation === "contractSecurity" ? contractAudit() : inspection(),
      quoteInspector: async () => quote(),
      settlerVerifier: async target => registryEvidence(SETTLER)
    }
  );
  assert.equal(result.body.quoteReady, true);
  assert.equal(result.body.executionEnabled, false);
  assert.equal(result.body.transaction, null);
});

test("sell quote blocks zero liquidity and requires acknowledgement for stale or incomplete risk evidence", async () => {
  for (const [key, status] of [
    ["liquidity", "ZERO_LIQUIDITY_REPORTED"],
    ["oracle", "ORACLE_STALE"],
    ["market_manipulation", "UNVERIFIED"]
  ]) {
    const result = await prepareStockSellQuote(
      { stockAddress: STOCK, taker: WALLET, stockAmount: "1.25" },
      {
        proxy: async args => {
          if (args.operation === "contractSecurity") return contractAudit();
          const response = inspection();
          response.body.evidence[key].status = status;
          if (key === "liquidity") response.body.evidence[key].eligible_total_liquidity_usd = 0;
          return response;
        },
        quoteInspector: async () => quote(),
        settlerVerifier: async target => registryEvidence(SETTLER)
      }
    );
    assert.equal(result.body.quoteReady, false);
    if (key === "liquidity") {
      assert.equal(result.body.decision, "WARNING");
      assert.equal(result.body.checks.find(item => item.id === "stock_liquidity").status, "LOW");
      assert.ok(result.body.requiredAcknowledgements.includes("LOW_LIQUIDITY_WARNING"));
    } else {
      assert.ok(result.body.blockedBy.includes("stock_" + key));
      assert.equal(result.body.decision, "WARNING");
      assert.ok(result.body.requiredAcknowledgements.includes("STOCKSHIELD_RISK_WARNINGS"));
    }
    assert.equal(result.body.transaction, null);
  }
});

test("safetyProof stays false and the inner-action limitation is disclosed even when every check passes", async () => {
  for (const options of [{ includeExecution: true, featureFlags: { sellExecutionEnabled: true } }, {}]) {
    const result = await prepareStockSellQuote(
      { stockAddress: STOCK, taker: WALLET, stockAmount: "1.25" },
      {
        ...options,
        proxy: async args => args.operation === "contractSecurity" ? contractAudit() : inspection(),
        quoteInspector: async () => quote(),
        settlerVerifier: async target => registryEvidence(SETTLER)
      }
    );
    assert.equal(result.body.quoteReady, true);
    assert.equal(result.body.safetyProof, false);
    assert.ok(result.body.limitations.some(text => /inner DEX action payload is not fully decoded/.test(text)));
  }
});


test("safetyProof is explicitly false on every sell-preparation exit path", async () => {
  const validInput = { stockAddress: STOCK, taker: WALLET, stockAmount: "1.25" };
  const baseDeps = {
    proxy: async args => args.operation === "contractSecurity" ? contractAudit() : inspection(),
    quoteInspector: async () => quote(),
    settlerVerifier: async target => registryEvidence(SETTLER)
  };
  const scenarios = [
    {
      name: "invalid request",
      input: { ...validInput, stockAddress: "not-an-address" }
    },
    {
      name: "inspection throws",
      deps: { proxy: async () => { throw new Error("RPC unavailable"); } }
    },
    {
      name: "inspection returns non-200",
      deps: { proxy: async () => ({ status: 503, body: {} }) }
    },
    {
      name: "central security gate blocks",
      deps: { proxy: async args => args.operation === "contractSecurity" ? contractAudit() : inspection("UNVERIFIED") }
    },
    {
      name: "contract security evidence is unavailable",
      deps: { proxy: async args => args.operation === "contractSecurity" ? null : inspection() }
    },
    {
      name: "verified asset metadata is incomplete",
      deps: {
        proxy: async args => {
          if (args.operation === "contractSecurity") return contractAudit();
          const response = inspection();
          response.body.evidence.authenticity.registered_asset.decimals = 99;
          return response;
        }
      }
    },
    {
      name: "invalid stock amount",
      input: { ...validInput, stockAmount: "1.000000001" }
    },
    {
      name: "uint256 overflow",
      input: { ...validInput, stockAmount: (2n ** 256n).toString() }
    },
    {
      name: "0x quote request throws",
      deps: { quoteInspector: async () => { throw new Error("0x unavailable"); } }
    },
    {
      name: "quote evidence is incomplete",
      deps: {
        quoteInspector: async () => ({
          ...quote(),
          normalized: { ...quote().normalized, liquidityAvailable: false }
        })
      }
    },
    {
      name: "Settler registry evidence is unknown",
      deps: { settlerVerifier: async target => ({ status: "UNKNOWN", verified: false, target }) }
    },
    {
      name: "read-only quote is ready",
      deps: {}
    },
    {
      name: "wallet execution quote is prepared",
      deps: {},
      options: { includeExecution: true, featureFlags: { sellExecutionEnabled: true } }
    }
  ];

  for (const scenario of scenarios) {
    const result = await prepareStockSellQuote(
      scenario.input || validInput,
      { ...baseDeps, ...scenario.deps, ...scenario.options }
    );
    assert.equal(result.body.safetyProof, false, scenario.name);
  }
});

test("sell uses the requested 100K liquidity risk boundary without a tier cap", async () => {
  const policy = {
    normal_min_usd: 100000, medium_min_usd: 100000, high_min_usd: 100000, low_min_usd: 0,
    low_risk_min_usd: 100000, high_risk_max_usd: 100000,
    low_tier_max_usdc: 1000, normal_max_slippage_bps: 300, low_tier_max_slippage_bps: 300
  };
  const inspected = inspection();
  inspected.body.evidence.liquidity = {
    status: "LOW_LIQUIDITY", eligible_total_liquidity_usd: 50000,
    source: "Aerodrome Base on-chain", verification_status: "ON_CHAIN_VERIFIED",
    policy, evidence: ["LIQUIDITY_RISK_MEDIUM"]
  };
  const min = "49750000";
  let quotes = 0;
  const deps = {
    proxy: async args => args.operation === "contractSecurity" ? contractAudit() : inspected,
    quoteInspector: async () => { quotes += 1; return quote({ minBuyAmount: min }, min); },
    settlerVerifier: async target => registryEvidence(target)
  };
  const pending = await prepareStockSellQuote(
    { stockAddress: STOCK, taker: WALLET, stockAmount: "1.25", slippageBps: 50 }, deps
  );
  assert.equal(pending.body.quoteReady, false);
  assert.equal(pending.body.decision, "WARNING");
  assert.deepEqual(pending.body.requiredAcknowledgements, ["LOW_LIQUIDITY_WARNING"]);
  assert.equal(pending.body.transaction, null);
  assert.equal(pending.body.quote.minBuyAmount, min);
  assert.equal(pending.body.lowLiquidity.tier, "HIGH_RISK");
  assert.equal(pending.body.lowLiquidity.capUsdc, undefined);
  assert.match(pending.body.lowLiquidity.warning, /risk disclosure/);

  const ready = await prepareStockSellQuote(
    { stockAddress: STOCK, taker: WALLET, stockAmount: "1.25", slippageBps: 50, lowLiquidityAcknowledged: true }, deps
  );
  assert.equal(ready.body.quoteReady, true, JSON.stringify(ready.body.checks.filter(item => item.status !== "PASS" && item.status !== "LOW")));
  assert.equal(ready.body.lowLiquidity.acknowledged, true);

  const ordinarySlippage = await prepareStockSellQuote(
    { stockAddress: STOCK, taker: WALLET, stockAmount: "1.25", slippageBps: 100, lowLiquidityAcknowledged: true }, deps
  );
  assert.equal(ordinarySlippage.body.quoteReady, true);

  const aboveGeneralNotionalCap = await prepareStockSellQuote(
    { stockAddress: STOCK, taker: WALLET, stockAmount: "1.25", slippageBps: 50, lowLiquidityAcknowledged: true },
    { ...deps, quoteInspector: async () => quote({ buyAmount: "1500000000", minBuyAmount: "1492500000" }, "1492500000") }
  );
  assert.equal(aboveGeneralNotionalCap.body.quoteReady, false);
  assert.ok(aboveGeneralNotionalCap.body.blockedBy.includes("max_usdc_notional"));

  const shallow = inspection();
  shallow.body.evidence.liquidity = {
    status: "LOW_LIQUIDITY", eligible_total_liquidity_usd: 9999,
    source: "Aerodrome Base on-chain", verification_status: "ON_CHAIN_VERIFIED",
    policy, evidence: ["LIQUIDITY_RISK_VERY_HIGH"]
  };
  let shallowQuotes = 0;
  const veryHighRisk = await prepareStockSellQuote(
    { stockAddress: STOCK, taker: WALLET, stockAmount: "1.25", slippageBps: 50, lowLiquidityAcknowledged: true },
    { ...deps, proxy: async args => args.operation === "contractSecurity" ? contractAudit() : shallow, quoteInspector: async () => { shallowQuotes += 1; return quote(); } }
  );
  assert.equal(veryHighRisk.body.quoteReady, true);
  assert.equal(veryHighRisk.body.lowLiquidity.tier, "VERY_HIGH_RISK");
  assert.equal(shallowQuotes, 1);
  assert.ok(quotes > 0);
});

test("sell risk-warning acknowledgement unlocks warning-only quotes but never clears hard blocks", async () => {
  const warningInspection = inspection();
  warningInspection.body.evidence.oracle.status = "ORACLE_STALE";
  const warningDeps = {
    proxy: async args => args.operation === "contractSecurity" ? contractAudit() : warningInspection,
    quoteInspector: async () => quote(),
    settlerVerifier: async target => registryEvidence(SETTLER)
  };
  const request = { stockAddress: STOCK, taker: WALLET, stockAmount: "1.25" };

  const pending = await prepareStockSellQuote(request, warningDeps);
  assert.equal(pending.body.quoteReady, false);
  assert.equal(pending.body.decision, "WARNING");
  assert.ok(pending.body.requiredAcknowledgements.includes("STOCKSHIELD_RISK_WARNINGS"));
  assert.equal(pending.body.transaction, null);

  const acknowledged = await prepareStockSellQuote(
    { ...request, riskWarningsAcknowledged: true },
    warningDeps
  );
  assert.equal(acknowledged.body.quoteReady, true);
  assert.equal(
    acknowledged.body.checks.find(item => item.id === "risk_evidence_confirmation").status,
    "PASS"
  );
  assert.equal(acknowledged.body.signingEnabled, false);

  const hardBlocked = await prepareStockSellQuote(
    { ...request, riskWarningsAcknowledged: true },
    {
      ...warningDeps,
      proxy: async args => args.operation === "contractSecurity" ? contractAudit() : inspection("UNVERIFIED")
    }
  );
  assert.equal(hardBlocked.body.quoteReady, false);
  assert.ok(hardBlocked.body.blockedBy.length > 0);
});
