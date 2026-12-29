// Enhance only explicitly marked library question banks. No fetching,
// storage, scoring or changes to the original prompts/answers.
(function () {
  "use strict";
  function el(tag, cls, text) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text) n.textContent = text;
    return n;
  }

  function mount() {
    var panel = document.querySelector("article .or-bank-guide");
    if (!panel || panel.querySelector(".or-bank-index")) return;
    var article = panel.closest("article");
    var worked = panel.dataset.bankKind === "worked";
    var targets = worked
      ? Array.from(article.querySelectorAll("p > strong:first-child")).filter(function (n) {
          return /^Q:\s/.test(n.textContent);
        }).map(function (n) { return { target: n.parentElement, focus: n.parentElement, text: n.textContent.replace(/^Q:\s*/, "") }; })
      : Array.from(article.querySelectorAll("details.question")).map(function (n) {
          var summary = n.querySelector(":scope > summary");
          return summary ? { target: n, focus: summary, text: summary.textContent.trim() } : null;
        }).filter(Boolean);
    // Avoid misleading controls if a theme/authoring change alters the count.
    if (targets.length !== Number(panel.dataset.questionCount)) return;
    var disclosure = el("details", "or-bank-index");
    var heading = el("summary", "", "Find a question · " + targets.length);
    var label = el("label", "or-bank-filter-label", "Search question titles");
    label.htmlFor = "or-bank-query";
    var input = el("input", "or-bank-query");
    input.id = "or-bank-query";
    input.type = "search";
    input.placeholder = "e.g. reliability, SQL, cache";
    input.autocomplete = "off";
    input.setAttribute("aria-controls", "or-bank-results");
    var status = el("p", "or-bank-status");
    status.setAttribute("role", "status");
    status.setAttribute("aria-live", "polite");
    var list = el("ol", "or-bank-results");
    list.id = "or-bank-results";
    var hide = el("button", "or-bank-reset", "Close all model answers");
    hide.type = "button";
    hide.hidden = worked;
    hide.addEventListener("click", function () {
      targets.forEach(function (q) { q.target.open = false; });
      status.textContent = "All model answers closed. Try each question before opening it.";
    });
    targets.forEach(function (q, i) {
      q.target.id = q.target.id || "or-bank-q-" + (i + 1);
      q.target.classList.add("or-bank-target");
      var item = el("li");
      var jump = el("button", "or-bank-jump", (i + 1) + ". " + q.text);
      jump.type = "button";
      jump.setAttribute("aria-controls", q.target.id);
      jump.addEventListener("click", function () {
        // Material opens a closed details target when following a fragment.
        // Use a focused, in-page jump instead, without changing the hash or
        // answer disclosure state. Focus lands on the existing question.
        disclosure.open = false;
        if (worked) q.focus.tabIndex = -1;
        q.focus.focus({ preventScroll: true });
        q.target.scrollIntoView({ block: "start", behavior: "auto" });
      });
      item.append(jump);
      list.append(item);
      q.item = item;
      q.searchText = q.text.toLocaleLowerCase();
    });
    function filter() {
      var query = input.value.trim().toLocaleLowerCase();
      var words = query.split(/\s+/).filter(Boolean);
      var count = 0;
      targets.forEach(function (q) {
        var show = words.every(function (word) { return q.searchText.includes(word); });
        q.item.hidden = !show;
        if (show) count++;
      });
      status.textContent = count ? count + " of " + targets.length + " questions"
        : "No matching question titles. Try a different term or clear the search.";
    }
    input.addEventListener("input", filter);
    disclosure.append(heading, label, input, status, hide, list);
    panel.append(disclosure);
    filter();
  }
  if (document.readyState !== "loading") mount();
  else document.addEventListener("DOMContentLoaded", mount);
  if (window.document$) window.document$.subscribe(mount);
})();
