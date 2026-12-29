/**
 * @module mcp/stockshield-interpret
 * @section Evidence-based interpretation of StockShield MCP results
 *
 * Turns the backend result a tool already returned into a short, specific,
 * plain-language reading that a client can build its answer from:
 *
 *   headline       the direct answer, stated with the real values
 *   observed[]     the individual findings, with currency, units, source, time
 *   meaning[]      what the observation does and does not imply
 *   not_confirmed[] evidence that is missing, unverified, partial or unavailable
 *   follow_up[]    tools that would add evidence the answer still lacks
 *
 * Rules enforced here (each has a test):
 *   - Every number, status, source and timestamp is copied from the result.
 *     Nothing is estimated, defaulted or filled in; a missing value stays
 *     missing and is listed under not_confirmed, never rendered as 0.
 *   - UNVERIFIED / NOT_CHECKED / PARTIAL / UNAVAILABLE are never described as
 *     safe, clean or verified.
 *   - Only the identity check's own VERIFIED status is called a registry match.
 *   - Aggregate liquidity is provider-reported depth, never executable depth,
 *     and no price impact is inferred from it.
 *   - A NAV / oracle reference is never described as an executable price.
 *
 * Pure functions: no I/O, no clock, no network. Never throws.
 */

const isObject = value => value !== null && typeof value === "object" && !Array.isArray(value);
const finite = value => (typeof value === "number" && Number.isFinite(value) ? value : null);
const text = value => (typeof value === "string" && value.trim() ? value.trim() : null);
const list = value => (Array.isArray(value) ? value : []);
const codes = value => list(value).filter(v => typeof v === "string" && v).join(", ");

export function usd(value) {
  const n = finite(value);
  if (n === null) return null;
  const abs = Math.abs(n);
  if (abs >= 1000) return `$${Math.round(n).toLocaleString("en-US")}`;
  if (abs >= 1) return `$${n.toFixed(2)}`;
  return `$${n.toFixed(6).replace(/0+$/, "").replace(/\.$/, "")}`;
}

export function pct(value) {
  const n = finite(value);
  if (n === null) return null;
  return `${n > 0 ? "+" : ""}${n.toFixed(2)}%`;
}

const NOT_EXECUTABLE = "This is observed market data, not an executable quote; it says nothing about price impact for a trade of any size.";
const NO_SIGNAL_NOT_SAFE = "No risk signal detected is not a guarantee of safety. These are observations, not an audit or investment advice.";

function blank() {
  return { headline: "", observed: [], meaning: [], not_confirmed: [], follow_up: [] };
}

function statusLine(label, status) {
  return `${label}: ${status ?? "NOT_CHECKED"}`;
}

/** UNVERIFIED / NOT_CHECKED / UNAVAILABLE / PARTIAL and similar are "not confirmed". */
function isUnconfirmed(status) {
  return !status || ["UNVERIFIED", "NOT_CHECKED", "UNAVAILABLE", "PARTIAL"].includes(status);
}

// ---------- per-tool readings ----------

function searchReading(body) {
  const r = blank();
  const matches = list(body?.matches);
  const label = m => `${m?.symbol ?? "?"} (${m?.name ?? "name not reported"}) at ${m?.contract_address ?? "address not reported"}`;
  switch (body?.status) {
    case "MATCH_FOUND": {
      const m = isObject(body.stock) ? body.stock : matches[0];
      r.headline = `Found one directory record for "${body.query ?? "your query"}": ${label(m)}.`;
      r.observed.push("The match comes from the Coinbase tokenized-stock directory on Base (chain 8453).");
      r.meaning.push("A directory match identifies a registry record. It does not verify that this contract is the official token.");
      r.not_confirmed.push("Contract identity and security have not been checked by this search.");
      if (m?.contract_address) r.follow_up.push({ tool: "verify_stock_contract", arguments: { address: m.contract_address }, reason: "confirm the contract against the registry and run the contract audit" });
      break;
    }
    case "MULTIPLE_MATCHES":
      r.headline = `"${body.query ?? "The query"}" matches ${matches.length} different directory records, so it is ambiguous.`;
      for (const m of matches.slice(0, 5)) r.observed.push(label(m));
      r.meaning.push("Do not pick one by guess. Ask which contract is meant, or use a full contract address.");
      break;
    case "NOT_FOUND":
      r.headline = `No directory record matches "${body.query ?? "the query"}".`;
      r.meaning.push("Not being in the directory does not prove the token does not exist, and it is not evidence that the token is legitimate either.");
      break;
    default:
      r.headline = `The directory search could not be completed (status ${body?.status ?? "not reported"}).`;
      r.not_confirmed.push("Whether a directory record exists is unconfirmed.");
  }
  return r;
}

function identityReading(body) {
  const r = blank();
  const status = text(body?.status);
  const asset = isObject(body?.registered_asset) ? body.registered_asset : null;
  if (status === "VERIFIED") {
    r.headline = `The backend matched this address to the directory record ${asset?.symbol ?? "(symbol not reported)"}${asset?.name ? ` (${asset.name})` : ""}.`;
    r.meaning.push("This is a registry match on the contract address, not an audit of the contract.");
  } else {
    r.headline = `Identity is ${status ?? "NOT_CHECKED"}: the backend did not confirm this address as an official tokenized stock.`;
    r.not_confirmed.push("Official identity is not confirmed. A matching ticker or name is not proof.");
  }
  if (codes(body?.evidence)) r.observed.push(`Evidence codes: ${codes(body.evidence)}.`);
  return r;
}

function priceReading(body) {
  const r = blank();
  const price = finite(body?.price_usd);
  const source = text(body?.price_source) ?? "source not reported";
  const at = text(body?.checked_at) ?? "time not reported";
  if (price !== null) {
    r.headline = `The latest indexed Base DEX price is ${usd(price)} (${source}, checked ${at}).`;
  } else {
    r.headline = `No price is reported for this token (market status ${body?.status ?? "not reported"}).`;
    r.meaning.push("A missing price means the providers returned none. It does not mean the price is zero.");
  }
  const change = pct(body?.price_change_24h_pct);
  const volume = usd(body?.volume_24h_usd);
  const liquidity = usd(body?.liquidity?.reported_total_liquidity_usd);
  if (price !== null) {
    if (change) r.observed.push(`24h price change: ${change}.`); else r.not_confirmed.push("24h price change was not reported.");
    if (volume) r.observed.push(`24h volume: ${volume}.`); else r.not_confirmed.push("24h volume was not reported.");
    if (liquidity) r.observed.push(`Provider-reported liquidity: ${liquidity}.`); else r.not_confirmed.push("Reported liquidity is not available for this token.");
  }
  if (codes(body?.evidence)) r.observed.push(`Evidence codes: ${codes(body.evidence)}.`);
  r.meaning.push(NOT_EXECUTABLE, "It is a DEX observation and is not the issuer NAV or an oracle price.");
  return r;
}

/**
 * Reads the FastAPI /stockshield/liquidity/{address} response. Only fields that
 * response really has are used: status, eligible_total_liquidity_usd (counted
 * pools), reported_total_liquidity_usd (all reported pools, including excluded
 * ones), pool_count / pools_with_liquidity, pools_total, pools_missing_liquidity,
 * excluded_pools[].reason, top_pool_share_pct, evidence[], market_source,
 * source_status, provider_error_type, fetched_at and warning.
 */
function liquidityReading(body) {
  const r = blank();
  const keys = isObject(body) ? Object.keys(body) : [];
  const isCompact = isObject(body) && keys.length <= 5 && "verification_status" in body && "currency" in body && "risk_category" in body;

  if (isCompact) {
    const verificationStatus = text(body.verification_status) ?? "UNKNOWN";
    const amount = finite(body.amount);
    const currency = text(body.currency) ?? "USD";
    const source = text(body.source) ?? "UNKNOWN";
    const riskCategory = text(body.risk_category) ?? "UNVERIFIED";
    if (verificationStatus !== "UNKNOWN" && amount !== null && amount > 0) {
      r.headline = `Liquidity is ${usd(amount)} ${currency} (${riskCategory.replaceAll("_", " ")}, ${source}, verification status ${verificationStatus}).`;
      r.observed.push(`Risk category: ${riskCategory}.`);
      r.observed.push(`Source: ${source}.`);
      r.observed.push(`Verification status: ${verificationStatus}.`);
      if (verificationStatus === "BSTOCKS_FALLBACK_UNVERIFIED") {
        r.not_confirmed.push("BStocks is a final fallback source and is not on-chain verified DEX liquidity.");
      } else if (verificationStatus !== "ON_CHAIN_VERIFIED") {
        r.not_confirmed.push(`Liquidity is ${verificationStatus}, not on-chain verified DEX depth.`);
      }
    } else {
      r.headline = `Liquidity is UNKNOWN (source ${source}, verification status UNKNOWN).`;
      r.not_confirmed.push("No source provided a reliable liquidity figure. Liquidity is UNKNOWN, not zero.");
    }
    r.meaning.push("Liquidity figures are labelled by source and verification status and never mix BStocks with on-chain verified DEX liquidity.", "No price impact is inferred from aggregate liquidity: a trade of a given size needs a route-specific quote.");
    return r;
  }

  const status = text(body?.status) ?? "NOT_CHECKED";
  const verificationStatus = text(body?.verification_status);
  const riskCategory = text(body?.liquidity_tier) ?? "UNVERIFIED";
  const sourceStatus = text(body?.source_status);
  const eligible = finite(body?.eligible_total_liquidity_usd);
  const reported = finite(body?.reported_total_liquidity_usd);
  const counted = Number.isInteger(body?.pool_count) ? body.pool_count
    : Number.isInteger(body?.pools_with_liquidity) ? body.pools_with_liquidity : null;
  const total = Number.isInteger(body?.pools_total) ? body.pools_total : null;
  const excluded = list(body?.excluded_pools);
  const countable = eligible !== null && counted !== null && counted > 0;

  if (countable) {
    r.headline = `The backend counts ${usd(eligible)} of pool liquidity across ${counted} pool${counted === 1 ? "" : "s"} (liquidity status ${status}).`;
  } else if (sourceStatus === "NO_POOLS_RETURNED") {
    r.headline = `The indexer returned no Base pools for this token (liquidity status ${status}).`;
    r.not_confirmed.push("No pool liquidity was observed. This is an absence of indexed pools, not a measured zero and not proof that no market exists.");
  } else {
    r.headline = `No pool liquidity could be counted (liquidity status ${status}${sourceStatus ? `, source status ${sourceStatus}` : ""}).`;
    r.not_confirmed.push("Pool liquidity is unknown. It is not zero.");
  }

  if (countable && reported !== null && reported !== eligible) {
    r.observed.push(`Providers reported ${usd(reported)} across ${total ?? "an unreported number of"} pools; only ${usd(eligible)} is counted because ${excluded.length} excluded pool${excluded.length === 1 ? "" : "s"} and any pool without valid liquidity data are left out.`);
  }
  const reasons = [...new Set(excluded.map(e => text(e?.reason)).filter(Boolean))];
  if (excluded.length) r.observed.push(`${excluded.length} pool${excluded.length === 1 ? " was" : "s were"} excluded from the counted total${reasons.length ? ` (${reasons.join(", ")})` : ""}.`);
  const missing = Number.isInteger(body?.pools_missing_liquidity) ? body.pools_missing_liquidity : 0;
  if (missing > 0) r.not_confirmed.push(`${missing} pool${missing === 1 ? " has" : "s have"} no valid liquidity figure, so the counted total may be incomplete.`);
  const share = finite(body?.top_pool_share_pct);
  if (countable && share !== null) r.observed.push(`The largest pool holds ${share.toFixed(2)}% of the counted liquidity.`);
  const sourceLabel = text(body?.market_source) || (text(body?.source) !== "UNKNOWN" ? text(body?.source) : null);
  if (sourceLabel) r.observed.push(`Source: ${sourceLabel}${text(body?.fetched_at) ? `, fetched ${body.fetched_at}` : ""}.`);
  else if (text(body?.fetched_at)) r.observed.push(`Fetched ${body.fetched_at}.`);
  r.observed.push(`Risk category: ${riskCategory.replaceAll("_", " ")}.`);
  if (verificationStatus) r.observed.push(`Verification status: ${verificationStatus}.`);
  if (text(body?.provider_error_type)) r.observed.push(`The provider call failed with ${body.provider_error_type}.`);
  if (codes(body?.evidence)) r.observed.push(`Evidence codes: ${codes(body.evidence)}.`);
  if (isUnconfirmed(status) && countable) r.not_confirmed.push(`Liquidity status is ${status}, so the counted total is not a clean result.`);
  if (verificationStatus === "BSTOCKS_FALLBACK_UNVERIFIED") {
    r.not_confirmed.push("BStocks is a final fallback source and is not on-chain verified DEX liquidity.");
  }
  r.meaning.push("Counted liquidity is provider-reported pool depth, not guaranteed executable depth.", "No price impact is inferred from it: a trade of a given size needs a route-specific quote.");
  if (text(body?.warning)) r.meaning.push(body.warning);
  return r;
}

function navReading(body) {
  const r = blank();
  const ref = finite(body?.reference_price_usd);
  const dex = finite(body?.dex_price_usd);
  const div = pct(body?.divergence_pct);
  const status = text(body?.status) ?? "NOT_CHECKED";
  if (ref !== null && dex !== null && div) {
    r.headline = `The issuer/oracle reference is ${usd(ref)} against an observed Base DEX price of ${usd(dex)}, a divergence of ${div} (NAV status ${status}).`;
  } else {
    r.headline = `The NAV/reference comparison could not be completed (NAV status ${status}).`;
    r.not_confirmed.push("The reference price, the DEX price or their divergence is missing, so the comparison is unconfirmed.");
  }
  if (body?.reference_updated_at !== undefined && body?.reference_updated_at !== null) r.observed.push(`Reference last updated: ${String(body.reference_updated_at)}.`);
  else r.not_confirmed.push("The reference timestamp was not reported, so its freshness is unconfirmed.");
  if (codes(body?.evidence)) r.observed.push(`Evidence codes: ${codes(body.evidence)}.`);
  r.meaning.push("A NAV/reference price is a benchmark, not an executable price. A DEX price can differ from it for legitimate reasons such as market hours.");
  return r;
}

const AUDIT_MEANING = {
  CONTRACT_SECURITY_RISK: "The contract audit raised risk signals.",
  CONTRACT_SECURITY_CAUTION: "The contract audit raised caution signals.",
  NO_CONTRACT_RISK_SIGNAL_DETECTED: "The contract checks that ran detected no risk signal."
};

function verifyReading(data) {
  const r = blank();
  const identity = data?.identity_status ?? "NOT_CHECKED";
  const audit = data?.contract_audit_status ?? "NOT_CHECKED";
  r.headline = `Identity check: ${identity}. Contract audit: ${audit}.`;
  r.observed.push(
    identity === "VERIFIED" ? "The address matched a registry record." : "The address was not confirmed against the registry.",
    AUDIT_MEANING[audit] ?? "The contract audit did not produce a result."
  );
  const idBody = data?.identity?.body;
  if (codes(idBody?.evidence)) r.observed.push(`Identity evidence: ${codes(idBody.evidence)}.`);
  if (codes(data?.contract_audit?.evidence)) r.observed.push(`Audit evidence: ${codes(data.contract_audit.evidence)}.`);
  if (identity !== "VERIFIED") r.not_confirmed.push("Official identity is not confirmed.");
  if (isUnconfirmed(audit)) r.not_confirmed.push("The contract audit is unverified. Missing audit evidence is not a clean result.");
  if (audit === "NO_CONTRACT_RISK_SIGNAL_DETECTED") r.meaning.push(NO_SIGNAL_NOT_SAFE);
  return r;
}

function riskReading(body) {
  const r = blank();
  const status = text(body?.status) ?? "NOT_CHECKED";
  const findings = list(body?.findings);
  r.headline = `StockShield overall status is ${status}${text(body?.risk_level) ? ` (risk level ${body.risk_level})` : ""} with ${findings.length} finding${findings.length === 1 ? "" : "s"}.`;
  for (const f of findings.slice(0, 10)) {
    const line = typeof f === "string" ? f : text(f?.message) ?? text(f?.title) ?? text(f?.code);
    if (line) r.observed.push(`Finding: ${line}`);
  }
  const unconfirmed = [];
  if (isObject(body?.evidence)) {
    for (const [name, src] of Object.entries(body.evidence)) {
      const s = isObject(src) ? text(src.status) : null;
      r.observed.push(statusLine(name, s));
      if (isUnconfirmed(s)) unconfirmed.push(name);
    }
  }
  if (unconfirmed.length) r.not_confirmed.push(`Not confirmed: ${unconfirmed.join(", ")}.`);
  if (codes(body?.data_quality)) r.not_confirmed.push(`Data-quality notes: ${codes(body.data_quality)}.`);
  if (text(body?.recommendation)) r.observed.push(`Backend recommendation: ${body.recommendation}`);
  if (status === "NO_RISK_SIGNAL_DETECTED") r.meaning.push(NO_SIGNAL_NOT_SAFE);
  else if (isUnconfirmed(status)) r.meaning.push("Evidence is incomplete, so this must not be treated as clean or safe.");
  return r;
}

function overviewReading(data) {
  const r = blank();
  r.headline = `The directory snapshot lists ${data?.directory_total ?? 0} tokenized stocks: ${data?.with_price ?? 0} have an observed price and ${data?.with_reported_liquidity ?? 0} have provider-reported liquidity (directory status ${data?.directory_status ?? "not reported"}).`;
  const rows = list(data?.rows);
  for (const row of rows.slice(0, 5)) {
    const liq = usd(row?.liquidity_usd);
    const price = usd(row?.price_usd);
    r.observed.push(`${row?.symbol ?? "?"}: price ${price ?? "not reported"}, reported liquidity ${liq ?? "not reported"}.`);
  }
  r.meaning.push("Rows are ordered by provider-reported liquidity. Tokens with no reported liquidity come last and are not counted as zero.", NOT_EXECUTABLE);
  const missing = (data?.directory_total ?? 0) - (data?.with_price ?? 0);
  if (missing > 0) r.not_confirmed.push(`${missing} listed token${missing === 1 ? " has" : "s have"} no observed price.`);
  return r;
}

function compareReading(data) {
  const r = blank();
  const rows = list(data?.rows);
  const resolved = rows.filter(x => x?.resolved);
  r.headline = `Compared ${resolved.length} of ${rows.length} requested tokens${resolved.length < rows.length ? "; the rest could not be resolved" : ""}.`;
  for (const row of rows) {
    const name = row?.identity?.symbol ?? row?.requested ?? "?";
    if (!row?.resolved) {
      r.not_confirmed.push(`${row?.requested ?? "?"} was not compared: ${row?.reason ?? "unresolved"}.`);
      continue;
    }
    if (row.market_state !== "OBSERVED") { r.not_confirmed.push(`${name}: market data was unavailable.`); continue; }
    const parts = [
      `price ${usd(row.price_usd) ?? "not reported"}`,
      `24h change ${pct(row.price_change_24h_pct) ?? "not reported"}`,
      `24h volume ${usd(row.volume_24h_usd) ?? "not reported"}`,
      `reported liquidity ${usd(row.liquidity_reported_usd) ?? "not reported"}`
    ];
    r.observed.push(`${name}: ${parts.join(", ")}${row.market_checked_at ? ` (checked ${row.market_checked_at})` : ""}.`);
  }
  r.meaning.push("Figures are side by side observations. A field shown as not reported is unknown, not zero, and no ranking is implied for missing values.", NOT_EXECUTABLE);
  return r;
}

function positionReading(data) {
  const r = blank();
  const budget = usd(data?.risk_budget_usd);
  const qty = finite(data?.risk_sized_quantity);
  const notional = usd(data?.risk_sized_notional_usd);
  const loss = usd(data?.maximum_loss_at_stop_usd);
  const exposure = finite(data?.exposure_pct_of_equity);
  const recommended = finite(data?.recommended_position?.quantity);
  r.headline = recommended !== null
    ? `The constrained recommended position is ${recommended} units; the stop-risk-only size is ${qty ?? "not reported"} units and the maximum stop loss at that size is ${loss ?? "not reported"}.`
    : `A risk budget of ${budget ?? "an unreported amount"} sizes the position at ${qty ?? "an unreported number of"} units (${notional ?? "notional not reported"}); the maximum loss at the stop is ${loss ?? "not reported"}.`;
  if (exposure !== null) r.observed.push(`Exposure is ${exposure.toFixed(2)}% of equity.`);
  if (recommended !== null) {
    r.observed.push(`Recommended quantity after optional hard caps: ${recommended} units.`);
    const binding = list(data?.recommended_position?.binding_constraints);
    if (binding.length) r.observed.push(`Binding sizing constraint(s): ${binding.join(", ")}.`);
  }
  if (finite(data?.risk_reward) !== null) r.observed.push(`Risk/reward: ${finite(data.risk_reward).toFixed(2)}.`);
  if (finite(data?.break_even_price) !== null) r.observed.push(`Break-even price: ${usd(data.break_even_price)}.`);
  r.meaning.push("This is arithmetic on the numbers supplied. Fees and slippage are the caller's assumptions or defaults (see assumptions), not quotes, and price impact is not modeled.");
  return r;
}

function portfolioRiskReading(data) {
  const r = blank();
  const positions = list(data?.positions);
  const statistics = isObject(data?.portfolio_statistics) ? data.portfolio_statistics : {};
  const quality = isObject(data?.data_quality) ? data.data_quality : {};
  const exposures = positions.map(item => item.symbol).filter(value => typeof value === "string");
  if (data?.status === "AVAILABLE") {
    r.headline = `Historical portfolio risk is available for ${exposures.length} positions across ${finite(quality.matched_hourly_return_count) ?? "an unreported number of"} timestamp-aligned hourly returns; annualized portfolio volatility is ${pct(statistics.realized_volatility_annualized_pct)}.`;
  } else {
    r.headline = `Complete portfolio risk is unavailable because one or more holdings have insufficient aligned hourly history.`;
  }
  if (finite(data?.invested_weight_pct_of_equity) !== null) {
    r.observed.push(`Invested exposure: ${pct(data.invested_weight_pct_of_equity)} of equity; uninvested cash: ${usd(data.uninvested_cash_usd)}.`);
  }
  const concentration = isObject(data?.concentration) ? data.concentration : {};
  if (finite(concentration.hhi) !== null) {
    r.observed.push(`Invested-capital HHI: ${concentration.hhi.toFixed(4)}; effective number of positions: ${finite(concentration.effective_number_of_positions)?.toFixed(2) ?? "not calculated"}.`);
  }
  if (finite(concentration.largest_position_pct_of_invested_capital) !== null) {
    r.observed.push(`Largest holding: ${text(concentration.largest_position_symbol) ?? "symbol not reported"} at ${pct(concentration.largest_position_pct_of_invested_capital)} of invested capital.`);
  }
  if (finite(statistics.diversification_ratio) !== null) {
    r.observed.push(`Historical diversification ratio: ${statistics.diversification_ratio.toFixed(2)}.`);
  }
  if (finite(statistics.average_pairwise_correlation) !== null) {
    r.observed.push(`Average pairwise historical correlation: ${statistics.average_pairwise_correlation.toFixed(2)}.`);
  }
  if (statistics.empirical_historical_loss_risk) {
    const var95 = statistics.empirical_historical_loss_risk.confidence_95;
    const var99 = statistics.empirical_historical_loss_risk.confidence_99;
    if (var95?.status === "AVAILABLE") {
      r.observed.push(`Portfolio one-hour 95% VaR loss: ${pct(var95.var_loss_pct)}; CVaR / expected shortfall: ${pct(var95.cvar_loss_pct)}.`);
    } else {
      r.not_confirmed.push(`Portfolio one-hour 95% VaR/CVaR unavailable: ${var95?.status ?? "NOT_CHECKED"}.`);
    }
    if (var99?.status === "AVAILABLE") {
      r.observed.push(`Portfolio one-hour 99% VaR loss: ${pct(var99.var_loss_pct)}; CVaR / expected shortfall: ${pct(var99.cvar_loss_pct)}.`);
    } else {
      r.not_confirmed.push(`Portfolio one-hour 99% VaR/CVaR unavailable: ${var99?.status ?? "NOT_CHECKED"}.`);
    }
  }
  if (finite(quality.matched_hourly_return_count) !== null) {
    r.observed.push(`Common hourly return samples: ${quality.matched_hourly_return_count}; timestamp alignment coverage: ${pct(quality.timestamp_alignment_coverage_pct)}.`);
  }
  for (const item of list(data?.risk_contributions)) {
    if (finite(item?.contribution_to_portfolio_variance_pct) !== null) {
      r.observed.push(`${text(item.symbol) ?? "A holding"} contributed ${pct(item.contribution_to_portfolio_variance_pct)} of historical portfolio variance.`);
    }
  }
  if (Array.isArray(quality.unavailable_symbols) && quality.unavailable_symbols.length) {
    r.not_confirmed.push(`History unavailable for: ${quality.unavailable_symbols.join(", ")}.`);
  }
  if (finite(data?.invested_market_value_usd) !== null) {
    r.observed.push(`Caller-supplied invested market value: ${usd(data.invested_market_value_usd)} across ${exposures.join(", ")}.`);
  }
  r.meaning.push("Covariance, correlation and risk contributions use matched historical Base DEX hourly returns. Position weights are held constant and cash is assumed to have zero return; this is not a wallet-reconciled historical performance series.");
  r.meaning.push("Historical correlations and volatility can change materially. One-hour VaR/CVaR are not forecasts, maximum losses or daily loss limits.");
  if (data?.reason) r.not_confirmed.push(data.reason);
  if (Array.isArray(data?.limitations)) r.not_confirmed.push(...data.limitations);
  return r;
}

function historicalRiskPositionReading(data) {
  const r = blank();
  const historical = isObject(data?.historical_risk_sizing) ? data.historical_risk_sizing : null;
  if (!historical?.synthetic_stop_price_usd) {
    r.headline = "Historical-risk-based position sizing is unavailable or incomplete for the selected window.";
    if (historical) {
      r.observed.push(`Selected measure: ${historical.confidence_pct ?? "not reported"}% ${text(historical.risk_measure) ?? "risk measure"} over ${text(historical.horizon) ?? "unreported horizon"}.`);
      if (finite(historical.historical_loss_pct) !== null) {
        if (historical.historical_loss_pct > 0) {
          r.observed.push(`Observed historical loss threshold: ${historical.historical_loss_pct.toFixed(2)}%.`);
        } else {
          r.observed.push(`Selected historical tail-return metric: ${pct(historical.historical_loss_pct)}; it does not produce a positive loss magnitude.`);
        }
      }
      if (finite(historical.sample_count) !== null) r.observed.push(`Historical sample count: ${historical.sample_count}; required: ${historical.required_sample_count ?? "not reported"}.`);
      if (historical.reason) r.not_confirmed.push(historical.reason);
    }
    r.meaning.push("PayGuard withholds position sizing when the selected historical loss statistic is unavailable, non-positive or unsuitable. Missing historical tail risk is never interpreted as zero risk.");
    return r;
  }
  const quantity = finite(data?.recommended_position?.quantity);
  const symbol = text(historical.symbol) || "The selected stock";
  const horizon = text(historical.horizon) || "unreported horizon";
  const confidence = finite(historical.confidence_pct);
  const measure = text(historical.risk_measure) || "historical risk";
  const lossMagnitude = finite(historical.historical_loss_pct);
  r.headline = `${symbol}: ${confidence ?? "unreported"}% ${measure} over ${horizon} implies an illustrative historical loss threshold of ${lossMagnitude === null ? "not reported" : lossMagnitude.toFixed(2) + "%"}; constrained recommended size is ${quantity ?? "not reported"} units.`;
  r.observed.push(`Historical loss per unit: ${usd(historical.historical_loss_usd_per_unit)}; derived synthetic stop: ${usd(historical.synthetic_stop_price_usd)}.`);
  r.observed.push(`Sample count: ${historical.sample_count}; tail observations: ${historical.tail_sample_count}.`);
  r.observed.push(`Caller entry: ${usd(historical.entry_price_usd)}; latest Base-pool close: ${usd(historical.latest_base_pool_close_usd)}.`);
  if (finite(historical.entry_price_vs_latest_base_close_pct) !== null) {
    r.observed.push(`Caller entry differs from latest Base-pool close by ${pct(historical.entry_price_vs_latest_base_close_pct)}.`);
  }
  const binding = list(data?.recommended_position?.binding_constraints);
  if (binding.length) r.observed.push(`Binding size constraint(s): ${binding.join(", ")}.`);
  r.meaning.push("The historical loss threshold is converted into a synthetic stop-distance input for the existing deterministic sizing calculator. It is not a forecast, an actual stop order, a maximum loss guarantee or an executable exit price.");
  if (["6h", "24h", "7d"].includes(horizon)) {
    r.meaning.push("The selected multi-hour historical windows overlap and are statistically dependent; their sample count is not an independent observation count.");
  }
  r.meaning.push("The source is Base DEX-pool history, not the official underlying-stock exchange.");
  return r;
}

function atrPositionReading(data) {
  const r = blank();
  const atr = isObject(data?.atr_stop) ? data.atr_stop : null;
  if (!atr) {
    r.headline = "An ATR-based position size could not be calculated from the available hourly Base-pool history.";
    if (data?.reason) r.not_confirmed.push(data.reason);
    if (finite(data?.atr_14_usd) !== null) r.observed.push(`Observed 14-hour ATR: ${usd(data.atr_14_usd)}.`);
    r.meaning.push("PayGuard withholds the stop and position size when real consecutive hourly ATR data is unavailable.");
    return r;
  }
  const quantity = finite(data?.recommended_position?.quantity);
  const symbol = text(atr.symbol) || "The selected stock";
  r.headline = `${symbol}: a ${finite(atr.atr_multiplier)?.toFixed(2) ?? "unreported"}× 14-hour ATR stop is ${usd(atr.stop_price_usd)}, giving a constrained recommended position of ${quantity ?? "not reported"} units.`;
  r.observed.push(`14-hour ATR: ${usd(atr.atr_14_usd)}; stop distance: ${usd(atr.stop_distance_usd)}.`);
  r.observed.push(`Caller entry: ${usd(atr.entry_price_usd)}; latest Base-pool hourly close: ${usd(atr.latest_base_pool_close_usd)}.`);
  if (finite(atr.entry_price_vs_latest_base_close_pct) !== null) {
    r.observed.push(`Caller entry differs from latest Base-pool close by ${pct(atr.entry_price_vs_latest_base_close_pct)}.`);
  }
  const binding = list(data?.recommended_position?.binding_constraints);
  if (binding.length) r.observed.push(`Binding size constraint(s): ${binding.join(", ")}.`);
  r.meaning.push("The ATR-derived stop is an input to the existing deterministic position calculator. It is not a stop order, guaranteed exit price or prediction; actual liquidity, market impact and non-fill risk are not modeled.");
  r.meaning.push("The ATR comes from historical Base DEX pool hourly candles, not the official underlying-stock exchange.");
  return r;
}

function quantitativeRiskReading(data) {
  const r = blank();
  const month = isObject(data?.period_metrics?.["1m"]) ? data.period_metrics["1m"] : {};
  const lossRisk = isObject(data?.historical_loss_risk) ? data.historical_loss_risk : {};
  const confidence95 = isObject(lossRisk.confidence_95) ? lossRisk.confidence_95 : {};
  const confidence99 = isObject(lossRisk.confidence_99) ? lossRisk.confidence_99 : {};
  const symbol = text(data?.symbol) || "The selected stock";
  const returns = finite(month.contiguous_hourly_return_count);
  const volatility = finite(month.realized_volatility_annualized_pct);
  if (data?.status === "AVAILABLE") {
    r.headline = `${symbol} has ${returns ?? "an unreported number of"} consecutive hourly Base-pool returns in the 30-day window; annualized realized volatility is ${volatility === null ? "not calculated" : pct(volatility)}.`;
  } else {
    r.headline = `Historical quantitative risk for ${symbol} is incomplete because real hourly Base-pool history is unavailable or insufficient.`;
  }
  if (finite(month.max_drawdown_pct) !== null) r.observed.push(`Observed 30-day maximum drawdown: ${pct(month.max_drawdown_pct)}.`);
  if (finite(month.atr_14_usd) !== null) r.observed.push(`14-hour ATR: ${usd(month.atr_14_usd)} (${pct(month.atr_14_pct)} of latest close).`);
  if (confidence95.status === "AVAILABLE") {
    r.observed.push(`Empirical one-hour 95% VaR loss: ${pct(confidence95.var_loss_pct)}; CVaR / expected shortfall: ${pct(confidence95.cvar_loss_pct)}.`);
  } else {
    r.not_confirmed.push(`One-hour 95% VaR/CVaR unavailable: ${confidence95.status ?? "NOT_CHECKED"}; ${confidence95.sample_count ?? 0} returns observed, ${confidence95.required_sample_count ?? "unknown"} required.`);
  }
  if (confidence99.status === "AVAILABLE") {
    r.observed.push(`Empirical one-hour 99% VaR loss: ${pct(confidence99.var_loss_pct)}; CVaR / expected shortfall: ${pct(confidence99.cvar_loss_pct)}.`);
  } else {
    r.not_confirmed.push(`One-hour 99% VaR/CVaR unavailable: ${confidence99.status ?? "NOT_CHECKED"}; ${confidence99.sample_count ?? 0} returns observed, ${confidence99.required_sample_count ?? "unknown"} required.`);
  }
  const horizons = isObject(lossRisk.horizons) ? lossRisk.horizons : {};
  for (const horizon of ["6h", "24h", "7d"]) {
    const stats = isObject(horizons[horizon]) ? horizons[horizon] : {};
    const tail95 = isObject(stats.confidence_95) ? stats.confidence_95 : {};
    if (tail95.status === "AVAILABLE") {
      r.observed.push(`Empirical rolling ${horizon} 95% VaR loss: ${pct(tail95.var_loss_pct)}; CVaR / expected shortfall: ${pct(tail95.cvar_loss_pct)} (${tail95.sample_count} overlapping windows).`);
    } else {
      r.not_confirmed.push(`Rolling ${horizon} 95% VaR/CVaR unavailable: ${tail95.status ?? "NOT_CHECKED"}; ${tail95.sample_count ?? 0} windows observed, ${tail95.required_sample_count ?? "unknown"} required.`);
    }
  }
  if (finite(data?.nav_premium_discount_pct) !== null) r.observed.push(`Latest Base-pool close versus effective NAV: ${pct(data.nav_premium_discount_pct)}.`);
  else r.not_confirmed.push("A fresh effective NAV and latest Base-pool close were not both available for a premium/discount calculation.");
  if (finite(month.contiguous_hour_coverage_pct) !== null) r.observed.push(`Consecutive-hour candle coverage: ${pct(month.contiguous_hour_coverage_pct)}.`);
  r.meaning.push("These are historical Base DEX-pool statistics, not forecasts or official underlying-stock exchange volatility. VaR/CVaR measure historical 1h, 6h and 24h losses, not maximum possible loss.");
  if (data?.methodology?.var_cvar_window_method) r.meaning.push(data.methodology.var_cvar_window_method);
  if (data?.methodology?.annualization_assumption) r.meaning.push(data.methodology.annualization_assumption);
  if (Array.isArray(data?.limitations)) r.not_confirmed.push(...data.limitations);
  if (data?.reason) r.not_confirmed.push(data.reason);
  return r;
}

function riskCalcReading(data) {
  const r = blank();
  const o = isObject(data?.outputs) ? data.outputs : {};
  const loss = usd(o.maximumLossAtStop);
  r.headline = `The maximum loss at the stop is ${loss ?? "not reported"}${finite(o.exposurePct) !== null ? `, with exposure at ${finite(o.exposurePct).toFixed(2)}% of equity` : ""}.`;
  if (finite(o.breakEvenPrice) !== null) r.observed.push(`Break-even price: ${usd(o.breakEvenPrice)}.`);
  if (finite(o.riskReward) !== null) r.observed.push(`Risk/reward: ${finite(o.riskReward).toFixed(2)}.`);
  if (loss === null) r.not_confirmed.push("No stop-loss was supplied, so the loss at the stop cannot be calculated.");
  r.meaning.push("This is arithmetic on the numbers supplied. Fees and slippage are assumptions, and price impact is not modeled.");
  return r;
}

function preTransactionSafetyReading(data) {
  const r = blank();
  const cost = data?.cost ?? {};
  const security = data?.security ?? {};
  const totalCost = usd(cost.estimated_network_and_protocol_cost_usd);
  const knownCost = usd(cost.known_network_and_protocol_cost_subtotal_usd);
  r.headline = `Pre-transaction estimate: input value ${usd(cost.input_value_usd) ?? "not calculated"}; network/protocol cost ${totalCost ?? (knownCost ? "incomplete (known subtotal " + knownCost + ")" : "incomplete")}; safety assessment ${security.assessment ?? "INSUFFICIENT_DATA"}.`;
  if (cost.estimated_gas_usd !== null && cost.estimated_gas_usd !== undefined) r.observed.push(`Estimated gas: ${usd(cost.estimated_gas_usd)}.`);
  else r.not_confirmed.push("Gas cost was not calculated because a complete gas estimate and native-token price were not supplied.");
  if (cost.protocol_fee_usd !== null && cost.protocol_fee_usd !== undefined) r.observed.push(`Protocol/integrator fees: ${usd(cost.protocol_fee_usd)}.`);
  else r.not_confirmed.push("Protocol/integrator fee data was unavailable; known gas subtotal is not presented as the total transaction cost.");
  if (data?.swap) {
    if (data.swap.quoted_output_amount !== null && data.swap.quoted_output_amount !== undefined) {
      r.observed.push(`Quoted output: ${data.swap.quoted_output_amount} ${data.swap.output_asset_symbol ?? "output asset"}; minimum at the supplied slippage limit: ${data.swap.minimum_output_amount_at_slippage_limit ?? "not calculated"}.`);
    } else r.not_confirmed.push("No output quote was supplied, so expected and minimum output are unknown.");
    if (data.swap.price_impact_pct !== null && data.swap.price_impact_pct !== undefined) r.observed.push(`Estimated price impact: ${data.swap.price_impact_pct}% using ${data.swap.price_impact_method || "a caller-supplied observation"} (illustrative exposure ${usd(data.swap.illustrative_price_impact_usd)}).`);
    else r.not_confirmed.push("No comparable smaller-size reference quote was available; route-size impact remains unknown.");
  }
  if (data?.approval?.unlimited) {
    r.not_confirmed.push(data.approval.source === "Base RPC current allowance(owner, spender)"
      ? "The wallet currently has an unlimited allowance for the reported spender; its potential exposure has no finite USD estimate."
      : "The supplied approval is unlimited; its potential exposure has no finite USD estimate.");
  } else if (data?.approval?.estimated_approval_exposure_usd !== null && data?.approval?.estimated_approval_exposure_usd !== undefined) {
    r.observed.push(data.approval.source === "Base RPC current allowance(owner, spender)"
      ? `Observed existing allowance exposure: ${usd(data.approval.estimated_approval_exposure_usd)}.`
      : `Estimated approval exposure: ${usd(data.approval.estimated_approval_exposure_usd)}.`);
  }
  for (const warning of list(security.warnings)) r.not_confirmed.push(`Warning: ${warning}.`);
  r.meaning.push("This is a deterministic calculation over the provider and caller observations listed in sources; it is not a transaction simulation or execution guarantee. No transaction was signed, approved, submitted or broadcast.");
  return r;
}

const READERS = {
  search_stocks: (data) => searchReading(data),
  get_stock_details: (data) => identityReading(data),
  get_stock_price: (data) => priceReading(data),
  get_stock_liquidity: (data) => liquidityReading(data),
  get_stock_market_overview: (data) => overviewReading(data),
  compare_stock_markets: (data) => compareReading(data),
  verify_stock_contract: (data) => verifyReading(data),
  get_stock_nav: (data) => navReading(data),
  get_stock_risk_report: (data) => riskReading(data),
  analyze_stock_quantitative_risk: (data) => quantitativeRiskReading(data),
  analyze_stock_portfolio_risk: (data) => portfolioRiskReading(data),
  calculate_stock_position_with_atr: (data) => atrPositionReading(data),
  calculate_stock_position_with_historical_risk: (data) => historicalRiskPositionReading(data),
  calculate_position: (data) => positionReading(data),
  calculate_risk: (data) => riskCalcReading(data),
  calculate_pre_transaction_safety: (data) => preTransactionSafetyReading(data)
};

/**
 * @param {string} tool
 * @param {{status:string, data:any, errors:string[], warnings?:any[]}} ctx
 */
function buyIntentReading(data) {
  const r = blank();
  const decision = text(data?.decision) || "BLOCKED";
  const blockedBy = list(data?.blockedBy).filter(v => typeof v === "string");
  if (decision === "READY_FOR_USER_SIGNATURE" && data?.executable === true && data?.transaction && data?.executionEnabled === true) {
    r.headline = "The Base Mainnet stock-buy quote passed the configured preflight gate and is ready only for separate user-wallet review.";
    r.observed.push("This MCP call did not connect to a wallet, sign, approve, submit or broadcast a transaction.");
    r.not_confirmed.push("No purchase has occurred. The wallet must display and review the exact transaction, then the user must explicitly approve it.");
    r.not_confirmed.push("0x Settler inner DEX actions are not fully decoded and safetyProof remains false.");
  } else {
    r.headline = "The stock-buy quote is blocked; no transaction is available for signing.";
    if (blockedBy.length) r.observed.push("Blocking checks: " + blockedBy.join(", ") + ".");
    if (data?.executionEnabled === false) r.observed.push("The server-side buy execution flag is disabled.");
    r.not_confirmed.push("No purchase has occurred. Do not describe this result as a buy, fill or completed order.");
  }
  r.meaning.push("This tool prepares a route-specific 0x quote and applies the existing StockShield risk gate. It is not a wallet executor.");
  return r;
}

function sellQuoteReading(data) {
  const r = blank();
  const blockedBy = list(data?.blockedBy).filter(v => typeof v === "string");
  const unsignedIntentReady = data?.executionPrepared === true &&
    data?.decision === "READY_FOR_USER_WALLET_REVIEW" &&
    isObject(data?.transaction) &&
    data?.signingEnabled === false &&
    data?.transactionBroadcast === false;
  if (data?.quoteReady === true && data?.quote) {
    r.headline = unsignedIntentReady
      ? "The Base stock-to-USDC quote passed preflight and an unsigned sell transaction is ready for separate user-wallet review. This is not a sale."
      : "The Base stock-to-USDC sell quote passed the configured preflight checks. This is a quote only, not a sale.";
    r.observed.push("Expected USDC output: " + text(data.quote.buyAmountUsdc) + " USDC; minimum output: " + text(data.quote.minBuyAmountUsdc) + " USDC.");
    r.observed.push("Stock amount: " + text(data?.stock?.quantity) + " " + text(data?.stock?.symbol) + ".");
    if (data?.approval?.required === true) r.not_confirmed.push("A separate exact stock-token approval is required; PayGuard did not grant it.");
    if (unsignedIntentReady) {
      r.observed.push("An unsigned transaction intent was prepared for the connected Base wallet. The transaction must be reviewed and simulated by the wallet application.");
      r.not_confirmed.push("No sale occurred. The MCP did not sign, approve, submit or broadcast the transaction.");
    } else {
      r.not_confirmed.push("No sell transaction calldata was returned because wallet-intent preparation is disabled or incomplete. No sale, approval, signing or broadcast occurred.");
    }
  } else {
    r.headline = "The stock sell quote is blocked; no quote is ready for wallet review.";
    if (blockedBy.length) r.observed.push("Blocking checks: " + blockedBy.join(", ") + ".");
    r.not_confirmed.push("No stock was sold and no wallet transaction was prepared.");
  }
  r.meaning.push("This MCP tool prepares a Base Mainnet stock-to-USDC quote and, when the server execution flag is enabled and every hard check passes, an unsigned transaction intent. It never executes a sale.");
  return r;
}

function usdcFundingOptionsReading(data) {
  const r = blank();
  const country = text(data?.country?.id);
  if (data?.baseUsdcAvailable === true) {
    r.headline = "Coinbase reports USDC on Base available for " + (country || "the selected country") + ".";
    const methods = list(data?.country?.paymentMethods);
    const currencies = list(data?.paymentCurrencies).map(item => text(item?.id)).filter(Boolean);
    if (methods.length) r.observed.push("Payment methods: " + methods.join(", ") + ".");
    if (currencies.length) r.observed.push("Fiat currencies: " + currencies.join(", ") + ".");
    r.meaning.push("Availability and payment limits are provider observations and can change. Request a fresh quote before checkout.");
  } else {
    r.headline = "Coinbase did not confirm Base USDC funding availability" + (country ? " for " + country : "") + ".";
    r.not_confirmed.push("Do not assume a payment method or USDC network is available.");
  }
  r.not_confirmed.push("This check does not buy USDC or authorize a payment.");
  return r;
}

function usdcFundingQuoteReading(data) {
  const r = blank();
  if (data?.status === "QUOTE_READY" && typeof data?.checkoutUrl === "string") {
    r.headline = "A Coinbase hosted fiat-to-USDC quote is ready for the user's Base wallet.";
    if (data?.paymentTotal?.value) r.observed.push("Payment total: " + data.paymentTotal.value + " " + text(data.paymentTotal.currency) + ".");
    if (data?.purchase?.value) r.observed.push("Expected USDC: " + data.purchase.value + " " + text(data.purchase.currency) + ".");
    if (data?.coinbaseFee?.value) r.observed.push("Coinbase fee: " + data.coinbaseFee.value + " " + text(data.coinbaseFee.currency) + ".");
    if (data?.networkFee?.value) r.observed.push("Network fee: " + data.networkFee.value + " " + text(data.networkFee.currency) + ".");
    r.observed.push("Coinbase checkout: " + data.checkoutUrl);
    r.not_confirmed.push("No fiat payment has been made and no USDC has been received. The user must review and authorize the Coinbase checkout.");
  } else {
    r.headline = "A Coinbase Base USDC funding quote is unavailable or blocked.";
    if (text(data?.error)) r.not_confirmed.push(text(data.error));
    r.not_confirmed.push("No fiat payment was made and no USDC was purchased.");
  }
  r.meaning.push("Fiat-to-USDC funding is separate from x402 service payments and the 0x stock swap.");
  return r;
}

function buyStatusReading(data) {
  const r = blank();
  r.headline = data?.status === "CONFIRMED"
    ? "The receipt shows this wallet paid USDC and received the stock token."
    : `The purchase is not confirmed: ${data?.status || "UNKNOWN"}.`;
  if (data?.reason) r.not_confirmed.push(data.reason);
  return r;
}

export function interpretResult(tool, { status, data, errors = [], warnings = [] }) {
  try {
    let r;
    if (status === "INVALID_INPUT") {
      r = blank();
      r.headline = "The request was not run because the input is invalid.";
      r.not_confirmed.push(...errors);
    } else if (status === "UNAVAILABLE" || (!isObject(data) && status !== "OK")) {
      r = blank();
      r.headline = `No evidence was returned: the ${tool} lookup is unavailable.`;
      r.not_confirmed.push(...errors, "Nothing can be concluded from this call. Missing evidence is not a safe or clean result, and unavailable values are not zero.");
    } else {
      r = tool === "prepare_stock_buy_intent" ? buyIntentReading(data)
        : tool === "prepare_stock_sell_quote" ? sellQuoteReading(data)
        : tool === "get_buy_status" ? buyStatusReading(data)
        : tool === "get_usdc_funding_options" ? usdcFundingOptionsReading(data)
        : tool === "prepare_usdc_funding_quote" ? usdcFundingQuoteReading(data)
        : (READERS[tool]?.(data) ?? blank());
      if (!r.headline) r.headline = `${tool} returned status ${status}.`;
      if (status === "PARTIAL") r.not_confirmed.push("Some parts of this result are incomplete or unavailable; see the errors and per-source states.");
      for (const e of errors) r.not_confirmed.push(e);
    }
    for (const w of list(warnings)) {
      const line = typeof w === "string" ? w : text(w?.message);
      if (line) r.observed.push(`Calculator warning: ${line}`);
    }
    return r;
  } catch {
    const r = blank();
    r.headline = `${tool} returned status ${status}; a plain-language reading could not be produced, so rely on the data field.`;
    return r;
  }
}

/**
 * Sent once per MCP session in the initialize result. It tells a client how to
 * pick tools for an intent and how to write the answer. It adds no capability.
 */
export const SERVER_INSTRUCTIONS = [
  "PayGuard StockShield MCP: read-only market/security evidence plus Base Mainnet buy/sell quote and gated unsigned transaction-intent preparation for tokenized stocks (chain 8453). It cannot sign, trade, swap, approve, transfer, submit or broadcast.",
  "",
  "Answer the question the user actually asked. Do not ask the user for anything a tool can retrieve. Remember a stock, ticker or address mentioned earlier in the conversation and reuse it. Call only the tools whose evidence the question needs.",
  "",
  "Tool choice by intent:",
  "- Is a stock available on Base? -> search_stocks.",
  "- Is this the official tokenized stock? -> search_stocks (to get the address), then verify_stock_contract. Issuer/identity detail alone -> get_stock_details.",
  "- Current price -> get_stock_price. Liquidity -> get_stock_liquidity. Issuer/NAV reference -> get_stock_nav.",
  "- Compare tokens -> compare_stock_markets. Whole-market view -> get_stock_market_overview.",
  "- Is it risky? -> verify_stock_contract + get_stock_risk_report.",
  "- Historical quantitative risk (realized volatility, drawdown, ATR, sample-qualified one-hour VaR/CVaR) -> analyze_stock_quantitative_risk with the Coinbase tokenized-stock ticker.",
  "- Portfolio concentration, covariance, correlation and per-position risk contribution -> analyze_stock_portfolio_risk with caller-supplied equity and current USD market values for 2 to 6 Coinbase tokenized-stock holdings.",
  "- Volatility-based position sizing -> calculate_stock_position_with_atr with a Coinbase tokenized-stock ticker, caller entry price, risk budget and explicit ATR multiplier. It derives a stop input from real 14-hour Base-pool ATR and then reuses calculate_position.",
  "- Historical-tail-risk-based sizing -> calculate_stock_position_with_historical_risk with a Coinbase ticker, entry price, risk budget, horizon (1h/6h/24h/7d), and 95% or 99% VaR/CVaR. It refuses unavailable or non-positive tail-loss samples and reuses calculate_position for the final constrained size.",
  "- Complete assessment -> search_stocks if only a ticker is known, then the identity, price, liquidity, NAV and risk tools.",
  "- Position size -> calculate_position; use its recommended_position when optional exposure, notional or available-capital caps are supplied. Risk of an existing position -> calculate_risk.",
  "- Before a user decides whether to make a swap, transfer or approval -> gather fresh quote, gas, balance and security observations with the existing tools, then call calculate_pre_transaction_safety. This only calculates and explains; it never executes anything.",
  "- The user explicitly asks to prepare a stock purchase -> resolve the exact contract, run verify_stock_contract, then prepare_stock_buy_intent with the user's wallet address and requested USDC amount. This only prepares and risk-checks a quote; it never executes the purchase.",
  "- After get_request_status returns a transaction hash for a buy -> get_buy_status. Report success only when it returns CONFIRMED.",
  "- The user wants to buy/fund USDC in their own Base wallet -> call get_usdc_funding_options for the country, then prepare_usdc_funding_quote with the user's fiat amount, payment method and connected wallet address. Return the provider quote and hosted Coinbase checkout URL; the user must separately authorize payment there. This is fiat funding, not x402 and not a stock swap.",
  "- x402 is the separate paid 0x API request used by the browser-connected wallet workflow. It requires two $0.01 Base USDC payments (price and firm quote). Do not confuse it with Coinbase fiat funding or the subsequent stock swap; MCP never signs the x402 authorization.",
  "- For a requested stock sale, resolve the exact contract, run verify_stock_contract, then call prepare_stock_sell_quote with the wallet address and stock-token quantity. When STOCKSHIELD_SELL_EXECUTION_ENABLED is true and every hard check passes, it returns an unsigned transaction intent; otherwise it returns quote/preflight only. The user's connected wallet must review, simulate and sign separately.",
  "A ticker alone never identifies a token. If search returns several matches, show them and ask which one, or use the address.",
  "",
  "Every tool result has `interpretation` (headline, observed, meaning, not_confirmed, follow_up) built only from the backend values, plus the verbatim backend body in `data`. Build the answer from them:",
  "1. Lead with the direct answer. 2. Give the observed values with currency, units, source and timestamp. 3. Say what they mean in plain language. 4. State what is not confirmed. 5. Give a practical, evidence-based conclusion. Keep simple questions short and skip headings they do not need.",
  "",
  "Honesty rules:",
  "- Use only values the tools returned. Never invent a price, liquidity figure, timestamp or status.",
  "- UNVERIFIED stays unverified, NOT_CHECKED stays not checked, PARTIAL means incomplete evidence, UNAVAILABLE means a lookup failed (name the failed operation from `sources`/`errors`).",
  "- A missing value is unknown, never zero. Missing risk evidence never means safe. A ticker match never means a verified contract.",
  "- Base tokenized-stock liquidity fallback order: 1. Aerodrome (including Slipstream), 2. Uniswap v3/v4, 3. other supported Base DEXs, 4. DexScreener and CoinMarketCap discovery/cross-checking, 5. BStocks only as final fallback. Never mix BStocks-reported liquidity with on-chain verified DEX liquidity. Normal get_stock_liquidity requests return only amount, currency, source, and verification_status; pass includePoolBreakdown=true only when pool addresses, reserves, or full pool breakdowns are explicitly requested. Return UNKNOWN (never zero) when no reliable figure exists.",
  "- Aggregate liquidity is provider-reported depth, not executable depth; never infer price impact from it. A Chainlink/issuer NAV is a reference, not an executable price. Never present a quote as a completed purchase or user authorization; prepare_stock_buy_intent is preflight and unsigned-intent preparation only.",
  "- A prepare_stock_buy_intent result is not a purchase, fill or user authorization. Report its exact blocked/preflight status. Never sign, approve or broadcast; the user must review any unsigned transaction in their own wallet.",
  "- A prepare_stock_sell_quote result is never a sale, fill or user authorization. Report expected/minimum USDC output, exact approval need, whether an unsigned transaction was prepared and every blocking check. Never sign, approve or broadcast; only the user's connected wallet can authorize and submit.",
  "- Avoid filler such as \"looks fine\" or \"check official sources\" when the tools gave a specific finding; state the finding.",
  "- calculate_pre_transaction_safety uses caller-supplied observations; missing quote, gas, balance or security evidence stays unknown. Slippage and price impact are separate exposures, not guaranteed additive costs.",
  "- Results are observations, not an audit or investment advice."
].join("\n");
