(() => {
  "use strict";
  const root = document.documentElement;
  const storageKey = "payguard-dashboard-theme";
  const icon = (name) => name === "moon"
    ? '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path d="M20.5 15.5A8.5 8.5 0 0 1 8.5 3.5 8.5 8.5 0 1 0 20.5 15.5Z"/></svg>'
    : '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M12 2v2m0 16v2M4.93 4.93l1.42 1.42m11.3 11.3 1.42 1.42M2 12h2m16 0h2M4.93 19.07l1.42-1.42m11.3-11.3 1.42-1.42"/></svg>';
  const readTheme = () => {
    try {
      const saved = localStorage.getItem(storageKey) || localStorage.getItem("payguard-theme");
      if (saved === "dark" || saved === "light") return saved;
    } catch {}
    return window.matchMedia?.("(prefers-color-scheme: dark)").matches ? "dark" : "light";
  };
  const applyTheme = (theme) => {
    root.dataset.theme = theme;
    try { localStorage.setItem(storageKey, theme); localStorage.setItem("payguard-theme", theme); } catch {}
    const themeColor = document.querySelector('meta[name="theme-color"]');
    if (themeColor) themeColor.setAttribute("content", theme === "dark" ? "#121214" : "#ffffff");
    document.querySelectorAll(".pg-theme-toggle").forEach((button) => {
      button.innerHTML = icon(theme === "dark" ? "sun" : "moon") + '<span>' + (theme === "dark" ? "Light mode" : "Dark mode") + '</span>';
      button.setAttribute("aria-label", theme === "dark" ? "Switch to light mode" : "Switch to dark mode");
      button.setAttribute("aria-pressed", String(theme === "dark"));
    });
    document.querySelectorAll(".pg-stockshield-frame").forEach((frame) => {
      if (frame.contentWindow) frame.contentWindow.postMessage({ type: "payguard-theme", theme }, location.origin);
    });
  };
  const addThemeButton = (host) => {
    if (!host || host.querySelector(".pg-theme-toggle")) return;
    const button = document.createElement("button");
    button.type = "button"; button.className = "pg-theme-toggle";
    button.addEventListener("click", () => applyTheme(root.dataset.theme === "dark" ? "light" : "dark"));
    host.appendChild(button);
  };
  const navSvg = {
    url: '<svg class="pg-nav-icon" viewBox="0 0 32 32" fill="none" aria-hidden="true"><rect x="4" y="5" width="24" height="22" rx="5" stroke="currentColor" stroke-width="1.8"/><path d="M4 11h24" stroke="currentColor" stroke-width="1.8"/><circle cx="8" cy="8" r="1" fill="currentColor"/><circle cx="11" cy="8" r="1" fill="currentColor"/><path d="m10 21 4-4 3 3 5-6" stroke="#20A6B7" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/><path d="M19 14h3v3" stroke="#20A6B7" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>',
    token: '<svg class="pg-nav-icon" viewBox="0 0 32 32" fill="none" aria-hidden="true"><path d="M16 3.5 27 8v8.2c0 6.1-4.3 10.2-11 12.3C9.3 26.4 5 22.3 5 16.2V8l11-4.5Z" fill="rgba(28,157,125,.12)" stroke="#159A78" stroke-width="1.9" stroke-linejoin="round"/><path d="M9.5 19.5v-5.2m5 5.2V10m5 9.5v-7m4 7V9.5" stroke="#159A78" stroke-width="2.2" stroke-linecap="round"/><path d="m8.5 12.5 5-3 5 1.5 5-4" stroke="#159A78" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>',
    stockshield: '<svg class="pg-nav-icon" viewBox="0 0 32 32" fill="none" aria-hidden="true"><path d="M16 3.5 27 8v8.2c0 6.1-4.3 10.2-11 12.3C9.3 26.4 5 22.3 5 16.2V8l11-4.5Z" fill="rgba(28,157,125,.12)" stroke="#159A78" stroke-width="1.9" stroke-linejoin="round"/><path d="M9.5 19.5v-5.2m5 5.2V10m5 9.5v-7m4 7V9.5" stroke="#159A78" stroke-width="2.2" stroke-linecap="round"/><path d="m8.5 12.5 5-3 5 1.5 5-4" stroke="#159A78" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>',
    overview: '<svg class="pg-nav-icon" viewBox="0 0 32 32" fill="none" aria-hidden="true"><rect x="6" y="7" width="20" height="17" rx="5" fill="rgba(92,116,210,.12)" stroke="#6479C9" stroke-width="1.8"/><path d="M16 3.5v3M12 14h.01M20 14h.01M12 19h8" stroke="#6479C9" stroke-width="2" stroke-linecap="round"/><path d="M3.5 14h2.3M26.2 14h2.3M11 24v3m10-3v3" stroke="#6479C9" stroke-width="1.8" stroke-linecap="round"/><circle cx="16" cy="14" r="1.3" fill="#6479C9"/></svg>',
    agent: '<svg class="pg-nav-icon" viewBox="0 0 32 32" fill="none" aria-hidden="true"><rect x="6" y="7" width="20" height="17" rx="5" fill="rgba(92,116,210,.12)" stroke="#6479C9" stroke-width="1.8"/><path d="M16 3.5v3M12 14h.01M20 14h.01M12 19h8" stroke="#6479C9" stroke-width="2" stroke-linecap="round"/><path d="M3.5 14h2.3M26.2 14h2.3M11 24v3m10-3v3" stroke="#6479C9" stroke-width="1.8" stroke-linecap="round"/><circle cx="16" cy="14" r="1.3" fill="#6479C9"/></svg>',
    address: '<svg class="pg-nav-icon" viewBox="0 0 32 32" fill="none" aria-hidden="true"><path d="M16 28s9-8.1 9-15a9 9 0 1 0-18 0c0 6.9 9 15 9 15Z" stroke="currentColor" stroke-width="1.8"/><circle cx="16" cy="13" r="3" stroke="currentColor" stroke-width="1.8"/></svg>',
    calldata: '<svg class="pg-nav-icon" viewBox="0 0 32 32" fill="none" aria-hidden="true"><path d="M10 5H7a2 2 0 0 0-2 2v18a2 2 0 0 0 2 2h18a2 2 0 0 0 2-2v-3" stroke="currentColor" stroke-width="1.8"/><path d="M14 5h13v13H14z" stroke="currentColor" stroke-width="1.8"/><path d="m17 14 3-3 3 3m-3-3v7" stroke="#6479C9" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>',
    calculator: '<svg class="pg-nav-icon" viewBox="0 0 32 32" fill="none" aria-hidden="true"><rect x="7" y="4" width="18" height="24" rx="3" stroke="currentColor" stroke-width="1.8"/><path d="M11 9h10v5H11zM11 19h2m5 0h2m-9 4h2m5 0h2" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>'
  };
  const sidebarMarkup = '<div class="pg-sidebar-brand"><img class="pg-sidebar-brand-mark" src="/assets/payguard-mark.svg" alt="PayGuard" width="36" height="36"><span><strong>PAYGUARD</strong><small>WEB3 SECURITY CHECKS</small></span></div><div class="pg-sidebar-label">URL AND STOCK SECURITY</div>';
  const makeDashboardShell = () => {
    const shell = document.querySelector(".workspace-shell");
    const header = shell?.querySelector(".brand-header");
    const intro = shell?.querySelector(".workspace-intro");
    const matrix = shell?.querySelector(".control-matrix");
    if (!shell || !header || !intro || !matrix || shell.querySelector(".pg-sidebar")) return;
    let nav = matrix.querySelector(".module-nav-bar");
    if (!nav) {
      nav = document.createElement("nav");
      nav.className = "module-nav-bar";
      nav.setAttribute("aria-label", "Choose a security module");
      nav.innerHTML = '<button type="button" class="module-nav-btn active" id="tabUrl" aria-pressed="true">' + navSvg.url + '<span>URL Analysis</span></button>';
      matrix.prepend(nav);
    }
    const aside = document.createElement("aside");
    aside.className = "pg-sidebar agent-sidebar"; aside.setAttribute("aria-label", "Security modules"); aside.innerHTML = sidebarMarkup;
    nav.querySelectorAll('.module-nav-btn').forEach((button) => { if (button.id !== 'tabUrl') button.remove(); });
    const urlTab = nav.querySelector('#tabUrl');
    if (urlTab) urlTab.querySelector('span').textContent = 'URL Analysis';
    aside.appendChild(nav);
    const links = document.createElement("div");
    links.className = "pg-sidebar-route-links";
    links.setAttribute("aria-label", "PayGuard workspaces");
    links.innerHTML = '<div class="pg-stockshield-group"><button class="pg-sidebar-link pg-stockshield-tab" type="button" aria-controls="pg-stockshield-view" aria-pressed="false">' + navSvg.stockshield + '<span>StockShield</span></button><button class="pg-sidebar-link pg-agent-tab pg-sidebar-sub-link" type="button" aria-controls="pg-agent-view" aria-pressed="false">' + navSvg.overview + '<span>Agent</span></button></div>';
    aside.appendChild(links);
    const foot = document.createElement("div");
    foot.className = "pg-sidebar-foot";
    foot.innerHTML = "<strong>BASE MAINNET · 8453</strong>Checks public information only. PayGuard never signs or sends transactions.<small class="pg-icon-credit">Icons: <a href="https://www.flaticon.com/free-icon/stock-market_3012945" target="_blank" rel="noopener">Magnific</a>, <a href="https://www.flaticon.com/free-icon/robot-ai_16194399" target="_blank" rel="noopener">toempong</a> &amp; <a href="https://www.flaticon.com/free-icon/security-shield_10381523" target="_blank" rel="noopener">BizzBox</a> from Flaticon.</small>";
    aside.appendChild(foot);
    const main = document.createElement("main"); main.className = "pg-main-column"; main.append(intro, matrix);
    const stockView = document.createElement("section");
    stockView.className = "pg-stockshield-view"; stockView.id = "pg-stockshield-view"; stockView.hidden = true;
    stockView.setAttribute("aria-label", "StockShield workspace");
    const frame = document.createElement("iframe");
    frame.className = "pg-stockshield-frame"; frame.title = "StockShield tokenized-stock security workspace";
    frame.src = "/stockshield?embed=1"; frame.loading = "lazy";
    frame.setAttribute("allow", "clipboard-write");
    stockView.appendChild(frame); main.appendChild(stockView);
    const agentView = document.createElement("section");
    agentView.className = "pg-stockshield-view"; agentView.id = "pg-agent-view"; agentView.hidden = true;
    agentView.setAttribute("aria-label", "StockShield AI Agent workspace");
    const agentFrame = document.createElement("iframe");
    agentFrame.className = "pg-stockshield-frame pg-agent-frame"; agentFrame.title = "StockShield AI Agent security workspace";
    agentFrame.src = "/assets/stockshield-agent.html?embed=1"; agentFrame.loading = "lazy";
    agentFrame.setAttribute("allow", "clipboard-write");
    agentView.appendChild(agentFrame); main.appendChild(agentView);
    header.after(aside, main);
    const stockTab = links.querySelector(".pg-stockshield-tab");
    const agentTab = links.querySelector(".pg-agent-tab");
    stockTab?.addEventListener("click", () => { if (location.hash !== "#stockshield") location.hash = "stockshield"; showWorkspaceView("stockshield"); });
    agentTab?.addEventListener("click", () => { if (location.hash !== "#agent") location.hash = "agent"; showWorkspaceView("agent"); });
    nav.querySelectorAll(".module-nav-btn").forEach((button) => {
      button.addEventListener("click", () => {
        if (location.hash === "#stockshield" || location.hash === "#agent") history.replaceState(null, "", location.pathname + location.search + "#" + button.id);
        showWorkspaceView(null);
      });
    });
    const urlAnalysisFrame = shell.querySelector("#urlAnalysisPrototypeFrame");
    if (urlAnalysisFrame) {
      urlAnalysisFrame.setAttribute("scrolling", "no");
      urlAnalysisFrame.style.minHeight = "0";
      urlAnalysisFrame.style.overflow = "hidden";
    }
    window.addEventListener("message", (event) => {
      if (event.origin !== location.origin) return;
      if (urlAnalysisFrame && event.source === urlAnalysisFrame.contentWindow &&
          event.data?.type === "payguard-url-analysis-height") {
        const height = Number(event.data.height);
        if (Number.isFinite(height) && height > 0) {
          urlAnalysisFrame.style.height = Math.max(700, Math.min(18000, Math.ceil(height + 8))) + "px";
        }
        return;
      }
      if (event.source !== frame.contentWindow && event.source !== agentFrame.contentWindow) return;
      if (event.data?.type === "payguard-stockshield-height" && Number.isFinite(event.data.height)) {
        const sourceFrame = event.source === agentFrame.contentWindow ? agentFrame : frame;
        sourceFrame.style.height = Math.max(900, Math.min(6000, event.data.height)) + "px";
      }
    });
    addThemeButton(header.querySelector(".telemetry-bar"));
    nav.setAttribute("aria-label", "Choose a security module");
    activateModuleFromHash();
  };
  const makeStockShieldShell = () => {
    const shell = document.querySelector(".ss-shell");
    const header = shell?.querySelector(".ss-topbar");
    const main = shell?.querySelector(".ss-main");
    if (!shell || !header || !main || shell.querySelector(".pg-sidebar")) return;
    const aside = document.createElement("aside");
    aside.className = "pg-sidebar";
    aside.innerHTML = sidebarMarkup + '<nav class="pg-route-nav" aria-label="Workspaces"><a class="pg-sidebar-link" href="/dashboard#tabUrl">' + navSvg.url + '<span>URL Analysis</span></a><a class="pg-sidebar-link active" href="/stockshield" aria-current="page">' + navSvg.stockshield + '<span>Stock Market</span></a></nav><div class="pg-sidebar-foot"><strong>BASE MAINNET · 8453</strong>Read-only checks. No signing or transaction execution.</div>';
    shell.insertBefore(aside, header);
    addThemeButton(header.querySelector(".ss-topnav"));
  };
  const showWorkspaceView = (viewName) => {
    const main = document.querySelector(".pg-main-column");
    const intro = main?.querySelector(".workspace-intro");
    const matrix = main?.querySelector(".control-matrix");
    const stockView = main?.querySelector("#pg-stockshield-view");
    const agentView = main?.querySelector("#pg-agent-view");
    const tab = document.querySelector(".pg-stockshield-tab");
    const agentTab = document.querySelector(".pg-agent-tab");
    if (!main || !intro || !matrix || !stockView || !agentView) return;
    const showStock = viewName === "stockshield";
    const showAgent = viewName === "agent";
    intro.hidden = showStock || showAgent; matrix.hidden = showStock || showAgent;
    stockView.hidden = !showStock; agentView.hidden = !showAgent;
    tab?.classList.toggle("active", showStock); tab?.setAttribute("aria-pressed", String(showStock));
    agentTab?.classList.toggle("active", showAgent); agentTab?.setAttribute("aria-pressed", String(showAgent));
    document.querySelectorAll(".pg-sidebar .module-nav-btn").forEach((button) => {
      button.classList.toggle("active", !showStock && !showAgent && button.id === "tabUrl");
      button.setAttribute("aria-pressed", String(!showStock && !showAgent));
    });
  };
  const activateModuleFromHash = () => {
    const id = location.hash.slice(1);
    if (id === "stockshield" || id === "agent") { showWorkspaceView(id); return; }
    showWorkspaceView(null);
    const map = { tabUrl:"url" };
    if (map[id] && typeof window.selectModule === "function") window.selectModule(map[id]);
  };
  const start = () => {
    if (new URLSearchParams(location.search).get("embed") === "1") {
      root.dataset.embed = "true";
      const notify = () => parent.postMessage({ type:"payguard-stockshield-height", height:document.documentElement.scrollHeight }, location.origin);
      if (document.readyState === "complete") notify();
      window.addEventListener("load", notify);
      if ("ResizeObserver" in window) new ResizeObserver(notify).observe(document.body);
      window.addEventListener("message", (event) => {
        if (event.origin === location.origin && event.data?.type === "payguard-theme") {
          applyTheme(event.data.theme === "dark" ? "dark" : "light");
        }
      });
      applyTheme(readTheme());
      return;
    }
    makeDashboardShell(); makeStockShieldShell(); applyTheme(readTheme());
  };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start, { once:true });
  else start();
  window.addEventListener("hashchange", activateModuleFromHash);
  window.addEventListener("load", activateModuleFromHash, { once:true });
})();
