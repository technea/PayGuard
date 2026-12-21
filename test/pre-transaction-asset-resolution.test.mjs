import test from "node:test";
import assert from "node:assert/strict";
import { createStockShieldTools } from "../src/mcp/stockshield-tools.mjs";

const USDC = "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913";
const WETH = "0x4200000000000000000000000000000000000006";

function liveQuote(args) {
  return {
    provider: "0x-v2", dataStatus: "AVAILABLE",
    normalized: {
      sellToken: args.sellToken, buyToken: args.buyToken, sellAmount: args.sellAmount,
      buyAmount: "1000000000000000000", minBuyAmount: "990000000000000000",
      liquidityAvailable: true, allowanceTarget: "0x0000000000000000000000000000000000000001"
    },
    rawResponse: { gas: "100000", gasPrice: "1000000", totalNetworkFee: "1000000000000" }
  };
}

test("pre-transaction safety resolves asset names/symbols internally without caller contract addresses", async () => {
  const searchQueries = [];
  const quoteArgs = [];
  const tool = createStockShieldTools({
    proxy: async args => {
      if (args.operation === "search") {
        searchQueries.push(args.query);
        const match = args.query === "USDC"
          ? { symbol: "USDC", name: "USD Coin", contract_address: USDC, chain_id: 8453 }
          : { symbol: "WETH", name: "Wrapped Ether", contract_address: WETH, chain_id: 8453 };
        return { status: 200, body: { status: "MATCH_FOUND", matches: [match] } };
      }
      if (args.operation === "authenticity") return { status: 200, body: {
        status: "VERIFIED", chain_id: 8453, token_address: args.address,
        registered_asset: { address: args.address, symbol: "TOKEN", name: "Token" }
      }};
      if (args.operation === "market") return { status: 200, body: { status: "AVAILABLE", price_usd: 1, price_source: "fixture" } };
      return { status: 404, body: {} };
    },
    priceInspector: async args => { quoteArgs.push(args); return liveQuote(args); },
    walletStateReader: async args => ({
      status: "OBSERVED", chainId: 8453, inputTokenDecimals: 6, outputTokenDecimals: 18,
      gasPrice: { gwei: 0.001, status: "OBSERVED" }, errors: []
    }),
    tokenSecurityInspector: async () => ({ verdict: "PASS", riskLevel: "LOW", dataStatus: "AVAILABLE", findings: [] }),
    spotPriceFetcher: async symbol => ({ status: "OBSERVED", provider: "fixture", priceUsd: symbol === "USDC" ? 1 : 3000 })
  }).find(item => item.name === "calculate_pre_transaction_safety");

  const result = await tool.run({
    transactionType: "swap", chainId: 8453, inputAmount: 1,
    inputAssetSymbol: "USDC", outputAssetSymbol: "WETH", slippageBps: 100
  });

  assert.deepEqual(searchQueries.sort(), ["USDC", "WETH"]);
  assert.equal(result.live_observations.tokenResolution.input.address, USDC);
  assert.equal(result.live_observations.tokenResolution.output.address, WETH);
  assert.equal(quoteArgs[0].sellToken, USDC);
  assert.equal(quoteArgs[0].buyToken, WETH);
  assert.equal(result.execution_performed, false);
});

test("ambiguous asset names never trigger a quote or guessed contract", async () => {
  let quoteCalls = 0;
  const tool = createStockShieldTools({
    proxy: async args => args.operation === "search"
      ? { status: 200, body: { status: "MULTIPLE_MATCHES", matches: [
          { symbol: "ABC", name: "ABC Token", contract_address: USDC, chain_id: 8453 },
          { symbol: "ABC", name: "ABC Wrapped", contract_address: WETH, chain_id: 8453 }
        ] } }
      : { status: 404, body: {} },
    priceInspector: async () => { quoteCalls++; return liveQuote({ sellToken: USDC, buyToken: WETH, sellAmount: "1" }); },
    walletStateReader: async () => ({ status: "UNAVAILABLE", errors: [] }),
    tokenSecurityInspector: async () => ({ verdict: "UNVERIFIED", riskLevel: "UNKNOWN", dataStatus: "UNAVAILABLE", findings: [] }),
    spotPriceFetcher: async () => ({ status: "UNAVAILABLE" })
  }).find(item => item.name === "calculate_pre_transaction_safety");

  const result = await tool.run({
    transactionType: "swap", chainId: 8453, inputAmount: 1,
    inputAssetSymbol: "ABC", outputAssetSymbol: "WETH"
  });
  assert.equal(quoteCalls, 0);
  assert.equal(result.live_observations.tokenResolution.input.status, "AMBIGUOUS");
  assert.ok(result.data.security.warnings.includes("TOKEN_ADDRESS_RESOLUTION_FAILED"));
  assert.equal(result.execution_performed, false);
});
