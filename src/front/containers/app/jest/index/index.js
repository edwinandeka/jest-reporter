/*
 * @module app/jest/index — página del reporte: arma el layout y monta los componentes.
 *
 * No pinta nada ni conoce el estado: cada componente escucha "jest/state" por
 * su cuenta. Devolver la promesa hace que Titan espere a que TODOS estén
 * montados (y suscritos) antes de avisar "ready" a la extensión.
 *
 *   toolbar  título, archivo, Run/Stop, Only failed, Open File/Test
 *   status   vacío / ejecutando / error         ┐ comparten el centro:
 *   suites   suites y casos                     │ cada uno se oculta solo
 *   coverage tabla de cobertura (modo Coverage)    │ según el estado
 *   output   "Full Test Output"                 ┘
 *   footer   resumen + comando
 */
Titan.modules.create({
  styles: ["jest.css"],

  ready: function () {
    return Promise.all([
      Titan.view("app", "jest", "toolbar", this.toolbarSlot),
      Titan.view("app", "jest", "status", this.statusSlot),
      Titan.view("app", "jest", "suites", this.suitesSlot),
      Titan.view("app", "jest", "coverage", this.coverageSlot),
      Titan.view("app", "jest", "output", this.outputSlot),
      Titan.view("app", "jest", "footer", this.footerSlot)
    ]);
  }
});
