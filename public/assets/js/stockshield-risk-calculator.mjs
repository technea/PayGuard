export function calculateStockRiskPlan(input = {}) {
  const value = (key) => {
    const raw = input[key];
    if (raw === null || raw === undefined || raw === "") return null;
    const parsed = typeof raw === "number" ? raw : Number(raw);
    return Number.isFinite(parsed) ? parsed : NaN;
  };
  const entry = value("entryPrice");
  const stop = value("stopPrice");
  const target = value("targetPrice");
  const equity = value("accountEquity");
  const budgetValue = value("riskBudgetValue");
  const buyFeePct = value("buyFeePct") ?? 0;
  const sellFeePct = value("sellFeePct") ?? 0;
  const buySlippagePct = value("buySlippagePct") ?? 0;
  const sellSlippagePct = value("sellSlippagePct") ?? 0;
  const poolLiquidityUsd = value("poolLiquidityUsd");
  const reserveCapPct = value("reserveCapPct");
  const volume24hUsd = value("volume24hUsd");
  const volumeCapPct = value("volumeCapPct");

  const required = [entry, stop, budgetValue];
  if (required.some(item => item === null)) return { ok: false, incomplete: true, error: "Enter an entry price, stop price, and risk limit." };
  if ([...required, equity, target, buyFeePct, sellFeePct, buySlippagePct, sellSlippagePct, poolLiquidityUsd, reserveCapPct, volume24hUsd, volumeCapPct].some(Number.isNaN)) {
    return { ok: false, error: "Use valid numbers in all populated fields." };
  }
  if (entry <= 0 || stop <= 0) return { ok: false, error: "Entry and stop prices must be greater than zero." };
  if (stop >= entry) return { ok: false, error: "For this long-position plan, the stop must be below the entry price." };
  if (target !== null && target <= entry) return { ok: false, error: "The target must be above entry for this long-position plan." };
  if (budgetValue <= 0) return { ok: false, error: "Risk limit must be greater than zero." };
  if ([buyFeePct, sellFeePct, buySlippagePct, sellSlippagePct].some(item => item < 0 || item >= 100)) {
    return { ok: false, error: "Fee and slippage assumptions must be between 0% and 100%." };
  }
  if (sellFeePct + sellSlippagePct >= 100) return { ok: false, error: "Combined sell costs must stay below 100%." };
  if (input.riskBudgetMode === "percent" && (!Number.isFinite(equity) || equity <= 0)) {
    return { ok: false, error: "Enter positive account equity to use a percentage risk limit." };
  }
  if (input.riskBudgetMode === "percent" && budgetValue > 100) return { ok: false, error: "Risk limit percentage cannot exceed 100%." };
  if ([poolLiquidityUsd, volume24hUsd].some(item => item !== null && item < 0)) return { ok: false, error: "Liquidity and volume values cannot be negative." };
  if ([reserveCapPct, volumeCapPct].some(item => item !== null && (item < 0 || item > 100))) {
    return { ok: false, error: "Liquidity cap percentages must be between 0% and 100%." };
  }

  const riskBudgetUsd = input.riskBudgetMode === "fixed" ? budgetValue : equity * budgetValue / 100;
  const buyCostFactor = 1 + (buyFeePct + buySlippagePct) / 100;
  const sellProceedsFactor = 1 - (sellFeePct + sellSlippagePct) / 100;
  const entryCostPerShare = entry * buyCostFactor;
  const stopProceedsPerShare = stop * sellProceedsFactor;
  const riskPerShareUsd = entryCostPerShare - stopProceedsPerShare;
  if (!(riskPerShareUsd > 0)) return { ok: false, error: "The stop and cost assumptions do not produce positive risk per share." };

  const riskSizedShares = riskBudgetUsd / riskPerShareUsd;
  const caps = [{ name: "risk budget", shares: riskSizedShares }];
  if (reserveCapPct !== null) {
    if (poolLiquidityUsd === null) return { ok: false, error: "A reserve cap is set, but no reported or manual pool reserve is available." };
    caps.push({ name: "reported reserve cap", shares: poolLiquidityUsd * reserveCapPct / 100 / entry });
  }
  if (volumeCapPct !== null) {
    if (volume24hUsd === null) return { ok: false, error: "A volume cap is set, but real 24-hour pool volume is unavailable." };
    caps.push({ name: "24-hour volume cap", shares: volume24hUsd * volumeCapPct / 100 / entry });
  }
  const uncappedShares = Math.min(...caps.map(cap => cap.shares));
  const plannedShares = Math.floor((uncappedShares + Number.EPSILON) * 10000) / 10000;
  const positionNotionalUsd = plannedShares * entry;
  const stopLossUsd = plannedShares * riskPerShareUsd;
  const breakEvenPrice = entryCostPerShare / sellProceedsFactor;
  const targetNetPerShareUsd = target === null ? null : target * sellProceedsFactor - entryCostPerShare;
  const targetPnlUsd = targetNetPerShareUsd === null ? null : plannedShares * targetNetPerShareUsd;
  const rewardRiskRatio = targetNetPerShareUsd === null ? null : targetNetPerShareUsd / riskPerShareUsd;
  const reserveExposurePct = poolLiquidityUsd !== null && poolLiquidityUsd > 0
    ? positionNotionalUsd / poolLiquidityUsd * 100
    : null;
  const volumeParticipationPct = volume24hUsd !== null && volume24hUsd > 0
    ? positionNotionalUsd / volume24hUsd * 100
    : null;

  return {
    ok: true,
    riskBudgetUsd,
    riskPerShareUsd,
    plannedShares,
    positionNotionalUsd,
    stopLossUsd,
    breakEvenPrice,
    targetPrice: target,
    targetPnlUsd,
    rewardRiskRatio,
    reserveExposurePct,
    volumeParticipationPct,
    limitingCap: caps.reduce((lowest, cap) => cap.shares < lowest.shares ? cap : lowest).name,
    stopReturnPct: positionNotionalUsd > 0 ? -stopLossUsd / positionNotionalUsd * 100 : null,
    targetReturnPct: positionNotionalUsd > 0 && targetPnlUsd !== null ? targetPnlUsd / positionNotionalUsd * 100 : null,
  };
}

const byId = (id) => document.getElementById(id);
const readNumber = (id) => {
  const raw = byId(id)?.value?.trim() ?? "";
  return raw === "" ? null : Number(raw);
};
const usd = (value, digits = 2) => Number.isFinite(value)
  ? new Intl.NumberFormat(undefined, { style: "currency", currency: "USD", maximumFractionDigits: digits, minimumFractionDigits: digits }).format(value)
  : "—";
const quantity = (value) => Number.isFinite(value)
  ? new Intl.NumberFormat(undefined, { maximumFractionDigits: 4, minimumFractionDigits: 0 }).format(value)
  : "—";
const percent = (value, digits = 2) => Number.isFinite(value)
  ? `${new Intl.NumberFormat(undefined, { maximumFractionDigits: digits, minimumFractionDigits: digits }).format(value)}%`
  : "—";
const dateTime = (timestamp) => Number.isFinite(timestamp)
  ? new Date(timestamp).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })
  : "timestamp unavailable";

function mountStockRiskCalculator() {
  const form = byId("stock-risk-form");
  if (!form) return;

  let activeSymbol = "";
  let activeHistory = null;
  let latestClose = null;
  let liquidityWasEdited = false;
  let usedMarketPrice = false;
  let priceTimestamp = null;

  const set = (id, text) => { const node = byId(id); if (node) node.textContent = text; };
  const fieldInput = (id) => byId(id);
  const renderScenario = (priceId, pnlId, returnId, price, pnl, returnPct, tone) => {
    set(priceId, usd(price));
    set(pnlId, usd(pnl));
    set(returnId, percent(returnPct));
    const pnlCell = byId(pnlId);
    if (pnlCell) pnlCell.dataset.tone = tone || "";
  };
  const clearResults = () => {
    ["risk-max-shares", "risk-position-notional", "risk-stop-loss", "risk-reward-ratio", "risk-break-even", "risk-reserve-exposure",
      "risk-scenario-stop-price", "risk-scenario-stop-pnl", "risk-scenario-stop-return", "risk-scenario-be-price", "risk-scenario-be-pnl",
      "risk-scenario-be-return", "risk-scenario-target-price", "risk-scenario-target-pnl", "risk-scenario-target-return",
      "risk-volume-exposure", "risk-budget-used"].forEach(id => set(id, "—"));
    ["risk-scenario-stop-pnl", "risk-scenario-be-pnl", "risk-scenario-target-pnl"].forEach(id => { if (byId(id)) byId(id).dataset.tone = ""; });
    set("risk-size-basis", "Risk budget and optional liquidity caps");
    set("risk-target-note", "Add a target to calculate");
    set("risk-reserve-note", "Reported reserve unavailable");
  };
  const setError = (message, incomplete = false) => {
    const error = byId("risk-form-error");
    error.hidden = !message || incomplete;
    error.textContent = message || "";
    set("risk-result-status", incomplete ? "Waiting for required inputs" : message ? "Check assumptions" : "Plan calculated from inputs");
    if (message || incomplete) clearResults();
  };

  const calculate = () => {
    const input = {
      accountEquity: readNumber("risk-equity"),
      riskBudgetMode: byId("risk-budget-mode").value,
      riskBudgetValue: readNumber("risk-budget-value"),
      entryPrice: readNumber("risk-entry"),
      stopPrice: readNumber("risk-stop"),
      targetPrice: readNumber("risk-target"),
      buyFeePct: readNumber("risk-buy-fee"),
      sellFeePct: readNumber("risk-sell-fee"),
      buySlippagePct: readNumber("risk-buy-slip"),
      sellSlippagePct: readNumber("risk-sell-slip"),
      poolLiquidityUsd: readNumber("risk-pool-liquidity"),
      reserveCapPct: readNumber("risk-reserve-cap"),
      volume24hUsd: Number.isFinite(activeHistory?.metrics?.["24h"]?.volume_usd) ? activeHistory.metrics["24h"].volume_usd : null,
      volumeCapPct: readNumber("risk-volume-cap"),
    };
    const result = calculateStockRiskPlan(input);
    if (!result.ok) {
      setError(result.error, result.incomplete);
      return;
    }
    setError(null);
    set("risk-max-shares", quantity(result.plannedShares));
    set("risk-position-notional", usd(result.positionNotionalUsd));
    set("risk-stop-loss", `−${usd(result.stopLossUsd)}`);
    set("risk-reward-ratio", result.rewardRiskRatio === null ? "—" : `${result.rewardRiskRatio.toFixed(2)}R`);
    set("risk-target-note", result.targetPnlUsd === null ? "Add a target to calculate" : `Net target P&L ${usd(result.targetPnlUsd)}`);
    set("risk-break-even", usd(result.breakEvenPrice, 4));
    set("risk-reserve-exposure", result.reserveExposurePct === null ? "—" : percent(result.reserveExposurePct));
    set("risk-volume-exposure", result.volumeParticipationPct === null ? "—" : percent(result.volumeParticipationPct));
    set("risk-budget-used", percent(result.stopLossUsd / result.riskBudgetUsd * 100));
    set("risk-reserve-note", result.reserveExposurePct === null
      ? "Reported reserve unavailable"
      : `${usd(input.poolLiquidityUsd)} ${liquidityWasEdited ? "manual reserve assumption" : "reported pool reserve"}`);
    set("risk-size-basis", `Limited by ${result.limitingCap}; ${usd(result.riskBudgetUsd)} risk budget`);
    renderScenario("risk-scenario-stop-price", "risk-scenario-stop-pnl", "risk-scenario-stop-return", input.stopPrice, -result.stopLossUsd, result.stopReturnPct, "negative");
    renderScenario("risk-scenario-be-price", "risk-scenario-be-pnl", "risk-scenario-be-return", result.breakEvenPrice, 0, 0, "");
    renderScenario("risk-scenario-target-price", "risk-scenario-target-pnl", "risk-scenario-target-return", input.targetPrice, result.targetPnlUsd, result.targetReturnPct, result.targetPnlUsd === null ? "" : result.targetPnlUsd < 0 ? "negative" : "positive");
  };

  const budgetMode = byId("risk-budget-mode");
  budgetMode.addEventListener("change", () => {
    const percentMode = budgetMode.value === "percent";
    const unit = byId("risk-budget-label").querySelector("small");
    if (unit) unit.textContent = percentMode ? "% of equity" : "USD";
    fieldInput("risk-equity").disabled = !percentMode;
    calculate();
  });
  form.addEventListener("input", (event) => {
    if (event.target?.id === "risk-pool-liquidity") liquidityWasEdited = true;
    if (event.target?.id === "risk-entry") {
      usedMarketPrice = false;
      set("risk-price-source", "Manual entry assumption.");
    }
    calculate();
  });
  form.addEventListener("change", calculate);
  byId("risk-use-market-price").addEventListener("click", () => {
    if (!Number.isFinite(latestClose)) return;
    fieldInput("risk-entry").value = String(latestClose);
    usedMarketPrice = true;
    set("risk-price-source", `Real Base pool close · ${dateTime(priceTimestamp)}`);
    calculate();
  });

  const onHistory = ({ symbol = "", data = null } = {}) => {
    if (symbol !== activeSymbol) {
      activeSymbol = symbol;
      liquidityWasEdited = false;
      fieldInput("risk-pool-liquidity").value = "";
      if (usedMarketPrice) fieldInput("risk-entry").value = "";
      usedMarketPrice = false;
    }
    activeHistory = data;
    const series = data?.intervals?.["1m"];
    const latest = Array.isArray(series) && series.length ? series.reduce((best, point) => point.timestamp > best.timestamp ? point : best) : null;
    latestClose = Number.isFinite(latest?.close) && latest.close > 0 ? latest.close : null;
    priceTimestamp = Number.isFinite(latest?.timestamp) ? latest.timestamp : null;
    byId("risk-use-market-price").disabled = latestClose === null;
    set("risk-price-source", latestClose === null ? "No real market close loaded." : `Real Base pool close · ${dateTime(priceTimestamp)}`);
    set("risk-planner-ticker", symbol ? `· ${symbol}` : "");

    const liquidity = data?.pool?.liquidity_usd;
    if (!liquidityWasEdited) {
      fieldInput("risk-pool-liquidity").value = Number.isFinite(liquidity) && liquidity >= 0 ? String(liquidity) : "";
    }
    const volume = data?.metrics?.["24h"]?.volume_usd;
    fieldInput("risk-volume-24h").value = Number.isFinite(volume) ? usd(volume) : "Not available";
    const source = data?.pool?.address
      ? `${symbol} · Base pool reserve${data.checked_at ? ` · checked ${dateTime(Date.parse(data.checked_at))}` : ""}`
      : symbol ? `${symbol} selected · real pool reserve/volume may be unavailable.` : "Select a stock above or enter your own assumptions.";
    set("risk-planner-source", source);
    set("risk-reserve-note", Number.isFinite(liquidity) ? "Loaded from real Base pool data" : "Reported reserve unavailable");
    calculate();
  };
  window.addEventListener("payguard:stockshield-history", event => onHistory(event.detail));
  if (window.payGuardStockShieldHistory) onHistory(window.payGuardStockShieldHistory);
  calculate();
}

if (typeof document !== "undefined") {
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", mountStockRiskCalculator, { once: true });
  else mountStockRiskCalculator();
}
