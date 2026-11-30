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
import * as vscode from 'vscode';
import * as fs from 'fs';
import * as path from 'path';
import * as crypto from 'crypto';

/** Vista Titan: container / module / view (+ params opcionales). */
export interface TitanViewRef {
  container: string;
  module: string;
  view: string;
  params?: Record<string, unknown>;
}

export interface TitanWebviewOptions {
  /** Carpeta de la app Titan, relativa a la raíz de la extensión (ej. 'src/front'). */
  root: string;
  /** Vista que se monta al abrir. */
  initialView: TitanViewRef;
  /** Activa el modo debug de Titan y la recarga en caliente al guardar archivos de <root>. */
  debug?: boolean;
  /** Hojas extra (relativas a <root>/css) después del CSS del framework y del tema. */
  styles?: string[];
  /** Nombre del archivo del framework en <root>/js. */
  framework?: string;
}

/** Lo que recibe el handler es lo que la vista pasó a WebService.emit. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type TitanHandler = (data: any) => unknown | Promise<unknown>;

interface TitanMessage {
  __titan?: number;
  kind?: 'render' | 'emit' | 'ready';
  id?: number;
  route?: string;
  data?: unknown;
  container?: string;
  module?: string;
  view?: string;
}

/** Nombres de carpeta válidos: impide salir de containers/ con "../". */
const SAFE_NAME: RegExp = /^[a-z0-9_-]+$/;

/**
 * Canal entre la extensión y una app Titan. Existe antes del webview y
 * sobrevive a él: los handlers registrados con on() siguen ahí si el webview
 * se recarga (un WebviewView que se oculta y se vuelve a mostrar).
 */
export class TitanChannel implements vscode.Disposable {
  private readonly handlers: Map<string, TitanHandler> = new Map();
  /** Mientras la vista no está lista se guarda el ÚLTIMO valor de cada ruta. */
  private readonly pendingEvents: Map<string, unknown> = new Map();
  private webview: vscode.Webview | null = null;
  private ready: boolean = false;
  private readonly rootUri: vscode.Uri;
  private readonly rootPath: string;
  private attachDisposables: vscode.Disposable[] = [];
  private watcher: fs.FSWatcher | null = null;

  constructor(
    private readonly extensionUri: vscode.Uri,
    private readonly options: TitanWebviewOptions
  ) {
    this.rootUri = vscode.Uri.joinPath(extensionUri, options.root);
    this.rootPath = this.rootUri.fsPath;
  }

  /**
   * Atiende una ruta que la vista llama con WebService.emit(ruta, datos).
   * Lo que devuelva el handler (o su promesa) es la respuesta de la vista;
   * si no devuelve nada, la vista recibe { StatusResult: 'OK' }; si lanza,
   * { StatusResult: 'FAILURE', ErrorMessage }.
   */
  public on(route: string, handler: TitanHandler): vscode.Disposable {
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
  public emit(route: string, data?: unknown): void {
    if (!this.webview || !this.ready) {
      this.pendingEvents.set(route, data);
      return;
    }
    void this.webview.postMessage({ __titan: 1, kind: 'event', route, data });
  }

  /** Conecta el canal a un webview y le escribe el HTML de la app. */
  public attach(webview: vscode.Webview): void {
    this.detach();
    this.webview = webview;
    this.ready = false;

    webview.options = {
      enableScripts: true,
      localResourceRoots: [this.rootUri],
    };
    this.attachDisposables.push(
      webview.onDidReceiveMessage((msg: TitanMessage) => this.onMessage(msg))
    );
    webview.html = this.buildHtml(webview);

    if (this.options.debug) {
      this.watch();
    }
  }

  /** La vista se recargará (webview oculto sin retainContextWhenHidden): esperar su nuevo "ready". */
  public markNotReady(): void {
    this.ready = false;
  }

  /** Vuelve a escribir el HTML: la app arranca de cero (útil en desarrollo). */
  public reload(): void {
    if (this.webview) {
      this.ready = false;
      this.webview.html = this.buildHtml(this.webview);
    }
  }

  public detach(): void {
    this.attachDisposables.forEach((d: vscode.Disposable) => d.dispose());
    this.attachDisposables = [];
    this.webview = null;
    this.ready = false;
    if (this.watcher) {
      this.watcher.close();
      this.watcher = null;
    }
  }

  public dispose(): void {
    this.detach();
    this.handlers.clear();
    this.pendingEvents.clear();
  }

  // ───────────────────────────────────────────────────────────────────────

  private async onMessage(msg: TitanMessage): Promise<void> {
    if (!msg || msg.__titan !== 1) {
      return;
    }

    if (msg.kind === 'ready') {
      this.ready = true;
      const events: [string, unknown][] = Array.from(this.pendingEvents.entries());
      this.pendingEvents.clear();
      events.forEach(([route, data]: [string, unknown]) => this.emit(route, data));
      return;
    }

    if (msg.kind === 'render') {
      try {
        this.reply(msg.id, true, this.readView(msg.container, msg.module, msg.view));
      } catch (error) {
        this.reply(msg.id, false, undefined, (error as Error).message);
      }
      return;
    }

    if (msg.kind === 'emit') {
      const route: string = String(msg.route || '');
      const handler: TitanHandler | undefined = this.handlers.get(route);
      if (!handler) {
        this.reply(msg.id, false, undefined, `No hay handler para '${route}' (panel.on('${route}', ...))`);
        return;
      }
      try {
        const result: unknown = await handler(msg.data);
        this.reply(msg.id, true, result);
      } catch (error) {
        console.error(`[Titan] handler '${route}' falló:`, error);
        this.reply(msg.id, false, undefined, (error as Error)?.message || String(error));
      }
    }
  }

  private reply(id: number | undefined, ok: boolean, data?: unknown, error?: string): void {
    if (this.webview && id !== undefined) {
      void this.webview.postMessage({ __titan: 1, kind: 'reply', id, ok, data, error });
    }
  }

  /** "Mini Genesis": el mismo contrato de respuesta que back/render.php. */
  private readView(container?: string, module?: string, view?: string): Record<string, unknown> {
    const c: string = String(container || 'default').toLowerCase();
    const m: string = String(module || 'default').toLowerCase();
    const v: string = String(view || '').toLowerCase();

    if (![c, m, v].every((name: string) => SAFE_NAME.test(name))) {
      throw new Error(`Nombre de vista inválido: ${c}/${m}/${v}`);
    }

    const dir: string = path.join(this.rootPath, 'containers', c, m, v);
    if (!fs.existsSync(dir)) {
      throw new Error(`La vista ${c}/${m}/${v} no existe (${dir})`);
    }

    const read = (ext: string): string => {
      const file: string = path.join(dir, v + ext);
      return fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';
    };

    const i18nRaw: string = read('.i18n.json');
    let i18n: unknown = null;
    if (i18nRaw.trim()) {
      try {
        i18n = JSON.parse(i18nRaw);
      } catch (error) {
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

  private buildHtml(webview: vscode.Webview): string {
    const nonce: string = crypto.randomBytes(16).toString('base64');
    const asset = (...segments: string[]): string =>
      webview.asWebviewUri(vscode.Uri.joinPath(this.rootUri, ...segments)).toString();

    const framework: string = this.options.framework || 'titan-framework-3.0.0.js';
    const frameworkCss: string = framework.replace(/\.js$/, '.css');
    const styles: string[] = [frameworkCss, 'vscode-theme.css', ...(this.options.styles || [])];

    const boot: string = JSON.stringify({
      host: webview.asWebviewUri(this.rootUri).toString() + '/',
      debug: !!this.options.debug,
      initialView: this.options.initialView,
    }).replace(/</g, '\\u003c');

    /* 'unsafe-eval': Titan ejecuta el JS de cada vista con new Function (para
       tener archivo:línea reales en los errores). Todo el código sale de la
       carpeta de la extensión, no de la red.
       'unsafe-inline' en estilos: Titan inyecta un <style> scopeado por vista. */
    const csp: string = [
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
  ${styles.map((s: string) => `<link rel="stylesheet" href="${asset('css', s)}" />`).join('\n  ')}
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
  private watch(): void {
    if (this.watcher) {
      return;
    }
    let timer: NodeJS.Timeout | null = null;
    try {
      this.watcher = fs.watch(this.rootPath, { recursive: true }, () => {
        if (timer) {
          clearTimeout(timer);
        }
        timer = setTimeout(() => this.reload(), 150);
      });
    } catch (error) {
      console.warn('[Titan] no se pudo vigilar la carpeta para recarga en caliente:', error);
    }
  }
}

// ─────────────────────────────────────────────────────────────────────────────

export interface TitanPanelOptions extends TitanWebviewOptions {
  viewType: string;
  title: string;
  column?: vscode.ViewColumn;
  retainContextWhenHidden?: boolean;
}

/**
 * WebviewPanel con una app Titan. Uso:
 *
 *   const panel = createTitanPanel(context, { viewType, title, root, initialView });
 *   panel.on('jest/run', async (data) => ({ StatusResult: 'OK', results }));
 *   panel.emit('jest/state', state);
 */
export class TitanPanel implements vscode.Disposable {
  public readonly panel: vscode.WebviewPanel;
  private readonly channel: TitanChannel;

  constructor(extensionUri: vscode.Uri, options: TitanPanelOptions) {
    this.channel = new TitanChannel(extensionUri, options);
    this.panel = vscode.window.createWebviewPanel(
      options.viewType,
      options.title,
      options.column ?? vscode.ViewColumn.One,
      {
        enableScripts: true,
        retainContextWhenHidden: options.retainContextWhenHidden ?? true,
      }
    );
    this.channel.attach(this.panel.webview);
    this.panel.onDidDispose(() => this.channel.dispose());
  }

  public on(route: string, handler: TitanHandler): vscode.Disposable {
    return this.channel.on(route, handler);
  }

  public emit(route: string, data?: unknown): void {
    this.channel.emit(route, data);
  }

  public set title(value: string) {
    this.panel.title = value;
  }

  public get onDidDispose(): vscode.Event<void> {
    return this.panel.onDidDispose;
  }

  public reveal(column?: vscode.ViewColumn): void {
    this.panel.reveal(column);
  }

  public reload(): void {
    this.channel.reload();
  }

  public dispose(): void {
    this.panel.dispose();
  }
}

export function createTitanPanel(context: vscode.ExtensionContext, options: TitanPanelOptions): TitanPanel {
  return new TitanPanel(context.extensionUri, options);
}

/**
 * WebviewView (barra lateral / panel inferior) con una app Titan. Registra el
 * provider y devuelve el canal: on/emit funcionan aunque la vista todavía no
 * se haya abierto. Requiere declarar la vista en package.json
 * (contributes.views) con el mismo id.
 */
export function registerTitanView(
  context: vscode.ExtensionContext,
  viewId: string,
  options: TitanWebviewOptions & { retainContextWhenHidden?: boolean }
): TitanChannel {
  const channel: TitanChannel = new TitanChannel(context.extensionUri, options);
  const retain: boolean = options.retainContextWhenHidden ?? false;

  context.subscriptions.push(
    channel,
    vscode.window.registerWebviewViewProvider(
      viewId,
      {
        resolveWebviewView(view: vscode.WebviewView): void {
          channel.attach(view.webview);
          view.onDidDispose(() => channel.detach());
          view.onDidChangeVisibility(() => {
            // sin retain, al ocultarse se destruye y al volver arranca de cero
            if (!view.visible && !retain) {
              channel.markNotReady();
            }
          });
        },
      },
      { webviewOptions: { retainContextWhenHidden: retain } }
    )
  );
  return channel;
}
