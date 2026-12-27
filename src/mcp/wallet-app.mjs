export const PAYGUARD_WALLET_UI_URI = "ui://payguard/wallet-connect";
export const PAYGUARD_ORIGIN = "https://pay-guard-orcin.vercel.app";

export const payGuardWalletConnectTool = Object.freeze({
  name: "payguard_connect_wallet",
  title: "Connect PayGuard Wallet",
  description: "Open the PayGuard wallet panel inside Claude. The user connects their own Coinbase/Base Account using PayGuard's existing official Base Account SDK. This only links the public address to this MCP session; it never signs, sends, or approves a transaction.",
  inputSchema: { type: "object", additionalProperties: false, properties: {} },
  _meta: { ui: { resourceUri: PAYGUARD_WALLET_UI_URI, visibility: ["model", "app"] } }
});

export const payGuardWalletBindTool = Object.freeze({
  name: "payguard_bind_wallet_session",
  title: "Bind wallet to this Claude session",
  description: "Internal MCP App action. Stores or clears the public wallet address for the current MCP session only. It does not prove ownership and cannot authorize transactions.",
  inputSchema: {
    type: "object",
    additionalProperties: false,
    required: ["address"],
    properties: {
      address: { type: "string", maxLength: 42, description: "Connected Base wallet address, or an empty string to clear the session binding." },
      chainId: { type: "string", maxLength: 16, description: "Connected EVM chain ID in hexadecimal." }
    }
  },
  _meta: { ui: { visibility: ["app"] } }
});

export const payGuardWalletUiResource = Object.freeze({
  uri: PAYGUARD_WALLET_UI_URI,
  name: "PayGuard Wallet Connect",
  description: "Interactive Coinbase/Base wallet connection panel for Claude.",
  mimeType: "text/html;profile=mcp-app"
});

export const PAYGUARD_WALLET_UI_HTML = String.raw`<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>PayGuard Wallet</title>
<style>
:root{color-scheme:light dark;font:15px system-ui,sans-serif}body{margin:0;padding:18px;color:var(--color-text-primary,#222)}.panel{max-width:520px;margin:auto;border:1px solid var(--color-border-primary,#ccc);border-radius:14px;padding:18px;background:var(--color-background-primary,#fff)}h2{font-size:18px;margin:0 0 8px}.muted{color:var(--color-text-secondary,#666);font-size:13px;line-height:1.5}.status{margin:14px 0;padding:11px;border-radius:9px;background:var(--color-background-secondary,#f3f3f3);overflow-wrap:anywhere}.actions{display:flex;gap:9px;flex-wrap:wrap}button{border:0;border-radius:9px;padding:10px 14px;font-weight:600;cursor:pointer;background:var(--color-accent,#315efb);color:white}button.secondary{background:var(--color-background-secondary,#ddd);color:var(--color-text-primary,#222)}button:disabled{opacity:.55;cursor:wait}.small{font-size:12px;margin-top:12px}
</style>
</head>
<body>
<section class="panel">
  <h2>PayGuard Wallet</h2>
  <p class="muted">Connect your Coinbase/Base Account in this Claude session. Your wallet stays yours: PayGuard does not receive private keys or sign transactions.</p>
  <div id="status" class="status" role="status" aria-live="polite">Not connected to this Claude session.</div>
  <div class="actions">
    <button id="connect" type="button">Connect Coinbase Wallet</button>
    <button id="clear" class="secondary" type="button">Clear session link</button>
  </div>
  <p class="muted small">Base Mainnet · 8453. Connecting shares your public address with this PayGuard MCP session only. It is not transaction authorization or proof of ownership.</p>
</section>
<script type="module">
const PAYGUARD_ORIGIN = "https://pay-guard-orcin.vercel.app";
const statusNode = document.getElementById("status");
const connectButton = document.getElementById("connect");
const clearButton = document.getElementById("clear");
let nextId = 1;
let initialized = false;

function requestHost(method, params = {}) {
  if (window.parent === window) return Promise.reject(new Error("Claude MCP App host is unavailable."));
  const id = nextId++;
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => {
      window.removeEventListener("message", onMessage);
      reject(new Error("Claude did not respond to the wallet panel request."));
    }, 15000);
    function onMessage(event) {
      if (event.source !== window.parent || event.data?.id !== id) return;
      clearTimeout(timeout);
      window.removeEventListener("message", onMessage);
      if (event.data.error) reject(new Error(event.data.error.message || "Host request failed."));
      else resolve(event.data.result);
    }
    window.addEventListener("message", onMessage);
    window.parent.postMessage({ jsonrpc: "2.0", id, method, params }, "*");
  });
}

async function initializeApp() {
  await requestHost("ui/initialize", {
    appCapabilities: { availableDisplayModes: ["inline", "fullscreen"] },
    appInfo: { name: "PayGuard Wallet Connect", version: "0.1.0" },
    protocolVersion: "2026-01-26"
  });
  window.parent.postMessage({ jsonrpc: "2.0", method: "ui/notifications/initialized", params: {} }, "*");
  initialized = true;
}

async function bindSession(address, chainId) {
  if (!initialized) await initializeApp();
  return requestHost("tools/call", {
    name: "payguard_bind_wallet_session",
    arguments: { address, chainId }
  });
}

connectButton.addEventListener("click", async () => {
  connectButton.disabled = true;
  statusNode.textContent = "Waiting for Coinbase Wallet approval…";
  try {
    const { loadBaseAccountProvider, BASE_CHAIN_ID } = await import(PAYGUARD_ORIGIN + "/assets/js/wallet-connect.mjs");
    const provider = await loadBaseAccountProvider({ host: { location: { origin: PAYGUARD_ORIGIN } } });
    const accounts = await provider.request({ method: "eth_requestAccounts" });
    const address = Array.isArray(accounts) ? accounts[0] : "";
    if (!/^0x[a-fA-F0-9]{40}$/.test(address)) throw new Error("Wallet did not return a valid address.");
    let chainId = await provider.request({ method: "eth_chainId" });
    if (String(chainId).toLowerCase() !== BASE_CHAIN_ID) {
      await provider.request({ method: "wallet_switchEthereumChain", params: [{ chainId: BASE_CHAIN_ID }] });
      chainId = await provider.request({ method: "eth_chainId" });
    }
    if (String(chainId).toLowerCase() !== BASE_CHAIN_ID) throw new Error("Switch to Base Mainnet before linking this wallet.");
    await bindSession(address, String(chainId));
    statusNode.textContent = "Connected to this Claude session: " + address + " · Base Mainnet";
  } catch (error) {
    statusNode.textContent = error?.message || "Wallet connection failed. Nothing was signed or sent.";
  } finally {
    connectButton.disabled = false;
  }
});

clearButton.addEventListener("click", async () => {
  clearButton.disabled = true;
  try {
    await bindSession("", "");
    statusNode.textContent = "The wallet address has been cleared from this Claude session. Wallet permissions in Coinbase Wallet are unchanged.";
  } catch (error) {
    statusNode.textContent = error?.message || "Could not clear the session link.";
  } finally {
    clearButton.disabled = false;
  }
});

initializeApp().catch(error => { statusNode.textContent = error?.message || "Claude app initialization failed."; });
</script>
</body>
</html>`;

export function handlePayGuardWalletTool(name, input, session) {
  if (name === "payguard_connect_wallet") {
    return {
      status: session?.walletAddress ? "CONNECTED" : "AWAITING_USER_CONNECTION",
      walletAddress: session?.walletAddress || null,
      chainId: session?.walletChainId || null,
      readOnly: true,
      signingEnabled: false,
      transactionBroadcast: false,
      message: "Use the PayGuard Wallet panel to connect or clear the wallet for this Claude MCP session."
    };
  }
  if (name === "payguard_bind_wallet_session") {
    if (!session) throw new Error("An initialized MCP session is required.");
    if (!input || typeof input !== "object" || Array.isArray(input) || typeof input.address !== "string") {
      throw new Error("A wallet address string is required.");
    }
    if (input.address === "") {
      session.walletAddress = null;
      session.walletChainId = null;
      session.walletDisconnected = true;
      return { status: "CLEARED", walletAddress: null, signingEnabled: false, transactionBroadcast: false };
    }
    if (!/^0x[a-fA-F0-9]{40}$/.test(input.address) || String(input.chainId).toLowerCase() !== "0x2105") {
      throw new Error("A valid wallet address connected to Base Mainnet (0x2105) is required.");
    }
    session.walletAddress = input.address;
    session.walletChainId = "0x2105";
    session.walletDisconnected = false;
    return {
      status: "CONNECTED",
      walletAddress: session.walletAddress,
      chainId: session.walletChainId,
      ownershipVerified: false,
      signingEnabled: false,
      transactionBroadcast: false
    };
  }
  return null;
}
