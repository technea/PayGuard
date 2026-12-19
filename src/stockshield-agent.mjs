/**
 * @module stockshield-agent
 * Server-side Agent query runner for the StockShield workstation.
 *
 * It does NOT add a backend, a prompt layer or a second tool implementation.
 * It routes a plain-language question to the SAME read-only StockShield tools
 * the MCP server exposes (createStockShieldTools), then returns their
 * evidence unchanged: backend values, source records, timestamps and the
 * deterministic `interpretation` from stockshield-interpret.mjs.
 *
 * Rules:
 *   - Routing is deterministic keyword/address matching. No model is called.
 *   - Nothing is estimated. A failed or missing lookup is reported as
 *     unavailable, never as safe, clean or zero.
 *   - Read-only. No signing, swaps, approvals or transfers.
 *   - Secrets stay on the server: the caller passes in a tool set that holds
 *     the proxy; the browser only ever sees the result.
 */

const ADDRESS_RE = /\b0x[a-fA-F0-9]{40}\b/g;
const ADDRESS_LIKE_RE = /\b0x[a-zA-Z0-9]{1,64}\b/g;
const MAX_MESSAGE = 500;

export const AGENT_INTENTS = Object.freeze(["price", "liquidity", "nav", "verify", "risk", "overview"]);

const INTENT_RULES = [
  ["verify", /\b(verify|verified|official|authentic|genuine|fake|contract|audit|honeypot|scam|owner|proxy|mint)\b/i],
  ["nav", /\b(nav|oracle|chainlink|reference price|issuer price|fair value)\b/i],
  ["liquidity", /\b(liquidity|pools?|depth|tvl|slippage|volume)\b/i],
  ["risk", /\b(risk|safe|safety|report|danger|dangerous|red flag|inspect|check)\b/i],
  ["price", /\b(price|cost|worth|quote|trading at|how much)\b/i]
];

const INTENT_TOOLS = {
  price: ["get_stock_price"],
  liquidity: ["get_stock_liquidity"],
  nav: ["get_stock_nav"],
  verify: ["verify_stock_contract"],
  risk: ["get_stock_risk_report"],
  overview: ["get_stock_price", "get_stock_liquidity", "get_stock_details"]
};

const STOPWORDS = new Set([
  "what", "whats", "what's", "is", "the", "a", "an", "of", "for", "on", "in", "base", "token", "tokenized", "stock", "stocks",
  "price", "liquidity", "nav", "oracle", "verify", "verified", "official", "contract", "risk", "report", "safe", "check",
  "show", "me", "tell", "about", "how", "much", "does", "do", "it", "this", "that", "to", "and", "or", "please", "can", "you",
  "give", "get", "current", "latest", "now", "today", "its", "are", "there", "any", "pool", "pools", "depth", "volume", "with", "from"
]);

export const SUGGESTED_PROMPTS = Object.freeze([
  "What is the current price of NVDAc?",
  "How much liquidity does TSLAc have on Base?",
  "Is the contract for AAPLc the official one?",
  "Show the NAV or oracle reference for COINc",
  "Give me a risk report for MSTRc"
]);

export function detectIntent(message) {
  const text = String(message ?? "");
  for (const [intent, re] of INTENT_RULES) if (re.test(text)) return intent;
  return "overview";
}

function searchQueryFrom(message) {
  const tokens = String(message ?? "").replace(/[^\w\s.\-]/g, " ").split(/\s+/).filter(Boolean);
  const kept = tokens.filter(t => !STOPWORDS.has(t.toLowerCase()));
  const query = kept.join(" ").trim();
  return query.length > 100 ? query.slice(0, 100).trim() : query;
}

function stockOf(match) {
  return match && typeof match === "object"
    ? { symbol: match.symbol ?? null, name: match.name ?? null, contract_address: match.contract_address ?? null }
    : null;
}

function slim(envelope) {
  // The browser needs the reading, sources and timestamps. The raw backend
  // `data` stays on the MCP surface, which keeps these replies small.
  return {
    tool: envelope.tool,
    status: envelope.status,
    interpretation: envelope.interpretation,
    sources: envelope.sources,
    observed_at: envelope.observed_at,
    limitations: envelope.limitations,
    errors: envelope.errors
  };
}

function reply({ status, intent, headline, now, resolved = null, results = [], candidates = [], notes = [] }) {
  return {
    status,
    intent,
    headline,
    resolved,
    candidates,
    results,
    notes,
    suggested_prompts: SUGGESTED_PROMPTS,
    read_only: true,
    advisory_only: true,
    checked_at: now().toISOString(),
    disclaimer: "Observations from StockShield sources, not an audit or investment advice. Unavailable or unconfirmed evidence is marked as such and is never treated as safe."
  };
}

/**
 * @param {{message:string, tokenAddress?:string|null}} input
 * @param {{tools: Array<{name:string, run:Function}>, now?: () => Date}} deps
 */
export async function runAgentQuery({ message, tokenAddress = null }, { tools, now = () => new Date() }) {
  const byName = new Map(tools.map(tool => [tool.name, tool]));
  const text = typeof message === "string" ? message.trim() : "";
  if (!text || text.length > MAX_MESSAGE) {
    return reply({ status: "INVALID_INPUT", intent: null, headline: `Ask a question of 1 to ${MAX_MESSAGE} characters.`, now });
  }
  const intent = detectIntent(text);

  const addressLike = text.match(ADDRESS_LIKE_RE) || [];
  const valid = text.match(ADDRESS_RE) || [];
  if (addressLike.length !== valid.length) {
    return reply({ status: "INVALID_INPUT", intent, headline: "The contract address in your message is malformed. Provide a full 0x + 40 hex character Base address. No token was assumed.", now });
  }
  if (new Set(valid.map(a => a.toLowerCase())).size > 1) {
    return reply({ status: "INVALID_INPUT", intent, headline: "Please provide only one contract address per question.", now });
  }

  let address = valid[0] || null;
  let resolved = null;
  const results = [];
  const notes = [];

  if (!address && typeof tokenAddress === "string" && tokenAddress.trim()) {
    if (!/^0x[a-fA-F0-9]{40}$/.test(tokenAddress.trim())) {
      return reply({ status: "INVALID_INPUT", intent, headline: "The selected contract address is invalid. No token was assumed.", now });
    }
    address = tokenAddress.trim();
  }

  if (!address) {
    const query = searchQueryFrom(text);
    if (!query) {
      return reply({ status: "NEEDS_SELECTION", intent, headline: "Name a stock (for example NVDAc) or paste a Base contract address so the evidence tools know what to check.", now });
    }
    const search = await byName.get("search_stocks").run({ query });
    results.push(slim(search));
    const data = search.data;
    if (search.status !== "OK" || !data) {
      return reply({ status: "UNAVAILABLE", intent, headline: "The stock directory lookup is unavailable, so no token could be identified. This is not a safe result.", now, results });
    }
    if (data.status === "MATCH_FOUND" && data.stock?.contract_address) {
      resolved = stockOf(data.stock);
      address = resolved.contract_address;
      notes.push("A directory match identifies a registry record only. It does not verify the contract.");
    } else if (data.status === "MULTIPLE_MATCHES") {
      const candidates = (Array.isArray(data.matches) ? data.matches : []).slice(0, 5).map(stockOf).filter(Boolean);
      return reply({ status: "NEEDS_SELECTION", intent, headline: `"${query}" matches more than one directory entry. Choose one, or paste its contract address.`, now, results, candidates });
    } else {
      return reply({ status: "NOT_FOUND", intent, headline: `"${query}" was not found in the Coinbase tokenized-stock directory. No evidence was collected for it.`, now, results });
    }
  }

  const toolNames = INTENT_TOOLS[intent];
  const settled = await Promise.all(toolNames.map(async name => {
    try {
      return await byName.get(name).run({ address });
    } catch {
      return { tool: name, status: "UNAVAILABLE", interpretation: { headline: `No evidence was returned: the ${name} lookup failed.`, observed: [], meaning: [], not_confirmed: ["Missing evidence is not a safe or clean result."], follow_up: [] }, sources: [], observed_at: now().toISOString(), limitations: [], errors: ["The lookup failed unexpectedly."] };
    }
  }));
  results.push(...settled.map(slim));

  const failed = settled.filter(r => r.status !== "OK");
  const status = failed.length === 0 ? "OK" : failed.length === settled.length ? "UNAVAILABLE" : "PARTIAL";
  const label = resolved?.symbol ? `${resolved.symbol} (${address})` : address;
  const headline = status === "OK"
    ? `Evidence for ${label}`
    : status === "PARTIAL"
      ? `Partial evidence for ${label}: ${failed.length} of ${settled.length} lookups were unavailable and are marked below.`
      : `No evidence could be collected for ${label}. This is not a safe or clean result.`;
  if (!resolved) resolved = { symbol: null, name: null, contract_address: address };
  return reply({ status, intent, headline, now, resolved, results, notes });
}
