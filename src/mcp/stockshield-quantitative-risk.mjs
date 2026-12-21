/**
 * Deterministic risk statistics over real StockShield hourly Base DEX candles.
 *
 * This module does not fetch data. It accepts the existing StockShield history
 * service output and keeps low-sample / sparse histories explicitly unavailable.
 * VaR and CVaR are one-hour historical loss statistics, not forecasts.
 */
const HOUR_MS = 60 * 60 * 1000;
const HOURS_PER_YEAR_24_7 = 24 * 365;
const MIN_VAR95_RETURNS = 400;
const MIN_VAR99_RETURNS = 2000;
const MIN_VAR95_TAIL = 20;
const MIN_VAR99_TAIL = 20;

const finite = value => typeof value === "number" && Number.isFinite(value) ? value : null;
const mean = values => values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : null;

function normalizeCandles(rows) {
  if (!Array.isArray(rows)) return { candles: [], invalid_rows: 0 };
  const byTimestamp = new Map();
  let invalidRows = 0;
  for (const row of rows) {
    const timestamp = finite(row?.timestamp);
    const open = finite(row?.open);
    const high = finite(row?.high);
    const low = finite(row?.low);
    const close = finite(row?.close);
    const volume = finite(row?.volume_usd);
    const valid = timestamp !== null && timestamp > 0
      && open !== null && open > 0
      && high !== null && low !== null && high > 0 && low > 0
      && close !== null && close > 0
      && volume !== null && volume >= 0
      && high >= Math.max(open, close, low)
      && low <= Math.min(open, close, high);
    if (!valid) {
      invalidRows += 1;
      continue;
    }
    byTimestamp.set(timestamp, { timestamp, open, high, low, close, volume_usd: volume });
  }
  return {
    candles: [...byTimestamp.values()].sort((a, b) => a.timestamp - b.timestamp),
    invalid_rows: invalidRows
  };
}

function sampleStdDev(values) {
  if (values.length < 2) return null;
  const average = mean(values);
  const variance = values.reduce((sum, value) => sum + ((value - average) ** 2), 0) / (values.length - 1);
  return Math.sqrt(variance);
}

function contiguousHourlyReturns(candles) {
  const returns = [];
  for (let i = 1; i < candles.length; i += 1) {
    const previous = candles[i - 1];
    const current = candles[i];
    const elapsed = current.timestamp - previous.timestamp;
    // Do not label a multi-hour gap as a one-hour return. Sparse candles are
    // excluded from hourly volatility and tail-risk calculations.
    if (Math.abs(elapsed - HOUR_MS) > 60_000) continue;
    const logReturn = Math.log(current.close / previous.close);
    const simpleReturnPct = ((current.close / previous.close) - 1) * 100;
    if (Number.isFinite(logReturn) && Number.isFinite(simpleReturnPct)) {
      returns.push({ timestamp: current.timestamp, log_return: logReturn, simple_return_pct: simpleReturnPct });
    }
  }
  return returns;
}

function maxDrawdownPct(candles) {
  if (candles.length < 2) return null;
  let peak = candles[0].close;
  let worst = 0;
  for (const candle of candles) {
    peak = Math.max(peak, candle.close);
    const drawdown = (candle.close / peak - 1) * 100;
    worst = Math.min(worst, drawdown);
  }
  return worst;
}

function atr14(candles) {
  let trailingRanges = [];
  for (let i = 1; i < candles.length; i += 1) {
    const previous = candles[i - 1];
    const current = candles[i];
    if (Math.abs((current.timestamp - previous.timestamp) - HOUR_MS) > 60_000) {
      trailingRanges = [];
      continue;
    }
    trailingRanges.push(Math.max(
      current.high - current.low,
      Math.abs(current.high - previous.close),
      Math.abs(current.low - previous.close)
    ));
    if (trailingRanges.length > 14) trailingRanges.shift();
  }
  if (trailingRanges.length < 14) return { atr_14_usd: null, atr_14_pct: null, sample_count: trailingRanges.length };
  const value = mean(trailingRanges);
  const latest = candles.at(-1)?.close;
  return {
    atr_14_usd: value,
    atr_14_pct: Number.isFinite(latest) && latest > 0 ? value / latest * 100 : null,
    sample_count: 14
  };
}

function summarizePeriod(rows) {
  const normalized = normalizeCandles(rows);
  const candles = normalized.candles;
  const returns = contiguousHourlyReturns(candles);
  const volatility = sampleStdDev(returns.map(item => item.log_return));
  const expectedPairs = Math.max(0, candles.length - 1);
  const coveragePct = expectedPairs ? returns.length / expectedPairs * 100 : null;
  const atr = atr14(candles);
  const volatilityIsReportable = returns.length >= 24;
  return {
    candle_count: candles.length,
    invalid_candle_count: normalized.invalid_rows,
    contiguous_hourly_return_count: returns.length,
    contiguous_hour_coverage_pct: coveragePct,
    latest_close_usd: candles.length ? candles.at(-1).close : null,
    high_usd: candles.length ? Math.max(...candles.map(item => item.high)) : null,
    low_usd: candles.length ? Math.min(...candles.map(item => item.low)) : null,
    volume_usd: candles.length ? candles.reduce((sum, item) => sum + item.volume_usd, 0) : null,
    realized_volatility_annualized_pct: volatilityIsReportable && volatility !== null
      ? volatility * Math.sqrt(HOURS_PER_YEAR_24_7) * 100
      : null,
    volatility_status: returns.length >= 100 ? "OBSERVED" : returns.length >= 24 ? "LIMITED_SAMPLE" : "INSUFFICIENT_DATA",
    max_drawdown_pct: maxDrawdownPct(candles),
    atr_14_usd: atr.atr_14_usd,
    atr_14_pct: atr.atr_14_pct,
    atr_sample_count: atr.sample_count
  };
}

function historicalTailRisk(returns, confidencePct, minimumReturns, minimumTailSamples) {
  const sampleCount = returns.length;
  const tailCount = Math.ceil(sampleCount * (1 - confidencePct / 100));
  if (sampleCount < minimumReturns) {
    return {
      status: "INSUFFICIENT_DATA",
      confidence_pct: confidencePct,
      horizon: "1h",
      sample_count: sampleCount,
      required_sample_count: minimumReturns,
      tail_sample_count: tailCount,
      required_tail_sample_count: minimumTailSamples,
      var_loss_pct: null,
      cvar_loss_pct: null
    };
  }
  if (tailCount < minimumTailSamples) {
    return {
      status: "INSUFFICIENT_TAIL_SAMPLES",
      confidence_pct: confidencePct,
      horizon: "1h",
      sample_count: sampleCount,
      required_sample_count: minimumReturns,
      tail_sample_count: tailCount,
      required_tail_sample_count: minimumTailSamples,
      var_loss_pct: null,
      cvar_loss_pct: null
    };
  }
  const losses = returns.map(item => -item.simple_return_pct).sort((a, b) => b - a);
  const tail = losses.slice(0, tailCount);
  return {
    status: "AVAILABLE",
    confidence_pct: confidencePct,
    horizon: "1h",
    sample_count: sampleCount,
    required_sample_count: minimumReturns,
    tail_sample_count: tail.length,
    required_tail_sample_count: minimumTailSamples,
    var_loss_pct: tail.at(-1),
    cvar_loss_pct: mean(tail)
  };
}

export function analyzeHistoricalStockRisk(history) {
  const symbol = typeof history?.symbol === "string" ? history.symbol : null;
  const available = history?.status === "AVAILABLE";
  if (!available) {
    return {
      status: "NO_REAL_DATA",
      symbol,
      contract_address: typeof history?.contract_address === "string" ? history.contract_address : null,
      history_source: history?.source ?? "GeckoTerminal Base pool OHLCV",
      checked_at: history?.checked_at ?? null,
      reason: history?.reason ?? "No real hourly Base OHLCV history is available.",
      period_metrics: {},
      historical_loss_risk: {
        confidence_95: null,
        confidence_99: null
      },
      nav_premium_discount_pct: null
    };
  }

  const intervals = history?.intervals ?? {};
  const periodMetrics = {
    "24h": summarizePeriod(intervals["24h"]),
    "7d": summarizePeriod(intervals["7d"]),
    "1m": summarizePeriod(intervals["1m"])
  };
  const oneMonth = normalizeCandles(intervals["1m"]).candles;
  const oneHourReturns = contiguousHourlyReturns(oneMonth);
  const var95 = historicalTailRisk(oneHourReturns, 95, MIN_VAR95_RETURNS, MIN_VAR95_TAIL);
  const var99 = historicalTailRisk(oneHourReturns, 99, MIN_VAR99_RETURNS, MIN_VAR99_TAIL);
  const latestPrice = periodMetrics["1m"].latest_close_usd;
  const navReference = finite(history?.reference?.effective_nav_usd);
  const navPremiumDiscount = latestPrice !== null && navReference !== null && navReference > 0
    ? (latestPrice / navReference - 1) * 100
    : null;

  return {
    status: oneMonth.length >= 2 ? "AVAILABLE" : "NO_REAL_DATA",
    symbol,
    name: typeof history?.name === "string" ? history.name : null,
    contract_address: typeof history?.contract_address === "string" ? history.contract_address : null,
    history_source: history?.source ?? null,
    checked_at: history?.checked_at ?? null,
    pool: history?.pool ?? null,
    period_metrics: periodMetrics,
    historical_loss_risk: {
      confidence_95: var95,
      confidence_99: var99
    },
    nav_reference_status: history?.reference?.nav_status ?? "UNAVAILABLE",
    nav_effective_reference_usd: navReference,
    latest_base_pool_close_usd: latestPrice,
    nav_premium_discount_pct: navPremiumDiscount,
    methodology: {
      candle_interval: "1h",
      annualization_factor_hours: HOURS_PER_YEAR_24_7,
      annualization_assumption: "Base pool trades continuously (24 hours × 365 days); this annualizes observed consecutive hourly log-return volatility.",
      var_cvar_method: "Empirical historical one-hour simple-return loss distribution; no normal-distribution assumption and no horizon scaling.",
      max_drawdown_method: "Peak-to-trough drawdown from observed hourly closes; intrahour extremes are not used.",
      atr_14_method: "Simple average true range over the latest 14 consecutive hourly ranges; a missing hour resets the window.",
      var95_minimum_returns: MIN_VAR95_RETURNS,
      var95_minimum_tail_samples: MIN_VAR95_TAIL,
      var99_minimum_returns: MIN_VAR99_RETURNS,
      var99_minimum_tail_samples: MIN_VAR99_TAIL,
      gap_handling: "Returns spanning missing hourly candles are excluded from hourly volatility and VaR/CVaR samples."
    },
    limitations: [
      "These are historical Base DEX pool observations, not official underlying-stock exchange prices or forecasts.",
      "The source currently supplies at most approximately 30 days of hourly candles; 99% VaR/CVaR remain unavailable until the minimum sample and tail counts are met.",
      "Annualized volatility assumes continuous 24/7 observations and can be affected by sparse trading, pool composition and token-specific DEX behaviour.",
      "VaR/CVaR are one-hour historical loss statistics; they are not daily loss limits, maximum possible losses or guarantees."
    ]
  };
}
