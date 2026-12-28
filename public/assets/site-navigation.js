(() => {
  const nav = document.querySelector(".pg-site-nav");
  if (!nav) return;
  const toggle = nav.querySelector(".mobile-menu-toggle");
  const links = nav.querySelectorAll(".nav-links a");
  const setOpen = open => {
    nav.classList.toggle("menu-open", open);
    if (toggle) {
      toggle.setAttribute("aria-expanded", String(open));
      toggle.setAttribute("aria-label", open ? "Close navigation menu" : "Open navigation menu");
    }
  };
  if (toggle) toggle.addEventListener("click", () => setOpen(toggle.getAttribute("aria-expanded") !== "true"));
  links.forEach(link => link.addEventListener("click", () => setOpen(false)));
  document.addEventListener("keydown", event => { if (event.key === "Escape") setOpen(false); });
  document.addEventListener("click", event => {
    if (nav.classList.contains("menu-open") && !nav.contains(event.target)) setOpen(false);
  });
  window.addEventListener("resize", () => { if (window.innerWidth > 1100) setOpen(false); }, {passive:true});
  const path = window.location.pathname.replace(/\/$/, "") || "/";
  links.forEach(link => {
    try {
      const target = new URL(link.href, window.location.origin);
      const targetPath = target.pathname.replace(/\/$/, "") || "/";
      if (targetPath === path && target.hash === "") link.setAttribute("aria-current", "page");
      else link.removeAttribute("aria-current");
    } catch {}
  });
})();