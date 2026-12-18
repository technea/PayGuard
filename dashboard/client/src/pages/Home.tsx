import { useMemo, useState } from "react";
import { Activity, AlertTriangle, ArrowUpRight, Bot, Check, ChevronRight, CircleHelp, FileCheck2, Gauge, LockKeyhole, Plus, SlidersHorizontal, Sparkles, WalletCards, X } from "lucide-react";
import { buildGuardedPortfolio, defaultMandate, demoDiscovery, type Mandate } from "@/lib/guardedPortfolio";
import AgentSection from "./AgentSection";

const money = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 });
const timeAgo = "12 Dec 2026 · 14:00 UTC";

function StatusPill({ children, tone = "neutral" }: { children: React.ReactNode; tone?: "good" | "warn" | "bad" | "neutral" }) {
  return <span className={`status-pill status-${tone}`}><span className="status-dot" />{children}</span>;
}

function SectionLabel({ children, action }: { children: React.ReactNode; action?: React.ReactNode }) {
  return <div className="section-label"><span>{children}</span>{action}</div>;
}

function Stat({ label, value, detail, tone = "neutral" }: { label: string; value: string; detail: string; tone?: "good" | "warn" | "bad" | "neutral" }) {
  return <div className="stat-card"><div className="stat-top"><span className="eyebrow">{label}</span><span className={`stat-mark mark-${tone}`} /></div><strong>{value}</strong><span>{detail}</span></div>;
}

export default function Home() {
  const [mandate, setMandate] = useState<Mandate>(defaultMandate);
  const [activeView, setActiveView] = useState("Overview");
  const [showAgentNote, setShowAgentNote] = useState(false);
  const proposal = useMemo(() => buildGuardedPortfolio(demoDiscovery, mandate), [mandate]);
  const setNumber = (key: keyof Mandate, value: string) => setMandate(current => ({ ...current, [key]: Number(value) }));
  const eligibleCount = proposal.proposal.length;

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <div className="brand-lockup"><img className="brand-mark" src="/assets/payguard-mark.svg" alt="PayGuard" width={32} height={32} /><div><div className="brand-name">PAYGUARD</div><div className="brand-sub">STOCKSHIELD</div></div></div>
        <div className="side-status"><span className="pulse" /> POLICY ENGINE ONLINE</div>
        <nav className="side-nav" aria-label="Primary navigation">
          {[{ label: "Overview", icon: Activity }, { label: "Agents", icon: Bot }, { label: "Policy controls", icon: SlidersHorizontal }, { label: "Evidence vault", icon: FileCheck2 }, { label: "Review queue", icon: WalletCards }].map(({ label, icon: Icon }) => <button key={label} className={activeView === label ? "nav-item active" : "nav-item"} onClick={() => setActiveView(label)}><Icon size={16} />{label}{label === "Review queue" && <span className="nav-count">2</span>}</button>)}
        </nav>
        <div className="side-footer"><div className="chain-badge"><span className="chain-dot" />BASE MAINNET <strong>8453</strong></div><div className="rail-note">Read-only mode<br /><span>No signer attached</span></div><button className="user-chip"><span className="avatar">SK</span><span><b>Sadia Khalid</b><small>Workspace owner</small></span><ChevronRight size={14} /></button></div>
      </aside>

      <main className="main-canvas">
        <header className="topbar"><div><span className="eyebrow">SECURITY CONSOLE / {activeView.toUpperCase()}</span><h1>{activeView === "Agents" ? "StockShield agent suite" : "Guarded portfolio review"}</h1></div><div className="top-actions"><span className="last-check">{activeView === "Agents" ? "Catalog preview · endpoints not connected" : <><span className="live-dot" /> Live evidence · 2m ago</>}</span><button className="icon-button" title="Help"><CircleHelp size={17} /></button>{activeView !== "Agents" && <button className="outline-button" onClick={() => setShowAgentNote(value => !value)}><Sparkles size={15} /> Ask agent</button>}</div></header>

        {activeView === "Agents" ? <AgentSection /> : <>
        {showAgentNote && <div className="agent-note"><div className="agent-orb"><Sparkles size={17} /></div><div><b>Agent explanation layer</b><p>Three assets pass the current controls. UNKNOWNc is blocked because its contract is absent from the issuer directory; ORCLc is blocked by stale, divergent market evidence. The agent can explain this result, but cannot override it.</p></div><button className="close-note" onClick={() => setShowAgentNote(false)}><X size={15} /></button></div>}

        <section className="hero-strip"><div><div className="hero-kicker"><span className="signal-line" /> PROPOSAL STATUS</div><h2>Evidence collected.<br /><em>Review before approval.</em></h2><p>StockShield has built a paper allocation from your mandate. No transaction was signed or submitted.</p></div><div className="hero-right"><div className="motion-orb" aria-hidden="true"><span /><span /><span /></div><div className="review-stamp"><LockKeyhole size={16} /><span>APPROVAL REQUIRED</span></div><div className="stamp-sub">Execution disabled · Advisory only</div><button className="primary-button" onClick={() => document.getElementById("proposal")?.scrollIntoView({ behavior: "smooth" })}>Review proposal <ArrowUpRight size={15} /></button></div></section>

        <div className="stat-grid"><Stat label="Policy health" value={`${eligibleCount} / ${demoDiscovery.length}`} detail="assets eligible for review" tone="good" /><Stat label="Guarded allocation" value={`${100 - proposal.cashReservePct}%`} detail={`${proposal.cashReservePct}% held in cash reserve`} tone="neutral" /><Stat label="Blocked actions" value={`${proposal.blocked.length}`} detail="require evidence or policy change" tone="bad" /><Stat label="Chain verified" value="BASE · 8453" detail="mainnet contract checks active" tone="good" /></div>

        <div className="work-grid">
          <section className="panel mandate-panel"><SectionLabel action={<span className="edit-label"><span className="edit-dot" />LIVE POLICY</span>}>01 / USER MANDATE</SectionLabel><div className="mandate-heading"><h3>AI infrastructure</h3><StatusPill tone="good">Validated</StatusPill></div><p className="muted">Deterministic controls shape every proposal. Change a value to rerun the policy engine.</p><div className="control-grid"><label><span>Max single weight</span><div className="input-wrap"><input type="number" min="1" max="100" value={mandate.maxSingleWeightPct} onChange={event => setNumber("maxSingleWeightPct", event.target.value)} /><b>%</b></div></label><label><span>Min eligible liquidity</span><div className="input-wrap"><b className="prefix">$</b><input type="number" min="0" value={mandate.minLiquidityUsd} onChange={event => setNumber("minLiquidityUsd", event.target.value)} /></div></label><label><span>Max price age</span><div className="input-wrap"><input type="number" min="1" value={mandate.maxPriceAgeHours} onChange={event => setNumber("maxPriceAgeHours", event.target.value)} /><b>hrs</b></div></label><label><span>Cash reserve</span><div className="input-wrap"><input type="number" min="0" max="99" value={mandate.cashReservePct} onChange={event => setNumber("cashReservePct", event.target.value)} /><b>%</b></div></label></div><div className="exclude-row"><span className="eyebrow">EXCLUDED SYMBOLS</span><div className="chip-list">{mandate.excludedSymbols.map(symbol => <span className="exclude-chip" key={symbol}>{symbol}<button aria-label={`Remove ${symbol}`} onClick={() => setMandate(current => ({ ...current, excludedSymbols: current.excludedSymbols.filter(item => item !== symbol) }))}><X size={12} /></button></span>)}<button className="add-chip" onClick={() => setMandate(current => ({ ...current, excludedSymbols: [...current.excludedSymbols, "TSMc"] }))}><Plus size={13} /> Add</button></div></div></section>

          <section className="panel pipeline-panel"><SectionLabel>02 / CONTROL PIPELINE</SectionLabel><div className="pipeline-list">{["Issuer + contract directory", "Base chain validation", "Price / NAV freshness", "Liquidity threshold", "Oracle + manipulation", "Concentration limit"].map((item, index) => <div className="pipeline-step" key={item}><span className="step-index">0{index + 1}</span><span>{item}</span><Check size={14} /></div>)}</div><div className="pipeline-foot"><Gauge size={16} /><span>6 controls evaluated · fail-closed</span></div></section>
        </div>

        <section className="panel proposal-panel" id="proposal"><div className="proposal-header"><div><SectionLabel>03 / GUARDED PAPER PROPOSAL</SectionLabel><h3>Allocation ready for review</h3></div><div className="proposal-meta"><span>Checked {timeAgo}</span><StatusPill tone="good">Review state</StatusPill></div></div><div className="allocation-bar">{proposal.proposal.map((asset, index) => <div key={asset.symbol} className={`allocation-segment segment-${index}`} style={{ width: `${asset.weightPct}%` }} title={`${asset.symbol} ${asset.weightPct}%`} />)}<div className="allocation-segment segment-cash" style={{ width: `${proposal.cashReservePct}%` }} title={`Cash ${proposal.cashReservePct}%`} /></div><div className="allocation-legend">{proposal.proposal.map((asset, index) => <span key={asset.symbol}><i className={`legend-dot segment-${index}`} />{asset.symbol} <b>{asset.weightPct}%</b></span>)}<span><i className="legend-dot segment-cash" />Cash reserve <b>{proposal.cashReservePct}%</b></span></div><div className="asset-table"><div className="table-head"><span>Asset / issuer</span><span>Contract</span><span>Price / freshness</span><span>Liquidity</span><span>Decision</span></div>{proposal.proposal.map(asset => <div className="asset-row" key={asset.symbol}><div className="asset-name"><span className="asset-icon">{asset.symbol.slice(0, 1)}</span><span><b>{asset.symbol}</b><small>{asset.name}</small></span></div><code>{asset.contractAddress}</code><span><b>${asset.priceUsd?.toFixed(2)}</b><small className="good-text">{asset.priceAgeHours}h old · fresh</small></span><span><b>{money.format(asset.eligibleLiquidityUsd)}</b><small>eligible / {money.format(asset.liquidityUsd)} reported</small></span><StatusPill tone="good">Eligible · {asset.weightPct}%</StatusPill></div>)}</div></section>

        <div className="review-grid"><section className="panel blocked-panel"><div className="blocked-header"><SectionLabel action={<span className="blocked-count">{proposal.blocked.length} BLOCKED</span>}>04 / BLOCKED ACTIONS</SectionLabel><h3>Unsafe or unsupported assets</h3></div><div className="blocked-list">{proposal.blocked.map(asset => <div className="blocked-card" key={asset.symbol}><div className="blocked-icon"><AlertTriangle size={17} /></div><div className="blocked-main"><div className="blocked-title"><b>{asset.symbol}</b><StatusPill tone="bad">Blocked</StatusPill></div><p>{asset.name} · {asset.issuer}</p><code>ERR / {asset.blockReason}</code></div><div className="blocked-data"><span>Contract</span><b>{asset.contractAddress}</b><small>{asset.corporateAction ?? "Issuer evidence unavailable"}</small></div></div>)}</div></section><section className="panel evidence-panel"><SectionLabel>05 / EVIDENCE TRAIL</SectionLabel><h3>What the agent can cite</h3><div className="evidence-list">{proposal.evidence.map((item, index) => <div className="evidence-item" key={item}><span className="evidence-index">0{index + 1}</span><span>{item.replaceAll("_", " ")}</span><Check size={13} /></div>)}</div><div className="evidence-note"><FileCheck2 size={15} /><span>Provider text is treated as untrusted input. Positive verdicts come from deterministic checks only.</span></div></section></div>

        <section className="panel agent-panel"><div className="agent-panel-head"><div><SectionLabel action={<StatusPill tone="good">Advisory only</StatusPill>}>06 / STOCKSHIELD AGENT</SectionLabel><h3>Research, explain, and guard</h3><p className="muted">The agent can structure a decision from evidence. It cannot bypass a block, sign a transaction, or settle an x402 payment.</p></div><div className="agent-identity"><div className="agent-orbit"><Sparkles size={18} /></div><div><b>StockShield Agent</b><small>Policy runtime · v0.1</small></div></div></div><div className="agent-panel-body"><div className="agent-capabilities"><span className="eyebrow">ALLOWED CAPABILITIES</span><div className="capability-list"><span><Check size={12} />Research assets</span><span><Check size={12} />Cite evidence</span><span><Check size={12} />Build paper proposal</span><span><Check size={12} />Block unsafe actions</span><span><Check size={12} />x402 preflight</span></div></div><div className="agent-event"><span className="eyebrow">LAST AGENT EVENT</span><b>Blocked UNKNOWNc before proposal</b><small>CONTRACT_NOT_IN_ISSUER_DIRECTORY · {timeAgo}</small></div><button className="outline-button agent-cta" onClick={() => setShowAgentNote(value => !value)}><Sparkles size={15} /> Open agent explanation <ArrowUpRight size={14} /></button></div></section>

        <footer className="console-footer"><span><span className="pulse" /> PAYGUARD / STOCKSHIELD · READ-ONLY SECURITY LAYER</span><span>Proposal ID <code>pp_7f31a9</code> · {timeAgo}</span></footer>
        </>}
      </main>
    </div>
  );
}
