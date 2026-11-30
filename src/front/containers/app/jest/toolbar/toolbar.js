/*
 * @module app/jest/toolbar — título, archivo actual y acciones de la ejecución.
 *
 * Emite "jest:failed-only" (Titan.events) cuando cambia el filtro; lo escucha
 * suites. La preferencia se guarda en JestShared.prefs.
 */
Titan.modules.create({
  scripts: ["jest-shared.js"],

  ready: function () {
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
    this.runBtn
      .text(running ? "■ Stop" : "▶ Run Again")
      .attr("title", running ? "Stop the running tests" : "Run tests again")
      .toggleClass("jest-btn-danger", running)
      .toggleClass("jest-btn-primary", !running);
  },

  runOrStop: function () {
    JestShared.send(this.state.status === "loading" ? "jest/stop" : "jest/run-again");
  },

  toggleFailedOnly: function () {
    this.state.failedOnly = !this.state.failedOnly;
    this.paintFailedOnly();
    JestShared.prefs.set({ failedOnly: this.state.failedOnly });
    Titan.events.emit("jest:failed-only", this.state.failedOnly);
  },

  paintFailedOnly: function () {
    this.failedOnlyBtn
      .toggleClass("is-active", this.state.failedOnly)
      .attr("aria-pressed", String(this.state.failedOnly));
  },

  openSource: function () { JestShared.send("jest/open-source"); },
  openTest: function () { JestShared.send("jest/open-test"); }
});
