// Material owns Mermaid rendering (including its closed shadow root).
// The generated graph requests native SVG dimensions; we only improve the
// surrounding viewer, leaving nodes, edges, security settings and labels alone.
(function () {
  "use strict";
  var viewers = new Map();
  var supportsFit = window.CSS && CSS.supports("zoom", "1");
  var pending = false;
  var resize = typeof ResizeObserver === "function" ? new ResizeObserver(queue) : null;

  function el(tag, cls, text) {
    var node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text) node.textContent = text;
    return node;
  }

  function mode(viewer, fit) {
    viewer.fit = fit && supportsFit;
    viewer.scroll.scrollLeft = 0;
    update(viewer);
  }

  function update(viewer) {
    // offsetWidth is unscaled; because the native SVG has explicit dimensions,
    // max-content is the real label size, not a device-width thumbnail.
    var natural = viewer.host.offsetWidth;
    var available = viewer.scroll.clientWidth;
    if (!natural || !available) return;
    var wide = natural > available + 2;
    var fit = viewer.fit && wide;
    viewer.host.style.zoom = fit ? String(Math.min(1, available / natural)) : "1";
    viewer.frame.classList.toggle("or-diagram-wide", wide);
    viewer.toolbar.hidden = !wide;
    viewer.fitButton.hidden = !supportsFit;
    viewer.fitButton.setAttribute("aria-pressed", String(fit));
    viewer.readButton.setAttribute("aria-pressed", String(!fit));
    viewer.scroll.tabIndex = wide && !fit ? 0 : -1;
    viewer.scroll.setAttribute("aria-label", wide && !fit
      ? "Study diagram. Scroll horizontally to see all labels." : "Study diagram");
    viewer.hint.textContent = fit ? "Overview · select Readable size for full-size labels."
      : wide ? "Swipe or scroll sideways to see the full diagram." : "";
    viewer.hint.hidden = !wide;
  }

  function mount(host) {
    var frame = el("div", "or-diagram-frame");
    var toolbar = el("div", "or-diagram-toolbar");
    var title = el("span", "or-diagram-title", "DIAGRAM");
    var actions = el("div", "or-diagram-actions");
    var readButton = el("button", "or-diagram-button", "Readable size");
    var fitButton = el("button", "or-diagram-button", "Fit all");
    var scroll = el("div", "or-diagram-scroll");
    var hint = el("p", "or-diagram-hint");
    readButton.type = fitButton.type = "button";
    scroll.setAttribute("role", "region");
    scroll.setAttribute("aria-label", "Study diagram");
    toolbar.hidden = hint.hidden = true;
    actions.append(readButton, fitButton);
    toolbar.append(title, actions);
    frame.append(toolbar, hint, scroll);
    host.parentNode.insertBefore(frame, host);
    scroll.appendChild(host);
    var viewer = { frame: frame, host: host, scroll: scroll, toolbar: toolbar,
      hint: hint, readButton: readButton, fitButton: fitButton, fit: false };
    viewers.set(host, viewer);
    readButton.addEventListener("click", function () { mode(viewer, false); });
    fitButton.addEventListener("click", function () { mode(viewer, true); });
    if (resize) resize.observe(scroll);
    update(viewer);
  }

  function scan() {
    pending = false;
    viewers.forEach(function (viewer, host) {
      if (!host.isConnected) {
        if (resize) resize.unobserve(viewer.scroll);
        viewers.delete(host);
      }
    });
    document.querySelectorAll(".md-typeset div.mermaid").forEach(function (host) {
      if (!viewers.has(host)) mount(host);
    });
    viewers.forEach(update);
  }
  function queue() {
    if (pending) return;
    pending = true;
    requestAnimationFrame(scan);
  }
  function start() {
    queue();
    new MutationObserver(function (records) {
      // Only rerun after a Mermaid host appears/disappears or Material swaps
      // an article. Ignore the viewer's own hint text updates.
      var changed = records.some(function (record) {
        return Array.prototype.some.call(record.addedNodes, relevant) ||
          Array.prototype.some.call(record.removedNodes, relevant);
      });
      if (changed) queue();
    }).observe(document.body, { childList: true, subtree: true });
    window.addEventListener("resize", queue, { passive: true });
  }
  function relevant(node) {
    return node.nodeType === 1 && (node.matches("div.mermaid, .md-content, .md-content__inner") ||
      node.querySelector("div.mermaid, .md-content__inner"));
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start);
  else start();
})();
