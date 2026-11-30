/*
 * @module app/jest/output — salida completa de Jest (stderr) de la última ejecución.
 * Solo visible con resultados y si hubo salida.
 */
Titan.modules.create({
  scripts: ["jest-shared.js"],

  ready: function () {
    return JestShared.watchState((s) => this.render(s));
  },

  render: function (s) {
    const output = s.status === "results" && s.results
      ? String(s.results.outputError || "").replace(JestShared.ANSI_RX, "").trim()
      : "";

    this.container.toggle(!!output);
    this.content.text(output);
  }
});
