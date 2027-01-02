(() => {
  "use strict";

  const ADDRESS_RE = /^0x[a-fA-F0-9]{40}$/;
  const $ = (id) => document.getElementById(id);
  let discoveredStocks = [];
  let selectedHistorySymbol = "";
  let selectedHistoryPeriod = "24h";
  let stockHistoryData = null;
  let stockHistoryRequest = null;
  let stockHistorySequence = 0;
  window.payGuardStockShieldHistory = { symbol: "", data: null };
  const number = (value, digits = 4) => Number.isFinite(value) ? value.toLocaleString(undefined, { maximumFractionDigits: digits }) : null;
  const money = (value) => {
    const numeric = typeof value === "number" ? value : (typeof value === "string" && value.trim() !== "" ? Number(value) : NaN);
    return Number.isFinite(numeric) ? `${numeric.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 6 })}` : null;
  };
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
    if ($(fieldsId).childElementCount === 0) appendPair($(fieldsId), "Evidence status", `${status || "UNVERIFIED"} · ${({"identity-fields":"Issuer or supply information is unavailable for this token.","b20-fields":"Base contract-state information is unavailable for this token.","liquidity-fields":"Base pool-liquidity information is unavailable for this token."})[fieldsId] || "No StockShield evidence was returned for this token."}`);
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
    appendPair(fields, "Issuer", auth.chain_id === 8453 ? "Base" : (auth.issuer || registryAsset.issuer));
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
    // Always show why a value is UNVERIFIED, and any free on-chain observation beside it.
    const unverifiedReason = (nested) => (nested?.status === "UNVERIFIED" ? nested.reason || nested.reason_code || "NO_REASON_RETURNED" : null);
    appendPair(fields, "Pause state reason", unverifiedReason(state.pause_state), { mono: true });
    appendPair(fields, "Authorization state reason", unverifiedReason(state.authorization_state), { mono: true });
    const observed = evidence.onchain_inspection || {};
    const pauseObs = state.pause_state?.onchain_observation;
    if (pauseObs?.status === "OBSERVED") appendPair(fields, "Base bytecode pause flag (not a contract audit)", pauseObs.paused === true ? "paused" : "not paused");
    if (pauseObs?.status === "NOT_EXPOSED_BY_CONTRACT") appendPair(fields, "Base bytecode pause flag (not a contract audit)", "Not exposed by contract");
    const authObs = state.authorization_state?.onchain_observation;
    if (authObs?.status === "OBSERVED") {
      appendPair(fields, "Owner address detected in Base bytecode (not a contract audit)", authObs.owner ? `${authObs.owner} (${authObs.owner_type || "UNVERIFIED"})` : authObs.owner_type);
      appendPair(fields, "Role / blacklist functions detected in Base bytecode", `${authObs.has_role_system ? "role system" : "no role system"} / ${authObs.has_blacklist ? "blacklist function" : "no blacklist function"}`);
    }
    if (authObs?.status === "NOT_EXPOSED_BY_CONTRACT") appendPair(fields, "Base authorization controls (not a contract audit)", "Not exposed by contract");
    appendPair(fields, "Base bytecode inspection", observed.status === "UNVERIFIED" ? `UNVERIFIED (${observed.reason_code || "NO_REASON_RETURNED"})` : observed.status);
    if (Array.isArray(observed.risk_observations) && observed.risk_observations.length) {
      appendPair(fields, "Bytecode risk observations (not a contract audit)", observed.risk_observations.join(", "), { mono: true });
    }
    if (observed.stale_data === true) appendPair(fields, "Cached Base RPC data", "Showing cached Base RPC observations; the latest chain read failed");
    appendCodes($("b20-codes"), [...(Array.isArray(state.evidence) ? state.evidence : []), ...(Array.isArray(multiplier.evidence) ? multiplier.evidence : [])]);
  };
  const appendLiquidity = (evidence) => {
    const pools = evidence.liquidity || {};
    setStatus($("liquidity-status"), pools.status || "UNVERIFIED");
    const fields = $("liquidity-fields");
    fields.replaceChildren();
    const riskLabels = {
      LOW_RISK: "Low Risk",
      MEDIUM_RISK: "Medium Risk",
      HIGH_RISK: "High Risk",
      VERY_HIGH_RISK: "Very High Risk",
      UNVERIFIED: "Liquidity Unverified"
    };
    appendPair(fields, "Liquidity risk category", riskLabels[pools.liquidity_tier] || "Liquidity Unverified");
    appendPair(fields, "Eligible verified Base liquidity", money(pools.eligible_total_liquidity_usd));
    appendPair(fields, "Provider-reported pool liquidity (not independently verified)", money(pools.reported_total_liquidity_usd));
    appendPair(fields, "Liquidity source", pools.market_source || pools.source);
    appendPair(fields, "Liquidity verification", pools.verification_status || "UNVERIFIED");
    appendPair(fields, "Largest Base pool", money(pools.reported_top_pool_liquidity_usd));
    appendPair(fields, "Largest pool share", Number.isFinite(pools.top_pool_share_pct) ? `${number(pools.top_pool_share_pct, 2)}%` : null);
    appendPair(fields, "Pools with available liquidity", pools.pool_count);
    appendPair(fields, "Observed at", pools.observation_timestamp || pools.checked_at, { mono: true });

    const body = $("pool-rows");
    const poolRows = Array.isArray(pools.pool_evidence) ? pools.pool_evidence : [];
    body.replaceChildren();
    poolRows.forEach((pool) => {
      const row = document.createElement("tr");
      const values = [pool.dex_id || "Base DEX not identified", pool.pair_address || "Pool address unavailable", money(pool.liquidity_usd) || "Liquidity unavailable", pool.liquidity_status || pool.reason || "UNVERIFIED"];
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
  };
  const appendContract = (contract) => {
    if (!contract) {
      resetSection("contract-status", "contract-fields", "contract-codes", "UNVERIFIED");
      appendPair($("contract-fields"), "Result", "No external contract-audit result was returned for this Base token.");
      return;
    }
    setStatus($("contract-status"), contract.status);
    const fields = $("contract-fields");
    fields.replaceChildren();
    appendPair(fields, "Chain", contract.chain_id === 8453 ? "Base · 8453" : contract.chain_id);
    appendPair(fields, "Audit-provider risk rating", contract.risk_level_enum || contract.risk_level);
    appendPair(fields, "Buy tax reported", Number.isFinite(contract.buy_tax_pct) ? `${number(contract.buy_tax_pct, 4)}%` : null);
    appendPair(fields, "Sell tax reported", Number.isFinite(contract.sell_tax_pct) ? `${number(contract.sell_tax_pct, 4)}%` : null);
    appendPair(fields, "Source verification claim", contract.is_contract_verified);
    appendPair(fields, "External audit provider", contract.reference_source);
    appendPair(fields, "External contract-audit response", contract.error_message);
    appendCodes($("contract-codes"), [...(Array.isArray(contract.hit_risks) ? contract.hit_risks : []), ...(Array.isArray(contract.hit_cautions) ? contract.hit_cautions : []), ...(Array.isArray(contract.evidence) ? contract.evidence : [])]);
  };
  const renderProvenance = (risk, evidence, contract) => {
    const rows = $("provenance-rows");
    rows.replaceChildren();
    const entries = Array.isArray(risk?.evidence_provenance) ? risk.evidence_provenance.slice() : [];
    if (contract) entries.push({ evidence_type: "contract_security", verification_status: contract.status, source: contract.reference_source, chain_id: contract.chain_id, timestamp: contract.observation_timestamp || null });
    entries.forEach((entry) => {
      const row = document.createElement("tr");
      const chainBlock = [entry.chain_id != null ? `Chain ${entry.chain_id}` : null, entry.block_number != null ? `Block ${entry.block_number}` : null].filter(Boolean).join(" · ") || "Base chain or block not returned";
      [entry.evidence_type, entry.verification_status || "UNVERIFIED", entry.source || "Evidence source not returned", chainBlock, entry.timestamp || "Observation time not returned"].forEach((value, index) => {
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
      ? `Base token risk findings are present (${severity || "severity not reported"}). Review the contract, issuer and pool evidence below.`
      : status === "NO_RISK_SIGNAL_DETECTED"
        ? "No configured Base-token risk signal was detected. This does not verify the issuer or guarantee token safety."
        : status === "REVIEW"
          ? "Review this Base token’s contract, issuer and pool evidence before relying on it."
        : status === "VERIFIED"
          ? "StockShield returned verified evidence for this Base token. Review the source and scope of each check."
          : "One or more Base token checks are incomplete. Missing evidence is not a clean result.";
    const risk = result.risk_assessment || {};
    const score = $("backend-score");
    score.hidden = !Number.isFinite(risk.risk_score) || classification === "UNVERIFIED" || status === "UNVERIFIED";
    score.textContent = score.hidden ? "" : `StockShield risk score · ${risk.risk_score} / 100`;
    const breakers = Array.isArray(risk.circuit_breakers) ? risk.circuit_breakers : [];
    $("p0-warning").hidden = breakers.length === 0;
    $("p0-list").textContent = breakers.join(" · ");
    $("result-address").textContent = address;
    const evidence = result.evidence && typeof result.evidence === "object" ? result.evidence : {};
    appendIdentity(evidence);
    appendB20(evidence);
    appendLiquidity(evidence);
    appendContract(contract);
    ensureFieldState("identity-fields", evidence.authenticity?.status);
    ensureFieldState("b20-fields", evidence.b20_state?.status);
    ensureFieldState("liquidity-fields", evidence.liquidity?.status);
    $("pool-empty").hidden = Array.isArray(evidence.liquidity?.pool_evidence) && evidence.liquidity.pool_evidence.length > 0;

    const findings = Array.isArray(result.finding_details) ? result.finding_details : [];
    const findingList = $("finding-list");
    findingList.replaceChildren();
    findings.forEach((finding) => {
      const item = document.createElement("li");
      const label = finding.finding || "Token security finding";
      const parts = [label, finding.severity, finding.source, finding.source_status].filter(Boolean);
      item.textContent = parts.join(" · ");
      if (Array.isArray(finding.evidence) && finding.evidence.length) item.textContent += ` — ${finding.evidence.join(", ")}`;
      findingList.appendChild(item);
    });
    $("no-findings").hidden = findings.length > 0;
    $("finding-count").textContent = findings.length ? `${findings.length} token security finding${findings.length === 1 ? "" : "s"}` : "No StockShield security findings were returned for this Base token.";
    $("recommendation").textContent = typeof result.recommendation === "string" ? result.recommendation : "No token-specific recommendation is available. Keep this Base token UNVERIFIED.";
    renderProvenance(risk, evidence, contract);
    $("live-message").textContent = "Base token inspection completed. Coinbase issuer claims and Base RPC observations are shown separately.";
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
    resetSection("liquidity-status", "liquidity-fields", "liquidity-codes");
    appendContract(null);
    $("pool-rows").replaceChildren();
    $("pool-table-wrap").hidden = true;
    $("pool-empty").hidden = false;
    $("finding-list").replaceChildren();
    $("no-findings").hidden = false;
    $("finding-count").textContent = "No StockShield security findings were returned for this Base token.";
    $("recommendation").textContent = "StockShield could not retrieve this Base token’s security evidence. An unavailable check is not a clean result.";
    $("provenance-rows").replaceChildren();
    $("provenance-empty").hidden = false;
    $("live-message").textContent = "Base token inspection failed; security and pool evidence are unavailable.";
  };
  const preparePending = (address) => {
    setStatus($("result-status"), "PENDING");
    $("result-summary").textContent = "Checking Base token identity, contract state and pool liquidity…";
    $("result-address").textContent = address;
    $("backend-score").hidden = true;
    $("p0-warning").hidden = true;
    $("p0-list").textContent = "";
    $("finding-list").replaceChildren();
    $("no-findings").hidden = false;
    $("finding-count").textContent = "Base token checks pending";
    $("recommendation").textContent = "Waiting for the Base token verification results.";
    resetSection("identity-status", "identity-fields", "identity-codes", "PENDING");
    resetSection("b20-status", "b20-fields", "b20-codes", "PENDING");
    resetSection("liquidity-status", "liquidity-fields", "liquidity-codes", "PENDING");
    resetSection("contract-status", "contract-fields", "contract-codes", "PENDING");
    $("pool-rows").replaceChildren();
    $("pool-table-wrap").hidden = true;
    $("pool-empty").hidden = false;
    $("provenance-rows").replaceChildren();
    $("provenance-empty").hidden = false;
    $("live-message").textContent = "Base token checks are running.";
  };
  const requestJson = async (url, signal) => {
    const response = await fetch(url, { method: "GET", headers: { Accept: "application/json" }, signal });
    const body = await response.json().catch(() => null);
    if (!response.ok) throw new Error(typeof body?.error === "string" ? body.error : "StockShield could not retrieve the Base token evidence.");
    if (!body || typeof body !== "object" || Array.isArray(body)) throw new Error("StockShield returned an invalid Base token evidence response.");
    return body;
  };

  const setContextCard = (prefix, state, title, detail) => {
    const card = $(`${prefix}-context-status`)?.closest(".market-context-card");
    const status = $(`${prefix}-context-status`);
    const note = $(`${prefix}-context-detail`);
    if (!status || !note) return;
    if (card) card.dataset.state = state;
    status.textContent = title;
    note.textContent = detail;
  };
  // Fallback context uses available Base market observations and Coinbase reference NAV.
  // It is advisory, never "Verified"; absent data stays Unverified.
  const contextFlags = { basis: false, tape: false };
  const deriveContextFromDiscovery = () => {
    const stocks = Array.isArray(discoveredStocks) ? discoveredStocks : [];
    const gaps = stocks.flatMap((stock) => {
      const dex = marketNumber(stock.market?.price_usd);
      const reference = marketNumber(stock.reference_price_usd);
      return dex !== null && dex > 0 && reference !== null && reference > 0 ? [Math.abs(dex - reference) / reference * 100] : [];
    }).sort((a, b) => a - b);
    const volumes = stocks.map((stock) => marketNumber(stock.market?.volume_24h_usd)).filter((value) => value !== null);
    if (!contextFlags.basis) {
      if (gaps.length) {
        const median = gaps[Math.floor(gaps.length / 2)];
        setContextCard("basis", "ok", "Calculated (advisory)",
          `Base price vs Coinbase reference NAV · ${gaps.length} of ${stocks.length} stocks · median gap ${median.toFixed(2)}% (not an alert; NAV can remain unchanged while the market is closed)`);
      } else {
        setContextCard("basis", "warn", "Not enough data", "A Base pool price and Coinbase reference NAV are needed to calculate this comparison.");
      }
    }
    if (!contextFlags.tape) {
      if (volumes.length) {
        const total = volumes.reduce((sum, value) => sum + value, 0);
        setContextCard("tape", "ok", "Available (advisory)",
          `Base 24h trading volume · ${volumes.length} of ${stocks.length} stocks · ${marketMoney(total)} total`);
      } else {
        setContextCard("tape", "warn", "Unverified", "24-hour trading volume is unavailable across tracked Base pools.");
      }
    }
  };
  const loadMarketContext = async () => {
    const [rpc, basis, tape] = await Promise.all([
      requestJson("/api/stockshield/rpc-health").catch(() => null),
      requestJson("/api/stockshield/afterbook/basis-stats").catch(() => null),
      requestJson("/api/stockshield/afterbook/tape").catch(() => null)
    ]);
    if (rpc?.status === "VERIFIED" && rpc?.chain_id === 8453) {
      setContextCard("rpc", "ok", "Connected", rpc.latest_block ? `Base block ${rpc.latest_block.toLocaleString()}` : "Base mainnet · 8453");
    } else {
      setContextCard("rpc", "error", "Unavailable", "Chain health could not be verified");
    }
    contextFlags.basis = basis?.status === "REFERENCE_AVAILABLE";
    contextFlags.tape = tape?.status === "REFERENCE_AVAILABLE";
    if (contextFlags.basis) setContextCard("basis", "ok", "Reference loaded", `${basis.freshness || "Coinbase reference NAV"} · advisory only`);
    if (contextFlags.tape) setContextCard("tape", "ok", "Available", `${tape.freshness || "Provider reference"} · market-wide`);
    deriveContextFromDiscovery();
  };

  const DISCOVERY_PAGE_SIZE = 20;
  const MAX_DISCOVERY_STOCKS = 1000;
  let discoveryPage = 0;
  const marketNumber = (value) => {
    if (value === null || value === undefined || value === "") return null;
    const parsed = typeof value === "number" ? value : Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  };
  const marketMoney = (value) => {
    const parsed = marketNumber(value);
    if (parsed === null) return "—";
    return "$" + parsed.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 6 });
  };
  const marketUpdatedAt = (value) => {
    if (!value) return "";
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? "" : `Updated ${date.toLocaleString()}`;
  };
  const marketLiquidity = (stock) => marketNumber(stock.market?.liquidity?.reported_total_liquidity_usd);
  const marketStatusLabel = (stock) => {
    const market = stock.market || {};
    if (market.price_usd != null && marketLiquidity(stock) != null) return "Base price + pool liquidity";
    if (market.price_usd != null) return "Base price available";
    if (marketLiquidity(stock) != null) return "Pool liquidity available";
    if (market.status === "NO_ACTIVE_MARKET") return "No active Base pool";
    return "Base price and pool liquidity unavailable";
  };
  const renderMarketBars = (id, rows) => {
    const root = $(id);
    if (!root) return;
    root.replaceChildren();
    const total = rows.reduce((sum, row) => sum + row.value, 0);
    rows.forEach((row) => {
      const line = document.createElement("div");
      line.className = "market-bar-row";
      const label = document.createElement("span");
      label.className = "market-bar-label";
      label.textContent = row.label;
      const track = document.createElement("span");
      track.className = "market-bar-track";
      const bar = document.createElement("span");
      bar.className = "market-bar-fill";
      bar.dataset.tone = row.tone || "blue";
      bar.style.width = `${total > 0 ? Math.max(row.value > 0 ? 3 : 0, (row.value / total) * 100) : 0}%`;
      track.appendChild(bar);
      const value = document.createElement("strong");
      value.className = "market-bar-value";
      value.textContent = row.display ?? String(row.value);
      line.append(label, track, value);
      root.appendChild(line);
    });
  };
  const renderMarketCharts = () => {
    const total = discoveredStocks.length;
    const withPrice = discoveredStocks.filter((stock) => marketNumber(stock.market?.price_usd) !== null).length;
    const withLiquidity = discoveredStocks.filter((stock) => marketLiquidity(stock) !== null).length;
    const withBoth = discoveredStocks.filter((stock) => marketNumber(stock.market?.price_usd) !== null && marketLiquidity(stock) !== null).length;
    const noObservation = Math.max(0, total - Math.max(withPrice, withLiquidity));
    renderMarketBars("market-coverage-chart", [
      { label: "Base price + pool liquidity", value: withBoth, tone: "green" },
      { label: "Base price only", value: Math.max(0, withPrice - withBoth), tone: "blue" },
      { label: "Base pool liquidity only", value: Math.max(0, withLiquidity - withBoth), tone: "purple" },
      { label: "No price or pool data", value: noObservation, tone: "amber" },
    ].filter((row) => row.value > 0 || total === 0).map((row) => ({ ...row, display: `${row.value} / ${total}` })));

    const gaps = discoveredStocks.map((stock) => {
      const price = marketNumber(stock.market?.price_usd);
      const reference = marketNumber(stock.reference_price_usd);
      return price !== null && reference !== null && reference > 0 ? ((price - reference) / reference) * 100 : null;
    }).filter((value) => value !== null);
    const gapBands = [
      ["Below -5%", gaps.filter((value) => value < -5).length],
      ["-5% to 0%", gaps.filter((value) => value >= -5 && value < 0).length],
      ["0% to 5%", gaps.filter((value) => value >= 0 && value <= 5).length],
      ["Above 5%", gaps.filter((value) => value > 5).length],
    ];
    renderMarketBars("market-gap-chart", (gapBands.length ? gapBands : [["No stocks with both prices", 0]]).map(([label, value], index) => ({
      label, value, tone: index === 0 || index === 3 ? "amber" : "blue", display: `${value}`,
    })));

    const liquidity = discoveredStocks.map(marketLiquidity).filter((value) => value !== null && value >= 0);
    const bands = [
      ["Liquidity unavailable", total - liquidity.length],
      ["<$10k", liquidity.filter((value) => value < 10_000).length],
      ["$10k–$100k", liquidity.filter((value) => value >= 10_000 && value < 100_000).length],
      ["$100k+", liquidity.filter((value) => value >= 100_000).length],
    ];
    renderMarketBars("market-liquidity-chart", bands.map(([label, value], index) => ({
      label, value: Math.max(0, value), tone: index === 0 ? "amber" : "purple", display: `${Math.max(0, value)}`,
    })));
  };
  const makeCell = (value, className = "") => {
    const cell = document.createElement("td");
    cell.textContent = value == null || value === "" ? "—" : String(value);
    if (className) cell.className = className;
    return cell;
  };
  const calculatorUrl = (stock, ticker, price, market) => {
    const params = new URLSearchParams();
    params.set("asset", String(ticker || stock.symbol || ""));
    if (stock.name) params.set("name", String(stock.name));
    if (stock.contract_address) params.set("address", String(stock.contract_address));
    if (price !== null) params.set("price", String(price));
    params.set("source", "Base market data");
    const observed = market.observation_timestamp || market.checked_at;
    if (observed) params.set("updated", String(observed));
    return `/calculators?${params.toString()}`;
  };
  // Brand imagery is presentation only and is never used as issuer evidence.
  const STOCK_LOGO_BRANDS = Object.freeze({
    AAPL:{slug:"apple",domain:"apple.com"},MSFT:{slug:"microsoft",domain:"microsoft.com"},
    NVDA:{slug:"nvidia",domain:"nvidia.com"},AMZN:{slug:"amazon",domain:"amazon.com"},
    GOOGL:{slug:"google",domain:"abc.xyz"},GOOG:{slug:"google",domain:"abc.xyz"},
    META:{slug:"meta",domain:"meta.com"},TSLA:{slug:"tesla",domain:"tesla.com"},
    "BRK.B":{domain:"berkshirehathaway.com"},JPM:{domain:"jpmorgan",domain:"jpmorganchase.com"},
    WMT:{slug:"walmart",domain:"walmart.com"},LLY:{slug:"elililly",domain:"lilly.com"},
    AVGO:{slug:"broadcom",domain:"broadcom.com"},ORCL:{slug:"oracle",domain:"oracle.com"},
    COST:{slug:"costco",domain:"costco.com"},V:{slug:"visa",domain:"visa.com"},
    MA:{slug:"mastercard",domain:"mastercard.com"},NFLX:{slug:"netflix",domain:"netflix.com"},
    AMD:{slug:"amd",domain:"amd.com"},CRM:{slug:"salesforce",domain:"salesforce.com"},
    ADBE:{slug:"adobe",domain:"adobe.com"},QCOM:{slug:"qualcomm",domain:"qualcomm.com"},
    CSCO:{slug:"cisco",domain:"cisco.com"},IBM:{slug:"ibm",domain:"ibm.com"},
    INTC:{slug:"intel",domain:"intel.com"},UBER:{slug:"uber",domain:"uber.com"},
    ABNB:{slug:"airbnb",domain:"airbnb.com"},DIS:{slug:"disney",domain:"thewaltdisneycompany.com"},
    KO:{slug:"cocacola",domain:"coca-colacompany.com"},PEP:{slug:"pepsi",domain:"pepsico.com"},
    MCD:{slug:"mcdonalds",domain:"mcdonalds.com"},NKE:{slug:"nike",domain:"nike.com"},
    PG:{slug:"pg",domain:"pg.com"},HD:{slug:"homedepot",domain:"homedepot.com"},
    CVX:{slug:"chevron",domain:"chevron.com"},XOM:{slug:"exxonmobil",domain:"exxonmobil.com"},
    TM:{slug:"toyota",domain:"toyota.com"},SONY:{slug:"sony",domain:"sony.com"},
    TSM:{slug:"tsmc",domain:"tsmc.com"},ASML:{slug:"asml",domain:"asml.com"},
    SAP:{slug:"sap",domain:"sap.com"},HSBC:{slug:"hsbc",domain:"hsbc.com"},
    NVS:{slug:"novartis",domain:"novartis.com"},RHHBY:{slug:"roche",domain:"roche.com"},
    AZN:{slug:"astrazeneca",domain:"astrazeneca.com"},PFE:{slug:"pfizer",domain:"pfizer.com"},
    MRK:{slug:"merck",domain:"merck.com"},NVO:{slug:"novonordisk",domain:"novonordisk.com"},
    MC:{slug:"lvmh",domain:"lvmh.com"},OR:{slug:"loreal",domain:"loreal.com"},
    SIE:{slug:"siemens",domain:"siemens.com"},SU:{slug:"schneiderelectric",domain:"se.com"},
    CAT:{slug:"caterpillar",domain:"caterpillar.com"},GE:{slug:"generalelectric",domain:"geaerospace.com"},
    BA:{slug:"boeing",domain:"boeing.com"},LMT:{slug:"lockheedmartin",domain:"lockheedmartin.com"},
    GS:{slug:"goldmansachs",domain:"goldmansachs.com"},MS:{slug:"morganstanley",domain:"morganstanley.com"},
    BAC:{slug:"bankofamerica",domain:"bankofamerica.com"},BLK:{slug:"blackrock",domain:"blackrock.com"},
    PYPL:{slug:"paypal",domain:"paypal.com"}
  });
  const stockLogoTicker = (stock) => String(stock.underlying_ticker || stock.underlying_symbol || stock.symbol || "")
    .replace(/c$/i, "").trim().toUpperCase();
  const createStockLogo = (stock) => {
    const ticker = stockLogoTicker(stock);
    const brand = STOCK_LOGO_BRANDS[ticker];
    const wrapper = document.createElement("span");
    wrapper.className = "market-stock-logo";
    wrapper.setAttribute("aria-hidden", "true");
    const fallback = document.createElement("span");
    fallback.className = "market-stock-logo-fallback";
    fallback.textContent = ticker.replace(/[^A-Z0-9]/g, "").slice(0, 2) || "ST";
    const image = document.createElement("img");
    image.className = "market-stock-logo-image";
    image.alt = "";
    image.loading = "lazy";
    image.decoding = "async";
    image.referrerPolicy = "no-referrer";
    const candidates = [];
    // Coinbase publishes a stable per-token image route for every token in this directory.
    if (typeof stock.symbol === "string" && stock.symbol.trim()) {
      candidates.push("https://api.coinbase.com/v1/tokenized-stocks/images/" +
        encodeURIComponent(stock.symbol.trim()) + ".png");
    }
    const supplied = [stock.icon_url, stock.logo_url, stock.logo_uri, stock.image_url, stock.logo]
      .find(value => typeof value === "string" && /^https:\/\//i.test(value.trim()));
    if (supplied && !candidates.includes(supplied.trim())) candidates.push(supplied.trim());
    if (brand?.slug) candidates.push("https://cdn.simpleicons.org/" + encodeURIComponent(brand.slug));
    if (brand?.domain) candidates.push("https://www.google.com/s2/favicons?domain=" + encodeURIComponent(brand.domain) + "&sz=64");
    if (candidates.length) {
      let candidateIndex = 0;
      image.addEventListener("load", () => { fallback.hidden = true; });
      image.addEventListener("error", () => {
        candidateIndex += 1;
        if (candidateIndex < candidates.length) image.src = candidates[candidateIndex];
        else image.remove();
      });
      image.src = candidates[0];
      wrapper.append(image);
    }
    wrapper.append(fallback);
    return wrapper;
  };
  // Display label only; it never changes a security or liquidity gate.
  const liquidityLabelFor = (liquidity, totalLiquidity) => {
    if (liquidity.risk_label === "HIGH" || liquidity.risk_label === "LOW") return liquidity.risk_label;
    if (totalLiquidity === null) return "MEDIUM";
    return totalLiquidity < 100000 ? "HIGH" : "LOW";
  };
  const baseListingText = status => status === "EXACT_ADDRESS_MATCH" ? "Exact address listed"
    : status === "NOT_IN_LISTING" ? "Not in official listing" : "Not confirmed";

  const createStockIdentity = (stock) => {
    const identity = document.createElement("div");
    identity.className = "market-stock-identity";
    const text = document.createElement("span");
    text.className = "market-stock-copy";
    const symbol = document.createElement("strong");
    symbol.textContent = stock.symbol;
    const name = document.createElement("small");
    name.textContent = stock.name;
    const source = document.createElement("small");
    source.className = "market-stock-source";
    const coinbaseVerified = stock.contract_verification_status === "VERIFIED";
    source.textContent = coinbaseVerified
      ? "Coinbase official · VERIFIED · B20"
      : (stock.third_party_source || stock.market_directory_source || stock.issuer_reference_name || "Third-party source") + " · Not in Coinbase active directory · B20 check required";
    text.append(symbol, name, source);
    identity.append(createStockLogo(stock), text);
    return identity;
  };
  const renderDiscovery = () => {
    const query = $("discovery-search").value.trim().toLowerCase();
    const sort = $("discovery-sort").value;
    const rows = discoveredStocks
      .filter((stock) => `${stock.name} ${stock.symbol} ${stock.underlying_ticker || ""}`.toLowerCase().includes(query))
      .slice()
      .sort((a, b) => {
        if (sort === "ticker") return a.symbol.localeCompare(b.symbol);
        if (sort === "price") {
          const ap = marketNumber(a.market?.price_usd), bp = marketNumber(b.market?.price_usd);
          if (ap === null && bp !== null) return 1;
          if (bp === null && ap !== null) return -1;
          return (bp ?? -1) - (ap ?? -1);
        }
        const al = marketLiquidity(a), bl = marketLiquidity(b);
        if (al === null && bl !== null) return 1;
        if (bl === null && al !== null) return -1;
        if (al !== null && bl !== null && al !== bl) return bl - al;
        return a.symbol.localeCompare(b.symbol);
      });
    const pageCount = Math.max(1, Math.ceil(rows.length / DISCOVERY_PAGE_SIZE));
    discoveryPage = Math.min(discoveryPage, pageCount - 1);
    const startIndex = discoveryPage * DISCOVERY_PAGE_SIZE;
    const visibleRows = rows.slice(startIndex, startIndex + DISCOVERY_PAGE_SIZE);
    const body = $("discovery-rows");
    const mobile = $("discovery-mobile-rows");
    const grid = $("discovery-stock-grid");
    grid.style.setProperty("--stock-grid-rows", String(Math.max(1, Math.min(10, visibleRows.length))));
    body.replaceChildren();
    mobile.replaceChildren();
    grid.replaceChildren();

    visibleRows.forEach((stock) => {
      const market = stock.market || {};
      const liquidity = market.liquidity || {};
      const price = marketNumber(market.price_usd);
      const referencePrice = marketNumber(stock.reference_price_usd);
      const gapPct = price !== null && referencePrice !== null && referencePrice > 0
        ? ((price - referencePrice) / referencePrice) * 100 : null;
      const change = marketNumber(market.price_change_24h_pct);
      const totalLiquidity = marketLiquidity(stock);
      const poolCount = marketNumber(liquidity.pool_count ?? market.pair_count);
      const status = marketStatusLabel(stock);
      const ticker = stock.underlying_ticker || stock.symbol.replace(/c$/, "");

      const tr = document.createElement("tr");
      tr.className = "market-table-row";
      const identity = document.createElement("td");
      identity.className = "market-stock-column";
      const identityWrap = createStockIdentity(stock);
      identity.appendChild(identityWrap);

      const referenceCell = makeCell(referencePrice === null ? "—" : marketMoney(referencePrice), "ss-number market-reference-cell");
      const priceCell = makeCell(price === null ? "—" : marketMoney(price), "ss-number market-price-cell");
      const gapCell = makeCell(gapPct === null ? "—" : `${gapPct > 0 ? "+" : ""}${gapPct.toFixed(2)}%`,
        `ss-number ${gapPct === null ? "market-muted" : gapPct >= 0 ? "market-positive" : "market-negative"}`);
      const changeCell = makeCell(change === null ? "—" : `${change > 0 ? "+" : ""}${change.toFixed(2)}%`,
        `ss-number ${change === null ? "market-muted" : change >= 0 ? "market-positive" : "market-negative"}`);
      const liquidityCell = makeCell(totalLiquidity === null ? "Liquidity unavailable" : marketMoney(totalLiquidity), "ss-number market-liquidity-cell");
      const liquidityRisk = document.createElement("small");
      const liquidityRiskLabel = liquidityLabelFor(liquidity, totalLiquidity);
      liquidityRisk.className = "market-liquidity-risk";
      liquidityRisk.textContent = "Risk: " + liquidityRiskLabel + (liquidityRiskLabel === "HIGH" ? " · Low Liquidity" : liquidityRiskLabel === "MEDIUM" ? " · Unverified" : "");
      liquidityCell.appendChild(liquidityRisk);
      const statusCell = document.createElement("td");
      const statusPill = document.createElement("span");
      statusPill.className = "market-data-pill";
      statusPill.dataset.state = status === "Base price and pool liquidity unavailable" || status === "No active Base pool" ? "missing" : "available";
      statusPill.textContent = status;
      const source = document.createElement("small");
      source.className = "market-source-note";
      source.textContent = marketUpdatedAt(liquidity.observation_timestamp || liquidity.checked_at || market.checked_at || stock.reference_price_updated_at);
      source.hidden = !source.textContent;
      const calculatorLink = document.createElement("a");
      calculatorLink.className = "market-calculator-link";
      calculatorLink.href = calculatorUrl(stock, ticker, price, market);
      calculatorLink.target = "_blank";
      calculatorLink.rel = "noopener noreferrer";
      calculatorLink.textContent = "Calculate";
      calculatorLink.setAttribute("aria-label", `Open calculators for ${ticker || stock.symbol}`);
      statusCell.append(statusPill);
      if (source.textContent) statusCell.append(source);
      statusCell.append(calculatorLink);
      tr.append(identity, referenceCell, priceCell, gapCell, changeCell, liquidityCell, statusCell);
      body.appendChild(tr);

      const gridItem = document.createElement("article");
      gridItem.className = "market-stock-card-item";
      const trigger = document.createElement("button");
      trigger.type = "button";
      trigger.className = "market-stock-card";
      trigger.dataset.stockSymbol = stock.symbol;
      trigger.setAttribute("aria-label", `View ${stock.name} (${stock.symbol}) price chart`);
      trigger.setAttribute("aria-pressed", String(selectedHistorySymbol === stock.symbol));
      const head = document.createElement("div");
      head.className = "market-stock-card-head";
      const tokenIdentity = document.createElement("span");
      tokenIdentity.className = "market-stock-card-token-copy";
      const tokenLabel = document.createElement("small");
      tokenLabel.textContent = "BASE TOKENIZED STOCK";
      const tokenSymbol = document.createElement("strong");
      tokenSymbol.textContent = stock.symbol;
      tokenIdentity.append(tokenLabel, tokenSymbol);
      head.append(createStockLogo(stock), tokenIdentity);
      const priceBlock = document.createElement("div");
      priceBlock.className = "market-stock-card-price";
      const priceValue = document.createElement("strong");
      priceValue.textContent = price === null ? "Base price unavailable" : marketMoney(price);
      const changeLabel = document.createElement("span");
      changeLabel.className = "market-stock-card-change " + (change === null ? "is-muted" : change >= 0 ? "is-positive" : "is-negative");
      changeLabel.textContent = change === null ? "24h price change unavailable" : `${change > 0 ? "+" : ""}${change.toFixed(2)}% · 24h`;
      priceBlock.append(priceValue, changeLabel);
      const cardMetrics = document.createElement("div");
      cardMetrics.className = "market-stock-card-metrics";
      const addCardMetric = (label, value) => {
        const item = document.createElement("div");
        item.className = "market-stock-card-metric";
        const caption = document.createElement("span");
        caption.textContent = label;
        const strong = document.createElement("strong");
        strong.textContent = value;
        item.append(caption, strong);
        cardMetrics.appendChild(item);
      };
      addCardMetric("Token name", stock.name || "Token name unavailable");
      addCardMetric("Source", (stock.contract_verification_status === "VERIFIED") ? "Coinbase official · VERIFIED · B20" : (stock.third_party_source || stock.market_directory_source || stock.issuer_reference_name || "Third-party source") + " · B20 check required");
      addCardMetric("Buy status", stock.buy_eligibility_status === "NO_POSITIVE_SUPPLY" ? "Not buyable — no positive supply" : stock.buy_eligibility_status || "B20, security and executable quote checks required");
      addCardMetric("Gap", gapPct === null ? "—" : `${gapPct > 0 ? "+" : ""}${gapPct.toFixed(2)}%`);
      addCardMetric("Base pool liquidity", totalLiquidity === null ? "Liquidity unavailable" : marketMoney(totalLiquidity));
      addCardMetric("Liquidity risk", liquidityLabelFor(liquidity, totalLiquidity));
      trigger.append(head, priceBlock, cardMetrics);
      gridItem.appendChild(trigger);
      const calcLink = document.createElement("a");
      calcLink.className = "market-stock-card-calculator";
      calcLink.href = calculatorUrl(stock, ticker, price, market);
      calcLink.target = "_blank";
      calcLink.rel = "noopener noreferrer";
      calcLink.textContent = "Calculator";
      calcLink.setAttribute("aria-label", `Open calculator for ${ticker || stock.symbol}`);
      gridItem.appendChild(calcLink);
      grid.appendChild(gridItem);

      const card = document.createElement("article");
      card.className = "market-mobile-card";
      const cardHead = document.createElement("div");
      cardHead.className = "market-mobile-head";
      const cardIdentity = createStockIdentity(stock);
      const cardStatus = statusPill.cloneNode(true);
      cardHead.append(cardIdentity, cardStatus);
      const metrics = document.createElement("div");
      metrics.className = "market-mobile-metrics";
      const addMetric = (label, value, note = "") => {
        const item = document.createElement("div");
        item.className = "market-mobile-metric";
        const caption = document.createElement("span");
        caption.textContent = label;
        const strong = document.createElement("strong");
        strong.textContent = value;
        item.append(caption, strong);
        if (note) { const small = document.createElement("small"); small.textContent = note; item.appendChild(small); }
        metrics.appendChild(item);
      };
      addMetric("Source", (stock.contract_verification_status === "VERIFIED") ? "Coinbase official · VERIFIED · B20" : (stock.third_party_source || stock.market_directory_source || stock.issuer_reference_name || "Third-party source") + " · B20 check required");
      addMetric("Buy status", stock.buy_eligibility_status === "NO_POSITIVE_SUPPLY" ? "Not buyable — no positive supply" : stock.buy_eligibility_status || "B20, security and executable quote checks required");
      addMetric("Base Markets listing", baseListingText(stock.base_markets_listing_status));
      addMetric("Coinbase reference NAV", referencePrice === null ? "Coinbase reference NAV unavailable" : marketMoney(referencePrice));
      addMetric("Base pool price", price === null ? "Base pool price unavailable" : marketMoney(price));
      addMetric("Gap", gapPct === null ? "—" : `${gapPct > 0 ? "+" : ""}${gapPct.toFixed(2)}%`);
      addMetric("24h price change", change === null ? "—" : `${change > 0 ? "+" : ""}${change.toFixed(2)}%`);
      addMetric("Liquidity risk", liquidityLabelFor(liquidity, totalLiquidity));
      addMetric("Base pool liquidity", totalLiquidity === null ? "Liquidity unavailable" : marketMoney(totalLiquidity),
        marketUpdatedAt(liquidity.observation_timestamp || liquidity.checked_at || market.checked_at));
      addMetric("Base pools", poolCount === null ? "—" : String(poolCount));
      const address = document.createElement("code");
      address.className = "market-contract";
      address.textContent = stock.contract_address;
      const mobileCalculatorLink = calculatorLink.cloneNode(true);
      card.append(cardHead, metrics, address, mobileCalculatorLink);
      mobile.appendChild(card);
    });

    $("discovery-table-wrap").hidden = true;
    mobile.hidden = true;
    grid.hidden = rows.length === 0;
    $("discovery-empty").hidden = rows.length > 0;
    $("discovery-empty").textContent = discoveredStocks.length === 0
      ? "No issuer-listed Base tokenized stocks are currently available."
      : "No tokenized stocks match this ticker or company-name search.";
    $("discovery-pager").hidden = rows.length <= DISCOVERY_PAGE_SIZE;
    $("discovery-page-label").textContent = rows.length
      ? `Showing ${startIndex + 1}–${Math.min(startIndex + visibleRows.length, rows.length)} of ${rows.length}`
      : "0 stocks";
    $("discovery-page-prev").disabled = discoveryPage === 0;
    $("discovery-page-next").disabled = discoveryPage >= pageCount - 1;

    const priceCount = discoveredStocks.filter((stock) => marketNumber(stock.market?.price_usd) !== null).length;
    const liquidityCount = discoveredStocks.filter((stock) => marketLiquidity(stock) !== null).length;
    renderMarketCharts();
    $("market-total").textContent = String(discoveredStocks.length);
    $("market-price-count").textContent = String(priceCount);
    $("market-liquidity-count").textContent = String(liquidityCount);
    $("market-missing-count").textContent = String(discoveredStocks.length - Math.max(priceCount, liquidityCount));
    $("discovery-status").textContent = rows.length
      ? `${rows.length} tokens · ${priceCount} with Base prices · ${liquidityCount} with Base pool liquidity · sorted by ${sort === "liquidity" ? "Base pool liquidity" : sort === "price" ? "Base price availability" : "ticker"}.`
      : "No tokenized-stock records match the current view.";
  };
  const historyUsd = (value) => {
    const amount = marketNumber(value);
    return amount === null ? "—" : `${amount.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  };
  const historyTime = (value) => new Date(value).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
  const publishStockHistory = () => {
    const detail = { symbol: selectedHistorySymbol, data: stockHistoryData };
    window.payGuardStockShieldHistory = detail;
    window.dispatchEvent(new CustomEvent("payguard:stockshield-history", { detail }));
  };
  const setHistoryEmpty = (message, status = message) => {
    const chart = $("stock-history-chart");
    const empty = document.createElement("p");
    empty.className = "market-history-empty";
    empty.textContent = message;
    chart.replaceChildren(empty);
    chart.setAttribute("aria-label", message);
    $("stock-history-status").textContent = status;
  };
  const renderStockHistory = () => {
    const data = stockHistoryData;
    const points = Array.isArray(data?.intervals?.[selectedHistoryPeriod]) ? data.intervals[selectedHistoryPeriod] : [];
    const ticker = data?.symbol || selectedHistorySymbol;
    const selectedStock = discoveredStocks.find(stock => String(stock.symbol || "").toUpperCase() === String(selectedHistorySymbol || "").toUpperCase()) || null;
    const currentPrice = marketNumber(selectedStock?.market?.price_usd);
    const currentChange = marketNumber(selectedStock?.market?.price_change_24h_pct);
    $("stock-history-ticker").textContent = ticker ? `· ${ticker}` : "";
    $("stock-history-current-price").textContent = currentPrice === null ? "Current Base pool price unavailable" : marketMoney(currentPrice);
    $("stock-history-current-change").textContent = currentChange === null
      ? "24h price change unavailable"
      : `${currentChange > 0 ? "+" : ""}${currentChange.toFixed(2)}% over 24h`;
    for (const period of ["24h", "7d", "1m"]) {
      const metrics = data?.metrics?.[period];
      $(`stock-history-volume-${period}`).textContent = historyUsd(metrics?.volume_usd);
      const samples = Number(metrics?.sample_count) || 0;
      $(`stock-history-count-${period}`).textContent = samples ? `${samples.toLocaleString()} real hourly samples` : "No Base pool OHLCV candles available";
    }
    const nav = data?.reference;
    $("stock-history-nav").textContent = nav?.nav_status === "FRESH" ? historyUsd(nav.effective_nav_usd ?? nav.nav_price_usd) : "—";
    $("stock-history-nav-state").textContent = nav?.nav_status === "FRESH"
      ? (Number.isFinite(Number(data.multiplier)) && Number(data.multiplier) > 0
        ? `Fresh Coinbase reference NAV · token multiplier ${Number(data.multiplier).toLocaleString(undefined, { maximumFractionDigits: 6 })}`
        : "Fresh Coinbase reference NAV · token multiplier unavailable")
      : nav?.nav_status === "STALE" ? `Coinbase reference NAV stale since ${nav.nav_price_updated_at || "date not returned"}` : "Coinbase reference NAV unavailable";
    for (const button of document.querySelectorAll("[data-history-period]")) {
      button.setAttribute("aria-pressed", String(button.dataset.historyPeriod === selectedHistoryPeriod));
    }
    if (data?.status !== "AVAILABLE" || !points.length) {
      setHistoryEmpty("No Base pool OHLCV candles available.", data?.reason || "No Base pool OHLCV candles were returned for this time range.");
      return;
    }
    const usable = points.filter(point => [point.timestamp, point.close].every(value => Number.isFinite(Number(value))));
    if (!usable.length) {
      setHistoryEmpty("No Base pool OHLCV candles available.");
      return;
    }
    const chart = $("stock-history-chart");
    chart.replaceChildren();
    const width = 900, height = 280, pad = { left: 76, right: 18, top: 18, bottom: 34 };
    const prices = usable.map(point => Number(point.close));
    const min = Math.min(...prices), max = Math.max(...prices);
    const spread = max - min || Math.max(max * 0.01, 0.01);
    const low = min - spread * 0.08, high = max + spread * 0.08;
    const x = index => pad.left + (usable.length === 1 ? .5 : index / (usable.length - 1)) * (width - pad.left - pad.right);
    const y = price => pad.top + (high - price) / (high - low) * (height - pad.top - pad.bottom);
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("viewBox", `0 0 ${width} ${height}`);
    svg.setAttribute("preserveAspectRatio", "xMidYMid meet");
    svg.setAttribute("role", "img");
    svg.setAttribute("aria-label", `${ticker} real hourly USD prices over ${selectedHistoryPeriod}; ${usable.length.toLocaleString()} samples from ${historyTime(usable[0].timestamp)} to ${historyTime(usable.at(-1).timestamp)}.`);
    for (let index = 0; index < 4; index++) {
      const value = high - (high - low) * index / 3;
      const grid = document.createElementNS(svg.namespaceURI, "line");
      const yy = y(value);
      grid.setAttribute("x1", String(pad.left)); grid.setAttribute("x2", String(width - pad.right));
      grid.setAttribute("y1", String(yy)); grid.setAttribute("y2", String(yy)); grid.setAttribute("class", "market-history-grid");
      svg.appendChild(grid);
      const label = document.createElementNS(svg.namespaceURI, "text");
      label.setAttribute("x", String(pad.left - 10)); label.setAttribute("y", String(yy + 4)); label.setAttribute("text-anchor", "end");
      label.setAttribute("class", "market-history-axis-label"); label.textContent = historyUsd(value);
      svg.appendChild(label);
    }
    const path = document.createElementNS(svg.namespaceURI, "path");
    path.setAttribute("d", usable.map((point, index) => `${index ? "L" : "M"}${x(index).toFixed(2)},${y(Number(point.close)).toFixed(2)}`).join(" "));
    path.setAttribute("class", "market-history-line");
    const title = document.createElementNS(svg.namespaceURI, "title");
    title.textContent = `${ticker} · ${usable.length.toLocaleString()} real OHLCV candles · ${selectedHistoryPeriod}`;
    path.appendChild(title); svg.appendChild(path);
    const lastIndex = usable.length - 1;
    const dot = document.createElementNS(svg.namespaceURI, "circle");
    dot.setAttribute("cx", String(x(lastIndex))); dot.setAttribute("cy", String(y(Number(usable[lastIndex].close))));
    dot.setAttribute("r", "4.5"); dot.setAttribute("class", "market-history-dot");
    const dotTitle = document.createElementNS(svg.namespaceURI, "title");
    dotTitle.textContent = `${historyTime(usable[lastIndex].timestamp)} · ${historyUsd(usable[lastIndex].close)}`;
    dot.appendChild(dotTitle); svg.appendChild(dot);
    for (const [index, point] of [[0, usable[0]], [lastIndex, usable[lastIndex]]]) {
      const label = document.createElementNS(svg.namespaceURI, "text");
      label.setAttribute("x", String(x(index))); label.setAttribute("y", String(height - 9));
      label.setAttribute("text-anchor", index === 0 ? "start" : "end"); label.setAttribute("class", "market-history-axis-label");
      label.textContent = historyTime(point.timestamp); svg.appendChild(label);
    }
    const crosshair = document.createElementNS(svg.namespaceURI, "line");
    crosshair.setAttribute("class", "market-history-crosshair");
    crosshair.setAttribute("visibility", "hidden");
    svg.appendChild(crosshair);
    const cursorDot = document.createElementNS(svg.namespaceURI, "circle");
    cursorDot.setAttribute("class", "market-history-cursor-dot");
    cursorDot.setAttribute("r", "5");
    cursorDot.setAttribute("visibility", "hidden");
    svg.appendChild(cursorDot);
    svg.setAttribute("tabindex", "0");
    svg.style.touchAction = "pan-y";
    const tooltip = document.createElement("div");
    tooltip.className = "market-history-tooltip";
    tooltip.hidden = true;
    tooltip.setAttribute("aria-live", "polite");
    const showPoint = (event) => {
      const bounds = svg.getBoundingClientRect();
      if (!bounds.width) return;
      const rawX = (event.clientX - bounds.left) / bounds.width * width;
      const plotX = Math.min(width - pad.right, Math.max(pad.left, rawX));
      const ratio = (plotX - pad.left) / (width - pad.left - pad.right);
      const index = Math.max(0, Math.min(usable.length - 1, Math.round(ratio * (usable.length - 1))));
      const point = usable[index];
      const pointX = x(index);
      const pointY = y(Number(point.close));
      crosshair.setAttribute("x1", String(pointX));
      crosshair.setAttribute("x2", String(pointX));
      crosshair.setAttribute("y1", String(pad.top));
      crosshair.setAttribute("y2", String(height - pad.bottom));
      crosshair.setAttribute("visibility", "visible");
      cursorDot.setAttribute("cx", String(pointX));
      cursorDot.setAttribute("cy", String(pointY));
      cursorDot.setAttribute("visibility", "visible");
      tooltip.textContent = `${historyTime(point.timestamp)} · ${historyUsd(point.close)}`;
      tooltip.hidden = false;
      const pixelX = pointX / width * bounds.width;
      tooltip.style.left = `${Math.max(8, Math.min(bounds.width - 188, pixelX - 90))}px`;
      tooltip.style.top = "10px";
    };
    const hidePoint = () => {
      crosshair.setAttribute("visibility", "hidden");
      cursorDot.setAttribute("visibility", "hidden");
      tooltip.hidden = true;
    };
    svg.addEventListener("pointermove", showPoint);
    svg.addEventListener("pointerdown", showPoint);
    svg.addEventListener("pointerleave", hidePoint);
    chart.append(svg, tooltip);
    chart.setAttribute("aria-label", svg.getAttribute("aria-label"));
    $("stock-history-status").textContent = `${usable.length.toLocaleString()} real hourly candles · Base/USDC pool ${data.pool?.address || "address not returned"} · observed ${data.checked_at || "time not returned"} · move or touch the chart to inspect a price candle`;
  };
  const loadStockHistory = async (symbol) => {
    selectedHistorySymbol = symbol;
    const mobileDetail = window.matchMedia("(max-width: 899px)").matches;
    $("stock-history").hidden = false;
    $("discovery-stock-grid").hidden = true;
    $("stock-directory").classList.toggle("market-detail-mobile", mobileDetail);
    const selectedStock = discoveredStocks.find(stock => String(stock.symbol || "").toUpperCase() === String(symbol || "").toUpperCase()) || null;
    const currentPrice = marketNumber(selectedStock?.market?.price_usd);
    const currentChange = marketNumber(selectedStock?.market?.price_change_24h_pct);
    $("stock-history-ticker").textContent = symbol ? `· ${symbol}` : "";
    $("stock-history-current-price").textContent = currentPrice === null ? "Current Base pool price unavailable" : marketMoney(currentPrice);
    $("stock-history-current-change").textContent = currentChange === null
      ? "24h price change unavailable"
      : `${currentChange > 0 ? "+" : ""}${currentChange.toFixed(2)}% over 24h`;
    document.querySelectorAll(".market-stock-card").forEach(button => {
      button.setAttribute("aria-pressed", String(button.dataset.stockSymbol === symbol));
    });
    stockHistoryData = null;
    if (stockHistoryRequest) stockHistoryRequest.abort();
    const sequence = ++stockHistorySequence;
    publishStockHistory();
    if (!symbol) { setHistoryEmpty("No Base pool OHLCV candles available.", "Select a tokenized stock to view its Base pool history."); return; }
    stockHistoryRequest = new AbortController();
    setHistoryEmpty("Loading Base pool OHLCV…", "Requesting Coinbase token identity and Base/USDC pool candles.");
    try {
      const data = await requestJson(`/api/stockshield/history?symbol=${encodeURIComponent(symbol)}`, stockHistoryRequest.signal);
      if (sequence !== stockHistorySequence) return;
      stockHistoryData = data;
      publishStockHistory();
      renderStockHistory();
    } catch (error) {
      if (sequence !== stockHistorySequence || error?.name === "AbortError") return;
      stockHistoryData = null;
      publishStockHistory();
      setHistoryEmpty("No Base pool OHLCV candles available.", error instanceof Error ? error.message : "Base pool price history is unavailable.");
    }
  };

  let discoveryLoading = false;
  const loadDiscovery = async ({ silent = false } = {}) => {
    if (discoveryLoading) return;
    discoveryLoading = true;
    const button = $("discovery-refresh");
    if (!silent) {
      button.disabled = true;
      $("discovery-status").textContent = "Loading Base tokenized stocks and market data…";
      $("market-live-indicator").innerHTML = "<span></span> Updating Base stock prices";
    }
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 30_000);
    try {
      const data = await requestJson("/api/stockshield/discovery", controller.signal);
      if (!Array.isArray(data.stocks) || data.stocks.length > MAX_DISCOVERY_STOCKS || !Number.isInteger(data.chain_id) || data.chain_id !== 8453) {
        throw new Error("The StockShield API returned an invalid Base market directory response.");
      }
      if (silent && data.stocks.length === 0 && discoveredStocks.length > 0 &&
          !["AVAILABLE", "FALLBACK_SNAPSHOT"].includes(data.market_directory_status)) {
        $("discovery-status").textContent = "Could not refresh the Base tokenized-stock list; showing the last successful snapshot.";
        return;
      }
      discoveredStocks = data.stocks.filter((stock) =>
        stock && ADDRESS_RE.test(stock.contract_address || "") &&
        typeof stock.symbol === "string" && typeof stock.name === "string"
      );
      const fallbackMode = Array.isArray(data.evidence) && data.evidence.includes("STOCKSHIELD_BACKEND_UNAVAILABLE");
      const fallbackLabel = data.market_data_status === "UNVERIFIED" ? "Base stock listings connected · market data unavailable" : "Previous Base market snapshot · live refresh unavailable";
      $("market-live-indicator").innerHTML = "<span></span> " + (discoveredStocks.length ? (fallbackMode ? fallbackLabel : "Base tokenized-stock data connected") : "No Base tokenized-stock listings");
      $("market-live-indicator").classList.toggle("market-live-error", discoveredStocks.length === 0);
      try {
        renderDiscovery();
        deriveContextFromDiscovery();
      } catch (renderError) {
        // The API response is already valid. Keep this distinct from a network/API failure.
        console.error("StockShield discovery rendering failed", renderError);
        if (!silent) {
          $("market-live-indicator").textContent = "Stock directory display error";
          $("market-live-indicator").classList.add("market-live-error");
          $("discovery-empty").hidden = false;
          $("discovery-empty").textContent = "Base stock data loaded, but the stock directory could not be displayed. Refresh the page and retry.";
          $("discovery-status").textContent = "Stock directory rendering failed; the Base market API response was received successfully.";
        }
        return;
      }
      if (data.checked_at) $("discovery-status").textContent += " · updated " + new Date(data.checked_at).toLocaleString();
      if (fallbackMode) $("discovery-status").textContent += " · Base prices and pool liquidity are temporarily unavailable";
    } catch (error) {
      if (!silent) {
        discoveredStocks = [];
        try {
          renderDiscovery();
        } catch (renderError) {
          console.error("StockShield empty-state rendering failed", renderError);
        }
        $("market-live-indicator").innerHTML = "<span></span> Base stock-market connection unavailable";
        $("market-live-indicator").classList.add("market-live-error");
        $("discovery-empty").hidden = false;
        $("discovery-empty").textContent = error?.name === "AbortError"
          ? "Base stock-market request timed out. No refreshed prices or pool-liquidity values are available."
          : error instanceof Error
            ? "Base tokenized-stock data could not load: " + error.message
            : "Base tokenized-stock data could not load. The StockShield market service is unavailable.";
        $("discovery-status").textContent = "Base stock directory unavailable. Check the StockShield market service and retry.";
      } else {
        $("discovery-status").textContent = "Base stock-market refresh failed; showing the last successful stock snapshot.";
      }
    } finally {
      clearTimeout(timeout);
      discoveryLoading = false;
      if (!silent) button.disabled = false;
    }
  };
  $("discovery-search").addEventListener("input", () => { discoveryPage = 0; renderDiscovery(); });
  $("discovery-sort").addEventListener("change", () => { discoveryPage = 0; renderDiscovery(); });
  $("discovery-page-prev").addEventListener("click", () => { discoveryPage = Math.max(0, discoveryPage - 1); renderDiscovery(); });
  $("discovery-page-next").addEventListener("click", () => { discoveryPage += 1; renderDiscovery(); });
  $("discovery-refresh").addEventListener("click", loadDiscovery);
  $("discovery-stock-grid").addEventListener("click", (event) => {
    const button = event.target.closest(".market-stock-card");
    if (!button) return;
    loadStockHistory(button.dataset.stockSymbol);
    $("stock-history").scrollIntoView({ block: "start", behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
  });
  $("stock-history-back").addEventListener("click", () => {
    $("stock-history").hidden = true;
    $("discovery-stock-grid").hidden = discoveredStocks.length === 0;
    $("stock-directory").classList.remove("market-detail-mobile");
    selectedHistorySymbol = "";
    document.querySelectorAll(".market-stock-card").forEach(button => button.setAttribute("aria-pressed", "false"));
    $("stock-directory").scrollIntoView({ block: "start", behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
  });
  loadMarketContext();
  loadDiscovery();
  // Refresh the live market directory periodically so newly listed Base stocks
  // appear without a manual page reload. Provider caches keep the request bounded.
  setInterval(() => {
    if (!document.hidden) void loadDiscovery({ silent: true });
  }, 300_000);

  $("inspection-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    const input = $("token-address");
    const error = $("address-error");
    const address = input.value.trim();
    error.hidden = true;
    input.removeAttribute("aria-invalid");
    if (!ADDRESS_RE.test(address)) {
      input.setAttribute("aria-invalid", "true");
      error.textContent = "Enter the Base token contract address: 0x followed by 40 hexadecimal characters.";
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
    button.textContent = "Checking token…";
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 10_000);
    try {
      const [inspection, contract] = await Promise.all([
        requestJson(`/api/stockshield/inspect?address=${encodeURIComponent(address)}`, controller.signal),
        requestJson(`/api/stockshield/contract-security?address=${encodeURIComponent(address)}`, controller.signal)
          .catch((error) => ({ status: "UNVERIFIED", token_address: address, chain_id: 8453, evidence: ["OPTIONAL_CONTRACT_AUDIT_UNAVAILABLE"], reason_code: "OPTIONAL_CONTRACT_AUDIT_UNAVAILABLE", error_message: error instanceof Error ? error.message : "The external contract-audit source did not return a result; the Base token inspection remains separate." }))
      ]);
      renderAssessment(inspection, contract, address);
      results.scrollIntoView({ block: "start", behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
    } catch (requestError) {
      const message = requestError?.name === "AbortError" ? "Base token verification timed out. Contract and pool evidence are unavailable." : requestError instanceof Error ? requestError.message : "StockShield could not be reached to verify this Base token. Contract and pool evidence are unavailable.";
      renderFailure(message, address);
      results.scrollIntoView({ block: "start", behavior: "auto" });
    } finally {
      clearTimeout(timeout);
      results.setAttribute("aria-busy", "false");
      button.disabled = false;
      button.textContent = "Verify token";
    }
  });

  $("copy-address").addEventListener("click", async () => {
    const value = $("result-address").textContent;
    if (!value || !ADDRESS_RE.test(value)) return;
    try {
      await navigator.clipboard.writeText(value);
      $("live-message").textContent = "Base token contract address copied.";
    } catch {
      $("live-message").textContent = "Address copying is unavailable. Select the Base token contract address to copy it.";
    }
  });
})();
