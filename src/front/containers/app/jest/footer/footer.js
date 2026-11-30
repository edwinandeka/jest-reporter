/*
 * @module app/jest/footer — resumen de la ejecución y comando equivalente.
 * Oculto mientras no haya comando (estado idle).
 */
Titan.modules.create({
  scripts: ["jest-shared.js"],

  ready: function () {
    return JestShared.watchState((s) => this.render(s));
  },

  render: function (s) {
    this.container.toggle(!!s.cmd);
    this.cmdLink.text(s.cmd || "");

    if (s.status === "loading") {
      this.summary.html('<div>Status: <span class="jest-running">In progress…</span></div>');
    } else if (s.status === "error") {
      this.summary.html('<div>Status: <span class="jest-fail">Error</span></div>');
    } else if (s.status === "results" && s.results) {
      this.summary.html(this.summaryHtml(s.results));
    } else {
      this.summary.empty();
    }
  },

  summaryHtml: function (r) {
    const n = (v) => Number(v) || 0;
    return `
      <div>
        <div>Suites: <span class="jest-pass">${n(r.numPassedTestSuites)} passed</span> / <span class="jest-fail">${n(r.numFailedTestSuites)} failed</span></div>
        <div class="jest-muted">${n(r.numTotalTestSuites)} total</div>
      </div>
      <div>
        <div>Tests: <span class="jest-pass">${n(r.numPassedTests)} passed</span> / <span class="jest-fail">${n(r.numFailedTests)} failed</span></div>
        <div class="jest-muted">${n(r.numTotalTests)} total</div>
      </div>
      <div>
        <div>Snapshots</div>
        <div class="jest-muted">${n(r.snapshot && r.snapshot.total)} total</div>
      </div>`;
  },

  /* el comando lo arma la extensión: la vista solo pide ejecutarlo */
  runInTerminal: function () {
    JestShared.send("jest/run-in-terminal");
  }
});
