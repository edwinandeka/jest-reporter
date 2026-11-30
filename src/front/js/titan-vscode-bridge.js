/**
 * Titan ⇄ VS Code — bridge del lado webview.
 *
 * Conecta Titan v3 con la extensión que abrió el webview, sin que las
 * vistas sepan nada de acquireVsCodeApi ni de postMessage:
 *
 *   - Titan.view(...)              → el host lee containers/<c>/<m>/<v>/ del disco
 *   - WebService.emit(ruta, datos) → panel.on(ruta, handler) en la extensión
 *   - WebService.on(ruta, fn)      ← panel.emit(ruta, datos) desde la extensión
 *   - Titan.vscode.getState/setState → estado que sobrevive a ocultar el panel
 *
 * El host escribe la configuración en <script type="application/json"
 * id="titan-boot">; este archivo la lee, configura Titan y arranca.
 *
 * Protocolo (todo mensaje lleva __titan: 1 para no chocar con otros):
 *   webview → host  { kind: "render", id, container, module, view }
 *                   { kind: "emit",   id, route, data }
 *                   { kind: "ready" }                 vista inicial montada
 *   host → webview  { kind: "reply",  id, ok, data | error }
 *                   { kind: "event",  route, data }
 */
(function () {
  "use strict";

  var vscode = acquireVsCodeApi();
  var bootEl = document.getElementById("titan-boot");
  var boot = bootEl ? JSON.parse(bootEl.textContent || "{}") : {};

  var seq = 0;
  var pending = Object.create(null); // id -> { resolve, reject }

  function request(msg) {
    var id = ++seq;
    msg.__titan = 1;
    msg.id = id;
    return new Promise(function (resolve, reject) {
      pending[id] = { resolve: resolve, reject: reject };
      vscode.postMessage(msg);
    });
  }

  window.addEventListener("message", function (event) {
    var msg = event.data;
    if (!msg || msg.__titan !== 1) return;

    if (msg.kind === "reply") {
      var p = pending[msg.id];
      if (!p) return;
      delete pending[msg.id];
      if (msg.ok) p.resolve(msg.data);
      else p.reject(new Error(msg.error || "Error en el host"));
      return;
    }

    if (msg.kind === "event") {
      WebService._receive(msg.route, msg.data);
    }
  });

  Titan.vscode = {
    /** estado persistente del webview (sobrevive a ocultarlo y a recargar VS Code) */
    getState: function () { return vscode.getState() || {}; },
    setState: function (state) { vscode.setState(state); return state; },
    /** acceso directo, para lo que el bridge no cubra */
    api: vscode
  };

  Titan.config({
    host: boot.host,
    debug: !!boot.debug,
    defaultSlot: "#render",
    initialView: boot.initialView,
    hasSession: true, // no hay login: que Titan.start no guarde rutas de retorno
    transport: {
      render: function (req) {
        return request({ kind: "render", container: req.container, module: req.module, view: req.view });
      },
      emit: function (route, data) {
        return request({ kind: "emit", route: route, data: data });
      }
    }
  });

  /* "ready" cuando la vista inicial terminó su ready(): para entonces ya
     registró sus WebService.on, así que el host puede empezar a emitir sin
     que se pierda nada. */
  Promise.resolve(Titan.start()).then(function () {
    vscode.postMessage({ __titan: 1, kind: "ready" });
  }, function (e) {
    console.error("[Titan/vscode] no se pudo montar la vista inicial", e);
    vscode.postMessage({ __titan: 1, kind: "ready" });
  });
})();
