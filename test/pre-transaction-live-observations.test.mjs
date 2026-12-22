import test from "node:test";
import assert from "node:assert/strict";
import { createStockShieldTools } from "../src/mcp/stockshield-tools.mjs";
import { ZEROEX_ALLOWANCE_HOLDER_BASE } from "../src/zeroex-decoder.mjs";

const USDC = "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913";
const WETH = "0x4200000000000000000000000000000000000006";
const WALLET = "0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
const buyUnits = "331898436788465640";
const referenceBuyUnits = "33333333333333333";

function priceResult(sellAmount, buyAmount, minBuyAmount = buyAmount) {
  return {
    provider: "0x-v2",
    endpoint: "/swap/allowance-holder/price",
    chainId: "8453",
    dataStatus: "AVAILABLE",
    verdict: "UNVERIFIED",
    reasonCodes: [],
    normalized: {
      sellToken: USDC, buyToken: WETH, sellAmount, buyAmount,
      minBuyAmount, liquidityAvailable: true,
      allowanceTarget: ZEROEX_ALLOWANCE_HOLDER_BASE,
      allowanceIssueSpender: ZEROEX_ALLOWANCE_HOLDER_BASE,
      fees: { zeroExFee: { token: USDC, amount: "750000" } }
    },
    rawResponse: {
      gas: "362094",
      gasPrice: "13301904",
      totalNetworkFee: "5000000000000",
      fees: { zeroExFee: { token: USDC, amount: "750000" } }
    }
  };
}

test("pre-transaction workflow obtains independent prices, 0x quote, route-size impact, gas, fee, balances and spender evidence", async () => {
  const quoteCalls = [];
  let rpcCalls = 0;
  let securityVerdict = "PASS";
  const tools = createStockShieldTools({
    proxy: async () => ({ status: 503, body: { error: "not expected for canonical token fixture" } }),
    priceInspector: async args => {
      quoteCalls.push(args);
      return args.sellAmount === "500000000"
        ? priceResult("500000000", buyUnits, "328579452420580984")
        : priceResult("50000000", referenceBuyUnits, "32999999999999999");
    },
    walletStateReader: async args => {
      rpcCalls++;
      if (!args.spenderAddress) return {
        status: "OBSERVED", chainId: 8453, inputTokenDecimals: 6, outputTokenDecimals: 18,
        gasPrice: { gwei: 0.013301904, status: "OBSERVED" }, errors: []
      };
      assert.equal(args.walletAddress, WALLET);
      assert.equal(args.spenderAddress, ZEROEX_ALLOWANCE_HOLDER_BASE);
      return {
        status: "OBSERVED", chainId: 8453, inputTokenDecimals: 6, outputTokenDecimals: 18, errors: [],
        nativeBalance: { amount: 0.01, status: "OBSERVED" },
        inputTokenBalance: { amount: 600, status: "OBSERVED" },
        allowance: { amount: 200, unlimited: false, status: "OBSERVED" },
        spender: { address: ZEROEX_ALLOWANCE_HOLDER_BASE, hasCode: true, status: "OBSERVED" }
      };
    },
    tokenSecurityInspector: async () => ({
      verdict: securityVerdict,
      riskLevel: securityVerdict === "BLOCK" ? "CRITICAL" : "LOW",
      dataStatus: "AVAILABLE", findings: [], provider: "goplus"
    }),
    spotPriceFetcher: async symbol => ({
      status: "OBSERVED",
      provider: "Coinbase public spot",
      product: symbol === "USDC" ? "USDC-USD" : "ETH-USD",
      priceUsd: symbol === "USDC" ? 1.0001 : 3200,
      observedAt: "2026-12-21T04:00:00.000Z"
    })
  });
  const tool = tools.find(item => item.name === "calculate_pre_transaction_safety");
  const result = await tool.run({
    transactionType: "swap",
    chainId: 8453,
    inputAmount: 500,
    inputAssetSymbol: "USDC",
    inputTokenAddress: USDC,
    outputAssetSymbol: "WETH",
    outputTokenAddress: WETH,
    taker: WALLET,
    slippageBps: 100,
    contractAuditStatus: "VERIFIED"
  });

  assert.equal(result.status, "PARTIAL", "missing GoPlus evidence remains visible as REVIEW");
  assert.equal(result.read_only, true);
  assert.equal(result.execution_performed, false);
  assert.equal(result.data.cost.input_value_usd, 500.05);
  assert.equal(result.data.cost.estimated_gas_native, 0.000005, "use 0x totalNetworkFee rather than gas × gasPrice when provided");
  assert.equal(result.data.cost.estimated_gas_usd, 0.016);
  assert.equal(result.data.cost.gas_cost_source, "0x Swap API v2 totalNetworkFee (native token units)");
  assert.equal(result.live_observations.zeroExPrice.totalNetworkFeeWei, "5000000000000");
  assert.ok(result.data.cost.protocol_fee_usd > 0.75);
  assert.ok(result.data.swap.quoted_output_amount > 0.3318);
  assert.ok(Math.abs(result.data.swap.minimum_output_amount_at_slippage_limit - 0.328579452420580984) < 1e-15);
  assert.equal(result.data.swap.minimum_output_source, "0x Swap API v2 minBuyAmount");
  assert.ok(result.data.swap.price_impact_pct > 0);
  assert.equal(result.data.balances.input_asset_balance_after, 100);
  assert.equal(result.data.approval.estimated_approval_exposure_usd, 200.02);
  assert.equal(result.data.approval.source, "Base RPC current allowance(owner, spender)");
  assert.equal(result.data.security.token_identity_status, "VERIFIED");
  assert.equal(result.data.security.spender_status, "VERIFIED");
  assert.equal(result.data.security.contract_audit_status, "NOT_CHECKED", "canonical Base assets do not claim a StockShield contract audit");
  assert.equal(result.live_observations.contractAudit.status, "NOT_CHECKED");
  assert.ok(result.sources.some(source => source.operation === "caller_supplied_security_statuses" && source.state === "IGNORED"));
  assert.equal(result.live_observations.spender.status, "VERIFIED");
  assert.equal(result.live_observations.wallet.allowance.status, "OBSERVED");
  assert.equal(quoteCalls.length, 2, "one requested-size 0x quote and one same-pair 10% reference quote");
  assert.ok(result.sources.some(source => source.operation === "zeroex_live_price" && source.state === "OBSERVED"));
  assert.ok(result.sources.some(source => source.operation === "zeroex_reference_size_quote" && source.state === "OBSERVED"));
  assert.ok(result.sources.some(source => source.operation === "input_asset_usd_price" && source.provider === "Coinbase public spot"));
  assert.equal(result.execution_performed, false);

  securityVerdict = "BLOCK";
  const blockedResult = await tool.run({
    transactionType: "swap", chainId: 8453, inputAmount: 500,
    inputAssetSymbol: "USDC", inputTokenAddress: USDC,
    outputAssetSymbol: "WETH", outputTokenAddress: WETH,
    taker: WALLET, slippageBps: 100
  });
  assert.equal(blockedResult.status, "REVIEW", "a live GoPlus BLOCK must be reflected in the top-level MCP status");
  assert.equal(blockedResult.data.security.assessment, "REVIEW");
  assert.ok(blockedResult.data.security.warnings.includes("TOKEN_SECURITY_RISK_DETECTED"));
});

test("caller-supplied VERIFIED security statuses never satisfy a transfer preflight", async () => {
  const tool = createStockShieldTools().find(item => item.name === "calculate_pre_transaction_safety");
  const result = await tool.run({
    transactionType: "transfer", chainId: 8453, inputAmount: 1, inputAssetSymbol: "USDC",
    inputAssetPriceUsd: 1, tokenIdentityStatus: "VERIFIED",
    contractAuditStatus: "NO_CONTRACT_RISK_SIGNAL_DETECTED", spenderStatus: "VERIFIED"
  });
  assert.equal(result.data.security.token_identity_status, "NOT_CHECKED");
  assert.equal(result.data.security.contract_audit_status, "NOT_CHECKED");
  assert.equal(result.data.security.spender_status, "NOT_CHECKED");
  assert.equal(result.data.security.assessment, "REVIEW");
  assert.ok(result.sources.some(source => source.operation === "caller_supplied_security_statuses" && source.state === "IGNORED"));
});

test("wallet-specific observations remain optional and missing prices never become zero", async () => {
  const tools = createStockShieldTools({
    proxy: async () => ({ status: 503, body: {} }),
    priceInspector: async () => ({ provider: "0x-v2", dataStatus: "UNAVAILABLE", normalized: {}, rawResponse: {} }),
    walletStateReader: async () => ({
      status: "PARTIAL", chainId: 8453, inputTokenDecimals: 6, outputTokenDecimals: 18,
      errors: ["spender code unavailable"], spender: { status: "UNAVAILABLE", hasCode: null }
    }),
    tokenSecurityInspector: async () => ({ verdict: "UNVERIFIED", riskLevel: "UNKNOWN", dataStatus: "UNAVAILABLE", findings: [] }),
    spotPriceFetcher: async () => ({ status: "UNAVAILABLE", error: "fixture has no spot feed" })
  });
  const tool = tools.find(item => item.name === "calculate_pre_transaction_safety");
  const result = await tool.run({
    transactionType: "swap", chainId: 8453,
    inputAmount: 10, inputAssetSymbol: "USDC",
    inputTokenAddress: USDC, outputAssetSymbol: "WETH", outputTokenAddress: WETH
  });
  assert.equal(result.data.cost.input_value_usd, null);
  assert.equal(result.data.cost.estimated_gas_usd, null);
  assert.equal(result.data.cost.known_network_and_protocol_cost_subtotal_usd, null);
  assert.equal(result.data.swap.quoted_output_amount, null);
  assert.equal(result.data.security.spender_status, "NOT_CHECKED");
  assert.equal(result.live_observations.wallet.status, "NOT_REQUESTED");
  assert.ok(result.data.security.warnings.includes("INPUT_ASSET_PRICE_NOT_PROVIDED"));
  assert.ok(result.data.security.warnings.includes("TOKEN_SECURITY_EVIDENCE_INCOMPLETE"));
  assert.equal(result.execution_performed, false);
});

test("known gas subtotal is not presented as total cost when protocol fees are missing", async () => {
  const tools = createStockShieldTools();
  const tool = tools.find(item => item.name === "calculate_pre_transaction_safety");
  const result = await tool.run({
    transactionType: "transfer", chainId: 8453,
    inputAmount: 10, inputAssetSymbol: "USDC", inputAssetPriceUsd: 1,
    gasUnits: 100000, gasPriceGwei: 1, nativeTokenPriceUsd: 3000
  });
  assert.equal(result.data.cost.estimated_gas_usd, 0.3);
  assert.equal(result.data.cost.known_network_and_protocol_cost_subtotal_usd, 0.3);
  assert.equal(result.data.cost.protocol_fee_usd, null);
  assert.equal(result.data.cost.estimated_network_and_protocol_cost_usd, null);
  assert.equal(result.data.cost.estimated_total_debit_usd, null);
  assert.ok(result.data.security.warnings.includes("PROTOCOL_FEE_NOT_PROVIDED"));
});

test("Coinbase spot references are only used for canonical Base USDC/WETH addresses", async () => {
  const fakeWeth = "0x9999999999999999999999999999999999999999";
  const spotCalls = [];
  const tools = createStockShieldTools({
    proxy: async args => {
      if (args.operation === "market" && args.address.toLowerCase() === fakeWeth) {
        return { status: 200, body: { status: "AVAILABLE", price_usd: 2, price_source: "StockShield Base market fixture" } };
      }
      if (args.operation === "authenticity") {
        return {
          status: 200,
          body: {
            status: "VERIFIED",
            chain_id: 8453,
            token_address: USDC,
            registered_asset: { address: USDC, symbol: "USDC", name: "USD Coin" },
            evidence: ["REGISTRY_MATCH"]
          }
        };
      }
      return { status: 404, body: {} };
    },
    priceInspector: async () => ({ provider: "0x-v2", dataStatus: "UNAVAILABLE", normalized: {}, rawResponse: {} }),
    walletStateReader: async () => ({
      status: "OBSERVED", chainId: 8453, inputTokenDecimals: 6, outputTokenDecimals: 18,
      gasPrice: { gwei: 1, status: "OBSERVED" }, errors: []
    }),
    tokenSecurityInspector: async () => ({ verdict: "UNVERIFIED", riskLevel: "UNKNOWN", dataStatus: "UNAVAILABLE", findings: [] }),
    spotPriceFetcher: async symbol => {
      spotCalls.push(symbol);
      return { status: "OBSERVED", provider: "Coinbase public spot", product: symbol + "-USD", priceUsd: symbol === "USDC" ? 1 : 3000 };
    }
  });
  const tool = tools.find(item => item.name === "calculate_pre_transaction_safety");
  const result = await tool.run({
    transactionType: "swap", chainId: 8453,
    inputAmount: 5, inputAssetSymbol: "USDC", inputTokenAddress: USDC,
    outputAssetSymbol: "WETH", outputTokenAddress: fakeWeth
  });
  assert.deepEqual(spotCalls.sort(), ["USDC", "WETH"], "WETH spot call is only for the canonical native gas-token reference");
  assert.equal(result.live_observations.usdPrices.input.priceUsd, 1);
  assert.equal(result.live_observations.usdPrices.output.priceUsd, 2);
  assert.equal(result.live_observations.usdPrices.output.provider, "StockShield Base market fixture");
  assert.equal(result.data.security.token_identity_status, "UNVERIFIED", "backend VERIFIED status is rejected when registry address differs from the requested token");
});

test("zero current allowance is represented as zero exposure rather than missing data", async () => {
  const tool = createStockShieldTools().find(item => item.name === "calculate_pre_transaction_safety");
  const result = await tool.run({
    transactionType: "approval", chainId: 8453,
    inputAmount: 10, inputAssetSymbol: "USDC", inputAssetPriceUsd: 1,
    approvalAmount: 0, approvalTokenPriceUsd: 1, unlimitedApproval: false
  });
  assert.equal(result.data.approval.approval_amount, 0);
  assert.equal(result.data.approval.estimated_approval_exposure_usd, 0);
  assert.ok(!result.data.security.warnings.includes("APPROVAL_VALUE_NOT_CALCULATED"));
});
