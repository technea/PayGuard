/**
 * Builds an unsigned Base Mainnet USDC transfer. Nothing here signs or broadcasts.
 */
import { BASE_USDC_ADDRESS, parseDecimalAmount } from "./zeroex-swap.mjs";

export const USDC_SEND_MAX = 1000n; // per transaction
const ADDRESS_RE = /^0x[a-fA-F0-9]{40}$/;
const TRANSFER_SELECTOR = "a9059cbb"; // transfer(address,uint256)

export function prepareUsdcSend(input = {}) {
  const from = typeof input.from === "string" ? input.from.trim() : "";
  const to = typeof input.to === "string" ? input.to.trim() : "";
  if (!ADDRESS_RE.test(from) || !ADDRESS_RE.test(to)) return { error: "from and to must be 20-byte EVM addresses." };
  const recipient = to.toLowerCase();
  if (/^0x0{40}$/.test(recipient)) return { error: "The zero address cannot receive USDC." };
  if (recipient === BASE_USDC_ADDRESS.toLowerCase()) return { error: "Sending USDC to the USDC contract would lose the funds." };
  if (recipient === from.toLowerCase()) return { error: "Sender and recipient are the same wallet." };

  let amount;
  try {
    amount = BigInt(parseDecimalAmount(String(input.amount ?? ""), 6));
  } catch {
    return { error: "amount must be a positive USDC value with at most 6 decimals." };
  }
  if (amount <= 0n) return { error: "amount must be a positive USDC value with at most 6 decimals." };
  if (amount > USDC_SEND_MAX * 1000000n) return { error: "amount exceeds the " + USDC_SEND_MAX + " USDC per-transaction limit." };

  const data = "0x" + TRANSFER_SELECTOR + recipient.slice(2).padStart(64, "0") + amount.toString(16).padStart(64, "0");
  return {
    chainId: 8453,
    from,
    recipient: to,
    token: BASE_USDC_ADDRESS,
    amountBaseUnits: amount.toString(),
    calls: [{ to: BASE_USDC_ADDRESS, value: "0x0", data }]
  };
}
