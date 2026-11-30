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

  /* Iconos SVG de 16px en un solo trazo (estilo codicon), coloreados con
     currentColor. <i data-icon="play"></i> en una plantilla se pinta con
     JestShared.paintIcons(container); en JS, JestShared.svg("play"). */
  var ICONS = {
    passed: '<circle cx="8" cy="8" r="6.25"/><path d="M5.4 8.2l1.8 1.8 3.4-3.7"/>',
    failed: '<circle cx="8" cy="8" r="6.25"/><path d="M6 6l4 4M10 6l-4 4"/>',
    skipped: '<circle cx="8" cy="8" r="6.25"/><path d="M3.6 12.4l8.8-8.8"/>',
    chevron: '<path d="M6 3.5L10.5 8 6 12.5"/>',
    play: '<path d="M5 3.2v9.6L12.6 8z" fill="currentColor"/>',
    stop: '<rect x="4" y="4" width="8" height="8" rx="1" fill="currentColor"/>',
    filter: '<path d="M2.5 4h11M4.5 8h7M6.5 12h3"/>',
    file: '<path d="M4 1.75h5l3 3v9.5H4z"/><path d="M9 1.75v3h3"/>',
    beaker: '<path d="M6 1.75v4.5L2.8 12.3a1.3 1.3 0 0 0 1.1 1.95h8.2a1.3 1.3 0 0 0 1.1-1.95L10 6.25v-4.5"/><path d="M5 1.75h6M4.6 9.5h6.8"/>',
    terminal: '<rect x="1.75" y="2.75" width="12.5" height="10.5" rx="1.5"/><path d="M4.5 6l2 2-2 2M8.5 10.5h3"/>',
    alert: '<path d="M8 2.2l6.2 11H1.8z"/><path d="M8 6.5v3M8 11.3v.2"/>',
    loading: '<path d="M8 1.75a6.25 6.25 0 1 0 6.25 6.25"/>',
    bug: '<path d="M5.75 5.25a2.25 2.25 0 0 1 4.5 0"/><rect x="4.75" y="5.25" width="6.5" height="8.5" rx="3.25"/><path d="M8 8.25v5.5M2.5 9h2.25M11.25 9h2.25M3.25 5.5l1.75 1.25M12.75 5.5L11 6.75M3.25 13l1.75-1.25M12.75 13L11 11.75"/>',
    coverage: '<path d="M8 1.75l5.25 2v4.1c0 3.1-2.2 5.4-5.25 6.4-3.05-1-5.25-3.3-5.25-6.4v-4.1z"/><path d="M5.6 8.1l1.7 1.7 3.1-3.3"/>'
  };

  function svg(name, cls) {
    var body = ICONS[name];
    if (!body) return "";
    return '<svg class="jest-ico' + (cls ? " " + cls : "") + '" viewBox="0 0 16 16" width="16" height="16"' +
      ' fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"' +
      ' aria-hidden="true" focusable="false">' + body + "</svg>";
  }

  /** Sustituye cada <i data-icon="x"> de la vista por su SVG. */
  function paintIcons($root) {
    $root.find("i[data-icon]").each(function () {
      var cls = this.getAttribute("class") || "";
      $(this).replaceWith(svg(this.getAttribute("data-icon"), cls));
    });
  }

  /** passed | failed | cualquier otro (pending, skipped, todo) → icono coloreado por estado */
  function statusKind(status) {
    return status === "passed" || status === "failed" ? status : "skipped";
  }

  /** Porcentaje de cobertura (null si no hay nada que medir) y su nivel para el color. */
  function percent(count) {
    if (!count || !count.total) return { value: null, text: "—", level: "none" };
    var value = (count.covered / count.total) * 100;
    var text = (value === 100 || value === 0 ? value.toFixed(0) : value.toFixed(1)) + "%";
    return { value: value, text: text, level: value >= 80 ? "good" : value >= 50 ? "warn" : "bad" };
  }

  /** Duración legible con unidades: 38 ms, 1.4 s */
  function duration(ms) {
    ms = Number(ms);
    if (!isFinite(ms) || ms < 0) return "";
    return ms < 1000 ? Math.round(ms) + " ms" : (ms / 1000).toFixed(ms < 10000 ? 1 : 0) + " s";
  }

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

  /** Icono de estado de un test, coloreado por CSS (.jest-ico.is-passed…). */
  function icon(status) {
    var kind = statusKind(status);
    return svg(kind, "is-" + kind);
  }

  /* Frames que no son código del usuario: se atenúan en el stack */
  /* Se mira la UBICACIÓN del frame, no el nombre de la función:
     "Object.<anonymous> (src/a.spec.ts:1:4)" es código del usuario (el nivel
     superior del spec); "new Promise (<anonymous>)" no tiene archivo. */
  var INTERNAL_FRAME_RX = /node_modules\/|node:internal|\(&lt;anonymous&gt;\)/; // ya escapado

  /**
   * Mensaje de error de Jest → HTML seguro: escapa, enlaza las rutas a su
   * línea (on-click="openLink" en la vista que lo pinte), resalta el diff
   * solo en la cabecera y atenúa en el stack los frames de node_modules y
   * de Node, para que los del código del usuario salten a la vista.
   */
  function formatMessage(text) {
    if (Array.isArray(text)) text = text.join("\n\n");
    var message = escText(String(text || "").replace(/\\/g, "/").replace(ANSI_RX, ""));

    // cabecera (mensaje + diff) vs stack trace: la primera línea "    at ..."
    var stackAt = message.search(/^\s*at /m);
    var head = stackAt >= 0 ? message.slice(0, stackAt) : message;
    var stack = stackAt >= 0 ? message.slice(stackAt) : "";

    stack = stack.split("\n").map(function (line) {
      if (!line.trim()) return line;
      return INTERNAL_FRAME_RX.test(line)
        ? '<span class="jest-frame is-internal">' + line + "</span>"
        : '<span class="jest-frame">' + line + "</span>";
    }).join("\n");

    // los enlaces se apartan en marcadores para que el resaltado no toque sus atributos
    var links = [];
    var linkify = function (part) {
      return part.replace(FILE_RX, function (match, file, line) {
        links.push('<a href="#" class="jest-file-link" on-click="openLink" data-path="' + esc(file) +
          '" data-line="' + (Number(line) || 1) + '">' + match + "</a>");
        return "\u0000" + (links.length - 1) + "\u0000";
      });
    };
    head = linkify(head);
    stack = linkify(stack);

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
    svg: svg,
    paintIcons: paintIcons,
    icon: icon,
    statusKind: statusKind,
    duration: duration,
    percent: percent,
    formatMessage: formatMessage,
    notify: notify,
    send: send,
    watchState: watchState,
    prefs: prefs
  };
})();
