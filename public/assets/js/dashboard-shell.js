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
  const sidebarMarkup = '<div class="pg-sidebar-brand"><img class="pg-sidebar-brand-mark" src="/assets/payguard-mark.svg?v=base-blue-20261219" alt="PayGuard" width="36" height="36"><span><strong>PAYGUARD</strong><small>WEB3 SECURITY CHECKS</small></span><div class="pg-sidebar-brand-actions"></div></div><div class="pg-sidebar-label">WORKSPACES</div>';
  const sidebarBrandSubtitles = Object.freeze({
    "/dashboard": "PHISHING & URL INTELLIGENCE",
    "/stock-url-analysis": "ISSUER DOMAIN VERIFICATION"
  });
  const applySidebarBrandSubtitle = (sidebar, activePath) => {
    const subtitle = sidebarBrandSubtitles[activePath];
    const label = sidebar?.querySelector(".pg-sidebar-brand small");
    if (subtitle && label) label.textContent = subtitle;
  };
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
    applySidebarBrandSubtitle(aside, activePath);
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
  const addMobileWorkspaceSwitcher = (sidebar) => {
    if (!sidebar || sidebar.querySelector(".pg-mobile-workspace-switcher")) return;
    const activePath = location.pathname.replace(/\/+$/, "") || "/";
    const active = workspaceLinks.find(([href]) => href === activePath) || workspaceLinks[0];
    const links = workspaceLinks.map(([href, , markup]) => {
      let item = markup.replace("pg-sidebar-link pg-workspace-link", "pg-sidebar-link pg-mobile-workspace-link");
      if (href === active[0]) item = item.replace("<a ", '<a aria-current="page" ');
      return item;
    }).join("");
    const selector = document.createElement("details");
    selector.className = "pg-mobile-workspace-switcher";
    selector.innerHTML = '<summary aria-label="Switch workspace"><strong>' + active[1].replace("&", "&amp;") + '</strong><span class="pg-mobile-workspace-chevron" aria-hidden="true"></span></summary><nav class="pg-mobile-workspace-menu" aria-label="Choose workspace">' + links + '</nav>';
    sidebar.appendChild(selector);
  };
  const addSidebarThemeButton = (sidebar) => {
    addMobileWorkspaceSwitcher(sidebar);
    const brand = sidebar?.querySelector(".pg-sidebar-brand");
    if (!brand) return;
    let actions = brand.querySelector(".pg-sidebar-brand-actions");
    if (!actions) {
      actions = document.createElement("div");
      actions.className = "pg-sidebar-brand-actions";
      brand.appendChild(actions);
    }
    if (!actions.querySelector(".pg-back-home-link")) {
      const homeLink = document.createElement("a");
      homeLink.className = "pg-back-home-link";
      homeLink.href = "/";
      homeLink.setAttribute("aria-label", "Back to home");
      homeLink.setAttribute("title", "Back to home");
      homeLink.innerHTML = '<svg class="pg-home-icon" viewBox="0 0 24 24" width="16" height="16" aria-hidden="true" focusable="false"><path d="M15 18l-6-6 6-6"></path></svg><span class="pg-home-label">Home</span>';
      actions.prepend(homeLink);
    }
    addThemeButton(actions);
    actions.querySelector(".pg-theme-toggle")?.classList.add("pg-sidebar-theme-toggle");
  };
  const makeDashboardShell = () => {
    const shell = document.querySelector(".workspace-shell");
    const header = shell?.querySelector(".brand-header");
    const intro = shell?.querySelector(".workspace-intro");
    const matrix = shell?.querySelector(".control-matrix");
    if (!shell || !header || !intro || !matrix) return;
    document.body.classList.add("pg-unified-workspace");
    // Support both the server-rendered dashboard shell and legacy pages that
    // still need their navigation and main-column wrappers mounted at runtime.
    matrix.querySelectorAll(".module-nav-bar").forEach((nav) => nav.remove());
    let aside = shell.querySelector(":scope > .pg-sidebar");
    let main = shell.querySelector(":scope > .pg-main-column");
    if (!aside) {
      aside = createWorkspaceSidebar("/dashboard");
      header.after(aside);
    }
    applySidebarBrandSubtitle(aside, "/dashboard");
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
    addSidebarThemeButton(aside);
  };
  const makeStockShieldShell = () => {
    const shell = document.querySelector(".ss-shell");
    const main = shell?.querySelector(".ss-main");
    if (!shell || !main) return;
    document.body.classList.add("pg-unified-workspace", "pg-stockshield-workspace");
    let aside = shell.querySelector(".pg-workspace-sidebar");
    if (!aside) {
      // The StockShield section uses the same workspace menu as every other route.
      aside = createWorkspaceSidebar("/stockshield");
      shell.insertBefore(aside, main);
    }
    const topNav = shell.querySelector(".ss-topbar .ss-topnav");
    topNav?.querySelectorAll("a").forEach((link) => link.remove());
    addSidebarThemeButton(aside);
  };
  const makeStockUrlAnalysisShell = () => {
    const layout = document.querySelector(".app > .layout");
    const rail = layout?.querySelector(":scope > .rail");
    const workspace = layout?.querySelector(":scope > .workspace");
    if (!layout || !workspace) return;
    document.body.classList.add("pg-unified-workspace");
    layout.classList.add("pg-stock-url-layout");
    let sidebar = layout.querySelector(":scope > .pg-workspace-sidebar");
    if (!sidebar && rail) {
      sidebar = createWorkspaceSidebar("/stock-url-analysis");
      rail.replaceWith(sidebar);
    }
    applySidebarBrandSubtitle(sidebar, "/stock-url-analysis");
    addSidebarThemeButton(sidebar);
  };
  const makeAgentShell = () => {
    const route = location.pathname.replace(/\/+$/, "") || "/";
    if (route !== "/agent") return;
    const workspaceShell = document.querySelector("body > .workspace-shell");
    if (workspaceShell) {
      document.body.classList.add("pg-unified-workspace", "pg-agent-workspace");
      let sidebar = workspaceShell.querySelector(":scope > .pg-sidebar");
      if (sidebar) sidebar.replaceWith(createWorkspaceSidebar("/agent"));
      else {
        sidebar = createWorkspaceSidebar("/agent");
        workspaceShell.prepend(sidebar);
      }
      addSidebarThemeButton(sidebar);
      return;
    }
    const topbar = document.querySelector("body > .topbar");
    const page = document.querySelector("body > .page-wrap");
    if (!topbar || !page) return;
    document.body.classList.add("pg-unified-workspace", "pg-agent-workspace");
    topbar.querySelector(".workspace-nav")?.remove();
    let sidebar = document.querySelector("body > .pg-sidebar");
    if (sidebar) sidebar.replaceWith(createWorkspaceSidebar("/agent"));
    else {
      sidebar = createWorkspaceSidebar("/agent");
      topbar.after(sidebar);
    }
    addSidebarThemeButton(sidebar);
  };
  const makeStockPnlShell = () => {
    const route = location.pathname.replace(/\/+$/, "") || "/";
    if (route !== "/stock-pnl") return;
    const topbar = document.querySelector("body > .topbar");
    const page = document.querySelector("body > .page-wrap");
    if (!topbar || !page) return;
    document.body.classList.add("pg-unified-workspace", "pg-agent-workspace");
    let sidebar = document.querySelector("body > .pg-sidebar");
    if (sidebar) sidebar.replaceWith(createWorkspaceSidebar("/stock-pnl"));
    else {
      sidebar = createWorkspaceSidebar("/stock-pnl");
      topbar.after(sidebar);
    }
    const foot = sidebar.querySelector(".pg-sidebar-foot");
    if (foot) foot.innerHTML = "<strong>BASE MAINNET · 8453</strong>Wallet stays non-custodial. Each transaction requires your approval.";
    addSidebarThemeButton(sidebar);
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
