/**
 * @module mcp/stockshield-plugin
 * The base PayGuard plugin plus the read-only StockShield tools.
 *
 * Opt-in: /mcp serves these tools only when MCP_ENABLE_STOCKSHIELD_TOOLS=true,
 * so existing deployments and the base plugin's 19-tool contract are unchanged.
 * The base plugin object is not modified.
 */
import basePlugin from "../plugin.mjs";
import { createMcpHttpHandler } from "./streamable-http.mjs";
import { createStockShieldTools } from "./stockshield-tools.mjs";
import { SERVER_INSTRUCTIONS } from "./stockshield-interpret.mjs";
import { createReadOnlyBaseTools } from "./readonly-base-tools.mjs";

export function stockShieldToolsEnabled(env = process.env) {
  return String(env.MCP_ENABLE_STOCKSHIELD_TOOLS || "").trim().toLowerCase() === "true";
}

// MCP clients may cache tools by server identity/version. Include the immutable
// deployment commit in serverInfo.version so a new deployment invalidates stale
// tool catalogues (the tool inventory itself is static within each process).
const buildSha = [process.env.VERCEL_GIT_COMMIT_SHA, process.env.GIT_COMMIT_SHA, process.env.SOURCE_VERSION]
  .find(value => typeof value === "string" && /^[a-f0-9]{7,40}$/i.test(value));
const STOCKSHIELD_MCP_SERVER_VERSION = buildSha
  ? `${basePlugin.version}+${buildSha.slice(0, 12).toLowerCase()}`
  : `${basePlugin.version}+stockshield21`;

export function createStockShieldPlugin(options = {}) {
  const stockTools = createStockShieldTools(options);
  const readOnlyBaseTools = createReadOnlyBaseTools(options.readOnlyBaseTools || {});
  const allTools = [...stockTools, ...readOnlyBaseTools];
  const byName = new Map(allTools.map(tool => [tool.name, tool]));
  if (byName.size !== allTools.length) throw new Error("Duplicate StockShield/Base MCP tool name.");
  for (const tool of allTools) {
    if (basePlugin.tools.some(existing => existing.name === tool.name)) {
      throw new Error(`StockShield MCP tool name collides with an existing tool: ${tool.name}`);
    }
  }
  const plugin = Object.freeze({
    ...basePlugin,
    version: STOCKSHIELD_MCP_SERVER_VERSION,
    instructions: SERVER_INSTRUCTIONS,
    tools: Object.freeze([...basePlugin.tools, ...allTools]),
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
