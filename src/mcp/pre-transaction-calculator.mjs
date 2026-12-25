/**
 * Deterministic, read-only pre-transaction cost and exposure calculator.
 * All market, quote, gas and security values are caller-supplied observations.
 * This module never fetches data, signs, approves, broadcasts or executes.
 */
const finite = value => typeof value === "number" && Number.isFinite(value);
const positive = value => finite(value) && value > 0;
const nonNegative = value => finite(value) && value >= 0;

const BLOCKING_WARNINGS = new Set([
  "INSUFFICIENT_INPUT_TOKEN_BALANCE", "INSUFFICIENT_NATIVE_TOKEN_FOR_GAS", "CONTRACT_AUDIT_RISK_DETECTED",
  "TOKEN_SECURITY_RISK_DETECTED", "TOKEN_ADDRESS_RESOLUTION_FAILED", "TOKEN_SECURITY_EVIDENCE_INCOMPLETE",
  "STOCK_ORACLE_STALE", "STOCK_ORACLE_RISK_DETECTED", "STOCK_ORACLE_NOT_VERIFIED", "STOCK_ORACLE_EVIDENCE_UNAVAILABLE",
  "STOCK_ORACLE_FALLBACK_BLOCKED", "OUTPUT_QUOTE_NOT_PROVIDED", "POSITION_EXCEEDS_RISK_BUDGET"
]);

/** PASS only with no reason at all; missing critical evidence and hard failures BLOCK. */
export function decidePreTransaction(warnings, assessment) {
  const blocking = warnings.filter(item => BLOCKING_WARNINGS.has(item));
  const review = warnings.filter(item => !BLOCKING_WARNINGS.has(item));
  return {
    decision: blocking.length ? "BLOCK" : review.length || assessment !== "PASS" ? "REVIEW" : "PASS",
    blocking_reasons: blocking,
    review_reasons: review
  };
}

export function calculatePreTransactionSafety(input = {}) {
  const errors = [];
  if (!["swap", "transfer", "approval"].includes(input.transactionType)) errors.push("transactionType must be swap, transfer or approval.");
  if (!positive(input.inputAmount)) errors.push("inputAmount must be greater than zero.");
  if (typeof input.inputAssetSymbol !== "string" || !input.inputAssetSymbol.trim()) errors.push("inputAssetSymbol is required.");
  if (input.inputAssetPriceUsd !== undefined && !positive(input.inputAssetPriceUsd)) errors.push("inputAssetPriceUsd must be greater than zero when provided.");
  if (!Number.isInteger(input.chainId) || input.chainId <= 0) errors.push("chainId must be a positive integer.");
  if (input.gasUnits !== undefined && !nonNegative(input.gasUnits)) errors.push("gasUnits must be zero or greater.");
  if (input.gasPriceGwei !== undefined && !nonNegative(input.gasPriceGwei)) errors.push("gasPriceGwei must be zero or greater.");
  if (input.providerNetworkFeeNative !== undefined && !nonNegative(input.providerNetworkFeeNative)) errors.push("providerNetworkFeeNative must be zero or greater.");
  if (input.gasCostSource !== undefined && (typeof input.gasCostSource !== "string" || input.gasCostSource.length > 240)) errors.push("gasCostSource must be a string of at most 240 characters.");
  if (input.nativeTokenPriceUsd !== undefined && !positive(input.nativeTokenPriceUsd)) errors.push("nativeTokenPriceUsd must be greater than zero.");
  if (input.protocolFeeUsd !== undefined && !nonNegative(input.protocolFeeUsd)) errors.push("protocolFeeUsd must be zero or greater.");
  if (input.slippageBps !== undefined && (!Number.isInteger(input.slippageBps) || input.slippageBps < 0 || input.slippageBps > 10000)) errors.push("slippageBps must be an integer from 0 to 10000.");
  if (input.priceImpactPct !== undefined && (!nonNegative(input.priceImpactPct) || input.priceImpactPct > 100)) errors.push("priceImpactPct must be between 0 and 100.");
  if (input.quotedOutputAmount !== undefined && !nonNegative(input.quotedOutputAmount)) errors.push("quotedOutputAmount must be zero or greater.");
  if (input.providerMinimumOutputAmount !== undefined && !nonNegative(input.providerMinimumOutputAmount)) errors.push("providerMinimumOutputAmount must be zero or greater.");
  if (input.minimumOutputSource !== undefined && (typeof input.minimumOutputSource !== "string" || input.minimumOutputSource.length > 240)) errors.push("minimumOutputSource must be a string of at most 240 characters.");
  if (input.outputAssetPriceUsd !== undefined && !positive(input.outputAssetPriceUsd)) errors.push("outputAssetPriceUsd must be greater than zero.");
  if (input.inputWalletBalance !== undefined && !nonNegative(input.inputWalletBalance)) errors.push("inputWalletBalance must be zero or greater.");
  if (input.nativeWalletBalance !== undefined && !nonNegative(input.nativeWalletBalance)) errors.push("nativeWalletBalance must be zero or greater.");
  if (input.approvalAmount !== undefined && !nonNegative(input.approvalAmount)) errors.push("approvalAmount must be zero or greater.");
  if (input.approvalTokenPriceUsd !== undefined && !positive(input.approvalTokenPriceUsd)) errors.push("approvalTokenPriceUsd must be greater than zero.");
  if (input.approvalExposureSource !== undefined && (typeof input.approvalExposureSource !== "string" || input.approvalExposureSource.length > 240)) errors.push("approvalExposureSource must be a string of at most 240 characters.");
  for (const key of ["inputAssetPriceSource", "outputAssetPriceSource", "nativeTokenPriceSource", "priceImpactMethod"]) {
    if (input[key] !== undefined && (typeof input[key] !== "string" || input[key].length > 240)) errors.push(key + " must be a string of at most 240 characters.");
  }
  if (input.riskBudgetUsd !== undefined && !positive(input.riskBudgetUsd)) errors.push("riskBudgetUsd must be greater than zero.");
  for (const key of ["stopLossPct", "gapRiskPct"]) {
    if (input[key] !== undefined && !(positive(input[key]) && input[key] <= 100)) errors.push(key + " must be greater than 0 and at most 100.");
  }
  const statuses = ["VERIFIED", "UNVERIFIED", "NOT_CHECKED", "PARTIAL", "UNKNOWN"];
  for (const key of ["tokenIdentityStatus", "spenderStatus"]) {
    if (input[key] !== undefined && !statuses.includes(input[key])) errors.push(`${key} must be one of ${statuses.join(", ")}.`);
  }
  const contractAuditStatuses = [...statuses, "NO_CONTRACT_RISK_SIGNAL_DETECTED", "CONTRACT_SECURITY_RISK", "CONTRACT_SECURITY_CAUTION"];
  if (input.contractAuditStatus !== undefined && !contractAuditStatuses.includes(input.contractAuditStatus)) {
    errors.push(`contractAuditStatus must be one of ${contractAuditStatuses.join(", ")}.`);
  }
  if (errors.length) return { valid: false, errors };

  const inputValueUsd = positive(input.inputAssetPriceUsd) ? input.inputAmount * input.inputAssetPriceUsd : null;
  const gasInputsPresent = input.gasUnits !== undefined && input.gasPriceGwei !== undefined;
  const providerNetworkFeePresent = input.providerNetworkFeeNative !== undefined;
  const estimatedGasNative = providerNetworkFeePresent
    ? input.providerNetworkFeeNative
    : gasInputsPresent ? input.gasUnits * input.gasPriceGwei / 1e9 : null;
  const estimatedGasUsd = estimatedGasNative !== null && positive(input.nativeTokenPriceUsd)
    ? estimatedGasNative * input.nativeTokenPriceUsd : null;
  const protocolFeeUsd = input.protocolFeeUsd ?? null;
  const knownCostComponents = [estimatedGasUsd, protocolFeeUsd].filter(value => value !== null);
  const knownNetworkAndProtocolCostSubtotalUsd = knownCostComponents.length
    ? knownCostComponents.reduce((sum, value) => sum + value, 0) : null;
  const estimatedTotalNetworkAndProtocolCostUsd = estimatedGasUsd === null || protocolFeeUsd === null
    ? null : knownNetworkAndProtocolCostSubtotalUsd;
  const quotedOutputValueUsd = nonNegative(input.quotedOutputAmount) && positive(input.outputAssetPriceUsd)
    ? input.quotedOutputAmount * input.outputAssetPriceUsd : null;
  const minimumOutputAmount = input.providerMinimumOutputAmount !== undefined
    ? input.providerMinimumOutputAmount
    : nonNegative(input.quotedOutputAmount) && input.slippageBps !== undefined
      ? input.quotedOutputAmount * (1 - input.slippageBps / 10000) : null;
  const minimumOutputValueUsd = minimumOutputAmount !== null && positive(input.outputAssetPriceUsd)
    ? minimumOutputAmount * input.outputAssetPriceUsd : null;
  const slippageExposureUsd = quotedOutputValueUsd !== null && input.slippageBps !== undefined
    ? quotedOutputValueUsd * input.slippageBps / 10000 : null;
  const priceImpactExposureUsd = input.priceImpactPct !== undefined && inputValueUsd !== null
    ? inputValueUsd * input.priceImpactPct / 100 : null;
  const inputBalanceAfterTransaction = input.inputWalletBalance === undefined
    ? null : input.inputWalletBalance - input.inputAmount;
  const nativeBalanceAfterGas = input.nativeWalletBalance === undefined || estimatedGasNative === null
    ? null : input.nativeWalletBalance - estimatedGasNative;
  const approvalExposureUsd = input.unlimitedApproval === true
    ? null
    : nonNegative(input.approvalAmount) && positive(input.approvalTokenPriceUsd)
      ? input.approvalAmount * input.approvalTokenPriceUsd : null;

  const warnings = [];
  if (input.inputWalletBalance !== undefined && inputBalanceAfterTransaction < 0) warnings.push("INSUFFICIENT_INPUT_TOKEN_BALANCE");
  if (input.nativeWalletBalance !== undefined && nativeBalanceAfterGas !== null && nativeBalanceAfterGas < 0) warnings.push("INSUFFICIENT_NATIVE_TOKEN_FOR_GAS");
  if (input.unlimitedApproval === true) warnings.push("UNLIMITED_APPROVAL_EXPOSURE");
  if (input.approvalAmount !== undefined && input.unlimitedApproval !== true && approvalExposureUsd === null) warnings.push("APPROVAL_VALUE_NOT_CALCULATED");
  if (input.slippageBps > 300) warnings.push("HIGH_SLIPPAGE_TOLERANCE");
  if (input.priceImpactPct > 5) warnings.push("HIGH_PRICE_IMPACT");
  if (input.tokenIdentityStatus !== "VERIFIED") warnings.push("TOKEN_IDENTITY_NOT_VERIFIED");
  if (input.contractAuditStatus !== "NO_CONTRACT_RISK_SIGNAL_DETECTED") warnings.push("CONTRACT_AUDIT_NOT_VERIFIED");
  if (input.contractAuditStatus === "CONTRACT_SECURITY_RISK") warnings.push("CONTRACT_AUDIT_RISK_DETECTED");
  if (input.contractAuditStatus === "CONTRACT_SECURITY_CAUTION") warnings.push("CONTRACT_AUDIT_CAUTION_DETECTED");
  if (input.spenderStatus !== "VERIFIED") warnings.push("SPENDER_NOT_VERIFIED");
  if (inputValueUsd === null) warnings.push("INPUT_ASSET_PRICE_NOT_PROVIDED");
  if (estimatedGasUsd === null) warnings.push("GAS_COST_NOT_PROVIDED");
  if (protocolFeeUsd === null) warnings.push("PROTOCOL_FEE_NOT_PROVIDED");
  if (input.transactionType === "swap" && input.quotedOutputAmount === undefined) warnings.push("OUTPUT_QUOTE_NOT_PROVIDED");
  if (input.transactionType === "swap" && input.quotedOutputAmount !== undefined && quotedOutputValueUsd === null) warnings.push("OUTPUT_ASSET_PRICE_NOT_PROVIDED");
  if (input.transactionType === "swap" && input.priceImpactPct === undefined) warnings.push("PRICE_IMPACT_NOT_PROVIDED");

  // Position risk: a gap can jump past a stop, so the larger of the two is the loss assumption.
  const lossPct = Math.max(input.stopLossPct ?? 0, input.gapRiskPct ?? 0) || null;
  const lossAtRiskUsd = lossPct !== null && inputValueUsd !== null ? inputValueUsd * lossPct / 100 : null;
  const positionRisk = input.riskBudgetUsd === undefined && lossPct === null ? null : {
    risk_budget_usd: input.riskBudgetUsd ?? null,
    stop_loss_pct: input.stopLossPct ?? null,
    gap_risk_pct: input.gapRiskPct ?? null,
    estimated_loss_usd: lossAtRiskUsd,
    max_position_usd: input.riskBudgetUsd !== undefined && lossPct !== null ? input.riskBudgetUsd * 100 / lossPct : null,
    formula: "estimated_loss = input_value_usd × max(stop_loss_pct, gap_risk_pct) / 100"
  };
  if (positionRisk) {
    if (input.riskBudgetUsd === undefined || lossAtRiskUsd === null) warnings.push("POSITION_RISK_NOT_CALCULATED");
    else if (lossAtRiskUsd > input.riskBudgetUsd) warnings.push("POSITION_EXCEEDS_RISK_BUDGET");
  }

  const securityEvidenceComplete = input.tokenIdentityStatus === "VERIFIED" && input.contractAuditStatus === "NO_CONTRACT_RISK_SIGNAL_DETECTED" && input.spenderStatus === "VERIFIED";
  const safetyStatus = warnings.length ? "REVIEW" : securityEvidenceComplete ? "PASS" : "INSUFFICIENT_DATA";
  return {
    valid: true,
    tool: "calculate_pre_transaction_safety",
    status: warnings.length ? "PARTIAL" : "OK",
    read_only: true,
    advisory_only: true,
    execution_performed: false,
    chain_id: input.chainId,
    transaction_type: input.transactionType,
    data_provenance: "Each observed value is attributed in the MCP sources. Provider observations and caller-supplied fallbacks remain distinct; calculated fields are deterministic estimates.",
    price_observations: {
      input_asset_price_source: input.inputAssetPriceSource ?? (input.inputAssetPriceUsd !== undefined ? "caller-supplied" : null),
      output_asset_price_source: input.outputAssetPriceSource ?? (input.outputAssetPriceUsd !== undefined ? "caller-supplied" : null),
      native_token_price_source: input.nativeTokenPriceSource ?? (input.nativeTokenPriceUsd !== undefined ? "caller-supplied" : null)
    },
    cost: {
      input_value_usd: inputValueUsd,
      estimated_gas_native: estimatedGasNative,
      estimated_gas_usd: estimatedGasUsd,
      gas_cost_source: input.gasCostSource ?? (providerNetworkFeePresent ? "provider-observed" : gasInputsPresent ? "gasUnits × gasPriceGwei" : null),
      protocol_fee_usd: protocolFeeUsd,
      known_network_and_protocol_cost_subtotal_usd: knownNetworkAndProtocolCostSubtotalUsd,
      estimated_network_and_protocol_cost_usd: estimatedTotalNetworkAndProtocolCostUsd,
      estimated_total_debit_usd: estimatedTotalNetworkAndProtocolCostUsd === null || inputValueUsd === null ? null : inputValueUsd + estimatedTotalNetworkAndProtocolCostUsd
    },
    swap: input.transactionType === "swap" ? {
      quoted_output_amount: input.quotedOutputAmount ?? null,
      output_asset_symbol: input.outputAssetSymbol ?? null,
      quoted_output_value_usd: quotedOutputValueUsd,
      slippage_tolerance_bps: input.slippageBps ?? null,
      minimum_output_amount_at_slippage_limit: minimumOutputAmount,
      minimum_output_source: input.minimumOutputSource ?? (input.providerMinimumOutputAmount !== undefined ? "provider-observed" : input.slippageBps !== undefined ? "calculated-from-slippage-limit" : null),
      minimum_output_value_usd: minimumOutputValueUsd,
      slippage_exposure_usd: slippageExposureUsd,
      price_impact_pct: input.priceImpactPct ?? null,
      price_impact_method: input.priceImpactMethod ?? (input.priceImpactPct !== undefined ? "caller-supplied observation" : null),
      illustrative_price_impact_usd: priceImpactExposureUsd
    } : null,
    balances: {
      input_asset_balance_before: input.inputWalletBalance ?? null,
      input_asset_balance_after: inputBalanceAfterTransaction,
      native_balance_before: input.nativeWalletBalance ?? null,
      estimated_native_gas_after: nativeBalanceAfterGas
    },
    approval: input.transactionType === "approval" || input.approvalAmount !== undefined || input.unlimitedApproval === true ? {
      unlimited: input.unlimitedApproval === true,
      approval_amount: input.unlimitedApproval === true ? "UNLIMITED" : input.approvalAmount ?? null,
      token_price_usd: input.approvalTokenPriceUsd ?? null,
      source: input.approvalExposureSource ?? (input.approvalAmount !== undefined || input.unlimitedApproval !== undefined ? "caller-supplied approval observation" : null),
      estimated_approval_exposure_usd: approvalExposureUsd
    } : null,
    security: {
      token_identity_status: input.tokenIdentityStatus ?? "NOT_CHECKED",
      contract_audit_status: input.contractAuditStatus ?? "NOT_CHECKED",
      spender_status: input.spenderStatus ?? "NOT_CHECKED",
      assessment: safetyStatus,
      warnings
    },
    position_risk: positionRisk,
    ...decidePreTransaction(warnings, safetyStatus),
    limitations: [
      "This is a calculator, not a live quote or transaction simulation. Supply fresh provider quote, gas, balance and security observations.",
      "Slippage tolerance and price impact are separate exposures and are not added together as guaranteed costs.",
      "Gas can change before submission; actual execution cost and output may differ.",
      "Approval exposure is not a prediction of loss. Unlimited approval has no finite USD exposure estimate.",
      "The tool never signs, approves, submits, broadcasts or executes a transaction."
    ]
  };
}
