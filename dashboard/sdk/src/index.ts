export type X402Network = "eip155:8453" | "eip155:84532" | string;

export type X402PaymentIntent = {
  network: X402Network;
  asset: string;
  amountAtomic: bigint;
  payTo: string;
  resource?: string;
  description?: string;
};

export type X402Policy = {
  allowedNetworks: X402Network[];
  allowedAssets: string[];
  allowedPayees: string[];
  maxAmountPerPaymentAtomic: bigint;
  maxCumulativeSpendAtomic?: bigint;
  cumulativeSpendAtomic?: bigint;
  approvalRequiredAboveAtomic?: bigint;
};

export type X402Decision = {
  status: "ALLOWED" | "REVIEW" | "BLOCKED";
  code: "X402_PAYMENT_ALLOWED" | "X402_APPROVAL_REQUIRED" | "X402_NETWORK_NOT_ALLOWED" | "X402_ASSET_NOT_ALLOWED" | "X402_PAYEE_NOT_ALLOWED" | "X402_AMOUNT_INVALID" | "X402_SPEND_LIMIT_EXCEEDED";
  reasons: string[];
  approvalRequired: boolean;
  executionEnabled: false;
  advisoryOnly: true;
};

const normalize = (value: string) => value.trim().toLowerCase();

export function checkX402Payment(intent: X402PaymentIntent, policy: X402Policy): X402Decision {
  const reasons: string[] = [];
  if (intent.amountAtomic <= 0n) return blocked("X402_AMOUNT_INVALID", ["PAYMENT_AMOUNT_MUST_BE_POSITIVE"]);
  if (!policy.allowedNetworks.map(normalize).includes(normalize(intent.network))) return blocked("X402_NETWORK_NOT_ALLOWED", ["NETWORK_NOT_IN_USER_POLICY"]);
  if (!policy.allowedAssets.map(normalize).includes(normalize(intent.asset))) return blocked("X402_ASSET_NOT_ALLOWED", ["ASSET_NOT_IN_USER_POLICY"]);
  if (!policy.allowedPayees.map(normalize).includes(normalize(intent.payTo))) return blocked("X402_PAYEE_NOT_ALLOWED", ["PAYEE_NOT_IN_USER_POLICY"]);
  if (intent.amountAtomic > policy.maxAmountPerPaymentAtomic) return blocked("X402_SPEND_LIMIT_EXCEEDED", ["PER_PAYMENT_LIMIT_EXCEEDED"]);
  if (policy.maxCumulativeSpendAtomic !== undefined && (policy.cumulativeSpendAtomic ?? 0n) + intent.amountAtomic > policy.maxCumulativeSpendAtomic) return blocked("X402_SPEND_LIMIT_EXCEEDED", ["CUMULATIVE_SPEND_LIMIT_EXCEEDED"]);
  reasons.push("BASE_NETWORK_ALLOWED", "ASSET_ALLOWED", "PAYEE_ALLOWED", "AMOUNT_WITHIN_POLICY");
  if (policy.approvalRequiredAboveAtomic !== undefined && intent.amountAtomic >= policy.approvalRequiredAboveAtomic) {
    return { status: "REVIEW", code: "X402_APPROVAL_REQUIRED", reasons: [...reasons, "PAYMENT_ABOVE_APPROVAL_THRESHOLD"], approvalRequired: true, executionEnabled: false, advisoryOnly: true };
  }
  return { status: "ALLOWED", code: "X402_PAYMENT_ALLOWED", reasons, approvalRequired: false, executionEnabled: false, advisoryOnly: true };
}

function blocked(code: X402Decision["code"], reasons: string[]): X402Decision {
  return { status: "BLOCKED", code, reasons, approvalRequired: true, executionEnabled: false, advisoryOnly: true };
}

export function createBaseX402Policy(overrides: Partial<X402Policy> = {}): X402Policy {
  return {
    allowedNetworks: ["eip155:8453", "eip155:84532"],
    allowedAssets: ["0x833589fcd6edb6e08f4c7c32d4f71b54bda02913"],
    allowedPayees: [],
    maxAmountPerPaymentAtomic: 10_000n,
    maxCumulativeSpendAtomic: 50_000n,
    cumulativeSpendAtomic: 0n,
    approvalRequiredAboveAtomic: 5_000n,
    ...overrides,
  };
}
