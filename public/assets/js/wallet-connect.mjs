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
