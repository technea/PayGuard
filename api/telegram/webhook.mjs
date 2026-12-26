// Vercel/server entrypoint for the PayGuard Telegram bot webhook.
// Wired to PayGuard's existing prepare_stock_buy_intent MCP tool and Coinbase tokenized-stock directory.
import { createTelegramWebhookHandler } from "../../src/telegram-bot.mjs";
import { createStockShieldTools } from "../../src/mcp/stockshield-tools.mjs";
import { listBaseTokenizedStocks } from "../../src/tokenized-stock-directory.mjs";

export const config = { maxDuration: 60 };

export async function prepareBuyIntent(input) {
  const tools = createStockShieldTools();
  const tool = tools.find(item => item.name === "prepare_stock_buy_intent");
  if (!tool) throw new Error("prepare_stock_buy_intent is unavailable.");
  return tool.run(input);
}

export async function getSupportedStocks() {
  return listBaseTokenizedStocks();
}

const handler = createTelegramWebhookHandler({ prepareBuyIntent, getSupportedStocks });

export default handler;
