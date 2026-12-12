import { calculateTrade, calculateLiquidityPool, calculateCarry } from "./calculators-core.js";

const $ = (id) => document.getElementById(id);
const numberValue = (id) => $(id)?.value ?? "";
const hasValue = (ids) => ids.some((id) => String(numberValue(id)).trim() !== "");
const formatMoney = (value) => {
  if (!Number.isFinite(value)) return "Unavailable";
  const maximumFractionDigits = Math.abs(value) < 1 ? 6 : 2;
  return new Intl.NumberFormat(undefined, { style: "currency", currency: "USD", minimumFractionDigits: 2, maximumFractionDigits }).format(value);
};
const formatNumber = (value, digits = 4) => Number.isFinite(value)
  ? new Intl.NumberFormat(undefined, { maximumFractionDigits: digits }).format(value)
  : "Unavailable";
const formatPct = (value, digits = 2) => Number.isFinite(value) ? `${formatNumber(value, digits)}%` : "Unavailable";
const formatRatio = (value) => Number.isFinite(value) ? `${formatNumber(value, 2)}:1` : "Unavailable";
const signedMoney = (value) => Number.isFinite(value) ? `${value > 0 ? "+" : value < 0 ? "−" : ""}${formatMoney(Math.abs(value))}` : "Unavailable";
const toneFor = (value) => !Number.isFinite(value) || value === 0 ? "" : value > 0 ? "positive" : "negative";

function addMetric(container, { label, value, note = "", primary = false, tone = "" }) {
  const card = document.createElement("div");
  card.className = `metric-card${primary ? " primary" : ""}`;
  const caption = document.createElement("span");
  caption.className = "metric-label";
  caption.textContent = label;
  const amount = document.createElement("strong");
  amount.className = `metric-value${tone ? ` ${tone}` : ""}`;
  amount.textContent = value;
  card.append(caption, amount);
  if (note) {
    const detail = document.createElement("small");
    detail.className = "metric-note";
    detail.textContent = note;
    card.appendChild(detail);
  }
  container.appendChild(card);
}

function renderMetrics(container, metrics) {
  container.replaceChildren();
  if (!metrics?.length) {
    const placeholder = document.createElement("p");
    placeholder.className = "result-placeholder";
    placeholder.textContent = "Enter the required inputs to see estimates. Outputs use only the assumptions shown in this workspace.";
    container.appendChild(placeholder);
    return;
  }
  metrics.forEach((metric) => addMetric(container, metric));
}

function renderErrors(container, errors, show) {
  container.replaceChildren();
  container.hidden = !show || !errors?.length;
  if (!container.hidden) {
    const list = document.createElement("ul");
    errors.slice(0, 6).forEach((error) => {
      const item = document.createElement("li");
      item.textContent = error;
      list.appendChild(item);
    });
    if (errors.length > 6) {
      const more = document.createElement("li");
      more.textContent = `${errors.length - 6} more input issue(s).`;
      list.appendChild(more);
    }
    container.appendChild(list);
  }
}

function renderRiskSummary(type, result, extraWarnings = []) {
  const card = document.querySelector(`[data-risk-summary="${type}"]`);
  if (!card) return;
  const metrics = card.querySelector(".risk-metrics");
  const scenarios = card.querySelector(".scenario-strip");
  const warningList = card.querySelector(".warning-list");
  metrics.replaceChildren();
  scenarios.replaceChildren();
  warningList.replaceChildren();
  if (!result?.valid || !result.riskSummary) {
    metrics.className = "risk-metrics";
    const placeholder = document.createElement("div");
    placeholder.className = "result-placeholder";
    placeholder.textContent = "Risk metrics appear after valid inputs are provided.";
    metrics.appendChild(placeholder);
    return;
  }
  const summary = result.riskSummary;
  const breakEvenLabel = type === "trade" ? "Break-even price" : type === "liquidity" ? "Break-even daily volume" : "Break-even holding period";
  const breakEvenValue = type === "trade" ? formatMoney(summary.breakEven) : type === "liquidity" ? formatMoney(summary.breakEven) : Number.isFinite(summary.breakEven) ? `${formatNumber(summary.breakEven, 1)} days` : "Unavailable";
  [
    ["Capital at risk", formatMoney(summary.capitalAtRisk)],
    ["Estimated maximum loss", formatMoney(summary.maximumLoss)],
    [breakEvenLabel, breakEvenValue]
  ].forEach(([label, value]) => {
    const item = document.createElement("div");
    item.className = "risk-metric";
    const caption = document.createElement("span"); caption.textContent = label;
    const amount = document.createElement("strong"); amount.textContent = value;
    item.append(caption, amount); metrics.appendChild(item);
  });
  [["Best scenario", summary.bestCase], ["Base scenario", summary.baseCase], ["Worst scenario", summary.worstCase]].forEach(([label, value]) => {
    const item = document.createElement("div"); item.className = "scenario-chip";
    const caption = document.createElement("span"); caption.textContent = label;
    const amount = document.createElement("strong"); amount.className = toneFor(value); amount.textContent = signedMoney(value);
    item.append(caption, amount); scenarios.appendChild(item);
  });
  const warnings = [...(result.warnings || []), ...extraWarnings];
  if (!warnings.length) {
    const clear = document.createElement("p"); clear.className = "warning-clear"; clear.textContent = "No configured warning threshold was crossed for this scenario."; warningList.appendChild(clear);
  } else {
    warnings.forEach((warning) => {
      const item = document.createElement("div"); item.className = "warning-item"; item.dataset.severity = warning.severity || "warning"; item.textContent = warning.message; warningList.appendChild(item);
    });
  }
}

function renderSensitivity(container, items) {
  container.replaceChildren();
  const values = (items || []).filter((item) => Number.isFinite(item.value));
  if (!values.length) {
    const empty = document.createElement("p"); empty.className = "result-placeholder"; empty.textContent = "Sensitivity appears after valid inputs are provided."; container.appendChild(empty); return;
  }
  const maxAbs = Math.max(1, ...values.map((item) => Math.abs(item.value)));
  values.forEach((item) => {
    const row = document.createElement("div"); row.className = "sensitivity-row";
    const label = document.createElement("span"); label.className = "sensitivity-label"; label.textContent = item.label;
    const track = document.createElement("span"); track.className = "sensitivity-track";
    const fill = document.createElement("span"); fill.className = `sensitivity-fill ${toneFor(item.value)}`; fill.style.width = `${Math.max(2, Math.abs(item.value) / maxAbs * 100)}%`; track.appendChild(fill);
    const value = document.createElement("span"); value.className = "sensitivity-value"; value.textContent = signedMoney(item.value);
    row.append(label, track, value); container.appendChild(row);
  });
}

function renderRows(container, rows, columnCount, formatter = (value) => value) {
  container.replaceChildren();
  if (!rows?.length) {
    const row = document.createElement("tr"); const cell = document.createElement("td"); cell.colSpan = columnCount; cell.textContent = "No scenario values available."; row.appendChild(cell); container.appendChild(row); return;
  }
  rows.forEach((values) => {
    const row = document.createElement("tr");
    values.forEach((value) => {
      const cell = document.createElement("td");
      if (typeof value === "object" && value !== null) {
        cell.textContent = formatter(value.value);
        if (value.tone) cell.className = value.tone;
      } else cell.textContent = formatter(value);
      row.appendChild(cell);
    });
    container.appendChild(row);
  });
}

function getTradeInput() {
  const lots = [...document.querySelectorAll(".entry-lot")].map((row) => ({
    quantity: row.querySelector('[name="quantity"]')?.value ?? "",
    entryPrice: row.querySelector('[name="entryPrice"]')?.value ?? ""
  }));
  return {
    lots,
    currentPrice: numberValue("trade-current-price"),
    equity: numberValue("trade-equity"),
    buyFeePct: numberValue("trade-buy-fee"),
    sellFeePct: numberValue("trade-sell-fee"),
    buySlippagePct: numberValue("trade-buy-slip"),
    sellSlippagePct: numberValue("trade-sell-slip"),
    stopLoss: numberValue("trade-stop"),
    takeProfit: numberValue("trade-take-profit"),
    riskMode: numberValue("trade-risk-mode"),
    riskPct: numberValue("trade-risk-pct"),
    fixedRisk: numberValue("trade-fixed-risk"),
    concentrationLimitPct: numberValue("trade-concentration-limit"),
    minimumRiskReward: numberValue("trade-minimum-rr"),
    leverage: numberValue("trade-leverage")
  };
}

function tradeMetrics(result) {
  if (!result.valid) return [];
  const out = result.outputs;
  const asset = numberValue("trade-asset").trim() || "Not specified";
  return [
    { label: "Selected asset", value: asset, note: "User-entered or prefilled; not independently verified." },
    { label: "Total invested capital", value: formatMoney(out.investedCapital), note: "Entry notional plus buy fee and slippage.", primary: true },
    { label: "Entry fees & slippage", value: formatMoney(out.entryCosts), note: "Applied to the entered entry-lot notional." },
    { label: "Estimated exit fees & slippage", value: formatMoney(out.estimatedExitCosts), note: "Applied to the full position at the entered current / exit price." },
    { label: "Weighted average entry", value: formatMoney(out.averageEntry) },
    { label: "Position value", value: formatMoney(out.positionValue), note: "Gross value at current / exit price." },
    { label: "Unrealized P&L", value: signedMoney(out.unrealizedPnl), note: "Current mark less invested capital; excludes estimated exit costs.", tone: toneFor(out.unrealizedPnl), primary: true },
    { label: "Estimated realized P&L at exit", value: signedMoney(out.estimatedRealizedPnl), note: "Full-position exit at the entered price, after sell fees and slippage.", tone: toneFor(out.estimatedRealizedPnl) },
    { label: "P&L percentage", value: formatPct(out.pnlPct), tone: toneFor(out.pnlPct) },
    { label: "Break-even price", value: formatMoney(out.breakEvenPrice), note: "Includes entry and exit fees / slippage." },
    { label: "Stop-loss distance", value: formatPct(out.stopDistancePct) },
    { label: "Maximum loss at stop", value: formatMoney(out.maximumLossAtStop), tone: "negative" },
    { label: "Risk-sized position", value: Number.isFinite(out.riskSizedQuantity) ? `${formatNumber(out.riskSizedQuantity, 6)} units` : "Unavailable", note: Number.isFinite(out.riskSizedNotional) ? `${formatMoney(out.riskSizedNotional)} notional at weighted entry.` : "Enter a risk budget and valid stop." },
    { label: "Risk / reward", value: formatRatio(out.riskReward), note: "Potential take-profit return ÷ stop risk." },
    { label: "R-multiple", value: Number.isFinite(out.rMultiple) ? `${formatNumber(out.rMultiple, 2)}R` : "Unavailable", note: "Current estimated P&L ÷ stop risk." },
    { label: "Take-profit return", value: formatMoney(out.takeProfitReturn), tone: toneFor(out.takeProfitReturn) },
    { label: "Portfolio exposure", value: formatPct(out.exposurePct), note: "Gross position value ÷ equity." },
    { label: "Remaining risk budget", value: formatMoney(out.remainingRiskBudget), tone: toneFor(out.remainingRiskBudget) },
    ...(out.leverageScenario ? [
      { label: "Leveraged notional scenario", value: formatMoney(out.leverageScenario.notional), note: `${formatNumber(out.leverageScenario.multiplier, 2)}× gross notional; illustrative only.` },
      { label: "Leveraged stop-loss scenario", value: formatMoney(out.leverageScenario.maximumLoss), note: "Loss scales linearly; margin and liquidation not modeled.", tone: "negative" }
    ] : [])
  ];
}

function updateTrade() {
  const result = calculateTrade(getTradeInput());
  const status = $("trade-result-status");
  const errors = $("trade-errors");
  const started = hasValue(["trade-current-price", "trade-equity", "trade-stop", "trade-take-profit", "trade-risk-pct", "trade-fixed-risk", "trade-leverage"]) || [...document.querySelectorAll(".entry-lot input")].some((input) => input.value.trim());
  status.textContent = result.valid ? "Estimates updated from entered values" : started ? "Review required inputs" : "Enter inputs to calculate";
  renderErrors(errors, result.errors, started && !result.valid);
  renderMetrics($("trade-metrics"), tradeMetrics(result));
  const warnings = [...(result.warnings || [])];
  if (prefillInfo.stale) warnings.push({ code: "stale-prefill", severity: "warning", message: "The prefilled Market observation is over 15 minutes old; verify the price before relying on this scenario." });
  renderRiskSummary("trade", result, warnings.filter((item) => item.code === "stale-prefill"));
  renderSensitivity($("trade-sensitivity"), result.valid ? result.outputs.sensitivities : []);
  renderRows($("trade-partials"), result.valid ? result.outputs.partialExits.map((item) => [
    `${item.soldPct}%`, formatMoney(item.remainderExitPrice), { value: signedMoney(item.estimatedPnl), tone: toneFor(item.estimatedPnl) }
  ]) : [], 3);
}

function getLiquidityInput() {
  return {
    model: numberValue("lp-model"), depositUsd: numberValue("lp-deposit"), poolTvl: numberValue("lp-tvl"),
    priceA: numberValue("lp-price-a"), priceB: numberValue("lp-price-b"), feePct: numberValue("lp-fee"),
    dailyVolume: numberValue("lp-volume"), holdingDays: numberValue("lp-days"), poolSharePct: numberValue("lp-share"),
    movementAPct: numberValue("lp-move-a"), movementBPct: numberValue("lp-move-b"), rangePct: numberValue("lp-range"),
    gasCostUsd: numberValue("lp-gas"), transactionCostUsd: numberValue("lp-tx-cost")
  };
}

function liquidityMetrics(result) {
  if (!result.valid) return [];
  const out = result.outputs;
  const pair = numberValue("lp-pair").trim() || "Pair not specified";
  const modelName = out.model === "concentrated" ? "Concentrated-range scenario" : "Constant-product · full-range";
  return [
    { label: "Pool / model", value: pair, note: modelName },
    { label: "Initial Token A allocation", value: `${formatNumber(out.tokenAAmount, 8)} units`, note: `${formatMoney(out.tokenAAmount * Number(numberValue("lp-price-a")))} initial USD value.` },
    { label: "Initial Token B allocation", value: `${formatNumber(out.tokenBAmount, 8)} units`, note: `${formatMoney(out.tokenBAmount * Number(numberValue("lp-price-b")))} initial USD value.` },
    { label: "Estimated pool ownership", value: formatPct(out.poolSharePct, 4), note: numberValue("lp-share").trim() ? "User-entered override." : "Deposit ÷ (TVL + deposit)." },
    { label: "Estimated daily fees", value: formatMoney(out.dailyFees) },
    { label: "Estimated monthly fees", value: formatMoney(out.monthlyFees), note: "30-day simple estimate." },
    { label: "Estimated annual fees", value: formatMoney(out.annualFees), note: "365-day simple estimate." },
    { label: "Fee APR", value: formatPct(out.feeAprPct), note: "Simple, constant-volume estimate." },
    { label: "Estimated fee APY", value: formatPct(out.feeApyPct), note: out.apyAssumption },
    { label: "Impermanent loss", value: formatMoney(out.impermanentLossUsd), note: `${formatPct(out.impermanentLossPct)} vs. holding the initial allocation.`, tone: toneFor(out.impermanentLossUsd) },
    { label: "LP position value", value: formatMoney(out.lpValueAfterMove), note: `Hold value in same price scenario: ${formatMoney(out.holdValueAfterMove)}.` },
    { label: "Fees less impermanent loss", value: formatMoney(out.feesLessImpermanentLoss), tone: toneFor(out.feesLessImpermanentLoss) },
    { label: "Net LP return after costs", value: signedMoney(out.netReturn), note: `${formatPct(out.netReturnPct)} of deposit; includes entered price moves.`, tone: toneFor(out.netReturn), primary: true },
    { label: "Break-even daily volume", value: formatMoney(out.breakEvenDailyVolume), note: "Fees required to offset estimated loss and costs." },
    { label: "Range status", value: out.model === "concentrated" ? out.inRange ? "In range" : "Out of range" : "Full range", note: out.model === "concentrated" ? `Pair price ${formatNumber(out.currentPairPrice, 8)}; range ${formatNumber(out.lowerRangePrice, 8)}–${formatNumber(out.upperRangePrice, 8)}.` : "Constant-product model has no range boundary." }
  ];
}

function updateLiquidity() {
  const result = calculateLiquidityPool(getLiquidityInput());
  const started = hasValue(["lp-deposit", "lp-tvl", "lp-price-a", "lp-price-b", "lp-fee", "lp-volume", "lp-days"]);
  $("liquidity-result-status").textContent = result.valid ? "Estimates updated from entered values" : started ? "Review required inputs" : "Enter inputs to calculate";
  renderErrors($("liquidity-errors"), result.errors, started && !result.valid);
  renderMetrics($("liquidity-metrics"), liquidityMetrics(result));
  renderRiskSummary("liquidity", result);
  renderSensitivity($("liquidity-sensitivity"), result.valid ? result.outputs.sensitivity : []);
  $("liquidity-fee-context").textContent = result.valid ? `Holding-period fees: ${formatMoney(result.outputs.feeIncome)} · estimated IL: ${formatMoney(result.outputs.impermanentLossUsd)}` : "No fee estimate yet";
  renderRows($("liquidity-scenarios"), result.valid ? result.outputs.sensitivity.map((item) => [
    item.label.replace("Token A ", "").replace(" vs Token B", ""),
    { value: signedMoney(item.value), tone: toneFor(item.value) },
    item.inRange ? "In range" : "Out of range"
  ]) : [], 3);
}

function getCarryInput() {
  return {
    spotPrice: numberValue("carry-spot"), perpetualPrice: numberValue("carry-perp"), notional: numberValue("carry-notional"),
    fundingRatePct: numberValue("carry-funding"), intervalHours: numberValue("carry-interval"), holdingDays: numberValue("carry-days"),
    borrowAprPct: numberValue("carry-borrow"), tradeFeePct: numberValue("carry-fee"), slippagePct: numberValue("carry-slip"),
    collateral: numberValue("carry-collateral"), maintenanceMarginPct: numberValue("carry-maintenance"),
    fundingShockPct: numberValue("carry-shock"), exitBasisPct: numberValue("carry-exit-basis"), direction: numberValue("carry-direction")
  };
}

function carryMetrics(result) {
  if (!result.valid) return [];
  const out = result.outputs;
  return [
    { label: "Asset / market", value: numberValue("carry-pair").trim() || "Pair not specified" },
    { label: "Spot / perpetual basis", value: `${formatMoney(out.basisUsd)} · ${formatPct(out.basisPct)}`, note: "Perpetual price minus spot, divided by spot." },
    { label: "Annualized basis", value: formatPct(out.annualizedBasisPct), note: "Simple scaling over the selected holding horizon; not a forecast." },
    { label: "Expected funding", value: signedMoney(out.fundingPnl), note: `${formatNumber(out.fundingEvents, 0)} complete funding event(s) at the entered rate.`, tone: toneFor(out.fundingPnl) },
    { label: "Borrowing / financing cost", value: formatMoney(out.borrowingCost), tone: "negative" },
    { label: "Entry and exit costs", value: formatMoney(out.entryAndExitCosts), note: "Both legs, both sides; entered fee plus slippage." },
    { label: "Basis P&L scenario", value: signedMoney(out.basisPnl), note: `Exit basis assumption: ${formatPct(out.assumedExitBasisPct)}.`, tone: toneFor(out.basisPnl) },
    { label: "Net carry P&L", value: signedMoney(out.netPnl), note: "Funding + basis P&L − financing − costs.", tone: toneFor(out.netPnl), primary: true },
    { label: "Break-even holding period", value: Number.isFinite(out.breakEvenDays) ? `${formatNumber(out.breakEvenDays, 2)} days` : "Not reached", note: "Requires positive daily carry after financing." },
    { label: "Break-even funding rate", value: formatPct(out.breakEvenFundingRatePct, 5), note: "Signed rate per funding interval for the entered horizon." },
    { label: "Return on allocated capital", value: formatPct(out.returnOnCapitalPct), note: `Capital basis: ${formatMoney(out.allocatedCapital)}.`, tone: toneFor(out.returnOnCapitalPct) },
    { label: "Estimated leverage", value: Number.isFinite(out.estimatedLeverage) ? `${formatNumber(out.estimatedLeverage, 2)}×` : "Unavailable", note: "Notional ÷ collateral." },
    { label: "Simplified collateral buffer", value: formatPct(out.liquidationBufferPct), note: "Not venue-specific; requires collateral and maintenance margin.", tone: toneFor(out.liquidationBufferPct) }
  ];
}

function updateCarry() {
  const result = calculateCarry(getCarryInput());
  const started = hasValue(["carry-spot", "carry-perp", "carry-notional", "carry-funding", "carry-interval", "carry-days"]);
  $("carry-result-status").textContent = result.valid ? "Estimates updated from entered values" : started ? "Review required inputs" : "Enter inputs to calculate";
  renderErrors($("carry-errors"), result.errors, started && !result.valid);
  renderMetrics($("carry-metrics"), carryMetrics(result));
  renderRiskSummary("carry", result);
  renderSensitivity($("carry-sensitivity"), result.valid ? result.outputs.sensitivity : []);
  renderRows($("carry-scenarios"), result.valid ? result.outputs.sensitivity.map((item) => [
    `${formatNumber(item.fundingRatePct, 5)}%`, { value: signedMoney(item.value), tone: toneFor(item.value) }
  ]) : [], 2);
}

function createLotRow(quantity = "", entryPrice = "") {
  const row = document.createElement("div"); row.className = "entry-lot";
  const makeField = (labelText, name, value, placeholder) => {
    const label = document.createElement("label"); label.className = "lot-field"; label.appendChild(document.createTextNode(labelText));
    const input = document.createElement("input"); input.type = "number"; input.step = "any"; input.min = "0"; input.inputMode = "decimal"; input.name = name; input.value = value; input.placeholder = placeholder; input.setAttribute("aria-label", labelText);
    label.appendChild(input); return label;
  };
  const qtyField = makeField("Quantity", "quantity", quantity, "Required");
  const priceField = makeField("Entry price · USD", "entryPrice", entryPrice, "Required");
  const remove = document.createElement("button"); remove.type = "button"; remove.className = "remove-lot"; remove.textContent = "×"; remove.setAttribute("aria-label", "Remove entry lot");
  remove.addEventListener("click", () => { if (document.querySelectorAll(".entry-lot").length > 1) row.remove(); else { qtyField.querySelector("input").value = ""; priceField.querySelector("input").value = ""; } updateTrade(); });
  row.append(qtyField, priceField, remove);
  row.addEventListener("input", updateTrade);
  return row;
}

const prefillInfo = { present: false, stale: false, updated: "", source: "" };
function applyMarketPrefill() {
  const query = new URLSearchParams(window.location.search);
  const asset = query.get("asset") || "";
  const name = query.get("name") || "";
  const price = Number(query.get("price"));
  const source = query.get("source") || "Market source not reported";
  const updated = query.get("updated") || "";
  if (!asset && !name && !(Number.isFinite(price) && price > 0)) return;
  prefillInfo.present = true;
  prefillInfo.source = source;
  prefillInfo.updated = updated;
  const parsedUpdated = Date.parse(updated);
  prefillInfo.stale = Number.isFinite(parsedUpdated) && Date.now() - parsedUpdated > 15 * 60 * 1000;
  if (asset || name) $("trade-asset").value = asset || name;
  if (Number.isFinite(price) && price > 0) {
    $("trade-current-price").value = String(price);
    const firstPrice = document.querySelector('.entry-lot [name="entryPrice"]');
    if (firstPrice) firstPrice.value = String(price);
  }
  const title = $("data-origin-title");
  const detail = $("data-origin-detail");
  title.textContent = Number.isFinite(price) && price > 0 ? "Stock Market values prefilled" : "Stock Market asset prefilled; price unavailable";
  const parts = [];
  if (asset || name) parts.push(`Asset: ${asset || name}.`);
  if (Number.isFinite(price) && price > 0) parts.push(`Price: ${formatMoney(price)}.`);
  parts.push(`Source: ${source}.`);
  parts.push(Number.isFinite(parsedUpdated) ? `Observed: ${new Date(parsedUpdated).toLocaleString()}.` : "Observation time was not reported.");
  parts.push("Values are editable and are not refreshed on this page.");
  detail.textContent = parts.join(" ");
  if (prefillInfo.stale) $("data-notice").dataset.stale = "true";
}

function applyTheme(theme) {
  const selected = theme === "dark" ? "dark" : "light";
  document.documentElement.dataset.theme = selected;
  const button = $("theme-toggle");
  button.textContent = selected === "dark" ? "Light theme" : "Dark theme";
  button.setAttribute("aria-label", selected === "dark" ? "Switch to light mode" : "Switch to dark mode");
  button.setAttribute("aria-pressed", String(selected === "dark"));
  try { localStorage.setItem("payguard-dashboard-theme", selected); } catch { /* Storage may be unavailable. */ }
}

function selectTab(name) {
  document.querySelectorAll(".calculator-tab").forEach((tab) => {
    const selected = tab.dataset.tab === name;
    tab.classList.toggle("active", selected);
    tab.setAttribute("aria-selected", String(selected));
    tab.tabIndex = selected ? 0 : -1;
  });
  document.querySelectorAll(".calculator-panel").forEach((panel) => { panel.hidden = panel.dataset.panel !== name; });
}

function init() {
  const lotList = $("trade-lots");
  lotList.replaceChildren(createLotRow());
  $("add-entry-lot").addEventListener("click", () => { lotList.appendChild(createLotRow()); lotList.lastElementChild.querySelector("input")?.focus(); updateTrade(); });
  $("trade-risk-mode").addEventListener("change", () => {
    document.querySelectorAll("[data-risk-field]").forEach((field) => field.classList.toggle("hidden", field.dataset.riskField !== numberValue("trade-risk-mode")));
    updateTrade();
  });
  $("lp-model").addEventListener("change", () => {
    document.querySelector("[data-range-field]").hidden = numberValue("lp-model") !== "concentrated";
    updateLiquidity();
  });
  document.querySelectorAll("[data-form]").forEach((form) => form.addEventListener("input", (event) => {
    if (event.target.id !== "trade-risk-mode" && event.target.id !== "lp-model") {
      if (form.dataset.form === "trade") updateTrade();
      if (form.dataset.form === "liquidity") updateLiquidity();
      if (form.dataset.form === "carry") updateCarry();
    }
  }));
  document.querySelectorAll(".calculator-tab").forEach((tab) => {
    tab.addEventListener("click", () => selectTab(tab.dataset.tab));
    tab.addEventListener("keydown", (event) => {
      if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
      event.preventDefault();
      const tabs = [...document.querySelectorAll(".calculator-tab")];
      const current = tabs.indexOf(tab);
      const index = event.key === "Home" ? 0 : event.key === "End" ? tabs.length - 1 : (current + (event.key === "ArrowRight" ? 1 : -1) + tabs.length) % tabs.length;
      tabs[index].focus(); selectTab(tabs[index].dataset.tab);
    });
  });
  $("theme-toggle").addEventListener("click", () => applyTheme(document.documentElement.dataset.theme === "dark" ? "light" : "dark"));
  try {
    const savedTheme = localStorage.getItem("payguard-dashboard-theme");
    const systemDark = window.matchMedia?.("(prefers-color-scheme: dark)").matches;
    applyTheme(savedTheme === "dark" || savedTheme === "light" ? savedTheme : systemDark ? "dark" : "light");
  } catch { applyTheme("light"); }
  applyMarketPrefill();
  updateTrade(); updateLiquidity(); updateCarry();
}

init();
