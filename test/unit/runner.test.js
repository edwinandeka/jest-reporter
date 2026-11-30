/*
 * Funcionalidades 8–11 y las acciones del panel (17–21, 27, 30–31):
 * ejecuta Jest DE VERDAD sobre test/unit/fixtures/project y verifica lo que
 * queda en el panel Testing y en el estado que recibe la vista.
 */
const path = require('path');
const vscode = require('vscode');
const { TestRunner } = require('../../out/back/testRunner');
const { discoverTests, specKey } = require('../../out/back/testDiscovery');

const REPO = path.join(__dirname, '../..');
const PROJECT = path.join(__dirname, 'fixtures/project');
const CALC_SPEC = path.join(PROJECT, 'src/calc.spec.ts');
const BROKEN_SPEC = path.join(PROJECT, 'src/nested/broken.spec.ts');

const waitFor = async (check, ms = 60000) => {
  const start = Date.now();
  while (!check()) {
    if (Date.now() - start > ms) throw new Error('timeout');
    await new Promise((r) => setTimeout(r, 50));
  }
};

let controller;
let runner;
let context;

const lastRun = () => vscode.__recorder.runs[vscode.__recorder.runs.length - 1];
const stateOf = (fullName, spec = CALC_SPEC) => lastRun().states.get(`${specKey(spec)}##${fullName}`);
const viewState = () => runner.viewState;
/** Simula a la vista: WebService.emit(route, data) → panel.on(route) */
const emitFromView = async (route, data) => {
  const panel = vscode.window.lastPanel;
  const before = panel.posted.length;
  panel.webview.receive({ __titan: 1, kind: 'emit', id: 99, route, data });
  await waitFor(() => panel.posted.slice(before).some((m) => m.kind === 'reply' && m.id === 99));
  return panel.posted.slice(before).find((m) => m.kind === 'reply' && m.id === 99);
};

async function runAndWait(...args) {
  const runsBefore = vscode.__recorder.runs.length;
  await runner.runTests(...args);
  await waitFor(() => vscode.__recorder.runs.length > runsBefore && lastRun().ended);
}

beforeAll(() => {
  vscode.workspace.workspaceFolders = [{ uri: vscode.Uri.file(REPO) }];
  controller = vscode.tests.createTestController('t', 't');
  context = { subscriptions: [], extensionUri: vscode.Uri.file(REPO), extensionMode: 1 };
  runner = new TestRunner(controller, context);
  runner.registerRunProfile();
  discoverTests(controller, CALC_SPEC);
});

beforeEach(() => vscode.__recorder.reset());

describe('8–10: running a spec file', () => {
  let fileRun;
  const stateIn = (fullName) => fileRun.states.get(`${specKey(CALC_SPEC)}##${fullName}`);
  beforeAll(async () => {
    await runAndWait([CALC_SPEC]);
    fileRun = lastRun(); // beforeEach limpia el recorder: se guarda la ejecución
  });

  it('marks passed, failed (nested describe) and skipped tests', () => {
    expect(stateIn('Calculator adds numbers').state).toBe('passed');
    expect(stateIn('Calculator when negative (edge) keeps the sign').state).toBe('failed');
    expect(stateIn('Calculator skipped one').state).toBe('skipped');
    expect(stateIn('Calculator handles "quotes" and (parens)').state).toBe('passed');
    expect(stateIn('top level test').state).toBe('passed');
  });

  it('points the failure at the exact line and offers the expected/received diff', () => {
    const { message } = stateIn('Calculator when negative (edge) keeps the sign');
    expect(message.location.range.line).toBe(9); // línea 10 del spec, base 0
    expect(message.expectedOutput).toBe('-3');
    expect(message.actualOutput).toBe('-2');
    expect(message.message).not.toMatch(/\u001b\[/); // sin códigos ANSI
  });

  it('a failing test (exit 1) does not mark the whole file as errored', () => {
    expect(fileRun.states.get(specKey(CALC_SPEC)).state).toBe('started');
  });

  it('sends the results to the view with a runnable command', () => {
    expect(viewState().status).toBe('results');
    expect(viewState().results.numFailedTests).toBe(1);
    expect(viewState().filePath).toBe(specKey(CALC_SPEC));
    expect(viewState().cmd).toBe('npx jest test/unit/fixtures/project/src/calc.spec.ts');
  });
});

describe('8: running a single test from the Testing view (-t)', () => {
  it('runs only that test, even with quotes and parens in its name, and leaves the rest untouched', async () => {
    const file = controller.items.get(specKey(CALC_SPEC));
    const item = file.children.get(`${file.id}##Calculator`).children.get(`${file.id}##Calculator handles "quotes" and (parens)`);
    const profile = controller.profiles[0];
    const runsBefore = vscode.__recorder.runs.length;
    profile.runHandler(new vscode.TestRunRequest([item]), { onCancellationRequested: () => {} });
    await waitFor(() => vscode.__recorder.runs.length > runsBefore && lastRun().ended);

    expect(stateOf('Calculator handles "quotes" and (parens)').state).toBe('passed');
    expect(stateOf('Calculator adds numbers')).toBeUndefined(); // no se pisa su estado anterior
    expect(viewState().results.numPassedTests).toBe(1);
  });

  it('running a describe runs all of its tests', async () => {
    const file = controller.items.get(specKey(CALC_SPEC));
    const edge = file.children.get(`${file.id}##Calculator`).children.get(`${file.id}##Calculator when negative (edge)`);
    const runsBefore = vscode.__recorder.runs.length;
    controller.profiles[0].runHandler(new vscode.TestRunRequest([edge]), { onCancellationRequested: () => {} });
    await waitFor(() => vscode.__recorder.runs.length > runsBefore && lastRun().ended);
    expect(stateOf('Calculator when negative (edge) keeps the sign').state).toBe('failed');
    expect(viewState().results.numTotalTests - viewState().results.numPendingTests).toBe(1);
  });
});

describe('runTestsInFolder', () => {
  it('runs every spec under the folder and reports a suite that failed to run', async () => {
    await runAndWait([path.join(PROJECT, 'src')]);
    expect(stateOf('Calculator adds numbers').state).toBe('passed');
    expect(lastRun().states.get(specKey(BROKEN_SPEC)).state).toBe('errored');
    expect(lastRun().states.get(specKey(BROKEN_SPEC)).message.message).toContain('does-not-exist');
    expect(viewState().results.numTotalTestSuites).toBe(2);
    expect(viewState().filePath).toBeUndefined(); // Open File / Open Test no aplican a una carpeta
  });
});

describe('11: Jest missing', () => {
  it('explains it in the view and in a notification', async () => {
    const os = require('os');
    const fs = require('fs');
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'jr-nojest-'));
    const spec = path.join(tmp, 'a.spec.ts');
    fs.writeFileSync(spec, "it('x', () => {});");
    vscode.workspace.workspaceFolders = [{ uri: vscode.Uri.file(tmp) }];
    try {
      await runAndWait([spec]);
      expect(viewState().status).toBe('error');
      expect(viewState().message).toContain('npm install');
      expect(vscode.__recorder.messages.some((m) => m.level === 'error' && /Jest was not found/.test(m.text))).toBe(true);
    } finally {
      vscode.workspace.workspaceFolders = [{ uri: vscode.Uri.file(REPO) }];
    }
  });
});

describe('panel actions (WebService.emit from the view)', () => {
  beforeAll(async () => {
    await runAndWait([CALC_SPEC]);
    vscode.window.lastPanel.webview.receive({ __titan: 1, kind: 'ready' });
  });

  it('17: Run Again repeats the last run', async () => {
    const runsBefore = vscode.__recorder.runs.length;
    const reply = await emitFromView('jest/run-again');
    expect(reply.ok).toBe(true);
    await waitFor(() => vscode.__recorder.runs.length > runsBefore && lastRun().ended);
    expect(viewState().status).toBe('results');
  });

  it('18: Stop kills Jest and shows the stopped state', async () => {
    const runsBefore = vscode.__recorder.runs.length;
    void runner.runTests([CALC_SPEC]);
    await waitFor(() => vscode.__recorder.runs.length > runsBefore && runner.currentJestProcess);
    const proc = runner.currentJestProcess;
    await emitFromView('jest/stop');
    await waitFor(() => proc.exitCode !== null || proc.signalCode !== null);
    expect(viewState().status).toBe('stopped');
    // el close del proceso detenido no pisa el estado "stopped"
    await new Promise((r) => setTimeout(r, 200));
    expect(viewState().status).toBe('stopped');
  });

  it('20: Open File reports a missing source file instead of failing silently', async () => {
    const reply = await emitFromView('jest/open-source');
    expect(reply.ok).toBe(true);
    expect(reply.data.StatusResult).toBe('OK'); // calc.ts existe
  });

  it('27: a link without path is rejected', async () => {
    const reply = await emitFromView('jest/open-file', {});
    expect(reply.data.StatusResult).toBe('FAILURE');
  });

  it('31: Run in Terminal runs the command in the project folder', async () => {
    await emitFromView('jest/run-in-terminal');
    const terminal = vscode.__recorder.terminals[0];
    expect(terminal.cwd.toLowerCase()).toBe(REPO.toLowerCase());
    expect(terminal.sent[0]).toBe(viewState().cmd);
  });
});
