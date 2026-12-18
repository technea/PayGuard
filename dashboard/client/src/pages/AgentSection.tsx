import { useMemo, useState } from "react";
import {
  Activity,
  FileCheck2,
  Gauge,
  LockKeyhole,
  Search,
  ShieldCheck,
  Sparkles,
  Waves,
  type LucideIcon,
} from "lucide-react";

type AgentCategory = "onchain" | "stocks-research";
type CategoryFilter = "all" | AgentCategory;

type AgentProfile = {
  id: string;
  name: string;
  category: AgentCategory;
  price: string;
  icon: LucideIcon;
  description: string;
  input: string;
  output: string;
  checks: string[];
  limits: string;
};

const agentProfiles: AgentProfile[] = [
  {
    id: "token-safety-scan",
    name: "Token safety scan",
    category: "onchain",
    price: "0.005",
    icon: ShieldCheck,
    description:
      "Checks a Base token contract's presence, metadata, and observable control surfaces.",
    input: "token address",
    output: "Risk grade, score, checks, flags, and timestamp",
    checks: [
      "Contract code and basic token metadata",
      "Owner or admin surface and proxy indicators",
      "Pause or blocklist function indicators",
    ],
    limits:
      "Read-only contract inspection. A detected function is a factual signal, not proof of how the contract is used.",
  },
  {
    id: "issuer-reference-match",
    name: "Issuer reference match",
    category: "stocks-research",
    price: "0.005",
    icon: FileCheck2,
    description:
      "Compares a token address and optional claimed ticker with an owner-supplied reference list.",
    input: "token address; optional claimed symbol",
    output: "Match result, matched entry, mismatches, and grade",
    checks: [
      "Address membership in the configured reference list",
      "Claimed symbol compared with the listed ticker",
    ],
    limits:
      "Reference-list membership is not proof of legal backing, custody, or issuer authorization. The owner list must be configured.",
  },
  {
    id: "exit-liquidity-check",
    name: "Exit liquidity check",
    category: "onchain",
    price: "0.01",
    icon: Waves,
    description:
      "Reports observed pool depth and estimated price impact for a supplied notional size.",
    input: "token address; tradeSizeUsd",
    output: "Pool depth, estimated slippage, data freshness, and grade",
    checks: [
      "Available pool-depth evidence",
      "Estimated slippage for the supplied size",
    ],
    limits:
      "Figures are estimates, not execution prices. A pool or price data source still needs to be selected and configured.",
  },
  {
    id: "nav-gap-check",
    name: "NAV gap check",
    category: "stocks-research",
    price: "0.01",
    icon: Activity,
    description:
      "Compares the observed onchain price with a configured reference value and reports the difference.",
    input: "token address",
    output: "Onchain price, reference value, gap percentage, timestamp, and grade",
    checks: [
      "Onchain price evidence and freshness",
      "Reference-value comparison",
    ],
    limits:
      "The reference-value provider is not configured in this catalog. Reported values require a confirmed source.",
  },
  {
    id: "approval-risk-check",
    name: "Approval risk check",
    category: "onchain",
    price: "0.005",
    icon: LockKeyhole,
    description:
      "Reads the allowance an owner address has granted to a spender for a token on Base.",
    input: "owner address; spender address; token address",
    output: "Allowance, unlimited-allowance flag, flags, and grade",
    checks: [
      "Current allowance from the selected token contract",
      "Whether the allowance matches the unlimited threshold",
    ],
    limits:
      "Read-only allowance inspection. This agent does not revoke approvals or submit transactions.",
  },
  {
    id: "security-dossier",
    name: "Security dossier",
    category: "onchain",
    price: "0.05",
    icon: Gauge,
    description:
      "Combines available checks into one evidence-led dossier with a deterministic overall grade.",
    input: "token address; optional tradeSizeUsd",
    output: "Grade, score, findings, checks, limits, timestamp, and optional summary",
    checks: [
      "Shared token, issuer, liquidity, and reference checks where configured",
      "Rule-based grade; optional language summary of computed evidence",
    ],
    limits:
      "The model does not set the grade. Missing evidence is marked unavailable; this catalog does not execute the dossier.",
  },
];

const categories: { value: CategoryFilter; label: string }[] = [
  { value: "all", label: "All agents" },
  { value: "onchain", label: "Onchain" },
  { value: "stocks-research", label: "Stocks research" },
];

function categoryName(category: AgentCategory) {
  return category === "onchain" ? "Onchain" : "Stocks research";
}

export default function AgentSection() {
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState<CategoryFilter>("all");
  const [expandedId, setExpandedId] = useState<string | null>(null);

  const visibleAgents = useMemo(() => {
    const normalizedQuery = query.trim().toLowerCase();
    return agentProfiles.filter(agent => {
      const matchesCategory = category === "all" || agent.category === category;
      const matchesQuery =
        normalizedQuery.length === 0 ||
        `${agent.name} ${agent.id} ${agent.description}`
          .toLowerCase()
          .includes(normalizedQuery);
      return matchesCategory && matchesQuery;
    });
  }, [category, query]);

  return (
    <section className="agent-directory" aria-labelledby="agent-directory-title">
      <header className="agent-directory-hero">
        <div className="agent-hero-copy">
          <span className="agent-eyebrow">PAYGUARD / STOCKSHIELD · EVIDENCE-FIRST AGENT</span>
          <h2 id="agent-directory-title">
            Focused checks. <strong>Checkable evidence.</strong>
          </h2>
          <p>
            Explore the read-only agents available in the StockShield security suite.
            Each profile describes its input, outputs, evidence checks and limitations.
          </p>
        </div>
        <div className="agent-hero-aside">
          <span className="agent-hero-badge">BASE MAINNET · 8453</span>
          <span className="agent-hero-badge">NO SIGNING · NO APPROVALS · NO TRADES</span>
        </div>
      </header>

      <div className="agent-directory-telemetry" aria-label="Agent catalog summary">
        <div className="agent-telemetry-cell">
          <span className="agent-eyebrow">AGENT PROFILES</span>
          <strong>{String(agentProfiles.length).padStart(2, "0")}</strong>
          <small>Single-purpose checks</small>
        </div>
        <div className="agent-telemetry-cell">
          <span className="agent-eyebrow">NETWORK SCOPE</span>
          <strong>BASE</strong>
          <small>Chain ID 8453</small>
        </div>
        <div className="agent-telemetry-cell">
          <span className="agent-eyebrow">OPERATING MODE</span>
          <strong>READ ONLY</strong>
          <small>No signing or transfers</small>
        </div>
        <div className="agent-telemetry-cell">
          <span className="agent-eyebrow">CATALOG STATUS</span>
          <strong>PREVIEW</strong>
          <small>Profiles are not executable here</small>
        </div>
      </div>

      <div className="agent-directory-notice" role="status">
        <span className="agent-notice-mark" aria-hidden="true">i</span>
        <div>
          <strong>Catalog preview — agent execution is not connected in this dashboard section.</strong>
          <span>
            Prices are examples from the StockShield brief. This view documents agent
            capabilities only; it does not submit calls, payments, approvals or transactions.
          </span>
        </div>
      </div>

      <div className="agent-directory-toolbar">
        <div className="agent-toolbar-copy">
          <span className="agent-eyebrow">AVAILABLE PROFILES</span>
          <h3>Choose an evidence workflow</h3>
        </div>
        <label className="agent-search">
          <Search size={16} aria-hidden="true" />
          <span className="sr-only">Search agents</span>
          <input
            value={query}
            onChange={event => setQuery(event.target.value)}
            placeholder="Search by name or capability"
          />
        </label>
      </div>

      <div className="agent-directory-filters" role="group" aria-label="Filter agents by category">
        {categories.map(item => (
          <button
            key={item.value}
            type="button"
            className={category === item.value ? "agent-filter active" : "agent-filter"}
            aria-pressed={category === item.value}
            onClick={() => setCategory(item.value)}
          >
            {item.label}
          </button>
        ))}
      </div>

      {visibleAgents.length > 0 ? (
        <div className="agent-card-grid">
          {visibleAgents.map((agent, index) => {
            const Icon = agent.icon;
            const isExpanded = expandedId === agent.id;
            const detailsId = `agent-details-${agent.id}`;
            return (
              <article className="agent-profile-card" key={agent.id}>
                <div className="agent-profile-topline">
                  <span className="agent-profile-icon"><Icon size={18} aria-hidden="true" /></span>
                  <span className="agent-category-tag">{categoryName(agent.category)}</span>
                  <span className="agent-connection-state">Not connected</span>
                </div>
                <div className="agent-profile-heading">
                  <span className="agent-card-index">{String(index + 1).padStart(2, "0")}</span>
                  <div>
                    <h3>{agent.name}</h3>
                    <code className="agent-profile-id">{agent.id}</code>
                  </div>
                </div>
                <p className="agent-profile-description">{agent.description}</p>
                <div className="agent-profile-meta">
                  <div>
                    <span className="agent-eyebrow">EXAMPLE PRICE</span>
                    <strong>{agent.price} <small>USDC / call</small></strong>
                  </div>
                  <div>
                    <span className="agent-eyebrow">REQUIRED INPUT</span>
                    <small>{agent.input}</small>
                  </div>
                </div>
                <button
                  type="button"
                  className="agent-details-toggle"
                  aria-expanded={isExpanded}
                  aria-controls={detailsId}
                  onClick={() => setExpandedId(isExpanded ? null : agent.id)}
                >
                  {isExpanded ? "Hide details" : "View details"}
                  <span aria-hidden="true">{isExpanded ? "−" : "+"}</span>
                </button>
                {isExpanded && (
                  <div className="agent-profile-details" id={detailsId}>
                    <div>
                      <span className="agent-eyebrow">RETURNS</span>
                      <p>{agent.output}</p>
                    </div>
                    <div>
                      <span className="agent-eyebrow">CHECKS</span>
                      <ul>
                        {agent.checks.map(check => <li key={check}>{check}</li>)}
                      </ul>
                    </div>
                    <div className="agent-limit-note">
                      <span className="agent-eyebrow">LIMITS</span>
                      <p>{agent.limits}</p>
                    </div>
                  </div>
                )}
              </article>
            );
          })}
        </div>
      ) : (
        <div className="agent-empty-state">
          <Search size={20} aria-hidden="true" />
          <strong>No matching agents</strong>
          <span>Try another name or category.</span>
        </div>
      )}

      <div className="agent-directory-footnote">
        <Gauge size={15} aria-hidden="true" />
        <span>
          Risk grades summarize reported evidence only. Optional evidence may be
          unavailable; price and liquidity figures are estimates when provided.
        </span>
      </div>
    </section>
  );
}
