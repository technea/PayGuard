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

function rollingHorizonReturns(candles, horizonHours) {
  if (!Number.isInteger(horizonHours) || horizonHours < 1) return [];
  const returns = [];
  for (let endIndex = horizonHours; endIndex < candles.length; endIndex += 1) {
    let contiguous = true;
    for (let index = endIndex - horizonHours + 1; index <= endIndex; index += 1) {
      const elapsed = candles[index].timestamp - candles[index - 1].timestamp;
      if (Math.abs(elapsed - HOUR_MS) > 60_000) {
        contiguous = false;
        break;
      }
    }
    if (!contiguous) continue;
    const start = candles[endIndex - horizonHours];
    const end = candles[endIndex];
    const simpleReturnPct = (end.close / start.close - 1) * 100;
    if (Number.isFinite(simpleReturnPct)) {
      returns.push({ timestamp: end.timestamp, simple_return_pct: simpleReturnPct });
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

function historicalTailRisk(returns, confidencePct, minimumReturns, minimumTailSamples, horizon = "1h") {
  const sampleCount = returns.length;
  const tailCount = Math.ceil(sampleCount * (1 - confidencePct / 100));
  if (sampleCount < minimumReturns) {
    return {
      status: "INSUFFICIENT_DATA",
      confidence_pct: confidencePct,
      horizon,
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
      horizon,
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
    horizon,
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
        confidence_99: null,
        horizons: {
          "1h": { confidence_95: null, confidence_99: null },
          "6h": { confidence_95: null, confidence_99: null },
          "24h": { confidence_95: null, confidence_99: null },
          "7d": { confidence_95: null, confidence_99: null }
        }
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
  const returnsByHorizon = {
    "1h": contiguousHourlyReturns(oneMonth),
    "6h": rollingHorizonReturns(oneMonth, 6),
    "24h": rollingHorizonReturns(oneMonth, 24),
    "7d": rollingHorizonReturns(oneMonth, 24 * 7)
  };
  const horizonRisk = Object.fromEntries(Object.entries(returnsByHorizon).map(([horizon, returns]) => [
    horizon,
    {
      confidence_95: historicalTailRisk(returns, 95, MIN_VAR95_RETURNS, MIN_VAR95_TAIL, horizon),
      confidence_99: historicalTailRisk(returns, 99, MIN_VAR99_RETURNS, MIN_VAR99_TAIL, horizon)
    }
  ]));
  const var95 = horizonRisk["1h"].confidence_95;
  const var99 = horizonRisk["1h"].confidence_99;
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
      confidence_99: var99,
      horizons: horizonRisk
    },
    nav_reference_status: history?.reference?.nav_status ?? "UNAVAILABLE",
    nav_effective_reference_usd: navReference,
    latest_base_pool_close_usd: latestPrice,
    nav_premium_discount_pct: navPremiumDiscount,
    methodology: {
      candle_interval: "1h",
      annualization_factor_hours: HOURS_PER_YEAR_24_7,
      annualization_assumption: "Base pool trades continuously (24 hours × 365 days); this annualizes observed consecutive hourly log-return volatility.",
      var_cvar_method: "Empirical historical 1h, 6h, 24h and 7d simple-return loss distributions from rolling consecutive hourly windows; no normal-distribution assumption or horizon scaling.",
      var_cvar_window_method: "The 6h, 24h and 7d horizons use overlapping rolling windows. Their samples are dependent and should not be interpreted as independent observations or forward probabilities.",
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
      "VaR/CVaR are empirical historical rolling-window loss statistics, not forecasts, maximum possible losses or guarantees. Multi-hour windows overlap and are not independent samples."
    ]
  };
}


const MIN_PORTFOLIO_RETURNS = MIN_VAR95_RETURNS;

function sampleCovariance(left, right) {
  if (left.length !== right.length || left.length < 2) return null;
  const leftMean = mean(left);
  const rightMean = mean(right);
  let total = 0;
  for (let i = 0; i < left.length; i += 1) {
    total += (left[i] - leftMean) * (right[i] - rightMean);
  }
  return total / (left.length - 1);
}

function portfolioExposureSummary(equityUsd, positions) {
  const totalInvestedUsd = positions.reduce((sum, item) => sum + item.marketValueUsd, 0);
  const uninvestedCashUsd = Math.max(0, equityUsd - totalInvestedUsd);
  const allocation = positions.map(item => ({
    symbol: item.symbol,
    market_value_usd: item.marketValueUsd,
    weight_pct_of_equity: item.marketValueUsd / equityUsd * 100,
    share_of_invested_capital_pct: totalInvestedUsd > 0 ? item.marketValueUsd / totalInvestedUsd * 100 : null,
    source: "caller-supplied market value"
  }));
  const allocationShares = allocation.map(item => item.share_of_invested_capital_pct / 100);
  const hhi = allocationShares.reduce((sum, weight) => sum + weight * weight, 0);
  const largest = [...allocation].sort((a, b) => b.market_value_usd - a.market_value_usd)[0] ?? null;
  return {
    equity_usd: equityUsd,
    invested_market_value_usd: totalInvestedUsd,
    uninvested_cash_usd: uninvestedCashUsd,
    invested_weight_pct_of_equity: totalInvestedUsd / equityUsd * 100,
    cash_weight_pct_of_equity: uninvestedCashUsd / equityUsd * 100,
    positions: allocation,
    concentration: {
      largest_position_symbol: largest?.symbol ?? null,
      largest_position_pct_of_invested_capital: largest && totalInvestedUsd > 0 ? largest.market_value_usd / totalInvestedUsd * 100 : null,
      hhi: hhi > 0 ? hhi : null,
      effective_number_of_positions: hhi > 0 ? 1 / hhi : null
    }
  };
}

/**
 * Cross-asset risk using timestamp-aligned, contiguous hourly returns.
 * Weights are current caller-supplied market values divided by equity and are
 * held constant for each historical hour. Uninvested cash is assumed to have
 * zero return. This is a historical constant-weight portfolio model, not a
 * wallet-reconciled performance series or an optimizer.
 */
export function analyzeHistoricalStockPortfolioRisk({ equityUsd, positions } = {}) {
  const canonicalPositions = positions.map(position => ({
    ...position,
    symbol: typeof position.history?.symbol === "string" ? position.history.symbol : position.symbol
  }));
  const exposure = portfolioExposureSummary(equityUsd, canonicalPositions);
  const assets = canonicalPositions.map(position => {
    const candles = normalizeCandles(position.history?.intervals?.["1m"]).candles;
    const returns = contiguousHourlyReturns(candles);
    return {
      symbol: position.symbol,
      market_value_usd: position.marketValueUsd,
      weight: position.marketValueUsd / equityUsd,
      latest_close_usd: candles.at(-1)?.close ?? null,
      returns,
      return_by_timestamp: new Map(returns.map(item => [item.timestamp, item.simple_return_pct / 100]))
    };
  });

  const unavailable = assets.filter(asset => asset.return_by_timestamp.size === 0
    || canonicalPositions.find(item => item.symbol === asset.symbol)?.history?.status !== "AVAILABLE");
  const perAssetSamples = assets.map(asset => ({
    symbol: asset.symbol,
    available_hourly_returns: asset.return_by_timestamp.size,
    latest_base_pool_close_usd: asset.latest_close_usd
  }));

  if (unavailable.length) {
    return {
      status: "INCOMPLETE_HISTORY",
      ...exposure,
      data_quality: {
        matched_hourly_return_count: 0,
        required_matched_return_count: MIN_PORTFOLIO_RETURNS,
        per_asset_samples: perAssetSamples,
        unavailable_symbols: unavailable.map(asset => asset.symbol)
      },
      portfolio_statistics: null,
      covariance_matrix_hourly_pct2: null,
      correlation_matrix: null,
      risk_contributions: null,
      reason: "Every position needs real hourly Base/USDC OHLCV history before complete portfolio covariance and risk can be calculated."
    };
  }

  const commonTimestamps = [...assets[0].return_by_timestamp.keys()]
    .filter(timestamp => assets.every(asset => asset.return_by_timestamp.has(timestamp)))
    .sort((a, b) => a - b);
  const matchedReturns = commonTimestamps.map(timestamp => assets.map(asset => asset.return_by_timestamp.get(timestamp)));
  const matchedCount = matchedReturns.length;
  const minimumAssetSamples = Math.min(...assets.map(asset => asset.return_by_timestamp.size));
  const coveragePct = minimumAssetSamples > 0 ? matchedCount / minimumAssetSamples * 100 : null;

  if (matchedCount < MIN_PORTFOLIO_RETURNS) {
    return {
      status: "INSUFFICIENT_DATA",
      ...exposure,
      data_quality: {
        matched_hourly_return_count: matchedCount,
        required_matched_return_count: MIN_PORTFOLIO_RETURNS,
        timestamp_alignment_coverage_pct: coveragePct,
        per_asset_samples: perAssetSamples,
        unavailable_symbols: []
      },
      portfolio_statistics: null,
      covariance_matrix_hourly_pct2: null,
      correlation_matrix: null,
      risk_contributions: null,
      reason: "Insufficient timestamp-aligned consecutive hourly returns for portfolio covariance and historical tail-risk statistics."
    };
  }

  const assetSeries = assets.map((asset, index) => matchedReturns.map(row => row[index]));
  const covariance = assetSeries.map(left => assetSeries.map(right => sampleCovariance(left, right)));
  const standardDeviations = assetSeries.map(series => sampleStdDev(series));
  const correlation = covariance.map((row, i) => row.map((value, j) => {
    const denominator = standardDeviations[i] * standardDeviations[j];
    if (!(denominator > 0) || value === null) return null;
    return Math.max(-1, Math.min(1, value / denominator));
  }));
  const weights = assets.map(asset => asset.weight);
  const portfolioVarianceHourly = weights.reduce((total, leftWeight, i) => total
    + weights.reduce((rowTotal, rightWeight, j) => rowTotal + leftWeight * covariance[i][j] * rightWeight, 0), 0);
  const portfolioHourlyVolatility = portfolioVarianceHourly >= 0 ? Math.sqrt(portfolioVarianceHourly) : null;
  const portfolioReturns = matchedReturns.map(row => row.reduce((sum, assetReturn, i) => sum + weights[i] * assetReturn, 0));
  const observedPortfolioVolatility = sampleStdDev(portfolioReturns);
  const portfolioVolatility = portfolioHourlyVolatility !== null
    ? portfolioHourlyVolatility * Math.sqrt(HOURS_PER_YEAR_24_7) * 100
    : null;
  const weightedStandaloneHourlyVolatility = weights.reduce((sum, weight, index) => sum + weight * standardDeviations[index], 0);
  const diversificationRatio = portfolioHourlyVolatility > 0
    ? weightedStandaloneHourlyVolatility / portfolioHourlyVolatility
    : null;
  const pairwiseCorrelations = [];
  for (let i = 0; i < correlation.length; i += 1) {
    for (let j = i + 1; j < correlation.length; j += 1) {
      if (correlation[i][j] !== null) pairwiseCorrelations.push(correlation[i][j]);
    }
  }
  const averagePairwiseCorrelation = pairwiseCorrelations.length ? mean(pairwiseCorrelations) : null;
  const portfolioVaR95 = historicalTailRisk(
    portfolioReturns.map(value => ({ simple_return_pct: value * 100 })),
    95, MIN_PORTFOLIO_RETURNS, MIN_VAR95_TAIL
  );
  const portfolioVaR99 = historicalTailRisk(
    portfolioReturns.map(value => ({ simple_return_pct: value * 100 })),
    99, MIN_VAR99_RETURNS, MIN_VAR99_TAIL
  );
  const symbolKeys = assets.map(asset => asset.symbol);
  const covarianceMatrix = Object.fromEntries(symbolKeys.map((symbol, i) => [
    symbol,
    Object.fromEntries(symbolKeys.map((other, j) => [other, covariance[i][j] * 10000]))
  ]));
  const correlationMatrix = Object.fromEntries(symbolKeys.map((symbol, i) => [
    symbol,
    Object.fromEntries(symbolKeys.map((other, j) => [other, correlation[i][j]]))
  ]));
  const riskContributions = assets.map((asset, i) => {
    const covarianceWithPortfolio = covariance[i].reduce((sum, value, j) => sum + value * weights[j], 0);
    const componentVariance = weights[i] * covarianceWithPortfolio;
    return {
      symbol: asset.symbol,
      weight_pct_of_equity: asset.weight * 100,
      component_variance_hourly_pct2: componentVariance * 10000,
      contribution_to_portfolio_variance_pct: portfolioVarianceHourly > 0
        ? componentVariance / portfolioVarianceHourly * 100
        : null,
      annualized_volatility_contribution_pct_points: portfolioHourlyVolatility > 0
        ? componentVariance / portfolioHourlyVolatility * Math.sqrt(HOURS_PER_YEAR_24_7) * 100
        : null
    };
  });
  const individualVolatility = assets.map((asset, i) => ({
    symbol: asset.symbol,
    weight_pct_of_equity: asset.weight * 100,
    realized_volatility_annualized_pct: standardDeviations[i] * Math.sqrt(HOURS_PER_YEAR_24_7) * 100
  }));

  return {
    status: "AVAILABLE",
    ...exposure,
    data_quality: {
      matched_hourly_return_count: matchedCount,
      required_matched_return_count: MIN_PORTFOLIO_RETURNS,
      timestamp_alignment_coverage_pct: coveragePct,
      per_asset_samples: perAssetSamples,
      unavailable_symbols: []
    },
    portfolio_statistics: {
      realized_volatility_annualized_pct: portfolioVolatility,
      observed_hourly_volatility_pct: observedPortfolioVolatility * 100,
      diversification_ratio: diversificationRatio,
      average_pairwise_correlation: averagePairwiseCorrelation,
      empirical_historical_loss_risk: {
        confidence_95: portfolioVaR95,
        confidence_99: portfolioVaR99
      },
      individual_position_volatility: individualVolatility
    },
    covariance_matrix_hourly_pct2: covarianceMatrix,
    correlation_matrix: correlationMatrix,
    risk_contributions: riskContributions,
    methodology: {
      return_interval: "1h",
      annualization_factor_hours: HOURS_PER_YEAR_24_7,
      annualization_assumption: "Base pools trade continuously (24 hours × 365 days).",
      alignment: "Only timestamps with a valid consecutive one-hour return for every position are included.",
      weights: "Caller-supplied marketValueUsd / equityUsd, held constant across the historical sample.",
      cash: "Uninvested cash is assumed to have zero return.",
      covariance_units: "Hourly percentage-return squared (percentage points squared).",
      risk_contribution: "Component variance contribution is weight_i × (covariance row_i · portfolio weights); contributions can be negative for assets that historically hedged the portfolio.",
      vaR_cvar: "Empirical historical one-hour portfolio loss distribution; no normal-distribution assumption and no horizon scaling."
    },
    limitations: [
      "Positions and market values are supplied by the caller; this tool does not connect to a wallet or reconcile on-chain holdings.",
      "Portfolio weights are held constant in the historical calculation; this is not the realized historical performance of a wallet portfolio.",
      "Covariance and correlation are estimated from historical Base DEX pool returns and may change materially.",
      "Only timestamp-aligned Base/USDC pool observations are used. This may reduce the effective sample substantially.",
      "This analysis does not model borrowing, short positions, leverage, transaction costs, exit liquidity, market impact, or portfolio rebalancing costs."
    ]
  };
}
