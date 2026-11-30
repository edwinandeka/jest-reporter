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
      this.loadingName.text(s.title ? `${s.filename} › ${s.title}` : (s.filename || ""));
    }
    if (s.status === "error") {
      this.errorText.text(String(s.message || "Unknown error"));
    }
  }
});
