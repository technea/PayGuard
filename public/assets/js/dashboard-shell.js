(() => {
  "use strict";
  const root = document.documentElement;
  const readTheme = () => {
    try {
      const saved = localStorage.getItem("payguard-theme");
      if (saved === "dark" || saved === "light") return saved;
    } catch {}
    return "light";
  };
  const paintTheme = (theme) => {
    root.dataset.theme = theme;
    root.classList.toggle("dark", theme === "dark");
    const themeColor = document.querySelector('meta[name="theme-color"]');
    if (themeColor) themeColor.setAttribute("content", theme === "dark" ? "#121214" : "#ffffff");
    document.querySelectorAll(".pg-theme-toggle").forEach((button) => {
      const icon = theme === "dark"
        ? '<svg class="pg-theme-icon pg-theme-icon-moon" viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" focusable="false"><path d="M20.5 14.2A8.5 8.5 0 0 1 9.8 3.5 8.5 8.5 0 1 0 20.5 14.2Z"></path></svg>'
        : '<svg class="pg-theme-icon pg-theme-icon-sun" viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" focusable="false"><circle cx="12" cy="12" r="4"></circle><path d="M12 2v2m0 16v2M4.93 4.93l1.42 1.42m11.3 11.3 1.42 1.42M2 12h2m16 0h2M4.93 19.07l1.42-1.42m11.3-11.3 1.42-1.42"></path></svg>';
      button.innerHTML = icon;
      button.setAttribute("aria-label", "Switch to " + (theme === "dark" ? "light" : "dark") + " mode");
      button.setAttribute("aria-pressed", String(theme === "dark"));
      button.setAttribute("title", "Switch to " + (theme === "dark" ? "light" : "dark") + " mode");
    });
  };
  const applyTheme = (theme) => {
    paintTheme(theme);
    try { localStorage.setItem("payguard-theme", theme); } catch {}
    document.querySelectorAll(".pg-stockshield-frame, #urlAnalysisPrototypeFrame").forEach((frame) => {
      if (frame.contentWindow) frame.contentWindow.postMessage({ type: "payguard-theme", theme }, location.origin);
    });
  };
  const sidebarMarkup = '<div class="pg-sidebar-brand"><img class="pg-sidebar-brand-mark" src="/assets/payguard-mark.svg" alt="PayGuard" width="36" height="36"><span><strong>PAYGUARD</strong><small>WEB3 SECURITY CHECKS</small></span></div><div class="pg-sidebar-label">WORKSPACES</div>';
  const workspaceLinks = [
    ["/dashboard", "URL Analysis", '<a class="pg-sidebar-link pg-workspace-link" href="/dashboard"><span>URL Analysis</span></a>'],
    ["/stockshield", "StockShield", '<a class="pg-sidebar-link pg-workspace-link" href="/stockshield"><span>StockShield</span></a>'],
    ["/stock-url-analysis", "Stock URL Analysis", '<a class="pg-sidebar-link pg-workspace-link" href="/stock-url-analysis"><span>Stock URL Analysis</span></a>'],
    ["/agent", "Agent", '<a class="pg-sidebar-link pg-workspace-link" href="/agent"><span>Agent</span></a>'],
    ["/stock-pnl", "Stock P&L", '<a class="pg-sidebar-link pg-workspace-link" href="/stock-pnl"><span>Stock P&amp;L</span></a>']
  ];
  const createWorkspaceSidebar = (activePath) => {
    const aside = document.createElement("aside");
    aside.className = "pg-sidebar agent-sidebar";
    aside.classList.add("pg-workspace-sidebar");
    aside.setAttribute("aria-label", "PayGuard workspaces");
    const links = workspaceLinks.map(([href, label, markup]) => {
      if (href !== activePath) return markup;
      return markup
        .replace('pg-sidebar-link pg-workspace-link', 'pg-sidebar-link pg-workspace-link active')
        .replace('<a ', '<a aria-current="page" ');
    }).join("");
    aside.innerHTML = sidebarMarkup +
      '<nav class="pg-sidebar-route-links pg-workspace-nav" aria-label="Workspaces">' + links + '</nav>' +
      '<div class="pg-sidebar-foot"><strong>BASE MAINNET · 8453</strong>Read-only security checks. No signing or transaction execution.</div>';
    return aside;
  };
  const addThemeButton = (host) => {
    if (!host) return;
    let button = host.querySelector(".pg-theme-toggle");
    if (!button) {
      button = document.createElement("button");
      button.type = "button";
      button.className = "pg-theme-toggle";
      host.appendChild(button);
    }
    if (button.dataset.themeToggleBound === "true") return;
    button.addEventListener("click", () => applyTheme(root.dataset.theme === "dark" ? "light" : "dark"));
    button.dataset.themeToggleBound = "true";
  };
  const makeDashboardShell = () => {
    const shell = document.querySelector(".workspace-shell");
    const header = shell?.querySelector(".brand-header");
    const intro = shell?.querySelector(".workspace-intro");
    const matrix = shell?.querySelector(".control-matrix");
    if (!shell || !header || !intro || !matrix) return;
    // Support both the server-rendered dashboard shell and legacy pages that
    // still need their navigation and main-column wrappers mounted at runtime.
    matrix.querySelectorAll(".module-nav-bar").forEach((nav) => nav.remove());
    let aside = shell.querySelector(":scope > .pg-sidebar");
    let main = shell.querySelector(":scope > .pg-main-column");
    if (!aside) {
      aside = createWorkspaceSidebar("/dashboard");
      header.after(aside);
    }
    if (!main) {
      main = document.createElement("main");
      main.className = "pg-main-column";
      main.append(intro, matrix);
      aside.after(main);
    } else {
      if (intro.parentElement !== main) main.prepend(intro);
      if (matrix.parentElement !== main) main.append(matrix);
    }
    const urlAnalysisFrame = shell.querySelector("#urlAnalysisPrototypeFrame");
    urlAnalysisFrame?.addEventListener("load", () => {
      const theme = root.dataset.theme === "dark" ? "dark" : "light";
      urlAnalysisFrame.contentWindow?.postMessage({ type: "payguard-theme", theme }, location.origin);
    });
    if (urlAnalysisFrame) {
      urlAnalysisFrame.setAttribute("scrolling", "no");
      urlAnalysisFrame.style.minHeight = "0";
      urlAnalysisFrame.style.overflow = "hidden";
    }
    window.addEventListener("message", (event) => {
      if (event.origin !== location.origin || !urlAnalysisFrame ||
          event.source !== urlAnalysisFrame.contentWindow ||
          event.data?.type !== "payguard-url-analysis-height") return;
      const height = Number(event.data.height);
      if (Number.isFinite(height) && height > 0) {
        urlAnalysisFrame.style.height = Math.max(700, Math.min(18000, Math.ceil(height + 8))) + "px";
      }
    });
    addThemeButton(header.querySelector(".telemetry-bar"));
  };
  const makeStockShieldShell = () => {
    const shell = document.querySelector(".ss-shell");
    const main = shell?.querySelector(".ss-main");
    if (!shell || !main) return;
    document.body.classList.add("pg-stockshield-workspace");
    if (shell.querySelector(".pg-workspace-sidebar")) return;
    // The current StockShield template has no legacy .ss-topbar. Mount the
    // shared five-workspace menu directly before the main content.
    const aside = createWorkspaceSidebar("/stockshield");
    shell.insertBefore(aside, main);
    const topNav = shell.querySelector(".ss-topbar .ss-topnav");
    topNav?.querySelectorAll("a").forEach((link) => link.remove());
    addThemeButton(topNav);
  };
  const makeStockUrlAnalysisShell = () => {
    const layout = document.querySelector(".app > .layout");
    const rail = layout?.querySelector(":scope > .rail");
    const workspace = layout?.querySelector(":scope > .workspace");
    if (!layout || !rail || !workspace || layout.querySelector(".pg-sidebar")) return;
    layout.classList.add("pg-stock-url-layout");
    rail.replaceWith(createWorkspaceSidebar("/stock-url-analysis"));
  };
  const makeAgentShell = () => {
    const route = location.pathname.replace(/\/+$/, "") || "/";
    if (route !== "/agent") return;
    const workspaceShell = document.querySelector("body > .workspace-shell");
    if (workspaceShell) {
      document.body.classList.add("pg-agent-workspace");
      const existing = workspaceShell.querySelector(":scope > .pg-sidebar");
      if (existing) existing.replaceWith(createWorkspaceSidebar("/agent"));
      else workspaceShell.prepend(createWorkspaceSidebar("/agent"));
      addThemeButton(workspaceShell.querySelector(".telemetry-bar"));
      return;
    }
    const topbar = document.querySelector("body > .topbar");
    const page = document.querySelector("body > .page-wrap");
    if (!topbar || !page) return;
    document.body.classList.add("pg-agent-workspace");
    topbar.querySelector(".workspace-nav")?.remove();
    const existing = document.querySelector("body > .pg-sidebar");
    if (existing) existing.replaceWith(createWorkspaceSidebar("/agent"));
    else topbar.after(createWorkspaceSidebar("/agent"));
  };
  const makeStockPnlShell = () => {
    const route = location.pathname.replace(/\/+$/, "") || "/";
    if (route !== "/stock-pnl") return;
    const topbar = document.querySelector("body > .topbar");
    const page = document.querySelector("body > .page-wrap");
    if (!topbar || !page) return;
    document.body.classList.add("pg-agent-workspace");
    const existing = document.querySelector("body > .pg-sidebar");
    if (existing) existing.replaceWith(createWorkspaceSidebar("/stock-pnl"));
    else topbar.after(createWorkspaceSidebar("/stock-pnl"));
    const sidebar = document.querySelector("body > .pg-sidebar");
    const foot = sidebar?.querySelector(".pg-sidebar-foot");
    if (foot) foot.innerHTML = "<strong>BASE MAINNET · 8453</strong>Wallet stays non-custodial. Each transaction requires your approval.";
    addThemeButton(topbar.querySelector(".top-actions"));
  };
  const makeCalculatorShell = () => {
    const app = document.querySelector(".calc-app");
    const main = app?.querySelector(":scope > .calc-main");
    if (!app || !main || app.querySelector(":scope > .pg-workspace-sidebar")) return;
    const existing = app.querySelector(":scope > .calc-sidebar");
    const sidebar = createWorkspaceSidebar("/calculators");
    sidebar.classList.add("calc-sidebar");
    if (existing) existing.replaceWith(sidebar);
    else app.insertBefore(sidebar, main);
  };
  const start = () => {
    if (new URLSearchParams(location.search).get("embed") === "1") {
      root.dataset.embed = "true";
      let lastReportedHeight = 0;
      let heightUpdateQueued = false;
      const measureHeight = () => {
        const rootElement = document.documentElement;
        const bodyElement = document.body;
        const mainElement = document.querySelector(".ss-main");
        return Math.ceil(Math.max(
          rootElement?.scrollHeight || 0,
          bodyElement?.scrollHeight || 0,
          mainElement?.scrollHeight || 0
        ));
      };
      const notify = () => {
        if (heightUpdateQueued) return;
        heightUpdateQueued = true;
        window.requestAnimationFrame(() => {
          heightUpdateQueued = false;
          const height = measureHeight();
          if (height > 0 && Math.abs(height - lastReportedHeight) > 1) {
            lastReportedHeight = height;
            parent.postMessage({ type:"payguard-stockshield-height", height }, location.origin);
          }
        });
      };
      if (document.readyState === "complete") notify();
      window.addEventListener("load", notify, { once:true });
      window.addEventListener("resize", notify);
      if ("ResizeObserver" in window) {
        const heightObserver = new ResizeObserver(notify);
        [document.documentElement, document.body, document.querySelector(".ss-main")]
          .filter(Boolean)
          .forEach((element) => heightObserver.observe(element));
      }
      document.fonts?.ready?.then(notify);
      window.addEventListener("message", (event) => {
        if (event.origin !== location.origin) return;
        if (event.data?.type === "payguard-theme") {
          // Embedded pages mirror the root theme; they never persist or own it.
          paintTheme(event.data.theme === "dark" ? "dark" : "light");
        } else if (event.data?.type === "payguard-measure-height") {
          notify();
        }
      });
      paintTheme(readTheme());
      return;
    }
    makeDashboardShell(); makeStockShieldShell(); makeStockUrlAnalysisShell(); makeAgentShell(); makeStockPnlShell(); makeCalculatorShell(); applyTheme(readTheme());
  };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start, { once:true });
  else start();
})();
