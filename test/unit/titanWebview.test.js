/* Funcionalidades 34–44: librería host titanWebview (panel, canal, mini Genesis, CSP). */
const path = require('path');
const vscode = require('vscode');
const { createTitanPanel, registerTitanView } = require('../../out/back/titan/titanWebview');

const REPO = path.join(__dirname, '../..');
const context = { subscriptions: [], extensionUri: vscode.Uri.file(REPO), extensionMode: 1 };

const tick = () => new Promise((r) => setTimeout(r, 0));
const replies = (panel) => panel.posted.filter((m) => m.kind === 'reply');
const events = (panel) => panel.posted.filter((m) => m.kind === 'event');

function openPanel() {
  const titan = createTitanPanel(context, {
    viewType: 't', title: 'T', root: 'src/front',
    initialView: { container: 'app', module: 'jest', view: 'index' },
  });
  return { titan, panel: vscode.window.lastPanel };
}

describe('34, 41: createTitanPanel', () => {
  it('writes the app HTML with a nonce CSP, the boot config and the framework scripts', () => {
    const { panel } = openPanel();
    const html = panel.webview.html;
    const nonce = html.match(/nonce-([^']+)'/)[1];
    expect(html).toContain(`script-src 'nonce-${nonce}'`);
    expect(html).toContain("default-src 'none'");
    expect(html.match(/<script nonce="/g)).toHaveLength(3); // jquery, titan, bridge
    expect(html).toContain('"initialView":{"container":"app","module":"jest","view":"index"}');
    expect(panel.webview.options.localResourceRoots[0].fsPath).toBe(path.join(REPO, 'src/front').replace(/^[A-Z]:/, (d) => d.toLowerCase()));
  });

  it('escapes "<" in the boot JSON so it cannot close the script tag', () => {
    const titan = createTitanPanel(context, {
      viewType: 't', title: 'T', root: 'src/front',
      initialView: { container: 'app', module: 'jest', view: 'index', params: { x: '</script><b>' } },
    });
    expect(vscode.window.lastPanel.webview.html).not.toContain('</script><b>');
    titan.dispose();
  });
});

describe('39–40: mini Genesis', () => {
  it('serves html/css/js of a view', async () => {
    const { panel } = openPanel();
    panel.webview.receive({ __titan: 1, kind: 'render', id: 1, container: 'app', module: 'jest', view: 'toolbar' });
    await tick();
    const reply = replies(panel)[0];
    expect(reply.ok).toBe(true);
    expect(reply.data.html).toContain('toolbar');
    expect(reply.data.js).toContain('Titan.modules.create');
    expect(reply.data.css).toContain('.toolbar');
  });

  it('refuses names that try to leave containers/', async () => {
    const { panel } = openPanel();
    panel.webview.receive({ __titan: 1, kind: 'render', id: 2, container: '..', module: '..', view: 'package' });
    await tick();
    expect(replies(panel)[0]).toMatchObject({ ok: false, error: expect.stringContaining('inválido') });
  });

  it('reports a view that does not exist', async () => {
    const { panel } = openPanel();
    panel.webview.receive({ __titan: 1, kind: 'render', id: 3, container: 'app', module: 'jest', view: 'nope' });
    await tick();
    expect(replies(panel)[0]).toMatchObject({ ok: false, error: expect.stringContaining('no existe') });
  });
});

describe('36, 43–44: panel.on', () => {
  it('replies with what the handler returns (also async)', async () => {
    const { titan, panel } = openPanel();
    titan.on('a/b', async (data) => ({ StatusResult: 'OK', echo: data.x }));
    panel.webview.receive({ __titan: 1, kind: 'emit', id: 7, route: 'a/b', data: { x: 5 } });
    await tick(); await tick();
    expect(replies(panel)[0]).toMatchObject({ id: 7, ok: true, data: { echo: 5 } });
  });

  it('turns a throwing handler into an error reply instead of hanging', async () => {
    const { titan, panel } = openPanel();
    jest.spyOn(console, 'error').mockImplementation(() => {});
    titan.on('boom', () => { throw new Error('kaput'); });
    panel.webview.receive({ __titan: 1, kind: 'emit', id: 8, route: 'boom' });
    await tick();
    expect(replies(panel)[0]).toMatchObject({ id: 8, ok: false, error: 'kaput' });
  });

  it('answers a route without handler', async () => {
    const { panel } = openPanel();
    panel.webview.receive({ __titan: 1, kind: 'emit', id: 9, route: 'missing' });
    await tick();
    expect(replies(panel)[0].error).toContain("No hay handler para 'missing'");
  });

  it('warns when a route is registered twice', () => {
    const { titan } = openPanel();
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    titan.on('dup', () => 1);
    titan.on('dup', () => 2);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining("panel.on('dup')"));
  });

  it('ignores messages that are not from the bridge', async () => {
    const { panel } = openPanel();
    panel.webview.receive({ command: 'openFile' });
    await tick();
    expect(panel.posted).toEqual([]);
  });
});

describe('37–38: panel.emit', () => {
  it('holds the last value per route until the view is ready, then flushes', () => {
    const { titan, panel } = openPanel();
    titan.emit('s', 1);
    titan.emit('s', 2);
    titan.emit('t', 'x');
    expect(events(panel)).toEqual([]);
    panel.webview.receive({ __titan: 1, kind: 'ready' });
    expect(events(panel).map((e) => [e.route, e.data])).toEqual([['s', 2], ['t', 'x']]);
    titan.emit('s', 3);
    expect(events(panel).pop()).toMatchObject({ route: 's', data: 3 });
  });
});

describe('35: registerTitanView', () => {
  it('registers a WebviewView provider and returns a usable channel before it opens', () => {
    const ctx = { subscriptions: [], extensionUri: vscode.Uri.file(REPO) };
    const channel = registerTitanView(ctx, 'my.view', {
      root: 'src/front', initialView: { container: 'app', module: 'jest', view: 'index' },
    });
    expect(() => channel.on('x', () => 1)).not.toThrow();
    expect(() => channel.emit('x', 1)).not.toThrow();
    expect(ctx.subscriptions.length).toBe(2);
  });
});

describe('42: hot reload in development', () => {
  it('rewrites the HTML when a file under root changes, and stops watching on dispose', async () => {
    const fs = require('fs');
    const titan = createTitanPanel(context, {
      viewType: 't', title: 'T', root: 'test/unit/fixtures', debug: true,
      initialView: { container: 'app', module: 'x', view: 'y' },
    });
    const panel = vscode.window.lastPanel;
    const before = panel.webview.html;
    const touched = path.join(REPO, 'test/unit/fixtures/touch.tmp');
    try {
      fs.writeFileSync(touched, String(Date.now()));
      const start = Date.now();
      while (panel.webview.html === before && Date.now() - start < 3000) {
        await new Promise((r) => setTimeout(r, 50));
      }
      expect(panel.webview.html).not.toBe(before); // nonce nuevo = HTML reescrito
    } finally {
      titan.dispose();
      fs.rmSync(touched, { force: true });
    }
  });
});
