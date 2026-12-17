(() => {
  "use strict";
  const root = document.documentElement;
  const storageKey = "payguard-dashboard-theme";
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
      button.textContent = theme === "dark" ? "Light mode" : "Dark mode";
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
  const sidebarMarkup = '<div class="pg-sidebar-brand"><img class="pg-sidebar-brand-mark" src="/assets/payguard-mark.svg" alt="PayGuard" width="36" height="36"><span><strong>PAYGUARD</strong><small>WEB3 SECURITY CHECKS</small></span></div><div class="pg-sidebar-label">WORKSPACES</div>';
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
      matrix.prepend(nav);
    }
    nav.setAttribute("aria-label", "PayGuard workspaces");
    nav.innerHTML = '<a class="module-nav-btn active" href="/dashboard" aria-current="page"><span>URL Analysis</span></a>';

    const aside = document.createElement("aside");
    aside.className = "pg-sidebar agent-sidebar";
    aside.setAttribute("aria-label", "PayGuard workspaces");
    aside.innerHTML = sidebarMarkup;
    aside.appendChild(nav);

    const links = document.createElement("nav");
    links.className = "pg-sidebar-route-links";
    links.setAttribute("aria-label", "Other PayGuard workspaces");
    links.innerHTML = '<a class="pg-sidebar-link" href="/stockshield"><span>StockShield</span></a><a class="pg-sidebar-link" href="/agent"><span>Agent</span></a>';
    aside.appendChild(links);

    const foot = document.createElement("div");
    foot.className = "pg-sidebar-foot";
    foot.innerHTML = "<strong>BASE MAINNET · 8453</strong>Checks public information only. PayGuard never signs or sends transactions.";
    aside.appendChild(foot);

    const main = document.createElement("main");
    main.className = "pg-main-column";
    main.append(intro, matrix);
    header.after(aside, main);

    const urlAnalysisFrame = shell.querySelector("#urlAnalysisPrototypeFrame");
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
    const header = shell?.querySelector(".ss-topbar");
    const main = shell?.querySelector(".ss-main");
    if (!shell || !header || !main || shell.querySelector(".pg-sidebar")) return;
    const aside = document.createElement("aside");
    aside.className = "pg-sidebar";
    aside.innerHTML = sidebarMarkup + '<nav class="pg-route-nav" aria-label="Workspaces"><a class="pg-sidebar-link" href="/dashboard"><span>URL Analysis</span></a><a class="pg-sidebar-link active" href="/stockshield" aria-current="page"><span>StockShield</span></a><a class="pg-sidebar-link" href="/agent"><span>Agent</span></a></nav><div class="pg-sidebar-foot"><strong>BASE MAINNET · 8453</strong>Read-only checks. No signing or transaction execution.</div>';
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
    if (showStock) {
      const stockFrame = main.querySelector(".pg-stockshield-frame:not(.pg-agent-frame)");
      window.requestAnimationFrame(() => stockFrame?.contentWindow?.postMessage({ type:"payguard-measure-height" }, location.origin));
    }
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
          applyTheme(event.data.theme === "dark" ? "dark" : "light");
        } else if (event.data?.type === "payguard-measure-height") {
          notify();
        }
      });
      applyTheme(readTheme());
      return;
    }
    makeDashboardShell(); makeStockShieldShell(); applyTheme(readTheme());
  };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start, { once:true });
  else start();
})();
