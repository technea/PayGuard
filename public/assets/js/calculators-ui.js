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
    placeholder.textContent = "Complete the required fields to calculate results from the values entered above.";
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
    placeholder.textContent = "Risk metrics will appear once the required inputs are valid.";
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
    const empty = document.createElement("p"); empty.className = "result-placeholder"; empty.textContent = "Sensitivity analysis will appear once valid inputs are supplied."; container.appendChild(empty); return;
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
    const row = document.createElement("tr"); const cell = document.createElement("td"); cell.colSpan = columnCount; cell.textContent = "No calculated values are available for this input set."; row.appendChild(cell); container.appendChild(row); return;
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

function renderPayoffChart(container, result) {
  if (!container) return;
  container.replaceChildren();

  const curve = result?.valid ? result.outputs?.payoffCurve : null;
  const points = Array.isArray(curve?.points)
    ? curve.points.filter((point) => Number.isFinite(point?.price) && Number.isFinite(point?.pnl))
    : [];
  if (points.length < 2) {
    const empty = document.createElement("div");
    empty.className = "payoff-empty-state";
    const title = document.createElement("strong");
    title.textContent = "Your payoff chart will appear here";
    const detail = document.createElement("p");
    detail.textContent = "Add at least one valid entry lot and a current / exit price. The curve will use your position size, fees and slippage.";
    empty.append(title, detail);
    container.appendChild(empty);
    return;
  }

  const svgNS = "http://www.w3.org/2000/svg";
  const width = 920, height = 460;
  const left = 136, right = 34, top = 54, bottom = 82;
  const plotWidth = width - left - right;
  const plotHeight = height - top - bottom;
  const minPrice = points[0].price;
  const maxPrice = points[points.length - 1].price;
  const priceSpan = maxPrice - minPrice;
  const rawMinPnl = Math.min(0, ...points.map((point) => point.pnl));
  const rawMaxPnl = Math.max(0, ...points.map((point) => point.pnl));
  const pnlSpan = rawMaxPnl - rawMinPnl;
  const yPadding = Math.max(pnlSpan * 0.12, Math.abs(rawMaxPnl) * 0.04, 0.01);
  const lowPnl = rawMinPnl - yPadding;
  const highPnl = rawMaxPnl + yPadding;
  const x = (price) => left + ((price - minPrice) / (priceSpan || 1)) * plotWidth;
  const y = (pnl) => top + ((highPnl - pnl) / (highPnl - lowPnl || 1)) * plotHeight;
  const svg = document.createElementNS(svgNS, "svg");
  const make = (name, attributes = {}, text = null) => {
    const node = document.createElementNS(svgNS, name);
    Object.entries(attributes).forEach(([key, value]) => node.setAttribute(key, String(value)));
    if (text !== null) node.textContent = text;
    svg.appendChild(node);
    return node;
  };

  svg.setAttribute("viewBox", `0 0 ${width} ${height}`);
  svg.setAttribute("width", String(width));
  svg.setAttribute("height", String(height));
  svg.setAttribute("preserveAspectRatio", "xMidYMid meet");
  svg.setAttribute("role", "img");
  svg.setAttribute("aria-label", "Fee-adjusted estimated profit and loss across hypothetical exit prices. Move the scenario slider below the chart to inspect an exit price.");
  svg.setAttribute("focusable", "false");

  for (let index = 0; index <= 4; index += 1) {
    const value = lowPnl + ((highPnl - lowPnl) * index / 4);
    const py = y(value);
    make("line", { x1: left, y1: py, x2: width - right, y2: py, stroke: "var(--line)", "stroke-width": 1 });
    make("text", { x: left - 10, y: py + 4, "text-anchor": "end", class: "payoff-axis-label" }, formatMoney(value));
  }

  const zeroY = y(0);
  make("line", { x1: left, y1: zeroY, x2: width - right, y2: zeroY, stroke: "var(--muted)", "stroke-width": 1.5, "stroke-dasharray": "5 4" });

  for (let index = 0; index <= 4; index += 1) {
    const price = minPrice + (priceSpan * index / 4);
    const px = x(price);
    make("line", { x1: px, y1: height - bottom, x2: px, y2: height - bottom + 5, stroke: "var(--line-strong)" });
    make("text", { x: px, y: height - bottom + 22, "text-anchor": "middle", class: "payoff-axis-label" }, formatMoney(price));
  }

  make("text", { x: (left + width - right) / 2, y: height - 8, "text-anchor": "middle", class: "payoff-axis-title" }, "Hypothetical exit price (USD)");
  make("text", { x: 15, y: height / 2, transform: `rotate(-90 15 ${height / 2})`, "text-anchor": "middle", class: "payoff-axis-title" }, "Estimated net P&L (USD)");

  const linePoints = points.map((point) => `${x(point.price)},${y(point.pnl)}`).join(" ");
  const firstPoint = points[0], lastPoint = points[points.length - 1];
  const areaPoints = `${x(firstPoint.price)},${zeroY} ${linePoints} ${x(lastPoint.price)},${zeroY}`;
  make("polygon", { points: areaPoints, fill: "var(--accent)", opacity: "0.10" });
  make("polyline", { points: linePoints, fill: "none", stroke: "var(--accent)", "stroke-width": 3.5, "stroke-linecap": "round", "stroke-linejoin": "round" });

  const markerColours = {
    "Stop-loss": "var(--danger)",
    "Target": "var(--positive)",
    "Break-even": "var(--muted)",
    "Current": "var(--accent)",
    "Average entry": "var(--body)"
  };
  const markers = Array.isArray(curve.markers) ? curve.markers : [];
  markers.forEach((marker, index) => {
    if (!Number.isFinite(marker?.price) || !Number.isFinite(marker?.pnl)) return;
    const px = x(marker.price), py = y(marker.pnl);
    const colour = markerColours[marker.label] || "var(--muted)";
    make("line", { x1: px, y1: top, x2: px, y2: height - bottom, stroke: colour, "stroke-width": 1.2, "stroke-dasharray": "4 4", opacity: "0.85" });
    make("circle", { cx: px, cy: py, r: 5, fill: colour, stroke: "var(--surface)", "stroke-width": 1.5 });
    const labelY = index % 2 === 0 ? top + 12 : top + 26;
    make("text", { x: Math.min(width - right - 4, Math.max(left + 4, px)), y: labelY, "text-anchor": "middle", class: "payoff-marker-label", fill: colour }, marker.label);
  });

  container.appendChild(svg);

  const estimateAt = (price) => {
    if (price <= points[0].price) return points[0].pnl;
    if (price >= points[points.length - 1].price) return points[points.length - 1].pnl;
    let rightIndex = points.findIndex((point) => point.price >= price);
    if (rightIndex <= 0) rightIndex = 1;
    const a = points[rightIndex - 1], b = points[rightIndex];
    const proportion = (price - a.price) / (b.price - a.price || 1);
    return a.pnl + (b.pnl - a.pnl) * proportion;
  };

  const currentPrice = positivePrice(numberValue("trade-current-price")) ?? points[Math.floor(points.length / 2)].price;
  const sliderLabel = document.createElement("label");
  sliderLabel.className = "payoff-scenario-control";
  const sliderCaption = document.createElement("span");
  sliderCaption.textContent = "Explore an exit-price scenario";
  const slider = document.createElement("input");
  slider.type = "range";
  slider.min = String(minPrice);
  slider.max = String(maxPrice);
  slider.step = String(Math.max(priceSpan / 500, 0.00000001));
  slider.value = String(Math.min(maxPrice, Math.max(minPrice, currentPrice)));
  slider.setAttribute("aria-label", "Hypothetical exit price");
  const readout = document.createElement("strong");
  readout.className = "payoff-scenario-readout";
  const updateReadout = () => {
    const price = Number(slider.value);
    const pnl = estimateAt(price);
    readout.textContent = "Exit " + formatMoney(price) + " · Estimated net P&L " + signedMoney(pnl);
    readout.classList.toggle("positive", pnl > 0);
    readout.classList.toggle("negative", pnl < 0);
  };
  slider.addEventListener("input", updateReadout);
  sliderLabel.append(sliderCaption, slider, readout);
  container.appendChild(sliderLabel);

  const legend = document.createElement("div");
  legend.className = "payoff-legend";
  [["Stop-loss", "danger"], ["Average entry", "neutral"], ["Break-even", "muted"], ["Current", "accent"], ["Target", "positive"]]
    .filter(([label]) => markers.some((item) => item.label === label))
    .forEach(([label, tone]) => {
      const item = document.createElement("span");
      item.dataset.tone = tone;
      item.textContent = label;
      legend.appendChild(item);
    });
  container.appendChild(legend);
  updateReadout();
}

let stockMarketChartMetric = "liquidity";
function marketChartValue(stock, metric) {
  if (metric === "change") return marketNumber(stock?.market?.price_change_24h_pct);
  if (metric === "volume") return marketNumber(stock?.market?.volume_24h_usd);
  return stockLiquidity(stock);
}
function renderStockMarketComparison() {
  const container = $("stockshield-market-comparison"), tabs = $("stockshield-market-chart-tabs");
  if (!container || !tabs) return;
  tabs.querySelectorAll("[data-market-metric]").forEach((button) => {
    const active = button.dataset.marketMetric === stockMarketChartMetric;
    button.classList.toggle("active", active); button.setAttribute("aria-pressed", String(active));
  });
  const metric = stockMarketChartMetric;
  const entries = stockDirectory.map((stock) => ({ stock, value: marketChartValue(stock, metric) }))
    .filter((item) => item.value !== null && Number.isFinite(item.value))
    .sort((a, b) => metric === "change" ? Math.abs(b.value) - Math.abs(a.value) : b.value - a.value).slice(0, 8);
  container.replaceChildren();
  if (!entries.length) {
    const empty = document.createElement("p"); empty.className = "chart-empty-state";
    empty.textContent = metric === "volume" ? "24-hour volume is not available in the returned StockShield observations." : metric === "change" ? "24-hour price change is not available in the returned StockShield observations." : "Base pool liquidity is not available for the current stock list.";
    container.appendChild(empty); return;
  }
  const max = Math.max(...entries.map((item) => Math.abs(item.value)), 1e-12);
  entries.forEach(({ stock, value }) => {
    const row = document.createElement("div"); row.className = "market-chart-row";
    const name = document.createElement("span"); name.className = "market-chart-symbol"; name.textContent = stock.symbol;
    const track = document.createElement("span"); track.className = "market-chart-track";
    const bar = document.createElement("span"); bar.className = "market-chart-bar";
    if (metric === "change") bar.classList.add(value < 0 ? "negative" : "positive");
    bar.style.width = Math.max(1, Math.abs(value) / max * 100) + "%"; track.appendChild(bar);
    const label = document.createElement("strong"); label.className = "market-chart-value";
    label.textContent = metric === "change" ? (value > 0 ? "+" : "") + formatNumber(value, 2) + "%" : formatMoney(value);
    row.append(name, track, label); container.appendChild(row);
  });
  const note = document.createElement("p"); note.className = "chart-footnote";
  note.textContent = metric === "liquidity" ? "Base stocks with the highest pool liquidity; indicative values, not executable depth." : metric === "volume" ? "Base 24-hour trading volume across available stocks; values may be unavailable or delayed." : "Largest absolute 24-hour moves from available StockShield observations.";
  container.appendChild(note);
}
function renderOrderImpactChart() {
  const container = $("stockshield-order-impact-chart");
  if (!container) return;
  container.replaceChildren();
  const notice = document.createElement("p");
  notice.className = "quote-unavailable-notice";
  notice.textContent = selectedStock
    ? "Live swap quote unavailable — showing StockShield reference liquidity below."
    : "Select a StockShield asset to review reference liquidity. Live execution quotes are not available.";
  container.appendChild(notice);
}

function updateTrade() {
  const result = calculateTrade(getTradeInput());
  const status = $("trade-result-status");
  const errors = $("trade-errors");
  const quantityInputs = [...document.querySelectorAll('.entry-lot input[name="quantity"]')];
  const totalQuantity = quantityInputs.reduce((total, input) => total + (Number(input.value) || 0), 0);
  const quantityReady = Number.isFinite(totalQuantity) && totalQuantity > 0;
  const readiness = $("trade-readiness");
  const resultContent = $("trade-results-content");
  if (readiness) readiness.hidden = quantityReady;
  if (resultContent) resultContent.hidden = !quantityReady;
  document.querySelector('[data-risk-summary="trade"]')?.toggleAttribute("hidden", !quantityReady);
  document.querySelector(".payoff-card")?.toggleAttribute("hidden", !quantityReady);
  document.querySelector(".sensitivity-card")?.toggleAttribute("hidden", !quantityReady);

  const started = hasValue(["trade-current-price", "trade-equity", "trade-stop", "trade-take-profit", "trade-risk-pct", "trade-fixed-risk", "trade-leverage"]) || quantityInputs.some((input) => input.value.trim());
  if (status) status.textContent = !quantityReady ? "Quantity required" : result.valid ? "Results updated" : started ? "Review required inputs" : "Add the required values to calculate";
  renderErrors(errors, result.errors, quantityReady && started && !result.valid);
  renderMetrics($("trade-metrics"), tradeMetrics(result));
  const warnings = [...(result.warnings || [])];
  if (prefillInfo.stale) warnings.push({ code: "stale-prefill", severity: "warning", message: "The market observation is stale or its timestamp is unavailable; verify the price before relying on this scenario." });
  renderRiskSummary("trade", result, warnings.filter((item) => item.code === "stale-prefill"));
  renderSensitivity($("trade-sensitivity"), result.valid ? result.outputs.sensitivities : []);
  renderPayoffChart($("trade-payoff-chart"), result);
  renderOrderImpactChart();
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
  $("liquidity-result-status").textContent = result.valid ? "Results updated from the entered parameters" : started ? "Review required inputs" : "Add the required values to calculate";
  renderErrors($("liquidity-errors"), result.errors, started && !result.valid);
  renderMetrics($("liquidity-metrics"), liquidityMetrics(result));
  renderRiskSummary("liquidity", result);
  renderSensitivity($("liquidity-sensitivity"), result.valid ? result.outputs.sensitivity : []);
  $("liquidity-fee-context").textContent = result.valid ? `Holding-period fees: ${formatMoney(result.outputs.feeIncome)} · estimated IL: ${formatMoney(result.outputs.impermanentLossUsd)}` : "Enter valid pool parameters to calculate fee income.";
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
  $("carry-result-status").textContent = result.valid ? "Results updated from the entered parameters" : started ? "Review required inputs" : "Add the required values to calculate";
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

const ADDRESS_RE = /^0x[a-fA-F0-9]{40}$/;
const prefillInfo = { present: false, stale: false, updated: "", source: "", address: "", price: null };
let stockDirectory = [];
let selectedStock = null;
let lastAutoPriceValue = "";
let marketRequestId = 0;
const STOCK_DIRECTORY_PAGE_SIZE = 8;
let stockDirectoryPage = 0;

function marketNumber(value) {
  if (value === null || value === undefined || value === "") return null;
  const parsed = typeof value === "number" ? value : Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function stockLiquidity(stock) {
  return marketNumber(stock?.market?.liquidity?.eligible_total_liquidity_usd);
}

function liquidityRiskLabel(stock) {
  const tier = stock?.market?.liquidity?.liquidity_tier;
  return ({
    LOW_RISK: "Low Risk",
    MEDIUM_RISK: "Medium Risk",
    HIGH_RISK: "High Risk",
    VERY_HIGH_RISK: "Very High Risk",
    UNVERIFIED: "Liquidity Unverified"
  })[tier] || "Liquidity Unverified";
}

function renderStockDirectory() {
  const browser = $("stockshield-directory-browser");
  const body = $("stockshield-directory-rows");
  const empty = $("stockshield-directory-empty");
  const count = $("stockshield-directory-count");
  const pageLabel = $("stockshield-directory-page");
  const previous = $("stockshield-directory-prev");
  const next = $("stockshield-directory-next");
  if (!browser || !body || !empty || !count || !pageLabel || !previous || !next) return;

  browser.hidden = false;
  const query = String(numberValue("stockshield-asset-search") || "").trim().toLowerCase();
  const sort = numberValue("stockshield-directory-sort") || "liquidity";
  const matches = stockDirectory.filter((stock) => [
    stock.symbol, stock.name, stock.underlying_ticker, stock.contract_address
  ].some((value) => String(value || "").toLowerCase().includes(query)));
  matches.sort((a, b) => {
    if (sort === "ticker") return a.symbol.localeCompare(b.symbol);
    if (sort === "price") {
      const ap = positivePrice(a.market?.price_usd);
      const bp = positivePrice(b.market?.price_usd);
      if (ap === null && bp !== null) return 1;
      if (bp === null && ap !== null) return -1;
      return (bp ?? -1) - (ap ?? -1) || a.symbol.localeCompare(b.symbol);
    }
    const al = stockLiquidity(a);
    const bl = stockLiquidity(b);
    if (al === null && bl !== null) return 1;
    if (bl === null && al !== null) return -1;
    return (bl ?? -1) - (al ?? -1) || a.symbol.localeCompare(b.symbol);
  });

  const pageCount = Math.max(1, Math.ceil(matches.length / STOCK_DIRECTORY_PAGE_SIZE));
  stockDirectoryPage = Math.min(stockDirectoryPage, pageCount - 1);
  const start = stockDirectoryPage * STOCK_DIRECTORY_PAGE_SIZE;
  const visible = matches.slice(start, start + STOCK_DIRECTORY_PAGE_SIZE);
  body.replaceChildren();
  empty.hidden = visible.length > 0;
  if (!visible.length) {
    empty.textContent = stockDirectory.length
      ? "No stock matches this search. Search by ticker, company, underlying ticker, or exact contract address."
      : "StockShield directory unavailable. You can continue with manually entered values.";
  }

  visible.forEach((stock) => {
    const market = stock.market || {};
    const price = positivePrice(market.price_usd);
    const change = marketNumber(market.price_change_24h_pct);
    const liquidity = stockLiquidity(stock);
    const selected = selectedStock?.contract_address?.toLowerCase() === stock.contract_address.toLowerCase();
    const row = document.createElement("tr");
    if (selected) row.classList.add("selected");

    const identity = document.createElement("td");
    const symbol = document.createElement("strong");
    symbol.textContent = stock.symbol;
    const company = document.createElement("small");
    company.textContent = stock.name;
    const contractStatus = document.createElement("small");
    contractStatus.textContent = stock.contract_verification_status === "VERIFIED"
      ? "Coinbase contract verified"
      : "Contract verification not completed";
    contractStatus.title = stock.contract_verification_scope || "Exact issuer-directory address match";
    identity.append(symbol, company, contractStatus);

    const priceCell = document.createElement("td");
    priceCell.textContent = price === null ? "Unavailable" : formatMoney(price);
    if (price === null) priceCell.className = "market-missing";

    const changeCell = document.createElement("td");
    changeCell.textContent = change === null ? "—" : (change > 0 ? "+" : "") + formatNumber(change, 2) + "%";
    if (change !== null) changeCell.className = change > 0 ? "positive" : change < 0 ? "negative" : "";

    const liquidityCell = document.createElement("td");
    const liquidityAmount = document.createElement("strong");
    liquidityAmount.textContent = liquidity === null ? "Not verified" : formatMoney(liquidity);
    const liquidityRisk = document.createElement("small");
    liquidityRisk.textContent = liquidityRiskLabel(stock);
    const liquiditySource = document.createElement("small");
    const sourceName = market.liquidity?.market_source || market.liquidity?.source || "Source unavailable";
    const sourceStatus = market.liquidity?.verification_status || "UNVERIFIED";
    liquiditySource.textContent = sourceStatus + " · " + sourceName;
    liquidityCell.append(liquidityAmount, liquidityRisk, liquiditySource);
    if (liquidity === null) {
      liquidityCell.className = "market-missing";
      const reported = marketNumber(market.liquidity?.reported_total_liquidity_usd);
      if (reported !== null) {
        const reportedNote = document.createElement("small");
        reportedNote.textContent = "Provider reported: " + formatMoney(reported);
        liquidityCell.appendChild(reportedNote);
      }
    }

    const actionCell = document.createElement("td");
    const select = document.createElement("button");
    select.type = "button";
    select.className = "stockshield-select-stock";
    select.dataset.stockAddress = stock.contract_address;
    select.setAttribute("aria-pressed", String(selected));
    select.textContent = selected ? "Selected" : "Select";
    actionCell.appendChild(select);

    row.append(identity, priceCell, changeCell, liquidityCell, actionCell);
    body.appendChild(row);
  });

  count.textContent = matches.length + " matching stock" + (matches.length === 1 ? "" : "s") +
    " · " + stockDirectory.length + " directory assets";
  pageLabel.textContent = matches.length
    ? "Page " + (stockDirectoryPage + 1) + " of " + pageCount
    : "0 results";
  previous.disabled = stockDirectoryPage === 0;
  next.disabled = stockDirectoryPage >= pageCount - 1;
}

function positivePrice(value) {
  if (value === null || value === undefined || value === "") return null;
  const parsed = typeof value === "number" ? value : Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
}

function observationIsStale(updated) {
  const parsed = Date.parse(updated || "");
  return !Number.isFinite(parsed) || Date.now() - parsed > 15 * 60 * 1000;
}

function renderMarketNotice(title, detail, state = "manual") {
  const titleNode = $("data-origin-title");
  const detailNode = $("data-origin-detail");
  if (titleNode) titleNode.textContent = title;
  if (detailNode) detailNode.textContent = detail;
  const notice = $("data-notice");
  if (notice) {
    notice.dataset.stale = state === "stale" ? "true" : "false";
    notice.dataset.state = state;
  }
  const status = $("stockshield-price-status");
  if (status) {
    const statusCopy = {
      live: "Reference updated",
      stale: "Reference may be stale",
      unavailable: "Market data unavailable"
    };
    status.textContent = statusCopy[state] || detail;
  }
}

function renderSelectedAssetSummary(stock = selectedStock) {
  const summary = $("stockshield-asset-summary");
  const controls = $("stockshield-picker-controls");
  if (summary) summary.hidden = !stock;
  if (controls) controls.hidden = Boolean(stock);
  if (!stock) return;

  const symbol = $("stockshield-summary-symbol");
  const company = $("stockshield-summary-company");
  const priceNode = $("stockshield-summary-price");
  const changeNode = $("stockshield-summary-change");
  const liquidityNode = $("stockshield-summary-liquidity");
  if (symbol) symbol.textContent = stock.symbol || "Base asset";
  if (company) company.textContent = stock.name || "Company name unavailable";
  const matchingObservation = prefillInfo.address?.toLowerCase() === String(stock.contract_address || "").toLowerCase() ? prefillInfo.price : null;
  const price = positivePrice(matchingObservation) ?? positivePrice(stock.market?.price_usd);
  if (priceNode) priceNode.textContent = price === null ? "Unavailable" : formatMoney(price);
  const change = marketNumber(stock.market?.price_change_24h_pct);
  if (changeNode) {
    changeNode.textContent = change === null ? "—" : (change > 0 ? "+" : "") + formatNumber(change, 2) + "%";
    changeNode.dataset.tone = change === null ? "neutral" : change > 0 ? "positive" : change < 0 ? "negative" : "neutral";
  }
  const liquidity = stockLiquidity(stock);
  if (liquidityNode) liquidityNode.textContent = (liquidity === null ? "Not verified" : formatMoney(liquidity)) + " · " + liquidityRiskLabel(stock);
}

function showSelectedStock(stock) {
  const contract = $("stockshield-contract-label");
  const marketLabel = $("stockshield-market-price-label");
  const connection = $("stockshield-connection-status");
  if (contract) contract.textContent = stock ? "Base contract · " + stock.contract_address : "No Base contract selected";
  if (marketLabel) {
    const price = positivePrice(stock?.market?.price_usd) ?? positivePrice(numberValue("trade-current-price"));
    marketLabel.textContent = price === null ? "No directory market price" : "Reference price · " + formatMoney(price);
  }
  if (connection) {
    connection.textContent = stock ? "Asset selected" : (stockDirectory.length ? "Directory ready" : "Manual mode");
    connection.dataset.state = stock ? "ready" : (stockDirectory.length ? "ready" : "manual");
  }
  const refresh = $("stockshield-refresh-price");
  if (refresh) refresh.disabled = !stock?.contract_address;
  renderSelectedAssetSummary(stock);
}

function setAutomaticMarketPrice(price, source, updated) {
  const value = positivePrice(price);
  if (value === null) return false;
  const valueText = String(value);
  const current = $("trade-current-price");
  const firstEntry = document.querySelector('.entry-lot [name="entryPrice"]');
  const currentCanUpdate = current && (!current.value.trim() || current.value === lastAutoPriceValue);
  const entryCanUpdate = firstEntry && (!firstEntry.value.trim() || firstEntry.value === lastAutoPriceValue);
  if (currentCanUpdate) current.value = valueText;
  if (entryCanUpdate) firstEntry.value = valueText;
  lastAutoPriceValue = valueText;
  prefillInfo.present = true;
  prefillInfo.source = source || "StockShield market snapshot";
  prefillInfo.updated = updated || "";
  prefillInfo.price = value;
  prefillInfo.stale = observationIsStale(updated);
  const observed = updated && Number.isFinite(Date.parse(updated))
    ? new Date(updated).toLocaleString(undefined, { year: "numeric", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })
    : "Timestamp unavailable";
  const assetLabel = selectedStock?.symbol || numberValue("trade-asset").trim() || "StockShield";
  renderMarketNotice(assetLabel + " · " + formatMoney(value), prefillInfo.source + " · Observed " + observed, prefillInfo.stale ? "stale" : "live");
  if ($("stockshield-market-price-label")) $("stockshield-market-price-label").textContent = "Reference price · " + formatMoney(value);
  renderSelectedAssetSummary();
  return true;
}

function findDirectoryStock(query) {
  const normalized = String(query || "").trim().toLowerCase();
  if (!normalized) return null;
  const matches = stockDirectory.filter((stock) => [
    stock.symbol, stock.name, stock.underlying_ticker, stock.contract_address
  ].some((value) => String(value || "").trim().toLowerCase() === normalized));
  return matches.length === 1 ? matches[0] : null;
}

async function refreshStockMarket(address = selectedStock?.contract_address) {
  if (!ADDRESS_RE.test(String(address || ""))) return;
  const requestId = ++marketRequestId;
  const refreshButton = $("stockshield-refresh-price");
  if (refreshButton) {
    refreshButton.disabled = true;
    refreshButton.textContent = "Refreshing…";
  }
  const connection = $("stockshield-connection-status");
  if (connection) {
    connection.textContent = "Refreshing market";
    connection.dataset.state = "loading";
  }
  try {
    const response = await fetch("/api/stockshield/market?address=" + encodeURIComponent(address), {
      method: "GET",
      headers: { Accept: "application/json" },
      cache: "no-store"
    });
    if (!response.ok) throw new Error("Market snapshot unavailable (" + response.status + ").");
    const snapshot = await response.json();
    if (requestId !== marketRequestId) return;
    if (!snapshot || String(snapshot.token_address || "").toLowerCase() !== address.toLowerCase() ||
        snapshot.chain_id !== 8453) {
      throw new Error("StockShield returned a market snapshot for a different asset or chain.");
    }
    const price = positivePrice(snapshot.price_usd);
    if (price !== null) {
      const source = "Base market data";
      const updated = snapshot.checked_at || snapshot.observation_timestamp || "";
      setAutomaticMarketPrice(price, source, updated);
    } else {
      const retainedPrice = positivePrice(numberValue("trade-current-price"));
      const detail = retainedPrice
        ? "No new publishable Base DEX price is available. The previously supplied " + formatMoney(retainedPrice) +
          " value is retained as a reference only; verify it or enter a manual price."
        : "No publishable Base DEX price is currently available for this contract. Enter a manual current / exit price to run the scenario. Missing price data does not mean zero value.";
      prefillInfo.stale = true;
      renderMarketNotice("No current StockShield market price", detail, "unavailable");
      if ($("stockshield-market-price-label")) $("stockshield-market-price-label").textContent = "No publishable price";
    }
    if (connection) {
      connection.textContent = price !== null ? "Market checked" : "Price unavailable";
      connection.dataset.state = price !== null ? "ready" : "unavailable";
    }
  } catch (error) {
    const retainedPrice = positivePrice(numberValue("trade-current-price"));
    const detail = retainedPrice
      ? error.message + " The existing " + formatMoney(retainedPrice) + " reference value is retained and may be stale; verify it before using the estimate."
      : error.message + " You can still enter prices manually.";
    prefillInfo.stale = true;
    renderMarketNotice("StockShield refresh unavailable", detail, "stale");
    if (connection) {
      connection.textContent = "Refresh unavailable";
      connection.dataset.state = "unavailable";
    }
  } finally {
    if (requestId === marketRequestId) {
      if (refreshButton) {
        refreshButton.disabled = !selectedStock?.contract_address;
        refreshButton.textContent = "Refresh market price";
      }
      updateTrade();
    }
  }
}

function selectDirectoryStock(stock, { refresh = true, preservePrefill = false } = {}) {
  if (!stock || !ADDRESS_RE.test(String(stock.contract_address || ""))) return;
  const previousAuto = lastAutoPriceValue;
  if (!preservePrefill) {
    const current = $("trade-current-price");
    const firstEntry = document.querySelector('.entry-lot [name="entryPrice"]');
    if (current?.value === previousAuto) current.value = "";
    if (firstEntry?.value === previousAuto) firstEntry.value = "";
    lastAutoPriceValue = "";
  }
  selectedStock = stock;
  if (!preservePrefill) { prefillInfo.price = null; prefillInfo.updated = ""; }
  prefillInfo.address = stock.contract_address;
  $("stockshield-asset-search").value = stock.symbol;
  $("trade-asset").value = stock.symbol;
  showSelectedStock(stock);
  const market = stock.market || {};
  const directoryPrice = positivePrice(market.price_usd);
  if (!preservePrefill && directoryPrice !== null) {
    setAutomaticMarketPrice(
      directoryPrice,
      market.price_source || "StockShield discovery market observation",
      market.observation_timestamp || market.checked_at || ""
    );
  } else if (!positivePrice(numberValue("trade-current-price"))) {
    renderMarketNotice(
      "StockShield asset selected",
      "The issuer directory identified this Base contract. No executable-price claim is made; refreshing the market snapshot or entering a manual price is required.",
      "manual"
    );
  }
  renderStockDirectory();
  if (refresh) void refreshStockMarket(stock.contract_address);
}

async function loadStockShieldDirectory() {
  const status = $("stockshield-connection-status");
  try {
    const response = await fetch("/api/stockshield/discovery", {
      method: "GET",
      headers: { Accept: "application/json" },
      cache: "no-store"
    });
    if (!response.ok) throw new Error("Directory unavailable (" + response.status + ").");
    const payload = await response.json();
    if (!Array.isArray(payload?.stocks)) throw new Error("StockShield returned an invalid directory.");
    stockDirectory = payload.stocks.filter((stock) =>
      stock && typeof stock.symbol === "string" &&
      typeof stock.name === "string" &&
      ADDRESS_RE.test(String(stock.contract_address || ""))
    );
    stockDirectoryPage = 0;
    renderStockDirectory();
    renderStockMarketComparison();
    renderOrderImpactChart();
    const datalist = $("stockshield-asset-options");
    datalist.replaceChildren();
    stockDirectory.forEach((stock) => {
      const option = document.createElement("option");
      option.value = stock.symbol;
      option.label = stock.name + (stock.underlying_ticker ? " · " + stock.underlying_ticker : "");
      datalist.appendChild(option);
    });
    if (status) {
      status.textContent = stockDirectory.length + " Base assets available";
      status.dataset.state = "ready";
    }
    const query = new URLSearchParams(window.location.search);
    const queryAsset = query.get("asset") || query.get("name") || "";
    const fromAddress = prefillInfo.address
      ? stockDirectory.find((stock) => stock.contract_address.toLowerCase() === prefillInfo.address.toLowerCase())
      : null;
    const fromAsset = findDirectoryStock(queryAsset);
    const initial = fromAddress || fromAsset;
    if (initial) {
      selectDirectoryStock(initial, { refresh: true, preservePrefill: Boolean(query.get("price")) });
    } else if (prefillInfo.address) {
      selectDirectoryStock({
        symbol: queryAsset || "Base token",
        name: query.get("name") || queryAsset || "Base token",
        contract_address: prefillInfo.address,
        market: null
      }, { refresh: true, preservePrefill: Boolean(query.get("price")) });
    } else if (!selectedStock) {
      showSelectedStock(null);
    }
  } catch (error) {
    if (status) {
      status.textContent = "Directory unavailable · manual mode";
      status.dataset.state = "unavailable";
    }
    renderStockMarketComparison();
    renderOrderImpactChart();
    renderMarketNotice(
      "Manual price entry available",
      error.message + " Existing calculator formulas remain available with user-entered assumptions.",
      "manual"
    );
    if (prefillInfo.address) {
      const query = new URLSearchParams(window.location.search);
      selectedStock = {
        symbol: query.get("asset") || "Base token",
        name: query.get("name") || query.get("asset") || "Base token",
        contract_address: prefillInfo.address,
        market: null
      };
      showSelectedStock(selectedStock);
      void refreshStockMarket(prefillInfo.address);
    }
  }
}

function applyMarketPrefill() {
  const query = new URLSearchParams(window.location.search);
  const asset = query.get("asset") || "";
  const name = query.get("name") || "";
  const price = positivePrice(query.get("price"));
  const source = query.get("source") || "Base market data";
  const updated = query.get("updated") || "";
  const address = query.get("address") || "";
  if (!asset && !name && price === null && !ADDRESS_RE.test(address)) return;
  prefillInfo.present = true;
  prefillInfo.source = source;
  prefillInfo.updated = updated;
  prefillInfo.address = ADDRESS_RE.test(address) ? address : "";
  prefillInfo.stale = observationIsStale(updated);
  if (asset || name) {
    $("trade-asset").value = asset || name;
    $("stockshield-asset-search").value = asset || name;
  }
  if (price !== null) {
    setAutomaticMarketPrice(price, source, updated);
  } else {
    renderMarketNotice(
      "StockShield asset prefilled",
      "Asset: " + (asset || name || "Base token") + ". " +
      (prefillInfo.address ? "Exact Base contract supplied. " : "") +
      "No current market price was supplied; refresh the market snapshot or enter a manual price.",
      "manual"
    );
  }
}

function applyEmbeddedMode() {
  const query = new URLSearchParams(window.location.search);
  if (query.get("embed") !== "1") return false;
  document.documentElement.classList.add("calculator-embedded");
  document.title = "Portfolio Risk & Scenario Analysis | PayGuard";
  return true;
}

function applyTheme(theme) {
  const selected = theme === "dark" ? "dark" : "light";
  document.documentElement.dataset.theme = selected;
  const button = $("theme-toggle");
  const icon = selected === "dark"
    ? '<svg class="pg-theme-icon pg-theme-icon-moon" viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" focusable="false"><path d="M20.5 14.2A8.5 8.5 0 0 1 9.8 3.5 8.5 8.5 0 1 0 20.5 14.2Z"></path></svg>'
    : '<svg class="pg-theme-icon pg-theme-icon-sun" viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" focusable="false"><circle cx="12" cy="12" r="4"></circle><path d="M12 2v2m0 16v2M4.93 4.93l1.42 1.42m11.3 11.3 1.42 1.42M2 12h2m16 0h2M4.93 19.07l1.42-1.42m11.3-11.3 1.42-1.42"></path></svg>';
  button.innerHTML = icon;
  button.setAttribute("aria-label", selected === "dark" ? "Switch to light mode" : "Switch to dark mode");
  button.setAttribute("aria-pressed", String(selected === "dark"));
  button.setAttribute("title", selected === "dark" ? "Switch to light mode" : "Switch to dark mode");
  const themeColor = document.querySelector('meta[name="theme-color"]');
  if (themeColor) themeColor.setAttribute("content", selected === "dark" ? "#0B111E" : "#ffffff");
  try {
    localStorage.setItem("payguard-dashboard-theme", selected);
    localStorage.setItem("payguard-theme", selected);
  } catch { /* Storage may be unavailable. */ }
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
  applyEmbeddedMode();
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
  $("stockshield-asset-search").addEventListener("input", () => {
    stockDirectoryPage = 0;
    renderStockDirectory();
  });
  $("stockshield-change-asset").addEventListener("click", () => {
    const controls = $("stockshield-picker-controls");
    const summary = $("stockshield-asset-summary");
    const browser = $("stockshield-directory-browser");
    if (controls) controls.hidden = false;
    if (summary) summary.hidden = true;
    if (browser) browser.hidden = false;
    $("stockshield-asset-search").focus();
  });
  $("stockshield-market-chart-tabs").addEventListener("click", (event) => {
    const button = event.target.closest("[data-market-metric]");
    if (!button) return;
    stockMarketChartMetric = button.dataset.marketMetric;
    renderStockMarketComparison();
  });
  $("stockshield-directory-sort").addEventListener("change", () => {
    stockDirectoryPage = 0;
    renderStockDirectory();
  });
  $("stockshield-directory-prev").addEventListener("click", () => {
    stockDirectoryPage = Math.max(0, stockDirectoryPage - 1);
    renderStockDirectory();
  });
  $("stockshield-directory-next").addEventListener("click", () => {
    stockDirectoryPage += 1;
    renderStockDirectory();
  });
  $("stockshield-directory-rows").addEventListener("click", (event) => {
    const button = event.target.closest("button[data-stock-address]");
    if (!button) return;
    const stock = stockDirectory.find((item) =>
      item.contract_address.toLowerCase() === button.dataset.stockAddress.toLowerCase()
    );
    if (stock) selectDirectoryStock(stock, { refresh: true });
  });
  $("stockshield-asset-search").addEventListener("change", (event) => {
    const stock = findDirectoryStock(event.currentTarget.value);
    if (stock) selectDirectoryStock(stock, { refresh: true });
    else if (event.currentTarget.value.trim()) {
      selectedStock = null;
      showSelectedStock(null);
      renderMarketNotice("Manual reference selected", "No exact StockShield asset match was found. Results will use your manual price input and do not confirm issuer identity.", "manual");
    }
  });
  $("stockshield-refresh-price").addEventListener("click", () => {
    if (selectedStock?.contract_address) void refreshStockMarket(selectedStock.contract_address);
  });
  try {
    const savedTheme = localStorage.getItem("payguard-dashboard-theme") || localStorage.getItem("payguard-theme");
    applyTheme(savedTheme === "dark" || savedTheme === "light" ? savedTheme : "light");
  } catch { applyTheme("light"); }
  window.addEventListener("storage", (event) => {
    if (event.key === "payguard-dashboard-theme" || event.key === "payguard-theme") {
      if (event.newValue === "dark" || event.newValue === "light") applyTheme(event.newValue);
    }
  });
  applyMarketPrefill();
  void loadStockShieldDirectory();
  updateTrade(); updateLiquidity(); updateCarry();
}

init();
