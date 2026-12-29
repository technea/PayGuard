/**
 * @module mcp/stockshield-tools
 * @section StockShield MCP tools (read-only adapter)
 *
 * A thin adapter over services that already exist:
 *   - the StockShield backend, reached ONLY through proxyStockShieldRequest
 *     (same X-API-Key handling, timeouts and strict response validators the
 *     website uses; the key is read from the environment and never returned);
 *   - the deterministic trade calculator in public/assets/js/calculators-core.js;
 *   - the existing StockShield hourly OHLCV history service, consumed by a
 *     separate pure quantitative-risk module.
 *
 * Security and market observations are reused rather than duplicated. New
 * calculations are deterministic and identify their source data, assumptions
 * and sample limits. Missing evidence is never treated as zero, clean or safe.
 * Nothing here signs, approves, swaps or transfers.
 */
import { buildWalletHandoff } from "../stockshield-wallet-handoff.mjs";
import { getBuyStatus } from "../stockshield-buy-status.mjs";
import { proxyStockShieldRequest } from "../stockshield-proxy.mjs";
import { prepareStockBuyQuote } from "../stockshield-buy-preparation.mjs";
import { prepareStockSellQuote } from "../stockshield-sell-preparation.mjs";
import { getStockShieldFeatureFlags } from "../stockshield-feature-flags.mjs";
import { createCoinbaseOnrampService } from "../coinbase-onramp.mjs";
import { calculateTrade } from "../../public/assets/js/calculators-core.js";
import { getStockShieldHistory, StockShieldHistoryError } from "../stockshield-history.mjs";
import { analyzeHistoricalStockRisk, analyzeHistoricalStockPortfolioRisk } from "./stockshield-quantitative-risk.mjs";
import { interpretResult } from "./stockshield-interpret.mjs";
import { currentClientIp, currentSessionWallet } from "./request-context.mjs";
import { calculatePreTransactionSafety, decidePreTransaction } from "./pre-transaction-calculator.mjs";
import { inspectZeroExPrice, parseDecimalAmount } from "../zeroex-swap.mjs";
import { ZEROEX_ALLOWANCE_HOLDER_BASE } from "../zeroex-decoder.mjs";
import { checkTokenSecurity } from "../token-security.mjs";
import {
  OFFICIAL_BASE_TOKENS, formatTokenUnits, readBasePreTransactionState
} from "../wallet-token-scanner.mjs";
import { createStockTradeIntent } from "../stockshield-intent-store.mjs";
import { formatMcpLiquidityResponse, inferVerificationStatus, resolveStockLiquidity } from "../liquidity-aggregator.mjs";
import { withDexLiquidity } from "../dex-liquidity-directory.mjs";

const ADDRESS_RE = /^0x[a-fA-F0-9]{40}$/;
const CONTRACT_AUDIT_STATUSES = new Set(["CONTRACT_SECURITY_RISK", "CONTRACT_SECURITY_CAUTION", "NO_CONTRACT_RISK_SIGNAL_DETECTED", "UNVERIFIED"]);
const SOURCE = "PayGuard StockShield backend";

export const CALCULATOR_DEFAULTS = Object.freeze({
  buyFeePct: 0,
  sellFeePct: 0,
  buySlippagePct: 0,
  sellSlippagePct: 0,
  concentrationLimitPct: 20,
  minimumRiskReward: 1.5
});

const ADDRESS_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["address"],
  properties: { address: { type: "string", pattern: "^0x[a-fA-F0-9]{40}$", description: "Full Base (chain 8453) token contract address. A ticker alone never identifies a token." } }
};

const COST_PROPERTIES = {
  buyFeePct: { type: "number", minimum: 0, maximum: 99.999, description: "Default 0 (calculator default)." },
  sellFeePct: { type: "number", minimum: 0, maximum: 99.999, description: "Default 0 (calculator default)." },
  buySlippagePct: { type: "number", minimum: 0, maximum: 99.999, description: "Your own assumption, default 0. Not an executable quote." },
  sellSlippagePct: { type: "number", minimum: 0, maximum: 99.999, description: "Your own assumption, default 0. Not an executable quote." },
  concentrationLimitPct: { type: "number", exclusiveMinimum: 0, maximum: 100, description: "Default 20 (calculator default)." },
  minimumRiskReward: { type: "number", exclusiveMinimum: 0, description: "Default 1.5 (calculator default)." }
};

const isObject = value => value !== null && typeof value === "object" && !Array.isArray(value);
const finite = value => (typeof value === "number" && Number.isFinite(value) ? value : null);

function envelope(tool, now, { status, data = null, sources = [], limitations = [], errors = [], extra = {} }) {
  if (status === "UNAVAILABLE" && errors.length === 0) {
    errors = sources.map(source => source?.error).filter(Boolean);
  }
  const warnings = Array.isArray(extra.warnings) ? extra.warnings : [];
  return {
    tool,
    status,
    interpretation: interpretResult(tool, { status, data, errors, warnings }),
    read_only: true,
    advisory_only: true,
    observed_at: now().toISOString(),
    source: SOURCE,
    sources,
    data,
    limitations,
    errors,
    decision: extra.decision,
    warnings,
    review_reasons: Array.isArray(extra.review_reasons) && extra.review_reasons.length ? extra.review_reasons : warnings,
    blocking_reasons: Array.isArray(extra.blocking_reasons) ? extra.blocking_reasons : [],
    ...extra
  };
}

/** Map one proxy call to a source record + body. Failures never carry upstream bodies. */
async function call(proxy, args, now) {
  const started = now().toISOString();
  let result;
  try {
    result = await proxy({ ...args, clientIp: currentClientIp() });
  } catch {
    result = { status: 502, body: { error: "StockShield service could not be reached. The evidence is unavailable." } };
  }
  const ok = result?.status === 200 && isObject(result.body);
  return {
    ok,
    body: ok ? result.body : null,
    source: {
      operation: args.operation,
      http_status: Number.isInteger(result?.status) ? result.status : null,
      requested_at: started,
      state: ok ? "OBSERVED" : "UNAVAILABLE",
      ...(ok ? {} : { error: typeof result?.body?.error === "string" ? result.body.error : "StockShield returned no usable response." })
    }
  };
}

export const DEFAULT_BUY_USDC = "0.01";

/** The wallet a buy is prepared for, or why none may be used. */
function resolveBuyTaker(explicit, wallet) {
  if (wallet.disconnected) return { error: "The wallet was disconnected from this session. Connect it again before buying." };
  if (explicit && wallet.address && String(explicit).toLowerCase() !== wallet.address.toLowerCase()) {
    return { error: "taker does not match the wallet connected to this session." };
  }
  return { taker: explicit || wallet.address || null };
}

/** "Review in PayGuard" for a buy: the approval page. Carries no wallet address, quote or secret. */
function approvalPageUrl(input) {
  if (!ADDRESS_RE.test(String(input.stockAddress ?? "")) || !/^\d+(\.\d{1,6})?$/.test(String(input.usdcAmount))) return null;
  return "https://pay-guard-orcin.vercel.app/stock-buy?" +
    new URLSearchParams({ stock: input.stockAddress, amount: String(input.usdcAmount) });
}

function buyReview(input) {
  const url = approvalPageUrl(input);
  return url
    ? { status: "ISSUED", label: "Review in PayGuard", url }
    : { status: "UNAVAILABLE", label: "Review in PayGuard", url: null };
}

function badAddress(tool, now) {
  return envelope(tool, now, {
    status: "INVALID_INPUT",
    errors: ["A full Base token contract address (0x + 40 hex characters) is required. A ticker or name alone is not enough."]
  });
}

const NOT_AN_EXECUTION_QUOTE = "Observed DEX/reference data is not an executable quote and says nothing about price impact for any trade size.";

// Default buy output: the decision and what failed. detail:"full" returns everything.
function compactGate(data) {
  const { securityGate, settlerRegistry, limitations, checks, ...rest } = data;
  return { ...rest, checks: (checks || []).filter(check => check.status !== "PASS") };
}

function backendTool({ name, title, description, schema, run }) {
  return { name, title, description, inputSchema: schema, run };
}

async function makeTradeReviewLink(intentCreator, direction, input, initialDecision, reviewOnly) {
  try {
    const amount = direction === "BUY" ? input?.usdcAmount : input?.stockAmount;
    const issued = await intentCreator({
      direction,
      stockAddress: input?.stockAddress,
      amount,
      walletAddress: input?.taker,
      initialDecision,
      reviewOnly: reviewOnly === true
    });
    return {
      status: "ISSUED",
      label: "Review in PayGuard",
      url: issued.url,
      expires_at: issued.expiresAt,
      ttl_seconds: issued.ttlSeconds,
      review_only: reviewOnly === true
    };
  } catch {
    return {
      status: "UNAVAILABLE",
      label: "Review in PayGuard",
      url: null,
      message: "A one-time review link could not be issued. Durable trade-intent storage may not be configured."
    };
  }
}

export function createStockShieldTools({
  proxy = proxyStockShieldRequest,
  now = () => new Date(),
  quotePreparer = prepareStockBuyQuote,
  handoffBuilder = buildWalletHandoff,
  buyStatusReader = getBuyStatus,
  sellQuotePreparer = prepareStockSellQuote,
  intentCreator = createStockTradeIntent,
  featureFlagsProvider = getStockShieldFeatureFlags,
  onrampService = createCoinbaseOnrampService(),
  priceInspector = inspectZeroExPrice,
  walletStateReader = readBasePreTransactionState,
  tokenSecurityInspector = checkTokenSecurity,
  spotPriceFetcher = symbol => fetchCoinbaseSpotPrice(symbol),
  historyFetcher = getStockShieldHistory,
  // The live list gets the same pool figures as the website; injected proxies stay offline.
  liquidityEnricher = proxy === proxyStockShieldRequest ? withDexLiquidity : async payload => payload,
  liquidityResolver = proxy === proxyStockShieldRequest ? resolveStockLiquidity : async (_address, body) => body
} = {}) {
  const defs = [
    backendTool({
      name: "search_stocks",
      title: "Search Base tokenized stocks",
      description: "Search the Coinbase tokenized-stock directory by ticker, company name or contract address. Returns the backend's own match status (MATCH_FOUND, MULTIPLE_MATCHES, NOT_FOUND). A ticker match is a lookup only; it does not verify a contract. Use for: \"is this stock on Base?\", resolving a ticker to an address before other tools.",
      schema: { type: "object", additionalProperties: false, required: ["query"], properties: { query: { type: "string", minLength: 1, maxLength: 100 } } },
      async run(input) {
        const query = typeof input?.query === "string" ? input.query.trim() : "";
        if (!query || query.length > 100) return envelope("search_stocks", now, { status: "INVALID_INPUT", errors: ["query must be 1 to 100 characters."] });
        const r = await call(proxy, { operation: "search", query }, now);
        return envelope("search_stocks", now, {
          status: r.ok ? "OK" : "UNAVAILABLE", data: r.body, sources: [r.source],
          limitations: ["A directory match identifies a registry record only. Confirm the contract with verify_stock_contract."]
        });
      }
    }),
    backendTool({
      name: "get_stock_details",
      title: "Official identity and contract reference",
      description: "Issuer/identity evidence for a Base token address from the existing authenticity check (registry match, symbol/name consistency). The backend status is returned unchanged; UNVERIFIED stays UNVERIFIED. Use for: \"who issues this token / is it the official one?\" (pair with verify_stock_contract for a security answer).",
      schema: ADDRESS_SCHEMA,
      async run(input) {
        if (!ADDRESS_RE.test(String(input?.address ?? ""))) return badAddress("get_stock_details", now);
        const r = await call(proxy, { operation: "authenticity", address: input.address }, now);
        return envelope("get_stock_details", now, { status: r.ok ? "OK" : "UNAVAILABLE", data: r.body, sources: [r.source] });
      }
    }),
    backendTool({
      name: "get_stock_price",
      title: "Latest observed Base DEX price",
      description: "The latest indexed Base DEX market observation for a token (price, 24h change/volume and liquidity context where the provider returned them). Not a Chainlink NAV, not an executable quote. Missing fields stay missing. Use for: \"what is the price?\".",
      schema: ADDRESS_SCHEMA,
      async run(input) {
        if (!ADDRESS_RE.test(String(input?.address ?? ""))) return badAddress("get_stock_price", now);
        const r = await call(proxy, { operation: "market", address: input.address }, now);
        return envelope("get_stock_price", now, {
          status: r.ok ? "OK" : "UNAVAILABLE", data: r.body, sources: [r.source],
          limitations: [NOT_AN_EXECUTION_QUOTE, "Compare data.checked_at or the provider timestamps to judge freshness; a missing price means the provider returned none, not zero."]
        });
      }
    }),
    backendTool({
      name: "get_stock_liquidity",
      title: "Pool liquidity assessment",
      description: "Returns Base tokenized-stock liquidity from factory- and reserve-verified Aerodrome Classic/Slipstream or Uniswap v3 pools when available. DexScreener and CoinMarketCap are provider observations and candidate discovery backups; BStocks pool addresses are candidate hints only and count only after Base factory verification. Normal requests return only amount, currency, source and verification_status. Set includePoolBreakdown=true for pool evidence, reserves, exclusions and timestamps. When no valid source provides a reliable figure, returns UNKNOWN (amount null), never zero. Use for: \"is there enough liquidity?\".",
      schema: {
        type: "object",
        additionalProperties: false,
        required: ["address"],
        properties: {
          address: ADDRESS_SCHEMA.properties.address,
          includePoolBreakdown: {
            type: "boolean",
            default: false,
            description: "Default false. When true, return pool addresses, reserves, exclusions, and full pool breakdowns."
          }
        }
      },
      async run(input) {
        if (!ADDRESS_RE.test(String(input?.address ?? ""))) return badAddress("get_stock_liquidity", now);
        const includePoolBreakdown = input?.includePoolBreakdown === true;
        const r = await call(proxy, { operation: "liquidity", address: input.address }, now);
        let body = r.ok ? r.body : null;
        try { body = await liquidityResolver(input.address, body); } catch { /* keep the backend's answer */ }
        const liquidityData = body?.liquidity && typeof body.liquidity === "object" ? body.liquidity : body?.data?.liquidity && typeof body.data.liquidity === "object" ? body.data.liquidity : body;
        const data = formatMcpLiquidityResponse(liquidityData, { includePoolBreakdown });
        return envelope("get_stock_liquidity", now, {
          status: r.ok || data.amount !== null ? "OK" : "UNAVAILABLE",
          data,
          sources: [r.source],
          limitations: [NOT_AN_EXECUTION_QUOTE, "Price impact is not inferred from aggregate liquidity."]
        });
      }
    }),
    backendTool({
      name: "get_stock_market_overview",
      title: "Base tokenized stock market overview",
      description: "Directory-wide market observations from the existing discovery snapshot. Returns coverage counts and one page of short rows (symbol, address, price, liquidity, source, verification status) ordered by provider-reported liquidity; rows with none come last, never as zero. To read the whole directory, call again with offset set to next_offset until it is null. Use for: market-wide questions, not for one token.",
      schema: { type: "object", additionalProperties: false, properties: { limit: { type: "integer", minimum: 1, maximum: 100, default: 20 }, offset: { type: "integer", minimum: 0, default: 0 } } },
      async run(input) {
        const limit = Number.isInteger(input?.limit) ? Math.min(Math.max(input.limit, 1), 100) : 20;
        const offset = Number.isInteger(input?.offset) ? Math.max(input.offset, 0) : 0;
        const r = await call(proxy, { operation: "discovery" }, now);
        if (!r.ok) return envelope("get_stock_market_overview", now, { status: "UNAVAILABLE", sources: [r.source], errors: [r.source.error] });
        let body = r.body;
        try { body = await liquidityEnricher(r.body); } catch { /* keep the backend's own figures */ }
        const stocks = Array.isArray(body.stocks) ? body.stocks : [];
        const page = ({ s, liq }) => ({
          symbol: s?.symbol ?? null,
          contract_address: s?.contract_address ?? null,
          price_usd: finite(s?.market?.price_usd),
          liquidity_usd: liq,
          source: liq === null ? null : s?.market?.liquidity?.source ?? null,
          verification_status: liq === null ? "UNKNOWN" : inferVerificationStatus(s.market.liquidity)
        });
        const liquidityOf = s => finite(s?.market?.liquidity?.reported_total_liquidity_usd);
        const ordered = stocks.map((s, i) => ({ s, i, liq: liquidityOf(s) }))
          .sort((a, b) => (b.liq ?? -1) - (a.liq ?? -1) || a.i - b.i);
        return envelope("get_stock_market_overview", now, {
          status: r.body.status === "AVAILABLE" || r.body.status === "REFERENCE_DATA_AVAILABLE" ? "OK" : "PARTIAL",
          sources: [r.source],
          data: {
            directory_status: r.body.status,
            directory_total: stocks.length,
            with_price: stocks.filter(s => finite(s?.market?.price_usd) !== null).length,
            with_reported_liquidity: ordered.filter(o => o.liq !== null).length,
            offset,
            returned: ordered.slice(offset, offset + limit).length,
            next_offset: offset + limit < ordered.length ? offset + limit : null,
            rows: ordered.slice(offset, offset + limit).map(page)
          },
          limitations: ["Counts are of provider responses. Unavailable does not mean zero.", NOT_AN_EXECUTION_QUOTE]
        });
      }
    }),
    backendTool({
      name: "compare_stock_markets",
      title: "Compare observed markets side by side",
      description: "Compare 2 to 5 tokens. Each entry is a full Base address or a ticker/name that resolves to exactly one directory match; ambiguous or unknown entries are reported as unresolved, never guessed. Values come from the existing market observation and are shown side by side; missing values stay null. Use for: \"compare NVDAc and AAPLc\".",
      schema: { type: "object", additionalProperties: false, required: ["tokens"], properties: { tokens: { type: "array", minItems: 2, maxItems: 5, items: { type: "string", minLength: 1, maxLength: 100 } } } },
      async run(input) {
        const tokens = Array.isArray(input?.tokens) ? input.tokens.map(t => String(t ?? "").trim()) : [];
        if (tokens.length < 2 || tokens.length > 5 || tokens.some(t => !t || t.length > 100)) {
          return envelope("compare_stock_markets", now, { status: "INVALID_INPUT", errors: ["tokens must contain 2 to 5 non-empty entries (address, ticker or name)."] });
        }
        const sources = [];
        const rows = await Promise.all(tokens.map(async requested => {
          let address = ADDRESS_RE.test(requested) ? requested : null;
          let identity = null;
          if (!address) {
            const s = await call(proxy, { operation: "search", query: requested }, now);
            sources.push(s.source);
            const matches = Array.isArray(s.body?.matches) ? s.body.matches : [];
            if (s.ok && s.body.status === "MATCH_FOUND" && matches.length === 1 && ADDRESS_RE.test(String(matches[0]?.contract_address ?? ""))) {
              address = matches[0].contract_address;
              identity = { symbol: matches[0].symbol ?? null, name: matches[0].name ?? null };
            } else {
              return { requested, resolved: false, reason: !s.ok ? "SEARCH_UNAVAILABLE" : s.body.status === "MULTIPLE_MATCHES" ? "AMBIGUOUS_MATCH" : "NOT_FOUND",
                candidates: s.ok ? matches.slice(0, 5).map(m => ({ symbol: m?.symbol ?? null, name: m?.name ?? null, contract_address: m?.contract_address ?? null })) : [] };
            }
          }
          const m = await call(proxy, { operation: "market", address }, now);
          sources.push(m.source);
          const market = m.body;
          return {
            requested, resolved: true, address, ...(identity ? { identity } : {}),
            market_state: m.ok ? "OBSERVED" : "UNAVAILABLE",
            price_usd: finite(market?.price_usd),
            price_change_24h_pct: finite(market?.price_change_24h_pct),
            volume_24h_usd: finite(market?.volume_24h_usd),
            liquidity_reported_usd: finite(market?.liquidity?.reported_total_liquidity_usd),
            market_status: market?.status ?? null,
            market_source: market?.price_source ?? null,
            market_checked_at: market?.checked_at ?? null
          };
        }));
        const resolved = rows.filter(r => r.resolved);
        return envelope("compare_stock_markets", now, {
          status: resolved.length === rows.length && resolved.every(r => r.market_state === "OBSERVED") ? "OK" : "PARTIAL",
          sources,
          data: { rows },
          limitations: ["Null means the provider returned no value for that field; it is not zero and is not estimated.", NOT_AN_EXECUTION_QUOTE]
        });
      }
    }),
    backendTool({
      name: "verify_stock_contract",
      title: "Contract identity and security evidence",
      description: "Combines the existing issuer/identity check with the existing contract audit for one Base address. Each status is returned as the backend reported it. Only the identity check's own VERIFIED status means the registry matched; an unavailable audit is UNVERIFIED, never clean. Use for: \"is this the official contract?\" and, with get_stock_risk_report, \"is it risky?\".",
      schema: ADDRESS_SCHEMA,
      async run(input) {
        if (!ADDRESS_RE.test(String(input?.address ?? ""))) return badAddress("verify_stock_contract", now);
        const [identity, audit] = await Promise.all([
          call(proxy, { operation: "authenticity", address: input.address }, now),
          call(proxy, { operation: "contractSecurity", address: input.address }, now)
        ]);
        return envelope("verify_stock_contract", now, {
          status: identity.ok && audit.ok ? "OK" : "PARTIAL",
          sources: [identity.source, audit.source],
          data: {
            identity_status: identity.body?.status ?? "NOT_CHECKED",
            contract_audit_status: audit.body?.status ?? "NOT_CHECKED",
            identity,
            contract_audit: audit.ok ? audit.body : null
          },
          limitations: ["Never infer authenticity from a ticker. Results are observations, not an audit."]
        });
      }
    }),
    backendTool({
      name: "get_stock_nav",
      title: "Chainlink NAV / issuer reference",
      description: "The existing NAV/reference comparison for a Base token: the issuer's Chainlink-based reference price versus the observed Base DEX price, with the backend's own staleness and status. The NAV is a reference, never an executable price. Use for: \"what is the issuer/NAV reference?\" and NAV-versus-DEX gaps.",
      schema: ADDRESS_SCHEMA,
      async run(input) {
        if (!ADDRESS_RE.test(String(input?.address ?? ""))) return badAddress("get_stock_nav", now);
        const r = await call(proxy, { operation: "nav", address: input.address }, now);
        return envelope("get_stock_nav", now, {
          status: r.ok ? "OK" : "UNAVAILABLE", data: r.body, sources: [r.source],
          limitations: ["A NAV/reference price is not an executable market price.", "Check the reference timestamp in data; stale or missing NAV is reported by the backend, not filled in."]
        });
      }
    }),
    backendTool({
      name: "get_stock_risk_report",
      title: "Consolidated StockShield inspection",
      description: "The existing one-call StockShield inspection for a Base address: identity, NAV/oracle, liquidity, manipulation signals and contract findings with an overall status. UNVERIFIED and NOT_CHECKED are preserved; missing evidence is never clean. Use for: \"is this risky?\" and complete assessments.",
      schema: ADDRESS_SCHEMA,
      async run(input) {
        if (!ADDRESS_RE.test(String(input?.address ?? ""))) return badAddress("get_stock_risk_report", now);
        const r = await call(proxy, { operation: "inspect", address: input.address }, now);
        return envelope("get_stock_risk_report", now, {
          status: r.ok ? "OK" : "UNAVAILABLE", data: r.body, sources: [r.source],
          limitations: ["Results are observations, not an audit or investment advice."]
        });
      }
    }),
    backendTool({
      name: "analyze_stock_quantitative_risk",
      title: "Historical StockShield quantitative risk",
      description: "Analyze real hourly Base/USDC pool OHLCV for a Coinbase tokenized-stock symbol. Returns historical realized volatility, drawdown, ATR and sample-qualified one-hour VaR/CVaR, plus NAV premium/discount when fresh NAV is available. Uses the existing StockShield history service; no prices are fabricated. This is historical risk analysis, not a forecast or trade recommendation.",
      schema: {
        type: "object",
        additionalProperties: false,
        required: ["symbol"],
        properties: {
          symbol: { type: "string", pattern: "^[A-Za-z0-9.-]{1,16}$", description: "Coinbase tokenized-stock ticker, for example NVDAc. Must be present in the Coinbase tokenized-stock directory." }
        }
      },
      async run(input) {
        const symbol = typeof input?.symbol === "string" ? input.symbol.trim() : "";
        if (!/^[A-Za-z0-9.-]{1,16}$/.test(symbol)) {
          return envelope("analyze_stock_quantitative_risk", now, {
            status: "INVALID_INPUT",
            errors: ["symbol must be a valid Coinbase tokenized-stock ticker (1 to 16 letters, digits, dot or hyphen)."]
          });
        }
        let history;
        try {
          history = await historyFetcher({ symbol });
        } catch (error) {
          const unavailableMessage = error instanceof StockShieldHistoryError
            ? error.message
            : "StockShield hourly market history is unavailable.";
          return envelope("analyze_stock_quantitative_risk", now, {
            status: "UNAVAILABLE",
            errors: [unavailableMessage],
            sources: [{ operation: "stockshield_hourly_ohlcv", state: "UNAVAILABLE", provider: "GeckoTerminal Base pool OHLCV" }],
            limitations: ["No historical risk conclusion is produced when the market-history provider fails."]
          });
        }
        const data = analyzeHistoricalStockRisk(history);
        const hasRealHistory = data.status === "AVAILABLE";
        return envelope("analyze_stock_quantitative_risk", now, {
          status: hasRealHistory ? "OK" : "PARTIAL",
          data,
          sources: [{
            operation: "stockshield_hourly_ohlcv",
            state: hasRealHistory ? "OBSERVED" : "NO_REAL_DATA",
            provider: data.history_source ?? "GeckoTerminal Base pool OHLCV",
            checked_at: data.checked_at ?? null,
            contract_address: data.contract_address ?? null
          }],
          limitations: data.limitations ?? ["No real hourly OHLCV history was available; statistical risk metrics were not calculated."]
        });
      }
    }),
    backendTool({
      name: "analyze_stock_portfolio_risk",
      title: "Historical StockShield portfolio risk",
      description: "Calculate historical portfolio volatility, covariance, correlation, concentration and per-position risk contributions for a long-only Coinbase tokenized-stock portfolio. Supply account equity and each position's current USD market value. PayGuard resolves each ticker through the Coinbase stock directory and reuses real hourly Base/USDC OHLCV history. All positions need at least 400 timestamp-aligned consecutive hourly returns for complete covariance and 95% VaR/CVaR. This is a constant-weight historical model, not wallet reconciliation or a forecast.",
      schema: {
        type: "object",
        additionalProperties: false,
        required: ["equityUsd", "positions"],
        properties: {
          equityUsd: { type: "number", exclusiveMinimum: 0, description: "Total account equity in USD. This is caller-supplied and is the denominator for position weights." },
          positions: {
            type: "array",
            minItems: 2,
            maxItems: 6,
            items: {
              type: "object",
              additionalProperties: false,
              required: ["symbol", "marketValueUsd"],
              properties: {
                symbol: { type: "string", pattern: "^[A-Za-z0-9.-]{1,16}$", description: "Coinbase tokenized-stock ticker, for example AAPLc." },
                marketValueUsd: { type: "number", exclusiveMinimum: 0, description: "Current USD market value of this holding, supplied by the caller." }
              }
            }
          }
        }
      },
      async run(input) {
        const errors = [];
        const equityUsd = input?.equityUsd;
        const rawPositions = input?.positions;
        if (typeof equityUsd !== "number" || !Number.isFinite(equityUsd) || equityUsd <= 0) {
          errors.push("equityUsd must be a finite USD amount greater than zero.");
        }
        if (!Array.isArray(rawPositions) || rawPositions.length < 2 || rawPositions.length > 6) {
          errors.push("Provide between 2 and 6 portfolio positions.");
        }
        const positions = Array.isArray(rawPositions) ? rawPositions.map((item, index) => {
          const symbol = typeof item?.symbol === "string" ? item.symbol.trim() : "";
          const marketValueUsd = item?.marketValueUsd;
          if (!/^[A-Za-z0-9.-]{1,16}$/.test(symbol)) errors.push(`positions[${index}].symbol must be a valid Coinbase tokenized-stock ticker.`);
          if (typeof marketValueUsd !== "number" || !Number.isFinite(marketValueUsd) || marketValueUsd <= 0) {
            errors.push(`positions[${index}].marketValueUsd must be a finite amount greater than zero.`);
          }
          return { symbol, marketValueUsd };
        }) : [];
        const uniqueSymbols = positions.map(item => item.symbol.toUpperCase());
        if (new Set(uniqueSymbols).size !== uniqueSymbols.length) errors.push("Each stock ticker may appear only once in a portfolio request.");
        const totalMarketValue = positions.reduce((sum, item) => sum + (Number.isFinite(item.marketValueUsd) && item.marketValueUsd > 0 ? item.marketValueUsd : 0), 0);
        if (Number.isFinite(equityUsd) && equityUsd > 0 && totalMarketValue > equityUsd + Math.max(1e-8, equityUsd * 1e-9)) {
          errors.push("Total long-position market value cannot exceed equity; leveraged and short portfolios are not supported by this calculator.");
        }
        if (errors.length) return envelope("analyze_stock_portfolio_risk", now, { status: "INVALID_INPUT", errors });

        const histories = new Array(positions.length);
        let nextIndex = 0;
        const worker = async () => {
          while (true) {
            const index = nextIndex;
            nextIndex += 1;
            if (index >= positions.length) return;
            try {
              histories[index] = await historyFetcher({ symbol: positions[index].symbol });
            } catch (error) {
              histories[index] = {
                status: "UNAVAILABLE",
                symbol: positions[index].symbol,
                reason: error instanceof StockShieldHistoryError
                  ? error.message
                  : "StockShield hourly market history is unavailable."
              };
            }
          }
        };
        await Promise.all(Array.from({ length: Math.min(2, positions.length) }, () => worker()));
        const data = analyzeHistoricalStockPortfolioRisk({
          equityUsd,
          positions: positions.map((position, index) => ({ ...position, history: histories[index] }))
        });
        const hasCompleteRisk = data.status === "AVAILABLE";
        return envelope("analyze_stock_portfolio_risk", now, {
          status: hasCompleteRisk ? "OK" : "PARTIAL",
          data,
          sources: histories.map(history => ({
            operation: "stockshield_hourly_ohlcv",
            state: history?.status === "AVAILABLE" ? "OBSERVED" : history?.status ?? "UNAVAILABLE",
            provider: history?.source ?? "GeckoTerminal Base pool OHLCV",
            symbol: history?.symbol ?? null,
            checked_at: history?.checked_at ?? null,
            contract_address: history?.contract_address ?? null
          })),
          limitations: [
            "Position market values and total equity are caller-supplied; PayGuard does not fetch or reconcile wallet holdings.",
            "Portfolio statistics use current weights held constant over timestamp-aligned historical hourly returns; cash is assumed to have zero return.",
            "Complete covariance and portfolio VaR/CVaR are withheld if any position lacks sufficient aligned history.",
            "Historical Base DEX-pool correlations can change and are not forecasts."
          ]
        });
      }
    }),
    backendTool({
      name: "calculate_stock_position_with_atr",
      title: "ATR-based StockShield position sizing",
      description: "Calculate a risk-budgeted long position using a stop level derived from real historical Base/USDC hourly ATR. PayGuard resolves the ticker through Coinbase and reuses StockShield's existing OHLCV history, then delegates all stop-risk, gap-stress and optional equity/notional/cash caps to the existing calculate_position engine. The entry price, ATR multiple, risk budget and optional caps are explicit inputs. This estimates a stop level; it does not place a stop order or guarantee exit execution.",
      schema: {
        type: "object",
        additionalProperties: false,
        required: ["symbol", "entryPrice", "atrMultiplier"],
        properties: {
          symbol: { type: "string", pattern: "^[A-Za-z0-9.-]{1,16}$", description: "Coinbase tokenized-stock ticker, for example NVDAc." },
          equity: { type: "number", exclusiveMinimum: 0, description: "Account equity in USD. Required when riskPct is used or when the equity exposure cap is supplied." },
          riskPct: { type: "number", exclusiveMinimum: 0, maximum: 100, description: "Risk budget as a percentage of account equity. Supply this or fixedRisk." },
          fixedRisk: { type: "number", exclusiveMinimum: 0, description: "Fixed USD risk budget instead of riskPct." },
          entryPrice: { type: "number", exclusiveMinimum: 0, description: "Caller-supplied assumed entry price in USD. ATR is sourced from the Base DEX pool history." },
          atrMultiplier: { type: "number", exclusiveMinimum: 0, maximum: 10, description: "Positive multiplier applied to the 14-hour ATR to calculate the illustrative stop distance." },
          currentPrice: { type: "number", exclusiveMinimum: 0, description: "Optional caller-supplied current price for the calculator's exposure and P&L context; otherwise entryPrice is used." },
          adverseExitGapPct: { type: "number", minimum: 0, exclusiveMaximum: 100, description: "Optional caller-defined percentage below the ATR-derived stop for a gap-through-stop stress scenario; not a forecast." },
          maxPositionPctOfEquity: { type: "number", exclusiveMinimum: 0, maximum: 100, description: "Optional maximum position market value as a percentage of equity." },
          maxPositionNotionalUsd: { type: "number", exclusiveMinimum: 0, description: "Optional maximum gross entry notional in USD." },
          availableCapitalUsd: { type: "number", exclusiveMinimum: 0, description: "Optional purchase capital available in USD, including configured buy costs in the affordability cap." },
          ...COST_PROPERTIES
        }
      },
      async run(input) {
        const symbol = typeof input?.symbol === "string" ? input.symbol.trim() : "";
        if (!/^[A-Za-z0-9.-]{1,16}$/.test(symbol)) {
          return envelope("calculate_stock_position_with_atr", now, {
            status: "INVALID_INPUT",
            errors: ["symbol must be a valid Coinbase tokenized-stock ticker."]
          });
        }
        if (typeof input?.entryPrice !== "number" || !Number.isFinite(input.entryPrice) || input.entryPrice <= 0) {
          return envelope("calculate_stock_position_with_atr", now, {
            status: "INVALID_INPUT",
            errors: ["entryPrice must be a finite USD amount greater than zero."]
          });
        }
        if (typeof input?.atrMultiplier !== "number" || !Number.isFinite(input.atrMultiplier) || input.atrMultiplier <= 0 || input.atrMultiplier > 10) {
          return envelope("calculate_stock_position_with_atr", now, {
            status: "INVALID_INPUT",
            errors: ["atrMultiplier must be greater than zero and no more than 10."]
          });
        }
        if ((input?.riskPct === undefined) === (input?.fixedRisk === undefined)) {
          return envelope("calculate_stock_position_with_atr", now, {
            status: "INVALID_INPUT",
            errors: ["Provide exactly one risk budget: riskPct or fixedRisk."]
          });
        }
        let history;
        try {
          history = await historyFetcher({ symbol });
        } catch (error) {
          const message = error instanceof StockShieldHistoryError
            ? error.message
            : "StockShield hourly market history is unavailable.";
          return envelope("calculate_stock_position_with_atr", now, {
            status: "UNAVAILABLE",
            errors: [message],
            sources: [{ operation: "stockshield_hourly_ohlcv", state: "UNAVAILABLE", provider: "GeckoTerminal Base pool OHLCV" }],
            limitations: ["No ATR-based position size is calculated without the existing real hourly market-history service."]
          });
        }
        const risk = analyzeHistoricalStockRisk(history);
        const month = risk?.period_metrics?.["1m"] ?? {};
        const atrUsd = month.atr_14_usd;
        const atrSampleCount = month.atr_sample_count;
        if (history?.status !== "AVAILABLE" || !(Number.isFinite(atrUsd) && atrUsd > 0) || atrSampleCount !== 14) {
          return envelope("calculate_stock_position_with_atr", now, {
            status: "PARTIAL",
            data: {
              symbol: risk?.symbol ?? symbol,
              history_status: risk?.status ?? "UNAVAILABLE",
              atr_14_usd: Number.isFinite(atrUsd) ? atrUsd : null,
              atr_sample_count: Number.isFinite(atrSampleCount) ? atrSampleCount : null,
              latest_base_pool_close_usd: month.latest_close_usd ?? null,
              reason: risk?.reason ?? "Fourteen consecutive hourly ranges are required for an ATR-based stop."
            },
            sources: [{
              operation: "stockshield_hourly_ohlcv",
              state: history?.status === "AVAILABLE" ? "OBSERVED_BUT_ATR_INSUFFICIENT" : history?.status ?? "UNAVAILABLE",
              provider: history?.source ?? "GeckoTerminal Base pool OHLCV",
              checked_at: history?.checked_at ?? null,
              contract_address: history?.contract_address ?? null
            }],
            limitations: ["ATR-based sizing is withheld when there is no real history or fewer than 14 consecutive hourly ranges. Missing data is never converted to zero."]
          });
        }
        const stopDistanceUsd = atrUsd * input.atrMultiplier;
        const atrStopPrice = input.entryPrice - stopDistanceUsd;
        if (!(Number.isFinite(atrStopPrice) && atrStopPrice > 0 && atrStopPrice < input.entryPrice)) {
          return envelope("calculate_stock_position_with_atr", now, {
            status: "INVALID_INPUT",
            errors: ["The selected ATR multiplier produces a non-positive stop price. Reduce the multiplier or review the entry price."]
          });
        }

        const positionTool = calculatorTools(now).find(tool => tool.name === "calculate_position");
        if (!positionTool) {
          return envelope("calculate_stock_position_with_atr", now, {
            status: "UNAVAILABLE",
            errors: ["The existing position-sizing calculator is unavailable."]
          });
        }
        const sizing = await positionTool.run({
          ...input,
          stopLoss: atrStopPrice,
          currentPrice: input.currentPrice ?? input.entryPrice
        });
        if (sizing?.status !== "OK") {
          return envelope("calculate_stock_position_with_atr", now, {
            status: sizing?.status ?? "UNAVAILABLE",
            data: sizing?.data ?? null,
            errors: sizing?.errors ?? [],
            sources: sizing?.sources ?? [],
            limitations: sizing?.limitations ?? [],
            extra: { warnings: sizing?.warnings ?? [], assumptions: sizing?.assumptions ?? {} }
          });
        }

        const latestClose = Number.isFinite(month.latest_close_usd) ? month.latest_close_usd : null;
        const entryDeviationPct = latestClose !== null && latestClose > 0
          ? (input.entryPrice / latestClose - 1) * 100
          : null;
        const data = {
          ...sizing.data,
          atr_stop: {
            symbol: risk.symbol ?? symbol,
            atr_14_usd: atrUsd,
            atr_14_pct_of_latest_close: month.atr_14_pct ?? null,
            atr_sample_count: atrSampleCount,
            atr_multiplier: input.atrMultiplier,
            entry_price_usd: input.entryPrice,
            stop_distance_usd: stopDistanceUsd,
            stop_price_usd: atrStopPrice,
            latest_base_pool_close_usd: latestClose,
            entry_price_vs_latest_base_close_pct: entryDeviationPct,
            history_source: risk.history_source ?? history.source ?? "GeckoTerminal Base pool OHLCV",
            history_checked_at: risk.checked_at ?? history.checked_at ?? null
          },
          sizing_method: "existing calculate_position engine using an ATR-derived stop; all optional caps remain separate hard constraints"
        };
        const extraWarnings = [...(sizing.warnings ?? [])];
        if (entryDeviationPct !== null && Math.abs(entryDeviationPct) > 5) {
          extraWarnings.push({
            code: "ENTRY_PRICE_DIFFERS_FROM_HISTORY",
            message: "The caller-supplied entry price differs from the latest Base-pool hourly close by more than 5%; review the ATR reference and entry assumption."
          });
        }
        return envelope("calculate_stock_position_with_atr", now, {
          status: "OK",
          data,
          sources: [
            ...(sizing.sources ?? []),
            {
              operation: "stockshield_hourly_ohlcv",
              state: "OBSERVED",
              provider: risk.history_source ?? history.source ?? "GeckoTerminal Base pool OHLCV",
              checked_at: risk.checked_at ?? history.checked_at ?? null,
              contract_address: risk.contract_address ?? history.contract_address ?? null
            }
          ],
          limitations: [
            "The stop price is an illustrative ATR-based calculation, not a stop order or guarantee of execution.",
            "ATR is calculated from Base DEX pool hourly observations, not official underlying-stock exchange prices.",
            "The entry price and risk budget are caller-supplied. Market impact, executable exit depth and stop non-fill are not modeled.",
            "The central StockShield security gate, live quote, liquidity and balance checks remain separate and mandatory before any transaction decision."
          ],
          extra: {
            warnings: extraWarnings,
            assumptions: sizing.assumptions ?? {}
          }
        });
      }
    }),
    backendTool({
      name: "calculate_stock_position_with_historical_risk",
      title: "Historical VaR/CVaR-based StockShield position sizing",
      description: "Calculate a long position from a selected historical Base-pool loss horizon. PayGuard resolves a Coinbase tokenized-stock ticker, loads the existing real hourly Base/USDC history, selects the requested 1h/6h/24h/7d empirical VaR or CVaR threshold, converts that observed loss percentage into an illustrative stop distance, and delegates stop-risk sizing plus optional gap/equity/notional/cash caps to the existing calculate_position engine. Defaults to 95% CVaR. This is historical sizing evidence, not a forecast, stop order, execution guarantee or investment recommendation.",
      schema: {
        type: "object",
        additionalProperties: false,
        required: ["symbol", "entryPrice", "horizon"],
        properties: {
          symbol: { type: "string", pattern: "^[A-Za-z0-9.-]{1,16}$", description: "Coinbase tokenized-stock ticker, for example NVDAc." },
          entryPrice: { type: "number", exclusiveMinimum: 0, description: "Caller-supplied assumed entry price in USD." },
          horizon: { type: "string", enum: ["1h", "6h", "24h", "7d"], description: "Historical loss window. Multi-hour windows are rolling and overlapping." },
          confidenceLevel: { type: "integer", enum: [95, 99], default: 95, description: "Historical confidence level. 99% usually remains unavailable with approximately 30 days of hourly history." },
          riskMeasure: { type: "string", enum: ["VAR", "CVAR"], default: "CVAR", description: "Use VAR (loss quantile) or CVAR (average loss in the worst tail). Defaults to the more conservative CVAR / Expected Shortfall." },
          equity: { type: "number", exclusiveMinimum: 0, description: "Account equity in USD. Required with riskPct and for the equity exposure cap." },
          riskPct: { type: "number", exclusiveMinimum: 0, maximum: 100, description: "Risk budget as a percentage of equity; supply this or fixedRisk." },
          fixedRisk: { type: "number", exclusiveMinimum: 0, description: "Fixed USD risk budget instead of riskPct." },
          currentPrice: { type: "number", exclusiveMinimum: 0, description: "Optional caller-supplied current price for exposure context; otherwise entryPrice is used." },
          adverseExitGapPct: { type: "number", minimum: 0, exclusiveMaximum: 100, description: "Optional caller-defined percentage below the historical-risk-derived stop for a gap-through-stop stress scenario." },
          maxPositionPctOfEquity: { type: "number", exclusiveMinimum: 0, maximum: 100, description: "Optional maximum position market value as a percentage of equity." },
          maxPositionNotionalUsd: { type: "number", exclusiveMinimum: 0, description: "Optional maximum gross entry notional in USD." },
          availableCapitalUsd: { type: "number", exclusiveMinimum: 0, description: "Optional purchase capital available in USD, including configured buy costs in the affordability cap." },
          ...COST_PROPERTIES
        }
      },
      async run(input) {
        const symbol = typeof input?.symbol === "string" ? input.symbol.trim() : "";
        if (!/^[A-Za-z0-9.-]{1,16}$/.test(symbol)) {
          return envelope("calculate_stock_position_with_historical_risk", now, {
            status: "INVALID_INPUT",
            errors: ["symbol must be a valid Coinbase tokenized-stock ticker."]
          });
        }
        if (typeof input?.entryPrice !== "number" || !Number.isFinite(input.entryPrice) || input.entryPrice <= 0) {
          return envelope("calculate_stock_position_with_historical_risk", now, {
            status: "INVALID_INPUT",
            errors: ["entryPrice must be a finite USD amount greater than zero."]
          });
        }
        const riskPctProvided = input?.riskPct !== undefined;
        const fixedRiskProvided = input?.fixedRisk !== undefined;
        if (riskPctProvided === fixedRiskProvided) {
          return envelope("calculate_stock_position_with_historical_risk", now, {
            status: "INVALID_INPUT",
            errors: ["Provide exactly one risk budget: riskPct or fixedRisk."]
          });
        }
        if (riskPctProvided && !(typeof input?.equity === "number" && Number.isFinite(input.equity) && input.equity > 0)) {
          return envelope("calculate_stock_position_with_historical_risk", now, {
            status: "INVALID_INPUT",
            errors: ["A finite positive equity value is required when riskPct is used."]
          });
        }
        const horizon = ["1h", "6h", "24h", "7d"].includes(input?.horizon) ? input.horizon : null;
        if (!horizon) {
          return envelope("calculate_stock_position_with_historical_risk", now, {
            status: "INVALID_INPUT",
            errors: ["horizon must be one of 1h, 6h, 24h or 7d."]
          });
        }
        const confidenceLevel = input?.confidenceLevel ?? 95;
        if (![95, 99].includes(confidenceLevel)) {
          return envelope("calculate_stock_position_with_historical_risk", now, {
            status: "INVALID_INPUT",
            errors: ["confidenceLevel must be 95 or 99."]
          });
        }
        const riskMeasure = input?.riskMeasure ?? "CVAR";
        if (!["VAR", "CVAR"].includes(riskMeasure)) {
          return envelope("calculate_stock_position_with_historical_risk", now, {
            status: "INVALID_INPUT",
            errors: ["riskMeasure must be VAR or CVAR."]
          });
        }

        let history;
        try {
          history = await historyFetcher({ symbol });
        } catch (error) {
          const message = error instanceof StockShieldHistoryError
            ? error.message
            : "StockShield hourly market history is unavailable.";
          return envelope("calculate_stock_position_with_historical_risk", now, {
            status: "UNAVAILABLE",
            errors: [message],
            sources: [{ operation: "stockshield_hourly_ohlcv", state: "UNAVAILABLE", provider: "GeckoTerminal Base pool OHLCV" }],
            limitations: ["No historical-risk-based position size is calculated without real hourly market history."]
          });
        }

        const historical = analyzeHistoricalStockRisk(history);
        const selected = historical?.historical_loss_risk?.horizons?.[horizon]?.[`confidence_${confidenceLevel}`] ?? null;
        const lossPct = selected?.status === "AVAILABLE"
          ? (riskMeasure === "VAR" ? selected.var_loss_pct : selected.cvar_loss_pct)
          : null;
        const metricBase = {
          symbol: historical?.symbol ?? symbol,
          horizon,
          confidence_pct: confidenceLevel,
          risk_measure: riskMeasure,
          metric_status: selected?.status ?? "NOT_AVAILABLE",
          sample_count: selected?.sample_count ?? null,
          required_sample_count: selected?.required_sample_count ?? null,
          tail_sample_count: selected?.tail_sample_count ?? null,
          required_tail_sample_count: selected?.required_tail_sample_count ?? null,
          historical_loss_pct: Number.isFinite(lossPct) ? lossPct : null,
          latest_base_pool_close_usd: historical?.latest_base_pool_close_usd ?? null,
          history_source: historical?.history_source ?? history?.source ?? "GeckoTerminal Base pool OHLCV",
          history_checked_at: historical?.checked_at ?? history?.checked_at ?? null
        };
        if (history?.status !== "AVAILABLE" || selected?.status !== "AVAILABLE" || !Number.isFinite(lossPct)) {
          const reason = selected?.status === "INSUFFICIENT_DATA" || selected?.status === "INSUFFICIENT_TAIL_SAMPLES"
            ? `The selected ${horizon} ${confidenceLevel}% ${riskMeasure} statistic is ${selected.status.toLowerCase().replaceAll("_", " ")}.`
            : historical?.reason ?? "The selected historical loss statistic is unavailable.";
          return envelope("calculate_stock_position_with_historical_risk", now, {
            status: "PARTIAL",
            data: { historical_risk_sizing: { ...metricBase, reason } },
            sources: [{
              operation: "stockshield_hourly_ohlcv",
              state: history?.status === "AVAILABLE" ? "OBSERVED_BUT_RISK_SAMPLE_INSUFFICIENT" : history?.status ?? "UNAVAILABLE",
              provider: metricBase.history_source,
              checked_at: metricBase.history_checked_at,
              contract_address: historical?.contract_address ?? history?.contract_address ?? null
            }],
            limitations: ["Position sizing is withheld when the requested historical horizon/confidence sample is unavailable. Missing tail-risk evidence is never treated as zero."]
          });
        }
        if (!(lossPct > 0)) {
          return envelope("calculate_stock_position_with_historical_risk", now, {
            status: "PARTIAL",
            data: {
              historical_risk_sizing: {
                ...metricBase,
                reason: "The selected historical tail contains no positive loss estimate. PayGuard will not treat that as zero risk or manufacture a position size."
              }
            },
            sources: [{ operation: "stockshield_hourly_ohlcv", state: "OBSERVED", provider: metricBase.history_source, checked_at: metricBase.history_checked_at }],
            limitations: ["A non-positive historical tail loss is not evidence of zero future risk; no position size is calculated from it."]
          });
        }
        if (lossPct >= 100) {
          return envelope("calculate_stock_position_with_historical_risk", now, {
            status: "PARTIAL",
            data: { historical_risk_sizing: { ...metricBase, reason: "The selected historical tail loss is at least 100% of entry value; no positive synthetic stop price can be derived." } },
            sources: [{ operation: "stockshield_hourly_ohlcv", state: "OBSERVED", provider: metricBase.history_source, checked_at: metricBase.history_checked_at }],
            limitations: ["A non-positive synthetic stop price is not passed to the position calculator."]
          });
        }

        const stopDistanceUsd = input.entryPrice * lossPct / 100;
        const historicalStopPrice = input.entryPrice - stopDistanceUsd;
        const positionTool = calculatorTools(now).find(tool => tool.name === "calculate_position");
        if (!positionTool) {
          return envelope("calculate_stock_position_with_historical_risk", now, {
            status: "UNAVAILABLE",
            errors: ["The existing position-sizing calculator is unavailable."]
          });
        }
        const sizingInput = { ...input, stopLoss: historicalStopPrice, currentPrice: input.currentPrice ?? input.entryPrice };
        delete sizingInput.symbol;
        delete sizingInput.horizon;
        delete sizingInput.confidenceLevel;
        delete sizingInput.riskMeasure;
        const sizing = await positionTool.run(sizingInput);
        if (sizing?.status !== "OK") {
          return envelope("calculate_stock_position_with_historical_risk", now, {
            status: sizing?.status ?? "UNAVAILABLE",
            data: sizing?.data ?? null,
            errors: sizing?.errors ?? [],
            sources: sizing?.sources ?? [],
            limitations: sizing?.limitations ?? [],
            extra: { warnings: sizing?.warnings ?? [], assumptions: sizing?.assumptions ?? {} }
          });
        }

        const latestClose = Number.isFinite(historical.latest_base_pool_close_usd) ? historical.latest_base_pool_close_usd : null;
        const entryDeviationPct = latestClose !== null && latestClose > 0
          ? (input.entryPrice / latestClose - 1) * 100
          : null;
        const data = {
          ...sizing.data,
          historical_risk_sizing: {
            ...metricBase,
            entry_price_usd: input.entryPrice,
            historical_loss_usd_per_unit: stopDistanceUsd,
            synthetic_stop_price_usd: historicalStopPrice,
            entry_price_vs_latest_base_close_pct: entryDeviationPct,
            interpretation: "Historical VaR/CVaR converted into an illustrative stop-distance input for the existing deterministic position calculator; this is not an order or forecast."
          },
          sizing_method: "existing calculate_position engine using an empirical historical loss threshold as the stop-distance assumption"
        };
        const extraWarnings = [...(sizing.warnings ?? [])];
        if (entryDeviationPct !== null && Math.abs(entryDeviationPct) > 5) {
          extraWarnings.push({
            code: "ENTRY_PRICE_DIFFERS_FROM_HISTORY",
            message: "The caller-supplied entry price differs from the latest Base-pool hourly close by more than 5%; review the historical risk reference and entry assumption."
          });
        }
        return envelope("calculate_stock_position_with_historical_risk", now, {
          status: "OK",
          data,
          sources: [
            ...(sizing.sources ?? []),
            {
              operation: "stockshield_hourly_ohlcv",
              state: "OBSERVED",
              provider: metricBase.history_source,
              checked_at: metricBase.history_checked_at,
              contract_address: historical.contract_address ?? history.contract_address ?? null
            }
          ],
          limitations: [
            "VaR/CVaR are historical Base DEX pool loss statistics, not forecasts or official underlying-stock exchange loss distributions.",
            "The derived synthetic stop is used only for deterministic sizing. It is not placed, monitored or guaranteed to fill.",
            "The 6h, 24h and 7d samples are overlapping rolling windows and are statistically dependent.",
            "The entry price and risk budget are caller-supplied. Actual market impact, executable exit depth and non-fill risk are not modeled.",
            "The central StockShield security gate, live quote, liquidity and balance checks remain separate and mandatory before any transaction decision."
          ],
          extra: {
            warnings: extraWarnings,
            assumptions: sizing.assumptions ?? {}
          }
        });
      }
    }),
    backendTool({
      name: "prepare_stock_buy_intent",
      title: "Prepare a Base stock buy quote",
      description: "Prepare a Base Mainnet USDC-to-tokenized-stock quote using the existing StockShield inspection, 0x Swap API quote, Settler registry verification and fail-closed buy gate. This is quote preparation only: it never signs, approves, submits or broadcasts. Only if wallet_handoff.status is READY: use the address from Coinbase Wallet MCP get_wallets as taker; show the price, amounts and fees and get the user's yes; then prepare again and immediately pass wallet_handoff chain and calls, unchanged, to send_calls once; show the approvalUrl; poll get_request_status; then confirm with get_buy_status. Send one batch per buy and keep its first (deadline guard) call first. The quote lasts 30 seconds: if it expired, prepare again and never reuse an old transaction. If blocked, show the user the blocking checks and send nothing. Never set marketClosedPriceAcknowledged unless the user saw the official NAV, the quote price and the percentage difference and explicitly confirmed. Never report success before get_buy_status returns CONFIRMED. A blocked result is normal when evidence is missing or server execution is disabled. If you have no send_calls tool or no wallet address, omit taker and give the user the trade_review url (Review in PayGuard), where they connect a wallet and approve; send nothing yourself. Use for: preparing a user's requested stock purchase for separate wallet review.",
      schema: {
        type: "object",
        additionalProperties: false,
        required: ["stockAddress"],
        properties: {
          stockAddress: { type: "string", pattern: "^0x[a-fA-F0-9]{40}$", description: "Exact Base Mainnet (8453) tokenized-stock contract address." },
          taker: { type: "string", pattern: "^0x[a-fA-F0-9]{40}$", description: "The user's connected Base wallet address. Optional when a wallet is connected to this MCP session. This tool cannot access its private key." },
          usdcAmount: { type: "string", pattern: "^\\d+(\\.\\d{1,6})?$", default: DEFAULT_BUY_USDC, description: "Positive USDC amount, default 0.01, up to 6 decimal places; accepts small values such as 0.01 when providers support them. Per-order policy cap: 1000 USDC." },
          slippageBps: { type: "integer", minimum: 0, maximum: 300, default: 100, description: "Maximum slippage in basis points. The normal cap is 300. A low-liquidity tier uses the stricter cap from the backend liquidity policy and still requires a separate confirmation." },
          marketClosedPriceAcknowledged: { type: "boolean", description: "Set true only after reviewing and explicitly confirming the last official Coinbase NAV, the firm 0x quote price, and their displayed percentage difference. All other StockShield checks remain mandatory." },
          lowLiquidityAcknowledged: { type: "boolean", description: "Set true only after the user separately confirmed the low-liquidity warning, the quote slippage and the locked minimum output. It does not raise the amount cap or bypass a hard failure." },
          detail: { type: "string", enum: ["compact", "full"], default: "compact", description: "full adds every passed check and the raw gate evidence." }
        }
      },
      async run(args) {
        const resolved = resolveBuyTaker(args?.taker, currentSessionWallet());
        if (resolved.error) {
          return envelope("prepare_stock_buy_intent", now, {
            status: "INVALID_INPUT",
            errors: [resolved.error],
            extra: { decision: "BLOCKED", executable: false, wallet_handoff: { status: "UNAVAILABLE", reason: resolved.error } }
          });
        }
        const input = { ...args, taker: resolved.taker, usdcAmount: args?.usdcAmount ?? DEFAULT_BUY_USDC };
        if (!input.taker) {
          const review = buyReview(input);
          return envelope("prepare_stock_buy_intent", now, {
            status: review.url ? "OK" : "INVALID_INPUT",
            errors: review.url ? [] : ["A Base stock contract and a positive USDC amount are required."],
            limitations: ["No quote was prepared. The approval page prepares it after the user connects a wallet."],
            extra: {
              decision: "REVIEW_IN_PAYGUARD", executable: false,
              wallet_handoff: { status: "UNAVAILABLE", reason: "No wallet is connected in this chat. Use the review link." },
              trade_review: review
            }
          });
        }
        let prepared;
        try {
          prepared = await quotePreparer(input, { proxy, clientIp: currentClientIp() });
        } catch {
          const tradeReview = buyReview(input);
          return envelope("prepare_stock_buy_intent", now, {
            status: "UNAVAILABLE",
            errors: ["The buy quote preparation service is unavailable. No transaction was prepared."],
            limitations: ["This MCP tool never signs, approves, submits or broadcasts."],
            extra: { trade_review: tradeReview }
          });
        }
        // Never trust an upstream or mocked positive proof for this incomplete Settler decoder.
        const data = isObject(prepared?.body) ? { ...prepared.body, safetyProof: false } : null;
        const isInputError = prepared?.statusCode === 400;
        const isUnavailable = !data || (Number(prepared?.statusCode) >= 500);
        const resultStatus = isInputError ? "INVALID_INPUT" : isUnavailable ? "UNAVAILABLE" : "OK";
        const tradeReview = buyReview(input);
        let walletHandoff = { status: "UNAVAILABLE", reason: "The buy gate is not ready." };
        if (resultStatus === "OK" && data.executable === true) {
          try { walletHandoff = await handoffBuilder(data); }
          catch { walletHandoff = { status: "UNAVAILABLE", reason: "The wallet handoff could not be built." }; }
        }
        return envelope("prepare_stock_buy_intent", now, {
          status: resultStatus,
          data: input?.detail === "full" || !data ? data : compactGate(data),
          errors: isInputError && typeof data?.error === "string" ? [data.error] : [],
          sources: [
            { operation: "stockshield_buy_quote", state: isUnavailable ? "UNAVAILABLE" : "OBSERVED", chain_id: 8453 },
            { operation: "zeroex_swap_quote_and_settler_registry", state: data?.quote?.status || (data?.executable ? "PREPARED" : "GATED"), chain_id: 8453 }
          ],
          limitations: [
            "Preparation only. PayGuard MCP never connects to a wallet, signs, approves, submits or broadcasts a transaction.",
            "Any returned transaction is unsigned and requires separate review and explicit confirmation in the user's own Base wallet.",
            "Missing, stale or unknown StockShield evidence and a disabled server execution flag keep the result blocked.",
            "The 0x Settler inner DEX action payload is not fully decoded; safetyProof remains false. This tool is not a guarantee of execution safety."
          ],
          extra: {
            decision: data?.decision || "BLOCKED",
            executable: data?.executable === true,
            signing_enabled: false,
            approval_granted: false,
            transaction_broadcast: false,
            wallet_handoff: walletHandoff,
            trade_review: tradeReview
          }
        });
      }
    }),
    backendTool({
      name: "get_buy_status",
      title: "Confirm a Base stock buy",
      description: "Read the Base receipt for a submitted buy and report whether the wallet actually paid USDC and received the stock token. Read-only. Use for: confirming a purchase after get_request_status returns a transaction hash.",
      schema: {
        type: "object",
        additionalProperties: false,
        required: ["transactionHash", "stockAddress", "taker"],
        properties: {
          transactionHash: { type: "string", pattern: "^0x[a-fA-F0-9]{64}$" },
          stockAddress: { type: "string", pattern: "^0x[a-fA-F0-9]{40}$" },
          taker: { type: "string", pattern: "^0x[a-fA-F0-9]{40}$" }
        }
      },
      async run(input) {
        const data = await buyStatusReader(input);
        return envelope("get_buy_status", now, {
          status: data.status === "INVALID_INPUT" ? "INVALID_INPUT" : "OK",
          data,
          sources: [{ operation: "base_rpc_receipt", state: data.status === "UNKNOWN" ? "UNAVAILABLE" : "OBSERVED", chain_id: 8453 }],
          limitations: data.status === "CONFIRMED" ? [] : ["This buy is not confirmed. Do not tell the user it succeeded."]
        });
      }
    }),
    backendTool({
      name: "prepare_stock_sell_quote",
      title: "Prepare a Base stock sell quote",
      description: "Prepare a Base Mainnet sell quote and, only when STOCKSHIELD_SELL_EXECUTION_ENABLED is true and every fail-closed StockShield/0x/Settler check passes, return an unsigned transaction intent for the connected wallet to review. It never signs, approves, submits or broadcasts. Use for: preparing a user-authorized sale of a verified tokenized stock for Base USDC.",
      schema: {
        type: "object",
        additionalProperties: false,
        required: ["stockAddress", "taker", "stockAmount"],
        properties: {
          stockAddress: { type: "string", pattern: "^0x[a-fA-F0-9]{40}$", description: "Exact Base Mainnet (8453) tokenized-stock contract address." },
          taker: { type: "string", pattern: "^0x[a-fA-F0-9]{40}$", description: "The user's connected Base wallet address; no private key is accessed." },
          stockAmount: { type: "string", pattern: "^\\d+(\\.\\d+)?$", maxLength: 80, description: "Positive stock-token quantity in human units; token decimals are read from the verified issuer record." },
          slippageBps: { type: "integer", minimum: 0, maximum: 300, default: 100, description: "Maximum slippage in basis points. The normal cap is 300. A low-liquidity tier uses the stricter cap from the backend liquidity policy and still requires a separate confirmation." },
          lowLiquidityAcknowledged: { type: "boolean", description: "Set true only after the user separately confirmed the low-liquidity warning, the quote slippage and the locked minimum USDC. It does not raise the amount cap or bypass a hard failure." }
        }
      },
      async run(input) {
        let prepared;
        const currentFeatureFlags = featureFlagsProvider();
        try {
          prepared = await sellQuotePreparer(input, {
            proxy,
            clientIp: currentClientIp(),
            includeExecution: currentFeatureFlags?.sellExecutionEnabled === true,
            featureFlags: currentFeatureFlags
          });
        } catch {
          const tradeReview = await makeTradeReviewLink(intentCreator, "SELL", input, "UNAVAILABLE", true);
          return envelope("prepare_stock_sell_quote", now, {
            status: "UNAVAILABLE",
            errors: ["The sell quote preflight service is unavailable. No transaction was prepared."],
            limitations: ["This tool returns a quote and checks only. It does not construct calldata or perform stock sales."],
            extra: { safetyProof: false, trade_review: tradeReview }
          });
        }
        // This Settler version's inner DEX action is not proven. Override any upstream value.
        const data = isObject(prepared?.body) ? { ...prepared.body, safetyProof: false } : null;
        const isInputError = prepared?.statusCode === 400;
        const isUnavailable = !data || Number(prepared?.statusCode) >= 500;
        const resultStatus = isInputError ? "INVALID_INPUT" : isUnavailable ? "UNAVAILABLE" : "OK";
        const tradeReview = await makeTradeReviewLink(intentCreator, "SELL", input,
          data?.decision || resultStatus, resultStatus !== "OK" || data?.quoteReady !== true);
        return envelope("prepare_stock_sell_quote", now, {
          status: resultStatus,
          data,
          errors: isInputError && Array.isArray(data?.errors) ? data.errors : [],
          sources: [
            { operation: "stockshield_inspect", state: isUnavailable ? "UNAVAILABLE" : "OBSERVED", chain_id: 8453 },
            { operation: "zeroex_stock_to_base_usdc_quote", state: data?.quoteReady ? "QUOTED" : "BLOCKED", chain_id: 8453 },
            { operation: "zeroex_settler_registry", state: data?.settlerRegistry?.status || "UNKNOWN", chain_id: 8453 }
          ],
          limitations: [
            "Preparation only. PayGuard MCP never connects to a wallet, signs, approves, submits or broadcasts.",
            "Any returned transaction is unsigned and must be reviewed and explicitly confirmed in the user's connected Base wallet.",
            "A required exact stock-token approval is a separate user-confirmed wallet transaction; this tool does not grant allowance.",
            "Unknown identity, market, liquidity, balance, quote, simulation or Settler evidence blocks transaction preparation.",
            "The 0x Settler inner DEX action payload is not fully decoded; safetyProof remains false and production safety proof is not established.",
            "A signed trade, receipt verification and portfolio reconciliation remain separate wallet/application actions."
          ],
          extra: {
            decision: data?.decision || "BLOCKED",
            quote_ready: data?.quoteReady === true,
            execution_enabled: currentFeatureFlags?.sellExecutionEnabled === true,
            execution_prepared: data?.executionPrepared === true && Boolean(data?.transaction),
            wallet_review_required: Boolean(data?.transaction),
            safetyProof: false,
            signing_enabled: false,
            approval_granted: false,
            transaction_broadcast: false,
            trade_review: tradeReview
          }
        });
      }
    }),
    backendTool({
      name: "get_usdc_funding_options",
      title: "Check fiat-to-USDC funding options on Base",
      description: "Check Coinbase Onramp country eligibility, available payment methods, fiat currencies and whether USDC can be delivered on Base Mainnet (8453). This is fiat funding, not an x402 service payment and not a stock swap. Use before preparing a hosted USDC funding quote.",
      schema: {
        type: "object",
        additionalProperties: false,
        properties: {
          country: { type: "string", pattern: "^[A-Za-z]{2}$", description: "Optional ISO 3166-1 two-letter country code. Omit to list supported countries." },
          subdivision: { type: "string", maxLength: 8, description: "Optional provider subdivision code, required only for countries that list subdivisions." }
        }
      },
      async run(input) {
        let config;
        try { config = await onrampService.loadConfig(); } catch {
          return envelope("get_usdc_funding_options", now, {
            status: "UNAVAILABLE",
            errors: ["Coinbase Onramp country configuration is unavailable."],
            limitations: ["No funding eligibility can be inferred from a failed provider lookup."]
          });
        }
        if (config?.statusCode !== 200 || config?.body?.status !== "AVAILABLE") {
          return envelope("get_usdc_funding_options", now, {
            status: "UNAVAILABLE",
            data: config?.body || null,
            errors: [config?.body?.error || "Coinbase Onramp is not configured or is unavailable."]
          });
        }
        const countries = Array.isArray(config.body.countries) ? config.body.countries : [];
        const requestedCountry = typeof input?.country === "string" ? input.country.trim().toUpperCase() : "";
        if (!requestedCountry) {
          return envelope("get_usdc_funding_options", now, {
            status: "OK",
            data: { countries, checkedAt: config.body.checkedAt || null },
            sources: [{ operation: "coinbase_onramp_buy_config", state: "OBSERVED" }],
            limitations: ["Country availability does not guarantee that every payment method, fiat currency or asset is available."]
          });
        }
        const country = countries.find(item => item.id === requestedCountry);
        if (!country) {
          return envelope("get_usdc_funding_options", now, {
            status: "PARTIAL",
            data: { country: requestedCountry, eligible: false },
            errors: ["Coinbase Onramp does not list this country as supported."]
          });
        }
        let options;
        try {
          options = await onrampService.loadOptions({
            country: requestedCountry,
            subdivision: typeof input?.subdivision === "string" ? input.subdivision.trim() : ""
          });
        } catch {
          options = null;
        }
        if (options?.statusCode !== 200 || options?.body?.status !== "AVAILABLE") {
          return envelope("get_usdc_funding_options", now, {
            status: "UNAVAILABLE",
            data: { country, options: options?.body || null },
            errors: [options?.body?.error || "Payment options could not be loaded for this country."]
          });
        }
        return envelope("get_usdc_funding_options", now, {
          status: "OK",
          data: {
            country,
            paymentCurrencies: options.body.paymentCurrencies || [],
            baseUsdcAvailable: options.body.baseUsdcAvailable === true,
            checkedAt: options.body.checkedAt || null
          },
          sources: [
            { operation: "coinbase_onramp_buy_config", state: "OBSERVED" },
            { operation: "coinbase_onramp_buy_options", state: "OBSERVED", network: "base", chain_id: 8453 }
          ],
          limitations: ["Provider eligibility, payment methods, fiat limits and Base USDC availability can change; request fresh options before creating a quote."]
        });
      }
    }),
    backendTool({
      name: "prepare_usdc_funding_quote",
      title: "Prepare a Coinbase Base USDC funding quote",
      description: "Create a Coinbase hosted fiat-to-USDC funding quote for the user's Base Mainnet wallet. Returns the provider-hosted checkout URL, exact payment total, USDC purchase amount and fee breakdown. It does not process fiat payment, sign wallet transactions, or use x402. The user must separately review and authorize payment at Coinbase.",
      schema: {
        type: "object",
        additionalProperties: false,
        required: ["country", "paymentAmount", "paymentCurrency", "paymentMethod", "destinationAddress"],
        properties: {
          country: { type: "string", pattern: "^[A-Za-z]{2}$" },
          paymentAmount: { type: "string", pattern: "^(?:0|[1-9]\\d{0,4})(?:\\.\\d{1,2})?$", description: "Fiat amount; provider limits apply and PayGuard caps at 5000." },
          paymentCurrency: { type: "string", pattern: "^[A-Za-z0-9]{3,12}$" },
          paymentMethod: { type: "string", pattern: "^[A-Za-z0-9_]{2,40}$" },
          destinationAddress: { type: "string", pattern: "^0x[a-fA-F0-9]{40}$", description: "The user's own connected Base wallet address; no private key is accessed." },
          subdivision: { type: "string", maxLength: 8 },
          chainId: { type: "integer", enum: [8453], default: 8453 }
        }
      },
      async run(input) {
        let result;
        try {
          result = await onrampService.createQuote(input, { clientIp: currentClientIp() });
        } catch {
          result = { statusCode: 503, body: { status: "UNAVAILABLE", error: "Coinbase Onramp quote service is unavailable." } };
        }
        const ready = result?.statusCode === 200 && result?.body?.status === "QUOTE_READY";
        const invalid = result?.statusCode === 400;
        return envelope("prepare_usdc_funding_quote", now, {
          status: ready ? "OK" : invalid ? "INVALID_INPUT" : "PARTIAL",
          data: result?.body || null,
          errors: ready ? [] : [result?.body?.error || "Coinbase did not return a funding quote."],
          sources: [{
            operation: "coinbase_onramp_buy_quote",
            state: ready ? "OBSERVED" : "UNAVAILABLE",
            network: "base",
            chain_id: 8453
          }],
          limitations: [
            "A funding quote is not a completed payment. The user must separately review and authorize the verified Coinbase-hosted checkout.",
            "This fiat-to-USDC flow is separate from x402 API payments and the 0x tokenized-stock swap.",
            "PayGuard MCP never receives card/bank credentials, signs, transfers or broadcasts."
          ],
          extra: {
            quote_ready: ready,
            payment_authorized: false,
            payment_submitted: false,
            wallet_signing_enabled: false
          }
        });
      }
    })
  ];
  return [...defs, ...calculatorTools(now), ...preTransactionCalculatorTools(now, {
    proxy, priceInspector, walletStateReader, tokenSecurityInspector, spotPriceFetcher
  })].map(freezeTool);
}

function calculatorResult(tool, now, input, result, assumptions, pick) {
  if (!result.valid) {
    return envelope(tool, now, { status: "INVALID_INPUT", errors: result.errors, extra: { warnings: result.warnings ?? [] } });
  }
  return envelope(tool, now, {
    status: "OK",
    sources: [{ operation: "calculators-core.calculateTrade", state: "COMPUTED", note: "Deterministic calculator shared with the website. No market data is fetched." }],
    data: pick(result),
    limitations: ["Illustrative arithmetic on the numbers you supplied. Slippage and fees are your assumptions, not quotes. Price impact is not modeled."],
    extra: { warnings: result.warnings, assumptions }
  });
}

function costInputs(input) {
  const out = {};
  const assumptions = {};
  for (const [key, fallback] of Object.entries(CALCULATOR_DEFAULTS)) {
    const supplied = input?.[key];
    out[key] = supplied === undefined ? fallback : supplied;
    assumptions[key] = supplied === undefined ? { value: fallback, source: "calculator default" } : { value: supplied, source: "caller" };
  }
  return { values: out, assumptions };
}


function adverseExitScenario(input, quantity, result, assumptions) {
  if (input?.adverseExitGapPct === undefined) return null;
  const pct = input.adverseExitGapPct;
  if (typeof pct !== "number" || !Number.isFinite(pct) || pct < 0 || pct >= 100) return { error: "adverseExitGapPct must be from 0 up to (but not including) 100." };
  if (!(Number.isFinite(input?.stopLoss) && input.stopLoss > 0)) return { error: "A stopLoss is required for an adverse gap scenario." };
  const exitPrice = input.stopLoss * (1 - pct / 100);
  const sellCostRate = (Number(input.sellFeePct ?? 0) + Number(input.sellSlippagePct ?? 0)) / 100;
  const stressedLoss = result.outputs.investedCapital - quantity * exitPrice * (1 - sellCostRate);
  assumptions.adverseExitGapPct = { value: pct, source: "caller-defined stress assumption; not a forecast" };
  return { scenario: "caller_defined_adverse_exit_gap", adverse_exit_gap_pct: pct, assumed_exit_price_usd: exitPrice, estimated_loss_usd: stressedLoss, additional_loss_vs_stop_usd: stressedLoss - result.outputs.maximumLossAtStop, warning: "Illustrative scenario only. Actual loss may differ; order-book depth, market impact and execution certainty are not modeled." };
}

function riskContext(input, result, scenario) {
  const equity = finite(input?.equity);
  const riskBudget = finite(result?.outputs?.riskBudget);
  const stopLoss = finite(result?.outputs?.maximumLossAtStop);
  const gapLoss = finite(scenario?.estimated_loss_usd);
  const pctOfEquity = amount => equity !== null && Number.isFinite(amount) ? Math.max(0, amount) / equity * 100 : null;
  const budgetStatus = amount => {
    if (amount === null) return "NOT_CALCULATED";
    if (riskBudget === null) return "NOT_PROVIDED";
    return Math.max(0, amount) > riskBudget ? "EXCEEDS" : "WITHIN";
  };
  return {
    account_equity_usd: equity,
    risk_budget_usd: riskBudget,
    position_exposure_pct_of_equity: finite(result?.outputs?.exposurePct),
    stop_loss_pct_of_equity: pctOfEquity(stopLoss),
    stop_loss_vs_risk_budget: budgetStatus(stopLoss),
    ...(scenario ? {
      adverse_exit_loss_pct_of_equity: pctOfEquity(gapLoss),
      adverse_exit_vs_risk_budget: budgetStatus(gapLoss)
    } : {})
  };
}

function calculatorTools(now) {
  return [
    backendTool({
      name: "calculate_position",
      title: "Risk-sized position (deterministic)",
      description: "Calculate stop-risk sizing and a separate recommended quantity constrained by any supplied gap-stress, equity-exposure, gross-notional and available-capital caps. Provide either equity plus riskPct, or fixedRisk; optional hard caps are caller-supplied. This is arithmetic, not liquidity capacity or a live execution limit.",
      schema: {
        type: "object", additionalProperties: false, required: ["entryPrice", "stopLoss"],
        properties: {
          equity: { type: "number", exclusiveMinimum: 0, description: "Portfolio equity in USD." },
          riskPct: { type: "number", exclusiveMinimum: 0, maximum: 100 },
          fixedRisk: { type: "number", exclusiveMinimum: 0, description: "Fixed USD risk instead of riskPct." },
          entryPrice: { type: "number", exclusiveMinimum: 0 },
          stopLoss: { type: "number", exclusiveMinimum: 0, description: "Must be below entryPrice (long only)." },
          takeProfit: { type: "number", exclusiveMinimum: 0 },
          currentPrice: { type: "number", exclusiveMinimum: 0, description: "Defaults to entryPrice." },
          adverseExitGapPct: { type: "number", minimum: 0, exclusiveMaximum: 100, description: "Caller-defined percentage below stop price for a gap-through-stop scenario; not a forecast or liquidity estimate." },
          maxPositionPctOfEquity: { type: "number", exclusiveMinimum: 0, maximum: 100, description: "Optional hard cap on the proposed position's value as a percentage of account equity. Requires equity." },
          maxPositionNotionalUsd: { type: "number", exclusiveMinimum: 0, description: "Optional maximum gross entry notional in USD, excluding entry costs." },
          availableCapitalUsd: { type: "number", exclusiveMinimum: 0, description: "Optional USD capital available for this purchase; includes configured buy fee and slippage assumptions in the affordability cap." },
          ...COST_PROPERTIES
        }
      },
      async run(input) {
        const errors = [];
        const hasFixed = input?.fixedRisk !== undefined;
        if (input?.riskPct === undefined && !hasFixed) errors.push("Provide riskPct or fixedRisk.");
        if (input?.riskPct !== undefined && hasFixed) errors.push("Provide riskPct or fixedRisk, not both.");
        if (input?.riskPct !== undefined && !(typeof input?.equity === "number" && Number.isFinite(input.equity) && input.equity > 0)) {
          errors.push("equity must be a finite positive USD amount when riskPct is used.");
        }
        if (hasFixed && (typeof input.fixedRisk !== "number" || !Number.isFinite(input.fixedRisk) || input.fixedRisk <= 0)) {
          errors.push("fixedRisk must be a finite USD amount greater than zero.");
        }
        for (const [key, label] of [
          ["maxPositionPctOfEquity", "maxPositionPctOfEquity"],
          ["maxPositionNotionalUsd", "maxPositionNotionalUsd"],
          ["availableCapitalUsd", "availableCapitalUsd"]
        ]) {
          if (input?.[key] !== undefined && (typeof input[key] !== "number" || !Number.isFinite(input[key]) || input[key] <= 0)) {
            errors.push(`${label} must be a finite number greater than zero.`);
          }
        }
        if (input?.maxPositionPctOfEquity !== undefined && input.maxPositionPctOfEquity > 100) {
          errors.push("maxPositionPctOfEquity must not exceed 100.");
        }
        if (input?.maxPositionPctOfEquity !== undefined && !(typeof input?.equity === "number" && Number.isFinite(input.equity) && input.equity > 0)) {
          errors.push("equity is required when maxPositionPctOfEquity is supplied.");
        }
        if (errors.length) return envelope("calculate_position", now, { status: "INVALID_INPUT", errors });
        const { values, assumptions } = costInputs(input);
        for (const key of ["maxPositionPctOfEquity", "maxPositionNotionalUsd", "availableCapitalUsd"]) {
          if (input[key] !== undefined) assumptions[key] = { value: input[key], source: "caller" };
        }
        const base = {
          ...values, equity: input.equity, stopLoss: input.stopLoss, takeProfit: input.takeProfit,
          currentPrice: input.currentPrice ?? input.entryPrice,
          riskMode: hasFixed ? "fixed" : "percent", riskPct: input.riskPct, fixedRisk: input.fixedRisk
        };
        if (input.currentPrice === undefined) assumptions.currentPrice = { value: input.entryPrice, source: "defaulted to entryPrice" };
        // Pass 1: the calculator derives the risk-sized quantity from a one-unit probe lot.
        const probe = calculateTrade({ ...base, lots: [{ quantity: 1, entryPrice: input.entryPrice }] });
        if (!probe.valid) return calculatorResult("calculate_position", now, input, probe, assumptions, () => null);
        const sizedQty = probe.outputs.riskSizedQuantity;
        if (!(Number.isFinite(sizedQty) && sizedQty > 0)) {
          return envelope("calculate_position", now, { status: "UNAVAILABLE", errors: ["The calculator could not derive a risk-sized quantity from these inputs."], extra: { warnings: probe.warnings, assumptions } });
        }
        // Pass 2: the same calculator evaluates the sized position (exposure, loss at stop, warnings).
        const sized = calculateTrade({ ...base, lots: [{ quantity: sizedQty, entryPrice: input.entryPrice }] });
        if (!sized.valid) return calculatorResult("calculate_position", now, input, sized, assumptions, () => null);
        const scenario = adverseExitScenario(input, sizedQty, sized, assumptions);
        if (scenario?.error) return envelope("calculate_position", now, { status: "INVALID_INPUT", errors: [scenario.error] });

        // Separately size against the caller-defined gap exit, without changing
        // the existing stop-based quantity or the shared calculator's outputs.
        let gapRiskSizedPosition = null;
        let gapRiskSizedQuantity = null;
        if (scenario) {
          const unitScenario = adverseExitScenario(input, 1, probe, {});
          const unitGapLoss = unitScenario?.estimated_loss_usd;
          const budget = finite(probe.outputs.riskBudget);
          if (Number.isFinite(unitGapLoss) && unitGapLoss > 0 && budget !== null && budget > 0) {
            const gapQty = budget / unitGapLoss;
            gapRiskSizedQuantity = gapQty;
            const gapSized = calculateTrade({ ...base, lots: [{ quantity: gapQty, entryPrice: input.entryPrice }] });
            if (gapSized.valid) {
              const gapScenario = adverseExitScenario(input, gapQty, gapSized, {});
              gapRiskSizedPosition = {
                quantity: gapQty,
                notional_usd: gapQty * input.entryPrice,
                estimated_gap_loss_usd: gapScenario?.estimated_loss_usd ?? null,
                risk_budget_usd: budget,
                sizing_basis: "caller-defined adverse gap loss; excludes unmodeled market impact and execution uncertainty"
              };
            }
          }
        }
        // Preserve the original stop-based sizing outputs, then derive a separate
        // conservative recommendation from every optional hard cap the caller supplied.
        const referencePrice = input.currentPrice ?? input.entryPrice;
        const buyCostRate = (Number(values.buyFeePct) + Number(values.buySlippagePct)) / 100;
        const quantityLimits = {
          stop_risk: {
            quantity: sizedQty,
            basis: "risk budget using the configured stop-loss and buy/sell cost assumptions"
          }
        };
        if (Number.isFinite(gapRiskSizedQuantity) && gapRiskSizedQuantity > 0) {
          quantityLimits.gap_stress = {
            quantity: gapRiskSizedQuantity,
            basis: "caller-defined adverse gap scenario; not a forecast"
          };
        }
        if (input.maxPositionPctOfEquity !== undefined) {
          quantityLimits.max_position_pct_of_equity = {
            quantity: (input.equity * input.maxPositionPctOfEquity / 100) / referencePrice,
            basis: "maximum position value as a percentage of equity, measured at current/reference price"
          };
        }
        if (input.maxPositionNotionalUsd !== undefined) {
          quantityLimits.max_position_notional_usd = {
            quantity: input.maxPositionNotionalUsd / input.entryPrice,
            basis: "maximum gross entry notional; excludes entry costs"
          };
        }
        if (input.availableCapitalUsd !== undefined) {
          quantityLimits.available_capital_usd = {
            quantity: input.availableCapitalUsd / (input.entryPrice * (1 + buyCostRate)),
            basis: "available purchase capital after configured buy fee and slippage assumptions"
          };
        }
        const availableLimits = Object.entries(quantityLimits)
          .filter(([, limit]) => Number.isFinite(limit.quantity) && limit.quantity > 0);
        const recommendedQuantity = Math.min(...availableLimits.map(([, limit]) => limit.quantity));
        const recommended = calculateTrade({
          ...base,
          lots: [{ quantity: recommendedQuantity, entryPrice: input.entryPrice }]
        });
        if (!recommended.valid) {
          return calculatorResult("calculate_position", now, input, recommended, assumptions, () => null);
        }
        const recommendedGapScenario = scenario
          ? adverseExitScenario(input, recommendedQuantity, recommended, {})
          : null;
        const recommendationReferenceValue = recommendedQuantity * referencePrice;
        const bindingConstraints = availableLimits
          .filter(([, limit]) => Math.abs(limit.quantity - recommendedQuantity) <= Math.max(1e-10, Math.abs(recommendedQuantity) * 1e-9))
          .map(([name]) => name);
        const recommendedPosition = {
          quantity: recommendedQuantity,
          entry_notional_usd: recommendedQuantity * input.entryPrice,
          reference_exposure_usd: recommendationReferenceValue,
          estimated_buy_costs_usd: recommended.outputs.entryCosts,
          estimated_total_entry_capital_usd: recommended.outputs.investedCapital,
          estimated_loss_at_stop_usd: recommended.outputs.maximumLossAtStop,
          estimated_gap_loss_usd: recommendedGapScenario?.estimated_loss_usd ?? null,
          exposure_pct_of_equity: finite(recommended.outputs.exposurePct),
          risk_budget_usd: finite(recommended.outputs.riskBudget),
          binding_constraints: bindingConstraints,
          constraints: Object.fromEntries(availableLimits.map(([name, limit]) => [name, {
            maximum_quantity: limit.quantity,
            maximum_entry_notional_usd: limit.quantity * input.entryPrice,
            basis: limit.basis
          }]))
        };

        return calculatorResult("calculate_position", now, input, sized, assumptions, r => ({
          risk_budget_usd: r.outputs.riskBudget,
          risk_sized_quantity: sizedQty,
          risk_sized_notional_usd: r.outputs.riskSizedNotional,
          invested_capital_usd: r.outputs.investedCapital,
          maximum_loss_at_stop_usd: r.outputs.maximumLossAtStop,
          exposure_pct_of_equity: r.outputs.exposurePct,
          risk_reward: r.outputs.riskReward,
          break_even_price: r.outputs.breakEvenPrice,
          remaining_risk_budget_usd: r.outputs.remainingRiskBudget,
          risk_summary: r.riskSummary,
          risk_context: riskContext(input, r, scenario),
          recommended_position: recommendedPosition,
          sizing_policy: "minimum of stop-risk sizing and all optional caller-supplied hard caps",
          ...(scenario ? { adverse_exit_scenario: scenario, gap_risk_sized_position: gapRiskSizedPosition } : {})
        }));
      }
    }),
    backendTool({
      name: "calculate_risk",
      title: "Risk of an existing or planned position (deterministic)",
      description: "Evaluate the risk of a long position you describe (quantity, entry, current price, stop-loss) with the existing trade calculator: maximum loss at stop, break-even, exposure versus equity, risk/reward and warnings. Returns the calculator's outputs unchanged. Use for: \"how risky is my existing position?\".",
      schema: {
        type: "object", additionalProperties: false, required: ["quantity", "entryPrice", "currentPrice"],
        properties: {
          quantity: { type: "number", exclusiveMinimum: 0 },
          entryPrice: { type: "number", exclusiveMinimum: 0 },
          currentPrice: { type: "number", exclusiveMinimum: 0 },
          stopLoss: { type: "number", exclusiveMinimum: 0 },
          takeProfit: { type: "number", exclusiveMinimum: 0 },
          equity: { type: "number", exclusiveMinimum: 0 },
          riskPct: { type: "number", exclusiveMinimum: 0, maximum: 100 },
          fixedRisk: { type: "number", exclusiveMinimum: 0 },
          adverseExitGapPct: { type: "number", minimum: 0, exclusiveMaximum: 100, description: "Caller-defined percentage below stop price for a gap-through-stop scenario; not a forecast or liquidity estimate." },
          ...COST_PROPERTIES
        }
      },
      async run(input) {
        const { values, assumptions } = costInputs(input);
        const result = calculateTrade({
          ...values, equity: input?.equity, stopLoss: input?.stopLoss, takeProfit: input?.takeProfit,
          currentPrice: input?.currentPrice, riskPct: input?.riskPct, fixedRisk: input?.fixedRisk,
          riskMode: input?.fixedRisk !== undefined ? "fixed" : "percent",
          lots: [{ quantity: input?.quantity, entryPrice: input?.entryPrice }]
        });
        if (!result.valid) return calculatorResult("calculate_risk", now, input, result, assumptions, r => ({ outputs: r.outputs, risk_summary: r.riskSummary }));
        const scenario = adverseExitScenario(input, input?.quantity, result, assumptions);
        if (scenario?.error) return envelope("calculate_risk", now, { status: "INVALID_INPUT", errors: [scenario.error] });
        return calculatorResult("calculate_risk", now, input, result, assumptions, r => ({
          outputs: r.outputs,
          risk_summary: r.riskSummary,
          risk_context: riskContext(input, r, scenario),
          ...(scenario ? { adverse_exit_scenario: scenario } : {})
        }));
      }
    })
  ];
}


const COINBASE_SPOT_PRODUCTS = Object.freeze({
  USDC: "USDC-USD",
  ETH: "ETH-USD",
  WETH: "ETH-USD"
});

async function fetchCoinbaseSpotPrice(symbol, { fetchImpl = globalThis.fetch, timeoutMs = 3500 } = {}) {
  const product = COINBASE_SPOT_PRODUCTS[String(symbol || "").trim().toUpperCase()];
  if (!product || typeof fetchImpl !== "function") return null;
  const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;
  try {
    const response = await fetchImpl("https://api.coinbase.com/v2/prices/" + product + "/spot", {
      headers: { accept: "application/json" },
      signal: controller?.signal
    });
    if (!response.ok) return { status: "UNAVAILABLE", provider: "Coinbase public spot", error: "Coinbase spot HTTP " + response.status };
    const payload = await response.json();
    const priceUsd = Number(payload?.data?.amount);
    if (!Number.isFinite(priceUsd) || priceUsd <= 0 || payload?.data?.currency !== "USD") {
      return { status: "UNAVAILABLE", provider: "Coinbase public spot", error: "Coinbase returned no valid USD spot price." };
    }
    return {
      status: "OBSERVED",
      provider: "Coinbase public spot",
      product,
      priceUsd,
      observedAt: new Date().toISOString(),
      note: product === "ETH-USD" && String(symbol).toUpperCase() === "WETH"
        ? "ETH-USD is used as the USD reference for wrapped Base ETH; wrapper deviation is not measured."
        : "Public spot reference; not an executable DEX price."
    };
  } catch (error) {
    return { status: "UNAVAILABLE", provider: "Coinbase public spot", error: error?.message || "Coinbase price request failed." };
  } finally {
    if (timer) clearTimeout(timer);
  }
}

function positiveNumber(value) {
  const number = typeof value === "number" ? value : Number(value);
  return Number.isFinite(number) && number > 0 ? number : null;
}

function atomicAmountToNumber(rawAmount, decimals) {
  if ((typeof rawAmount !== "string" && typeof rawAmount !== "number") || !Number.isInteger(decimals) || decimals < 0 || decimals > 36) return null;
  const raw = String(rawAmount);
  if (!/^\d+$/.test(raw)) return null;
  const value = Number(formatTokenUnits(raw, decimals));
  return Number.isFinite(value) ? value : null;
}

async function readMarketUsdPrice(proxy, address, now) {
  const result = await call(proxy, { operation: "market", address }, now);
  if (!result.ok) return { status: "UNAVAILABLE", source: result.source, priceUsd: null };
  const market = isObject(result.body?.market) ? result.body.market : result.body;
  const priceUsd = positiveNumber(market?.price_usd ?? market?.priceUsd ?? market?.last_price_usd);
  return {
    status: priceUsd === null ? "UNAVAILABLE" : "OBSERVED",
    provider: market?.price_source || market?.market_source || "StockShield market observation",
    priceUsd,
    checkedAt: market?.checked_at || market?.fetched_at || null,
    source: result.source,
    note: priceUsd === null ? "The existing StockShield market provider did not return a usable USD price." : "Market observation; not an executable quote."
  };
}

async function observeAssetUsdPrice({ address, symbol, proxy, now, spotPriceFetcher }) {
  const normalizedAddress = String(address || "").toLowerCase();
  // Only use Coinbase's USDC/ETH reference when the contract address is the
  // canonical Base asset. Never trust a caller-supplied symbol to price a
  // different token contract (symbol spoofing must not contaminate valuation).
  const canonicalSpotSymbol = normalizedAddress === "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913"
    ? "USDC"
    : normalizedAddress === "0x4200000000000000000000000000000000000006" ? "WETH" : null;
  const coinbase = canonicalSpotSymbol ? await spotPriceFetcher(canonicalSpotSymbol) : null;
  if (coinbase?.status === "OBSERVED" && positiveNumber(coinbase.priceUsd) !== null) {
    return { ...coinbase, address, sourceType: "independent_exchange_spot" };
  }
  const market = await readMarketUsdPrice(proxy, address, now);
  if (market.status === "OBSERVED") return { ...market, address, fallbackAfter: coinbase?.error || null, sourceType: "independent_base_market" };
  return {
    status: "UNAVAILABLE",
    address,
    priceUsd: null,
    source: market.source,
    fallbackAfter: coinbase?.error || null,
    error: market.note || coinbase?.error || "No independent USD price observation was available."
  };
}

function tokenIdentityObservation(address, proxy, now) {
  const normalized = String(address || "").toLowerCase();
  const official = OFFICIAL_BASE_TOKENS[normalized];
  if (official) {
    return Promise.resolve({
      status: "VERIFIED",
      source: "PayGuard canonical Base asset registry",
      symbol: official.symbol,
      address: official.address
    });
  }
  return call(proxy, { operation: "authenticity", address }, now).then(result => {
    const raw = result.ok ? result.body : null;
    let status = ["VERIFIED", "UNVERIFIED", "NOT_CHECKED", "PARTIAL", "UNKNOWN"].includes(raw?.status)
      ? raw.status : "NOT_CHECKED";
    if (status === "VERIFIED") {
      const registryAddress = String(raw?.registered_asset?.address || "").toLowerCase();
      const returnedAddress = String(raw?.token_address || "").toLowerCase();
      if (raw?.chain_id !== 8453 || registryAddress !== normalized || returnedAddress !== normalized) {
        status = "UNVERIFIED";
      }
    }
    return {
      status,
      source: result.source,
      ...(raw ? { issuer: raw.issuer || raw.verified_issuer || null, evidence: raw.evidence || [] } : {})
    };
  });
}

function quoteRaw(price) {
  return isObject(price?.rawResponse) ? price.rawResponse : {};
}

function normalizedPrice(price) {
  return isObject(price?.normalized) ? price.normalized : {};
}

function quoteGas(price) {
  const raw = quoteRaw(price);
  const gas = positiveNumber(raw.gas);
  const gasPriceWei = positiveNumber(raw.gasPrice);
  const totalNetworkFeeNative = typeof raw.totalNetworkFee === "string" && /^\d+$/.test(raw.totalNetworkFee)
    ? atomicAmountToNumber(raw.totalNetworkFee, 18) : null;
  return {
    gasUnits: gas,
    gasPriceGwei: gasPriceWei === null ? null : gasPriceWei / 1e9,
    totalNetworkFeeNative
  };
}

function quoteSpender(price) {
  const normalized = normalizedPrice(price);
  const raw = quoteRaw(price);
  const allowanceTarget = String(normalized.allowanceTarget || raw.allowanceTarget || "").toLowerCase();
  const issueSpender = String(normalized.allowanceIssueSpender || raw.issues?.allowance?.spender || "").toLowerCase();
  return {
    address: allowanceTarget || issueSpender || null,
    allowanceTarget: allowanceTarget || null,
    issueSpender: issueSpender || null,
    matches: Boolean(allowanceTarget && issueSpender && allowanceTarget === issueSpender)
  };
}

function estimateSizeImpactPct(targetPrice, referencePrice) {
  const target = normalizedPrice(targetPrice);
  const reference = normalizedPrice(referencePrice);
  const targetSell = positiveNumber(target.sellAmount);
  const targetBuy = positiveNumber(target.buyAmount);
  const referenceSell = positiveNumber(reference.sellAmount);
  const referenceBuy = positiveNumber(reference.buyAmount);
  if (![targetSell, targetBuy, referenceSell, referenceBuy].every(Number.isFinite)) return null;
  const targetRate = targetBuy / targetSell;
  const referenceRate = referenceBuy / referenceSell;
  if (!Number.isFinite(targetRate) || !Number.isFinite(referenceRate) || targetRate <= 0 || referenceRate <= 0) return null;
  // This is route-size degradation against a smaller 0x reference order, not
  // a provider-supplied impact field and not a guarantee of execution outcome.
  return Math.max(0, (referenceRate - targetRate) / referenceRate * 100);
}

function preTransactionCalculatorTools(now, {
  proxy,
  priceInspector,
  walletStateReader,
  tokenSecurityInspector,
  spotPriceFetcher
}) {
  return [backendTool({
    name: "calculate_pre_transaction_safety",
    title: "Pre-transaction safety and cost calculator (read-only)",
    description: "Build a read-only preflight report using existing Base market, 0x price, GoPlus token-security, StockShield contract-security and Base RPC services. For Base swaps, provide asset names or symbols only: PayGuard first resolves exact matches from its canonical Base registry (including USDC), then uses the Coinbase tokenized-stock directory only for noncanonical tokenized-stock assets. Ambiguous, unknown or unavailable names stop live quote/security checks rather than guessing. Caller-supplied identity, contract-audit and spender statuses are ignored; only independent observations can satisfy those checks. A wallet address is optional. Missing provider observations remain null. Never signs, approves, submits, broadcasts or executes.",
    schema: {
      type: "object", additionalProperties: false,
      required: ["transactionType", "chainId", "inputAmount"],
      properties: {
        transactionType: { type: "string", enum: ["swap", "transfer", "approval"] },
        chainId: { type: "integer", minimum: 1 },
        inputAmount: { type: "number", exclusiveMinimum: 0 },
        inputAssetSymbol: { type: "string", minLength: 1, maxLength: 100, description: "Asset ticker or exact asset name. PayGuard resolves canonical Base assets first, then exact Coinbase tokenized-stock matches; ambiguous or unknown names are not guessed." },
        inputAssetName: { type: "string", minLength: 1, maxLength: 100, description: "Optional exact asset name; PayGuard resolves it through the canonical Base registry or exact Coinbase tokenized-stock directory match." },
        inputAssetPriceUsd: { type: "number", exclusiveMinimum: 0 },
        inputTokenAddress: { type: "string", pattern: "^0x[a-fA-F0-9]{40}$", description: "Optional advanced compatibility field. Normally omit; PayGuard resolves the asset name/symbol automatically." },
        outputAssetSymbol: { type: "string", minLength: 1, maxLength: 100, description: "Output asset ticker or exact asset name. PayGuard resolves canonical Base assets first, then exact Coinbase tokenized-stock matches." },
        outputAssetName: { type: "string", minLength: 1, maxLength: 100, description: "Optional exact output asset name; resolved using the same exact-match rules as the output ticker." },
        outputAssetPriceUsd: { type: "number", exclusiveMinimum: 0 },
        quotedOutputAmount: { type: "number", minimum: 0 },
        outputTokenAddress: { type: "string", pattern: "^0x[a-fA-F0-9]{40}$", description: "Optional advanced compatibility field. Normally omit; PayGuard resolves the output asset name/symbol automatically." },
        taker: { type: "string", pattern: "^0x[a-fA-F0-9]{40}$", description: "Optional Base wallet address. Used only for read-only balance and allowance observations; no wallet connection or authorization." },
        walletAddress: { type: "string", pattern: "^0x[a-fA-F0-9]{40}$", description: "Optional alias for taker." },
        gasUnits: { type: "number", minimum: 0, description: "Fallback gas estimate when no live quote gas estimate is available." },
        gasPriceGwei: { type: "number", minimum: 0, description: "Fallback gas price when the Base RPC gas-price observation is unavailable." },
        nativeTokenPriceUsd: { type: "number", exclusiveMinimum: 0, description: "Fallback native-token USD price when the independent spot reference is unavailable." },
        protocolFeeUsd: { type: "number", minimum: 0, description: "Fallback caller-observed protocol fee." },
        slippageBps: { type: "integer", minimum: 0, maximum: 10000, default: 100 },
        riskBudgetUsd: { type: "number", exclusiveMinimum: 0, description: "Maximum acceptable loss in USD." },
        stopLossPct: { type: "number", exclusiveMinimum: 0, maximum: 100 },
        gapRiskPct: { type: "number", exclusiveMinimum: 0, maximum: 100 },
        priceImpactPct: { type: "number", minimum: 0, maximum: 100, description: "Fallback caller-observed price impact if a route-size comparison cannot be produced." },
        inputWalletBalance: { type: "number", minimum: 0 },
        nativeWalletBalance: { type: "number", minimum: 0 },
        unlimitedApproval: { type: "boolean" },
        approvalAmount: { type: "number", minimum: 0 },
        approvalTokenPriceUsd: { type: "number", exclusiveMinimum: 0 },
        tokenIdentityStatus: { type: "string", enum: ["VERIFIED", "UNVERIFIED", "NOT_CHECKED", "PARTIAL", "UNKNOWN"], description: "Legacy compatibility input only. Caller-supplied identity status is ignored; PayGuard independently verifies the canonical registry or exact tokenized-stock directory match." },
        contractAuditStatus: { type: "string", enum: ["VERIFIED", "UNVERIFIED", "NOT_CHECKED", "PARTIAL", "UNKNOWN", "CONTRACT_SECURITY_RISK", "CONTRACT_SECURITY_CAUTION", "NO_CONTRACT_RISK_SIGNAL_DETECTED"], description: "Legacy compatibility input only. Caller-supplied audit status is ignored; PayGuard obtains its own contract-security observation." },
        spenderStatus: { type: "string", enum: ["VERIFIED", "UNVERIFIED", "NOT_CHECKED", "PARTIAL", "UNKNOWN"], description: "Legacy compatibility input only. Caller-supplied spender status is ignored; PayGuard checks the returned 0x spender against the canonical AllowanceHolder and verifies Base RPC contract code." }
      }
    },
    async run(input) {
      const calcInput = { ...input };
      const callerSuppliedSecurityFields = ["tokenIdentityStatus", "contractAuditStatus", "spenderStatus"]
        .filter(field => input[field] !== undefined);
      for (const field of ["tokenIdentityStatus", "contractAuditStatus", "spenderStatus"]) delete calcInput[field];
      calcInput.tokenIdentityStatus = "NOT_CHECKED";
      calcInput.contractAuditStatus = "NOT_CHECKED";
      calcInput.spenderStatus = "NOT_CHECKED";
      const liveObservedFields = new Set();
      const sources = [];
      const liveObservations = {};
      const nowIso = () => now().toISOString();
      if (callerSuppliedSecurityFields.length) {
        sources.push({
          operation: "caller_supplied_security_statuses",
          state: "IGNORED",
          fields: callerSuppliedSecurityFields,
          observed_at: nowIso(),
          note: "Caller-supplied identity, contract-audit and spender statuses never satisfy the security gate."
        });
      }
      let inputAddress = typeof input.inputTokenAddress === "string" ? input.inputTokenAddress.toLowerCase() : null;
      let outputAddress = typeof input.outputTokenAddress === "string" ? input.outputTokenAddress.toLowerCase() : null;
      const walletAddress = typeof input.taker === "string" ? input.taker : (typeof input.walletAddress === "string" ? input.walletAddress : null);
      const inputQuery = String(input.inputAssetName || input.inputAssetSymbol || "").trim();
      const outputQuery = String(input.outputAssetName || input.outputAssetSymbol || "").trim();
      const tokenResolution = { input: null, output: null };
      const resolveBaseAsset = async (requested, suppliedAddress, side) => {
        if (suppliedAddress && ADDRESS_RE.test(suppliedAddress)) {
          return { status: "ADDRESS_SUPPLIED", requested, address: suppliedAddress, source: "caller-supplied compatibility address" };
        }
        if (!requested) return { status: "NOT_REQUESTED", requested: null, address: null };
        const normalizedQuery = requested.trim().toLowerCase();
        const canonicalMatches = Object.entries(OFFICIAL_BASE_TOKENS)
          .filter(([, asset]) =>
            String(asset?.symbol || "").trim().toLowerCase() === normalizedQuery ||
            String(asset?.name || "").trim().toLowerCase() === normalizedQuery
          );
        const canonicalUnique = [...new Map(canonicalMatches.map(([address, asset]) => [address.toLowerCase(), { address: address.toLowerCase(), asset }])).values()];
        if (canonicalUnique.length === 1) {
          const { address, asset } = canonicalUnique[0];
          const result = {
            status: "RESOLVED", requested, address,
            symbol: asset.symbol, name: asset.name, chainId: 8453,
            source: "PayGuard canonical Base asset registry"
          };
          sources.push({
            operation: side + "_asset_name_resolution",
            state: result.status,
            provider: result.source,
            requested,
            address
          });
          return result;
        }
        if (canonicalUnique.length > 1) {
          const result = {
            status: "AMBIGUOUS", requested, address: null,
            candidates: canonicalUnique.map(({ address, asset }) => ({
              address, symbol: asset.symbol, name: asset.name, chainId: 8453
            }))
          };
          sources.push({
            operation: side + "_asset_name_resolution",
            state: result.status,
            provider: "PayGuard canonical Base asset registry",
            requested
          });
          return result;
        }
        const searched = await call(proxy, { operation: "search", query: requested }, now);
        const matches = Array.isArray(searched.body?.matches) ? searched.body.matches : [];
        const exactMatches = matches.filter(match => {
          const sameName = String(match?.name || "").trim().toLowerCase() === requested.toLowerCase();
          const sameSymbol = String(match?.symbol || "").trim().toLowerCase() === requested.toLowerCase();
          const chain = match?.chain_id ?? match?.chainId;
          return (sameName || sameSymbol) &&
            (chain === undefined || chain === null || Number(chain) === 8453) &&
            ADDRESS_RE.test(String(match?.contract_address || ""));
        });
        const unique = [...new Map(exactMatches.map(match => [String(match.contract_address).toLowerCase(), match])).values()];
        const result = searched.ok && searched.body?.status === "MATCH_FOUND" && unique.length === 1
          ? { status: "RESOLVED", requested, address: String(unique[0].contract_address).toLowerCase(),
              symbol: unique[0].symbol || null, name: unique[0].name || null, chainId: 8453,
              assetClass: "COINBASE_TOKENIZED_STOCK", source: "Coinbase tokenized-stock directory" }
          : { status: !searched.ok ? "UNAVAILABLE" : (searched.body?.status === "MULTIPLE_MATCHES" || unique.length > 1 ? "AMBIGUOUS" : "NOT_FOUND"),
              requested, address: null, candidates: matches.slice(0, 5).map(match => ({
                symbol: match?.symbol || null, name: match?.name || null, chainId: match?.chain_id ?? match?.chainId ?? 8453
              })) };
        sources.push({ ...searched.source, operation: side + "_asset_name_resolution", state: result.status, provider: "Coinbase tokenized-stock directory", requested });
        return result;
      };

      const callerSuppliedCompleteQuote = input.transactionType === "swap" &&
        positiveNumber(input.inputAssetPriceUsd) !== null &&
        positiveNumber(input.outputAssetPriceUsd) !== null &&
        positiveNumber(input.quotedOutputAmount) !== null &&
        positiveNumber(input.gasUnits) !== null &&
        positiveNumber(input.gasPriceGwei) !== null;
      if (input.transactionType === "swap" && input.chainId === 8453 && !callerSuppliedCompleteQuote) {
        if (!inputAddress) {
          tokenResolution.input = await resolveBaseAsset(inputQuery, null, "input");
          inputAddress = tokenResolution.input.address;
        } else tokenResolution.input = await resolveBaseAsset(inputQuery || input.inputAssetSymbol || inputAddress, inputAddress, "input");
        if (!outputAddress) {
          tokenResolution.output = await resolveBaseAsset(outputQuery, null, "output");
          outputAddress = tokenResolution.output.address;
        } else tokenResolution.output = await resolveBaseAsset(outputQuery || input.outputAssetSymbol || outputAddress, outputAddress, "output");
      }
      const canObserveSwap = input.transactionType === "swap" && input.chainId === 8453 &&
        ADDRESS_RE.test(inputAddress || "") && ADDRESS_RE.test(outputAddress || "");
      const resolutionBlocked = input.transactionType === "swap" && input.chainId === 8453 && !canObserveSwap;
      const stockOracleRequired = input.transactionType === "swap" && input.chainId === 8453 &&
        tokenResolution.output?.assetClass === "COINBASE_TOKENIZED_STOCK" && ADDRESS_RE.test(outputAddress || "");
      let stockOracleWarning = null;
      if (inputQuery) calcInput.inputAssetSymbol = input.inputAssetSymbol || inputQuery;
      if (outputQuery) calcInput.outputAssetSymbol = input.outputAssetSymbol || outputQuery;
      if (inputAddress) calcInput.inputTokenAddress = inputAddress;
      if (outputAddress) calcInput.outputTokenAddress = outputAddress;

      let initialRpc = null;
      let inputPrice = null;
      let outputPrice = null;
      let nativePrice = null;
      let mainQuote = null;
      let referenceQuote = null;
      let quoteDecimals = { input: null, output: null };
      let identityResults = [];
      let securityResults = [];
      let spenderEvidence = null;
      let finalRpc = null;

      if (canObserveSwap) {
        try {
          initialRpc = await walletStateReader({
            tokenAddress: inputAddress,
            outputTokenAddress: outputAddress
          });
          sources.push({
            operation: "base_rpc_chain_gas_and_token_decimals",
            state: initialRpc?.status || "UNAVAILABLE",
            chain_id: 8453,
            observed_at: initialRpc?.observedAt || nowIso(),
            ...(initialRpc?.errors?.length ? { errors: initialRpc.errors } : {})
          });
          quoteDecimals = {
            input: initialRpc?.inputTokenDecimals,
            output: initialRpc?.outputTokenDecimals
          };
        } catch (error) {
          sources.push({ operation: "base_rpc_chain_gas_and_token_decimals", state: "UNAVAILABLE", chain_id: 8453, error: error?.message || "Base RPC observation failed." });
        }

        const inputDecimals = Number.isInteger(quoteDecimals.input) ? quoteDecimals.input : null;
        const outputDecimals = Number.isInteger(quoteDecimals.output) ? quoteDecimals.output : null;
        let sellAmountBaseUnits = null;
        if (inputDecimals !== null) {
          try { sellAmountBaseUnits = parseDecimalAmount(String(input.inputAmount), inputDecimals); }
          catch (error) {
            sources.push({ operation: "zeroex_price_quote", state: "NOT_CHECKED", reason: error?.message || "Input amount could not be represented in token base units." });
          }
        } else {
          sources.push({ operation: "zeroex_price_quote", state: "NOT_CHECKED", reason: "Input token decimals were not verified on Base RPC." });
        }

        if (sellAmountBaseUnits) {
          try {
            mainQuote = await priceInspector({
              chainId: "8453",
              sellToken: inputAddress,
              buyToken: outputAddress,
              sellAmount: sellAmountBaseUnits,
              ...(walletAddress ? { taker: walletAddress } : {}),
              slippageBps: String(input.slippageBps ?? 100)
            });
            const n = normalizedPrice(mainQuote);
            const liveQuoteReady = mainQuote?.provider === "0x-v2" && mainQuote?.dataStatus === "AVAILABLE" &&
              n.liquidityAvailable === true && n.sellToken === inputAddress && n.buyToken === outputAddress &&
              String(n.sellAmount) === String(sellAmountBaseUnits) && positiveNumber(n.buyAmount) !== null;
            sources.push({
              operation: "zeroex_live_price",
              state: liveQuoteReady ? "OBSERVED" : (mainQuote?.dataStatus || "UNAVAILABLE"),
              chain_id: 8453,
              provider: mainQuote?.provider || "0x-v2",
              endpoint: mainQuote?.endpoint || "/swap/allowance-holder/price",
              ...(mainQuote?.reasonCodes?.length ? { reason_codes: mainQuote.reasonCodes } : {}),
              ...(Number.isInteger(mainQuote?.providerHttpStatus) ? { provider_http_status: mainQuote.providerHttpStatus } : {}),
              ...(mainQuote?.providerErrorCode ? { provider_error_code: mainQuote.providerErrorCode } : {}),
              ...(mainQuote?.providerMessage ? { provider_message: mainQuote.providerMessage } : {})
            });
            if (liveQuoteReady && outputDecimals !== null) {
              const quotedAmount = atomicAmountToNumber(n.buyAmount, outputDecimals);
              const providerMinimumAmount = atomicAmountToNumber(n.minBuyAmount, outputDecimals);
              if (quotedAmount !== null) { calcInput.quotedOutputAmount = quotedAmount; liveObservedFields.add("quotedOutputAmount"); }
              if (providerMinimumAmount !== null) {
                calcInput.providerMinimumOutputAmount = providerMinimumAmount;
                calcInput.minimumOutputSource = "0x Swap API v2 minBuyAmount";
              }
              calcInput.slippageBps = Number.isInteger(input.slippageBps) ? input.slippageBps : 100;
            }
            const gas = quoteGas(mainQuote);
            if (gas.gasUnits !== null) { calcInput.gasUnits = gas.gasUnits; liveObservedFields.add("gasUnits"); }
            if (gas.gasPriceGwei !== null) { calcInput.gasPriceGwei = gas.gasPriceGwei; liveObservedFields.add("gasPriceGwei"); }
            else if (positiveNumber(initialRpc?.gasPrice?.gwei) !== null) { calcInput.gasPriceGwei = initialRpc.gasPrice.gwei; liveObservedFields.add("gasPriceGwei"); }
            if (gas.totalNetworkFeeNative !== null) {
              calcInput.providerNetworkFeeNative = gas.totalNetworkFeeNative;
              calcInput.gasCostSource = "0x Swap API v2 totalNetworkFee (native token units)";
              liveObservedFields.add("providerNetworkFeeNative");
            }
            spenderEvidence = quoteSpender(mainQuote);

            const targetUnits = BigInt(sellAmountBaseUnits);
            const referenceUnits = targetUnits / 10n;
            if (liveQuoteReady && referenceUnits > 0n && referenceUnits < targetUnits) {
              try {
                referenceQuote = await priceInspector({
                  chainId: "8453",
                  sellToken: inputAddress,
                  buyToken: outputAddress,
                  sellAmount: referenceUnits.toString(),
                  ...(walletAddress ? { taker: walletAddress } : {}),
                  slippageBps: String(input.slippageBps ?? 100)
                });
                const referenceNormalized = normalizedPrice(referenceQuote);
                const referenceReady = referenceQuote?.provider === "0x-v2" && referenceQuote?.dataStatus === "AVAILABLE" &&
                  referenceNormalized.liquidityAvailable === true && referenceNormalized.sellToken === inputAddress &&
                  referenceNormalized.buyToken === outputAddress && String(referenceNormalized.sellAmount) === referenceUnits.toString() &&
                  positiveNumber(referenceNormalized.buyAmount) !== null;
                const impact = referenceReady ? estimateSizeImpactPct(mainQuote, referenceQuote) : null;
                if (impact !== null) {
                  calcInput.priceImpactPct = impact;
                  liveObservedFields.add("priceImpactPct");
                  calcInput.priceImpactMethod = "0x requested-size indicative rate compared with a same-pair 10%-size reference quote";
                  liveObservations.priceImpact = {
                    status: "ESTIMATED",
                    valuePct: impact,
                    method: "0x requested-size indicative rate compared with a same-pair 10%-size reference quote",
                    referenceSellAmountBaseUnits: referenceUnits.toString(),
                    limitations: ["This is a route-size degradation estimate, not a provider-supplied priceImpact field. Fee/tax and route-composition differences may contribute."]
                  };
                  sources.push({ operation: "zeroex_reference_size_quote", state: "OBSERVED", chain_id: 8453, reference_size_pct: 10 });
                } else {
                  sources.push({ operation: "zeroex_reference_size_quote", state: referenceQuote?.dataStatus || "UNAVAILABLE", chain_id: 8453, reason: "A comparable smaller-size quote was not available." });
                }
              } catch (error) {
                sources.push({ operation: "zeroex_reference_size_quote", state: "UNAVAILABLE", chain_id: 8453, error: error?.message || "Reference quote failed." });
              }
            }
          } catch (error) {
            sources.push({ operation: "zeroex_live_price", state: "UNAVAILABLE", chain_id: 8453, error: error?.message || "0x price lookup failed." });
          }
        }

        const priceJobs = await Promise.all([
          observeAssetUsdPrice({ address: inputAddress, symbol: input.inputAssetSymbol, proxy, now, spotPriceFetcher }),
          observeAssetUsdPrice({ address: outputAddress, symbol: input.outputAssetSymbol || "", proxy, now, spotPriceFetcher }),
          observeAssetUsdPrice({
            address: "0x4200000000000000000000000000000000000006",
            symbol: "ETH", proxy, now, spotPriceFetcher
          }),
          tokenIdentityObservation(inputAddress, proxy, now),
          tokenIdentityObservation(outputAddress, proxy, now),
          Promise.resolve().then(() => tokenSecurityInspector({ chainId: "8453", contractAddress: inputAddress })),
          Promise.resolve().then(() => tokenSecurityInspector({ chainId: "8453", contractAddress: outputAddress })),
          Promise.all([
            { side: "input", address: inputAddress },
            { side: "output", address: outputAddress }
          ].filter(target =>
            ADDRESS_RE.test(target.address || "") && !OFFICIAL_BASE_TOKENS[target.address.toLowerCase()]
          ).map(async target => ({
            ...target,
            ...(await call(proxy, { operation: "contractSecurity", address: target.address }, now))
          })))
        ].map(p => Promise.resolve(p).catch(error => ({ status: "UNAVAILABLE", error: error?.message || "Provider lookup failed." }))));
        [inputPrice, outputPrice, nativePrice] = priceJobs.slice(0, 3);
        identityResults = priceJobs.slice(3, 5);
        securityResults = priceJobs.slice(5, 7);
        const contractAuditResults = Array.isArray(priceJobs[7]) ? priceJobs[7] : [];
        const contractAuditChecks = contractAuditResults.map(result => {
          const raw = result?.ok && isObject(result.body) ? result.body : null;
          const addressMatches = raw?.chain_id === 8453 &&
            String(raw?.token_address || "").toLowerCase() === String(result.address || "").toLowerCase();
          const status = addressMatches && CONTRACT_AUDIT_STATUSES.has(raw?.status)
            ? raw.status : "UNVERIFIED";
          return {
            side: result.side,
            tokenAddress: result.address,
            status,
            evidence: Array.isArray(raw?.evidence) ? raw.evidence : [],
            reasonCode: raw?.reason_code || null,
            buyTaxPct: finite(raw?.buy_tax_pct),
            sellTaxPct: finite(raw?.sell_tax_pct),
            observedAt: nowIso(),
            error: result.ok ? null : (result.source?.error || "Contract-security observation unavailable.")
          };
        });
        const contractAuditStatus = contractAuditChecks.length === 0 ? "NOT_CHECKED"
          : contractAuditChecks.some(check => check.status === "CONTRACT_SECURITY_RISK") ? "CONTRACT_SECURITY_RISK"
          : contractAuditChecks.some(check => check.status === "CONTRACT_SECURITY_CAUTION") ? "CONTRACT_SECURITY_CAUTION"
          : contractAuditChecks.every(check => check.status === "NO_CONTRACT_RISK_SIGNAL_DETECTED") ? "NO_CONTRACT_RISK_SIGNAL_DETECTED"
          : "UNVERIFIED";
        calcInput.contractAuditStatus = contractAuditStatus;
        if (contractAuditChecks.length) liveObservedFields.add("contractAuditStatus");
        liveObservations.contractAudit = { status: contractAuditStatus, checks: contractAuditChecks };
        for (const check of contractAuditChecks) {
          sources.push({
            operation: check.side + "_contract_audit",
            state: check.status,
            provider: "PayGuard StockShield contract-security",
            chain_id: 8453,
            token_address: check.tokenAddress,
            evidence: check.evidence,
            ...(check.reasonCode ? { reason_code: check.reasonCode } : {}),
            ...(check.error ? { error: check.error } : {}),
            observed_at: check.observedAt
          });
        }
        for (const [operation, observation] of [
          ["input_asset_usd_price", inputPrice],
          ["output_asset_usd_price", outputPrice],
          ["native_asset_usd_price", nativePrice],
          ["input_token_identity", identityResults[0]],
          ["output_token_identity", identityResults[1]],
          ["input_token_security", securityResults[0]],
          ["output_token_security", securityResults[1]]
        ]) {
          const isPrice = operation.endsWith("_usd_price");
          const isIdentity = operation.endsWith("_token_identity");
          const unavailable = observation?.status === "UNAVAILABLE" ||
            observation?.source?.state === "UNAVAILABLE" ||
            ["UNAVAILABLE", "ERROR", "NOT_CONFIGURED", "RATE_LIMITED"].includes(String(observation?.dataStatus || "").toUpperCase());
          sources.push({
            operation,
            state: unavailable || (isPrice && positiveNumber(observation?.priceUsd) === null) ? "UNAVAILABLE" : "OBSERVED",
            provider: observation?.provider || (typeof observation?.source === "string" ? observation.source : observation?.source?.operation) || null,
            ...(observation?.status ? { evidence_status: observation.status } : {}),
            ...(isIdentity ? { identity_status: observation?.status || "NOT_CHECKED" } : {}),
            ...(operation.endsWith("_token_security") && observation?.verdict ? { verdict: observation.verdict, risk_level: observation.riskLevel || "UNKNOWN" } : {}),
            observed_at: observation?.observedAt || observation?.checkedAt || nowIso(),
            ...(observation?.error ? { error: observation.error } : {})
          });
        }

        if (positiveNumber(inputPrice?.priceUsd) !== null) { calcInput.inputAssetPriceUsd = inputPrice.priceUsd; calcInput.inputAssetPriceSource = inputPrice.provider || "StockShield market"; liveObservedFields.add("inputAssetPriceUsd"); }
        else if (positiveNumber(input.inputAssetPriceUsd) === null) delete calcInput.inputAssetPriceUsd;
        if (positiveNumber(outputPrice?.priceUsd) !== null) { calcInput.outputAssetPriceUsd = outputPrice.priceUsd; calcInput.outputAssetPriceSource = outputPrice.provider || "StockShield market"; liveObservedFields.add("outputAssetPriceUsd"); }
        else if (positiveNumber(input.outputAssetPriceUsd) === null) delete calcInput.outputAssetPriceUsd;
        if (positiveNumber(nativePrice?.priceUsd) !== null) { calcInput.nativeTokenPriceUsd = nativePrice.priceUsd; calcInput.nativeTokenPriceSource = nativePrice.provider || "StockShield market"; liveObservedFields.add("nativeTokenPriceUsd"); }
        else if (positiveNumber(input.nativeTokenPriceUsd) === null) delete calcInput.nativeTokenPriceUsd;

        const raw = quoteRaw(mainQuote);
        const feeComponents = [raw?.fees?.zeroExFee, raw?.fees?.integratorFee].filter(isObject);
        let totalProtocolFeeUsd = 0;
        let pricedFeeComponents = 0;
        for (let index = 0; index < feeComponents.length; index++) {
          const fee = feeComponents[index];
          if (typeof fee.token !== "string" || !ADDRESS_RE.test(fee.token) || !/^\d+$/.test(String(fee.amount ?? ""))) continue;
          if (BigInt(String(fee.amount)) === 0n) { pricedFeeComponents++; continue; }
          const feeToken = fee.token.toLowerCase();
          let resolvedDecimals = feeToken === inputAddress ? quoteDecimals.input : feeToken === outputAddress ? quoteDecimals.output : null;
          let feePrice = feeToken === inputAddress ? inputPrice?.priceUsd : feeToken === outputAddress ? outputPrice?.priceUsd : null;
          if (resolvedDecimals === null) {
            try {
              const metadataObservation = await walletStateReader({ tokenAddress: feeToken });
              if (Number.isInteger(metadataObservation?.inputTokenDecimals) &&
                  metadataObservation.inputTokenDecimals >= 0 && metadataObservation.inputTokenDecimals <= 36) {
                resolvedDecimals = metadataObservation.inputTokenDecimals;
              }
              sources.push({
                operation: "base_rpc_protocol_fee_token_decimals",
                state: resolvedDecimals === null ? (metadataObservation?.status || "UNAVAILABLE") : "OBSERVED",
                chain_id: 8453,
                token_address: feeToken,
                ...(metadataObservation?.errors?.length ? { errors: metadataObservation.errors } : {})
              });
            } catch (error) {
              sources.push({ operation: "base_rpc_protocol_fee_token_decimals", state: "UNAVAILABLE", chain_id: 8453, token_address: feeToken, error: error?.message || "Fee token decimals unavailable." });
            }
          }
          if (positiveNumber(feePrice) === null) {
            const observed = await readMarketUsdPrice(proxy, feeToken, now);
            feePrice = observed.priceUsd;
            sources.push({
              operation: "protocol_fee_token_usd_price",
              state: observed.status,
              provider: observed.provider || null,
              observed_at: observed.checkedAt || nowIso(),
              token_address: feeToken
            });
          }
          const feeAmount = atomicAmountToNumber(String(fee.amount), resolvedDecimals);
          if (feeAmount !== null && positiveNumber(feePrice) !== null) {
            totalProtocolFeeUsd += feeAmount * feePrice;
            pricedFeeComponents++;
          }
        }
        if (pricedFeeComponents === feeComponents.length && pricedFeeComponents > 0) { calcInput.protocolFeeUsd = totalProtocolFeeUsd; liveObservedFields.add("protocolFeeUsd"); }


        const spenderAddress = spenderEvidence?.address || null;
        try {
          finalRpc = await walletStateReader({
            ...(walletAddress ? { walletAddress } : {}),
            tokenAddress: inputAddress,
            outputTokenAddress: outputAddress,
            ...(spenderAddress ? { spenderAddress } : {})
          });
          sources.push({
            operation: "base_rpc_wallet_balance_allowance_and_spender_code",
            state: finalRpc?.status || "UNAVAILABLE",
            chain_id: 8453,
            observed_at: finalRpc?.observedAt || nowIso(),
            ...(finalRpc?.errors?.length ? { errors: finalRpc.errors } : {})
          });
        } catch (error) {
          sources.push({ operation: "base_rpc_wallet_balance_allowance_and_spender_code", state: "UNAVAILABLE", chain_id: 8453, error: error?.message || "Base RPC wallet observations failed." });
        }

        const inputIdentity = identityResults[0]?.status || "NOT_CHECKED";
        const outputIdentity = identityResults[1]?.status || "NOT_CHECKED";
        const identityWasObserved = identityResults.some(item => typeof item?.source === "string" || item?.source?.state === "OBSERVED");
        if (identityWasObserved) {
          calcInput.tokenIdentityStatus = inputIdentity === "VERIFIED" && outputIdentity === "VERIFIED"
            ? "VERIFIED"
            : [inputIdentity, outputIdentity].includes("UNVERIFIED") ? "UNVERIFIED"
              : [inputIdentity, outputIdentity].some(status => status === "PARTIAL" || status === "VERIFIED") ? "PARTIAL" : "NOT_CHECKED";
          liveObservedFields.add("tokenIdentityStatus");
        } else if (input.tokenIdentityStatus === undefined) calcInput.tokenIdentityStatus = "NOT_CHECKED";
        // Contract-audit status is populated only from the live StockShield contract-security
        // response above. Caller-supplied values are discarded before any calculation.
        const spenderCodeVerified = finalRpc?.spender?.status === "OBSERVED" && finalRpc?.spender?.hasCode === true;
        const canonicalSpender = spenderEvidence?.allowanceTarget === ZEROEX_ALLOWANCE_HOLDER_BASE.toLowerCase();
        const spenderReportedConsistently = !spenderEvidence?.issueSpender || spenderEvidence.issueSpender === ZEROEX_ALLOWANCE_HOLDER_BASE.toLowerCase();
        if (spenderEvidence?.address) {
          calcInput.spenderStatus = canonicalSpender && spenderCodeVerified && spenderReportedConsistently ? "VERIFIED" : "UNVERIFIED";
          liveObservedFields.add("spenderStatus");
        } else if (input.spenderStatus === undefined) calcInput.spenderStatus = "NOT_CHECKED";

        if (finalRpc?.inputTokenBalance?.status === "OBSERVED" && Number.isFinite(finalRpc.inputTokenBalance.amount)) {
          calcInput.inputWalletBalance = finalRpc.inputTokenBalance.amount;
          liveObservedFields.add("inputWalletBalance");
        }
        if (finalRpc?.nativeBalance?.status === "OBSERVED" && Number.isFinite(finalRpc.nativeBalance.amount)) {
          calcInput.nativeWalletBalance = finalRpc.nativeBalance.amount;
          liveObservedFields.add("nativeWalletBalance");
        }
        if (calcInput.gasPriceGwei === undefined && positiveNumber(finalRpc?.gasPrice?.gwei) !== null) {
          calcInput.gasPriceGwei = finalRpc.gasPrice.gwei;
          liveObservedFields.add("gasPriceGwei");
        }
        if (finalRpc?.allowance?.status === "OBSERVED") {
          calcInput.unlimitedApproval = finalRpc.allowance.unlimited === true;
          calcInput.approvalExposureSource = "Base RPC current allowance(owner, spender)";
          liveObservedFields.add("unlimitedApproval");
          if (Number.isFinite(finalRpc.allowance.amount)) { calcInput.approvalAmount = finalRpc.allowance.amount; liveObservedFields.add("approvalAmount"); }
          else if (input.approvalAmount === undefined) delete calcInput.approvalAmount;
          if (input.approvalTokenPriceUsd === undefined && positiveNumber(calcInput.inputAssetPriceUsd) !== null) {
            calcInput.approvalTokenPriceUsd = calcInput.inputAssetPriceUsd;
            sources.push({ operation: "approval_token_usd_price", state: "DERIVED", from: liveObservedFields.has("inputAssetPriceUsd") ? "independent asset USD price" : "caller-supplied input asset USD price" });
          }
        }
        liveObservations.tokenResolution = tokenResolution;
        liveObservations.usdPrices = { input: inputPrice, output: outputPrice, nativeGasToken: nativePrice };
        liveObservations.zeroExPrice = mainQuote ? {
          provider: mainQuote.provider,
          dataStatus: mainQuote.dataStatus,
          verdict: mainQuote.verdict,
          sellAmount: normalizedPrice(mainQuote).sellAmount,
          buyAmount: normalizedPrice(mainQuote).buyAmount,
          minBuyAmount: normalizedPrice(mainQuote).minBuyAmount,
          liquidityAvailable: normalizedPrice(mainQuote).liquidityAvailable,
          fees: normalizedPrice(mainQuote).fees,
          gas: quoteRaw(mainQuote).gas ?? null,
          gasPriceWei: quoteRaw(mainQuote).gasPrice ?? null,
          totalNetworkFeeWei: quoteRaw(mainQuote).totalNetworkFee ?? null,
          reasonCodes: Array.isArray(mainQuote.reasonCodes) ? mainQuote.reasonCodes : [],
          providerHttpStatus: mainQuote.providerHttpStatus ?? null,
          providerErrorCode: mainQuote.providerErrorCode ?? null,
          providerMessage: mainQuote.providerMessage ?? null
        } : null;
        liveObservations.wallet = walletAddress ? {
          nativeBalance: finalRpc?.nativeBalance || null,
          inputTokenBalance: finalRpc?.inputTokenBalance || null,
          allowance: finalRpc?.allowance || null
        } : { status: "NOT_REQUESTED", reason: "A wallet address was not supplied; wallet-specific checks remain NOT_CHECKED." };
        liveObservations.spender = {
          reported: spenderEvidence,
          onchain: finalRpc?.spender || null,
          status: calcInput.spenderStatus
        };
        liveObservations.tokenSecurity = securityResults.map((item, index) => ({
          tokenAddress: index === 0 ? inputAddress : outputAddress,
          verdict: item?.verdict || "UNVERIFIED",
          riskLevel: item?.riskLevel || "UNKNOWN",
          dataStatus: item?.dataStatus || item?.status || "UNAVAILABLE",
          reasonCodes: Array.isArray(item?.reasonCodes) ? item.reasonCodes : [],
          coverage: item?.verdict === "PASS" && String(item?.dataStatus || "").toUpperCase() === "AVAILABLE"
            ? "COVERED"
            : (["EMPTY_RESULT", "INCOMPLETE"].includes(String(item?.dataStatus || "").toUpperCase()) ? "NOT_COVERED_BY_PROVIDER" : "UNAVAILABLE"),
          missingEvidenceIsNotSafe: true,
          findings: Array.isArray(item?.findings) ? item.findings : []
        }));
        liveObservations.tokenIdentity = [
          { tokenAddress: inputAddress, ...identityResults[0] },
          { tokenAddress: outputAddress, ...identityResults[1] }
        ];
      }

      // Coinbase tokenized stocks require the backend's issuer NAV/oracle evidence.
      // Only an explicitly current, clean oracle may satisfy this check.
      if (stockOracleRequired) {
        try {
          const inspection = await call(proxy, { operation: "inspect", address: outputAddress }, now);
          const oracle = inspection?.body?.evidence?.oracle;
          const freshness = isObject(oracle?.freshness) ? oracle.freshness : null;
          const oracleStatus = typeof oracle?.status === "string" ? oracle.status : "UNAVAILABLE";
          const classification = typeof freshness?.classification === "string" ? freshness.classification : "UNKNOWN";
          const referenceUpdatedAt = typeof oracle?.reference_updated_at === "string"
            ? oracle.reference_updated_at
            : (typeof oracle?.referenceUpdatedAt === "string" ? oracle.referenceUpdatedAt : null);
          const backendAgeSeconds = Number.isFinite(freshness?.age_seconds) && freshness.age_seconds >= 0
            ? freshness.age_seconds : null;
          const referenceEpochMs = referenceUpdatedAt ? Date.parse(referenceUpdatedAt) : Number.NaN;
          const observedEpochMs = Date.parse(nowIso());
          const derivedAgeSeconds = Number.isFinite(referenceEpochMs) && Number.isFinite(observedEpochMs) &&
            referenceEpochMs <= observedEpochMs
            ? Math.floor((observedEpochMs - referenceEpochMs) / 1000) : null;
          const ageSeconds = backendAgeSeconds ?? derivedAgeSeconds;
          const evidenceCodes = Array.isArray(oracle?.evidence) ? oracle.evidence.filter(code => typeof code === "string") : [];
          const explicitFreshnessReason = typeof freshness?.blocking_reason === "string" && freshness.blocking_reason
            ? freshness.blocking_reason
            : evidenceCodes.find(code => /^COINBASE_NAV_(?:STALE|HELD_MARKET_CLOSED|NOT_UPDATED_SINCE_MARKET_REOPENED|TIMESTAMP_INVALID|SCHEDULE_UNAVAILABLE)$/.test(code)) || null;
          // COINBASE_NAV_READ is an operation/source marker, not a freshness verdict.
          const blockingReason = explicitFreshnessReason ||
            (oracleStatus === "ORACLE_STALE" ? "COINBASE_NAV_STALE" :
              (oracleStatus === "UNVERIFIED" ? "COINBASE_NAV_UNVERIFIED" : null));
          const freshnessMetadataStatus = freshness && typeof freshness.classification === "string"
            ? "AVAILABLE" : "MISSING";
          const cleanCurrent = inspection?.ok === true && oracleStatus === "NO_DIVERGENCE_DETECTED" &&
            freshnessMetadataStatus === "AVAILABLE" && classification === "CURRENT" &&
            freshness?.blocking_reason == null;
          liveObservations.stockOracle = {
            tokenAddress: outputAddress,
            status: oracleStatus,
            classification,
            freshnessMetadataStatus,
            source: oracle?.reference_source || freshness?.source || null,
            referenceUpdatedAt,
            ageSeconds,
            ageSecondsSource: backendAgeSeconds !== null ? "BACKEND_SCHEDULE_FRESHNESS" :
              (derivedAgeSeconds !== null ? "REFERENCE_TIMESTAMP_DELTA" : "UNAVAILABLE"),
            openMarketSecondsSinceUpdate: Number.isFinite(freshness?.open_market_seconds_since_update)
              ? freshness.open_market_seconds_since_update : null,
            heartbeatSeconds: Number.isFinite(freshness?.heartbeat_seconds) ? freshness.heartbeat_seconds : null,
            graceSeconds: Number.isFinite(freshness?.grace_seconds) ? freshness.grace_seconds : null,
            blockingReason,
            verified: cleanCurrent
          };
          sources.push({
            operation: "stockshield_issuer_nav_oracle",
            state: cleanCurrent ? "VERIFIED" : oracleStatus,
            classification,
            blocking_reason: liveObservations.stockOracle.blockingReason,
            reference_updated_at: liveObservations.stockOracle.referenceUpdatedAt,
            age_seconds: liveObservations.stockOracle.ageSeconds,
            freshness_metadata_state: liveObservations.stockOracle.freshnessMetadataStatus,
            age_seconds_source: liveObservations.stockOracle.ageSecondsSource,
            observed_at: nowIso()
          });
          if (!cleanCurrent) {
            if (inspection?.ok !== true || !isObject(oracle)) stockOracleWarning = "STOCK_ORACLE_EVIDENCE_UNAVAILABLE";
            else if (oracleStatus === "ORACLE_STALE" || classification === "OVERDUE") stockOracleWarning = "STOCK_ORACLE_STALE";
            else if (oracleStatus === "PRICE_ORACLE_RISK" || oracleStatus === "RISK_DETECTED") stockOracleWarning = "STOCK_ORACLE_RISK_DETECTED";
            else stockOracleWarning = "STOCK_ORACLE_NOT_VERIFIED";
          }
        } catch (error) {
          stockOracleWarning = "STOCK_ORACLE_EVIDENCE_UNAVAILABLE";
          liveObservations.stockOracle = {
            tokenAddress: outputAddress, status: "UNAVAILABLE", classification: "UNKNOWN",
            verified: false, error: String(error?.message || "StockShield oracle inspection failed.").slice(0, 200)
          };
          sources.push({ operation: "stockshield_issuer_nav_oracle", state: "UNAVAILABLE", error: liveObservations.stockOracle.error, observed_at: nowIso() });
        }
      }

      const callerSourceFields = [
        ["inputAmount", "input_amount"],
        ["inputAssetPriceUsd", "input_asset_usd_price"],
        ["quotedOutputAmount", "quoted_output_amount"],
        ["outputAssetPriceUsd", "output_asset_usd_price"],
        ["gasUnits", "gas_units"],
        ["gasPriceGwei", "gas_price"],
        ["nativeTokenPriceUsd", "native_asset_usd_price"],
        ["protocolFeeUsd", "protocol_fee"],
        ["slippageBps", "slippage_tolerance"],
        ["priceImpactPct", "price_impact"],
        ["inputWalletBalance", "input_token_balance"],
        ["nativeWalletBalance", "native_token_balance"],
        ["unlimitedApproval", "approval_allowance"],
        ["approvalAmount", "approval_amount"],
        ["approvalTokenPriceUsd", "approval_token_usd_price"]
      ];
      for (const [field, operation] of callerSourceFields) {
        if (input[field] !== undefined && !liveObservedFields.has(field)) {
          sources.push({ operation, state: "CALLER_SUPPLIED", field, observed_at: nowIso() });
        }
      }
      if (canObserveSwap && input.slippageBps === undefined && mainQuote?.provider === "0x-v2") {
        sources.push({ operation: "slippage_tolerance", state: "DEFAULTED", value_bps: 100, note: "Default 1% tolerance used for the indicative 0x price query." });
      }
      if (input.transactionType === "swap" && input.priceImpactPct === undefined && !liveObservedFields.has("priceImpactPct")) {
        sources.push({ operation: "route_size_price_impact", state: "UNAVAILABLE", note: "A same-pair smaller-size reference quote was not available; no impact was inferred from pool liquidity." });
      }

      const provenanceOf = (field, observedKey) => liveObservedFields.has(field) || (observedKey && liveObservedFields.has(observedKey))
        ? "FRESHLY_OBSERVED"
        : (input[field] !== undefined ? "CALLER_SUPPLIED" : "NOT_CHECKED");
      liveObservations.evidenceProvenance = {
        tokenIdentity: provenanceOf("tokenIdentityStatus"),
        // No PayGuard provider establishes source-code audit status; it can only be caller-supplied.
        contractAudit: input.contractAuditStatus !== undefined ? "CALLER_SUPPLIED" : "NOT_CHECKED",
        spender: provenanceOf("spenderStatus"),
        tokenSecurity: securityResults.length ? "FRESHLY_OBSERVED_BY_GOPLUS" : "NOT_CHECKED"
      };
      if (input.contractAuditStatus !== undefined) {
        sources.push({ operation: "contract_audit", state: "CALLER_SUPPLIED", field: "contractAuditStatus", observed_at: null,
          note: "Caller-supplied audit evidence; PayGuard did not observe or verify it." });
      }

      const tokenSecurityRisk = securityResults.some(item =>
        item?.verdict === "BLOCK" || item?.verdict === "REVIEW" ||
        ["HIGH", "CRITICAL"].includes(String(item?.riskLevel || "").toUpperCase())
      );
      const tokenSecurityIncomplete = canObserveSwap && (securityResults.length !== 2 || securityResults.some(item =>
        item?.verdict !== "PASS" || String(item?.dataStatus || "").toUpperCase() !== "AVAILABLE"
      ));
      const result = calculatePreTransactionSafety(calcInput);
      if (!result.valid) return envelope("calculate_pre_transaction_safety", now, {
        status: "INVALID_INPUT", errors: result.errors,
        sources,
        limitations: ["No transaction was executed."]
      });
      const { status, ...data } = result;
      if (isObject(data.security)) {
        if (resolutionBlocked) {
          data.security.warnings = [...data.security.warnings, "TOKEN_ADDRESS_RESOLUTION_FAILED"];
          data.security.assessment = "REVIEW";
        }
        if (tokenSecurityRisk) data.security.warnings = [...data.security.warnings, "TOKEN_SECURITY_RISK_DETECTED"];
        else if (tokenSecurityIncomplete) data.security.warnings = [...data.security.warnings, "TOKEN_SECURITY_EVIDENCE_INCOMPLETE"];
        if (tokenSecurityRisk || tokenSecurityIncomplete || stockOracleWarning) data.security.assessment = "REVIEW";
        if (stockOracleWarning && !data.security.warnings.includes(stockOracleWarning)) data.security.warnings.push(stockOracleWarning);
      }
      // Evidence this gate cannot establish itself can never produce a PASS.
      const unverifiedByGate = [];
      if (input.contractAuditStatus !== undefined) unverifiedByGate.push("CONTRACT_AUDIT_CALLER_SUPPLIED");
      if (input.transactionType === "swap" && !stockOracleRequired) unverifiedByGate.push("ORACLE_NOT_CHECKED_BY_THIS_GATE");
      Object.assign(data, decidePreTransaction([...(data.security?.warnings || []), ...unverifiedByGate], data.security?.assessment));
      return envelope("calculate_pre_transaction_safety", now, {
        status: tokenSecurityRisk || stockOracleWarning ? "REVIEW" : tokenSecurityIncomplete && status === "OK" ? "PARTIAL" : status,
        data,
        sources: [
          ...sources,
          { operation: "deterministic_pre_transaction_calculation", state: "COMPUTED" }
        ],
        extra: {
          decision: data.decision,
          warnings: data.warnings || [],
          review_reasons: [...new Set([...(Array.isArray(data.warnings) ? data.warnings : []), ...(Array.isArray(data.security?.warnings) ? data.security.warnings : [])])]
            .filter(reason => !(data.blocking_reasons || []).includes(reason)),
          blocking_reasons: data.blocking_reasons || []
        },
        limitations: [
          ...result.limitations,
          ...(liveObservations.priceImpact ? liveObservations.priceImpact.limitations : []),
          ...(input.contractAuditStatus !== undefined ? ["Contract-audit status is caller-supplied and was not independently verified by PayGuard; GoPlus token-risk findings are not an audit."] : []),
          ...(canObserveSwap && securityResults.some(item => ["EMPTY_RESULT", "INCOMPLETE"].includes(String(item?.dataStatus || "").toUpperCase()))
            ? ["GoPlus has no complete security record for at least one token; missing security evidence is unknown, not safe."] : []),
          ...(stockOracleRequired ? ["Coinbase tokenized-stock NAV is reported as a measured warning when stale, held, missing or unverified; explicit acknowledgement is required. Missing executable quotes and confirmed safety violations remain hard blocks."] : []),
          "Independent Coinbase spot and StockShield market prices are USD references, not executable swap prices.",
          "The 0x /price endpoint is indicative and is not a firm quote, transaction simulation or guarantee of execution output.",
          "NO_CONTRACT_RISK_SIGNAL_DETECTED means only the configured StockShield contract checks observed no signal; it is not a complete source-code audit or proof of legal backing or custody.",
          "Wallet balances and allowances are queried only when a wallet address is voluntarily supplied."
        ],
        extra: {
          warnings: data.security.warnings,
          safety_assessment: data.security.assessment,
          decision: data.decision,
          blocking_reasons: data.blocking_reasons,
          execution_performed: false,
          live_observations: { ...liveObservations, ...(tokenResolution.input || tokenResolution.output ? { tokenResolution } : {}) }
        }
      });
    }
  })];
}
function freezeTool(def) {
  const run = async input => def.run(isObject(input) ? input : {});
  return Object.freeze({
    id: def.name,
    name: def.name,
    title: def.title,
    description: def.description,
    inputSchema: def.inputSchema,
    input_schema: def.inputSchema,
    outputSchema: { type: "object" },
    output_schema: { type: "object" },
    // Trade preparation issues a short-lived one-time review record in durable KV.
    // It still never signs, approves, submits or broadcasts, but repeated calls create
    // distinct review links, so these two tools are not read-only or idempotent.
    annotations: Object.freeze({
      readOnlyHint: !["prepare_stock_buy_intent", "prepare_stock_sell_quote"].includes(def.name),
      destructiveHint: false,
      idempotentHint: !["prepare_stock_buy_intent", "prepare_stock_sell_quote"].includes(def.name),
      openWorldHint: true
    }),
    handler: run,
    execute: run,
    run
  });
}

export const STOCKSHIELD_TOOL_NAMES = Object.freeze([
  "search_stocks", "get_stock_details", "get_stock_price", "get_stock_liquidity", "get_stock_market_overview",
  "compare_stock_markets", "verify_stock_contract", "get_stock_nav", "get_stock_risk_report", "analyze_stock_quantitative_risk", "analyze_stock_portfolio_risk", "calculate_position", "calculate_risk",
  "prepare_stock_buy_intent", "get_buy_status", "prepare_stock_sell_quote", "calculate_pre_transaction_safety", "calculate_stock_position_with_atr", "calculate_stock_position_with_historical_risk",
  "get_usdc_funding_options", "prepare_usdc_funding_quote"
]);
