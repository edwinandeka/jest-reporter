/*
 * @module app/jest/output — salida completa de Jest (stderr) de la última ejecución.
 * Solo visible con resultados y si hubo salida. Plegada por defecto: repite
 * lo que ya muestran los casos y solo hace falta para console.log y avisos.
 */
Titan.modules.create({
  scripts: ["jest-shared.js"],

  ready: function () {
    JestShared.paintIcons(this.container);
    return JestShared.watchState((s) => this.render(s));
  },

  render: function (s) {
    const output = s.status === "results" && s.results
      ? String(s.results.outputError || "").replace(JestShared.ANSI_RX, "").trim()
      : "";

    this.container.toggle(!!output);
    this.content.text(output);
    const n = output ? output.split("\n").length : 0;
    this.lines.text(n ? `${n} ${n === 1 ? "line" : "lines"}` : "");
  }
});
