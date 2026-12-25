import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { Script } from "node:vm";

const page = readFileSync(new URL("../public/stock-pnl.html", import.meta.url), "utf8");
const script = readFileSync(new URL("../public/assets/js/stock-pnl.js", import.meta.url), "utf8");
const shell = readFileSync(new URL("../public/assets/js/dashboard-shell.js", import.meta.url), "utf8");
const server = readFileSync(new URL("../server.mjs", import.meta.url), "utf8");
const stockShield = readFileSync(new URL("../public/stockshield.html", import.meta.url), "utf8");
const agent = readFileSync(new URL("../public/assets/stockshield-agent.html", import.meta.url), "utf8");
const stockUrl = readFileSync(new URL("../public/stock-url-analysis.html", import.meta.url), "utf8");

test("Stock P&L is a fifth workspace and follows Agent in the shared navigation", () => {
  assert.match(shell, /\["\/agent", "Agent"/);
  assert.match(shell, /\["\/stock-pnl", "Stock P&L"/);
  assert.match(shell, /makeStockPnlShell\(\)/);
  assert.match(page, /href="\/stock-pnl" aria-current="page"/);
  assert.match(server, /parsed\.pathname === "\/stock-pnl"/);
});

test("Stock P&L uses the existing PayGuard workspace shell and theme", () => {
  assert.match(page, /payguard-workspace-nav\.css\?v=workspace-nav-v4/);
  assert.match(page, /payguard-design-system\.css\?v=icon-only-theme-20261219/);
  assert.match(page, /dashboard-shell\.js\?v=icon-only-theme-20261219/);
  assert.match(page, /class="topbar"/);
  assert.match(page, /class="page-wrap"/);
  assert.match(page, /class="editorial"/);
  assert.match(page, /class="telemetry"/);
  assert.doesNotMatch(page, /stockshield-workstation\.html/);
  assert.doesNotMatch(shell, /stockshield-workstation/);
});

test("Stock P&L contains wallet, purchase, holdings, activity and verified P&L sections", () => {
  for (const id of [
    "connectWalletBtn", "disconnectWalletBtn", "walletStatus", "swapStock", "swapAmount",
    "getSwapQuoteBtn", "executeBuyBtn", "getSellQuoteBtn", "executeSellBtn",
    "getX402BuyQuoteBtn", "getX402SellQuoteBtn", "walletDashboardStatus",
    "portfolioHoldings", "walletActivity", "walletPnlSummary", "walletPnlRows"
  ]) assert.match(page, new RegExp('id="' + id + '"'));
  assert.ok(page.includes("Connect Coinbase Wallet"));
  assert.match(page, /Buy a tokenized stock/);
  assert.match(page, /Sell a tokenized stock/);
  assert.match(page, /price \+ firm quote pair/);
  assert.match(page, /My portfolio &amp; transaction activity/);
  assert.match(page, /Stock P&amp;L/);
  assert.match(page, /0x x402 payment verification/);
  assert.match(page, /REQUIRED BEFORE WALLET TRADE/);
});

test("purchase path keeps wallet approval, Base checks and exact allowance safeguards", () => {
  assert.doesNotThrow(() => new Script(script, { filename: "public/assets/js/stock-pnl.js" }));
  assert.ok(page.includes("/assets/js/base-account.min.js"));
  assert.ok(script.includes("window.createBaseAccountSDK"));
  assert.ok(script.includes("appChainIds: [8453]"));
  assert.match(script, /eth_requestAccounts/);
  assert.match(script, /wallet_switchEthereumChain/);
  assert.match(script, /BASE_CHAIN_ID = "0x2105"/);
  assert.match(script, /assertReadyBuyGate/);
  assert.match(script, /buildExactUsdcApprovalTransaction/);
  assert.match(script, /eth_call/);
  assert.match(script, /simulateBaseBuyTransaction/);
  assert.match(script, /window\.confirm/);
  assert.match(script, /eth_sendTransaction/);
  assert.match(script, /extractVerifiedBuyFill/);
  assert.match(script, /calculateReconciledStockPnl/);
  assert.match(script, /buyExecutionEnabled: false/);
  assert.match(script, /function executeStockSell/);
  assert.match(script, /assertReadySellGate/);
  assert.match(script, /buildExactStockApprovalTransaction/);
  assert.match(script, /extractVerifiedSellFill/);
  assert.match(script, /requestZeroExX402PriceAndQuote/);
  assert.match(script, /requestX402PriceAndQuote\("BUY"\)/);
  assert.match(script, /requestX402PriceAndQuote\("SELL"\)/);
  assert.match(script, /x402PaidContextMatches\("BUY"/);
  assert.match(script, /x402PaidContextMatches\("SELL"/);
  assert.ok(!script.includes("window.ethereum"));
  assert.doesNotMatch(script, /privateKey|mnemonic|seedPhrase/i);
  assert.doesNotMatch(stockShield, /eth_sendTransaction|Buy stock|Review &amp; Buy/i);
});

test("existing StockShield, Stock URL Analysis and Agent workspaces remain distinct", () => {
  assert.match(stockShield, /href="\/dashboard"/);
  assert.doesNotMatch(stockShield, /eth_sendTransaction|Buy stock|Review &amp; Buy/i);
  assert.match(agent, /Ask the StockShield Agent/);
  assert.match(stockUrl, /<h1>Stock URL Analysis<\/h1>/);
});
