(() => {
  "use strict";

  const ADDRESS_RE = /^0x[a-fA-F0-9]{40}$/;
  const $ = (id) => document.getElementById(id);
  let discoveredStocks = [];
  let liveTapeRows = [];
  let liveTapeFetchedAt = null;
  let selectedBasisTicker = "";
  let coinbaseStockTokens = [];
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
    // Always show why a value is UNVERIFIED, and any free on-chain observation beside it.
    const unverifiedReason = (nested) => (nested?.status === "UNVERIFIED" ? nested.reason || nested.reason_code || "NO_REASON_RETURNED" : null);
    appendPair(fields, "Pause state reason", unverifiedReason(state.pause_state), { mono: true });
    appendPair(fields, "Authorization state reason", unverifiedReason(state.authorization_state), { mono: true });
    const observed = evidence.onchain_inspection || {};
    const pauseObs = state.pause_state?.onchain_observation;
    if (pauseObs?.status === "OBSERVED") appendPair(fields, "Observed pause (bytecode, not an audit)", pauseObs.paused === true ? "paused" : "not paused");
    if (pauseObs?.status === "NOT_EXPOSED_BY_CONTRACT") appendPair(fields, "Observed pause (bytecode, not an audit)", "Not exposed by contract");
    const authObs = state.authorization_state?.onchain_observation;
    if (authObs?.status === "OBSERVED") {
      appendPair(fields, "Observed owner (not an audit)", authObs.owner ? `${authObs.owner} (${authObs.owner_type || "UNVERIFIED"})` : authObs.owner_type);
      appendPair(fields, "Observed roles / blacklist", `${authObs.has_role_system ? "role system" : "no role system"} / ${authObs.has_blacklist ? "blacklist function" : "no blacklist function"}`);
    }
    if (authObs?.status === "NOT_EXPOSED_BY_CONTRACT") appendPair(fields, "Observed authorization (not an audit)", "Not exposed by contract");
    appendPair(fields, "On-chain inspection", observed.status === "UNVERIFIED" ? `UNVERIFIED (${observed.reason_code || "NO_REASON_RETURNED"})` : observed.status);
    if (Array.isArray(observed.risk_observations) && observed.risk_observations.length) {
      appendPair(fields, "Observed from bytecode. Not an audit.", observed.risk_observations.join(", "), { mono: true });
    }
    if (observed.stale_data === true) appendPair(fields, "Cached data", "Showing cached on-chain data; the live read failed");
    appendCodes($("b20-codes"), [...(Array.isArray(state.evidence) ? state.evidence : []), ...(Array.isArray(multiplier.evidence) ? multiplier.evidence : [])]);
  };
  const appendLiquidity = (evidence) => {
    const pools = evidence.liquidity || {};
    setStatus($("liquidity-status"), pools.status || "UNVERIFIED");
    const fields = $("liquidity-fields");
    fields.replaceChildren();
    appendPair(fields, "Reported total liquidity", money(pools.reported_total_liquidity_usd));
    appendPair(fields, "Largest reported pool", money(pools.reported_top_pool_liquidity_usd));
    appendPair(fields, "Largest pool share", Number.isFinite(pools.top_pool_share_pct) ? `${number(pools.top_pool_share_pct, 2)}%` : null);
    appendPair(fields, "Pools with liquidity data", pools.pool_count);
    appendPair(fields, "Pool source status", pools.source_status);
    appendPair(fields, "Provider error type", pools.provider_error_type);
    appendPair(fields, "Data source", pools.source || pools.provider);
    appendPair(fields, "Observed", pools.observation_timestamp || pools.checked_at, { mono: true });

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
    appendCodes($("liquidity-codes"), Array.isArray(pools.evidence) ? pools.evidence : []);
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
    resetSection("liquidity-status", "liquidity-fields", "liquidity-codes");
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
    resetSection("liquidity-status", "liquidity-fields", "liquidity-codes", "PENDING");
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

  const setContextCard = (prefix, state, title, detail) => {
    const card = $(`${prefix}-context-status`)?.closest(".market-context-card");
    const status = $(`${prefix}-context-status`);
    const note = $(`${prefix}-context-detail`);
    if (!status || !note) return;
    if (card) card.dataset.state = state;
    status.textContent = title;
    note.textContent = detail;
  };
  // Fallback context built only from data this page already received (DexScreener prices and
  // volume, Coinbase NAV). Shown as "Available (advisory)", never "Verified"; absent data stays Unverified.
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
        setContextCard("basis", "ok", "Available (advisory)",
          `DEX price vs Coinbase NAV · ${gaps.length} of ${stocks.length} stocks · median gap ${median.toFixed(2)}% (not an alert; NAV is held while the market is closed)`);
      } else {
        setContextCard("basis", "warn", "Unverified", "Market reference context is unavailable. No stock has both a DEX price and a Coinbase NAV reference yet.");
      }
    }
    if (!contextFlags.tape) {
      if (volumes.length) {
        const total = volumes.reduce((sum, value) => sum + value, 0);
        setContextCard("tape", "ok", "Available (advisory)",
          `DexScreener 24h volume · ${volumes.length} of ${stocks.length} stocks · ${marketMoney(total)} total · provider-reported`);
      } else {
        setContextCard("tape", "warn", "Unverified", "Tape context is unavailable. No DEX volume has been reported yet.");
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
    const tapeRows = Array.isArray(tape?.rows) ? tape.rows : Array.isArray(tape?.data?.rows) ? tape.data.rows : Array.isArray(tape?.tape?.rows) ? tape.tape.rows : [];
    liveTapeRows = tapeRows.filter((item) => item && typeof item === "object");
    liveTapeFetchedAt = basisNumber(tape?.fetchedAt ?? tape?.data?.fetchedAt ?? tape?.tape?.fetchedAt);
    if (contextFlags.basis) setContextCard("basis", "ok", "Available", `${basis.freshness || "Provider reference"} · advisory only`);
    if (contextFlags.tape) setContextCard("tape", "ok", "Available", `${tape.freshness || "Provider reference"} · market-wide`);
    deriveContextFromDiscovery();
    renderBasisChart();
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
  const marketLiquidity = (stock) => marketNumber(stock.market?.liquidity?.reported_total_liquidity_usd);
  const marketStatusLabel = (stock) => {
    const market = stock.market || {};
    if (market.price_usd != null && marketLiquidity(stock) != null) return "Price + liquidity";
    if (market.price_usd != null) return "Price available";
    if (marketLiquidity(stock) != null) return "Liquidity available";
    if (market.status === "NO_ACTIVE_MARKET") return "No active pool found";
    return "Data unavailable";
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
      { label: "Price + liquidity", value: withBoth, tone: "green" },
      { label: "Price only", value: Math.max(0, withPrice - withBoth), tone: "blue" },
      { label: "Liquidity only", value: Math.max(0, withLiquidity - withBoth), tone: "purple" },
      { label: "No current observation", value: noObservation, tone: "amber" },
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
    renderMarketBars("market-gap-chart", (gapBands.length ? gapBands : [["No comparable observations", 0]]).map(([label, value], index) => ({
      label, value, tone: index === 0 || index === 3 ? "amber" : "blue", display: `${value}`,
    })));

    const liquidity = discoveredStocks.map(marketLiquidity).filter((value) => value !== null && value >= 0);
    const bands = [
      ["Not reported", total - liquidity.length],
      ["<$10k", liquidity.filter((value) => value < 10_000).length],
      ["$10k–$100k", liquidity.filter((value) => value >= 10_000 && value < 100_000).length],
      ["$100k+", liquidity.filter((value) => value >= 100_000).length],
    ];
    renderMarketBars("market-liquidity-chart", bands.map(([label, value], index) => ({
      label, value: Math.max(0, value), tone: index === 0 ? "amber" : "purple", display: `${Math.max(0, value)}`,
    })));
    renderBasisChart();
  };
  const basisNumber = (value) => {
    const parsed = marketNumber(value);
    return parsed !== null ? parsed : null;
  };
  const basisPointsFrom = (payload) => {
    const containers = [payload, payload?.history, payload?.basisHistory, payload?.basis_history, payload?.series];
    for (const container of containers) {
      const groups = Array.isArray(container)
        ? [container]
        : [container?.samples, container?.points, container?.history, container?.rows, container?.series];
      for (const group of groups) {
        if (!Array.isArray(group)) continue;
        const points = group.map((point) => {
          const value = basisNumber(point?.basisBp ?? point?.basis_bp ?? point?.basis_bps ?? point?.basis);
          const ts = basisNumber(point?.ts ?? point?.timestamp ?? point?.time ?? point?.asOfMs ?? point?.as_of_ms);
          return value === null || ts === null ? null : { ts: ts < 1e12 ? ts * 1000 : ts, value };
        }).filter(Boolean);
        if (points.length) return points.sort((a, b) => a.ts - b.ts);
      }
    }
    return [];
  };
  const basisMetricFrom = (row, payload, names) => {
    for (const source of [row, row?.stats, row?.basisStats, row?.basis_stats, payload, payload?.stats, payload?.basisStats, payload?.basis_stats]) {
      for (const name of names) {
        const value = basisNumber(source?.[name]);
        if (value !== null) return value;
      }
    }
    return null;
  };
  const renderBasisChart = () => {
    const plot = $("basis-history-plot");
    if (!plot) return;
    const select = $("basis-history-select");
    const availableRows = liveTapeRows.filter((item) => item.cashTicker || item.ticker || item.symbol);
    const availableTickers = availableRows.map((item) => String(item.cashTicker || item.ticker || item.symbol).toUpperCase().replace(/C$/, ""));
    if (availableTickers.length && !availableTickers.includes(selectedBasisTicker)) selectedBasisTicker = availableTickers[0];
    if (select) {
      const current = select.value;
      select.replaceChildren(...availableRows.map((item, index) => {
        const option = document.createElement("option");
        option.value = availableTickers[index];
        option.textContent = `${availableTickers[index]} · ${item.name || availableTickers[index]}`;
        return option;
      }));
      if (availableTickers.includes(current)) selectedBasisTicker = current;
      select.value = selectedBasisTicker;
      select.disabled = !availableRows.length;
    }
    const row = availableRows.find((item) => String(item.cashTicker || item.ticker || item.symbol).toUpperCase().replace(/C$/, "") === selectedBasisTicker) || null;
    const ticker = String(row?.cashTicker || row?.ticker || row?.symbol || "").toUpperCase().replace(/C$/, "");
    const stock = discoveredStocks.find((item) => String(item?.underlying_ticker || item?.symbol || "").toUpperCase().replace(/C$/, "") === ticker);
    const payload = row?.basisHistory || row?.basis_history || row?.history || row?.series || {};
    const points = basisPointsFrom(row || payload);
    const latest = basisMetricFrom(row, payload, ["basisBp", "basis_bp", "basis_bps", "basis"]);
    if (!points.length && latest !== null && liveTapeFetchedAt !== null) {
      points.push({ ts: liveTapeFetchedAt < 1e12 ? liveTapeFetchedAt * 1000 : liveTapeFetchedAt, value: latest });
    }
    const values = points.map((point) => point.value);
    const average = basisMetricFrom(row, payload, ["averageBp", "average_bp", "avgBasisBp", "meanBp", "mean_bp"]) ?? (values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : null);
    const maximum = basisMetricFrom(row, payload, ["maxAbsBp", "maximumBp", "maxBasisBp", "max_abs_bp"]) ?? (values.length ? Math.max(...values.map(Math.abs)) : null);
    const sampleCount = basisMetricFrom(row, payload, ["sampleCount", "sample_count", "count"]) ?? (points.length || null);
    const fmt = (value) => value === null ? "—" : `${value > 0 ? "+" : ""}${value.toLocaleString(undefined, { maximumFractionDigits: 2 })} bp`;
    $("basis-history-ticker").textContent = ticker ? `· ${ticker}` : "";
    $("basis-history-latest").textContent = fmt(latest);
    $("basis-history-average").textContent = fmt(average);
    $("basis-history-maximum").textContent = fmt(maximum);
    $("basis-history-samples").textContent = sampleCount === null ? "—" : sampleCount.toLocaleString();
    const identity = $("basis-history-identity");
    identity.replaceChildren();
    identity.hidden = !ticker || !stock;
    if (ticker) {
      const icon = makeStockIcon(stock || { symbol: ticker, name: row?.name || ticker }, ticker);
      icon.classList.add("market-basis-icon");
      const label = document.createElement("span");
      label.textContent = ticker;
      identity.append(icon, label);
    }
    const start = points[0]?.ts;
    const end = points[points.length - 1]?.ts;
    $("basis-history-range").textContent = start && end ? `${new Date(start).toLocaleString()} – ${new Date(end).toLocaleString()}` : row?.cashAsOfMs ? `Live · ${new Date(row.cashAsOfMs).toLocaleTimeString()}` : "Live provider snapshot";
    if (!points.length) {
      plot.replaceChildren();
      plot.setAttribute("aria-label", "No live basis history returned.");
      const message = document.createElement("p");
      message.className = "market-basis-empty";
      message.textContent = latest !== null
        ? `Current basis: ${fmt(latest)}. The provider has not returned a historical series for ${ticker}.`
        : "No basis history or current basis value was returned by the live provider.";
      plot.appendChild(message);
      return;
    }
    const width = 720, height = 190, padX = 16, padY = 18;
    const low = Math.min(0, ...values), high = Math.max(0, ...values);
    const span = high - low || 1;
    const coords = points.map((point, index) => ({
      x: padX + (points.length < 2 ? 0 : index / (points.length - 1)) * (width - padX * 2),
      y: padY + ((high - point.value) / span) * (height - padY * 2),
      point,
    }));
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("viewBox", `0 0 ${width} ${height}`);
    svg.setAttribute("preserveAspectRatio", "none");
    svg.setAttribute("role", "img");
    svg.setAttribute("aria-label", points.length > 1
      ? `${points.length.toLocaleString()} live basis samples for ${ticker}, from ${new Date(start).toLocaleString()} to ${new Date(end).toLocaleString()}.`
      : `One live basis sample for ${ticker} at ${new Date(start).toLocaleString()}.`);
    const zero = document.createElementNS(svg.namespaceURI, "line");
    zero.setAttribute("x1", String(padX)); zero.setAttribute("x2", String(width - padX));
    zero.setAttribute("y1", String(padY + ((high - 0) / span) * (height - padY * 2)));
    zero.setAttribute("y2", zero.getAttribute("y1")); zero.setAttribute("class", "market-basis-zero");
    svg.appendChild(zero);
    if (coords.length > 1) {
      const path = coords.map((point, index) => `${index ? "L" : "M"}${point.x.toFixed(2)},${point.y.toFixed(2)}`).join(" ");
      const line = document.createElementNS(svg.namespaceURI, "path");
      line.setAttribute("d", path); line.setAttribute("class", "market-basis-line");
      svg.appendChild(line);
    }
    const last = coords[coords.length - 1];
    const dot = document.createElementNS(svg.namespaceURI, "circle");
    dot.setAttribute("cx", String(last.x)); dot.setAttribute("cy", String(last.y)); dot.setAttribute("r", "4"); dot.setAttribute("class", "market-basis-point");
    svg.appendChild(dot);
    plot.replaceChildren(svg);
    plot.setAttribute("aria-label", points.length > 1 ? `${points.length.toLocaleString()} live basis samples for ${ticker}.` : `One live basis sample for ${ticker}.`);
  };
  $("basis-history-select")?.addEventListener("change", (event) => {
    selectedBasisTicker = event.currentTarget.value;
    renderBasisChart();
  });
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
    if (price !== null) params.set("price", String(price));
    params.set("source", String(market.price_source || "Provider source not reported"));
    const observed = market.observation_timestamp || market.checked_at;
    if (observed) params.set("updated", String(observed));
    return `/calculators?${params.toString()}`;
  };
  const makeStockIcon = (stock, ticker) => {
    const icon = document.createElement("span");
    icon.className = "market-token-icon";
    const resolved = window.PayGuardStockIcons?.resolve?.(stock, ticker) || { fallback: String(ticker || stock.symbol).slice(0, 3).toUpperCase() };
    const fallback = () => {
      icon.replaceChildren();
      icon.dataset.fallback = "true";
      if (resolved.fallbackUrl) {
        const fallbackImage = document.createElement("img");
        fallbackImage.src = resolved.fallbackUrl;
        fallbackImage.alt = "";
        fallbackImage.setAttribute("aria-hidden", "true");
        icon.appendChild(fallbackImage);
      } else {
        icon.textContent = resolved.fallback;
      }
    };
    if (!resolved.url) {
      fallback();
      return icon;
    }
    const image = document.createElement("img");
    image.src = resolved.url;
    image.alt = `${stock.name || ticker || stock.symbol} logo`;
    image.loading = "lazy";
    image.decoding = "async";
    image.referrerPolicy = "no-referrer";
    image.addEventListener("error", fallback, { once: true });
    icon.appendChild(image);
    return icon;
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
      const ticker = stock.underlying_ticker || stock.symbol.replace(/c$/i, "");

      const tr = document.createElement("tr");
      tr.className = "market-table-row";
      const identity = document.createElement("td");
      identity.className = "market-stock-column";
      const identityWrap = document.createElement("div");
      identityWrap.className = "market-stock-identity";
      const icon = makeStockIcon(stock, ticker);
      const textWrap = document.createElement("span");
      textWrap.className = "market-stock-copy";
      const symbol = document.createElement("strong");
      symbol.textContent = stock.symbol;
      const name = document.createElement("small");
      name.textContent = stock.name;
      textWrap.append(symbol, name);
      identityWrap.append(icon, textWrap);
      identity.appendChild(identityWrap);

      const referenceCell = makeCell(referencePrice === null ? "—" : marketMoney(referencePrice), "ss-number market-reference-cell");
      const priceCell = makeCell(price === null ? "—" : marketMoney(price), "ss-number market-price-cell");
      const gapCell = makeCell(gapPct === null ? "—" : `${gapPct > 0 ? "+" : ""}${gapPct.toFixed(2)}%`,
        `ss-number ${gapPct === null ? "market-muted" : gapPct >= 0 ? "market-positive" : "market-negative"}`);
      const changeCell = makeCell(change === null ? "—" : `${change > 0 ? "+" : ""}${change.toFixed(2)}%`,
        `ss-number ${change === null ? "market-muted" : change >= 0 ? "market-positive" : "market-negative"}`);
      const liquidityCell = makeCell(totalLiquidity === null ? "Not reported" : marketMoney(totalLiquidity), "ss-number market-liquidity-cell");
      const statusCell = document.createElement("td");
      const statusPill = document.createElement("span");
      statusPill.className = "market-data-pill";
      statusPill.dataset.state = status === "Data unavailable" || status === "No active pool found" ? "missing" : "available";
      statusPill.textContent = status;
      const source = document.createElement("small");
      source.className = "market-source-note";
      source.textContent = [stock.reference_price_source, market.price_source, liquidity.source, liquidity.observation_timestamp || liquidity.checked_at || market.checked_at].filter(Boolean).join(" · ") || "Provider source not reported";
      const calculatorLink = document.createElement("a");
      calculatorLink.className = "market-calculator-link";
      calculatorLink.href = calculatorUrl(stock, ticker, price, market);
      calculatorLink.textContent = "Calculate";
      calculatorLink.setAttribute("aria-label", `Open calculators for ${ticker || stock.symbol}`);
      statusCell.append(statusPill, source, calculatorLink);
      tr.append(identity, referenceCell, priceCell, gapCell, changeCell, liquidityCell, statusCell);
      body.appendChild(tr);

      const gridItem = document.createElement("article");
      gridItem.className = "market-stock-card-item";
      const priceTrigger = document.createElement("button");
      priceTrigger.type = "button";
      priceTrigger.className = "market-stock-card";
      priceTrigger.dataset.stockSymbol = stock.symbol;
      priceTrigger.setAttribute("aria-label", `View ${stock.name} (${stock.symbol}) price chart`);
      priceTrigger.setAttribute("aria-pressed", String(selectedHistorySymbol === stock.symbol));

      const cardHead = document.createElement("div");
      cardHead.className = "market-stock-card-head";
      cardHead.append(identityWrap.cloneNode(true), statusPill.cloneNode(true));

      const cardPrice = document.createElement("div");
      cardPrice.className = "market-stock-card-price";
      const cardPriceValue = document.createElement("strong");
      cardPriceValue.textContent = price === null ? "Price unavailable" : marketMoney(price);
      const cardChange = document.createElement("span");
      cardChange.className = "market-stock-card-change " + (change === null ? "is-muted" : change >= 0 ? "is-positive" : "is-negative");
      cardChange.textContent = change === null ? "24h change unavailable" : `${change > 0 ? "+" : ""}${change.toFixed(2)}% · 24h`;
      cardPrice.append(cardPriceValue, cardChange);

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
      addCardMetric("Issuer NAV", referencePrice === null ? "Unavailable" : marketMoney(referencePrice));
      addCardMetric("NAV gap", gapPct === null ? "—" : `${gapPct > 0 ? "+" : ""}${gapPct.toFixed(2)}%`);
      addCardMetric("Pool liquidity", totalLiquidity === null ? "Not reported" : marketMoney(totalLiquidity));
      priceTrigger.append(cardHead, cardPrice, cardMetrics);
      gridItem.appendChild(priceTrigger);
      const gridCalculatorLink = document.createElement("a");
      gridCalculatorLink.className = "market-stock-card-calculator";
      gridCalculatorLink.href = calculatorUrl(stock, ticker, price, market);
      gridCalculatorLink.target = "_blank";
      gridCalculatorLink.rel = "noopener";
      gridCalculatorLink.textContent = "Open calculator";
      gridItem.appendChild(gridCalculatorLink);
      grid.appendChild(gridItem);

      const card = document.createElement("article");
      card.className = "market-mobile-card";
      const mobileCardHead = document.createElement("div");
      mobileCardHead.className = "market-mobile-head";
      const cardIdentity = identityWrap.cloneNode(true);
      const cardStatus = statusPill.cloneNode(true);
      mobileCardHead.append(cardIdentity, cardStatus);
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
      addMetric("Issuer reference", referencePrice === null ? "Unavailable" : marketMoney(referencePrice));
      addMetric("Base price", price === null ? "Unavailable" : marketMoney(price));
      addMetric("Gap", gapPct === null ? "—" : `${gapPct > 0 ? "+" : ""}${gapPct.toFixed(2)}%`);
      addMetric("24h change", change === null ? "—" : `${change > 0 ? "+" : ""}${change.toFixed(2)}%`);
      addMetric("Pool liquidity", totalLiquidity === null ? "Not reported" : marketMoney(totalLiquidity),
        liquidity.observation_timestamp || liquidity.checked_at || market.checked_at || "Observation time not reported");
      addMetric("Pools", poolCount === null ? "—" : String(poolCount));
      const address = document.createElement("code");
      address.className = "market-contract";
      address.textContent = stock.contract_address;
      const mobileCalculatorLink = calculatorLink.cloneNode(true);
      card.append(mobileCardHead, metrics, address, mobileCalculatorLink);
      mobile.appendChild(card);
    });

    $("discovery-table-wrap").hidden = true;
    mobile.hidden = true;
    grid.hidden = rows.length === 0;
    $("discovery-empty").hidden = rows.length > 0;
    $("discovery-empty").textContent = discoveredStocks.length === 0
      ? "No issuer-referenced Base stock records were returned. Check the backend connection and reference-data source."
      : "No stock matches this search.";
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
      ? `${rows.length} assets · ${priceCount} prices · ${liquidityCount} liquidity observations · sorted by ${sort === "liquidity" ? "reported liquidity" : sort === "price" ? "price availability" : "ticker"}. Select any stock card to open its real Base price history. The directory is paged to keep the layout compact.`
      : "No market rows to display.";
  };
  const historyUsd = (value) => {
    const amount = marketNumber(value);
    return amount === null ? "—" : `$${amount.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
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
    $("stock-history-current-price").textContent = currentPrice === null ? "Current price unavailable" : marketMoney(currentPrice);
    $("stock-history-current-change").textContent = currentChange === null
      ? "24h change unavailable"
      : `${currentChange > 0 ? "+" : ""}${currentChange.toFixed(2)}% over 24h · provider-reported`;
    $("stock-history-icon").replaceChildren();
    if (ticker) $("stock-history-icon").appendChild(makeStockIcon(data || { symbol: ticker }, ticker));
    for (const period of ["24h", "7d", "1m"]) {
      const metrics = data?.metrics?.[period];
      $(`stock-history-volume-${period}`).textContent = historyUsd(metrics?.volume_usd);
      const samples = Number(metrics?.sample_count) || 0;
      $(`stock-history-count-${period}`).textContent = samples ? `${samples.toLocaleString()} real hourly samples` : "No real data available";
    }
    const nav = data?.reference;
    $("stock-history-nav").textContent = nav?.nav_status === "FRESH" ? historyUsd(nav.effective_nav_usd ?? nav.nav_price_usd) : "—";
    $("stock-history-nav-state").textContent = nav?.nav_status === "FRESH"
      ? (Number.isFinite(Number(data.multiplier)) && Number(data.multiplier) > 0
        ? `Fresh Coinbase NAV · multiplier ${Number(data.multiplier).toLocaleString(undefined, { maximumFractionDigits: 6 })}`
        : "Fresh Coinbase NAV · multiplier unavailable")
      : nav?.nav_status === "STALE" ? `Stale since ${nav.nav_price_updated_at || "unknown"}` : "Coinbase NAV unavailable";
    for (const button of document.querySelectorAll("[data-history-period]")) {
      button.setAttribute("aria-pressed", String(button.dataset.historyPeriod === selectedHistoryPeriod));
    }
    if (data?.status !== "AVAILABLE" || !points.length) {
      setHistoryEmpty("No real data available.", data?.reason || "No real data available for this time range.");
      return;
    }
    const usable = points.filter(point => [point.timestamp, point.close].every(value => Number.isFinite(Number(value))));
    if (!usable.length) {
      setHistoryEmpty("No real data available.");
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
    $("stock-history-status").textContent = `${usable.length.toLocaleString()} real hourly candles · ${data.pool?.address || "Base pool"} · checked ${data.checked_at || "now"} · hover or touch the chart for a price point`;
  };
  const loadStockHistory = async (symbol) => {
    selectedHistorySymbol = symbol;
    const mobileDetail = window.matchMedia("(max-width: 899px)").matches;
    $("stock-history").hidden = false;
    $("discovery-stock-grid").hidden = mobileDetail;
    $("stock-directory").classList.toggle("market-detail-mobile", mobileDetail);
    const selectedStock = discoveredStocks.find(stock => String(stock.symbol || "").toUpperCase() === String(symbol || "").toUpperCase()) || null;
    const currentPrice = marketNumber(selectedStock?.market?.price_usd);
    const currentChange = marketNumber(selectedStock?.market?.price_change_24h_pct);
    $("stock-history-ticker").textContent = symbol ? `· ${symbol}` : "";
    $("stock-history-current-price").textContent = currentPrice === null ? "Current price unavailable" : marketMoney(currentPrice);
    $("stock-history-current-change").textContent = currentChange === null
      ? "24h change unavailable"
      : `${currentChange > 0 ? "+" : ""}${currentChange.toFixed(2)}% over 24h · provider-reported`;
    document.querySelectorAll(".market-stock-card").forEach(button => {
      button.setAttribute("aria-pressed", String(button.dataset.stockSymbol === symbol));
    });
    stockHistoryData = null;
    if (stockHistoryRequest) stockHistoryRequest.abort();
    const sequence = ++stockHistorySequence;
    publishStockHistory();
    if (!symbol) { setHistoryEmpty("No real data available.", "Choose a listed tokenized stock."); return; }
    stockHistoryRequest = new AbortController();
    setHistoryEmpty("Loading real market data…", "Requesting Coinbase identity and Base pool OHLCV.");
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
      setHistoryEmpty("No real data available.", error instanceof Error ? error.message : "Stock history is unavailable.");
    }
  };
  const populateHistoryDirectory = (tokens) => {
    coinbaseStockTokens = tokens.filter(token => token && ADDRESS_RE.test(token.contract_address || "") && typeof token.symbol === "string" && typeof token.name === "string");
  };
  document.querySelectorAll("[data-history-period]").forEach(button => button.addEventListener("click", () => {
    selectedHistoryPeriod = button.dataset.historyPeriod;
    renderStockHistory();
  }));
  const mergeCoinbaseIcons = () => {
    const byAddress = new Map(coinbaseStockTokens.map(token => [token.contract_address.toLowerCase(), token]));
    discoveredStocks = discoveredStocks.map(stock => {
      const token = byAddress.get(stock.contract_address.toLowerCase());
      return token ? {
        ...stock,
        icon_url: token.icon_url || stock.icon_url || null,
        multiplier: token.multiplier ?? null,
        nav_price: token.nav_price ?? null,
        nav_price_updated_at: token.nav_price_updated_at || null,
      } : stock;
    });
  };
  const loadCoinbaseDirectory = async () => {
    try {
      const directory = await requestJson("/api/stockshield/tokenized-stocks");
      if (!Array.isArray(directory.tokens)) throw new Error("Coinbase directory contains no token list.");
      populateHistoryDirectory(directory.tokens);
      mergeCoinbaseIcons();
      renderDiscovery();
    } catch {
      const fallbackTokens = discoveredStocks.map(stock => ({
        symbol: stock.symbol, name: stock.name, contract_address: stock.contract_address,
        icon_url: stock.icon_url || null,
      }));
      if (fallbackTokens.length) populateHistoryDirectory(fallbackTokens);
    }
  };

  const loadDiscovery = async () => {
    const button = $("discovery-refresh");
    button.disabled = true;
    $("discovery-status").textContent = "Loading live Base market data…";
    $("market-live-indicator").innerHTML = "<span></span> Updating";
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 15_000);
    try {
      const data = await requestJson("/api/stockshield/discovery", controller.signal);
      if (!Array.isArray(data.stocks) || data.stocks.length > MAX_DISCOVERY_STOCKS || !Number.isInteger(data.chain_id) || data.chain_id !== 8453) {
        throw new Error("The StockShield API returned an invalid Base market directory response.");
      }
      discoveredStocks = data.stocks.filter((stock) =>
        stock && ADDRESS_RE.test(stock.contract_address || "") &&
        typeof stock.symbol === "string" && typeof stock.name === "string"
      );
      mergeCoinbaseIcons();
      if (!coinbaseStockTokens.length && discoveredStocks.length) {
        populateHistoryDirectory(discoveredStocks.map(stock => ({
          symbol: stock.symbol, name: stock.name, contract_address: stock.contract_address,
          icon_url: stock.icon_url || null,
        })));
      }
      const fallbackMode = Array.isArray(data.evidence) && data.evidence.includes("STOCKSHIELD_BACKEND_UNAVAILABLE");
      const fallbackLabel = data.market_data_status === "UNVERIFIED" ? "Registry connected · market data unavailable" : "Market data fallback · backend unavailable";
      $("market-live-indicator").innerHTML = "<span></span> " + (discoveredStocks.length ? (fallbackMode ? fallbackLabel : "Market data connected") : "No stock references");
      $("market-live-indicator").classList.toggle("market-live-error", discoveredStocks.length === 0);
      renderDiscovery();
      deriveContextFromDiscovery();
      if (data.checked_at) $("discovery-status").textContent += ` · checked ${data.checked_at}`;
      if (fallbackMode) $("discovery-status").textContent += " · prices and liquidity withheld until StockShield backend is configured";
    } catch (error) {
      discoveredStocks = [];
      renderDiscovery();
      $("market-live-indicator").innerHTML = "<span></span> Connection unavailable";
      $("market-live-indicator").classList.add("market-live-error");
      $("discovery-empty").hidden = false;
      $("discovery-empty").textContent = error?.name === "AbortError"
        ? "Market data request timed out. No market data is being shown until the backend responds."
        : error instanceof Error
          ? `Market data could not load: ${error.message}`
          : "Market data could not load. The backend response is unavailable.";
      $("discovery-status").textContent = "Market API unavailable. Retry after checking the StockShield backend connection.";
    } finally {
      clearTimeout(timeout);
      button.disabled = false;
    }
  };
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
  $("discovery-search").addEventListener("input", () => { discoveryPage = 0; renderDiscovery(); });
  $("discovery-sort").addEventListener("change", () => { discoveryPage = 0; renderDiscovery(); });
  $("discovery-page-prev").addEventListener("click", () => { discoveryPage = Math.max(0, discoveryPage - 1); renderDiscovery(); });
  $("discovery-page-next").addEventListener("click", () => { discoveryPage += 1; renderDiscovery(); });
  $("discovery-refresh").addEventListener("click", loadDiscovery);
  loadMarketContext();
  loadCoinbaseDirectory();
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
