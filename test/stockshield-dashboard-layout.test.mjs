import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { Script } from "node:vm";

const html = readFileSync(new URL("../public/stockshield.html", import.meta.url), "utf8");
const script = readFileSync(new URL("../public/assets/js/stockshield.js", import.meta.url), "utf8");
const css = readFileSync(new URL("../public/assets/css/stockshield.css", import.meta.url), "utf8");
const theme = readFileSync(new URL("../public/assets/css/afterbook-stockshield.css", import.meta.url), "utf8");
const shell = readFileSync(new URL("../public/assets/js/dashboard-shell.js", import.meta.url), "utf8");
const workspaceNavCss = readFileSync(new URL("../public/assets/css/payguard-workspace-nav.css", import.meta.url), "utf8");

test("Market retains URL Analysis and token analysis routes", () => {
  assert.match(html, /<h1 id="page-title">Base tokenized stocks<\/h1>/);
  assert.match(html, /id="stock-directory"/);
  assert.match(html, /id="contract-investigation"/);
  assert.match(html, /Coinbase reference NAV/);
  assert.doesNotMatch(html, /issuer NAV|Issuer NAV/);
  assert.match(html, /COINBASE REFERENCE NAV GAP/);
  assert.match(html, /Base price/);
  assert.match(html, /Gap/);
  assert.match(html, /Pool liquidity/);
  assert.match(shell, /<span>StockShield<\/span>/);
  assert.doesNotMatch(html, /Trade now|eth_sendTransaction/i);
});

test("Stock Market renders a searchable tape and keeps missing observations visible", () => {
  assert.match(html, /market-context-label\">NAV comparison/);
  assert.match(html, /Checking NAV comparison/);
  assert.match(script, /Calculated \(advisory\)/);
  assert.match(script, /Base price vs Coinbase reference NAV/);
  assert.doesNotMatch(script, /issuer NAV|Issuer NAV|Coinbase Coinbase reference NAV/);
  assert.doesNotMatch(script, /setContextCard\("basis", "ok", "Available/);
  assert.doesNotMatch(script, /DEX price vs Coinbase NAV/);
  assert.doesNotThrow(() => new Script(script, { filename: "public/assets/js/stockshield.js" }));
  assert.match(html, /id="discovery-rows"/);
  assert.match(html, /id="discovery-sort"/);
  assert.match(html, /id="discovery-pager"/);
  assert.match(script, /className = "market-table-row"/);
  assert.match(script, /market\.price_usd/);
  assert.match(script, /reported_total_liquidity_usd/);
  assert.match(script, /DISCOVERY_PAGE_SIZE = 20/);
  assert.doesNotMatch(script, /coinbaseIssuerByAddress|legalIssuer|issued by/);
  assert.match(script, /addCardMetric\("Token name"/);
  assert.match(script, /addCardMetric\("Source", \(stock\.contract_verification_status === "VERIFIED"/);
  assert.match(script, /addMetric\("Source", \(stock\.contract_verification_status === "VERIFIED"/);
  assert.match(script, /auth\.chain_id === 8453 \? "Base"/);
  assert.match(script, /addCardMetric\("Gap"/);
  assert.doesNotMatch(script, /addCardMetric\("Coinbase reference NAV"|addCardMetric\("NAV gap"/);
  assert.match(script, /calcLink\.textContent = "Calculator"/);
  assert.match(script, /discovery-stock-grid"\)\.hidden = true/);
  assert.match(css, /market-stock-card-calculator:focus-visible/);
  assert.match(html, /Review Base tokenized stocks, compare Coinbase reference NAV with Base prices/);
  assert.match(script, /MAX_DISCOVERY_STOCKS = 1000/);
  assert.match(script, /data\.stocks\.length > MAX_DISCOVERY_STOCKS/);
  assert.match(html, /id="discovery-stock-grid"/);
  assert.match(html, /id="stock-history"[^>]*hidden/);
  assert.match(html, /data-history-period="24h"/);
  assert.match(html, /data-history-period="7d"/);
  assert.match(html, /data-history-period="1m"/);
  assert.match(script, /loadStockHistory\(button\.dataset\.stockSymbol\)/);
  assert.match(script, /\/api\/stockshield\/history\?symbol=/);
  assert.match(script, /market-history-crosshair/);
  assert.match(script, /Base price and pool liquidity unavailable/);
  assert.match(script, /Liquidity unavailable/);
  assert.doesNotMatch(script, /eligibleStocks/);
  assert.match(theme, /font-family:"Inter"/);
  assert.match(theme, /JetBrains Mono/);
  assert.match(theme, /\.market-table tbody td/);
  assert.match(theme, /\.market-mobile-card/);
  assert.match(shell, /href="\/dashboard"/);
  assert.match(shell, /href="\/stockshield"/);
  assert.match(shell, /href="\/agent"/);
  assert.doesNotMatch(shell, /pg-agent-view|pg-stockshield-view|stockshield-agent\.html\?embed=1/);
  assert.match(readFileSync(new URL("../public/stockshield-workstation.html", import.meta.url), "utf8"), /embeddedInDashboard/);
});

test("Market UI does not add trading or fabricate observations", () => {
  assert.doesNotMatch(html, /Trade now|Buy stock|Sell stock/i);
  assert.doesNotMatch(script, /executeTrade|eth_sendTransaction/);
  assert.match(html, /Review Base tokenized stocks, compare Coinbase reference NAV with Base prices/);
  assert.match(script, /Base stock-market request timed out. No refreshed prices or pool-liquidity values are available/);
});


test("dedicated StockShield Agent page uses existing deterministic inspection and chat APIs", () => {
  const agent = readFileSync(new URL("../public/assets/stockshield-agent.html", import.meta.url), "utf8");
  assert.match(agent, /\/api\/stockshield\/inspect\?address=/);
  assert.match(agent, /\/api\/stockshield\/chat/);
  assert.match(agent, /DETERMINISTIC VERDICT/);
  assert.match(agent, /READ-ONLY/);
  assert.match(agent, /key==="liquidity"\?"":" · "\+provenance\(value\)/);
  assert.match(agent, /Base pool liquidity matched to the token address/);
  assert.doesNotMatch(agent, /eth_sendTransaction|personal_sign|wallet\.request/);
});


test("StockShield visible copy is specific to Base tokenized stocks and verification", () => {
  assert.match(html, /Base stock data coverage/);
  assert.match(html, /Token verification sources/);
  assert.match(html, /Base contract security checks/);
  assert.match(html, /Base pool liquidity/);
  assert.match(html, /BASE LIQUIDITY/);
  assert.match(html, /Base pool liquidity is shown when available/);
  assert.doesNotMatch(script, /BStocks|DexScreener|Provider source|Pool-source error type|Base pool source status|Total reported Base pool liquidity|liquidity reports/i);
  assert.match(script, /Eligible verified Base liquidity/);
  assert.match(script, /Liquidity risk category/);
  assert.match(script, /Provider-reported pool liquidity \(not independently verified\)/);
  const calculatorUi = readFileSync(new URL("../public/assets/js/calculators-ui.js", import.meta.url), "utf8");
  assert.match(calculatorUi, /Base pool liquidity is not available/);
  assert.doesNotMatch(calculatorUi, /aggregate reported liquidity|Top reported liquidity observations|Reported liquidity is not available/i);
  assert.doesNotMatch(html, /What data is available|Where this information came from|No backend findings|No recommendation returned|BStocks|reported pool liquidity|configured liquidity source|reported Base pools/i);
  assert.doesNotMatch(script, /"No findings returned"|"No recommendation returned"|"Backend risk score"|"Market API unavailable"|"Data unavailable"|"Not reported"|"Connection unavailable"/i);
  assert.match(script, /No StockShield security findings were returned for this Base token/);
  assert.match(script, /Base token inspection completed/);
});

test("StockShield adds official tokenized-stock marks without using them as security evidence", () => {
  assert.doesNotMatch(html, /ss-title-art|ss-metric-icon|ss-chart-art|ss-nav-art|stock-history-icon|cdn-icons-png|stock-icons\.js|phosphor-icons/i);
  assert.match(script, /api\.coinbase\.com\/v1\/tokenized-stocks\/images\//);
  assert.match(script, /STOCK_LOGO_BRANDS/);
  assert.match(script, /market-stock-logo-fallback/);
  assert.match(script, /createStockIdentity\(stock\)/);
});


test("URL Analysis restores ambient motion and gives Stock URL artwork Base blue", () => {
  const urlAnalysis = readFileSync(new URL("../public/assets/url-analysis.html", import.meta.url), "utf8");
  const navStyles = readFileSync(new URL("../public/assets/css/dashboard-refinements.css", import.meta.url), "utf8");
  assert.match(urlAnalysis, /\.bgfx::before\{display:block/);
  assert.match(urlAnalysis, /\.bgfx i\{display:block/);
  assert.match(urlAnalysis, /\.fl\{animation:flt/);
  assert.match(urlAnalysis, /\.coin\{animation:spin/);
  assert.match(urlAnalysis, /\.hero:has\(#orb2\) \.scene\{--glow:0,82,255\}/);
  assert.match(urlAnalysis, /stock-ring-pulse/);
  assert.match(urlAnalysis, /stock-coin-pulse/);
  assert.match(navStyles, /Shared security navigation refinement/);
  assert.match(navStyles, /\.agent-sidebar \.pg-sidebar-link\.active/);
  assert.match(navStyles, /data-theme="dark"\] \.agent-sidebar \.pg-sidebar-link\.active/);
});

test("URL Analysis cards use a rotating conic-gradient edge sweep without icon artwork", () => {
  const page = readFileSync(new URL("../public/assets/url-analysis.html", import.meta.url), "utf8");
  assert.match(page, /Animated conic-gradient border sweep/);
  assert.match(page, /@keyframes card-edge-sweep/);
  assert.match(page, /#p-url \.cov \.card::before/);
  assert.match(page, /#p-url \.scan::before\s*\{\s*display:block/);
  assert.match(page, /conic-gradient\(/);
  assert.doesNotMatch(page, /<svg\b|<use\b|#i-/i);
  assert.match(page, /prefers-reduced-motion:reduce/);
});


test("URL Analysis, StockShield and Agent are separate top-level dashboards", () => {
  assert.match(shell, /href="\/dashboard"/);
  assert.match(shell, /href="\/stockshield"/);
  assert.match(shell, /href="\/agent"/);
  assert.doesNotMatch(shell, /pg-agent-view|pg-stockshield-view|frame\.src = "\/stockshield\?embed=1"/);

  const stockPage = readFileSync(new URL("../public/stockshield.html", import.meta.url), "utf8");
  assert.match(stockPage, /<a href="\/dashboard">URL Analysis<\/a>/);

  const agent = readFileSync(new URL("../public/assets/stockshield-agent.html", import.meta.url), "utf8");
  assert.match(agent, /class="workspace-nav"/);
  assert.match(agent, /href="\/dashboard"/);
  assert.match(agent, /href="\/stockshield"/);
  assert.match(agent, /href="\/agent" aria-current="page"/);
});


test("StockShield dashboard content has no extra top gap or top padding", () => {
  assert.ok(workspaceNavCss.includes("body.pg-stockshield-workspace .ss-main {"));
  assert.ok(workspaceNavCss.includes("padding-block-start: 0 !important;"));
  assert.ok(workspaceNavCss.includes("body.pg-stockshield-workspace .ss-main > .ss-intro {"));
});
