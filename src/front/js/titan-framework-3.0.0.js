/**
 * @class Titan Framework v3
 * @author edwinandeka@gmail.com (Edwin Ramiro Ospina Ruiz)
 * @version 3.0.0
 *
 * Contrato v3: vistas a 3 niveles (container/module/view), Titan.view async,
 * router por hash incluido, sin reactividad de prototipos ni eval.
 *
 * @license Derechos Reservados de Autor (C) DOWESOFT (dowesoft.com)
 */
"use strict";

/*=======================================================================================*/
/* Helpers internos — nada de extender prototipos globales (v1 contaminaba
 * Object.prototype y String.prototype; eso rompía librerías de terceros). */

var Titan = {};

Titan._norm = function (s) { return String(s == null ? "" : s).toLowerCase().trim(); };


/* id corto para instancias de vista */
function titanID() {
  return "_" + Math.random().toString(36).slice(2, 11);
}

/* capitalize interno (v1 lo colgaba de String.prototype) */
function titanCap(s) {
  s = String(s || "");
  return s.charAt(0).toUpperCase() + s.slice(1).toLowerCase();
}

/*=======================================================================================*/
/* Stores endurecidos: Object.create(null) — sin cadena de prototipos, inmunes
 * a proto-pollution y a colisiones con claves tipo "constructor". */

Titan.global = Object.create(null);
Titan.modules = Object.create(null);
Titan._defs = Object.create(null);          // key "c/m/v" -> definición registrada
Titan._renderSlot = Object.create(null);    // slotKey -> reqId vigente ("último gana")
Titan._abortBySlot = Object.create(null);   // slotKey -> AbortController
Titan._inflight = Object.create(null);      // "c/m/v" -> {xhr, promise, count} dedupe de render
Titan._reqSeq = 0;
Titan.__ctx = null;                         // contexto de carga para modules.create
Titan._currentInst = null;                  // vista cuyo código corre ahora (ata las bajas de Router.on)

/*=======================================================================================*/
/**
 * Titan.config — un único punto de arranque. En v1 la configuración vivía
 * regada (APP_NAME global, WebService.silentUrls en main.js, __DEBUG__ suelto).
 */
Titan._cfg = {
  base: null,            // carpeta base de la app: '/titan-demo/'

  /* null = automático: activo en local, apagado fuera. La app solo lo
   * declara si quiere forzar uno de los dos (debug:false en local para ver
   * la app como la ve el usuario, o debug:true en un servidor de pruebas). */
  debug: null,
  silentUrls: [],        // rutas de WebService que no muestran loader (glob con *)
  loaderDelay: 500,      // ms de gracia antes de ocultar el loader
  defaultSlot: "#render",
  onSessionExpired: null, // fn propia, o null = comportamiento por defecto

  /* Vista de arranque — la decide el SERVIDOR, que es el único que sabe si
   * hay sesión. Evita el parpadeo de pintar el login un instante antes de
   * descubrir que ya había sesión abierta.
   *   { container, module, view, params } */
  initialView: null,

  /* Ruta a la que cae el router cuando el hash viene vacío */
  defaultRoute: null,

  /* Si no hay sesión, Titan.start() guarda la ruta pedida para volver a
   * ella tras el login (el hash nunca llega al servidor) */
  hasSession: false,

  /* Traducciones (Titan.i18n). null = apagado: {{i18n.X}} no se procesa y
   * las apps que no lo usan no cambian en nada. Ver Titan.i18n más abajo.
   *   { enabled, defaultLanguage, fallbackLanguage, supportedLanguages,
   *     autoDetect, persistLanguage, global } */
  i18n: null,

  /* Prefijo de recursos (js/, css/, i18n). null = "//" + location.host + base.
   * Hace falta cuando la app no vive en un servidor HTTP propio, p.ej. en un
   * webview de VS Code, donde los archivos se sirven desde otra URI. */
  host: null,

  /* Transporte alternativo al backend PHP. null = el de siempre ($.ajax a
   * back/render.php y back/index.php). Un entorno sin PHP (webview de VS
   * Code, Electron…) entrega aquí cómo pedir vistas y hablar con su host:
   *   {
   *     render: function ({ container, module, view }) → Promise<{ html, css, js, i18n? }>,
   *     emit:   function (route, data) → Promise<respuesta>
   *   }
   * Lo que llega del host en sentido contrario se entrega con
   * WebService._receive(route, data). Ver WebService.emit / WebService.on. */
  transport: null
};

var __DEBUG__ = false;

Titan.config = function (opts) {
  opts = opts || {};
  for (var k in Titan._cfg) {
    if (Object.prototype.hasOwnProperty.call(opts, k)) Titan._cfg[k] = opts[k];
  }

  // base: explícita, o derivada de la URL (carpeta del index, no el archivo)
  var base = Titan._cfg.base;
  if (!base) base = location.pathname.replace(/[^\/]*$/, "");
  if (base.charAt(0) !== "/") base = "/" + base;
  if (base.charAt(base.length - 1) !== "/") base += "/";
  Titan._cfg.base = base;

  var host = Titan._cfg.host;
  if (host) {
    host = String(host);
    if (host.charAt(host.length - 1) !== "/") host += "/";
    Titan.host = host;
  } else {
    Titan.host = "//" + location.host + base;
  }

  // pre-compilar los globs de silentUrls UNA vez (v1 compilaba en cada petición)
  Titan._silentRx = (Titan._cfg.silentUrls || []).map(function (pattern) {
    if (typeof pattern !== "string" || !pattern) return null;
    var escaped = pattern.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*");
    return new RegExp("^" + escaped + "$");
  }).filter(Boolean);

  // debug sin declarar -> se decide por el host
  if (Titan._cfg.debug === null || Titan._cfg.debug === undefined) {
    Titan._cfg.debug = Titan.isLocal();
  }

  __DEBUG__ = !!Titan._cfg.debug;

  // después de Titan.host: el archivo global se pide contra él
  Titan.i18n._configure(Titan._cfg.i18n);
  return Titan;
};

/**
 * ¿Estamos en la máquina de desarrollo? Se mira hostname y no host porque
 * host lleva el puerto: "localhost:8080" no sería igual a "localhost".
 * La cadena vacía cubre abrir el archivo con file://
 */
Titan.isLocal = function () {
  var h = location.hostname;
  return h === "localhost" || h === "127.0.0.1" || h === "::1" || h === "";
};

Titan.debug = function (on) {
  __DEBUG__ = on !== false;
  Titan._cfg.debug = __DEBUG__;
  return __DEBUG__;
};

/**
 * Titan.start — arranca la aplicación con lo declarado en Titan.config().
 *
 *   Titan.config({ base, initialView, defaultRoute, hasSession }).start();
 *
 * Monta la vista inicial en el slot raíz, esperando al DOM si hace falta.
 * Si no hay sesión, guarda antes la ruta del hash para volver a ella tras
 * el login. Devuelve la promesa de la vista.
 */
Titan.start = function () {
  // Titan.i18n.setLanguage vuelve a llamar a start() para remontar el shell
  Titan._started = true;

  function boot() {
    var v = Titan._cfg.initialView;
    if (!v || !v.view) {
      console.warn("[Titan.start] falta initialView en Titan.config(): no hay nada que montar");
      return null;
    }
    // sin sesión: recordar a dónde quería ir (el hash no llega al servidor)
    if (!Titan._cfg.hasSession) Router.saveReturnTo();

    return Titan.view(v.container, v.module, v.view, Titan._cfg.defaultSlot, v.params || {});
  }

  if (document.readyState === "loading") {
    return new Promise(function (resolve) {
      document.addEventListener("DOMContentLoaded", function () { resolve(boot()); });
    });
  }
  return Promise.resolve(boot());
};

/*=======================================================================================*/
/**
 * Titan.i18n — traducciones por vista + un archivo global.
 *
 * Cada vista puede traer un cuarto archivo, "<vista>.i18n.json", que llega en
 * la MISMA respuesta del render (Genesis lo lee junto al html/css/js): no hay
 * petición extra, y la caché y el dedupe por c/m/v son los del render.
 * Todos los idiomas van juntos en cada clave:
 *
 *   { "BUTTONS": { "SAVE": { "en": "Save", "es": "Guardar" } } }
 *
 * En el HTML:  <button>{{i18n.BUTTONS.SAVE}}</button>
 * En el JS:    this.i18n("BUTTONS.SAVE", { name: "Ana" })
 *
 * Orden al montar: 1) {{i18n.X}} → texto (escapado)  2) {{param}} → valor.
 * Por eso una traducción puede llevar params ("Hola, {{name}}") y un param
 * nunca se traduce. Una traducción con {{i18n.OTRA}} dentro NO se resuelve.
 *
 * Búsqueda: idioma activo y luego el de respaldo; en cada uno, primero el
 * archivo de la vista y luego el global (la vista gana). Si no aparece,
 * queda "i18n.X" SIN llaves —visible, y el paso 2 ya no lo toca— con un
 * aviso en consola en desarrollo.
 *
 * El texto se escribe al montar y no recuerda de qué clave salió, así que
 * cambiar de idioma REMONTA la app (lo que no esté guardado en un
 * formulario se pierde). Cambiar de idioma es raro; a cambio, el texto
 * entra al DOM ya traducido, sin parpadeo y sin recorrer el DOM después.
 *
 * Los textos del propio framework (OK, Cancel, validación, sesión caducada)
 * salen de las claves TITAN.* del global, con el inglés de siempre si faltan.
 */
function i18nNorm(lang) {
  return String(lang == null ? "" : lang).trim().toLowerCase().replace(/_/g, "-");
}

Titan.i18n = {
  _on: false,
  _lang: null,
  _fallback: null,
  _supported: [],
  _persist: true,
  _storageKey: "titan.lang",
  _global: null,
  _views: Object.create(null),     // "c/m/v" -> diccionario de la vista
  _warned: Object.create(null),
  _ready: Promise.resolve(),       // el global; Titan.view lo espera antes de montar

  _configure: function (opts) {
    if (!opts || opts.enabled === false) {
      this._on = false;
      this._ready = Promise.resolve();
      return;
    }
    this._on = true;
    /* Por app (carpeta base), no por origen: dos apps en el mismo host
       (localhost/leads y localhost/titan-demo) comparten localStorage y una
       heredaría el idioma de la otra. */
    this._storageKey = "titan.lang:" + Titan._cfg.base;
    this._supported = (opts.supportedLanguages || []).map(i18nNorm).filter(Boolean);
    this._fallback = i18nNorm(opts.fallbackLanguage || opts.defaultLanguage || "en");
    this._persist = opts.persistLanguage !== false;

    var lang = null;
    if (this._persist) {
      try { lang = i18nNorm(localStorage.getItem(this._storageKey)); } catch (e) { }
    }
    if (!this._accepts(lang) && opts.autoDetect !== false) lang = this._detect();
    if (!this._accepts(lang)) lang = i18nNorm(opts.defaultLanguage) || this._fallback;
    this._apply(lang);

    // global: false = sin archivo global; por defecto "i18n.json" junto al index
    var file = opts.global === undefined ? "i18n.json" : opts.global;
    var self = this;
    this._ready = !file ? Promise.resolve() : fetch(Titan.host + file, { cache: "no-cache" })
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (json) { self._global = json && typeof json === "object" ? json : null; })
      .catch(function (e) { console.warn("[Titan.i18n] no se pudo leer " + file, e); });
  },

  _accepts: function (lang) {
    if (!lang) return false;
    return !this._supported.length || this._supported.indexOf(lang) >= 0;
  },

  /* El primero de navigator.languages que se admita; "pt-BR" cae a "pt". */
  _detect: function () {
    var list = navigator.languages && navigator.languages.length
      ? navigator.languages : [navigator.language];
    for (var i = 0; i < list.length; i++) {
      var l = i18nNorm(list[i]);
      if (this._accepts(l)) return l;
      var base = l.split("-")[0];
      if (this._accepts(base)) return base;
    }
    return null;
  },

  _apply: function (lang) {
    this._lang = lang;
    document.documentElement.setAttribute("lang", lang);
  },

  /* Nodo de un path "A.B.C" dentro de un diccionario. */
  _node: function (dict, path) {
    var parts = path.split(".");
    for (var i = 0; i < parts.length; i++) {
      if (dict == null || typeof dict !== "object") return null;
      dict = Object.prototype.hasOwnProperty.call(dict, parts[i]) ? dict[parts[i]] : null;
    }
    return dict;
  },

  /* Texto de un nodo { "en": …, "ES": … } en un idioma. Sin distinguir
     mayúsculas en el código, y "pt-br" acepta también "pt". */
  _pick: function (node, lang) {
    if (node == null || typeof node !== "object") return null;
    var want = [lang, lang.split("-")[0]];
    var keys = Object.keys(node);
    for (var w = 0; w < want.length; w++) {
      for (var k = 0; k < keys.length; k++) {
        if (i18nNorm(keys[k]) === want[w] && typeof node[keys[k]] === "string") return node[keys[k]];
      }
    }
    return null;
  },

  /* null si no existe en ningún idioma ni diccionario (sin avisar). */
  _lookup: function (key, viewKey) {
    var dicts = [viewKey ? this._views[viewKey] : null, this._global];
    var langs = this._lang === this._fallback ? [this._lang] : [this._lang, this._fallback];
    for (var l = 0; l < langs.length; l++) {
      for (var d = 0; d < dicts.length; d++) {
        if (!dicts[d]) continue;
        var v = this._pick(this._node(dicts[d], key), langs[l]);
        if (v != null) return v;
      }
    }
    return null;
  },

  /**
   * Texto de una clave ("BUTTONS.SAVE" o "i18n.BUTTONS.SAVE"). Las variables
   * {{name}} se rellenan con "vars" SIN escapar: quien lo pinte usa .text()
   * o escapa, como con cualquier dato.
   * @param {string} [viewKey] "c/m/v" — lo pasa this.i18n(); sin él, solo el global
   */
  translate: function (key, vars, viewKey) {
    key = String(key || "").replace(/^i18n\./, "");
    var text = this._on ? this._lookup(key, viewKey) : null;
    if (text == null) {
      if (this._on && __DEBUG__ && !this._warned[viewKey + "|" + key]) {
        this._warned[viewKey + "|" + key] = true;
        console.warn("[Titan.i18n] falta la clave " + key + " (" + this._lang + ")" + (viewKey ? " en " + viewKey : ""));
      }
      return "i18n." + key;
    }
    if (!vars) return text;
    return text.replace(/{{\s*(\w+)\s*}}/g, function (m, name) {
      return Object.prototype.hasOwnProperty.call(vars, name) && vars[name] != null ? String(vars[name]) : m;
    });
  },

  /* Para los textos del framework: la traducción si existe, si no "fallback". */
  text: function (key, fallback) {
    var v = this._on ? this._lookup(key, null) : null;
    return v == null ? fallback : v;
  },

  getLanguage: function () { return this._lang; },
  getLanguages: function () { return this._supported.slice(); },

  /**
   * Cambia el idioma, lo recuerda y REMONTA la app: el shell (que arranca
   * el Router en el hash actual) si se arrancó con Titan.start(), o la ruta
   * actual si solo corre el Router. Avisa por Titan.events "i18n:change" y
   * por window "titan:language" (detail.language).
   * @return {Promise<boolean>}
   */
  setLanguage: function (lang) {
    lang = i18nNorm(lang);
    if (!this._on) { console.warn("[Titan.i18n] desactivado en Titan.config()"); return Promise.resolve(false); }
    if (!this._accepts(lang)) { console.warn("[Titan.i18n] idioma no admitido: " + lang); return Promise.resolve(false); }
    if (lang === this._lang) return Promise.resolve(true);

    this._apply(lang);
    if (this._persist) {
      try { localStorage.setItem(this._storageKey, lang); } catch (e) { }
    }
    Titan.events.emit("i18n:change", { language: lang });
    try { window.dispatchEvent(new CustomEvent("titan:language", { detail: { language: lang } })); } catch (e) { }

    if (Titan._started) return Promise.resolve(Titan.start()).then(function () { return true; });
    if (Router._started) return Router.start().then(function () { return true; });
    return Promise.resolve(true);
  }
};

/*=======================================================================================*/
/**
 * Titan.styles — StyleManager con contador de referencias.
 * Un <style> por vista (key), compartido entre instancias; se retira del
 * documento cuando la última instancia lo suelta.
 */
Titan.styles = {
  _map: Object.create(null), // key -> { el, count, css }

  acquire: function (key, cssText) {
    var rec = this._map[key];
    if (rec) { rec.count++; return rec.el; }

    var el = document.createElement("style");
    el.type = "text/css";
    el.id = "style-" + key;
    el.textContent = cssText;
    document.head.appendChild(el);

    this._map[key] = { el: el, count: 1, css: cssText };
    return el;
  },

  release: function (key) {
    var rec = this._map[key];
    if (!rec) return;
    rec.count--;
    if (rec.count <= 0) {
      try { rec.el.remove(); } catch (e) { }
      delete this._map[key];
    }
  },

  /* actualizar contenido sin perder el elemento (dev / recarga de vista) */
  update: function (key, cssText) {
    var rec = this._map[key];
    if (rec) { rec.el.textContent = cssText; rec.css = cssText; return rec.el; }
    return this.acquire(key, cssText);
  }
};

/*=======================================================================================*/
/**
 * Titan.scopeCss — aísla el CSS de una vista bajo su contenedor.
 *
 * v1 usaba una sola regex que IGNORABA los at-rules: todo lo escrito dentro
 * de un @media quedaba sin scope y podía pisar a otras vistas. Aquí se
 * recorre con un scanner de llaves balanceadas y se recursa dentro de
 * @media/@supports/@container/@layer. @keyframes/@font-face/@page se dejan
 * intactos (no llevan selectores de elemento).
 *
 * Soporta :host, :host(...), :global(...) y ::titan-deep como la v1.
 */
Titan.scopeCss = function (src, hostSel) {
  if (!src) return "";

  // fuera comentarios
  src = src.replace(/\/\*[\s\S]*?\*\//g, "");

  // :host / :host(...)
  src = src.replace(/:host(\(([^)]+)\))?/g, function (_m, _g, inner) {
    return inner ? hostSel + inner : hostSel;
  });

  // :global(...) → se protege con un marcador y no se scopea
  var globals = [];
  src = src.replace(/:global\(([^)]+)\)/g, function (_m, gsel) {
    globals.push(gsel.trim());
    return "__TNG_GLOBAL_" + (globals.length - 1) + "__";
  });

  // ::ng-deep / ::titan-deep → rompe la barrera
  src = src.replace(/::ng-deep|::titan-deep/g, " ");

  function scopeSelector(list) {
    return list.split(",").map(function (sel) {
      sel = sel.trim();
      if (!sel) return sel;
      if (sel.indexOf("__TNG_GLOBAL_") >= 0) return sel;    // marcado :global
      if (/^(html|body|:root)\b/.test(sel)) return sel;     // raíces, no se tocan
      if (sel.indexOf(hostSel) === 0) return sel;           // ya viene con host
      return hostSel + " " + sel;
    }).join(", ");
  }

  function walk(css) {
    var out = "", i = 0;
    while (i < css.length) {
      var open = css.indexOf("{", i);
      if (open < 0) { out += css.slice(i); break; }

      var sel = css.slice(i, open).trim();

      // cierre balanceado del bloque
      var depth = 1, j = open + 1;
      while (j < css.length && depth > 0) {
        if (css[j] === "{") depth++;
        else if (css[j] === "}") depth--;
        j++;
      }
      var body = css.slice(open + 1, j - 1);

      if (sel.charAt(0) === "@") {
        if (/^@(media|supports|container|layer)\b/.test(sel)) {
          out += sel + "{" + walk(body) + "}";              // ← el fix: recursión
        } else {
          out += sel + "{" + body + "}";                    // keyframes, font-face…
        }
      } else if (sel) {
        out += scopeSelector(sel) + "{" + body + "}";
      }
      i = j;
    }
    return out;
  }

  var out = walk(src);
  out = out.replace(/__TNG_GLOBAL_(\d+)__/g, function (_m, i) { return globals[+i]; });
  return out;
};

/*=======================================================================================*/
/**
 * Titan.gc — registro de instancias vivas + limpieza al salir del DOM.
 *
 * Un único MutationObserver (activo SIEMPRE — en v1 estaba dentro de
 * if (!__DEBUG__) y en modo debug no se limpiaba nada). El contador de
 * estilos vive en Titan.styles; aquí solo se suelta la referencia.
 */
Titan.gc = {
  _byId: Object.create(null), // idContainer -> { el, inst, styleKey }

  register: function (id, el, inst, styleKey) {
    this._byId[id] = { el: el, inst: inst, styleKey: styleKey };
  },

  cleanupById: function (id) {
    var hit = this._byId[id];
    if (!hit) return;
    try {
      Titan.destroy(hit.el, hit.inst);
      if (hit.styleKey) Titan.styles.release(hit.styleKey);
    } finally {
      delete this._byId[id];
    }
  }
};

(function setupTitanObserver() {
  if (typeof MutationObserver === "undefined") return;

  function collectViews(node) {
    var found = [];
    if (node.nodeType !== 1) return found;
    if (node.hasAttribute && node.hasAttribute("data-titan-view")) found.push(node);
    if (node.querySelectorAll) {
      var inner = node.querySelectorAll("[data-titan-view]");
      for (var i = 0; i < inner.length; i++) found.push(inner[i]);
    }
    return found;
  }

  var obs = new MutationObserver(function (mutations) {
    for (var m = 0; m < mutations.length; m++) {
      var removed = mutations[m].removedNodes;
      for (var r = 0; r < removed.length; r++) {
        var views = collectViews(removed[r]);
        // interior primero: las sub-vistas se limpian antes que su padre
        for (var v = views.length - 1; v >= 0; v--) {
          if (views[v].id) Titan.gc.cleanupById(views[v].id);
        }
      }
    }
  });

  function start() { obs.observe(document.body, { childList: true, subtree: true }); }
  if (document.body) start();
  else document.addEventListener("DOMContentLoaded", start);
})();

/*=======================================================================================*/
/**
 * Titan.errors — fuente por archivo + reporte con contexto.
 * En v1 había UNA global __ERROR_CODE__ con el último archivo cargado: si el
 * error saltaba async más tarde, el overlay mostraba el código de OTRO archivo.
 */
Titan.errors = {
  _files: Object.create(null), // "container/module/view" -> código fuente

  remember: function (fileLabel, code) { this._files[fileLabel] = code; },

  frame: function (fileLabel, lineNo) {
    var src = this._files[fileLabel];
    if (!src || !lineNo) return "";
    var lines = src.split("\n");
    var out = [];
    for (var i = Math.max(0, lineNo - 4); i < Math.min(lines.length, lineNo + 3); i++) {
      out.push((i + 1 === lineNo ? " >> " : "    ") + (i + 1) + " | " + lines[i]);
    }
    return out.join("\n");
  },

  /**
   * new Function antepone su propia cabecera al cuerpo, así que la línea que
   * reporta el motor va desplazada respecto al archivo real de la vista. El
   * desfase se MIDE al arrancar en vez de darlo por supuesto, porque depende
   * del motor y de cómo formatee esa cabecera.
   */
  _fnOffset: (function () {
    try {
      // el throw va en la línea 3 del cuerpo, y el sourceURL permite
      // reconocer ESTE marco del stack sin confundirlo con otro
      new Function("\n\nthrow new Error('titan-probe');\n//# sourceURL=titan-probe.js")();
    } catch (e) {
      var m = /titan-probe\.js:(\d+)/.exec(e.stack || "");
      if (m) return parseInt(m[1], 10) - 3;
    }
    return 2; // V8: "function anonymous(args\n) {\n"
  })(),

  /** pasa una línea reportada por el motor a línea del archivo de la vista */
  normalizeLine: function (raw) {
    var n = parseInt(raw, 10);
    if (!n) return 0;
    return Math.max(1, n - this._fnOffset);
  },

  /** línea del error dentro del JS de la vista, sacada del stack */
  lineFromStack: function (err, fileLabel) {
    if (!err || !err.stack) return 0;
    // el sourceURL que pone Titan.view: titan-view://container/module/view.js
    var rx = new RegExp("titan-view://" + String(fileLabel).replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "\\.js:(\\d+)");
    var m = rx.exec(err.stack);
    if (m) return this.normalizeLine(m[1]);
    m = /:(\d+):\d+/.exec(err.stack);
    return m ? this.normalizeLine(m[1]) : 0;
  },

  /**
   * Panel de error a pantalla completa — solo con Titan.debug().
   *
   * Muestra qué falló, en qué vista y en qué línea, con el código alrededor
   * y la línea culpable resaltada.
   *
   * Sobre v1: aquel leía UNA global con el último archivo cargado, así que
   * un error asíncrono enseñaba el código de OTRO archivo. Aquí el fuente se
   * guarda por vista (_files) y se muestra el que corresponde. Además solo
   * hay un panel a la vez: v1 apilaba uno por cada error.
   */
  overlay: function (err, ctx) {
    ctx = ctx || {};
    var label = ctx.fileLabel || "?";
    var lineNo = ctx.lineNo || this.lineFromStack(err, label);
    var src = this._files[label];

    var old = document.querySelector(".titan-error-view");
    if (old) old.remove();

    var view = document.createElement("div");
    view.className = "titan-error-view";

    var panel = document.createElement("div");
    panel.className = "titan-error-view-panel";

    // cabecera
    var head = document.createElement("div");
    head.className = "titan-error-view-head";
    var h = document.createElement("h1");
    h.className = "titan-error-view-title";
    h.textContent = ctx.human || "Error";
    var where = document.createElement("p");
    where.className = "titan-error-view-where";
    where.textContent = label + (lineNo ? ":" + lineNo : "");
    var close = document.createElement("button");
    close.className = "titan-error-view-close";
    close.textContent = "×";
    close.title = "Cerrar (Esc)";
    head.appendChild(h);
    head.appendChild(where);
    head.appendChild(close);

    // mensaje
    var msg = document.createElement("p");
    msg.className = "titan-error-view-message";
    msg.textContent = String((err && (err.message || err.toString())) || err);

    panel.appendChild(head);
    panel.appendChild(msg);

    // código alrededor de la línea culpable
    if (src && lineNo) {
      var lines = src.split("\n");
      var code = document.createElement("div");
      code.className = "titan-error-view-code";

      var desde = Math.max(0, lineNo - 6);
      var hasta = Math.min(lines.length, lineNo + 5);
      for (var i = desde; i < hasta; i++) {
        var row = document.createElement("div");
        row.className = "titan-error-view-line" + (i + 1 === lineNo ? " titan-error-view-line-bad" : "");
        var num = document.createElement("span");
        num.className = "titan-error-view-num";
        num.textContent = String(i + 1);
        var s = document.createElement("span");
        s.className = "titan-error-view-src";
        s.textContent = lines[i];
        row.appendChild(num);
        row.appendChild(s);
        code.appendChild(row);
      }
      panel.appendChild(code);
    }

    if (err && err.stack) {
      var stack = document.createElement("pre");
      stack.className = "titan-error-view-stack";
      stack.textContent = err.stack;
      panel.appendChild(stack);
    }

    var hint = document.createElement("p");
    hint.className = "titan-error-view-hint";
    hint.textContent = "Este panel solo aparece con Titan.debug() activo.";
    panel.appendChild(hint);

    view.appendChild(panel);

    function cerrar() {
      view.remove();
      document.removeEventListener("keydown", onKey);
    }
    function onKey(e) { if (e.key === "Escape") cerrar(); }
    close.addEventListener("click", cerrar);
    view.addEventListener("click", function (e) { if (e.target === view) cerrar(); });
    document.addEventListener("keydown", onKey);

    document.body.appendChild(view);
    return view;
  },

  report: function (err, ctx) {
    ctx = ctx || {};
    var label = ctx.fileLabel || "?";
    console.error("[Titan] " + (ctx.human || "Error") + " (" + label + ")", err);

    var lineNo = this.lineFromStack(err, label);
    if (lineNo) {
      var frame = this.frame(label, lineNo);
      if (frame) console.error(frame);
    }

    // en desarrollo, además del log, el panel en pantalla
    if (__DEBUG__) this.overlay(err, ctx);
  }
};

/*=======================================================================================*/
/**
 * loadScript / loadCSS — carga bajo demanda con caché de PROMESA.
 * v1 cacheaba una bandera que se ponía al terminar: dos llamadas simultáneas
 * al mismo recurso insertaban dos <script>. Cacheando la promesa, la segunda
 * llamada espera a la primera.
 */
var _resourceCache = Object.create(null); // url -> Promise

/* absoluta = CDN (https://…, //…) o desde la raíz del sitio (/…).
 * El resto se resuelve contra js/ o css/ de la app. */
function isAbsoluteUrl(src) {
  return /^(https?:)?\/\//.test(src) || src.charAt(0) === "/";
}

function loadScript(scriptName) {
  var url = isAbsoluteUrl(scriptName) ? scriptName : Titan.host + "js/" + scriptName;
  if (_resourceCache[url]) return _resourceCache[url];

  _resourceCache[url] = new Promise(function (resolve, reject) {
    var s = document.createElement("script");
    s.src = url;
    s.onload = function () { resolve(url); };
    s.onerror = function () {
      delete _resourceCache[url]; // un fallo no envenena la caché
      reject(new Error("Error al cargar el script " + url));
    };
    document.head.appendChild(s);
  });
  return _resourceCache[url];
}

function loadCSS(cssName) {
  var url = isAbsoluteUrl(cssName) ? cssName : Titan.host + "css/" + cssName;
  if (_resourceCache[url]) return _resourceCache[url];

  _resourceCache[url] = new Promise(function (resolve, reject) {
    var l = document.createElement("link");
    l.rel = "stylesheet";
    l.href = url;
    l.onload = function () { resolve(url); };
    l.onerror = function () {
      delete _resourceCache[url];
      reject(new Error("Error al cargar el css " + url));
    };
    document.head.appendChild(l);
  });
  return _resourceCache[url];
}

/*=======================================================================================*/
/**
 * Titan.loader — con contador de peticiones activas (versión template).
 * El loader solo se oculta cuando la ÚLTIMA petición termina, y tras un
 * pequeño delay: con varias llamadas seguidas no parpadea.
 */
Titan.loader = {
  _activeRequests: 0,
  _hideTimeout: null,

  show: function () {
    this._activeRequests++;
    if (this._hideTimeout) {
      clearTimeout(this._hideTimeout);
      this._hideTimeout = null;
    }
    var el = document.getElementById("loader-content");
    if (el) el.style.display = "";
  },

  hide: function () {
    this._activeRequests = Math.max(0, this._activeRequests - 1);
    if (this._hideTimeout) {
      clearTimeout(this._hideTimeout);
      this._hideTimeout = null;
    }
    this._hideTimeout = setTimeout(() => {
      if (this._activeRequests === 0) {
        const el = document.getElementById("loader-content");
        if (el) el.style.display = "none";
      }
      this._hideTimeout = null;
    }, Titan._cfg.loaderDelay);
  },

  forceHide: function () {
    this._activeRequests = 0;
    if (this._hideTimeout) {
      clearTimeout(this._hideTimeout);
      this._hideTimeout = null;
    }
    var el = document.getElementById("loader-content");
    if (el) el.style.display = "none";
  }
};

/*=======================================================================================*/
/**
 * Sesión caída — un solo punto de aterrizaje.
 * v1 hacía location.reload() inline dentro de WebService; aquí se emite un
 * evento y el manejador por defecto (reemplazable vía config.onSessionExpired)
 * decide. Una sola reacción por página aunque lleguen varias respuestas.
 */
var _sessionExpiredHandled = false;

Titan._sessionExpired = function (origin) {
  if (_sessionExpiredHandled) return;
  _sessionExpiredHandled = true;

  try {
    window.dispatchEvent(new CustomEvent("titan:session-expired", { detail: { origin: origin } }));
  } catch (e) { }

  if (typeof Titan._cfg.onSessionExpired === "function") {
    Titan._cfg.onSessionExpired(origin);
    return;
  }
  // por defecto: avisar y recargar para aterrizar en el login limpio
  if (Titan.ui) {
    Titan.ui.dialog({
      title: Titan.i18n.text("TITAN.SESSION.TITLE", "Sesión finalizada"),
      body: Titan.i18n.text("TITAN.SESSION.BODY", "La sesión ha caducado, por favor ingrese nuevamente."),
      type: "warning",
      ok: Titan.i18n.text("TITAN.OK", "Aceptar")
    }).then(function () { location.reload(); });
  } else {
    location.reload();
  }
};

/* traduce los formatos legacy de error del backend a UNO solo */
Titan._envelope = function (data) {
  if (data == null) return { ok: false, data: null, error: { code: "EMPTY", message: "Respuesta vacía" } };
  if (data.SESSION_ERROR || data.session_expired) {
    return { ok: false, data: data, error: { code: "SESSION", message: "Sesión caducada" } };
  }
  if (data.StatusResult && String(data.StatusResult).toUpperCase() !== "OK") {
    return {
      ok: false, data: data,
      error: { code: data.StatusResult, message: data.ErrorMessage || data.error || "Error del servidor" }
    };
  }
  return { ok: true, data: data, error: null };
};

/*=======================================================================================*/
/**
 * WebService — peticiones al backend clásico (back/index.php?ruta).
 *
 * Mejoras v3 (base: postV2 de donnasales):
 *  - retry con backoff exponencial, solo en fallos reintentabales
 *    (timeout / red caída / 5xx / 408 / 429) — v1 solo reintentaba timeout
 *    reenviando el propio objeto de configuración de jQuery.
 *  - loader emparejado: UN show antes y UN hide en always (v1 llamaba hide
 *    en error Y en always, desbalanceando el contador).
 *  - abortSignal opcional (jQuery no habla signal; se conecta a mano).
 *  - print_var y parsererror sin inyectar HTML crudo en un modal.
 */
var WebService = {

  _isSilent: function (route) {
    if (!route || !Titan._silentRx) return false;
    for (var i = 0; i < Titan._silentRx.length; i++) {
      if (Titan._silentRx[i].test(route)) return true;
    }
    return false;
  },

  /**
   * @param {Object} params  { route, loading?, retry?, backoffBase?, abortSignal?, ...datos }
   * @return {Promise} resuelve con la respuesta del servidor
   */
  post: function (params) {
    params = params || {};
    var route = params.route ? String(params.route) : "";
    if (!route) return Promise.reject(new Error("WebService.post: 'route' es requerido"));

    /* Con transporte propio no hay back/index.php detrás: fallar aquí con la
       causa es mejor que un error de red críptico, y mejor que un alias
       silencioso (la misma llamada significaría dos cosas distintas). */
    if (Titan._cfg.transport) {
      var msg = "[Titan] WebService.post no existe en este entorno (no hay backend HTTP): " +
        "usa WebService.emit('" + route + "', datos)";
      console.error(msg);
      return Promise.reject(new Error(msg));
    }

    var retry = typeof params.retry === "number" ? params.retry : 2;
    var backoffBase = typeof params.backoffBase === "number" ? params.backoffBase : 350;
    var abortSignal = params.abortSignal || null;
    var showLoading = params.loading !== false && !this._isSilent(route);

    // el payload viaja limpio: sin claves de control
    var payload = {};
    for (var k in params) {
      if (!Object.prototype.hasOwnProperty.call(params, k)) continue;
      if (k === "loading" || k === "retry" || k === "backoffBase" || k === "abortSignal") continue;
      payload[k] = params[k];
    }

    if (showLoading) Titan.loader.show();

    var jqXHR = null;
    var aborted = false;
    if (abortSignal) {
      var onAbort = function () {
        aborted = true;
        if (jqXHR && jqXHR.readyState !== 4) jqXHR.abort();
      };
      if (abortSignal.aborted) onAbort();
      else abortSignal.addEventListener("abort", onAbort, { once: true });
    }

    function attempt(n) {
      return new Promise(function (resolve, reject) {
        if (aborted) { reject({ aborted: true }); return; }

        jqXHR = $.ajax({
          url: Titan.host + "back/index.php?" + route,
          type: "POST",
          dataType: "json",
          xhrFields: { withCredentials: true },
          // Anti-CSRF: el token de sesión que index.php publicó en window.CSRF
          // viaja en una cabecera propia. Una cabecera así no la puede fijar un
          // <form> de otro origen, de modo que exigirla ya frena el envío
          // cross-site; el backend además comprueba que el valor coincida. Es
          // defensa en profundidad sobre SameSite=Lax, no sustituye a la cookie.
          headers: window.CSRF ? { "X-CSRF-Token": window.CSRF } : {},
          data: payload
        });

        jqXHR.done(function (data, textStatus, req) {
          var env = Titan._envelope(data);

          if (env.error && env.error.code === "SESSION") {
            Titan._sessionExpired("post:" + route);
          }
          if (data && data.print_var) {
            // depuración del backend: consola, no un modal con HTML crudo
            console.log("[WebService] print_var (" + route + "):", data.print_var);
          }
          resolve(data);
        });

        jqXHR.fail(function (xhr, textStatus) {
          if (aborted || textStatus === "abort") { reject({ aborted: true }); return; }

          if (textStatus === "parsererror") {
            Titan.errors.report(
              new Error("Respuesta no-JSON del servidor"),
              { fileLabel: route, human: "El servidor respondió algo que no es JSON" }
            );
            if (__DEBUG__) console.error("[WebService] cuerpo:", xhr.responseText);
            reject({ status: xhr.status, textStatus: textStatus, body: xhr.responseText });
            return;
          }

          var status = xhr && xhr.status;
          var retriable = textStatus === "timeout" || status === 0 ||
            status >= 500 || status === 408 || status === 429;

          if (retriable && n < retry) {
            var delay = Math.round(backoffBase * Math.pow(2, n));
            if (__DEBUG__) console.warn("[WebService] reintento " + (n + 1) + " de " + route + " en " + delay + "ms");
            setTimeout(function () { attempt(n + 1).then(resolve, reject); }, delay);
          } else {
            reject({ status: status, textStatus: textStatus });
          }
        });
      });
    }

    var p = attempt(0);
    // hide EXACTAMENTE una vez, pase lo que pase
    if (showLoading) {
      p.then(function () { Titan.loader.hide(); }, function () { Titan.loader.hide(); });
    }
    return p;
  },

  /**
   * emit — mensaje al host por el transporte de Titan.config (webview de VS
   * Code, Electron…). Es el equivalente de post cuando no hay HTTP:
   *
   *   WebService.emit("jest/run", { file }).then((data) => {
   *     if (data.StatusResult !== "OK") { Titan.ui.toast(data.ErrorMessage, "error"); return; }
   *     this.pintar(data.results);
   *   });
   *
   * SIEMPRE resuelve con un sobre como el de post: lo que devuelva el handler
   * del host; { StatusResult: "OK" } si no devolvió nada; o
   * { StatusResult: "FAILURE", ErrorMessage } si falló. Solo rechaza al
   * abortar ({ aborted: true }) o sin transporte configurado.
   *
   * @param {string} route
   * @param {*}      [data]
   * @param {Object} [opts]  { loading?, abortSignal? } — sin retry: no hay red que falle
   * @return {Promise}
   */
  emit: function (route, data, opts) {
    opts = opts || {};
    route = route ? String(route) : "";
    if (!route) return Promise.reject(new Error("WebService.emit: 'route' es requerido"));

    var transport = Titan._cfg.transport;
    if (!transport || typeof transport.emit !== "function") {
      var msg = "[Titan] WebService.emit necesita un transporte: Titan.config({ transport })." +
        " En una app web con PHP usa WebService.post({ route: '" + route + "' })";
      console.error(msg);
      return Promise.reject(new Error(msg));
    }

    var signal = opts.abortSignal || null;
    if (signal && signal.aborted) return Promise.reject({ aborted: true });

    var showLoading = opts.loading !== false && !this._isSilent(route);
    if (showLoading) Titan.loader.show();

    var p = new Promise(function (resolve, reject) {
      if (signal) signal.addEventListener("abort", function () { reject({ aborted: true }); }, { once: true });

      Promise.resolve().then(function () {
        return transport.emit(route, data === undefined ? null : data);
      }).then(function (res) {
        resolve(res === undefined || res === null ? { StatusResult: "OK" } : res);
      }, function (e) {
        resolve({ StatusResult: "FAILURE", ErrorMessage: (e && e.message) || String(e) });
      });
    });

    if (showLoading) {
      p.then(function () { Titan.loader.hide(); }, function () { Titan.loader.hide(); });
    }
    return p;
  },

  /**
   * on — escucha lo que el host emite (panel.emit("jest/progress", …)).
   * Va por Titan.events, así que dentro de onInit/ready la baja se ata sola
   * a la vista, igual que Router.on. Varios listeners por ruta son válidos.
   * @return {Function} baja manual
   */
  on: function (route, handler) {
    return Titan.events.on("ws:" + route, handler);
  },

  off: function (route, handler) {
    Titan.events.off("ws:" + route, handler);
  },

  /* Punto de entrada del transporte: lo llama el bridge al recibir un evento. */
  _receive: function (route, data) {
    Titan.events.emit("ws:" + route, data);
  },

  get: function (webService, type) {
    return Promise.resolve($.ajax({
      url: Titan.host + "back/index.php/" + webService,
      type: "GET",
      dataType: type,
      xhrFields: { withCredentials: true }
    }));
  }
};

/*=======================================================================================*/
/**
 * Titan.modules — registro a 3 niveles: container / module / view.
 * El módulo se declara igual que siempre; container/module/view se toman de
 * la definición o, si faltan, del contexto de la vista que se está cargando.
 */
Titan.modules.create = function (def) {
  if (!def || typeof def !== "object") {
    Titan.errors.report(new Error("Titan.modules.create: definición inválida"), { human: "modules.create sin objeto" });
    return null;
  }

  var ctx = Titan.__ctx;
  var c, m, v;

  if (ctx) {
    /* Dentro de una carga de vista la identidad la pone el FRAMEWORK: la
     * pidió a containers/<container>/<module>/<view>/, así que ya la sabe.
     * La vista no repite nada:  Titan.modules.create({ ready: ... })
     *
     * Si aun así se declara y no coincide, es un typo: se avisa y manda la
     * carpeta — registrar bajo otra clave dejaría la vista sin módulo. */
    c = ctx.container; m = ctx.module; v = ctx.view;

    var declared = ["container", "module", "view"].filter(function (k) {
      return def[k] !== undefined && Titan._norm(def[k]) !== ctx[k];
    });
    if (declared.length) {
      console.warn(
        "[Titan.modules.create] " + declared.join(", ") + " no coincide" +
        " con la carpeta " + c + "/" + m + "/" + v + " — se ignora lo declarado." +
        " Puedes omitir estas claves: la ruta ya las define."
      );
    }
  } else {
    /* Fuera de una vista (p.ej. un módulo suelto en main.js) sí hay que
     * decir quién es. */
    c = Titan._norm(def.container || "default");
    m = Titan._norm(def.module || "default");
    v = Titan._norm(def.view || def.name);

    if (!v) {
      // v1 aquí llamaba Titan.Message.error (con M) — reventaba en vez de avisar
      Titan.errors.report(
        new Error("Titan.modules.create: fuera de una vista hay que indicar 'view'"),
        { human: "Módulo sin nombre" }
      );
      return null;
    }
  }

  if (!Titan.modules[c]) Titan.modules[c] = Object.create(null);
  if (!Titan.modules[c][m]) Titan.modules[c][m] = Object.create(null);
  Titan.modules[c][m][v] = def;
  Titan._defs[c + "/" + m + "/" + v] = def;
  return def;
};

Titan.modules.get = function (q) {
  q = q || {};
  var c = Titan._norm(q.container || "default");
  var m = Titan._norm(q.module || "default");
  var v = Titan._norm(q.view);
  if (!v) return (Titan.modules[c] && Titan.modules[c][m]) || null;
  return (Titan.modules[c] && Titan.modules[c][m] && Titan.modules[c][m][v]) || null;
};

/*=======================================================================================*/
/**
 * Titan.ns — azúcar de acceso: Titan.ns.app.users.list
 * Si el módulo no existe, avisa con las claves disponibles (pista de typo).
 */
Titan.ns = new Proxy({}, {
  get: function (_t, container) {
    return new Proxy({}, {
      get: function (_t2, module) {
        return new Proxy({}, {
          get: function (_t3, view) {
            var result = Titan.modules.get({ container: container, module: module, view: view });
            if (!result) {
              var c = Titan._norm(container), m = Titan._norm(module);
              console.warn(
                "[Titan.ns] Módulo no encontrado: " + container + "/" + module + "/" + view +
                "\n  containers: [" + Object.keys(Titan.modules).join(", ") + "]" +
                "\n  modules:    [" + Object.keys(Titan.modules[c] || {}).join(", ") + "]" +
                "\n  views:      [" + Object.keys((Titan.modules[c] || {})[m] || {}).join(", ") + "]"
              );
            }
            return result;
          }
        });
      }
    });
  }
});

/*=======================================================================================*/
/* Helpers de params — sin coerción mágica (un id "042" no debe volverse 42):
 * la vista pide el tipo explícitamente: params.int('page', 1). */
function attachParamHelpers(params) {
  var helpers = {
    int: function (name, def) {
      var n = parseInt(params[name], 10);
      return isNaN(n) ? (def !== undefined ? def : 0) : n;
    },
    num: function (name, def) {
      var n = parseFloat(params[name]);
      return isNaN(n) ? (def !== undefined ? def : 0) : n;
    },
    bool: function (name, def) {
      var v = params[name];
      if (v === undefined || v === null || v === "") return def !== undefined ? def : false;
      return v === true || v === "true" || v === "1" || v === 1;
    },
    str: function (name, def) {
      var v = params[name];
      return v === undefined || v === null ? (def !== undefined ? def : "") : String(v);
    }
  };
  for (var k in helpers) {
    if (!Object.prototype.hasOwnProperty.call(params, k)) {
      Object.defineProperty(params, k, { value: helpers[k], enumerable: false, configurable: true });
    }
  }
  return params;
}

/*=======================================================================================*/
/* slot: clave estable del contenedor destino (para abort y "último gana") */
function ensureSlotKey($el) {
  var el = $el[0];
  if (!el) return "_no_slot_";
  if (el.id) return el.id;
  var key = el.getAttribute("data-titan-slot");
  if (!key) {
    key = "slot" + titanID();
    el.setAttribute("data-titan-slot", key);
  }
  return key;
}

/* dedupe de peticiones de render: mismo c/m/v en vuelo -> misma petición */
function fetchRender(key, post, controller) {
  var rec = Titan._inflight[key];
  if (rec) {
    rec.count++;
    return rec.promise;
  }

  var xhr = null;
  var promise;
  var transport = Titan._cfg.transport;

  if (transport && typeof transport.render === "function") {
    /* Sin PHP: el host entrega los archivos de la vista. El contrato de la
       respuesta es el mismo de Genesis ({ html, css, js, i18n }), así que todo
       lo que viene después en Titan.view no se entera del cambio. */
    promise = Promise.resolve().then(function () {
      return transport.render({ container: post.container, module: post.module, view: post.view });
    }).then(null, function (e) {
      throw { status: 0, textStatus: (e && e.message) || String(e) };
    });
  } else {
    xhr = $.ajax({
      url: Titan.host + "back/render.php",
      type: "POST",
      dataType: "json",
      xhrFields: { withCredentials: true },
      data: post
    });

    promise = new Promise(function (resolve, reject) {
      xhr.done(function (data) { resolve(data); });
      xhr.fail(function (x, textStatus) { reject({ status: x && x.status, textStatus: textStatus }); });
    });
  }

  rec = Titan._inflight[key] = { xhr: xhr, promise: promise, count: 1 };
  promise.then(function () { delete Titan._inflight[key]; },
    function () { delete Titan._inflight[key]; });

  // el abort del slot solo aborta la red si nadie más espera esta vista
  if (controller) {
    controller.signal.addEventListener("abort", function () {
      rec.count--;
      if (rec.count <= 0 && xhr && xhr.readyState !== 4) xhr.abort();
    }, { once: true });
  }
  return promise;
}

/**
 * Carga las librerías que una vista declara en `scripts` / `styles`.
 *
 * Los ESTILOS van en paralelo: loadCSS inserta el <link> al llamarlo, así
 * que el orden en el <head> —y por tanto la cascada— es el de la lista, sin
 * importar cuál termine antes de descargar.
 *
 * Los SCRIPTS van EN SERIE, uno esperando al anterior. Un <script> insertado
 * por JavaScript se ejecuta en cuanto llega, no en el orden en que se
 * insertó: lanzarlos a la vez haría que c3 corriera antes que d3 en cuanto
 * d3 tardara un poco más, y reventaría.
 *
 * Si una librería falla se avisa y se continúa: la vista pinta su HTML y el
 * error queda registrado con su causa real, en vez de un críptico
 * "moment is not defined" dentro de ready().
 */
function loadViewDeps(def, fileLabel) {
  var chain = Promise.resolve();
  if (!def) return chain;

  if (Array.isArray(def.styles) && def.styles.length) {
    chain = chain.then(function () { return Promise.all(def.styles.map(loadCSS)); });
  }

  if (Array.isArray(def.scripts) && def.scripts.length) {
    def.scripts.forEach(function (src) {
      chain = chain.then(function () { return loadScript(src); });
    });
  }

  return chain.catch(function (e) {
    Titan.errors.report(e, {
      fileLabel: fileLabel,
      human: "No se pudo cargar una librería declarada por la vista"
    });
  });
}

/*=======================================================================================*/
/**
 * Titan.view — carga una vista en un slot. EL corazón del framework.
 *
 * @param {string} container   contenedor lógico ('app', 'shared', ...)
 * @param {string} module      módulo
 * @param {string} view        vista
 * @param {string|Element|jQuery} [target]  slot destino (default: config.defaultSlot)
 * @param {Object} [params]    parámetros para la vista
 * @return {Promise<instancia|null>}  null si la carga fue superada por otra más nueva
 *
 * Garantías v3 que v1 no daba:
 *  - async de verdad: TODO camino resuelve o rechaza (v1 solo .done, el fallo
 *    era silencio).
 *  - "último gana" por slot: si se piden dos vistas al mismo slot, la vieja
 *    se descarta aunque su respuesta llegue después.
 *  - abort: pedir una vista nueva cancela la carga anterior de ese slot.
 *  - el JS corre con new Function + sourceURL (errores con archivo:línea
 *    reales), no eval.
 */
Titan.view = function (container, module, view, target, params) {
  var c = Titan._norm(container);
  var m = Titan._norm(module);
  var v = Titan._norm(view);
  params = attachParamHelpers(params || {});

  if (performance && performance.mark) {
    try { performance.mark("titan:" + c + "/" + m + "/" + v + ":start"); } catch (e) { }
  }
  if (__DEBUG__) console.log("[Titan.view] " + c + "/" + m + "/" + v, params);

  // resolver el slot destino
  var $target;
  if (target instanceof $) $target = target;
  else if (typeof target === "string" && target.trim()) {
    var s = target.trim();
    $target = (s.charAt(0) === "#" || s.charAt(0) === ".") ? $(s) : $("#" + s);
  } else if (target && target.nodeType === 1) $target = $(target);
  else $target = $(Titan._cfg.defaultSlot);

  if (!$target.length) {
    console.warn("[Titan.view] slot destino no encontrado; usando " + Titan._cfg.defaultSlot);
    $target = $(Titan._cfg.defaultSlot);
  }

  var slotKey = ensureSlotKey($target);
  var reqId = ++Titan._reqSeq;
  Titan._renderSlot[slotKey] = reqId;

  var prev = Titan._abortBySlot[slotKey];
  var controller = typeof AbortController !== "undefined" ? new AbortController() : null;
  Titan._abortBySlot[slotKey] = controller;

  function isCurrent() { return Titan._renderSlot[slotKey] === reqId; }

  /* Apuntarse a la petición ANTES de abortar la anterior.
     Al revés se mataban entre sí cuando las dos pedían la misma vista: la
     petición está compartida (dedupe por c/m/v) y lleva un contador de
     interesados; si se aborta la anterior cuando el contador todavía vale 1,
     se corta la red justo antes de que la nueva se sume, y ninguna monta. */
  var pending = fetchRender(c + "/" + m + "/" + v, {
    render: "TITAN_RENDER_VIEW",
    container: c,
    module: m,
    view: v
  }, controller);

  // ahora sí: lo que el slot tuviera en vuelo ya no interesa
  if (prev) { try { prev.abort(); } catch (e) { } }

  /* El global de i18n se pide en Titan.config; aquí solo se espera (ya
     resuelto, cuesta una microtarea). Nunca rechaza: si falla, se monta sin él. */
  return Promise.all([pending, Titan.i18n._ready]).then(function (res) {
    var data = res[0];

    if (!isCurrent()) return null; // llegó tarde: otro render ganó el slot

    var env = Titan._envelope(data);
    if (env.error && env.error.code === "SESSION") {
      Titan._sessionExpired("view:" + c + "/" + m + "/" + v);
      return null;
    }

    /* El servidor sustituyó la vista pedida por el login porque no hay
       sesión (`login_redirect`). Si la página ARRANCÓ con sesión, eso no es
       una redirección: es una sesión que murió con la app abierta (caducó,
       se cerró en otra pestaña o en otra app). Montar ese login sería
       pintarlo dentro del shell; se trata como cualquier sesión caducada,
       con su reacción única por página. Sin sesión al arrancar, el login
       ES la respuesta correcta (enlace profundo antes de entrar) y se monta. */
    if (data && data.login_redirect && Titan._cfg.hasSession) {
      Titan._sessionExpired("view:" + c + "/" + m + "/" + v);
      return null;
    }

    // el servidor puede haber redirigido (p.ej. sin sesión -> login)
    var rc = Titan._norm(data.container || c);
    var rm = Titan._norm(data.module || m);
    var rv = Titan._norm(data.view || v);
    var key = rc + "/" + rm + "/" + rv;

    var identifier = titanID();
    var containerId = rc + "__" + rm + "__" + rv + "__module_container" + identifier;

    /* 1. CSS — scopeado por ATRIBUTO de vista, no por id: así el <style> se
       comparte entre N instancias de la misma vista (v1 creaba uno por
       instancia porque scopeaba por id único). */
    var hostSel = '[data-titan-view="' + key + '"]';
    var styleKey = rc + "__" + rm + "__" + rv;
    var scopedCss = Titan.scopeCss(data.css || "", hostSel);

    /* Escapado de lo que el framework escribe en la plantilla. Se escapan los
       cinco caracteres que rompen tanto contexto de texto como de atributo,
       así que el resultado es seguro dentro y fuera de "". */
    var escTpl = function (value) {
      return String(value).replace(/[&<>"']/g, function (ch) {
        return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch];
      });
    };

    /* 1b. i18n — ANTES que los params (ver Titan.i18n): así una traducción
       puede llevar {{param}} y un param nunca se traduce. Una clave que
       falta vuelve como "i18n.X" sin llaves, que el paso 2 ya no toca. */
    var html = data.html || "";
    if (Titan.i18n._on) {
      Titan.i18n._views[key] = data.i18n && typeof data.i18n === "object" ? data.i18n : null;
      if (html.indexOf("{{") >= 0) {
        html = html.replace(/{{\s*i18n\.([\w.]+)\s*}}/g, function (_m1, path) {
          return escTpl(Titan.i18n.translate(path, null, key));
        });
      }
    }

    /* 2. HTML — sustitución de {{path}} con los params.
       Solo resuelve los paths que aparecen en la plantilla; NO recorre el
       grafo de params, que es lo que colgaba el navegador en v1 cuando había
       referencias circulares (params.parentModule = this, nodos del DOM…). */
    if (html.indexOf("{{") >= 0) {
      html = html.replace(/{{\s*([\w.]+)\s*}}/g, function (_m2, path) {
        var value = path.split(".").reduce(function (a, k2) {
          return a == null ? a : a[k2];
        }, params);
        if (value == null) return "";
        /* Escapado OBLIGATORIO: el resultado se inyecta con innerHTML unas
           líneas más abajo, y los params vienen del hash de la URL
           (Router.parseURL → params). Sin esto, abrir
           #app/users/detail?id=<img src=x onerror=alert(1)> ejecutaba JS.
           Se escapan los cinco caracteres que rompen tanto contexto de texto
           como de atributo, así que {{x}} es seguro dentro y fuera de "".
           El framework quitó Titan.escapeHtml a propósito para el HTML que
           arma cada vista (ahí manda .text()), pero la plantilla {{}} la
           resuelve el framework: el escape tiene que vivir aquí. */
        return escTpl(value);
      });
    }

    if (!isCurrent()) return null;

    /* 3. JS — corre ANTES de montar nada: hasta ejecutarlo no se sabe qué
       styles/scripts declara la vista (paso 4). Es seguro porque el código
       suelto de una vista solo registra su módulo y declara constantes; el
       DOM se toca desde onInit/ready, que siguen corriendo ya montada.
       new Function con sourceURL: el stack dice "titan-view://..." con
       línea real. Se registra el fuente para code-frames. */
    var fileLabel = key;
    var inst = null;
    var js = data.js || "";
    Titan.errors.remember(fileLabel, js);

    Titan.__ctx = { container: rc, module: rm, view: rv };
    try {
      if (js.trim()) {
        var run = new Function("Titan", "WebService", "Router", "$", "jQuery",
          js + "\n//# sourceURL=titan-view://" + fileLabel + ".js");
        run.call(window, Titan, WebService, Router, $, $);
      }
    } catch (e) {
      Titan.errors.report(e, { fileLabel: fileLabel, human: "Error en el JS de la vista" });
    } finally {
      Titan.__ctx = null;
    }

    var def = Titan._defs[key];
    if (!def) {
      // vista sin módulo (HTML puro) — válido: se registra igual para limpieza
      def = {};
    }

    /* 4. librerías que la vista declara — se cargan ANTES DE MOSTRARLA, no
       solo antes de onInit/ready:

         Titan.modules.create({
           styles:  ['sweetalert2.css'],
           scripts: ['d3.v5.min.js', 'c3.min.js'],
           ready: function () { ... c3 ya está ... }
         });

       Antes el HTML se pegaba en el slot y DESPUÉS se pedían las hojas: la
       primera vez que se usaba una, la vista se pintaba sin sus estilos y
       luego se reacomodaba. Ahora el slot conserva la vista anterior hasta
       que todo llegó, y el cambio es de un solo golpe.

       Solo se bajan una vez por URL aunque varias vistas pidan la misma
       (loadScript/loadCSS cachean la PROMESA). Ya en caché, esto resuelve
       en microtareas y la vista se monta antes del siguiente pintado. */
    return loadViewDeps(def, fileLabel).then(function () {
      if (!isCurrent()) return null;   // otra navegación ganó el slot mientras bajaban

      // montar el contenedor de la vista
      var wrapper = document.createElement("div");
      wrapper.id = containerId;
      wrapper.setAttribute("data-titan-view", key);
      wrapper.innerHTML = html;

      // acquire SIEMPRE (mantiene el refcount con N instancias); en dev además
      // se refresca el contenido para ver cambios de CSS sin recargar
      Titan.styles.acquire(styleKey, scopedCss);
      if (__DEBUG__) Titan.styles.update(styleKey, scopedCss);

      // reemplaza el contenido del slot (el observer limpia la vista saliente)
      $target.empty();
      $target[0].appendChild(wrapper);

      /* instancia: prototipo = definición. Los métodos se comparten; el estado
         de instancia va en propiedades propias (v1 hacía $.extend superficial y
         dos instancias compartían los objetos anidados). */
      inst = Object.create(def);
      inst.container = $(wrapper);
      inst.containerName = rc;
      inst.module = rm;
      inst.view = rv;
      inst.idContainerHtml = containerId;
      inst.params = params;
      inst.state = {};
      inst._abort = controller;
      inst._subs = [];
      inst.getContainer = function () { return this.container; };
      inst.get = function (sel) { return this.container.find(sel); };
      /* Traducción desde el JS: busca en el i18n.json de ESTA vista y luego
         en el global. Las {{vars}} van sin escapar (pinta con .text()). */
      inst.i18n = function (k, vars) { return Titan.i18n.translate(k, vars, key); };

      /**
       * Suscripción explícita con baja automática. Para dos casos que
       * `Router.on()` no cubre:
       *
       *   this.on(window, 'resize', () => this.redibujar());   // eventos DOM
       *
       *   // suscribirse DESPUÉS de ready (async): ahí el framework ya no sabe
       *   // de quién es el código, así que hay que decírselo
       *   cargarDatos().then(() => this.on(Router, 'navigate', fn));
       *
       * @param {Object|EventTarget} source  Router, window, document, un elemento…
       * @return {Function} baja manual, por si hace falta antes de tiempo
       */
      inst.on = function (source, event, handler) {
        var off;

        if (source && typeof source.on === "function" && typeof source.off === "function") {
          off = source.on(event, handler);                      // emisor del framework
          if (typeof off !== "function") {
            off = function () { source.off(event, handler); };
          }
        } else if (source && typeof source.addEventListener === "function") {
          source.addEventListener(event, handler);              // EventTarget del DOM
          off = function () { source.removeEventListener(event, handler); };
        } else {
          console.warn("[Titan] this.on(): origen no soporta suscripción", source);
          return function () { };
        }

        this._subs.push(off);
        return off;
      };

      Titan.gc.register(containerId, wrapper, inst, styleKey);

      /* 5. eventos declarativos + [var] por delegación */
      Titan.addEvents($(wrapper), inst);

      /* 6. ganchos de ciclo de vida — cada uno en su try/catch para saber
         QUIÉN falló (v1 los metía en el try del eval).
         Mientras corre código de la vista, el framework sabe de QUIÉN es: eso
         permite que Router.on() ate su baja a esta instancia sin que la vista
         tenga que decirlo. Se restaura el anterior porque una vista puede
         cargar otra dentro de su ready (sub-vistas). */
      var prevInst = Titan._currentInst;
      Titan._currentInst = inst;

      var readyResult = null;
      try {
        if (typeof inst.onInit === "function") {
          try { inst.onInit(params); }
          catch (e) { Titan.errors.report(e, { fileLabel: fileLabel, human: "Error en onInit" }); }
        }

        if (typeof inst.ready === "function") {
          try { readyResult = inst.ready(params); }
          catch (e) { Titan.errors.report(e, { fileLabel: fileLabel, human: "Error en ready" }); }
        }
      } finally {
        Titan._currentInst = prevInst;
      }

      if (performance && performance.mark) {
        try { performance.mark("titan:" + key + ":ready"); } catch (e) { }
      }

      // si ready devolvió promesa, se espera (sin romper si rechaza)
      return Promise.resolve(readyResult).catch(function (e) {
        Titan.errors.report(e, { fileLabel: fileLabel, human: "Error async en ready" });
      }).then(function () { return inst; });
    });

  }, function (err) {
    if (err && err.aborted) return null;
    if (!isCurrent()) return null;
    Titan.errors.report(
      new Error("No se pudo cargar la vista (" + (err && err.textStatus || "error") + ")"),
      { fileLabel: c + "/" + m + "/" + v, human: "Error cargando la vista" }
    );
    throw err;
  });
};

/*=======================================================================================*/
/**
 * Titan.addEvents — eventos declarativos por DELEGACIÓN.
 *
 * v1 enganchaba un listener POR ELEMENTO (500 filas = 500 listeners), sin
 * namespace, y el HTML inyectado después por AJAX quedaba sin eventos.
 * Aquí hay UN listener por tipo de evento en el contenedor de la vista:
 * cubre el HTML presente Y el que se inyecte después, y quitarlos todos es
 * quitar unos pocos.
 *
 * Firmas de los manejadores (compatibles con v1):
 *   on-click / on-dblclick : (el, event, index|data)
 *   resto                  : (el, valor, event)
 *   on-form                : (form, event)   [tras validar]
 */
Titan._eventMap = [
  { attr: "on-click", type: "click", kind: "click" },
  { attr: "on-dblclick", type: "dblclick", kind: "click" },
  { attr: "on-change", type: "change", kind: "value" },
  { attr: "on-input", type: "input", kind: "value" },
  { attr: "on-keyup", type: "keyup", kind: "value" },
  { attr: "on-keydown", type: "keydown", kind: "value" },
  { attr: "on-blur", type: "focusout", kind: "value" },
  { attr: "on-select", type: "select", kind: "value" }
];

Titan.addEvents = function ($container, inst) {
  if (!inst) return;
  var root = $container[0];
  if (!root) return;

  root.__titanController = inst;
  $container.data("parentController", inst); // compat v1

  /* [var]: el atributo se TRANSFORMA en el id del elemento.
   *
   *   <input var="userField">   ->   <input id="userField">   +   this.userField
   *
   * Es la convención de v1 y se mantiene: las vistas no repiten id y var, y
   * el id queda disponible para CSS, <label for>, y para los componentes que
   * reciben selectores (container="#clientsList").
   *
   * Contrapartida conocida: dos instancias simultáneas de la misma vista
   * generan ids repetidos en el documento. No afecta a this.<nombre> (es una
   * referencia directa, no una búsqueda), solo a un getElementById global. */
  $container.find("[var]").each(function (i, node) {
    var $el = $(node);
    var name = $el.attr("var");
    if (!name) return;
    $el.removeAttr("var");
    $el.attr("id", name);
    inst[name] = $el;
    $el.data("parentController", inst);
  });

  /* var en la raíz: solo cuando addEvents se llama sobre un elemento ajeno.
   * El wrapper que crea Titan.view NUNCA se renombra — su id lo usa
   * Titan.gc para la limpieza al salir del DOM. */
  var rootVar = $container.attr("var");
  if (rootVar) {
    $container.removeAttr("var");
    if (!root.hasAttribute("data-titan-view")) $container.attr("id", rootVar);
    inst[rootVar] = $container;
    $container.data("parentController", inst);
  }

  function ownsElement(el) {
    // el elemento pertenece a ESTA vista, no a una sub-vista anidada
    var owner = el.closest("[data-titan-view]");
    return owner === root;
  }

  function callMethod(name, args, attr) {
    if (typeof inst[name] === "function") {
      // misma marca que en ready: un Router.on() dentro de un manejador
      // también queda atado a esta vista
      var prev = Titan._currentInst;
      Titan._currentInst = inst;
      try { return inst[name].apply(inst, args); }
      finally { Titan._currentInst = prev; }
    }
    console.warn("[Titan] " + attr + '="' + name + '" apunta a un método que no existe en ' +
      inst.containerName + "/" + inst.module + "/" + inst.view);
  }

  var listeners = [];

  Titan._eventMap.forEach(function (map) {
    var handler = function (e) {
      var el = e.target && e.target.closest ? e.target.closest("[" + map.attr + "]") : null;
      if (!el || !root.contains(el) || !ownsElement(el)) return;

      var name = el.getAttribute(map.attr);
      var $el = $(el);

      if (map.kind === "click") {
        if (el.tagName === "A" || el.tagName === "BUTTON") e.preventDefault();
        var raw = el.getAttribute("data-index");
        var index = raw == null || isNaN(parseInt(raw, 10)) ? raw : parseInt(raw, 10);
        callMethod(name, [$el, e, index == null ? $el.data() : index], map.attr);
      } else {
        callMethod(name, [$el, $el.val(), e], map.attr);
      }
    };
    root.addEventListener(map.type, handler, true); // captura: cubre focosout/select
    listeners.push({ type: map.type, fn: handler });
  });

  /* on-form: submit con validación previa */
  var submitHandler = function (e) {
    var form = e.target && e.target.closest ? e.target.closest("[on-form]") : null;
    if (!form || !root.contains(form) || !ownsElement(form)) return;
    e.preventDefault();

    if (!Titan.validate.form(form)) return;
    callMethod(form.getAttribute("on-form"), [$(form), e], "on-form");
  };
  root.addEventListener("submit", submitHandler, true);
  listeners.push({ type: "submit", fn: submitHandler });

  /**
   * route="container/module/view" — navegación declarativa, sin escribir un
   * método que solo reenvía a Router.navigate.
   *
   *   <div route="app/users/detail" data-id="a3f8c2e1">…</div>
   *   <button route="app/users/list">Ir a la lista</button>
   *
   * Los data-* del elemento viajan como parámetros de la ruta.
   *
   * Dos valores especiales para moverse por el historial, sin escribir un
   * método que solo llama a Router.back():
   *
   *   <button route="back">Volver</button>
   *   <button route="forward">Siguiente</button>
   *
   * No chocan con rutas reales: una ruta siempre lleva al menos dos tramos
   * (modulo/vista), así que una sola palabra nunca es una ruta válida.
   *
   * Para los <a> NO hace falta: basta su href="#ruta" de siempre, que el
   * router recoge por hashchange y conserva ctrl+clic, copiar enlace y
   * accesibilidad. Si un <a> lleva route=, este gana y se evita el salto
   * doble del navegador.
   */
  var routeHandler = function (e) {
    var el = e.target && e.target.closest ? e.target.closest("[route]") : null;
    if (!el || !root.contains(el) || !ownsElement(el)) return;

    var route = el.getAttribute("route");
    if (!route) return;
    e.preventDefault();

    if (route === "back") { Router.back(); return; }
    if (route === "forward") { Router.forward(); return; }

    var params = {};
    var data = el.dataset || {};
    for (var k in data) {
      if (Object.prototype.hasOwnProperty.call(data, k)) params[k] = data[k];
    }
    Router.navigate(route, params);
  };
  root.addEventListener("click", routeHandler, true);
  listeners.push({ type: "click", fn: routeHandler });

  root.__titanListeners = listeners;
};

/*=======================================================================================*/
/**
 * Titan.validate — validación declarativa de formularios.
 *
 * El mecanismo es el de siempre (validate="email" + required en el HTML,
 * mensaje junto al campo). Los validadores se reescribieron: los de v1
 * tenían flags /gim (multilínea colaba basura), password validaba contra ""
 * (aceptaba todo), letter decía minúsculas pero aceptaba mayúsculas y empty
 * no validaba vacío.
 */
Titan.validate = {
  _rules: Object.create(null),

  add: function (name, test, message) {
    var fn = test instanceof RegExp
      ? function (v) { return test.test(v); }
      : test;
    this._rules[Titan._norm(name)] = { test: fn, message: message || "Valor inválido" };
    return this;
  },

  test: function (value, type) {
    var rule = this._rules[Titan._norm(type)];
    if (!rule) { console.warn("[Titan.validate] tipo desconocido: " + type); return true; }
    return !!rule.test(String(value == null ? "" : value));
  },

  message: function (type) {
    var rule = this._rules[Titan._norm(type)];
    var n = Titan._norm(type);
    return Titan.i18n.text("TITAN.VALIDATE." + n.toUpperCase(),
      rule ? rule.message : Titan.i18n.text("TITAN.VALIDATE.INVALID", "Valor inválido"));
  },

  /** valida los campos [required]/[validate] de un form; pinta mensajes */
  form: function (formEl) {
    var $form = $(formEl);
    $form.find(".titan-msj-error").remove();

    var ok = true;
    $form.find("[required], [validate]").each(function () {
      var $field = $(this);
      var value = String($field.val() == null ? "" : $field.val());
      var error = null;

      if ($field.attr("required") !== undefined && value.trim() === "") {
        error = Titan.i18n.text("TITAN.VALIDATE.REQUIRED", "Este campo es requerido");
      } else if (value.trim() !== "" && $field.attr("validate")) {
        var type = $field.attr("validate");
        if (!Titan.validate.test(value, type)) error = Titan.validate.message(type);
      }

      if (error) {
        ok = false;
        // textContent: el navegador no parsea, así que no hay nada que escapar
        var span = document.createElement("span");
        span.className = "titan-msj-error";
        span.textContent = error;
        $field.after(span);
      }
    });
    return ok;
  }
};

/* validadores base — anclados, sin flags globales, con tests en la demo */
Titan.validate
  .add("number", /^\d+$/, "Solo números")
  .add("decimal", /^(\d+\.?\d*|\.\d+)$/, "Número decimal inválido")
  .add("email", /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/, "Correo inválido")
  .add("letter", /^[a-záéíóúñü]+$/i, "Solo letras")
  .add("lower", /^[a-záéíóúñü]+$/, "Solo minúsculas")
  .add("upper", /^[A-ZÁÉÍÓÚÑÜ]+$/, "Solo mayúsculas")
  .add("url", /^https?:\/\/[^\s]+\.[^\s]{2,}$/i, "URL inválida")
  .add("date", /^\d{4}-\d{2}-\d{2}$/, "Fecha inválida (AAAA-MM-DD)")
  .add("time", /^([01]?\d|2[0-3]):[0-5]\d(:[0-5]\d)?$/, "Hora inválida")
  .add("phone", /^[+]?[\d\s()-]{7,15}$/, "Teléfono inválido")
  .add("ip", /^((25[0-5]|2[0-4]\d|[01]?\d?\d)\.){3}(25[0-5]|2[0-4]\d|[01]?\d?\d)$/, "IP inválida")
  .add("mac", /^([0-9A-Fa-f]{2}[:-]){5}[0-9A-Fa-f]{2}$/, "MAC inválida")
  .add("password", function (v) { return v.length >= 8 && /[a-zA-Z]/.test(v) && /\d/.test(v); },
    "Mínimo 8 caracteres con letras y números")
  .add("text", function (v) { return v.trim().length > 0; }, "Este campo es requerido")
  .add("nospaces", /^\S+$/, "No se permiten espacios");

/*=======================================================================================*/
/**
 * Titan.destroy — limpieza de una vista.
 * Funciona sobre nodo vivo o ya removido del DOM (lo llama el observer).
 */
Titan.destroy = function (container, inst) {
  var el = container instanceof $ ? container[0] : container;
  if (!el) return;

  // 1. cancelar red pendiente de la instancia
  if (inst && inst._abort) {
    try { inst._abort.abort(); } catch (e) { }
  }

  // 2. dar de baja lo suscrito con this.on() — sin esto quedarían listeners
  //    vivos apuntando a una instancia ya destruida
  if (inst && inst._subs) {
    inst._subs.forEach(function (off) {
      try { off(); } catch (e) { }
    });
    inst._subs = [];
  }

  // 2. quitar los listeners delegados (pocos: uno por tipo de evento)
  if (el.__titanListeners) {
    el.__titanListeners.forEach(function (l) {
      el.removeEventListener(l.type, l.fn, true);
    });
    el.__titanListeners = null;
  }
  el.__titanController = null;

  // 3. limpiar datos jQuery del árbol (evita fugas de .data())
  try {
    var $el = $(el);
    $el.find("*").addBack().off().removeData();
  } catch (e) { }

  // 4. ganchos del módulo — onDestroyView (compat) y destroy
  if (inst) {
    if (typeof inst.onDestroyView === "function") {
      try { inst.onDestroyView(); }
      catch (e) { Titan.errors.report(e, { human: "Error en onDestroyView" }); }
    }
    if (typeof inst.destroy === "function") {
      try { inst.destroy(); }
      catch (e) { Titan.errors.report(e, { human: "Error en destroy" }); }
    }
  }

  if (__DEBUG__) console.log("[Titan.destroy] vista limpiada:", el.id || el);
};

/*=======================================================================================*/
/**
 * Titan.ui — UNA sola implementación de mensajes al usuario.
 * v1 tenía tres (message / Dialog / popup+PopupC) y en Dialog el MISMO
 * callback quedaba enganchado a Aceptar y a Cancelar. Aquí confirm()
 * devuelve una promesa: imposible confundir los botones.
 */
Titan.ui = {

  _toastBox: function () {
    var box = document.getElementById("titan3-toasts");
    if (!box) {
      box = document.createElement("div");
      box.id = "titan3-toasts";
      document.body.appendChild(box);
    }
    return box;
  },

  /**
   * aviso flotante no bloqueante.
   *
   * La firma y el contrato no cambian: (message, type, time) y devuelve el
   * elemento; el mensaje entra SIEMPRE por textContent (nada de HTML de
   * fuera). Lo que sí cambió respecto al primer diseño es la presentación
   * —tarjeta con icono abajo a la derecha, donde no tapa el appbar— y dos
   * cortesías: botón de cerrar y temporizador en pausa mientras el puntero
   * está encima, para que un aviso no se vaya a media lectura.
   */
  toast: function (message, type, time) {
    type = type || "info";

    // Mismos glifos que el diálogo: el tipo no lo dice SOLO el color.
    var glyphs = { info: "i", success: "✓", warning: "!", error: "✕" };

    var el = document.createElement("div");
    el.className = "titan3-toast titan3-toast-" + type;
    // alert interrumpe al lector de pantalla, status espera turno: los
    // fallos no deben pasar desapercibidos, los éxitos pueden esperar.
    el.setAttribute("role", type === "error" || type === "warning" ? "alert" : "status");

    var icon = document.createElement("span");
    icon.className = "titan3-toast-icon";
    icon.setAttribute("aria-hidden", "true");
    icon.textContent = glyphs[type] || glyphs.info;

    var text = document.createElement("span");
    text.className = "titan3-toast-text";
    text.textContent = String(message);

    var close = document.createElement("button");
    close.className = "titan3-toast-close";
    close.type = "button";
    close.setAttribute("aria-label", "Cerrar aviso");
    close.textContent = "✕";

    el.appendChild(icon);
    el.appendChild(text);
    el.appendChild(close);
    this._toastBox().appendChild(el);

    var ttl = typeof time === "number" ? time : 4000;
    var timer = null;
    var gone = false;

    function dismiss() {
      if (gone) return;          // cerrar a mano y que luego venza el timer no debe repetir la salida
      gone = true;
      clearTimeout(timer);
      el.classList.add("titan3-toast-out");
      setTimeout(function () { el.remove(); }, 300);
    }

    close.addEventListener("click", dismiss);
    el.addEventListener("mouseenter", function () { clearTimeout(timer); });
    el.addEventListener("mouseleave", function () {
      if (!gone) timer = setTimeout(dismiss, ttl);
    });

    timer = setTimeout(dismiss, ttl);
    return el;
  },

  /**
   * diálogo modal propio (sin bootstrap.js).
   * @param {Object} opts { title, body, type, ok, cancel, html }
   * @return {Promise<boolean>} true = aceptar, false = cancelar/cerrar
   */
  dialog: function (opts) {
    opts = opts || {};
    return new Promise(function (resolve) {
      var overlay = document.createElement("div");
      overlay.className = "titan3-modal-overlay";

      var icons = { info: "i", success: "&#10003;", warning: "!", error: "&#10007;", primary: "i" };
      var type = opts.type || "info";

      var modal = document.createElement("div");
      modal.className = "titan3-modal titan3-modal-" + type;

      var header = document.createElement("div");
      header.className = "titan3-modal-header";
      header.innerHTML = '<span class="titan3-modal-icon">' + (icons[type] || "i") + "</span>";
      var h = document.createElement("h5");
      h.textContent = String(opts.title || "");
      header.appendChild(h);

      var body = document.createElement("div");
      body.className = "titan3-modal-body";
      if (opts.html) body.innerHTML = opts.html; // HTML explícito, decisión del que llama
      else body.textContent = String(opts.body || "");

      var footer = document.createElement("div");
      footer.className = "titan3-modal-footer";

      function close(result) {
        overlay.remove();
        document.removeEventListener("keydown", onKey);
        resolve(result);
      }
      function onKey(e) { if (e.key === "Escape") close(false); }

      // cada botón con SU manejador — el bug clásico de v1 era compartirlo
      if (opts.cancel) {
        var btnNo = document.createElement("button");
        btnNo.className = "titan3-btn titan3-btn-ghost";
        btnNo.textContent = String(opts.cancel === true ? Titan.i18n.text("TITAN.CANCEL", "Cancelar") : opts.cancel);
        btnNo.addEventListener("click", function () { close(false); });
        footer.appendChild(btnNo);
      }
      var btnOk = document.createElement("button");
      btnOk.className = "titan3-btn titan3-btn-primary";
      btnOk.textContent = String(opts.ok || Titan.i18n.text("TITAN.OK", "Aceptar"));
      btnOk.addEventListener("click", function () { close(true); });
      footer.appendChild(btnOk);

      modal.appendChild(header);
      modal.appendChild(body);
      modal.appendChild(footer);
      overlay.appendChild(modal);
      overlay.addEventListener("click", function (e) { if (e.target === overlay) close(false); });
      document.addEventListener("keydown", onKey);
      document.body.appendChild(overlay);
      btnOk.focus();
    });
  },

  /** confirmación: const ok = await Titan.ui.confirm('¿Eliminar?') */
  confirm: function (title, body, opts) {
    opts = opts || {};
    return this.dialog({
      title: title, body: body, type: opts.type || "warning",
      ok: opts.ok || Titan.i18n.text("TITAN.OK", "Aceptar"),
      cancel: opts.cancel || Titan.i18n.text("TITAN.CANCEL", "Cancelar")
    });
  },

  alert: function (title, body, type) {
    return this.dialog({ title: title, body: body, type: type || "info" });
  }
};

/* ── alias de compatibilidad (API v1, implementación v3) ─────────────────── */
Titan.message = {
  info: function (t, b, cb) { Titan.ui.alert(t, b, "info").then(function () { if (cb) cb(); }); },
  success: function (t, b, cb) { Titan.ui.alert(t, b, "success").then(function () { if (cb) cb(); }); },
  warning: function (t, b, cb) { Titan.ui.alert(t, b, "warning").then(function () { if (cb) cb(); }); },
  error: function (t, b, cb) { Titan.ui.alert(t, b, "error").then(function () { if (cb) cb(); }); },
  primary: function (t, b, cb) { Titan.ui.alert(t, b, "primary").then(function () { if (cb) cb(); }); },
  /* el callback SOLO corre al aceptar — en v1 corría también al cancelar */
  confirmation: function (title, body, onOk, btnYes, btnNo, onCancel) {
    Titan.ui.confirm(title, body, { ok: btnYes, cancel: btnNo }).then(function (ok) {
      if (ok && onOk) onOk();
      if (!ok && onCancel) onCancel();
    });
  }
};

Titan.popup = {
  success: function (b, t) { Titan.ui.toast(b, "success", t); },
  info: function (b, t) { Titan.ui.toast(b, "info", t); },
  warning: function (b, t) { Titan.ui.toast(b, "warning", t); },
  danger: function (b, t) { Titan.ui.toast(b, "error", t); },
  error: function (b, t) { Titan.ui.toast(b, "error", t); }
};

Titan.Dialog = {
  create: function (opts) { return Titan.ui.dialog(opts || {}); }
};

/*=======================================================================================*/
/**
 * Router — navegación por URL (hash), estilo espejo: la ruta ES la vista.
 *
 *   #app/users/list?id=abc&page=2
 *    └─ container/module/view      └─ params nombrados
 *
 * Con 2 segmentos el container es 'default'. Sin tabla de rutas, sin guardas:
 * el backend valida (Genesis devuelve el login si no hay sesión).
 */
/**
 * Titan.events — bus mínimo del framework.
 * Evita que las vistas tengan que conocer el transporte (CustomEvent sobre
 * window) para escuchar algo del router.
 */
Titan.events = {
  _map: Object.create(null),

  /** @return {Function} función para darse de baja */
  on: function (name, handler) {
    if (!this._map[name]) this._map[name] = [];
    this._map[name].push(handler);

    var self = this;
    var off = function () { self.off(name, handler); };

    /* Si esto ocurre mientras corre código de una vista (onInit, ready o un
     * manejador de evento), la baja se ata a esa vista y la ejecuta
     * Titan.destroy. Por eso una vista escribe simplemente:
     *
     *     Router.on('navigate', ({ path }) => this.marcar(path));
     *
     * sin listener que recordar ni destroy que escribir. */
    var inst = Titan._currentInst;
    if (inst && inst._subs && inst._subs.indexOf(off) < 0) inst._subs.push(off);

    return off;
  },

  off: function (name, handler) {
    var list = this._map[name];
    if (!list) return;
    var i = list.indexOf(handler);
    if (i >= 0) list.splice(i, 1);
  },

  emit: function (name, detail) {
    var list = this._map[name];
    if (!list || !list.length) return;
    // copia: un handler puede darse de baja durante la emisión
    list.slice().forEach(function (fn) {
      try { fn(detail); }
      catch (e) { Titan.errors.report(e, { human: "Error en un listener de '" + name + "'" }); }
    });
  }
};

var Router = {
  main: null,             // slot de las vistas internas (jQuery) o null = defaultSlot
  _fromHistory: false,
  _started: false,
  _defaultRoute: null,

  setMainContainer: function (target) {
    if (target instanceof $) this.main = target;
    else if (typeof target === "string") {
      var s = target.charAt(0) === "#" || target.charAt(0) === "." ? target : "#" + target;
      this.main = $(s);
    } else if (target && target.nodeType === 1) this.main = $(target);
    else this.main = null;
  },

  /** "#app/users/list?id=1" -> { route, params } */
  parseURL: function () {
    var hash = location.hash.replace(/^#\/?/, "");
    if (!hash) return { route: "", params: {} };

    var qIdx = hash.indexOf("?");
    var route = qIdx >= 0 ? hash.slice(0, qIdx) : hash;
    var params = {};
    if (qIdx >= 0) {
      var usp = new URLSearchParams(hash.slice(qIdx + 1));
      usp.forEach(function (v, k) { params[k] = v; });
    }
    return { route: route.replace(/\/+$/, ""), params: params };
  },

  /** 'app/users/list' | 'users/list' -> {c,m,v} */
  _split: function (route) {
    var segs = String(route || "").split("/").filter(Boolean);
    if (segs.length >= 3) return { c: segs[0], m: segs[1], v: segs[2] };
    if (segs.length === 2) return { c: "default", m: segs[0], v: segs[1] };
    return null;
  },

  /**
   * Navega a una ruta. Explícito: las vistas llaman Router.navigate, no
   * Titan.view directo, para que la URL siempre acompañe.
   * @return {Promise<boolean>} false si la ruta no es válida
   */
  navigate: function (route, params, opts) {
    params = params || {};
    opts = opts || {};

    const parts = this._split(route);
    if (!parts) {
      console.warn("[Router] ruta inválida:", route);
      return Promise.resolve(false);
    }

    if (__DEBUG__) console.log("[Router] navigate:", route, params);

    /* Si el shell que fijó el slot fue destruido, this.main apunta a un nodo
     * ya desprendido del documento: pintar ahí no se vería y no daría error.
     * Se detecta y se vuelve al slot raíz. */
    if (this.main && (!this.main.length || !document.contains(this.main[0]))) {
      if (this.main.length) {
        console.warn("[Router] el contenedor principal salió del DOM; se usa " + Titan._cfg.defaultSlot);
      }
      this.main = null;
    }
    const target = this.main || $(Titan._cfg.defaultSlot);

    /* ── navigate:start ────────────────────────────────────────────────
     * Se avisa ANTES de pedir nada, y esto cierra un hueco del contrato:
     * hasta aquí el Router solo publicaba el FINAL de una navegación
     * (`navigate`, más abajo, cuando la vista ya está montada).
     *
     * Todo lo que necesita reaccionar al PRINCIPIO —un layout que cambia
     * según el destino, un esqueleto de carga, una barra de progreso— no
     * tenía a qué engancharse y acababa deduciéndolo por fuera: observando
     * el DOM con un MutationObserver, o escuchando `hashchange` y
     * replicando el filtro `_lastSynced` de _syncFromURL. Las dos cosas
     * están mal por el mismo motivo: reconstruyen un dato que el Router ya
     * tiene, y se equivocan en cuanto cambia algo aquí dentro.
     *
     * Caso concreto que lo motivó: el shell decide si pinta el nav lateral
     * de Configuración según la ruta. Al enterarse solo en `navigate`, la
     * vista ya estaba montada y el ancho del contenido se corregía DESPUÉS
     * de que el navegador pudiera haberla pintado.
     */
    this.emit("navigate:start", { path: route, params: params });

    /* `navigate:end` va SIEMPRE, salga bien o mal, y por eso está separado
     * de `navigate`. Quien enciende un indicador en `navigate:start` tiene
     * que poder apagarlo aunque la navegación se quede a medias: una carga
     * superada por otra (`inst === null`) o un fallo no emiten `navigate`,
     * así que un progreso colgado de ese evento se quedaría girando. */
    const fin = (ok) => this.emit("navigate:end", { path: route, params: params, ok: ok });

    return Titan.view(parts.c, parts.m, parts.v, target, params).then((inst) => {
      if (inst === null) {                // superada por otra navegación
        fin(false);
        return false;
      }

      // la vista puede haber sido redirigida por el server (login):
      // la URL refleja lo PEDIDO, así al autenticar el hash sigue siendo útil
      if (!opts.fromHistory) this._updateURL(route, params, opts.replace);

      this.emit("navigate", { path: route, params: params });

      this._scrollTop();
      fin(true);
      return true;
    }, (err) => {
      /* Se avisa del final y se vuelve a lanzar: quien llamó a navigate()
         sigue viendo el fallo tal cual, esto solo cierra el indicador. */
      fin(false);
      throw err;
    });
  },

  _updateURL: function (route, params, replace) {
    var qs = "";
    var keys = Object.keys(params || {});
    if (keys.length) {
      var usp = new URLSearchParams();
      keys.forEach(function (k) {
        var v = params[k];
        if (v == null || typeof v === "object" || typeof v === "function") return;
        usp.set(k, String(v));
      });
      qs = usp.toString();
      if (qs) qs = "?" + qs;
    }

    var newHash = "#" + route + qs;
    var url = location.pathname + location.search + newHash;
    var state = { route: route, params: params };

    if (location.hash === newHash) return;
    if (replace) history.replaceState(state, "", url);
    else history.pushState(state, "", url);

    // mantener al día el filtro de _syncFromURL: esta URL ya está atendida
    this._lastSynced = newHash;
  },

  _scrollTop: function () {
    try {
      if (this.main && this.main.length && this.main[0].scrollTo) this.main[0].scrollTo(0, 0);
      window.scrollTo(0, 0);
    } catch (e) { }
  },

  /* return_to: la ruta pedida antes de pasar por el login (sessionStorage
   * porque con hash el servidor nunca ve el destino) */
  saveReturnTo: function () {
    var parsed = this.parseURL();
    if (parsed.route) {
      try { sessionStorage.setItem("titan_return_to", location.hash); } catch (e) { }
    }
  },
  consumeReturnTo: function () {
    var saved = null;
    try {
      saved = sessionStorage.getItem("titan_return_to");
      sessionStorage.removeItem("titan_return_to");
    } catch (e) { }
    return saved; // '#app/users/list?id=x' o null
  },

  /**
   * Arranque: navega al hash actual o a la ruta por defecto.
   * Lo llama la app cuando el shell ya está montado.
   */
  start: function (defaultRoute) {
    // sin argumento manda Titan.config({ defaultRoute })
    this._defaultRoute = defaultRoute || this._defaultRoute || Titan._cfg.defaultRoute;
    this._started = true;

    var parsed = this.parseURL();
    var route = parsed.route || this._defaultRoute;
    if (!route) return Promise.resolve(false);
    return this.navigate(route, parsed.params, { replace: true });
  },

  back: function () { history.back(); },
  forward: function () { history.forward(); },

  /**
   * Suscripción a eventos del router. Eventos: 'navigate'.
   *
   *   const off = Router.on('navigate', ({ path, params }) => { ... });
   *   off();   // baja
   *
   * Dentro de una vista usa `this.on(Router, 'navigate', fn)`: la baja la
   * hace el framework al destruirla.
   *
   * @return {Function} función para darse de baja
   */
  on: function (event, handler) {
    return Titan.events.on("router:" + event, handler);
  },

  off: function (event, handler) {
    Titan.events.off("router:" + event, handler);
  },

  /* emite por el bus y, además, como CustomEvent en window: así el código
   * ajeno al framework (analítica, un widget suelto) puede escuchar sin
   * depender de Titan. */
  emit: function (event, detail) {
    Titan.events.emit("router:" + event, detail);
    try {
      window.dispatchEvent(new CustomEvent("router:" + event, { detail: detail }));
    } catch (e) { }
  },

  /* Sincroniza la vista con lo que diga la URL. Lo usan tanto el botón
     atrás/adelante (popstate) como los <a href="#ruta"> (hashchange). */
  _syncFromURL: function () {
    if (!this._started) return;

    /* Un clic en <a href="#ruta"> dispara popstate Y hashchange en Chrome:
       sin este filtro cada enlace montaría la vista dos veces. Se recuerda
       el último hash atendido y se ignora el evento repetido. */
    if (this._lastSynced === location.hash) return;
    this._lastSynced = location.hash;

    this._fromHistory = true;

    const parsed = this.parseURL();
    const route = parsed.route || this._defaultRoute;
    const p = route
      ? this.navigate(route, parsed.params, { fromHistory: true })
      : Promise.resolve(false);

    // botón atrás/adelante: la vista se RECONSTRUYE (decisión: recarga simple)
    const clear = () => { this._fromHistory = false; };
    Promise.resolve(p).then(clear, clear);
  },

  init: function () {
    window.addEventListener("popstate", () => this._syncFromURL());

    /* <a href="#app/users/list"> navega sin que el framework toque el enlace.
       El navegador cambia el hash y añade la entrada al historial; aquí solo
       se monta la vista que toca.

       Ventaja de no interceptar el clic: ctrl+clic abre en pestaña nueva,
       clic derecho copia el enlace y un lector de pantalla lo anuncia como
       enlace. Nada de eso funciona si se hace con preventDefault.

       history.pushState NO dispara hashchange, así que Router.navigate no
       se re-entra a sí mismo. */
    window.addEventListener("hashchange", () => this._syncFromURL());

    return this;
  }
};

/*=======================================================================================*/
/* window.onerror — reporte global. Con sourceURL el navegador ya da
 * archivo:línea reales; aquí solo se añade el code-frame en modo debug. */
window.onerror = function (msg, url, lineNo, columnNo, err) {
  var label = null;
  var m = /titan-view:\/\/(.+)\.js/.exec(String(url || ""));
  if (m) label = m[1];

  if (label) {
    // el motor cuenta desde la cabecera que añade new Function
    var real = Titan.errors.normalizeLine(lineNo);
    console.error("[Titan] Error en " + label + " (línea " + real + "): " + msg);
    if (__DEBUG__) {
      var frame = Titan.errors.frame(label, real);
      if (frame) console.error(frame);
      // el error salta fuera del ciclo de vida (un setTimeout, un callback):
      // el sourceURL dice de qué vista es, así que se muestra su código
      Titan.errors.overlay(err || new Error(msg), {
        fileLabel: label,
        lineNo: real,
        human: "Error en la vista"
      });
    }
    return false;
  }
  return false; // no silenciar errores ajenos al framework
};

/*=======================================================================================*/
/* export explícito al scope global */
window.Titan = Titan;
window.WebService = WebService;
window.Router = Router.init();
window.loadScript = loadScript;
window.loadCSS = loadCSS;
