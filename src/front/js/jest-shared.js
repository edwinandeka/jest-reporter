/**
 * JestShared — lo que comparten los componentes de containers/app/jest/*.
 *
 * Se carga una sola vez aunque lo declaren varias vistas:
 *   Titan.modules.create({ scripts: ["jest-shared.js"], ... })
 *
 *  - esc / escText / icon / formatMessage: HTML seguro a partir de la salida de Jest
 *  - watchState: suscripción a "jest/state" + estado inicial
 *  - send / notify: acciones hacia la extensión con toast de error
 *  - prefs: preferencias de UI que sobreviven a cerrar el panel
 *
 * Eventos internos de la UI (Titan.events, no llegan a la extensión):
 *  - "jest:failed-only"  (bool)  el toolbar cambió el filtro "Only failed"
 */
window.JestShared = (function () {
  "use strict";

  var ANSI_RX = /\x1b\[[0-9;]*m/g;

  /* Rutas de archivo con línea (y columna opcional): F:/a/b.ts:40:28 o src/x.ts:12 */
  var FILE_RX = /([A-Za-z]:\/[^\s:]+\.(?:ts|js|tsx|jsx)|(?:src|app)\/[^\s:]+\.(?:ts|js|tsx|jsx)):(\d+)(?::(\d+))?/g;

  var STATUS_ICON = { passed: "✅", failed: "❌" };

  /* atributo y texto: los cinco caracteres */
  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }

  /* dentro de <pre>: basta con &<> y así las comillas siguen visibles para el resaltado */
  function escText(s) {
    return String(s == null ? "" : s).replace(/[&<>]/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;" }[c];
    });
  }

  function icon(status) {
    return STATUS_ICON[status] || "⏭️";
  }

  /**
   * Mensaje de error de Jest → HTML seguro: escapa, enlaza las rutas a su
   * línea (on-click="openLink" en la vista que lo pinte) y resalta el diff
   * solo en la cabecera, no en el stack trace.
   */
  function formatMessage(text) {
    if (Array.isArray(text)) text = text.join("\n\n");
    var message = String(text || "").replace(/\\/g, "/").replace(ANSI_RX, "");

    // primero se escapa; los enlaces se apartan en marcadores para que el
    // resaltado no toque sus atributos
    message = escText(message);
    var links = [];
    message = message.replace(FILE_RX, function (match, file, line) {
      links.push('<a href="#" class="jest-file-link" on-click="openLink" data-path="' + esc(file) +
        '" data-line="' + (Number(line) || 1) + '">' + match + "</a>");
      return "\u0000" + (links.length - 1) + "\u0000";
    });

    // cabecera (mensaje + diff) vs stack trace: la primera línea "    at ..."
    var stackAt = message.search(/^\s*at /m);
    var head = stackAt >= 0 ? message.slice(0, stackAt) : message;
    var stack = stackAt >= 0 ? message.slice(stackAt) : "";

    head = head
      .replace(/"([^"\n]+)":/g, '<span class="jest-json-key">"$1"</span>:')
      .replace(/: "([^"\n]+)"/g, ': <span class="jest-json-string">"$1"</span>')
      .replace(/: (\d+)/g, ': <span class="jest-json-number">$1</span>')
      .replace(/(^|\n)(\s*)\+ (.+)/g, '$1$2<span class="jest-diff-plus">+ $3</span>')
      .replace(/(^|\n)(\s*)- (.+)/g, '$1$2<span class="jest-diff-minus">- $3</span>')
      .replace("Error:", '<span class="jest-error-word">Error:</span>');

    return (head + stack).replace(/\u0000(\d+)\u0000/g, function (_m, i) { return links[Number(i)]; });
  }

  /** true si la respuesta es OK; si no, toast con el error (nunca fallo silencioso) */
  function notify(data) {
    if (data && data.StatusResult === "OK") return true;
    Titan.ui.toast((data && data.ErrorMessage) || "Error", "error");
    return false;
  }

  /** Acción hacia la extensión: WebService.emit sin loader + toast si falla. */
  function send(route, data) {
    return WebService.emit(route, data, { loading: false }).then(notify);
  }

  /**
   * Llamar DENTRO de ready(): así la suscripción se da de baja sola con la
   * vista. Pinta con el estado actual y con cada cambio posterior.
   * @return {Promise} para que ready la devuelva y Titan espere el primer pintado
   */
  function watchState(render) {
    WebService.on("jest/state", render);
    return WebService.emit("jest/state", null, { loading: false }).then(function (data) {
      if (data && data.StatusResult === "OK") render(data.state || { status: "idle" });
      else console.error("[jest] no se pudo leer el estado:", data && data.ErrorMessage);
    });
  }

  var prefs = {
    get: function () {
      return Titan.vscode ? Titan.vscode.getState() : {};
    },
    set: function (patch) {
      var next = Object.assign({}, prefs.get(), patch);
      if (Titan.vscode) Titan.vscode.setState(next);
      return next;
    }
  };

  return {
    ANSI_RX: ANSI_RX,
    esc: esc,
    escText: escText,
    icon: icon,
    formatMessage: formatMessage,
    notify: notify,
    send: send,
    watchState: watchState,
    prefs: prefs
  };
})();
