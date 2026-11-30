"use strict";
var __createBinding = (this && this.__createBinding) || (Object.create ? (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    var desc = Object.getOwnPropertyDescriptor(m, k);
    if (!desc || ("get" in desc ? !m.__esModule : desc.writable || desc.configurable)) {
      desc = { enumerable: true, get: function() { return m[k]; } };
    }
    Object.defineProperty(o, k2, desc);
}) : (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    o[k2] = m[k];
}));
var __setModuleDefault = (this && this.__setModuleDefault) || (Object.create ? (function(o, v) {
    Object.defineProperty(o, "default", { enumerable: true, value: v });
}) : function(o, v) {
    o["default"] = v;
});
var __importStar = (this && this.__importStar) || (function () {
    var ownKeys = function(o) {
        ownKeys = Object.getOwnPropertyNames || function (o) {
            var ar = [];
            for (var k in o) if (Object.prototype.hasOwnProperty.call(o, k)) ar[ar.length] = k;
            return ar;
        };
        return ownKeys(o);
    };
    return function (mod) {
        if (mod && mod.__esModule) return mod;
        var result = {};
        if (mod != null) for (var k = ownKeys(mod), i = 0; i < k.length; i++) if (k[i] !== "default") __createBinding(result, mod, k[i]);
        __setModuleDefault(result, mod);
        return result;
    };
})();
Object.defineProperty(exports, "__esModule", { value: true });
exports.TitanPanel = exports.TitanChannel = void 0;
exports.createTitanPanel = createTitanPanel;
exports.registerTitanView = registerTitanView;
/**
 * Titan ⇄ VS Code — lado extensión.
 *
 * Monta una app Titan v3 dentro de un WebviewPanel o un WebviewView y le da
 * el mismo modelo que tiene en la web, sin PHP:
 *
 *   - "mini Genesis": Titan.view(c, m, v) lee <root>/containers/<c>/<m>/<v>/
 *   - panel.on(ruta, handler)  ← WebService.emit(ruta, datos) en la vista
 *   - panel.emit(ruta, datos)  → WebService.on(ruta, fn) en la vista
 *   - HTML con CSP + nonce, URIs del webview y tema de VS Code resueltos
 *
 * No sabe nada de la extensión que lo usa: se puede extraer tal cual a un
 * paquete (titan-vscode).
 *
 * Estructura esperada de <root> (relativa a la carpeta de la extensión):
 *   js/   jquery-3.6.0.min.js, titan-framework-3.0.0.js, titan-vscode-bridge.js
 *   css/  titan-framework-3.0.0.css, vscode-theme.css
 *   containers/<container>/<module>/<view>/<view>.{html,js,css,i18n.json}
 */
const vscode = __importStar(require("vscode"));
const fs = __importStar(require("fs"));
const path = __importStar(require("path"));
const crypto = __importStar(require("crypto"));
/** Nombres de carpeta válidos: impide salir de containers/ con "../". */
const SAFE_NAME = /^[a-z0-9_-]+$/;
/**
 * Canal entre la extensión y una app Titan. Existe antes del webview y
 * sobrevive a él: los handlers registrados con on() siguen ahí si el webview
 * se recarga (un WebviewView que se oculta y se vuelve a mostrar).
 */
class TitanChannel {
    constructor(extensionUri, options) {
        this.extensionUri = extensionUri;
        this.options = options;
        this.handlers = new Map();
        /** Mientras la vista no está lista se guarda el ÚLTIMO valor de cada ruta. */
        this.pendingEvents = new Map();
        this.webview = null;
        this.ready = false;
        this.attachDisposables = [];
        this.watcher = null;
        this.rootUri = vscode.Uri.joinPath(extensionUri, options.root);
        this.rootPath = this.rootUri.fsPath;
    }
    /**
     * Atiende una ruta que la vista llama con WebService.emit(ruta, datos).
     * Lo que devuelva el handler (o su promesa) es la respuesta de la vista;
     * si no devuelve nada, la vista recibe { StatusResult: 'OK' }; si lanza,
     * { StatusResult: 'FAILURE', ErrorMessage }.
     */
    on(route, handler) {
        if (this.handlers.has(route)) {
            console.warn(`[Titan] panel.on('${route}') ya tenía un handler: se reemplaza. Una ruta tiene un solo handler porque es el que responde.`);
        }
        this.handlers.set(route, handler);
        return new vscode.Disposable(() => {
            if (this.handlers.get(route) === handler) {
                this.handlers.delete(route);
            }
        });
    }
    /**
     * Emite un evento a la vista (WebService.on(ruta, fn)). Si la vista todavía
     * no terminó de montar, se entrega en cuanto avise que está lista.
     */
    emit(route, data) {
        if (!this.webview || !this.ready) {
            this.pendingEvents.set(route, data);
            return;
        }
        void this.webview.postMessage({ __titan: 1, kind: 'event', route, data });
    }
    /** Conecta el canal a un webview y le escribe el HTML de la app. */
    attach(webview) {
        this.detach();
        this.webview = webview;
        this.ready = false;
        webview.options = {
            enableScripts: true,
            localResourceRoots: [this.rootUri],
        };
        this.attachDisposables.push(webview.onDidReceiveMessage((msg) => this.onMessage(msg)));
        webview.html = this.buildHtml(webview);
        if (this.options.debug) {
            this.watch();
        }
    }
    /** La vista se recargará (webview oculto sin retainContextWhenHidden): esperar su nuevo "ready". */
    markNotReady() {
        this.ready = false;
    }
    /** Vuelve a escribir el HTML: la app arranca de cero (útil en desarrollo). */
    reload() {
        if (this.webview) {
            this.ready = false;
            this.webview.html = this.buildHtml(this.webview);
        }
    }
    detach() {
        this.attachDisposables.forEach((d) => d.dispose());
        this.attachDisposables = [];
        this.webview = null;
        this.ready = false;
        if (this.watcher) {
            this.watcher.close();
            this.watcher = null;
        }
    }
    dispose() {
        this.detach();
        this.handlers.clear();
        this.pendingEvents.clear();
    }
    // ───────────────────────────────────────────────────────────────────────
    async onMessage(msg) {
        if (!msg || msg.__titan !== 1) {
            return;
        }
        if (msg.kind === 'ready') {
            this.ready = true;
            const events = Array.from(this.pendingEvents.entries());
            this.pendingEvents.clear();
            events.forEach(([route, data]) => this.emit(route, data));
            return;
        }
        if (msg.kind === 'render') {
            try {
                this.reply(msg.id, true, this.readView(msg.container, msg.module, msg.view));
            }
            catch (error) {
                this.reply(msg.id, false, undefined, error.message);
            }
            return;
        }
        if (msg.kind === 'emit') {
            const route = String(msg.route || '');
            const handler = this.handlers.get(route);
            if (!handler) {
                this.reply(msg.id, false, undefined, `No hay handler para '${route}' (panel.on('${route}', ...))`);
                return;
            }
            try {
                const result = await handler(msg.data);
                this.reply(msg.id, true, result);
            }
            catch (error) {
                console.error(`[Titan] handler '${route}' falló:`, error);
                this.reply(msg.id, false, undefined, error?.message || String(error));
            }
        }
    }
    reply(id, ok, data, error) {
        if (this.webview && id !== undefined) {
            void this.webview.postMessage({ __titan: 1, kind: 'reply', id, ok, data, error });
        }
    }
    /** "Mini Genesis": el mismo contrato de respuesta que back/render.php. */
    readView(container, module, view) {
        const c = String(container || 'default').toLowerCase();
        const m = String(module || 'default').toLowerCase();
        const v = String(view || '').toLowerCase();
        if (![c, m, v].every((name) => SAFE_NAME.test(name))) {
            throw new Error(`Nombre de vista inválido: ${c}/${m}/${v}`);
        }
        const dir = path.join(this.rootPath, 'containers', c, m, v);
        if (!fs.existsSync(dir)) {
            throw new Error(`La vista ${c}/${m}/${v} no existe (${dir})`);
        }
        const read = (ext) => {
            const file = path.join(dir, v + ext);
            return fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';
        };
        const i18nRaw = read('.i18n.json');
        let i18n = null;
        if (i18nRaw.trim()) {
            try {
                i18n = JSON.parse(i18nRaw);
            }
            catch (error) {
                console.warn(`[Titan] ${c}/${m}/${v}.i18n.json no es JSON válido:`, error);
            }
        }
        return {
            container: c,
            module: m,
            view: v,
            html: read('.html'),
            css: read('.css'),
            js: read('.js'),
            i18n,
        };
    }
    buildHtml(webview) {
        const nonce = crypto.randomBytes(16).toString('base64');
        const asset = (...segments) => webview.asWebviewUri(vscode.Uri.joinPath(this.rootUri, ...segments)).toString();
        const framework = this.options.framework || 'titan-framework-3.0.0.js';
        const frameworkCss = framework.replace(/\.js$/, '.css');
        const styles = [frameworkCss, 'vscode-theme.css', ...(this.options.styles || [])];
        const boot = JSON.stringify({
            host: webview.asWebviewUri(this.rootUri).toString() + '/',
            debug: !!this.options.debug,
            initialView: this.options.initialView,
        }).replace(/</g, '\\u003c');
        /* 'unsafe-eval': Titan ejecuta el JS de cada vista con new Function (para
           tener archivo:línea reales en los errores). Todo el código sale de la
           carpeta de la extensión, no de la red.
           'unsafe-inline' en estilos: Titan inyecta un <style> scopeado por vista. */
        const csp = [
            `default-src 'none'`,
            `img-src ${webview.cspSource} data: https:`,
            `font-src ${webview.cspSource}`,
            `style-src ${webview.cspSource} 'unsafe-inline'`,
            `script-src 'nonce-${nonce}' ${webview.cspSource} 'unsafe-eval'`,
        ].join('; ');
        return `<!DOCTYPE html>
<html lang="es">
<head>
  <meta charset="UTF-8" />
  <meta http-equiv="Content-Security-Policy" content="${csp}" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  ${styles.map((s) => `<link rel="stylesheet" href="${asset('css', s)}" />`).join('\n  ')}
</head>
<body>
  <div id="render"></div>
  <script type="application/json" id="titan-boot">${boot}</script>
  <script nonce="${nonce}" src="${asset('js', 'jquery-3.6.0.min.js')}"></script>
  <script nonce="${nonce}" src="${asset('js', framework)}"></script>
  <script nonce="${nonce}" src="${asset('js', 'titan-vscode-bridge.js')}"></script>
</body>
</html>`;
    }
    /** Debug: recarga la app al guardar cualquier archivo de <root>. */
    watch() {
        if (this.watcher) {
            return;
        }
        let timer = null;
        try {
            this.watcher = fs.watch(this.rootPath, { recursive: true }, () => {
                if (timer) {
                    clearTimeout(timer);
                }
                timer = setTimeout(() => this.reload(), 150);
            });
        }
        catch (error) {
            console.warn('[Titan] no se pudo vigilar la carpeta para recarga en caliente:', error);
        }
    }
}
exports.TitanChannel = TitanChannel;
/**
 * WebviewPanel con una app Titan. Uso:
 *
 *   const panel = createTitanPanel(context, { viewType, title, root, initialView });
 *   panel.on('jest/run', async (data) => ({ StatusResult: 'OK', results }));
 *   panel.emit('jest/state', state);
 */
class TitanPanel {
    constructor(extensionUri, options) {
        this.channel = new TitanChannel(extensionUri, options);
        this.panel = vscode.window.createWebviewPanel(options.viewType, options.title, options.column ?? vscode.ViewColumn.One, {
            enableScripts: true,
            retainContextWhenHidden: options.retainContextWhenHidden ?? true,
        });
        this.channel.attach(this.panel.webview);
        this.panel.onDidDispose(() => this.channel.dispose());
    }
    on(route, handler) {
        return this.channel.on(route, handler);
    }
    emit(route, data) {
        this.channel.emit(route, data);
    }
    set title(value) {
        this.panel.title = value;
    }
    get onDidDispose() {
        return this.panel.onDidDispose;
    }
    reveal(column) {
        this.panel.reveal(column);
    }
    reload() {
        this.channel.reload();
    }
    dispose() {
        this.panel.dispose();
    }
}
exports.TitanPanel = TitanPanel;
function createTitanPanel(context, options) {
    return new TitanPanel(context.extensionUri, options);
}
/**
 * WebviewView (barra lateral / panel inferior) con una app Titan. Registra el
 * provider y devuelve el canal: on/emit funcionan aunque la vista todavía no
 * se haya abierto. Requiere declarar la vista en package.json
 * (contributes.views) con el mismo id.
 */
function registerTitanView(context, viewId, options) {
    const channel = new TitanChannel(context.extensionUri, options);
    const retain = options.retainContextWhenHidden ?? false;
    context.subscriptions.push(channel, vscode.window.registerWebviewViewProvider(viewId, {
        resolveWebviewView(view) {
            channel.attach(view.webview);
            view.onDidDispose(() => channel.detach());
            view.onDidChangeVisibility(() => {
                // sin retain, al ocultarse se destruye y al volver arranca de cero
                if (!view.visible && !retain) {
                    channel.markNotReady();
                }
            });
        },
    }, { webviewOptions: { retainContextWhenHidden: retain } }));
    return channel;
}
//# sourceMappingURL=titanWebview.js.map