/**
 * Repeatable per-asset readiness report for Coinbase tokenized stocks on Base.
 *
 * Read-only. Discovery is limited to the official Coinbase directory (no universal
 * ERC-20 resolver, no ticker guessing). Each asset runs the SAME central gate and
 * 0x quote evaluation used by the buy flow with a probe amount; nothing is signed,
 * approved or broadcast and unsigned calldata is never copied into the report.
 * Any missing/unavailable evidence yields BLOCKED with an explicit check-not-completed reason, never READY.
 */
import { listBaseTokenizedStocks } from "./tokenized-stock-directory.mjs";
import { prepareStockBuyQuote } from "./stockshield-buy-preparation.mjs";

const ADDRESS_RE = /^0x[a-fA-F0-9]{40}$/;
const CORE_STOCKSHIELD_CHECKS = Object.freeze([
  "stock_identity",
  "stock_liquidity",
  "stock_oracle",
  "stock_market_manipulation",
  "stock_contract_security",
  "stock_executable_exit",
  "token_restrictions"
]);
const REQUIRED_BUY_CHECKS = Object.freeze([
  ...CORE_STOCKSHIELD_CHECKS,
  "inputs",
  "quote_data",
  "quote_liquidity",
  "quote_consistency",
  "quote_tokens",
  "min_buy_amount",
  "transaction_target",
  "transaction_value",
  "transaction_decoded",
  "settler_registry",
  "settler_output",
  "allowance_target",
  "taker_balance",
  "simulation",
  "liquidity_hard_stop"
]);

export async function buildStockReadinessReport({
  taker,
  probeUsdc = "1",
  symbols = null,
  directory = listBaseTokenizedStocks,
  prepare = prepareStockBuyQuote,
  concurrency = 2,
  now = () => new Date()
} = {}) {
  if (typeof taker !== "string" || !ADDRESS_RE.test(taker) || taker.toLowerCase() === "0x0000000000000000000000000000000000000000") {
    throw new Error("A real Base taker address is required for a firm-quote probe; none is invented.");
  }
  const probeText = String(probeUsdc);
  if (!/^(?:0|[1-9]\d*)(?:\.\d{1,6})?$/.test(probeText) || !(Number(probeText) > 0)) {
    throw new Error("probeUsdc must be a positive USDC amount with at most six decimal places.");
  }
  const generatedAt = now().toISOString();
  let listing;
  try {
    listing = await directory();
  } catch (error) {
    return { status: "BLOCKED", mode: "READ_ONLY", walletConnected: false, signingPerformed: false, broadcastPerformed: false, generatedAt, reason: "Coinbase directory unavailable: " + String(error?.message || error).slice(0, 120), assets: [], summary: { total: 0, allowed: 0, allowed_with_warnings: 0, blocked: 0 } };
  }
  const wanted = Array.isArray(symbols) && symbols.length ? new Set(symbols.map(s => String(s).toUpperCase())) : null;
  const tokens = (listing?.tokens || []).filter(token => !wanted || wanted.has(String(token.symbol).toUpperCase()));
  const missing = wanted ? [...wanted].filter(s => !tokens.some(token => String(token.symbol).toUpperCase() === s)) : [];

  const assets = new Array(tokens.length);
  let next = 0;
  async function worker() {
    while (next < tokens.length) {
      const index = next++;
      assets[index] = await probe(tokens[index]);
    }
  }
  async function probe(token) {
    const base = { symbol: token.symbol, name: token.name, address: String(token.contract_address).toLowerCase(), chainId: 8453, source: "Coinbase Tokenized Stocks API" };
    try {
      const result = await prepare(
        { stockAddress: base.address, usdcAmount: String(probeUsdc), taker },
        // Evidence evaluation only: the flag is injected so the execution switch is not the blocker.
        { featureFlags: { buyExecutionEnabled: true, buyQuoteEnabled: true } }
      );
      const body = result?.body || {};
      const checks = Array.isArray(body.checks) ? body.checks.map(c => ({ id: c.id, status: c.status })) : [];
      const hasChecks = checks.length > 0;
      const checkIds = new Set(checks.map(check => check.id).filter(id => typeof id === "string"));
      const missingCoreChecks = REQUIRED_BUY_CHECKS.filter(id => !checkIds.has(id));
      const hasNavPriceCheck = ["open_market_nav_price", "market_closed_nav_price_confirmation", "market_closed_nav_price_comparison"]
        .some(id => checkIds.has(id));
      if (!hasNavPriceCheck) missingCoreChecks.push("issuer_nav_price_comparison");
      const requireCheck = id => { if (!checkIds.has(id)) missingCoreChecks.push(id); };
      if (checks.some(check => check.id === "stock_liquidity" && check.status === "LOW")) {
        requireCheck("low_liquidity_cap");
        requireCheck("low_liquidity_slippage");
        requireCheck("low_liquidity_confirmation");
      }
      const marketClosedConfirmationPresent = checkIds.has("market_closed_nav_price_confirmation");
      const riskWarningNeedsAcknowledgement = checks.some(check =>
        check.status === "WARNING" &&
        ["stock_oracle", "stock_market_manipulation", "stock_contract_security", "stock_executable_exit",
          "token_restrictions", "open_market_nav_price"].includes(check.id) &&
        !(check.id === "stock_oracle" && marketClosedConfirmationPresent)
      );
      if (riskWarningNeedsAcknowledgement) requireCheck("risk_evidence_confirmation");
      const blockedBy = Array.isArray(body.blockedBy) ? body.blockedBy : [];
      const checkById = new Map(checks.map(check => [check.id, check]));
      const hardFailure = checks.some(check => ["FAIL", "BLOCKED", "UNKNOWN", "UNVERIFIED"].includes(check.status)) ||
        blockedBy.some(id => {
          const check = checkById.get(id);
          return !check || !["WARNING", "LOW"].includes(check.status);
        });
      const allPass = hasChecks && missingCoreChecks.length === 0 && checks.every(check => check.status === "PASS");
      const warningDecision = ["WARNING", "REVIEW", "ACKNOWLEDGEMENT_REQUIRED"].includes(String(body.decision ?? "").toUpperCase());
      const requiredAcknowledgements = Array.isArray(body.requiredAcknowledgements) ? body.requiredAcknowledgements : null;
      const noOutstandingAcknowledgements = Array.isArray(requiredAcknowledgements) && requiredAcknowledgements.length === 0;
      const hasPendingAcknowledgement = Array.isArray(requiredAcknowledgements) && requiredAcknowledgements.length > 0;
      const readyWithLowLiquidity = body.executable === true && body.decision === "READY_FOR_USER_SIGNATURE" &&
        noOutstandingAcknowledgements &&
        checks.some(check => check.status === "LOW") &&
        checks.every(check => ["PASS", "LOW"].includes(check.status));
      const warningOnly = hasChecks && missingCoreChecks.length === 0 && !hardFailure &&
        body.settlerRegistry?.status === "VERIFIED" &&
        ((warningDecision && body.executable !== true && hasPendingAcknowledgement) || readyWithLowLiquidity) &&
        checks.some(check => ["WARNING", "LOW"].includes(check.status)) &&
        checks.every(check => ["PASS", "WARNING", "LOW"].includes(check.status));
      const ready = body.executable === true && body.decision === "READY_FOR_USER_SIGNATURE" &&
        noOutstandingAcknowledgements && allPass && !hardFailure && blockedBy.length === 0 &&
        body.settlerRegistry?.status === "VERIFIED";
      const status = ready ? "ALLOWED" : warningOnly ? "ALLOWED_WITH_WARNINGS" : "BLOCKED";
      return {
        ...base,
        status,
        decision: body.decision ?? null,
        blockedBy,
        checks: Array.isArray(body.checks) ? body.checks.map(c => ({ id: c.id, status: c.status, detail: c.detail ?? null })) : [],
        reasons: [
          ...(Array.isArray(body.checks) ? body.checks.filter(c => c.status !== "PASS").map(c => ({ id: c.id, status: c.status, detail: c.detail ?? "Check not completed." })) : []),
          ...missingCoreChecks.map(id => ({ id, status: "UNVERIFIED", detail: "Check not completed: required StockShield gate evidence was not returned." }))
        ],
        checkedAt: now().toISOString(),
        settlerRegistry: body.settlerRegistry?.status ?? null,
        quoteRecipientAndTransactionConsistency: ["quote_tokens", "transaction_target", "transaction_decoded", "settler_output", "allowance_target"]
          .map(id => ({ id, status: checks.find(c => c.id === id)?.status ?? "UNKNOWN" })),
        safetyProof: false
      };
    } catch (error) {
      return { ...base, status: "BLOCKED", decision: null, blockedBy: ["PROBE_ERROR"], checks: [], reasons: [{ id: "probe", status: "UNVERIFIED", detail: "Check not completed: probe failed." }], error: String(error?.message || error).slice(0, 120), safetyProof: false };
    }
  }
  await Promise.all(Array.from({ length: Math.max(1, Math.min(4, concurrency)) }, worker));

  const summary = { total: assets.length, allowed: 0, allowed_with_warnings: 0, blocked: 0 };
  for (const asset of assets) {
    if (asset.status === "ALLOWED") summary.allowed++;
    else if (asset.status === "ALLOWED_WITH_WARNINGS") summary.allowed_with_warnings++;
    else summary.blocked++;
  }
  return {
    mode: "READ_ONLY",
    walletConnected: false,
    signingPerformed: false,
    broadcastPerformed: false,
    status: assets.length ? "COMPLETE" : "EMPTY",
    generatedAt,
    chainId: 8453,
    probeUsdc: String(probeUsdc),
    directoryCheckedAt: listing?.checked_at ?? null,
    requestedSymbolsNotInDirectory: missing,
    assets,
    summary,
    notes: [
      "READY means every gate check passed at probe time only; it is not a safety proof (Settler inner actions are not fully decoded).",
      "Liquidity is evaluated by the central gate and the 0x quote; no value is estimated here.",
      "Symbols absent from the Coinbase directory are reported, never resolved elsewhere."
    ]
  };
}

export function renderStockReadinessMarkdown(report) {
  const lines = [`# Stock readiness (${report.generatedAt})`, "", `Status: ${report.status}` + (report.reason ? ` — ${report.reason}` : "")];
  if (report.summary) lines.push(`Allowed ${report.summary.allowed} · Allowed with warnings ${report.summary.allowed_with_warnings} · Blocked ${report.summary.blocked} · Unverified ${report.summary.unverified} of ${report.summary.total}`);
  if (report.requestedSymbolsNotInDirectory?.length) lines.push("Not in Coinbase directory: " + report.requestedSymbolsNotInDirectory.join(", "));
  lines.push("", "| Symbol | Address | Status | Reasons |", "|---|---|---|---|");
  for (const a of report.assets) lines.push(`| ${a.symbol} | ${a.address} | ${a.status} | ${(a.reasons || []).map(r => r.id + ": " + r.status).join(", ") || "—"} |`);
  lines.push("", ...(report.notes || []).map(n => "- " + n));
  return lines.join("\n") + "\n";
}
