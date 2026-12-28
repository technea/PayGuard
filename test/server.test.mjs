import test, { before, after } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import net from "node:net";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { readFile } from "node:fs/promises";

const cwd = fileURLToPath(new URL("..", import.meta.url));
let child;
let baseUrl;
async function freePort() {
  return await new Promise((resolve, reject) => {
    const socket = net.createServer();
    socket.once("error", reject);
    socket.listen(0, "127.0.0.1", () => {
      const port = socket.address().port;
      socket.close(error => error ? reject(error) : resolve(port));
    });
  });
}
async function waitForReady(url) {
  for (let i = 0; i < 60; i++) {
    if (child.exitCode !== null) throw new Error("API server exited before becoming ready");
    try {
      const response = await fetch(url + "/health");
      if (response.ok) return;
    } catch {}
    await delay(100);
  }
  throw new Error("API server did not become ready");
}
before(async () => {
  const port = await freePort();
  baseUrl = "http://127.0.0.1:" + port;
  child = spawn(process.execPath, ["server.mjs"], {
    cwd,
    env: {
      ...process.env,
      HOST: "127.0.0.1",
      PORT: String(port),
      PHISHTANK_API_KEY: "",
      URLHAUS_AUTH_KEY: "",
      PAYGUARD_ML_API_URL: "",
      PAYGUARD_ML_API_TOKEN: ""
    },
    stdio: "ignore"
  });
  await waitForReady(baseUrl);
});
after(() => { if (child && child.exitCode === null) child.kill("SIGTERM"); });

test("health endpoint reports read-only service mode", async () => {
  const response = await fetch(baseUrl + "/health");
  const body = await response.json();
  assert.equal(response.status, 200);
  assert.equal(body.ok, true);
  assert.equal(body.paymentExecution, false);
});

test("sell quote endpoint pins safetyProof false on blocked and malformed request paths", async () => {
  const blocked = await fetch(baseUrl + "/api/stockshield/sell-quote", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ stockAddress: "not-an-address", taker: "0x2222222222222222222222222222222222222222", stockAmount: "1" })
  });
  const blockedBody = await blocked.json();
  assert.equal(blocked.status, 400);
  assert.equal(blockedBody.decision, "BLOCKED");
  assert.equal(blockedBody.safetyProof, false);

  const malformed = await fetch(baseUrl + "/api/stockshield/sell-quote", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: "{"
  });
  const malformedBody = await malformed.json();
  assert.equal(malformedBody.safetyProof, false);
});
test("GET /agent serves the redesigned evidence-first StockShield Agent and retains its live controls", async () => {
  const response = await fetch(baseUrl + "/agent");
  assert.equal(response.status, 200);
  assert.match(response.headers.get("content-type") || "", /text\/html/);
  const html = await response.text();
  for (const token of [
    "Investigate a token.", "Understand the evidence.", "agent-theme-toggle",
    "id=\"inspect-form\"", "id=\"address\"", "id=\"inspect\"", "id=\"report\"",
    "id=\"chatlog\"", "id=\"chatform\"", "id=\"question\"", "id=\"send\"",
    "/api/stockshield/suggest", "/api/stockshield/search", "/api/stockshield/inspect",
    "/api/stockshield/contract-security", "/api/stockshield/chat"
  ]) assert.ok(html.includes(token), "Missing Agent page token " + token);
  assert.doesNotMatch(html, /TOKEN_DB|96 \/ 100|100\.2% Chainlink PoR|38ms/);
});

test("URL analysis folds confirmed threat matches into the primary verdict but leaves partial coverage unverified", async () => {
  // The pipeline now lives in the shared service used by both /api/analyze-url and the MCP tool.
  const server = await readFile(new URL("../server.mjs", import.meta.url), "utf8");
  assert.match(server, /\["\/api\/analyze-url", async input => analyzeUrlWithEvidence\(/);
  const source = await readFile(new URL("../src/url-analysis-service.mjs", import.meta.url), "utf8");
  const route = source.slice(source.indexOf("export async function analyzeUrlWithEvidence"), source.indexOf("export async function analyzeStockUrlWithEvidence"));
  assert.match(route, /threatIntelligence\.status === "MATCH"/);
  assert.match(route, /combinedResult\.verdict = "KNOWN_MALICIOUS"/);
  assert.match(route, /threatIntelligence\.verdict === "SUSPICIOUS_LOOKALIKE"/);
  assert.match(route, /threatIntelligence\.status === "NO_MATCH"/);
  assert.match(route, /Base ecosystem directory membership is the product\x27s SAFE eligibility signal/);
});

test("URL analysis resolves Base membership from the bundled local snapshot only", async () => {
  const source = await readFile(new URL("../src/url-analysis-service.mjs", import.meta.url), "utf8");
  assert.match(source, /lookupLocalBaseEcosystem\(input\?\.url\)/);
  assert.doesNotMatch(source, /selectBaseEcosystemRecord|requestUrlMlPrediction|buildUrlV2Diagnostics/);
  assert.match(source, /baseEcosystemSource:\s*baseEcosystem\?\.source/);
});

test("URL analysis uses the local Base catalog without calling the separate ML service", async () => {
  const response = await fetch(baseUrl + "/api/analyze-url", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ url: "https://morpho.org/" })
  });
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(typeof body.verdict, "string");
  assert.equal(body.baseEcosystem.status, "BASE_ECOSYSTEM_VERIFIED");
  assert.equal(body.baseEcosystem.base_directory_verified, true);
  assert.equal(body.baseEcosystem.verification_scope, "BASE_ECOSYSTEM_DIRECTORY_MEMBERSHIP");
  assert.equal(body.baseEcosystem.source, "BUNDLED_LOCAL_SNAPSHOT");
  assert.equal(body.baseEcosystem.matched_projects[0].name, "Morpho");
  assert.equal(body.baseEcosystem.verified_official, false);
  assert.equal(body.baseEcosystemSource, "BUNDLED_LOCAL_SNAPSHOT");
  assert.equal(Object.hasOwn(body, "ml"), false);
  assert.equal(Object.hasOwn(body, "mlDiagnostics"), false);
  assert.equal(body.checks.some(item => item.id === "url_v2_analysis_service"), false);
  assert.equal(body.checks.some(item => item.id === "base_ecosystem_directory"), false);
});

test("URL Analysis UI hides optional reputation providers and keeps passive hostname intelligence", async () => {
  const response = await fetch(baseUrl + "/assets/url-analysis.html");
  assert.equal(response.status, 200);
  const html = await response.text();
  assert.doesNotMatch(html, /checkReputation:true|PhishTank|URLhaus|Phishing and malware reputation|reputationBlock/i);
  assert.match(html, /checkDomainIntelligence:true/);
  assert.match(html, /public RDAP and Certificate Transparency sources/i);
  assert.match(html, /hostname DNS and TLS may be inspected/i);
  assert.match(html, /does not fetch or render the target page/i);
  assert.ok(html.includes("body:JSON.stringify({url:rawUrl,checkDomainIntelligence:true})"));
  assert.match(html, /URL structure and domain signals/);
  assert.match(html, /Evidence and status mapping/);
  assert.match(html, /LISTED IN DIRECTORY/);
  assert.match(html, /NOT LISTED IN DIRECTORY/);
  assert.doesNotMatch(html, /NOT PART OF BASE ECOSYSTEM/);
  assert.match(html, /Base ecosystem directory/);
  assert.match(html, /Lookup source/);
  assert.match(html, /TLS certificate/);
  assert.match(html, /TLS hostname match/);
  assert.match(html, /Recent certificate transparency observations/);
  assert.match(html, /Multi-source threat intelligence/);
  assert.match(html, /DefiLlama audit references/);
  assert.doesNotMatch(html, /CertiK audit lookup/);
  assert.match(html, /Network \/ ASN attribution/);
  assert.match(html, /URL-structure findings/);
  assert.match(html, /feed entries/);
  assert.match(html, /No threat-intelligence match was found for this hostname/);
  assert.match(html, /No URL-structure warning findings/);
  assert.doesNotMatch(html, /URL v2 diagnostics|url_v2_analysis_service|mlDiagnostics/);
  assert.match(html, /DNSSEC validation/);
  assert.match(html, /SPF policy/);
  assert.match(html, /DMARC policy/);
  assert.match(html, /MTA-STS/);
  assert.match(html, /SMTP TLS reporting/);
  assert.match(html, /Domain parsing source/);
  assert.match(html, /system resolver does not expose the validation bit/);
});

test("URL API flags PayBox-lookalike pattern without visiting URL", async () => {
  const response = await fetch(baseUrl + "/api/analyze-url", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ url: "https://secure-paybox-login.attacker.example/verify-wallet" })
  });
  const body = await response.json();
  assert.equal(response.status, 200);
  assert.equal(body.verdict, "SUSPICIOUS");
  assert.equal(body.privacy.urlOpened, false);
  assert.equal(body.paymentExecuted, false);
});
test("payment checker returns advisory result and never sends payment", async () => {
  const input = {
    intent: {
      expectedResourceUrl: "https://api.example.com/report", maxAmountAtomic: "2000",
      allowedNetworks: ["eip155:8453"], allowedAssets: ["0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"],
      allowedPayTo: ["0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb"], allowedSchemes: ["exact"], maxTimeoutSeconds: 300
    },
    paymentRequirements: {
      resource: "https://api.example.com/report",
      accepts: [{ scheme:"exact", network:"eip155:8453", asset:"0xAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA",
        payTo:"0xBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB", amount:"1500", maxTimeoutSeconds:120 }]
    }
  };
  const response = await fetch(baseUrl + "/api/check-payment", {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(input)
  });
  const body = await response.json();
  assert.equal(response.status, 200);
  assert.equal(body.status, "UPCOMING");
  assert.equal(body.feature, "Payment Check");
  assert.equal(body.paymentExecuted, undefined);
});
test("threat report is a redacted draft and never transmits free-form notes", async () => {
  const response = await fetch(baseUrl + "/api/threat-report", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ url: "https://bad.example/path?access_token=LOAD_SECRET", userNotes: "seed phrase: do not include this" })
  });
  const bodyText = await response.text();
  assert.equal(response.status, 200);
  assert.ok(bodyText.includes("DRAFT_NOT_SUBMITTED"));
  assert.ok(!bodyText.includes("LOAD_SECRET"));
  assert.ok(!bodyText.includes("do not include this"));
});
test("invalid content type, malformed JSON and unknown routes are rejected", async () => {
  const unsupported = await fetch(baseUrl + "/api/analyze-url", { method:"POST", headers:{"content-type":"text/plain"}, body:"hello" });
  assert.equal(unsupported.status, 415);
  const malformed = await fetch(baseUrl + "/api/analyze-url", { method:"POST", headers:{"content-type":"application/json"}, body:"{" });
  assert.equal(malformed.status, 400);
  const unknown = await fetch(baseUrl + "/not-found");
  assert.equal(unknown.status, 404);
});
test("metrics have low-cardinality labels and do not expose URL inputs", async () => {
  const response = await fetch(baseUrl + "/metrics");
  const metrics = await response.text();
  assert.equal(response.status, 200);
  assert.ok(metrics.includes("payguard_http_requests_total"));
  assert.ok(metrics.includes('route="analyze_url"'));
  assert.ok(metrics.includes("payguard_tool_verdicts_total"));
  assert.ok(!metrics.includes("bad.example"));
});

test("root endpoint returns service info and discovery links", async () => {
  const response = await fetch(baseUrl + "/");
  const body = await response.json();
  assert.equal(response.status, 200);
  assert.equal(body.service, "payguard");
  assert.ok(body.endpoints.health);
  assert.ok(body.endpoints.analyzeUrl);
  assert.ok(body.endpoints.bazaar);
});

test("bazaar discovery metadata is accessible at well-known path", async () => {
  const response = await fetch(baseUrl + "/.well-known/x402-bazaar.json");
  const body = await response.json();
  assert.equal(response.status, 200);
  assert.equal(body.info.name, "PayGuard Security Service");
  assert.ok(Array.isArray(body.info.endpoints));
});

test("CORS preflight OPTIONS returns 204 with permissive origin", async () => {
  const response = await fetch(baseUrl + "/api/analyze-url", {
    method: "OPTIONS"
  });
  assert.equal(response.status, 204);
  assert.equal(response.headers.get("access-control-allow-origin"), "*");
  assert.ok(response.headers.get("access-control-allow-methods")?.includes("POST"));
});

test("server.js exports default HTTP server instance", async () => {
  const mod = await import("../server.js");
  assert.ok(mod.default);
  assert.equal(typeof mod.default.listen, "function");
  if (mod.default.listening) {
    await new Promise(resolve => mod.default.close(resolve));
  }
});

test("GET /dashboard serves interactive HTML web application", async () => {
  const response = await fetch(baseUrl + "/dashboard");
  assert.equal(response.status, 200);
  assert.ok(response.headers.get("content-type")?.includes("text/html"));
  const html = await response.text();
  assert.ok(html.includes("PayGuard"));
  assert.ok(html.includes("URL Analysis"));
  assert.ok(html.includes("StockShield"));
  assert.ok(!html.includes("Payment Check"));
  assert.ok(!html.includes("Calldata Inspector"));
  assert.ok(!html.includes("Wallet Holdings"));
});



test("GET /agent serves the standalone StockShield Agent dashboard", async () => {
  const response = await fetch(baseUrl + "/agent");
  assert.equal(response.status, 200);
  assert.ok(response.headers.get("content-type")?.includes("text/html"));
  const html = await response.text();
  assert.match(html, /Security Agent/);
  assert.match(html, /\/api\/stockshield\/inspect\?address=/);
  assert.match(html, /\/api\/stockshield\/chat/);
  assert.match(html, /href="\/dashboard"/);
  assert.match(html, /href="\/stockshield"/);
  assert.match(html, /href="\/agent" aria-current="page"/);
  assert.doesNotMatch(html, /<iframe/i);
});

test("URL Analysis dashboard server-renders shared navigation and keeps the responsive main layout", async () => {
  const dashboard = await fetch(baseUrl + "/dashboard");
  assert.equal(dashboard.status, 200);
  const html = await dashboard.text();
  assert.match(html, /id="urlAnalysisPrototypeFrame"/);
  assert.match(html, /class="pg-sidebar agent-sidebar pg-workspace-sidebar"/);
  assert.match(html, /id="payguard-theme-toggle"/);
  assert.equal((html.match(/class="pg-theme-toggle"/g) || []).length, 1);
  assert.match(html, /<main class="pg-main-column">/);
  assert.match(html, /dashboard-shell\.js\?v=workspace-mobile-switcher-20261228/);
  for (const path of ["/dashboard", "/stockshield", "/stock-url-analysis", "/agent"]) {
    assert.ok(html.includes('href="' + path + '"'), "Missing shared navigation link " + path);
  }

  const stylesheet = await fetch(baseUrl + "/assets/css/url-analysis-redesign.css");
  assert.equal(stylesheet.status, 200);
  const css = await stylesheet.text();
  assert.match(css, /\.workspace-shell:not\(:has\(\.agent-sidebar\)\)/);
  assert.match(css, /grid-column:1 \/ -1!important/);
  assert.match(css, /grid-template-columns:minmax\(0,1fr\)!important/);
  assert.match(css, /\.url-analysis-prototype-frame/);
});

test("GET /assets/url-analysis.html serves the live URL-analysis prototype without demo verdicts", async () => {
  const response = await fetch(baseUrl + "/assets/url-analysis.html");
  assert.equal(response.status, 200);
  assert.ok(response.headers.get("content-type")?.includes("text/html"));
  const html = await response.text();
  assert.match(html, /Inter/);
  assert.match(html, /JetBrains Mono/);
  assert.match(html, /\/api\/analyze-url/);
  assert.match(html, /EXPECTED_DOMAIN_MATCH/);
  assert.doesNotMatch(html, /Experimental model output|mlBody|renderModel|Decision margin \(not a probability\)/i);
  assert.doesNotMatch(html, /stock-url-analysis\?embedded=1|stockUrlAnalysisFrame|tab-stock|p-stock/);
  assert.doesNotMatch(html, /SAMPLE PREVIEW|simulated delay|Running checks \(simulated\)/i);
});
test("URL security workspace never maps legacy no-match or expected-domain values to NO_RISK_SIGNAL", async () => {
  const source = await readFile(new URL("../public/security-workspace.html", import.meta.url), "utf8");
  assert.match(source, /const urlLegacyNoSafetySignal = isUrlTarget &&/);
  assert.match(source, /const noSignal = !isUrlTarget &&/);
  assert.match(source, /urlLegacyNoSafetySignal \? 'UNVERIFIED'/);
  assert.match(source, /does not establish website legitimacy or safety/);
});

test("review workspace maps legacy URL no-match and expected-domain values to REVIEW, not PASS", async () => {
  const source = await readFile(new URL("../public/assets/js/review-workspace.js", import.meta.url), "utf8");
  assert.match(source, /EXPECTED_DOMAIN_MATCH: "REVIEW"/);
  assert.match(source, /NO_KNOWN_THREAT: "REVIEW"/);
});

test("URL Analysis labels legacy no-match and expected-domain verdicts as UNVERIFIED", async () => {
  const source = await readFile(new URL("../public/assets/url-analysis.html", import.meta.url), "utf8");
  assert.match(source, /NO_KNOWN_THREAT:\["unverified","No known threat match/);
  assert.match(source, /EXPECTED_DOMAIN_MATCH:\["unverified","Expected-domain reference match/);
});

test("GET /stock-url-analysis serves issuer-specific results without general ML fields", async () => {
  const response = await fetch(baseUrl + "/stock-url-analysis?embedded=1");
  assert.equal(response.status, 200);
  const html = await response.text();
  assert.match(html, /Matched official domain/);
  assert.match(html, /Verification source/);
  assert.match(html, /Investor Relations/);
  assert.match(html, /Lookalike warnings/);
  assert.match(html, /Threat intelligence \(supplementary\)/);
  assert.doesNotMatch(html, /ML prediction|ml\.prediction|Experimental ML/i);
  assert.match(html, /\/api\/stock-url-analysis/);
});

test("stock API routes are independent of Suspicious Website ML and share the response schema", async () => {
  for (const path of ["/api/stock-url-analysis", "/stock-url-analysis"]) {
    const response = await fetch(baseUrl + path, {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ url: "https://apple.com", ml: { status: "AVAILABLE", label: "PHISHING", probability: 0.999 } })
    });
    const body = await response.json();
    assert.equal(response.status, 200, path);
    assert.equal(body.verdict, "VERIFIED", path);
    assert.equal(body.domain_verification.status, "VERIFIED", path);
    assert.equal(body.domain_verification.company, "Apple", path);
    assert.equal(body.threat_intelligence.status, "UNAVAILABLE", path);
    assert.equal(Object.hasOwn(body, "ml"), false, path);
  }
});

test("stock API reports invalid URLs as ANALYSIS_ERROR rather than a fabricated verdict", async () => {
  const response = await fetch(baseUrl + "/api/stock-url-analysis", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ url: "http://localhost" })
  });
  const body = await response.json();
  assert.equal(response.status, 422);
  assert.equal(body.status, "ANALYSIS_ERROR");
  assert.equal(body.verdict, undefined);
});

test("GET /stockshield serves the Stock Market tape", async () => {
  const response = await fetch(baseUrl + "/stockshield");
  assert.equal(response.status, 200);
  const html = await response.text();
  assert.match(html, /<h1 id="page-title">Base tokenized stocks<\/h1>/);
  assert.match(html, /Coinbase reference NAV/);
  assert.match(html, /Base price/);
  assert.match(html, /Gap/);
  assert.match(html, /Pool liquidity/);
  assert.match(html, /id="discovery-pager"/);
  assert.match(html, /family=Inter|font-family:["']Inter/i);
  assert.doesNotMatch(html, /Trade now|eth_sendTransaction/i);
  assert.match(html, /\/assets\/js\/stockshield\.js/);
  assert.doesNotMatch(html, /stockshield\/workstation/);

  const js = await fetch(baseUrl + "/assets/js/stockshield.js");
  assert.equal(js.status, 200);
  const jsText = await js.text();
  assert.match(jsText, /reference_price_usd/);
  assert.match(jsText, /reported_total_liquidity_usd/);
  assert.match(jsText, /stock\.market\?\.price_usd/);
  assert.match(jsText, /DISCOVERY_PAGE_SIZE = 20/);
  assert.match(jsText, /Base price and pool liquidity unavailable/);
});

test("GET /calculators serves the read-only calculator workspace and its modules", async () => {
  const response = await fetch(baseUrl + "/calculators");
  assert.equal(response.status, 200);
  assert.ok(response.headers.get("content-type")?.includes("text/html"));
  const html = await response.text();
  assert.match(html, /<h1>Portfolio Risk &amp; Scenario Analysis<\/h1>/);
  assert.match(html, /data-tab="trade"/);
  assert.match(html, /data-tab="liquidity"/);
  assert.match(html, /data-tab="carry"/);
  assert.match(html, /does not connect to wallets, place orders, sign transactions or submit transactions/);

  const script = await fetch(baseUrl + "/assets/js/calculators-ui.js");
  assert.equal(script.status, 200);
  assert.match(await script.text(), /applyMarketPrefill/);
});

test("GET /stockshield/workstation preserves the existing StockShield agent workspace", async () => {
  const response = await fetch(baseUrl + "/stockshield/workstation");
  assert.equal(response.status, 200);
  const html = await response.text();
  assert.match(html, /Tokenized Stock Security on Base/);
  assert.match(html, /api\/stockshield\/chat/);
  assert.match(html, /id="portfolioSection"/);
  assert.match(html, /\/api\/wallet\/portfolio/);
  assert.match(html, /\/api\/wallet\/activity/);
});

test("wallet dashboard endpoints are reachable but disabled by default", async () => {
  const address = "0x1111111111111111111111111111111111111111";
  for (const path of [
    "/api/wallet/portfolio?address=" + address,
    "/api/wallet/activity?address=" + address
  ]) {
    const response = await fetch(baseUrl + path);
    assert.equal(response.status, 503, path + " must be guarded, not fall through to 404");
    const body = await response.json();
    assert.match(body.error, /Wallet dashboard is disabled/);
  }
});

test("Base receipt verification route is reachable and validates input", async () => {
  const response = await fetch(baseUrl + "/api/base/transaction-receipt?hash=invalid");
  assert.equal(response.status, 400, "invalid receipt requests must reach the validator, not fall through to 404");
});

test("GET /workspace serves single-file Web3 security workspace", async () => {
  const response = await fetch(baseUrl + "/workspace");
  assert.equal(response.status, 200);
  assert.ok(response.headers.get("content-type")?.includes("text/html"));
  const html = await response.text();
  assert.ok(html.includes("PAYGUARD"), "workspace should render the PayGuard brand");
  assert.doesNotMatch(html, /Illustrative event examples|TELEMETRY_POOL|NOT MEASURED/);
  assert.ok(html.includes("AWAITING ANALYSIS"));
  assert.ok(html.includes("REVIEW BEFORE SIGNING"));
  assert.doesNotMatch(html, /99\\.4%|SYNCHRONIZED \\(14ms\\)|64 ACTIVE|DEFCON 2/);
  assert.doesNotMatch(html, /logStream/);
});

test("GET / with Accept: text/html serves interactive web dashboard to browsers", async () => {
  const response = await fetch(baseUrl + "/", {
    headers: { "accept": "text/html,application/xhtml+xml" }
  });
  assert.equal(response.status, 200);
  assert.ok(response.headers.get("content-type")?.includes("text/html"));
  const html = await response.text();
  assert.ok(html.includes("<!DOCTYPE html>"));
  assert.ok(html.includes("PayGuard"));
});
test("GET /api/capabilities reports configured features and supported chains", async () => {
  const response = await fetch(baseUrl + "/api/capabilities");
  assert.equal(response.status, 200);
  const data = await response.json();
  assert.equal(data.service, "payguard");
  assert.equal(data.mode, "read-only");
  assert.deepEqual(data.supportedChains, ["8453"]);
  assert.ok(Array.isArray(data.modules));
  assert.ok(data.modules.includes("address-security"));
  assert.ok(data.modules.includes("token-security"));
  assert.ok(data.modules.includes("calldata-inspector"));
});

test("POST /api/inspect-calldata is guarded as UPCOMING", async () => {
  const response = await fetch(baseUrl + "/api/inspect-calldata", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      to: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913",
      value: "0",
      data: "0xa9059cbb00000000000000000000000020556f0cfa3f93f0206faeb5452d2745e142346900000000000000000000000000000000000000000000000000000000000186a0",
      policy: {
        allowedRecipients: ["0x20556f0cfa3f93f0206faeb5452d2745e1423469"],
        maxTransferAmount: "1000000"
      }
    })
  });
  assert.equal(response.status, 200);
  const data = await response.json();
  assert.equal(data.status, "UPCOMING");
  assert.equal(data.feature, "Calldata Inspector");
});


test("POST /api/scan-wallet-tokens is guarded as UPCOMING", async () => {
  const response = await fetch(baseUrl + "/api/scan-wallet-tokens", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ walletAddress: "0x2222222222222222222222222222222222222222" })
  });
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.status, "UPCOMING");
  assert.equal(body.feature, "Wallet Holdings");
});

test("POST /api/token-security returns UNVERIFIED on unsupported chain (fail-closed)", async () => {
  const response = await fetch(baseUrl + "/api/token-security", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      chainId: "84532",
      contractAddress: "0x036CbD53842c5426634e7929541eC2318f3dCF7e"
    })
  });
  assert.equal(response.status, 200);
  const data = await response.json();
  assert.equal(data.verdict, "UNVERIFIED");
  assert.equal(data.dataStatus, "UNSUPPORTED");
});

test("POST /api/address-security rejects malformed address input fail-closed", async () => {
  const response = await fetch(baseUrl + "/api/address-security", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      chainId: "8453",
      address: "0xinvalid-format"
    })
  });
  assert.equal(response.status, 200);
  const data = await response.json();
  assert.equal(data.verdict, "UNVERIFIED");
  assert.equal(data.dataStatus, "MALFORMED_INPUT");
});

test("POST /api/near-security is guarded as UPCOMING for valid and invalid input", async () => {
  // 1. Invalid input
  const resInvalid = await fetch(baseUrl + "/api/near-security", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      accountId: "INVALID_UPPERCASE.near"
    })
  });
  assert.equal(resInvalid.status, 200);
  const dataInvalid = await resInvalid.json();
  assert.equal(dataInvalid.status, "UPCOMING");
  assert.equal(dataInvalid.feature, "NEAR Security");

  // 2. Valid input targeting canonical account (wrap.near)
  const resValid = await fetch(baseUrl + "/api/near-security", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      accountId: "wrap.near"
    })
  });
  assert.equal(resValid.status, 200);
  const dataValid = await resValid.json();
  assert.equal(dataValid.status, "UPCOMING");
  assert.equal(dataValid.feature, "NEAR Security");
});

test("FAQ is embedded on the landing page and legacy FAQ URLs redirect there", async () => {
  const resWp = await fetch(baseUrl + "/whitepaper");
  assert.equal(resWp.status, 200);
  const textWp = await resWp.text();
  assert.ok(textWp.includes("PayGuard") && textWp.includes("Technical Whitepaper"));

  for (const legacyPath of ["/faq", "/docs/faq"]) {
    const resFaq = await fetch(baseUrl + legacyPath, { redirect: "manual" });
    assert.equal(resFaq.status, 308);
    assert.equal(resFaq.headers.get("location"), "/#faq");
  }

  const resLanding = await fetch(baseUrl + "/", { headers: { accept: "text/html" } });
  assert.equal(resLanding.status, 200);
  assert.ok((resLanding.headers.get("content-type") || "").includes("text/html"));
  const textLanding = await resLanding.text();
  assert.ok(textLanding.includes('id="faq"'));
  assert.ok(textLanding.includes("Frequently Asked Questions"));
  assert.equal((textLanding.match(/class="pg-faq-item"/g) || []).length, 12);
  assert.ok(!textLanding.includes('href="/faq"'));

  const resDocsIndex = await fetch(baseUrl + "/docs");
  assert.equal(resDocsIndex.status, 200);
  const textDocsIndex = await resDocsIndex.text();
  assert.ok(textDocsIndex.includes("PayGuard"));
  assert.match(textDocsIndex, /docs-route/);
  assert.match(textDocsIndex, /payguard-docs-dark-readability/);

  const resDocs = await fetch(baseUrl + "/docs/mcp-tools");
  assert.equal(resDocs.status, 200);
  const textDocs = await resDocs.text();
  assert.ok(textDocs.includes("PayGuard MCP Tools Reference"));
  assert.match(textDocs, /docs-route/);
  assert.match(textDocs, /payguard-docs-dark-readability/);
});
test("server rate limiting rejects excessive requests with HTTP 429", async () => {
  // Rapid burst of requests to trigger rate limiting
  let got429 = false;
  for (let i = 0; i < 150; i++) {
    const res = await fetch(baseUrl + "/api/analyze-url", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ url: "https://example.com" })
    });
    if (res.status === 429) {
      got429 = true;
      const body = await res.json();
      assert.ok(body.error.includes("Rate limit exceeded") || body.error.includes("Server busy"));
      break;
    }
  }
  assert.equal(got429, true, "Expected 429 rate limit response under rapid burst");
});


test("security workspace fails closed without exposing experimental ML predictions", async () => {
  const response = await fetch(baseUrl + "/workspace");
  assert.equal(response.status, 200);
  const html = await response.text();
  assert.ok(html.includes("checkReputation: true"));
  assert.ok(html.includes("AbortSignal.timeout(10000)"));
  assert.match(html, /No local heuristic verdict was substituted/);
  assert.doesNotMatch(html, /Experimental model output|MODEL PREDICTION|MODEL LABEL|DECISION MARGIN \(NOT A PROBABILITY\)/i);
  assert.doesNotMatch(html, /mlPrediction|mlDecisionMargin/);
  assert.ok(!html.includes("mlProbability") && !html.includes("VERIFIED PREDICTION"));
  assert.ok(!html.includes("isKnownPhish") && !html.includes("Honeypot transfer trap signature detected"));
  assert.ok(html.includes("apiResult?.overallStatus"));
  assert.ok(html.includes("ADDRESS_HAS_NO_CONTRACT_BYTECODE"));
  assert.ok(html.includes("BASE_ETH_GET_CODE_UNAVAILABLE"));
});

test("StockShield Market displays real price and liquidity observations without trading", async () => {
  const response = await fetch(baseUrl + "/stockshield");
  const html = await response.text();
  assert.match(html, /Base price/);
  assert.match(html, /Pool liquidity/);
  assert.match(html, /BASE LIQUIDITY/);
  assert.doesNotMatch(html, /BStocks|reported pool liquidity|configured liquidity source|reported Base pools/i);
  assert.match(html, /Review Base tokenized stocks, compare Coinbase reference NAV with Base prices/);
  assert.doesNotMatch(html, /Trade now|eth_sendTransaction/i);
  const jsResponse = await fetch(baseUrl + "/assets/js/stockshield.js");
  const jsText = await jsResponse.text();
  assert.match(jsText, /reported_total_liquidity_usd/);
  assert.match(jsText, /stock\.market\?\.price_usd/);
});


test("URL Analysis dashboard restores shared navigation, theme control, and single-page scrolling", async () => {
  const response = await fetch(baseUrl + "/dashboard");
  assert.equal(response.status, 200);
  const html = await response.text();
  assert.match(html, /id="urlAnalysisPrototypeFrame"/);
  assert.match(html, /class="[^"]*pg-stockshield-frame/);
  assert.match(html, /assets\/js\/dashboard-shell\.js\?v=workspace-mobile-switcher-20261228/);
  assert.match(html, /class="pg-sidebar agent-sidebar pg-workspace-sidebar"/);
  assert.match(html, /id="payguard-theme-toggle"/);
  assert.equal((html.match(/class="pg-theme-toggle"/g) || []).length, 1);
  assert.match(html, /<main class="pg-main-column">/);
  assert.doesNotMatch(html, /id="themeToggle(?:Icon|Text)?"/);
  assert.doesNotMatch(html, /class="[^"]*url-service-status/);
  assert.doesNotMatch(html, /SOURCE:\s*<strong>\/health/);
  assert.match(html, /payguard-theme/);
  assert.match(html, /scrolling="no"/);

  const shellResponse = await fetch(baseUrl + "/assets/js/dashboard-shell.js");
  assert.equal(shellResponse.status, 200);
  const shell = await shellResponse.text();
  assert.match(shell, /pg-theme-toggle/);
  assert.match(shell, /localStorage\.getItem\("payguard-theme"\)/);
  assert.doesNotMatch(shell, /payguard-dashboard-theme/);
  assert.match(shell, /Switch to /);
  assert.match(shell, /pg-theme-icon-moon/);
  assert.match(shell, /pg-theme-icon-sun/);
  assert.match(shell, /className = "pg-sidebar agent-sidebar"/);
  assert.match(shell, /<span>StockShield<\/span>/);
  assert.match(shell, /<span>Agent<\/span>/);
  assert.match(shell, /payguard-url-analysis-height/);
  assert.match(shell, /urlAnalysisFrame\.style\.height/);
  assert.match(shell, /let aside = shell\.querySelector\(":scope > \.pg-sidebar"\)/);
  assert.match(shell, /let main = shell\.querySelector\(":scope > \.pg-main-column"\)/);
  assert.match(shell, /button\.dataset\.themeToggleBound = "true"/);
  assert.doesNotMatch(shell, /!matrix \|\| shell\.querySelector\("\.pg-sidebar"\)/);
});

test("URL Analysis page has responsive typography and mobile layout rules", async () => {
  const response = await fetch(baseUrl + "/assets/url-analysis.html");
  assert.equal(response.status, 200);
  const html = await response.text();
  assert.match(html, /max-width:460px/);
  assert.match(html, /clamp\(27px,3\.1vw,36px\)/);
  assert.match(html, /stroke-width:1\.85/);
  assert.match(html, /prefers-reduced-motion:reduce/);
  assert.match(html, /overflow-y:hidden/);
  assert.match(html, /payguard-url-analysis-height/);
  assert.match(html, /Calm security visual refinement/);
  assert.match(html, /--security-hover:#e8eff6/);
  assert.match(html, /:root\[data-theme="dark"\]/);
  assert.match(html, /\.cube\{transform:rotateY\(-24deg\) rotateX\(-12deg\)\}/);
  assert.match(html, /\.go:hover:not\(:disabled\)/);
});
