// Give Mermaid diagrams a cleaner look that fits the OfferReady navy/green brand.
// Material loads mermaid; we just tweak defaults if it's available.
document.addEventListener("DOMContentLoaded", function () {
  if (window.mermaid && window.mermaid.initialize) {
    try {
      window.mermaid.initialize({
        theme: "base",
        themeVariables: {
          primaryColor: "#eef3fa",
          primaryBorderColor: "#16305c",
          primaryTextColor: "#0c1c38",
          lineColor: "#2f7bff",
          fontFamily: "Inter, system-ui, sans-serif",
        },
        flowchart: { curve: "basis", htmlLabels: true },
      });
    } catch (e) {
      /* non-fatal */
    }
  }
});

// Phones: a wide diagram (e.g. Learn → Build → Ship → Grow) was shrunk to the
// screen width, so its labels were too small to read. Keep wide diagrams at a
// readable size and let them scroll sideways inside their frame instead.
(function () {
  var MIN = 720; // px: wide enough for 11–12px labels
  function widen() {
    if (window.innerWidth > 760) return;
    var hosts = document.querySelectorAll(".md-typeset .mermaid");
    for (var i = 0; i < hosts.length; i++) {
      var h = hosts[i];
      if (h.getAttribute("data-or-wide") || h.tagName === "PRE") continue;
      var w = h.offsetWidth, ht = h.offsetHeight;
      if (!w || !ht) continue;
      h.setAttribute("data-or-wide", "0");
      if (ht / w > 0.5) continue; // tall diagrams read fine at full width
      h.setAttribute("data-or-wide", "1");
      var wrap = document.createElement("div");
      wrap.className = "or-diagram-scroll";
      wrap.setAttribute("role", "region");
      wrap.setAttribute("aria-label", "Diagram, scroll sideways to see all of it");
      wrap.tabIndex = 0;
      h.parentNode.insertBefore(wrap, h);
      wrap.appendChild(h);
      h.style.minWidth = MIN + "px";
      var hint = document.createElement("p");
      hint.className = "or-diagram-hint";
      hint.textContent = "Swipe to see the whole diagram →";
      wrap.parentNode.insertBefore(hint, wrap.nextSibling);
    }
  }
  // Material draws diagrams after load (and again on instant navigation).
  var mo = new MutationObserver(function () { widen(); });
  function start() { widen(); mo.observe(document.body, { childList: true, subtree: true }); }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start);
  else start();
})();
