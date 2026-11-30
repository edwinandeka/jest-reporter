/*
 * @module app/jest/toolbar — título, archivo actual, acciones y progreso de la ejecución.
 *
 * Emite "jest:failed-only" (Titan.events) cuando cambia el filtro; lo escucha
 * suites. La preferencia se guarda en JestShared.prefs.
 */
Titan.modules.create({
  scripts: ["jest-shared.js"],

  ready: function () {
    JestShared.paintIcons(this.container);

    this.state.status = "idle";
    this.state.failedOnly = !!JestShared.prefs.get().failedOnly;
    this.paintFailedOnly();

    return JestShared.watchState((s) => this.render(s));
  },

  render: function (s) {
    this.state.status = s.status;
    this.fileName.text(s.filename || "");
    this.actions.toggleClass("jest-hidden", s.status === "idle");

    const running = s.status === "loading";
    this.progress.prop("hidden", !running);
    this.runIcon.html(JestShared.svg(running ? "stop" : "play"));
    this.runLabel.text(running ? "Stop" : "Run Again");
    this.runBtn
      .attr("title", running ? "Stop the running tests" : "Run tests again")
      .toggleClass("jest-btn-danger", running)
      .toggleClass("jest-btn-primary", !running);

    // mientras corre, otra ejecución pisaría a la actual: primero Stop
    this.debugBtn.prop("disabled", running);
    this.coverageBtn.prop("disabled", running);
  },

  runOrStop: function () {
    JestShared.send(this.state.status === "loading" ? "jest/stop" : "jest/run-again");
  },

  runDebug: function () { JestShared.send("jest/run-again", { mode: "debug" }); },
  runCoverage: function () { JestShared.send("jest/run-again", { mode: "coverage" }); },

  toggleFailedOnly: function () {
    this.state.failedOnly = !this.state.failedOnly;
    this.paintFailedOnly();
    JestShared.prefs.set({ failedOnly: this.state.failedOnly });
    Titan.events.emit("jest:failed-only", this.state.failedOnly);
  },

  paintFailedOnly: function () {
    this.failedOnlyBtn.attr("aria-pressed", String(this.state.failedOnly));
  },

  openSource: function () { JestShared.send("jest/open-source"); },
  openTest: function () { JestShared.send("jest/open-test"); }
});
