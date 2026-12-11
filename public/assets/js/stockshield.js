(() => {
  "use strict";

  const ADDRESS_RE = /^0x[a-fA-F0-9]{40}$/;
  const $ = (id) => document.getElementById(id);
  let discoveredStocks = [];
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

  const DISCOVERY_PAGE_SIZE = 20;
  let discoveryPage = 0;
  const renderDiscovery = () => {
    const query = $("discovery-search").value.trim().toLowerCase();
    const liquidityValue = (stock) => {
      const raw = stock.market?.liquidity?.reported_total_liquidity_usd;
      if (raw === null || raw === undefined || raw === "") return null;
      const value = typeof raw === "number" ? raw : Number(raw);
      return Number.isFinite(value) && value >= 0 ? value : null;
    };
    const rows = discoveredStocks
      .filter((stock) => `${stock.name} ${stock.symbol}`.toLowerCase().includes(query))
      .sort((a, b) => {
        const aLiquidity = liquidityValue(a);
        const bLiquidity = liquidityValue(b);
        if (aLiquidity === null && bLiquidity !== null) return 1;
        if (aLiquidity !== null && bLiquidity === null) return -1;
        if (aLiquidity !== null && bLiquidity !== null && aLiquidity !== bLiquidity) return bLiquidity - aLiquidity;
        const aPrice = a.market?.price_usd;
        const bPrice = b.market?.price_usd;
        if (aPrice == null && bPrice != null) return 1;
        if (aPrice != null && bPrice == null) return -1;
        return a.name.localeCompare(b.name) || a.symbol.localeCompare(b.symbol);
      });
    const pageCount = Math.max(1, Math.ceil(rows.length / DISCOVERY_PAGE_SIZE));
    discoveryPage = Math.min(discoveryPage, pageCount - 1);
    const startIndex = discoveryPage * DISCOVERY_PAGE_SIZE;
    const visibleRows = rows.slice(startIndex, startIndex + DISCOVERY_PAGE_SIZE);
    const body = $("discovery-rows");
    body.replaceChildren();
    visibleRows.forEach((stock) => {
      const market = stock.market || {};
      const liquidity = market.liquidity || {};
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
      const marketStatus = market.status || liquidity.status || "UNVERIFIED";
      badge.dataset.status = marketStatus;
      badge.textContent = String(marketStatus).replace(/_/g, " ");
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
      const price = market.price_usd;
      const reportedLiquidity = liquidityValue(stock);
      const eligibleLiquidity = liquidity.eligible_total_liquidity_usd;
      const priceObserved = market.checked_at ? `Observed ${market.checked_at}` : market.price_source || "Base DEX price";
      const liquidityObserved = liquidity.observation_timestamp || liquidity.checked_at || market.checked_at || "Observation time not reported";
      metric("Base price", price == null ? null : `$${money(price)}`, price == null ? "No publishable price reported" : priceObserved);
      metric("Reported liquidity", reportedLiquidity == null ? null : `$${money(reportedLiquidity)}`, reportedLiquidity == null ? "No provider value reported" : `${liquidity.source || market.liquidity_source || "Provider-reported"} · ${liquidityObserved}`);
      metric("Eligible liquidity", eligibleLiquidity == null ? null : `$${money(eligibleLiquidity)}`, "Provider-qualified pool data");
      metric("Pools", liquidity.pool_count ?? market.pair_count ?? null, "Base DEX pools returned");
      const actions = document.createElement("div");
      actions.className = "ss-stock-card-actions";
      const inspect = document.createElement("button");
      inspect.type = "button";
      inspect.className = "ss-button ss-button-primary";
      inspect.textContent = "Investigate contract";
      inspect.addEventListener("click", () => {
        $("token-address").value = stock.contract_address;
        $("inspection-form").requestSubmit();
        $("contract-investigation").scrollIntoView({ behavior: "smooth", block: "start" });
      });
      actions.appendChild(inspect);
      card.append(head, contract, metrics, actions);
      body.appendChild(card);
    });
    $("discovery-table-wrap").hidden = rows.length === 0;
    $("discovery-empty").hidden = rows.length > 0;
    $("discovery-empty").textContent = discoveredStocks.length === 0
      ? "No issuer-referenced Base stock entries were returned. Market coverage is unverified."
      : "No listed stock matches this search. Try another ticker or company name.";
    const pager = $("discovery-pager");
    pager.hidden = rows.length <= DISCOVERY_PAGE_SIZE;
    $("discovery-page-label").textContent = rows.length
      ? `Showing ${startIndex + 1}–${Math.min(startIndex + visibleRows.length, rows.length)} of ${rows.length}`
      : "0 stocks";
    $("discovery-page-prev").disabled = discoveryPage === 0;
    $("discovery-page-next").disabled = discoveryPage >= pageCount - 1;
    const withPrice = rows.filter((stock) => stock.market?.price_usd != null).length;
    const withLiquidity = rows.filter((stock) => liquidityValue(stock) !== null).length;
    $("discovery-status").textContent = rows.length
      ? `${rows.length} stock(s) · ${withPrice} with a reported Base price · ${withLiquidity} with reported liquidity. Missing observations remain listed.`
      : "No issuer-referenced stocks match this search.";
  };
  const loadDiscovery = async () => {
    const button = $("discovery-refresh");
    button.disabled = true;
    $("discovery-status").textContent = "Loading provider-reported Base stock liquidity.";
    setStatus($("coverage-status"), "PENDING");
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 10_000);
    try {
      const data = await requestJson("/api/stockshield/discovery", controller.signal);
      if (!Array.isArray(data.stocks) || data.stocks.length > 50 || !Number.isInteger(data.chain_id) || data.chain_id !== 8453) throw new Error("Stock directory response did not match Base chain 8453.");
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
  $("discovery-search").addEventListener("input", () => { discoveryPage = 0; renderDiscovery(); });
  $("discovery-page-prev").addEventListener("click", () => { discoveryPage = Math.max(0, discoveryPage - 1); renderDiscovery(); });
  $("discovery-page-next").addEventListener("click", () => { discoveryPage += 1; renderDiscovery(); });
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
