const finiteNumber = (value) => {
  if (value === null || value === undefined || value === "") return null;
  const parsed = typeof value === "number" ? value : Number(value);
  return Number.isFinite(parsed) ? parsed : null;
};

const isBlank = (value) => value === null || value === undefined || String(value).trim() === "";
const bounded = (value, min, max) => Number.isFinite(value) && value >= min && value <= max;
const finiteOrNull = (value) => Number.isFinite(value) ? value : null;
const rate = (pct) => pct / 100;
const warning = (code, message, severity = "warning") => ({ code, message, severity });
const sortBy = (items, key) => items.slice().sort((a, b) => a[key] - b[key]);
const containsNonFinite = (value) => {
  if (typeof value === "number") return !Number.isFinite(value);
  if (Array.isArray(value)) return value.some(containsNonFinite);
  if (value && typeof value === "object") return Object.values(value).some(containsNonFinite);
  return false;
};
const calculationResult = (outputs, riskSummary, warnings) => containsNonFinite(outputs) || containsNonFinite(riskSummary)
  ? { valid: false, errors: ["Inputs exceed the safe calculation range; reduce extreme values."], warnings }
  : { valid: true, errors: [], warnings, outputs, riskSummary };

function numberField(input, key, label, errors, { required = true, min = 0, max = Number.MAX_SAFE_INTEGER, exclusiveMin = false, exclusiveMax = false } = {}) {
  const raw = input?.[key];
  if (!required && isBlank(raw)) return null;
  const parsed = finiteNumber(raw);
  const meetsMin = parsed !== null && (exclusiveMin ? parsed > min : parsed >= min);
  const meetsMax = parsed !== null && (exclusiveMax ? parsed < max : parsed <= max);
  if (parsed === null || !meetsMin || !meetsMax) {
    const lower = exclusiveMin ? `greater than ${min}` : `at least ${min}`;
    const upper = max === Number.MAX_SAFE_INTEGER ? "a finite number" : exclusiveMax ? `less than ${max}` : `no more than ${max}`;
    errors.push(`${label} must be ${min === 0 && !exclusiveMin ? upper : `${lower} and ${upper}`}.`);
    return null;
  }
  return parsed;
}

const calculateTrade = (input = {}) => {
  const errors = [];
  const warnings = [];
  const lots = Array.isArray(input.lots) ? input.lots.filter((lot) => !(isBlank(lot?.quantity) && isBlank(lot?.entryPrice))) : [];
  if (lots.length === 0) errors.push("Add at least one entry lot with quantity and entry price.");
  let quantity = 0;
  let grossInvested = 0;
  lots.forEach((lot, index) => {
    const lotQty = finiteNumber(lot?.quantity);
    const entry = finiteNumber(lot?.entryPrice);
    if (lotQty === null || lotQty <= 0) errors.push(`Entry lot ${index + 1} quantity must be greater than zero.`);
    if (entry === null || entry <= 0) errors.push(`Entry lot ${index + 1} price must be greater than zero.`);
    if (lotQty !== null && lotQty > 0 && entry !== null && entry > 0) {
      quantity += lotQty;
      grossInvested += lotQty * entry;
    }
  });
  const currentPrice = numberField(input, "currentPrice", "Current/exit price", errors, { min: 0, exclusiveMin: true });
  const buyFeePct = numberField(input, "buyFeePct", "Buy fee", errors, { min: 0, max: 99.999 });
  const sellFeePct = numberField(input, "sellFeePct", "Sell fee", errors, { min: 0, max: 99.999 });
  const buySlippagePct = numberField(input, "buySlippagePct", "Buy slippage", errors, { min: 0, max: 99.999 });
  const sellSlippagePct = numberField(input, "sellSlippagePct", "Sell slippage", errors, { min: 0, max: 99.999 });
  const stopLoss = numberField(input, "stopLoss", "Stop-loss price", errors, { required: false, min: 0, exclusiveMin: true });
  const takeProfit = numberField(input, "takeProfit", "Take-profit price", errors, { required: false, min: 0, exclusiveMin: true });
  const equity = numberField(input, "equity", "Account/portfolio equity", errors, { required: false, min: 0, exclusiveMin: true });
  const riskPct = numberField(input, "riskPct", "Risk percentage", errors, { required: false, min: 0, max: 100, exclusiveMin: true });
  const fixedRisk = numberField(input, "fixedRisk", "Fixed risk amount", errors, { required: false, min: 0, exclusiveMin: true });
  const concentrationLimitPct = numberField(input, "concentrationLimitPct", "Concentration limit", errors, { min: 0, max: 100, exclusiveMin: true });
  const minimumRiskReward = numberField(input, "minimumRiskReward", "Minimum risk/reward", errors, { min: 0, exclusiveMin: true });
  const leverage = numberField(input, "leverage", "Leverage scenario", errors, { required: false, min: 1, max: 1000 });
  if (buyFeePct !== null && buySlippagePct !== null && buyFeePct + buySlippagePct >= 100) errors.push("Combined buy fee and slippage must be less than 100%.");
  if (sellFeePct !== null && sellSlippagePct !== null && sellFeePct + sellSlippagePct >= 100) errors.push("Combined sell fee and slippage must be less than 100%.");
  if (errors.length) return { valid: false, errors, warnings };

  const buyCostRate = rate(buyFeePct + buySlippagePct);
  const sellCostRate = rate(sellFeePct + sellSlippagePct);
  const averageEntry = grossInvested / quantity;
  const entryCosts = grossInvested * buyCostRate;
  const investedCapital = grossInvested + entryCosts;
  const positionValue = quantity * currentPrice;
  const estimatedExitCosts = positionValue * sellCostRate;
  const estimatedExitValue = positionValue - estimatedExitCosts;
  const unrealizedPnl = positionValue - investedCapital;
  const estimatedRealizedPnl = estimatedExitValue - investedCapital;
  const pnlPct = investedCapital > 0 ? (unrealizedPnl / investedCapital) * 100 : null;
  const breakEvenPrice = quantity * (1 - sellCostRate) > 0 ? investedCapital / (quantity * (1 - sellCostRate)) : null;

  if (stopLoss !== null && stopLoss >= averageEntry) errors.push("For a long position, stop-loss must be below the weighted average entry.");
  if (takeProfit !== null && takeProfit <= averageEntry) errors.push("For a long position, take-profit must be above the weighted average entry.");
  if (errors.length) return { valid: false, errors, warnings };

  const riskBudget = input.riskMode === "fixed" ? fixedRisk : (equity !== null && riskPct !== null ? equity * rate(riskPct) : null);
  const stopExitValue = stopLoss === null ? null : quantity * stopLoss * (1 - sellCostRate);
  const maximumLossAtStop = stopExitValue === null ? null : investedCapital - stopExitValue;
  const stopDistancePct = stopLoss === null ? null : ((averageEntry - stopLoss) / averageEntry) * 100;
  const riskPerUnit = stopLoss === null ? null : averageEntry * (1 + buyCostRate) - stopLoss * (1 - sellCostRate);
  const riskSizedQuantity = riskBudget !== null && riskPerUnit > 0 ? riskBudget / riskPerUnit : null;
  const riskSizedNotional = riskSizedQuantity === null ? null : riskSizedQuantity * averageEntry;
  const takeProfitValue = takeProfit === null ? null : quantity * takeProfit * (1 - sellCostRate);
  const takeProfitReturn = takeProfitValue === null ? null : takeProfitValue - investedCapital;
  const takeProfitRiskReward = takeProfitReturn !== null && maximumLossAtStop > 0 ? takeProfitReturn / maximumLossAtStop : null;
  const rMultiple = maximumLossAtStop !== null && maximumLossAtStop > 0 ? unrealizedPnl / maximumLossAtStop : null;
  const exposurePct = equity !== null ? (positionValue / equity) * 100 : null;
  const remainingRiskBudget = riskBudget !== null && maximumLossAtStop !== null ? riskBudget - Math.max(0, maximumLossAtStop) : null;
  const leverageScenario = leverage === null ? null : {
    multiplier: leverage,
    notional: grossInvested * leverage,
    maximumLoss: maximumLossAtStop === null ? null : maximumLossAtStop * leverage
  };

  if (stopLoss === null) warnings.push(warning("missing-stop", "Stop-loss is missing; stop risk and risk-sized quantity cannot be estimated."));
  if (equity === null) warnings.push(warning("missing-equity", "Portfolio equity is missing; exposure and percentage-based risk budget are unavailable."));
  if (input.riskMode !== "fixed" && equity === null) warnings.push(warning("risk-budget-unavailable", "Enter portfolio equity to calculate the percentage-based risk budget."));
  if (riskBudget === null) warnings.push(warning("missing-risk-budget", "Enter a percentage or fixed risk amount to calculate risk-sized quantity and remaining risk budget."));
  if (leverageScenario !== null) warnings.push(warning("leverage-scenario", "Leverage scales notional and estimated loss linearly for illustration only; margin, funding, and liquidation are not modeled."));
  if (riskBudget !== null && maximumLossAtStop !== null && maximumLossAtStop > riskBudget) warnings.push(warning("risk-budget-exceeded", "Estimated stop loss exceeds the selected risk budget.", "risk"));
  if (takeProfitRiskReward !== null && takeProfitRiskReward < minimumRiskReward) warnings.push(warning("risk-reward-low", `Risk/reward is below the configured ${minimumRiskReward.toFixed(2)} threshold.`, "warning"));
  if (exposurePct !== null && exposurePct > concentrationLimitPct) warnings.push(warning("concentration-high", `Position exposure exceeds the ${concentrationLimitPct.toFixed(1)}% concentration threshold.`, "risk"));

  const partialExits = [25, 50, 75].map((soldPct) => {
    const sold = soldPct / 100;
    const remainderExit = takeProfit ?? currentPrice;
    const totalReturn = (quantity * sold * currentPrice * (1 - sellCostRate))
      + (quantity * (1 - sold) * remainderExit * (1 - sellCostRate)) - investedCapital;
    return { soldPct, remainderExitPrice: remainderExit, estimatedPnl: totalReturn };
  });
  const sensitivities = [-25, -10, 0, 10, 25].map((movePct) => {
    const scenarioPrice = currentPrice * (1 + movePct / 100);
    return { label: `${movePct > 0 ? "+" : ""}${movePct}% exit-price move`, value: quantity * scenarioPrice * (1 - sellCostRate) - investedCapital };
  });
  const payoffAnchors = [stopLoss, averageEntry, breakEvenPrice, currentPrice, takeProfit].filter((value) => Number.isFinite(value) && value > 0);
  const anchorLow = Math.min(...payoffAnchors);
  const anchorHigh = Math.max(...payoffAnchors);
  const anchorSpread = Math.max(anchorHigh - anchorLow, averageEntry * 0.2);
  let payoffMinPrice = Math.max(0, anchorLow - anchorSpread * 0.15);
  let payoffMaxPrice = anchorHigh + anchorSpread * 0.15;
  if (!(payoffMaxPrice > payoffMinPrice)) payoffMaxPrice = payoffMinPrice + Math.max(averageEntry * 0.5, 0.01);
  const payoffAt = (price) => quantity * price * (1 - sellCostRate) - investedCapital;
  const payoffCurve = {
    points: Array.from({ length: 41 }, (_, index) => {
      const price = payoffMinPrice + ((payoffMaxPrice - payoffMinPrice) * index / 40);
      return { price, pnl: payoffAt(price) };
    }),
    markers: [
      ["Stop-loss", stopLoss],
      ["Average entry", averageEntry],
      ["Break-even", breakEvenPrice],
      ["Current", currentPrice],
      ["Target", takeProfit]
    ].filter(([, price]) => Number.isFinite(price) && price > 0)
      .map(([label, price]) => ({ label, price, pnl: payoffAt(price) }))
  };

  return calculationResult({
      quantity, grossInvested, entryCosts, investedCapital, averageEntry, positionValue, estimatedExitCosts, estimatedExitValue,
      unrealizedPnl, estimatedRealizedPnl, pnlPct, breakEvenPrice, stopLoss, stopDistancePct, maximumLossAtStop,
      riskBudget, riskSizedQuantity, riskSizedNotional, riskReward: takeProfitRiskReward,
      rMultiple, takeProfitReturn, exposurePct, remainingRiskBudget, partialExits, sensitivities,
      leverageScenario, payoffCurve
    }, {
      capitalAtRisk: investedCapital,
      maximumLoss: maximumLossAtStop === null ? null : Math.max(0, maximumLossAtStop),
      breakEven: breakEvenPrice,
      bestCase: takeProfitReturn ?? Math.max(...sensitivities.map((item) => item.value)),
      baseCase: estimatedRealizedPnl,
      worstCase: maximumLossAtStop === null ? Math.min(...sensitivities.map((item) => item.value)) : -Math.max(0, maximumLossAtStop),
      sensitivities
    }, warnings);
};

function concentratedPosition(depositUsd, priceA, priceB, rangePct) {
  const p0 = priceA / priceB;
  const lower = p0 * (1 - rangePct / 100);
  const upper = p0 * (1 + rangePct / 100);
  const sqrtP = Math.sqrt(p0);
  const sqrtLower = Math.sqrt(lower);
  const sqrtUpper = Math.sqrt(upper);
  const quoteValue = depositUsd / priceB;
  const valuePerLiquidity = 2 * sqrtP - sqrtLower - p0 / sqrtUpper;
  const liquidity = quoteValue / valuePerLiquidity;
  return {
    p0, lower, upper, liquidity,
    amountA: liquidity * (1 / sqrtP - 1 / sqrtUpper),
    amountB: liquidity * (sqrtP - sqrtLower)
  };
}

function concentratedValue(position, priceA, priceB) {
  const p = priceA / priceB;
  const sqrtLower = Math.sqrt(position.lower);
  const sqrtUpper = Math.sqrt(position.upper);
  let valueUsd;
  if (p <= position.lower) {
    const amountA = position.liquidity * (1 / sqrtLower - 1 / sqrtUpper);
    valueUsd = amountA * priceA;
  } else if (p >= position.upper) {
    const amountB = position.liquidity * (sqrtUpper - sqrtLower);
    valueUsd = amountB * priceB;
  } else {
    const quoteValue = position.liquidity * (2 * Math.sqrt(p) - sqrtLower - p / sqrtUpper);
    valueUsd = quoteValue * priceB;
  }
  return finiteOrNull(valueUsd);
}

function poolScenario({ model, depositUsd, priceA, priceB, movementA, movementB, concentrated }) {
  const factorA = 1 + movementA / 100;
  const factorB = 1 + movementB / 100;
  const movedPriceA = priceA * factorA;
  const movedPriceB = priceB * factorB;
  const holdValue = model === "concentrated"
    ? concentrated.amountA * movedPriceA + concentrated.amountB * movedPriceB
    : depositUsd * (factorA + factorB) / 2;
  const lpValue = model === "concentrated"
    ? concentratedValue(concentrated, movedPriceA, movedPriceB)
    : depositUsd * Math.sqrt(factorA * factorB);
  const impermanentLossUsd = lpValue === null ? null : lpValue - holdValue;
  const pairPrice = movedPriceA / movedPriceB;
  const inRange = model !== "concentrated" || (pairPrice >= concentrated.lower && pairPrice <= concentrated.upper);
  return {
    movementA, movementB, lpValue, holdValue, impermanentLossUsd,
    impermanentLossPct: holdValue > 0 ? (impermanentLossUsd / holdValue) * 100 : null,
    inRange,
    netReturnBeforeFees: lpValue === null ? null : lpValue - depositUsd
  };
}

const calculateLiquidityPool = (input = {}) => {
  const errors = [];
  const warnings = [];
  const model = input.model === "concentrated" ? "concentrated" : input.model === "constant-product" ? "constant-product" : null;
  if (!model) errors.push("Choose a supported pool model.");
  const depositUsd = numberField(input, "depositUsd", "Deposit amount", errors, { min: 0, exclusiveMin: true });
  const priceA = numberField(input, "priceA", "Token A price", errors, { min: 0, exclusiveMin: true });
  const priceB = numberField(input, "priceB", "Token B price", errors, { min: 0, exclusiveMin: true });
  const poolTvl = numberField(input, "poolTvl", "Pool TVL", errors, { min: 0, exclusiveMin: true });
  const dailyVolume = numberField(input, "dailyVolume", "Estimated daily volume", errors, { min: 0 });
  const feePct = numberField(input, "feePct", "Pool fee", errors, { min: 0, max: 99.999 });
  const holdingDays = numberField(input, "holdingDays", "Holding period", errors, { min: 0, exclusiveMin: true });
  const manualSharePct = numberField(input, "poolSharePct", "Estimated pool share", errors, { required: false, min: 0, max: 100, exclusiveMin: true });
  const movementA = numberField(input, "movementAPct", "Token A price movement", errors, { min: -99.999, max: 100000 });
  const movementB = numberField(input, "movementBPct", "Token B price movement", errors, { min: -99.999, max: 100000 });
  const rangePct = numberField(input, "rangePct", "Concentrated range width", errors, { required: model === "concentrated", min: 0, max: 99.999, exclusiveMin: true });
  const gasCostUsd = numberField(input, "gasCostUsd", "Gas costs", errors, { min: 0 });
  const transactionCostUsd = numberField(input, "transactionCostUsd", "Other transaction costs", errors, { min: 0 });
  if (errors.length) return { valid: false, errors, warnings };

  const poolShare = manualSharePct === null ? depositUsd / (poolTvl + depositUsd) : rate(manualSharePct);
  if (!Number.isFinite(poolShare) || poolShare <= 0 || poolShare > 1) errors.push("Estimated pool share must be greater than zero and no more than 100%.");
  if (errors.length) return { valid: false, errors, warnings };
  const concentrated = model === "concentrated" ? concentratedPosition(depositUsd, priceA, priceB, rangePct) : null;
  const feeRate = rate(feePct);
  const dailyFees = dailyVolume * feeRate * poolShare;
  const monthlyFees = dailyFees * 30;
  const annualFees = dailyFees * 365;
  const feeAprPct = (annualFees / depositUsd) * 100;
  const dailyFeeYield = dailyFees / depositUsd;
  const apyGrowth = dailyFeeYield >= 0 ? 365 * Math.log1p(dailyFeeYield) : NaN;
  const feeApyPct = apyGrowth < 700 ? (Math.expm1(apyGrowth) * 100) : null;
  if (feeApyPct === null) warnings.push(warning("apy-overflow", "Compounded APY is too large to display safely; simple fee APR is still shown."));
  const tokenAAmount = concentrated?.amountA ?? (depositUsd / 2) / priceA;
  const tokenBAmount = concentrated?.amountB ?? (depositUsd / 2) / priceB;
  const scenario = poolScenario({ model, depositUsd, priceA, priceB, movementA, movementB, concentrated });
  const feeIncome = dailyFees * holdingDays;
  const costs = gasCostUsd + transactionCostUsd;
  const netReturn = scenario.lpValue === null ? null : scenario.lpValue + feeIncome - costs - depositUsd;
  const breakEvenDailyVolume = feeRate > 0 && poolShare > 0 && holdingDays > 0
    ? (costs + Math.max(0, depositUsd - scenario.lpValue)) / (feeRate * poolShare * holdingDays)
    : null;
  const sensitivity = [-50, -25, 0, 25, 50].map((movePct) => {
    const next = poolScenario({ model, depositUsd, priceA, priceB, movementA: movePct, movementB: 0, concentrated });
    return { label: `Token A ${movePct > 0 ? "+" : ""}${movePct}% vs Token B`, value: next.lpValue === null ? null : next.lpValue + feeIncome - costs - depositUsd, inRange: next.inRange };
  });
  const sortedSensitivity = sortBy(sensitivity.filter((item) => Number.isFinite(item.value)), "value");
  if (dailyVolume === 0) warnings.push(warning("no-volume", "Daily volume is zero; estimated fee income is zero until a positive volume assumption is entered."));
  if (manualSharePct === null) warnings.push(warning("estimated-share", "Pool share is estimated as deposit ÷ (TVL + deposit); verify whether the TVL includes your deposit."));
  warnings.push(warning("manual-market-inputs", "Pool prices, TVL, volume, fee tier, and price scenarios are manual estimates; no live pool data was retrieved."));
  warnings.push(warning("fee-estimate", "Fee income assumes the selected share captures the same fraction of all reported volume for the full holding period; returns are not guaranteed."));
  if (model === "concentrated") warnings.push(warning("concentrated-model", "Concentrated-liquidity value uses a simplified range model; fee share and actual position composition can change as price moves."));
  if (!scenario.inRange) warnings.push(warning("out-of-range", "The base price scenario ends outside the selected concentrated-liquidity range; fee accrual may stop while out of range.", "risk"));

  return calculationResult({
      model, depositUsd, tokenAAmount, tokenBAmount, poolSharePct: poolShare * 100,
      dailyFees, monthlyFees, annualFees, feeAprPct, feeApyPct, apyAssumption: "Daily compounding at constant estimated fees; ignores changing share, volume, and price.",
      impermanentLossUsd: scenario.impermanentLossUsd, impermanentLossPct: scenario.impermanentLossPct,
      lpValueAfterMove: scenario.lpValue, holdValueAfterMove: scenario.holdValue,
      feeIncome, feesLessImpermanentLoss: feeIncome + scenario.impermanentLossUsd,
      costs, netReturn, netReturnPct: (netReturn / depositUsd) * 100,
      breakEvenDailyVolume, inRange: scenario.inRange, currentPairPrice: priceA / priceB,
      lowerRangePrice: concentrated?.lower ?? null, upperRangePrice: concentrated?.upper ?? null,
      sensitivity
    }, {
      capitalAtRisk: depositUsd,
      maximumLoss: sortedSensitivity.length ? Math.max(0, -sortedSensitivity[0].value) : null,
      breakEven: breakEvenDailyVolume,
      bestCase: sortedSensitivity.length ? sortedSensitivity.at(-1).value : netReturn,
      baseCase: netReturn,
      worstCase: sortedSensitivity.length ? sortedSensitivity[0].value : netReturn,
      sensitivities: sensitivity
    }, warnings);
};

const calculateCarry = (input = {}) => {
  const errors = [];
  const warnings = [];
  const spotPrice = numberField(input, "spotPrice", "Spot price", errors, { min: 0, exclusiveMin: true });
  const perpetualPrice = numberField(input, "perpetualPrice", "Perpetual price", errors, { min: 0, exclusiveMin: true });
  const notional = numberField(input, "notional", "Position notional", errors, { min: 0, exclusiveMin: true });
  const fundingRatePct = numberField(input, "fundingRatePct", "Funding rate per interval", errors, { min: -1000, max: 1000 });
  const intervalHours = numberField(input, "intervalHours", "Funding interval", errors, { min: 0, max: 8760, exclusiveMin: true });
  const holdingDays = numberField(input, "holdingDays", "Holding duration", errors, { min: 0, exclusiveMin: true });
  const borrowAprPct = numberField(input, "borrowAprPct", "Borrowing APR", errors, { min: 0, max: 100000 });
  const tradeFeePct = numberField(input, "tradeFeePct", "Trading fee per side", errors, { min: 0, max: 99.999 });
  const slippagePct = numberField(input, "slippagePct", "Slippage per side", errors, { min: 0, max: 99.999 });
  const collateral = numberField(input, "collateral", "Collateral/equity", errors, { required: false, min: 0, exclusiveMin: true });
  const maintenanceMarginPct = numberField(input, "maintenanceMarginPct", "Assumed maintenance margin", errors, { required: collateral !== null, min: 0, max: 100 });
  const fundingShockPct = numberField(input, "fundingShockPct", "Funding scenario change", errors, { min: 0, max: 1000 });
  const exitBasisPct = numberField(input, "exitBasisPct", "Assumed exit basis", errors, { required: false, min: -100000, max: 100000 });
  const direction = input.direction === "long_perp" ? "long_perp" : input.direction === "short_perp" ? "short_perp" : null;
  if (!direction) errors.push("Choose a carry direction.");
  if (errors.length) return { valid: false, errors, warnings };

  const directionSign = direction === "short_perp" ? 1 : -1;
  const basisPct = ((perpetualPrice - spotPrice) / spotPrice) * 100;
  const annualizedBasisPct = basisPct * 365 / holdingDays;
  const exitBasis = exitBasisPct === null ? basisPct : exitBasisPct;
  const basisPnl = notional * rate((basisPct - exitBasis) * directionSign);
  const totalHours = holdingDays * 24;
  const fundingEvents = Math.floor(totalHours / intervalHours);
  const fundingPnl = fundingEvents === 0 ? 0 : notional * rate(fundingRatePct) * fundingEvents * directionSign;
  const borrowingCost = notional * rate(borrowAprPct) * (holdingDays / 365);
  const roundTripCosts = notional * 4 * rate(tradeFeePct + slippagePct);
  const netPnl = fundingPnl + basisPnl - borrowingCost - roundTripCosts;
  const annualFundingFactor = (24 / intervalHours) * 365;
  const fundingPerEvent = notional * rate(fundingRatePct) * directionSign;
  const dailyBorrowingCost = notional * rate(borrowAprPct) / 365;
  const intervalDays = intervalHours / 24;
  const netPerFundingInterval = fundingPerEvent - dailyBorrowingCost * intervalDays;
  const initialCarry = basisPnl - roundTripCosts;
  const breakEvenDays = initialCarry >= 0
    ? 0
    : fundingPerEvent > 0 && netPerFundingInterval > 0
      ? Math.ceil(-initialCarry / netPerFundingInterval) * intervalDays
      : null;
  const breakEvenFundingRatePct = fundingEvents > 0
    ? ((roundTripCosts + borrowingCost - basisPnl) / (notional * fundingEvents * directionSign)) * 100
    : null;
  const allocatedCapital = collateral ?? notional;
  const returnOnCapitalPct = (netPnl / allocatedCapital) * 100;
  const liquidationBufferPct = collateral === null || maintenanceMarginPct === null ? null : (collateral / notional - rate(maintenanceMarginPct)) * 100;
  const stressDelta = Math.abs(fundingShockPct);
  const scenarioForRate = (ratePct) => {
    const funding = fundingEvents === 0 ? 0 : notional * rate(ratePct) * fundingEvents * directionSign;
    return { fundingRatePct: ratePct, pnl: funding + basisPnl - borrowingCost - roundTripCosts };
  };
  const sensitivity = [
    scenarioForRate(fundingRatePct - 2 * stressDelta),
    scenarioForRate(fundingRatePct - stressDelta),
    scenarioForRate(fundingRatePct),
    scenarioForRate(fundingRatePct + stressDelta),
    scenarioForRate(fundingRatePct + 2 * stressDelta)
  ].map((item, index) => ({ label: `Funding ${item.fundingRatePct > 0 ? "+" : ""}${item.fundingRatePct}% / interval`, value: item.pnl, scenarioIndex: index }));
  const sorted = sortBy(sensitivity, "value");

  if (fundingEvents === 0) warnings.push(warning("no-funding-event", "Holding duration is shorter than one funding interval; estimated funding transfer is zero."));
  if (directionSign * fundingRatePct <= 0) warnings.push(warning("negative-carry", "The current funding sign is a cost for the selected direction; funding can change before each interval.", "warning"));
  if (collateral === null) warnings.push(warning("no-collateral", "Collateral is not entered; return assumes full notional capital and no liquidation-buffer estimate is available."));
  if (liquidationBufferPct !== null && liquidationBufferPct <= 0) warnings.push(warning("margin-buffer-low", "Collateral is at or below the assumed maintenance margin; the simplified buffer is non-positive.", "risk"));
  warnings.push(warning("funding-variable", "Funding is variable, and this estimate holds the entered rate constant except in the displayed scenarios."));
  warnings.push(warning("margin-model", "Any collateral buffer is a simplified estimate, not a venue-specific liquidation price or guarantee."));
  warnings.push(warning("manual-market-inputs", "Prices, funding, financing, fees, and slippage are manual inputs; no live venue data was retrieved."));

  return calculationResult({
      direction, spotPrice, perpetualPrice, notional, basisUsd: perpetualPrice - spotPrice,
      basisPct, annualizedBasisPct, assumedExitBasisPct: exitBasis,
      fundingRatePct, fundingEvents, fundingPnl, borrowingCost, entryAndExitCosts: roundTripCosts,
      basisPnl, netPnl, breakEvenDays, breakEvenFundingRatePct,
      allocatedCapital, returnOnCapitalPct, liquidationBufferPct,
      estimatedLeverage: collateral === null ? null : notional / collateral,
      maintenanceMarginPct, annualFundingFactor, sensitivity
    }, {
      capitalAtRisk: allocatedCapital,
      maximumLoss: Math.max(0, -sorted[0].value),
      breakEven: breakEvenDays,
      bestCase: sorted.at(-1).value,
      baseCase: netPnl,
      worstCase: sorted[0].value,
      sensitivities: sensitivity
    }, warnings);
};

export { calculateTrade, calculateLiquidityPool, calculateCarry };
