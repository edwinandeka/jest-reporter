/*
 * @module app/jest/footer — resumen de la ejecución y comando equivalente.
 * Oculto mientras no haya comando (estado idle).
 */
Titan.modules.create({
  scripts: ["jest-shared.js"],

  ready: function () {
    JestShared.paintIcons(this.container);
    return JestShared.watchState((s) => this.render(s));
  },

  render: function (s) {
    this.container.toggle(!!s.cmd);
    this.cmdLink.text(s.cmd || "");

    if (s.status === "loading") {
      const label = { debug: "Debugging…", coverage: "Running with coverage…" }[s.mode] || "Running…";
      this.summary.html(`<span class="footer-stat">${JestShared.svg("loading", "jest-spin")} ${label}</span>`);
    } else if (s.status === "stopped") {
      this.summary.html(`<span class="footer-stat jest-muted">${JestShared.svg("stop")} Stopped</span>`);
    } else if (s.status === "error") {
      this.summary.html(`<span class="footer-stat jest-fail">${JestShared.svg("alert")} Run failed</span>`);
    } else if (s.status === "results" && s.results) {
      this.summary.html(this.summaryHtml(s.results) + this.coverageHtml(s.coverage));
    } else {
      this.summary.empty();
    }
  },

  /** "✕ 2 failed  ✓ 1 passed  ⊘ 1 skipped   4 tests · 1 suite · 0 snapshots · 38 ms" */
  summaryHtml: function (r) {
    const n = (v) => Number(v) || 0;
    const plural = (count, word) => `${count} ${word}${count === 1 ? "" : "s"}`;
    const stat = (kind, count, label) =>
      `<span class="footer-stat">${JestShared.icon(kind)}<span>${count} ${label}</span></span>`;

    const skipped = n(r.numPendingTests) + n(r.numTodoTests);
    const time = (r.testResults || []).reduce((sum, t) => sum + (n(t.endTime) - n(t.startTime)), 0);

    const parts = [];
    if (n(r.numFailedTests)) parts.push(stat("failed", n(r.numFailedTests), "failed"));
    parts.push(stat("passed", n(r.numPassedTests), "passed"));
    if (skipped) parts.push(stat("skipped", skipped, "skipped"));

    const totals = [
      plural(n(r.numTotalTests), "test"),
      plural(n(r.numTotalTestSuites), "suite"),
      plural(n(r.snapshot && r.snapshot.total), "snapshot"),
      JestShared.duration(time)
    ].filter(Boolean).join(" · ");

    return parts.join("") + `<span class="jest-muted">${totals}</span>`;
  },

  /** "Lines 87.5%" cuando la ejecución midió cobertura */
  coverageHtml: function (coverage) {
    if (!coverage || !coverage.totals) return "";
    const p = JestShared.percent(coverage.totals.lines);
    return `<span class="footer-stat footer-coverage is-${p.level}">${JestShared.svg("coverage")}<span>Lines ${p.text}</span></span>`;
  },

  /* el comando lo arma la extensión: la vista solo pide ejecutarlo */
  runInTerminal: function () {
    JestShared.send("jest/run-in-terminal");
  }
});
