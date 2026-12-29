// The one site footer. Every page loads this file, so edit the footer only here.
(() => {
  const link = (href, text, external) =>
    `<li><a href="${href}"${external ? ' target="_blank" rel="noopener noreferrer"' : ""}>${text}</a></li>`;
  const column = (title, items) => `<div><h4>${title}</h4><ul>${items}</ul></div>`;

  const markup = `
    <style>
      :host { display: block; box-sizing: border-box; flex-shrink: 0; grid-column: 1 / -1; position: relative; z-index: 10; }
      * { box-sizing: border-box; margin: 0; padding: 0; }
      footer { background: #030507; border-top: 1px solid rgba(255,255,255,.08); padding: 56px 32px 40px; font-family: "Geist", ui-sans-serif, system-ui, sans-serif; text-align: left; line-height: 1.55; letter-spacing: -.011em; }
      .grid { max-width: 1200px; margin: 0 auto; display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 32px; padding-bottom: 40px; border-bottom: 1px solid rgba(255,255,255,.06); }
      h4 { color: #fff; font-size: 13.6px; font-weight: 500; letter-spacing: .08em; text-transform: uppercase; margin-bottom: 17.6px; }
      ul { list-style: none; display: flex; flex-direction: column; gap: 11.2px; color: #94a3b8; font-size: 14.4px; }
      a { color: #94a3b8; text-decoration: none; overflow-wrap: anywhere; }
      a:hover, a:focus-visible { color: #00f5d4; }
      .bottom { max-width: 1200px; margin: 28px auto 0; display: flex; flex-wrap: wrap; justify-content: space-between; gap: 12px; color: #94a3b8; font-size: 13.6px; }
      .mark { display: flex; align-items: center; gap: 9.6px; }
      @media (max-width: 760px) { footer { padding: 40px 20px 32px; } .grid { grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 28px 20px; } }
      @media (max-width: 420px) { .grid { grid-template-columns: minmax(0, 1fr); } }
    </style>
    <footer>
      <div class="grid">
        ${column("Security Platform", link("/dashboard#agent", "StockShield") + link("/agentic", "Connect an AI agent") + link("/dashboard", "Stock P&amp;L") + link("/dashboard#agent", "URL Analysis"))}
        ${column("Intelligence &amp; Docs", link("/whitepaper", "Whitepaper") + link("/docs/api-reference", "API Reference") + link("/#faq", "Frequently Asked Questions"))}
        ${column("Ecosystem", link("https://base.org", "Base Ecosystem", true) + link("/health", "System Health", true) + link("https://github.com/technea/PayGuard", "GitHub Repository", true))}
        ${column("Security Commitment", "<li>Verify Before You Trust</li><li>Your Wallet, Your Keys</li><li>You Approve Every Transaction</li>")}
      </div>
      <div class="bottom">
        <div class="mark"><img src="/assets/payguard-mark.svg" alt="" width="18" height="18"><span>&copy; 2026 PayGuard Platform. All rights reserved.</span></div>
        <span>Verify Before You Trust &bull; Base Mainnet</span>
      </div>
    </footer>`;

  class PayGuardFooter extends HTMLElement {
    connectedCallback() {
      if (!this.shadowRoot) this.attachShadow({ mode: "open" }).innerHTML = markup;
      this.fit = () => this.stretch();
      addEventListener("resize", this.fit);
      addEventListener("load", this.fit);
      this.fit();
    }
    disconnectedCallback() {
      removeEventListener("resize", this.fit);
      removeEventListener("load", this.fit);
    }
    // Span the page edge to edge even where the body has padding,
    // and start after a fixed left sidebar so it never covers the links.
    stretch() {
      if (this.parentElement !== document.body) return;
      const body = getComputedStyle(document.body);
      const side = [...document.querySelectorAll("aside")].find(el => {
        const box = el.getBoundingClientRect();
        return getComputedStyle(el).position === "fixed" && box.left <= 0 && box.right > 0 &&
          box.width < innerWidth / 2 && box.bottom >= innerHeight - 1;
      });
      const offset = side ? side.getBoundingClientRect().right : 0;
      this.style.marginLeft = this.style.marginRight = "0px";
      const box = this.getBoundingClientRect();
      this.style.marginLeft = `${offset - box.left}px`;
      this.style.marginRight = `${box.right - document.documentElement.clientWidth}px`;
      this.style.marginBottom = `-${parseFloat(body.paddingBottom)}px`;
      this.style.width = "auto";
    }
  }
  if (!customElements.get("payguard-footer")) customElements.define("payguard-footer", PayGuardFooter);
})();
