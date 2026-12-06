"use strict";

// CJS bridge for the ESM StockShield agent. The dynamic import keeps the
// packaged CommonJS plugin compatible with the shared ESM agent implementation.
const STOCKSHIELD_AGENT_TOOL = Object.freeze({
  name: "payguard_stockshield_security_agent",
  description: "Run StockShield's fixed read-only authenticity, oracle, liquidity, existing PayGuard token checks, and optional calldata inspection. AI may explain evidence but cannot change the verdict or execute transactions.",
  inputSchema: {
    type: "object",
    additionalProperties: false,
    required: ["contractAddress"],
    properties: {
      contractAddress: { type: "string", pattern: "^0x[a-fA-F0-9]{40}$" },
      chainId: { type: "integer", const: 8453 },
      transaction: {
        type: "object",
        additionalProperties: false,
        properties: {
          to: { type: "string", pattern: "^0x[a-fA-F0-9]{40}$" },
          value: { type: "string", maxLength: 80 },
          data: { type: "string", pattern: "^0x(?:[a-fA-F0-9]{2}){0,32000}$" }
        }
      }
    }
  }
});

async function runStockShieldAgent(input, options) {
  const agent = await import("./agent.mjs");
  return agent.runStockShieldAgent(input, options);
}

module.exports = { runStockShieldAgent, STOCKSHIELD_AGENT_TOOL };
