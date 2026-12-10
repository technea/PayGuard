(() => {
  "use strict";
  const root = document.documentElement;
  const storageKey = "payguard-dashboard-theme";
  const icon = (name) => name === "moon"
    ? '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path d="M20.5 15.5A8.5 8.5 0 0 1 8.5 3.5 8.5 8.5 0 1 0 20.5 15.5Z"/></svg>'
    : '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M12 2v2m0 16v2M4.93 4.93l1.42 1.42m11.3 11.3 1.42 1.42M2 12h2m16 0h2M4.93 19.07l1.42-1.42m11.3-11.3 1.42-1.42"/></svg>';
  const readTheme = () => {
    try { return localStorage.getItem(storageKey) === "dark" ? "dark" : "light"; }
    catch { return "light"; }
  };
  const applyTheme = (theme) => {
    root.dataset.theme = theme;
    try { localStorage.setItem(storageKey, theme); } catch {}
    const button = document.querySelector(".pg-theme-toggle");
    if (button) {
      button.innerHTML = icon(theme === "dark" ? "sun" : "moon") + '<span>' + (theme === "dark" ? "Light mode" : "Dark mode") + '</span>';
      button.setAttribute("aria-label", theme === "dark" ? "Switch to light mode" : "Switch to dark mode");
      button.setAttribute("aria-pressed", String(theme === "dark"));
    }
  };
  const makeShell = () => {
    const shell = document.querySelector(".workspace-shell");
    const header = shell?.querySelector(".brand-header");
    const intro = shell?.querySelector(".workspace-intro");
    const matrix = shell?.querySelector(".control-matrix");
    if (!shell || !header || !intro || !matrix) return;
    const nav = matrix.querySelector(".module-nav-bar");
    if (!nav || shell.querySelector(".pg-sidebar")) return;
    const aside = document.createElement("aside");
    aside.className = "pg-sidebar";
    aside.setAttribute("aria-label", "Security modules");
    aside.innerHTML = '<div class="pg-sidebar-brand"><span class="pg-sidebar-brand-mark">P</span><span><strong>PAYGUARD</strong><small>SECURITY WORKSPACE</small></span></div><div class="pg-sidebar-label">SECURITY MODULES</div>';
    aside.appendChild(nav);
    const stock = document.createElement("a");
    stock.className = "pg-sidebar-link";
    stock.href = "/stockshield";
    stock.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10Z"/><path d="m9 12 2 2 4-4"/></svg><span>StockShield</span>';
    aside.appendChild(stock);
    const foot = document.createElement("div");
    foot.className = "pg-sidebar-foot";
    foot.innerHTML = "<strong>BASE MAINNET · 8453</strong>Read-only security intelligence. No signing or transaction execution.";
    aside.appendChild(foot);
    const main = document.createElement("main");
    main.className = "pg-main-column";
    main.append(intro, matrix);
    header.after(aside, main);
    const themeButton = document.createElement("button");
    themeButton.type = "button";
    themeButton.className = "pg-theme-toggle";
    themeButton.addEventListener("click", () => applyTheme(root.dataset.theme === "dark" ? "light" : "dark"));
    header.querySelector(".telemetry-bar")?.appendChild(themeButton);
    applyTheme(readTheme());
    nav.setAttribute("aria-label", "Choose a security module");
  };
  const start = () => { makeShell(); applyTheme(readTheme()); };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start, { once: true });
  else start();
})();