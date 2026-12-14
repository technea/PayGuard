(() => {
  "use strict";

  const dialog = document.getElementById("market-calculator-dialog");
  const frame = document.getElementById("market-calculator-frame");
  const closeButton = document.getElementById("market-calculator-dialog-close");
  if (!dialog || !frame || !closeButton) return;

  let lastTrigger = null;

  const closeDialog = () => {
    if (dialog.open) dialog.close();
  };

  document.addEventListener("click", (event) => {
    const target = event.target instanceof Element
      ? event.target.closest("a.market-calculator-link")
      : null;
    if (!target || event.defaultPrevented || event.button !== 0 ||
        event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;

    if (typeof dialog.showModal !== "function") return;

    const url = new URL(target.href, window.location.href);
    if (url.origin !== window.location.origin) return;
    url.searchParams.set("embed", "1");

    event.preventDefault();
    lastTrigger = target;
    frame.src = url.pathname + url.search + url.hash;
    dialog.showModal();
    closeButton.focus();
  });

  closeButton.addEventListener("click", closeDialog);
  dialog.addEventListener("click", (event) => {
    if (event.target === dialog) closeDialog();
  });
  dialog.addEventListener("close", () => {
    frame.src = "about:blank";
    if (lastTrigger?.isConnected) lastTrigger.focus({ preventScroll: true });
    lastTrigger = null;
  });
})();
