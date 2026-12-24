// Link from a read-only MCP quote to the wallet UI. It only pre-fills the form: the user
// still connects, pays, reviews and signs in their own wallet.
const DEFAULT_ORIGIN = "https://pay-guard-orcin.vercel.app";

export function buildStockWalletHandoff(side, input, origin = DEFAULT_ORIGIN) {
  const stock = String(input?.stockAddress ?? "");
  const amount = String((side === "BUY" ? input?.usdcAmount : input?.stockAmount) ?? "");
  if (!["BUY", "SELL"].includes(side) || !/^0x[a-fA-F0-9]{40}$/.test(stock) ||
      !/^\d+(\.\d+)?$/.test(amount) || !(Number(amount) > 0)) return null;
  const url = new URL("/stock-pnl", origin);
  url.search = new URLSearchParams({ side, stock, amount }).toString();
  return {
    url: url.toString(),
    action: "OPEN_IN_WALLET_BROWSER",
    prefillOnly: true,
    note: "Opening this link signs and sends nothing. Execution stays subject to the page's checks and server flags."
  };
}
