(() => {
  "use strict";

  const ADDRESS_RE = /^0x[a-fA-F0-9]{40}$/;
  const $ = (id) => document.getElementById(id);
  let discoveredStocks = [];
  const number = (value, digits = 4) => Number.isFinite(value) ? value.toLocaleString(undefined, { maximumFractionDigits: digits }) : null;
  const money = (value) => Number.isFinite(value) ? `$${value.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 6 })}` : null;
  const asText = (value) => {
    if (value === null || value === undefined || value === "") return null;
    if (typeof value === "boolean") return value ? "Yes" : "No";
    if (typeof value === "number") return number(value, 6);
    if (Array.isArray(value)) return value.length ? value.map(asText).filter(Boolean).join(", ") : "None reported";
    if (typeof value === "object") return null;
    return String(value);
  };
  const appendPair = (root, label, value, { mono = false, tone = "" } = {}) => {
    const text = asText(value);
    if (text === null) return;
    const wrapper = document.createElement("div");
    wrapper.className = "ss-pair";
    const term = document.createElement("dt");
    term.textContent = label;
    const detail = document.createElement("dd");
    detail.textContent = text;
    if (mono) detail.classList.add("ss-mono");
    if (tone) detail.classList.add(tone);
    wrapper.append(term, detail);
    root.appendChild(wrapper);
  };
  const appendCodes = (root, evidence) => {
    root.replaceChildren();
    if (!Array.isArray(evidence) || evidence.length === 0) return;
    evidence.forEach((code) => {
      const item = document.createElement("span");
      item.className = "ss-code";
      item.textContent = String(code);
      root.appendChild(item);
    });
  };
  const setStatus = (root, status) => {
    const text = typeof status === "string" && status ? status : "UNVERIFIED";
    root.textContent = text;
    root.dataset.status = text;
  };
  const resetSection = (statusId, fieldsId, codesId, status = "UNVERIFIED") => {
    setStatus($(statusId), status);
    $(fieldsId).replaceChildren();
    $(codesId).replaceChildren();
  };
  const ensureFieldState = (fieldsId, status) => {
    if ($(fieldsId).childElementCount === 0) appendPair($(fieldsId), "Details", `${status || "UNVERIFIED"} evidence details were not returned.`);
  };
  const appendIdentity = (evidence) => {
    const auth = evidence.authenticity || {};
    const registryAsset = auth.registered_asset || {};
    const registry = auth.registry || {};
    const supply = evidence.supply_consistency || {};
    setStatus($("identity-status"), auth.status === "VERIFIED" && supply.status === "SUPPLY_MISMATCH" ? "SUPPLY_MISMATCH" : auth.status);
    const fields = $("identity-fields");
    fields.replaceChildren();
    appendPair(fields, "Name", registryAsset.name);
    appendPair(fields, "Ticker", registryAsset.symbol, { mono: true });
    appendPair(fields, "Underlying ticker", registryAsset.underlying_ticker || registryAsset.underlying_symbol || auth.underlying_ticker, { mono: true });
    appendPair(fields, "Issuer", auth.issuer || registryAsset.issuer);
    appendPair(fields, "Registry address", registryAsset.address || auth.token_address, { mono: true });
    appendPair(fields, "Chain", auth.chain_id === 8453 ? "Base · 8453" : auth.chain_id);
    appendPair(fields, "Registry source", registry.source);
    appendPair(fields, "Registry snapshot", registry.snapshot_date, { mono: true });
    appendPair(fields, "Registry completeness", registry.complete);
    appendPair(fields, "Issuer-reported supply", supply.issuer_reported_supply);
    appendPair(fields, "Base RPC normalized supply", supply.base_rpc_normalized_supply);
    appendPair(fields, "Absolute supply difference", supply.absolute_difference);
    appendCodes($("identity-codes"), [...(Array.isArray(auth.evidence) ? auth.evidence : []), ...(Array.isArray(supply.evidence) ? supply.evidence : [])]);
  };
  const appendB20 = (evidence) => {
    const state = evidence.b20_state || {};
    const multiplier = evidence.b20_multiplier_consistency || {};
    setStatus($("b20-status"), state.status === "READ" ? multiplier.status || state.status : state.status);
    const fields = $("b20-fields");
    fields.replaceChildren();
    appendPair(fields, "Chain", state.chain_id === 8453 ? "Base · 8453" : state.chain_id);
    appendPair(fields, "Contract decimals", state.decimals);
    appendPair(fields, "Multiplier (WAD)", state.multiplier_wad, { mono: true });
    appendPair(fields, "Coinbase multiplier", multiplier.coinbase_multiplier);
    appendPair(fields, "Base RPC multiplier", multiplier.base_rpc_multiplier);
    appendPair(fields, "Pause state", state.pause_state?.status || "UNVERIFIED");
    appendPair(fields, "Authorization state", state.authorization_state?.status || "UNVERIFIED");
    appendPair(fields, "Evidence source", state.source);
    appendCodes($("b20-codes"), [...(Array.isArray(state.evidence) ? state.evidence : []), ...(Array.isArray(multiplier.evidence) ? multiplier.evidence : [])]);
  };
  const appendOracle = (oracle, binanceMarket = {}) => {
    setStatus($("oracle-status"), oracle.status);
    const fields = $("oracle-fields");
    fields.replaceChildren();
    appendPair(fields, "Reference price", money(oracle.reference_price_usd));
    appendPair(fields, "Reference basis", oracle.price_basis === "base_dex_minus_reference" ? "Base DEX minus reference" : oracle.price_basis);
    appendPair(fields, "Base DEX price", money(oracle.dex_price_usd));
    const binanceSpot = binanceMarket.binance_spot || {};
    const binanceObservation = binanceSpot.observation || {};
    const binanceComparison = binanceMarket.binance_price_comparison || {};
    appendPair(fields, "Binance Spot price", binanceObservation.reference_price != null ? `${binanceObservation.reference_price} ${binanceObservation.original_currency || ""}`.trim() : null);
    appendPair(fields, "Binance trading pair", binanceSpot.pair_symbol);
    appendPair(fields, "Binance price-gap status", binanceComparison.status || binanceSpot.status || "UNVERIFIED");
    appendPair(fields, "Indicative Binance vs Base pool gap", Number.isFinite(binanceComparison.gap_percent) ? `${binanceComparison.gap_percent > 0 ? "+" : ""}${number(binanceComparison.gap_percent, 4)}%` : null);
    appendPair(fields, "Absolute price difference", money(binanceComparison.absolute_difference_usd));
    appendPair(fields, "Comparison timing", binanceComparison.comparison_method === "FETCH_TIME_SNAPSHOT_ONLY" ? "Fetch-time snapshot only" : binanceComparison.comparison_method);
    appendPair(fields, "Binance comparison note", binanceComparison.warning || binanceSpot.note);
    appendPair(fields, "Divergence", Number.isFinite(oracle.divergence_pct) ? `${number(oracle.divergence_pct, 4)}%` : null);
    appendPair(fields, "Signed basis", Number.isFinite(oracle.basis_bps) ? `${number(oracle.basis_bps, 2)} bps` : null);
    appendPair(fields, "Applied threshold", Number.isFinite(oracle.threshold_pct) ? `${number(oracle.threshold_pct, 4)}%` : oracle.thresholds?.applied_pct != null ? `${number(oracle.thresholds.applied_pct, 4)}%` : null);
    appendPair(fields, "Reference age", Number.isFinite(oracle.reference_age_seconds) ? `${number(oracle.reference_age_seconds, 0)} seconds` : null);
    appendPair(fields, "Market session", oracle.market_session?.state);
    appendPair(fields, "New York time", oracle.market_session?.new_york_time, { mono: true });
    appendPair(fields, "Reference source", oracle.reference_source || oracle.reference_label);
    appendPair(fields, "Market source", oracle.market_source);
    appendPair(fields, "Reference updated", oracle.reference_updated_at, { mono: true });
    appendPair(fields, "Observed", oracle.observation_timestamp, { mono: true });
    appendCodes($("oracle-codes"), oracle.evidence);
  };
  const appendLiquidity = (evidence) => {
    const pools = evidence.liquidity || {};
    const exit = evidence.executable_exit || {};
    const quote = exit.best_quote || (Array.isArray(exit.quotes) ? exit.quotes[0] : null) || {};
    const diagnostic = Array.isArray(exit.route_diagnostics) ? exit.route_diagnostics.find((item) => item && typeof item === "object") || {} : {};
    const status = exit.status || pools.status;
    setStatus($("liquidity-status"), status);
    const fields = $("liquidity-fields");
    fields.replaceChildren();
    appendPair(fields, "Reported total liquidity", money(pools.reported_total_liquidity_usd));
    appendPair(fields, "Largest reported pool", money(pools.reported_top_pool_liquidity_usd));
    appendPair(fields, "Largest pool share", Number.isFinite(pools.top_pool_share_pct) ? `${number(pools.top_pool_share_pct, 2)}%` : null);
    appendPair(fields, "Pools with liquidity data", pools.pool_count);
    appendPair(fields, "Reported pool status", pools.status);
    appendPair(fields, "Pool index result", pools.source_status);
    appendPair(fields, "Provider error type", pools.provider_error_type);
    appendPair(fields, "Quote method", quote.quote_method || exit.quote_method);
    appendPair(fields, "Quote status", quote.status || exit.status);
    appendPair(fields, "Route scan status", diagnostic.reason || (exit.route_scan_complete === true ? "COMPLETE" : null));
    appendPair(fields, "Venue", quote.venue);
    appendPair(fields, "Pool", quote.pool, { mono: true });
    appendPair(fields, "Requested exit value", money(exit.requested_exit_usd));
    appendPair(fields, "Estimated USDC received", money(quote.expected_usdc_output));
    appendPair(fields, "Slippage vs reference", Number.isFinite(quote.slippage_pct_vs_reference) ? `${number(quote.slippage_pct_vs_reference, 4)}%` : null);
    const filledFraction = Number.isFinite(quote.filled_fraction) ? quote.filled_fraction : diagnostic.filled_fraction;
    appendPair(fields, "Filled fraction", Number.isFinite(filledFraction) ? `${number(filledFraction * 100, 2)}%` : null);
    appendPair(fields, "Scan window", Number.isFinite(quote.scan_window_pct) ? `±${number(quote.scan_window_pct * 100, 2)}%` : Number.isFinite(diagnostic.scan_window_pct) ? `±${number(diagnostic.scan_window_pct * 100, 2)}%` : null);
    appendPair(fields, "Partial output (raw USDC units)", diagnostic.partial_output_raw, { mono: true });
    appendPair(fields, "Input share equivalent", quote.input_share_equivalent);
    appendPair(fields, "Input token amount", quote.input_token_amount);
    appendPair(fields, "Block", quote.block_number ?? exit.block_number);
    appendPair(fields, "Observed", quote.observation_timestamp || exit.observation_timestamp, { mono: true });
    appendPair(fields, "Sizing reference source", exit.input_sizing_reference_source);

    const body = $("pool-rows");
    const poolRows = Array.isArray(pools.pool_evidence) ? pools.pool_evidence : [];
    body.replaceChildren();
    poolRows.forEach((pool) => {
      const row = document.createElement("tr");
      const values = [pool.dex_id || "Unknown venue", pool.pair_address || "Not reported", money(pool.liquidity_usd) || "Not reported", pool.liquidity_status || pool.reason || "UNVERIFIED"];
      values.forEach((value, index) => {
        const cell = document.createElement("td");
        cell.textContent = value;
        if (index === 1) { const code = document.createElement("code"); code.textContent = value; cell.replaceChildren(code); }
        if (index === 2) cell.classList.add("ss-number");
        row.appendChild(cell);
      });
      body.appendChild(row);
    });
    $("pool-table-wrap").hidden = poolRows.length === 0;
    $("pool-empty").hidden = poolRows.length > 0;
    appendCodes($("liquidity-codes"), [...(Array.isArray(pools.evidence) ? pools.evidence : []), ...(Array.isArray(exit.evidence) ? exit.evidence : [])]);
  };
  const appendIntegrity = (market) => {
    setStatus($("integrity-status"), market.status);
    const metrics = market.metrics || {};
    const fields = $("integrity-fields");
    fields.replaceChildren();
    appendPair(fields, "1h price change", Number.isFinite(metrics.price_change_1h_pct) ? `${number(metrics.price_change_1h_pct, 4)}%` : null);
    appendPair(fields, "24h price change", Number.isFinite(metrics.price_change_24h_pct) ? `${number(metrics.price_change_24h_pct, 4)}%` : null);
    appendPair(fields, "1h volume", money(metrics.volume_1h_usd));
    appendPair(fields, "24h volume", money(metrics.volume_24h_usd));
    appendPair(fields, "Buy / sell imbalance", metrics.buy_sell_imbalance);
    appendPair(fields, "Transactions", metrics.hourly_transaction_count);
    appendPair(fields, "Observation source", market.source || market.market_source);
    appendPair(fields, "Observed", market.observation_timestamp, { mono: true });
    appendCodes($("integrity-codes"), [...(Array.isArray(market.signals) ? market.signals : []), ...(Array.isArray(market.evidence) ? market.evidence : [])]);
  };
  const appendAggregatorComparison = (evidence) => {
    const reference = evidence.provider_reference_data || {};
    const gap = evidence.price_gap || reference.price_gap || {};
    const providers = reference.providers || {};
    const observations = Array.isArray(gap.observations) ? gap.observations : [];
    setStatus($("aggregator-status"), gap.status || "UNVERIFIED");
    const summary = gap.status === "COMPARABLE"
      ? `Median benchmark ${money(Number(gap.benchmark_price_usd)) || gap.benchmark_price_usd} · observed spread ${gap.spread_pct != null ? number(Number(gap.spread_pct), 4) + "%" : "unavailable"} · ${(gap.providers_compared || []).length} compatible provider observations.`
      : `No comparable aggregator benchmark: ${(gap.evidence || ["MULTI_AGGREGATOR_DATA_NOT_RETURNED"]).join(", ")}.`;
    $("aggregator-summary").textContent = summary + (gap.warning ? ` ${gap.warning}` : "");
    const body = $("aggregator-rows");
    body.replaceChildren();
    observations.forEach((item) => {
      const row = document.createElement("tr");
      const values = [
        item.provider || item.provider_name || "Provider",
        item.price_usd != null ? money(Number(item.price_usd)) || String(item.price_usd) : "Unavailable",
        item.gap_vs_median_pct != null ? `${Number(item.gap_vs_median_pct) > 0 ? "+" : ""}${number(Number(item.gap_vs_median_pct), 4)}%` : "Unavailable",
        item.retrieved_at || item.timestamp || "Not reported",
        item.timestamp_semantics || item.freshness || "Unknown"
      ];
      values.forEach((value) => { const cell = document.createElement("td"); cell.textContent = value; row.appendChild(cell); });
      body.appendChild(row);
    });
    const binance = providers.binance_spot || evidence.binance_spot_reference || {};
    const observation = binance.observation || {};
    if (observation.reference_price != null) {
      const row = document.createElement("tr");
      ["Binance Spot · external CEX reference",
       `${observation.reference_price} ${observation.original_currency || ""}`.trim(),
       "Excluded from DEX median",
       observation.retrieved_at || binance.retrieved_at || "Fetch time only",
       "No exchange trade timestamp; compare only when explicit basis and currency match."
      ].forEach((value) => { const cell = document.createElement("td"); cell.textContent = value; row.appendChild(cell); });
      body.appendChild(row);
    }
    $("aggregator-empty").hidden = body.childElementCount > 0;
    if (!body.childElementCount) $("aggregator-empty").textContent = "The current inspection response did not include comparable multi-aggregator price observations.";
  };
  const appendContract = (contract) => {
    if (!contract) {
      resetSection("contract-status", "contract-fields", "contract-codes", "UNVERIFIED");
      appendPair($("contract-fields"), "Result", "Contract audit result was not returned.");
      return;
    }
    setStatus($("contract-status"), contract.status);
    const fields = $("contract-fields");
    fields.replaceChildren();
    appendPair(fields, "Chain", contract.chain_id === 8453 ? "Base · 8453" : contract.chain_id);
    appendPair(fields, "Provider risk", contract.risk_level_enum || contract.risk_level);
    appendPair(fields, "Buy tax reported", Number.isFinite(contract.buy_tax_pct) ? `${number(contract.buy_tax_pct, 4)}%` : null);
    appendPair(fields, "Sell tax reported", Number.isFinite(contract.sell_tax_pct) ? `${number(contract.sell_tax_pct, 4)}%` : null);
    appendPair(fields, "Source verification claim", contract.is_contract_verified);
    appendPair(fields, "Provider", contract.reference_source);
    appendPair(fields, "Request result", contract.error_message);
    appendCodes($("contract-codes"), [...(Array.isArray(contract.hit_risks) ? contract.hit_risks : []), ...(Array.isArray(contract.hit_cautions) ? contract.hit_cautions : []), ...(Array.isArray(contract.evidence) ? contract.evidence : [])]);
  };
  const appendProvider = (provider) => {
    setStatus($("provider-status"), provider.status);
    const fields = $("provider-fields");
    fields.replaceChildren();
    appendPair(fields, "Provider", provider.provider);
    appendPair(fields, "Base supported", provider.base_chain_supported);
    appendPair(fields, "Supported provider chains", provider.supported_chain_ids);
    appendPair(fields, "Chain", provider.chain_id);
    appendPair(fields, "Contract mapping", provider.contract_address, { mono: true });
    appendPair(fields, "Provider claim only", provider.provider_claim_only);
    appendCodes($("provider-codes"), provider.evidence);
  };
  const renderProvenance = (risk, evidence, contract) => {
    const rows = $("provenance-rows");
    rows.replaceChildren();
    const entries = Array.isArray(risk?.evidence_provenance) ? risk.evidence_provenance.slice() : [];
    if (contract) entries.push({ evidence_type: "contract_security", verification_status: contract.status, source: contract.reference_source, chain_id: contract.chain_id, timestamp: contract.observation_timestamp || null });
    entries.forEach((entry) => {
      const row = document.createElement("tr");
      const chainBlock = [entry.chain_id != null ? `Chain ${entry.chain_id}` : null, entry.block_number != null ? `Block ${entry.block_number}` : null].filter(Boolean).join(" · ") || "Not reported";
      [entry.evidence_type, entry.verification_status || "UNVERIFIED", entry.source || "Not reported", chainBlock, entry.timestamp || "Not reported"].forEach((value, index) => {
        const cell = document.createElement("td");
        cell.textContent = String(value);
        if (index === 2 || index === 4) { const code = document.createElement("code"); code.textContent = String(value); cell.replaceChildren(code); }
        row.appendChild(cell);
      });
      rows.appendChild(row);
    });
    $("provenance-empty").hidden = entries.length > 0;
  };
  const renderAssessment = (result, contract, address) => {
    const status = typeof result.status === "string" ? result.status : "UNVERIFIED";
    setStatus($("result-status"), status);
    const classification = result.risk_assessment?.classification;
    const severity = result.severity;
    $("result-summary").textContent = status === "RISK_DETECTED"
      ? `${severity || "Risk"} findings are present. Review the underlying evidence and provenance.`
      : status === "NO_RISK_SIGNAL_DETECTED"
        ? "No configured risk signal was detected. This is not a safety guarantee."
        : status === "REVIEW"
          ? "Review the reported findings and limitations before drawing a conclusion."
        : status === "VERIFIED"
          ? "The backend returned verified evidence. Review each source and its scope."
          : "One or more checks are incomplete. Missing evidence is not a clean result.";
    const risk = result.risk_assessment || {};
    const score = $("backend-score");
    score.hidden = !Number.isFinite(risk.risk_score) || classification === "UNVERIFIED" || status === "UNVERIFIED";
    score.textContent = score.hidden ? "" : `Backend risk score · ${risk.risk_score} / 100`;
    const breakers = Array.isArray(risk.circuit_breakers) ? risk.circuit_breakers : [];
    $("p0-warning").hidden = breakers.length === 0;
    $("p0-list").textContent = breakers.join(" · ");
    $("result-address").textContent = address;
    const evidence = result.evidence && typeof result.evidence === "object" ? result.evidence : {};
    appendIdentity(evidence);
    appendB20(evidence);
    appendOracle(evidence.oracle || {}, evidence.binance_spot_market_comparison || {});
    appendLiquidity(evidence);
    appendIntegrity(evidence.market_manipulation || {});
    appendProvider(evidence.binance_reference || {});
    appendAggregatorComparison(evidence);
    appendContract(contract);
    ensureFieldState("identity-fields", evidence.authenticity?.status);
    ensureFieldState("b20-fields", evidence.b20_state?.status);
    ensureFieldState("oracle-fields", evidence.oracle?.status);
    ensureFieldState("liquidity-fields", evidence.executable_exit?.status || evidence.liquidity?.status);
    ensureFieldState("integrity-fields", evidence.market_manipulation?.status);
    ensureFieldState("provider-fields", evidence.binance_reference?.status);
    $("pool-empty").hidden = Array.isArray(evidence.liquidity?.pool_evidence) && evidence.liquidity.pool_evidence.length > 0;

    const findings = Array.isArray(result.finding_details) ? result.finding_details : [];
    const findingList = $("finding-list");
    findingList.replaceChildren();
    findings.forEach((finding) => {
      const item = document.createElement("li");
      const label = finding.finding || "Finding";
      const parts = [label, finding.severity, finding.source, finding.source_status].filter(Boolean);
      item.textContent = parts.join(" · ");
      if (Array.isArray(finding.evidence) && finding.evidence.length) item.textContent += ` — ${finding.evidence.join(", ")}`;
      findingList.appendChild(item);
    });
    $("no-findings").hidden = findings.length > 0;
    $("finding-count").textContent = findings.length ? `${findings.length} backend finding${findings.length === 1 ? "" : "s"}` : "No findings returned";
    $("recommendation").textContent = typeof result.recommendation === "string" ? result.recommendation : "No recommendation returned. Treat the result as unverified.";
    renderProvenance(risk, evidence, contract);
    $("live-message").textContent = "Inspection complete. Provider-reported claims and Base RPC observations remain distinct.";
  };
  const renderFailure = (message, address) => {
    setStatus($("result-status"), "ERROR");
    $("result-summary").textContent = message;
    $("result-address").textContent = address;
    $("backend-score").hidden = true;
    $("p0-warning").hidden = true;
    $("p0-list").textContent = "";
    resetSection("identity-status", "identity-fields", "identity-codes");
    resetSection("b20-status", "b20-fields", "b20-codes");
    resetSection("oracle-status", "oracle-fields", "oracle-codes");
    resetSection("liquidity-status", "liquidity-fields", "liquidity-codes");
    resetSection("integrity-status", "integrity-fields", "integrity-codes");
    resetSection("provider-status", "provider-fields", "provider-codes");
    appendContract(null);
    $("pool-rows").replaceChildren();
    $("pool-table-wrap").hidden = true;
    $("pool-empty").hidden = false;
    $("finding-list").replaceChildren();
    $("no-findings").hidden = false;
    $("finding-count").textContent = "No findings returned";
    $("recommendation").textContent = "Evidence could not be retrieved. Do not interpret the error as a safe result.";
    $("provenance-rows").replaceChildren();
    $("provenance-empty").hidden = false;
    $("live-message").textContent = "Request failed. Evidence is unavailable.";
  };
  const preparePending = (address) => {
    setStatus($("result-status"), "PENDING");
    $("result-summary").textContent = "Requesting read-only inspection evidence from the backend.";
    $("result-address").textContent = address;
    $("backend-score").hidden = true;
    $("p0-warning").hidden = true;
    $("p0-list").textContent = "";
    $("finding-list").replaceChildren();
    $("no-findings").hidden = false;
    $("finding-count").textContent = "Inspection pending";
    $("recommendation").textContent = "Pending backend evidence.";
    resetSection("identity-status", "identity-fields", "identity-codes", "PENDING");
    resetSection("b20-status", "b20-fields", "b20-codes", "PENDING");
    resetSection("oracle-status", "oracle-fields", "oracle-codes", "PENDING");
    resetSection("liquidity-status", "liquidity-fields", "liquidity-codes", "PENDING");
    resetSection("integrity-status", "integrity-fields", "integrity-codes", "PENDING");
    resetSection("provider-status", "provider-fields", "provider-codes", "PENDING");
    resetSection("contract-status", "contract-fields", "contract-codes", "PENDING");
    $("pool-rows").replaceChildren();
    $("pool-table-wrap").hidden = true;
    $("pool-empty").hidden = false;
    $("provenance-rows").replaceChildren();
    $("provenance-empty").hidden = false;
    $("live-message").textContent = "Inspection pending.";
  };
  const requestJson = async (url, signal) => {
    const response = await fetch(url, { method: "GET", headers: { Accept: "application/json" }, signal });
    const body = await response.json().catch(() => null);
    if (!response.ok) throw new Error(typeof body?.error === "string" ? body.error : "StockShield service returned an unavailable response.");
    if (!body || typeof body !== "object" || Array.isArray(body)) throw new Error("StockShield service returned malformed evidence.");
    return body;
  };

  const positiveMetric = (value) => {
    if (value === null || value === undefined || value === "") return null;
    const numeric = typeof value === "number" ? value : Number(value);
    return Number.isFinite(numeric) && numeric > 0 ? numeric : null;
  };
  const renderDiscovery = () => {
    const query = $("discovery-search").value.trim().toLowerCase();
    const eligibleStocks = discoveredStocks.filter((stock) =>
      positiveMetric(stock.market?.price_usd) !== null &&
      positiveMetric(stock.market?.liquidity?.reported_total_liquidity_usd) !== null &&
      positiveMetric(stock.market?.liquidity?.eligible_total_liquidity_usd) !== null
    );
    const rows = eligibleStocks.filter((stock) => `${stock.name} ${stock.symbol}`.toLowerCase().includes(query));
    rows.sort((a, b) =>
      positiveMetric(b.market?.liquidity?.reported_total_liquidity_usd) - positiveMetric(a.market?.liquidity?.reported_total_liquidity_usd) ||
      a.name.localeCompare(b.name) || a.symbol.localeCompare(b.symbol)
    );
    rows.splice(10);
    const body = $("discovery-rows");
    const comparisonBody = $("comparison-rows");
    body.replaceChildren();
    comparisonBody.replaceChildren();
    let indicativeComparisons = 0;
    let aggregatorComparisons = 0;
    rows.forEach((stock) => {
      const market = stock.market || {};
      const binance = market.binance_spot || {};
      const binanceObservation = binance.observation || {};
      const comparison = market.binance_price_comparison || {};
      const priceGap = market.price_gap || market.provider_reference_data?.price_gap || {};
      const stateLabels = {
        NO_EXPLICIT_ADDRESS_MAPPING: "No Binance pair configured for this contract",
        BINANCE_SYMBOL_MAPPING_MISSING: "No Binance pair configured for this contract",
        BINANCE_SPOT_SYMBOL_NOT_LISTED: "Binance pair not available",
        BINANCE_QUOTE_CURRENCY_IS_NOT_USD: "Quote currency is not USD",
        BINANCE_PRICE_BASIS_NOT_EXPLICITLY_COMPATIBLE_WITH_BASE_TOKEN_UNIT: "Price units cannot be compared",
        PRICE_SNAPSHOT_FETCH_TIMES_TOO_FAR_APART: "Price snapshots are too far apart",
        BINANCE_SPOT_SOURCE_UNAVAILABLE_OR_MALFORMED: "Binance data unavailable",
        BINANCE_SPOT_HTTP_ERROR: "Binance data unavailable",
        BINANCE_SPOT_REFERENCE_UNAVAILABLE: "Binance data unavailable",
        INDICATIVE_COMPARISON: "Indicative price comparison"
      };
      const reasonCode = (comparison.evidence || binance.evidence || ["BINANCE_SPOT_REFERENCE_UNAVAILABLE"])[0];
      const comparisonNote = stateLabels[reasonCode] || comparison.status || binance.status || "UNVERIFIED";
      const card = document.createElement("article");
      card.className = "ss-stock-card";
      const head = document.createElement("div");
      head.className = "ss-stock-card-head";
      const identity = document.createElement("div");
      const title = document.createElement("h3");
      title.textContent = stock.name || "Unknown company";
      const ticker = document.createElement("span");
      ticker.className = "ss-stock-ticker";
      ticker.textContent = stock.symbol || "—";
      identity.append(title, ticker);
      const badge = document.createElement("span");
      badge.className = "ss-status";
      badge.dataset.status = market.status || "UNVERIFIED";
      badge.textContent = String(market.status || "UNVERIFIED").replace(/_/g, " ");
      head.append(identity, badge);
      const contract = document.createElement("code");
      contract.className = "ss-stock-contract";
      contract.textContent = stock.contract_address;
      contract.title = stock.contract_address;
      const metrics = document.createElement("div");
      metrics.className = "ss-stock-metrics";
      const metric = (label, value, note = "") => {
        const item = document.createElement("div");
        item.className = "ss-stock-metric";
        const caption = document.createElement("span");
        caption.textContent = label;
        const strong = document.createElement("strong");
        strong.textContent = value == null || value === "" ? "Unavailable" : String(value);
        item.append(caption, strong);
        if (note) { const small = document.createElement("small"); small.textContent = note; item.appendChild(small); }
        metrics.appendChild(item);
      };
      metric("Base DEX pool", money(market.price_usd), market.price_source || "DexScreener");
      metric("Coinbase NAV", money(stock.reference_price_usd), stock.reference_price_status || "Issuer reference");
      metric("Binance Spot", binanceObservation.reference_price != null
        ? `${number(Number(binanceObservation.reference_price), 6) || binanceObservation.reference_price} ${binanceObservation.original_currency || ""}`.trim()
        : "Unavailable", binance.pair_symbol || "No explicit pair mapping");
      const gapLabel = comparison.status === "INDICATIVE_COMPARISON" && Number.isFinite(comparison.gap_percent)
        ? `${comparison.gap_percent > 0 ? "+" : ""}${number(comparison.gap_percent, 4)}%`
        : "Not comparable";
      metric("Binance vs Base gap", gapLabel, comparison.status === "INDICATIVE_COMPARISON"
        ? comparison.gap_direction || "Indicative snapshot"
        : comparisonNote);
      metric("24h volume", money(market.volume_24h_usd), "Indexed Base pool data");
      metric("Reported liquidity", money(market.liquidity?.reported_total_liquidity_usd), market.pair_count != null ? `${market.pair_count} indexed pool(s)` : "Pool count unavailable");
      const actions = document.createElement("div");
      actions.className = "ss-stock-card-actions";
      const inspect = document.createElement("button");
      inspect.type = "button"; inspect.className = "ss-button ss-button-primary";
      inspect.textContent = "Investigate contract";
      inspect.addEventListener("click", () => {
        $("token-address").value = stock.contract_address;
        $("inspection-form").requestSubmit();
        $("contract-investigation").scrollIntoView({ behavior: "smooth", block: "start" });
      });
      actions.appendChild(inspect);
      card.append(head, contract, metrics, actions);
      body.appendChild(card);

      const row = document.createElement("tr");
      const values = [
        `${stock.symbol || "—"} · ${stock.name || "Unknown"}`,
        money(market.price_usd) || "Unavailable",
        money(stock.reference_price_usd) || "Unavailable",
        binanceObservation.reference_price != null ? `${binanceObservation.reference_price} ${binanceObservation.original_currency || ""}`.trim() : "Unavailable",
        binance.pair_symbol || "Not configured",
        comparison.status === "INDICATIVE_COMPARISON" && Number.isFinite(comparison.gap_percent) ? `${comparison.gap_percent > 0 ? "+" : ""}${number(comparison.gap_percent, 4)}%` : comparisonNote,
        comparison.status === "INDICATIVE_COMPARISON" && Number.isFinite(comparison.absolute_difference_usd) ? money(comparison.absolute_difference_usd) || "Unavailable" : "Unavailable",
        priceGap.status === "COMPARABLE" && Number.isFinite(Number(priceGap.spread_pct)) ? `${number(Number(priceGap.spread_pct), 4)}%` : "Not returned",
        comparison.status === "INDICATIVE_COMPARISON" ? "Indicative" : (comparison.status || binance.status || "UNVERIFIED")
      ];
      values.forEach((value) => { const cell = document.createElement("td"); cell.textContent = value; row.appendChild(cell); });
      comparisonBody.appendChild(row);
      if (comparison.status === "INDICATIVE_COMPARISON") indicativeComparisons += 1;
      if (priceGap.status === "COMPARABLE") aggregatorComparisons += 1;
    });
    $("discovery-table-wrap").hidden = rows.length === 0;
    $("discovery-empty").hidden = rows.length > 0;
    $("discovery-empty").textContent = eligibleStocks.length === 0
      ? "No Base stock currently has both a positive market price and reported liquidity. Missing values are not estimated."
      : "No qualifying stocks match this search. Only stocks with both price and liquidity are shown.";
    const overall = indicativeComparisons || aggregatorComparisons ? "REFERENCE_DATA_AVAILABLE" : "UNVERIFIED";
    setStatus($("comparison-overall-status"), overall);
    $("comparison-summary").textContent = rows.length
      ? `${rows.length} qualifying stock(s) shown (maximum 10), ranked by reported Base liquidity. ${indicativeComparisons} indicative Binance/Base comparison(s) and ${aggregatorComparisons} comparable DEX aggregator result(s). Missing mappings or incompatible prices are withheld, not estimated.`
      : "No qualifying stock rows to compare.";
  };
  const loadDiscovery = async () => {
    const button = $("discovery-refresh");
    button.disabled = true;
    $("discovery-status").textContent = "Loading liquidity-qualified Top 10 Base stocks.";
    setStatus($("coverage-status"), "PENDING");
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 10_000);
    try {
      const data = await requestJson("/api/stockshield/discovery", controller.signal);
      if (!Array.isArray(data.stocks) || data.stocks.length > 10 || !Number.isInteger(data.chain_id) || data.chain_id !== 8453) throw new Error("Stock directory response did not match Base chain 8453.");
      discoveredStocks = data.stocks.filter((stock) => stock && ADDRESS_RE.test(stock.contract_address || "") && typeof stock.symbol === "string" && typeof stock.name === "string");
      setStatus($("coverage-status"), data.status || "UNVERIFIED");
      $("discovery-status").textContent = `${discoveredStocks.length} qualified stock(s) · ${data.checked_at ? `checked ${data.checked_at}` : "time not reported"}. Directory membership is not proof of backing.`;
      renderDiscovery();
    } catch (error) {
      discoveredStocks = [];
      renderDiscovery();
      setStatus($("coverage-status"), "UNVERIFIED");
      $("discovery-empty").hidden = false;
      $("discovery-empty").textContent = error?.name === "AbortError" ? "Stock discovery timed out. Coverage is unverified." : error instanceof Error ? `${error.message} Coverage is unverified.` : "Stock discovery is unavailable. Coverage is unverified.";
      $("discovery-status").textContent = "Directory data unavailable. Exact-address inspection can still be attempted.";
    } finally {
      clearTimeout(timeout);
      button.disabled = false;
    }
  };
  $("discovery-search").addEventListener("input", renderDiscovery);
  $("discovery-refresh").addEventListener("click", loadDiscovery);
  loadDiscovery();

  $("inspection-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    const input = $("token-address");
    const error = $("address-error");
    const address = input.value.trim();
    error.hidden = true;
    input.removeAttribute("aria-invalid");
    if (!ADDRESS_RE.test(address)) {
      input.setAttribute("aria-invalid", "true");
      error.textContent = "Enter a 20-byte EVM address: 0x followed by 40 hexadecimal characters.";
      error.hidden = false;
      input.focus();
      return;
    }

    const button = $("inspect-button");
    const results = $("inspection-results");
    results.hidden = false;
    results.setAttribute("aria-busy", "true");
    preparePending(address);
    button.disabled = true;
    button.textContent = "Inspecting…";
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 10_000);
    try {
      const [inspection, contract] = await Promise.all([
        requestJson(`/api/stockshield/inspect?address=${encodeURIComponent(address)}`, controller.signal),
        requestJson(`/api/stockshield/contract-security?address=${encodeURIComponent(address)}`, controller.signal)
          .catch((error) => ({ status: "UNVERIFIED", token_address: address, chain_id: 8453, evidence: ["OPTIONAL_CONTRACT_AUDIT_UNAVAILABLE"], reason_code: "OPTIONAL_CONTRACT_AUDIT_UNAVAILABLE", error_message: error instanceof Error ? error.message : "Optional contract audit evidence is unavailable; the main inspection remains valid." }))
      ]);
      renderAssessment(inspection, contract, address);
      results.scrollIntoView({ block: "start", behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
    } catch (requestError) {
      const message = requestError?.name === "AbortError" ? "StockShield request timed out. Evidence is unavailable." : requestError instanceof Error ? requestError.message : "StockShield could not be reached. Evidence is unavailable.";
      renderFailure(message, address);
      results.scrollIntoView({ block: "start", behavior: "auto" });
    } finally {
      clearTimeout(timeout);
      results.setAttribute("aria-busy", "false");
      button.disabled = false;
      button.textContent = "Inspect address";
    }
  });

  $("rpc-check").addEventListener("click", async (event) => {
    const button = event.currentTarget;
    const status = $("rpc-status");
    button.disabled = true;
    setStatus(status, "PENDING");
    $("rpc-detail").textContent = "Checking the configured Base RPC connection.";
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 9_000);
    try {
      const result = await requestJson("/api/stockshield/rpc-health", controller.signal);
      setStatus(status, result.status || "UNVERIFIED");
      const details = [result.rpc_available ? "RPC reachable" : "RPC unavailable"];
      if (Number.isInteger(result.chain_id)) details.push(`chain ${result.chain_id}`);
      if (Number.isInteger(result.latest_block)) details.push(`block ${result.latest_block.toLocaleString()}`);
      $("rpc-detail").textContent = details.join(" · ");
    } catch (error) {
      setStatus(status, "ERROR");
      $("rpc-detail").textContent = error?.name === "AbortError" ? "RPC health check timed out." : error instanceof Error ? error.message : "RPC health is unavailable.";
    } finally {
      clearTimeout(timeout);
      button.disabled = false;
    }
  });

  $("copy-address").addEventListener("click", async () => {
    const value = $("result-address").textContent;
    if (!value || !ADDRESS_RE.test(value)) return;
    try {
      await navigator.clipboard.writeText(value);
      $("live-message").textContent = "Contract address copied.";
    } catch {
      $("live-message").textContent = "Copy is unavailable. Select the contract address to copy it.";
    }
  });
})();
