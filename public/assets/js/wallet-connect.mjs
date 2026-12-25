// Primary wallet path: the official Base Account SDK (@base-org/account), bundled locally.
export const BASE_CHAIN_ID = "0x2105"; // Base Mainnet 8453
export const CONNECT_PROMPT = "Connect your Coinbase Wallet through PayGuard Dashboard.";

/**
 * Returns an EIP-1193 provider. The injected wallet is used only when the SDK itself
 * cannot be loaded or started, never because the user declined a connection.
 */
export async function loadWalletProvider({
  loadSdk = () => import("./vendor/base-account.mjs"),
  host = globalThis.window
} = {}) {
  try {
    const { createBaseAccountSDK } = await loadSdk();
    return createBaseAccountSDK({
      appName: "PayGuard",
      appLogoUrl: new URL("/assets/payguard-mark.svg", host.location.origin).href,
      appChainIds: [8453],
      preference: { telemetry: false }
    }).getProvider();
  } catch {
    if (typeof host?.ethereum?.request === "function") return host.ethereum;
    throw new Error("The wallet connector could not be loaded. Reload the page and try again.");
  }
}

export const UNSUPPORTED_SMART_WALLET = "UNSUPPORTED_SMART_WALLET: PayGuard cannot yet verify smart-wallet payments or swaps, so nothing was signed or sent.";

/**
 * Throws before any x402 payment, approval or swap when the account is a contract
 * wallet. An EIP-7702 delegated EOA (0xef0100...) still sends its own transactions.
 * An undeployed smart wallet has no code yet; its non-65-byte signature is refused
 * by the x402 signer.
 */
export async function assertTradableWallet(provider, address) {
  let code;
  try {
    code = await provider.request({ method: "eth_getCode", params: [address, "latest"] });
  } catch {
    code = null;
  }
  if (typeof code !== "string" || !/^0x[0-9a-f]*$/i.test(code)) {
    throw new Error("The wallet type could not be checked on Base. Nothing was signed or sent.");
  }
  if (code !== "0x" && !code.toLowerCase().startsWith("0xef0100")) throw new Error(UNSUPPORTED_SMART_WALLET);
}
