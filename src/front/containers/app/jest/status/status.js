/*
 * @module app/jest/status — lo que ocupa el centro cuando NO hay resultados:
 * vacío (idle), ejecutando (loading), detenido (stopped) o error. Con resultados se oculta entero.
 */
Titan.modules.create({
  scripts: ["jest-shared.js"],

  ready: function () {
    JestShared.paintIcons(this.container);
    return JestShared.watchState((s) => this.render(s));
  },

  render: function (s) {
    this.container.toggle(s.status !== "results");

    this.emptyBox.toggleClass("jest-hidden", s.status !== "idle");
    this.loadingBox.toggleClass("jest-hidden", s.status !== "loading");
    this.stoppedBox.toggleClass("jest-hidden", s.status !== "stopped");
    this.errorBox.toggleClass("jest-hidden", s.status !== "error");

    if (s.status === "loading") {
      const copy = {
        debug: ["Debugging tests…", "Use the debug toolbar to step through. Results appear here when the session ends."],
        coverage: ["Running tests with coverage…", ""]
      }[s.mode] || ["Running tests…", ""];
      this.loadingTitle.text(copy[0]);
      this.loadingHint.text(copy[1]).toggleClass("jest-hidden", !copy[1]);
      this.loadingName.text(s.title ? `${s.filename} › ${s.title}` : (s.filename || ""));
    }
    if (s.status === "error") {
      this.errorText.text(String(s.message || "Unknown error"));
    }
  }
});
