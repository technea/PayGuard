/**
 * Unsigned call batch for Coinbase Wallet MCP `send_calls`. PayGuard never signs or sends.
 *
 * The batch is atomic. Its first call is contracts/DeadlineGuard.sol, so a late or repeated
 * approval reverts everything. Without a guard whose deployed code matches, no batch is
 * returned: swap calldata alone carries no deadline.
 */
import { randomBytes } from "node:crypto";
import { BASE_USDC_ADDRESS } from "./zeroex-swap.mjs";
import { ZEROEX_ALLOWANCE_HOLDER_BASE } from "./zeroex-decoder.mjs";

// solc 0.8.26, optimizer 200 runs, cancun, no metadata.
export const DEADLINE_GUARD_RUNTIME =
  "0x608060405234801561000f575f80fd5b5060043610610034575f3560e01c806341a1c11014610038578063ddddb24a14610076575b5f80fd5b61006261004636600461011a565b5f60208181529281526040808220909352908152205460ff1681565b604051901515815260200160405180910390f35b61008961008436600461014f565b61008b565b005b804211156100ba5760405163aa2fd92560e01b8152600481018290524260248201526044015b60405180910390fd5b335f9081526020818152604080832085845290915290205460ff16156100f65760405163220f19f560e01b8152600481018390526024016100b1565b50335f9081526020818152604080832093835292905220805460ff19166001179055565b5f806040838503121561012b575f80fd5b82356001600160a01b0381168114610141575f80fd5b946020939093013593505050565b5f8060408385031215610160575f80fd5b5050803592602090910135915056";
export const DEADLINE_GUARD_CREATION =
  "0x6080604052348015600e575f80fd5b5061016f8061001c5f395ff3fe608060405234801561000f575f80fd5b5060043610610034575f3560e01c806341a1c11014610038578063ddddb24a14610076575b5f80fd5b61006261004636600461011a565b5f60208181529281526040808220909352908152205460ff1681565b604051901515815260200160405180910390f35b61008961008436600461014f565b61008b565b005b804211156100ba5760405163aa2fd92560e01b8152600481018290524260248201526044015b60405180910390fd5b335f9081526020818152604080832085845290915290205460ff16156100f65760405163220f19f560e01b8152600481018390526024016100b1565b50335f9081526020818152604080832093835292905220805460ff19166001179055565b5f806040838503121561012b575f80fd5b82356001600160a01b0381168114610141575f80fd5b946020939093013593505050565b5f8060408385031215610160575f80fd5b5050803592602090910135915056";
const USE_ONCE_SELECTOR = "0xddddb24a";
const APPROVE_SELECTOR = "0x095ea7b3";
const ADDRESS_RE = /^0x[0-9a-f]{40}$/i;
const word = value => value.toString(16).padStart(64, "0");

export async function readCode(address, { env = process.env, fetchImpl = fetch } = {}) {
  const response = await fetchImpl(env.BASE_RPC_URL || env.STOCKSHIELD_BASE_RPC_URL || "https://mainnet.base.org", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "eth_getCode", params: [address, "latest"] }),
    signal: AbortSignal.timeout(4000)
  });
  return (await response.json())?.result;
}

const unavailable = reason => ({ status: "UNAVAILABLE", reason });

export async function buildWalletHandoff(gate, {
  env = process.env, fetchImpl = fetch, codeReader = readCode, now = Date.now(), symbol = null
} = {}) {
  if (gate?.executable !== true || !gate.transaction) return unavailable("The buy gate is not ready.");
  const guard = String(env.PAYGUARD_DEADLINE_GUARD_ADDRESS || "").trim();
  if (!ADDRESS_RE.test(guard)) return unavailable("The deadline guard contract is not configured, so expiry cannot be enforced.");
  let code;
  try { code = await codeReader(guard, { env, fetchImpl }); } catch { code = null; }
  // A call to an address without code succeeds silently, so the exact code must match.
  if (String(code || "").toLowerCase() !== DEADLINE_GUARD_RUNTIME) {
    return unavailable("The deadline guard code could not be verified on Base.");
  }
  const deadline = Math.floor(Date.parse(gate.expiresAt) / 1000);
  if (!Number.isFinite(deadline) || deadline * 1000 <= now) return unavailable("The quote has expired. Prepare a new one.");

  const calls = [{ to: guard, value: "0x0", data: USE_ONCE_SELECTOR + randomBytes(32).toString("hex") + word(BigInt(deadline)) }];
  if (gate.approval?.required) {
    calls.push({
      to: BASE_USDC_ADDRESS,
      value: "0x0",
      data: APPROVE_SELECTOR + word(BigInt(ZEROEX_ALLOWANCE_HOLDER_BASE)) + word(BigInt(gate.quote.sellAmount))
    });
  }
  calls.push({ to: gate.transaction.to, value: "0x0", data: gate.transaction.data });

  return {
    status: "READY",
    chain: "base",
    calls,
    expiresAt: new Date(deadline * 1000).toISOString(),
    summary: {
      stock: gate.quote.buyToken,
      symbol,
      spendUsdcAtomic: gate.quote.sellAmount,
      estimatedReceiveAtomic: gate.quote.buyAmount,
      minimumReceiveAtomic: gate.quote.minBuyAmount,
      slippageBps: gate.quote.slippageBps,
      exactApprovalIncluded: gate.approval?.required === true,
      marketClosedPriceCheck: gate.marketClosedPriceCheck || null,
      payGuardFee: "none"
    }
  };
}
