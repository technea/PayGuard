/**
 * @module mcp/stockshield-plugin
 * The base PayGuard plugin plus the read-only StockShield tools.
 *
 * Opt-in: /mcp serves these tools only when MCP_ENABLE_STOCKSHIELD_TOOLS=true,
 * so existing deployments and the base plugin's 15-tool contract are unchanged.
 * The base plugin object is not modified.
 */
import basePlugin from "../plugin.mjs";
import { createMcpHttpHandler } from "./streamable-http.mjs";
import { createStockShieldTools } from "./stockshield-tools.mjs";
import { SERVER_INSTRUCTIONS } from "./stockshield-interpret.mjs";

export function stockShieldToolsEnabled(env = process.env) {
  return String(env.MCP_ENABLE_STOCKSHIELD_TOOLS || "").trim().toLowerCase() === "true";
}

export function createStockShieldPlugin(options = {}) {
  const stockTools = createStockShieldTools(options);
  const byName = new Map(stockTools.map(tool => [tool.name, tool]));
  for (const tool of stockTools) {
    if (basePlugin.tools.some(existing => existing.name === tool.name)) {
      throw new Error(`StockShield MCP tool name collides with an existing tool: ${tool.name}`);
    }
  }
  const plugin = Object.freeze({
    ...basePlugin,
    instructions: SERVER_INSTRUCTIONS,
    tools: Object.freeze([...basePlugin.tools, ...stockTools]),
    invokeTool(name, input) {
      const tool = byName.get(name);
      return tool ? tool.run(input) : basePlugin.invokeTool(name, input);
    },
    execute(name, input) { return this.invokeTool(name, input); },
    run(name, input) { return this.invokeTool(name, input); }
  });
  return plugin;
}

let cachedHandler = null;

/** One shared handler so MCP sessions persist across requests. */
export function getStockShieldMcpHandler() {
  if (!cachedHandler) cachedHandler = createMcpHttpHandler({ targetPlugin: createStockShieldPlugin() });
  return cachedHandler;
}
