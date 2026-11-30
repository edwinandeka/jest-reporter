/*
 * Perfiles Debug y Coverage del panel Testing (y sus botones en la vista).
 * Ejecutan Jest DE VERDAD sobre test/unit/fixtures/project.
 */
const path = require('path');
const vscode = require('vscode');
const { parseIstanbulFile, totals } = require('../../out/back/coverage');
const { TestRunner } = require('../../out/back/testRunner');
const { discoverTests, specKey } = require('../../out/back/testDiscovery');

const REPO = path.join(__dirname, '../..');
const PROJECT = path.join(__dirname, 'fixtures/project');
const CALC_SPEC = path.join(PROJECT, 'src/calc.spec.ts');
const CALC = path.join(PROJECT, 'src/calc.ts');

const waitFor = async (check, ms = 60000) => {
  const start = Date.now();
  while (!check()) {
    if (Date.now() - start > ms) throw new Error('timeout');
    await new Promise((r) => setTimeout(r, 50));
  }
};

describe('parseIstanbulFile', () => {
  const file = {
    path: '/p/a.ts',
    statementMap: {
      0: { start: { line: 1, column: 0 }, end: { line: 1, column: 30 } },
      1: { start: { line: 2, column: 2 }, end: { line: 2, column: 20 } },
      2: { start: { line: 4, column: 2 }, end: { line: 4, column: null } },
    },
    s: { 0: 3, 1: 0, 2: 1 },
    fnMap: { 0: { name: 'add', decl: { start: { line: 1, column: 9 }, end: { line: 1, column: 12 } }, loc: { start: { line: 1, column: 0 }, end: { line: 5, column: 1 } } } },
    f: { 0: 3 },
    branchMap: { 0: { locations: [{ start: { line: 2, column: 2 }, end: { line: 2, column: 10 } }, { start: { line: 2, column: 12 }, end: { line: 2, column: 20 } }] } },
    b: { 0: [0, 2] },
  };

  it('counts statements, branches, functions and lines', () => {
    const c = parseIstanbulFile(file);
    expect(c.statements).toEqual({ covered: 2, total: 3 });
    expect(c.branches).toEqual({ covered: 1, total: 2 });
    expect(c.functions).toEqual({ covered: 1, total: 1 });
    expect(c.lines).toEqual({ covered: 2, total: 3 });
  });

  it('converts positions to base 0, handles "end of line" and hangs branches from their statement', () => {
    const c = parseIstanbulFile(file);
    expect(c.details.statements[0]).toMatchObject({ line: 0, column: 0, endLine: 0, endColumn: 30, count: 3 });
    expect(c.details.statements[2]).toMatchObject({ line: 3, column: 2, endColumn: 3 }); // column null
    expect(c.details.statements[1].branches.map((b) => b.count)).toEqual([0, 2]);
    expect(c.details.functions[0]).toMatchObject({ name: 'add', line: 0, column: 9, count: 3 });
  });

  it('adds totals across files', () => {
    const c = parseIstanbulFile(file);
    expect(totals([c, c]).statements).toEqual({ covered: 4, total: 6 });
  });
});

describe('profiles', () => {
  let controller;
  let runner;
  const lastRun = () => vscode.__recorder.runs[vscode.__recorder.runs.length - 1];
  const profile = (kind) => controller.profiles.find((p) => p.kind === kind);

  beforeAll(() => {
    vscode.workspace.workspaceFolders = [{ uri: vscode.Uri.file(REPO) }];
    controller = vscode.tests.createTestController('t', 't');
    runner = new TestRunner(controller, { subscriptions: [], extensionUri: vscode.Uri.file(REPO), extensionMode: 1 });
    runner.registerRunProfile();
    discoverTests(controller, CALC_SPEC);
  });

  beforeEach(() => vscode.__recorder.reset());

  it('registers Run, Debug and Coverage profiles in the Testing view', () => {
    expect(controller.profiles.map((p) => [p.label, p.kind, p.isDefault])).toEqual([
      ['Jest Reporter', vscode.TestRunProfileKind.Run, true],
      ['Jest Reporter: Debug', vscode.TestRunProfileKind.Debug, true],
      ['Jest Reporter: Coverage', vscode.TestRunProfileKind.Coverage, true],
    ]);
    expect(typeof profile(vscode.TestRunProfileKind.Coverage).loadDetailedCoverage).toBe('function');
  });

  describe('Coverage', () => {
    let run;
    beforeAll(async () => {
      vscode.__recorder.reset();
      const file = controller.items.get(specKey(CALC_SPEC));
      profile(vscode.TestRunProfileKind.Coverage).runHandler(new vscode.TestRunRequest([file]), { onCancellationRequested: () => {} });
      await waitFor(() => vscode.__recorder.runs.length && lastRun().ended);
      run = lastRun();
    });

    it('still marks the tests', () => {
      expect(run.states.get(`${specKey(CALC_SPEC)}##Calculator adds numbers`).state).toBe('passed');
    });

    it('publishes file coverage to VS Code, tied to the coverage profile', () => {
      expect(run.request.profile).toBe(profile(vscode.TestRunProfileKind.Coverage));
      const calc = run.coverage.find((fc) => fc.uri.fsPath.toLowerCase() === vscode.Uri.file(CALC).fsPath.toLowerCase());
      expect(calc.statementCoverage).toEqual({ covered: 2, total: 2 });
      expect(calc.declarationCoverage).toEqual({ covered: 1, total: 1 });
    });

    it('serves line details when VS Code asks for them', async () => {
      const calc = run.coverage.find((fc) => /calc\.ts$/.test(fc.uri.fsPath));
      const details = await profile(vscode.TestRunProfileKind.Coverage).loadDetailedCoverage(run, calc, {});
      expect(details.filter((d) => d instanceof vscode.StatementCoverage).length).toBe(2);
      expect(details.some((d) => d instanceof vscode.DeclarationCoverage && d.executed === 2)).toBe(true);
    });

    it('sends a coverage summary to the view and leaves no report in the project', () => {
      const cov = runner.viewState.coverage;
      expect(cov.files.map((f) => f.relative)).toEqual(['test/unit/fixtures/project/src/calc.ts']);
      expect(cov.totals.lines).toEqual({ covered: 1, total: 1 }); // calc.ts es una sola línea
      expect(runner.viewState.cmd).toContain('--coverage');
      expect(require('fs').existsSync(path.join(REPO, 'coverage'))).toBe(false);
    });
  });

  describe('Debug', () => {
    it('launches Jest under the Node debugger, linked to the test run, and reads results when the session ends', async () => {
      const file = controller.items.get(specKey(CALC_SPEC));
      const item = file.children.get(`${file.id}##Calculator`).children.get(`${file.id}##Calculator adds numbers`);
      profile(vscode.TestRunProfileKind.Debug).runHandler(new vscode.TestRunRequest([item]), { onCancellationRequested: () => {} });
      await waitFor(() => vscode.__recorder.runs.length && lastRun().ended);

      const session = vscode.debug.sessions[vscode.debug.sessions.length - 1];
      expect(session.configuration).toMatchObject({ type: 'node', request: 'launch', cwd: expect.any(String) });
      expect(session.configuration.args).toEqual(expect.arrayContaining(['--runInBand', '-t', '^Calculator adds numbers$']));
      expect(session.configuration.args.some((a) => a.startsWith('--outputFile='))).toBe(true);
      expect(session.options.testRun).toBe(lastRun());

      expect(lastRun().states.get(item.id).state).toBe('passed');
      expect(runner.viewState).toMatchObject({ status: 'results', mode: 'debug' });
    });

    it('Stop ends the debug session and shows the stopped state', async () => {
      const runsBefore = vscode.__recorder.runs.length;
      void runner.runTests([CALC_SPEC], undefined, false, 'debug');
      await waitFor(() => vscode.__recorder.runs.length > runsBefore && runner.currentDebugSession);
      runner.stopCurrentTests();
      await waitFor(() => lastRun().ended);
      expect(runner.viewState.status).toBe('stopped');
    });
  });

  describe('buttons in the view', () => {
    it('jest/run-again with a mode re-runs the last target in that mode', async () => {
      await runner.runTests([CALC_SPEC]);
      await waitFor(() => lastRun().ended);
      const panel = vscode.window.lastPanel;
      panel.webview.receive({ __titan: 1, kind: 'emit', id: 50, route: 'jest/run-again', data: { mode: 'coverage' } });
      await waitFor(() => runner.viewState.mode === 'coverage' && runner.viewState.status === 'results');
      expect(runner.viewState.coverage.files.length).toBeGreaterThan(0);
    });
  });
});
