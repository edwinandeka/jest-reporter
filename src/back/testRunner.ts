import * as vscode from 'vscode';
import * as path from 'path';
import { spawn, ChildProcess } from 'child_process';
import * as os from 'os';
import * as fs from 'fs';
import state from './state';
import { openFileAtPathAndLine } from './backend';
import { createTitanPanel, TitanPanel } from './titan/titanWebview';
import { describeItemIds, discoverTests, findSpecFilesIn, specKey, splitTestItemId, testItemId } from './testDiscovery';
import {
  dedupeMessages, expectedActual, failureLocation, findJest, fullNameOf, isSkipped,
  JestBinary, quoteArg, stripAnsi, testNamePattern,
} from './jestResults';
import { FileCoverageData, parseIstanbul, totals } from './coverage';

/** Cómo se ejecuta Jest: normal, bajo el depurador o con cobertura. */
type RunMode = 'run' | 'debug' | 'coverage';

/** Resumen de cobertura para la vista (sin el detalle por línea). */
interface CoverageView {
  files: Array<{ path: string; relative: string } & Omit<FileCoverageData, 'path' | 'details'>>;
  totals: Omit<FileCoverageData, 'path' | 'details'>;
}

/**
 * Resultado de un test individual en Jest.
 */
interface JestAssertionResult {
  title: string;
  fullName?: string;
  ancestorTitles?: string[];
  status: 'passed' | 'failed' | 'skipped' | 'pending' | 'todo' | 'disabled';
  failureMessages: string[];
  duration?: number;
}

/**
 * Resultado de un archivo de tests en Jest.
 */
interface JestTestResult {
  name: string;
  status: 'passed' | 'failed';
  assertionResults: JestAssertionResult[];
  message: string;
  startTime?: number;
  endTime?: number;
}

/**
 * Resultados completos de Jest.
 */
interface JestResults {
  testResults: JestTestResult[];
  numPassedTestSuites: number;
  numFailedTestSuites: number;
  numTotalTestSuites: number;
  numPassedTests: number;
  numFailedTests: number;
  numTotalTests: number;
  snapshot: {
    total: number;
  };
  outputError?: string;
}

/**
 * Lo que pinta la vista Titan app/jest/results. Es el ÚNICO estado de la UI:
 * la vista lo pide al montar ('jest/state') y lo recibe cada vez que cambia.
 */
interface JestViewState {
  status: 'idle' | 'loading' | 'results' | 'error' | 'stopped';
  mode?: RunMode;
  filename?: string;
  filePath?: string;
  title?: string;
  cmd?: string;
  results?: JestResults;
  coverage?: CoverageView;
  message?: string;
}

/**
 * Clase que maneja la ejecución de pruebas Jest en VS Code.
 * Se encarga de ejecutar Jest, procesar los resultados y actualizar la UI.
 */
export class TestRunner {
  private controller: vscode.TestController;
  private context: vscode.ExtensionContext;
  private panel: TitanPanel | null = null;
  private viewState: JestViewState = { status: 'idle' };
  /** Última ejecución, para "Run Again" */
  private lastRun: { targets: string[]; fullName?: string; isDescribe: boolean } | null = null;
  /** Carpeta donde se ejecutó Jest: la terminal corre el comando ahí */
  private lastCwd: string | undefined;
  private currentJestProcess: ChildProcess | null = null;
  private currentDebugSession: vscode.DebugSession | null = null;
  /** Número de la ejecución vigente: una que termina tarde no pisa a la nueva */
  private runSeq: number = 0;
  private profiles: Partial<Record<RunMode, vscode.TestRunProfile>> = {};
  /** Detalle de cobertura por archivo (uri → datos), para loadDetailedCoverage */
  private coverageDetails: Map<string, FileCoverageData> = new Map();
  private terminalCwd: string | undefined;

  /**
   * Crea una instancia de TestRunner.
   * @param controller - El controlador de pruebas de VS Code.
   * @param context - El contexto de la extensión.
   */
  constructor(
    controller: vscode.TestController,
    context: vscode.ExtensionContext
  ) {
    this.controller = controller;
    this.context = context;
  }

  /**
   * Registra el RunProfile para ejecutar pruebas desde el Testing Panel.
   * Este método debe llamarse UNA SOLA VEZ durante la activación de la extensión.
   */
  public registerRunProfile(): void {
    this.profiles.run = this.controller.createRunProfile(
      'Jest Reporter',
      vscode.TestRunProfileKind.Run,
      (request, token) => this.runTestsRequest(request, token, 'run'),
      true
    );
    this.profiles.debug = this.controller.createRunProfile(
      'Jest Reporter: Debug',
      vscode.TestRunProfileKind.Debug,
      (request, token) => this.runTestsRequest(request, token, 'debug'),
      true
    );
    const coverage: vscode.TestRunProfile = this.controller.createRunProfile(
      'Jest Reporter: Coverage',
      vscode.TestRunProfileKind.Coverage,
      (request, token) => this.runTestsRequest(request, token, 'coverage'),
      true
    );
    coverage.loadDetailedCoverage = async (_run: vscode.TestRun, fileCoverage: vscode.FileCoverage) =>
      this.loadDetailedCoverage(fileCoverage);
    this.profiles.coverage = coverage;
  }

  /**
   * Abre un panel webview para mostrar los resultados de las pruebas.
   * @param filename - Nombre del archivo de prueba que se está ejecutando.
   */
  private openWebview(filename: string): void {
    const panel: TitanPanel = createTitanPanel(this.context, {
      viewType: 'webview-jest-reporter',
      title: `Jest-R ${filename || ''}`,
      root: 'src/front',
      initialView: { container: 'app', module: 'jest', view: 'index' },
      debug: this.context.extensionMode === vscode.ExtensionMode.Development,
    });

    // Rutas que la vista llama con WebService.emit(ruta, datos)
    panel.on('jest/state', () => ({ StatusResult: 'OK', state: this.viewState }));

    // Run Again / Debug / Coverage desde la vista: lo mismo que la última vez, en el modo pedido
    panel.on('jest/run-again', (data?: { mode?: RunMode }) => {
      if (!this.lastRun) {
        return { StatusResult: 'FAILURE', ErrorMessage: 'There is no previous run to repeat' };
      }
      const mode: RunMode = data?.mode === 'debug' || data?.mode === 'coverage' ? data.mode : 'run';
      void this.runTests(this.lastRun.targets, this.lastRun.fullName, this.lastRun.isDescribe, mode);
      return undefined;
    });

    panel.on('jest/stop', () => {
      this.stopCurrentTests();
    });

    panel.on('jest/open-file', (data: { path?: string; line?: number }) => {
      if (!data || !data.path) {
        return { StatusResult: 'FAILURE', ErrorMessage: 'Missing file path' };
      }
      this.openFile(data.path, data.line || 1);
      return undefined;
    });

    panel.on('jest/open-test', () => this.openCurrentFile(false));
    panel.on('jest/open-source', () => this.openCurrentFile(true));

    panel.on('jest/run-in-terminal', () => {
      // el comando lo arma la extensión: la vista no puede mandar texto arbitrario a la terminal
      if (!this.viewState.cmd) {
        return { StatusResult: 'FAILURE', ErrorMessage: 'There is no command to run' };
      }
      this.runCommandInTerminal(this.viewState.cmd, this.lastCwd);
      return undefined;
    });

    panel.onDidDispose(() => {
      this.panel = null;
    });

    this.panel = panel;
  }

  /** Cambia el estado de la UI y se lo empuja a la vista. */
  private setViewState(next: JestViewState): void {
    this.viewState = next;
    this.panel?.emit('jest/state', next);
  }

  /** Error en la ejecución actual, conservando archivo y comando para la barra y el pie. */
  private showError(message: string): void {
    const { filename, filePath, title, cmd } = this.viewState;
    this.setViewState({ status: 'error', filename, filePath, title, cmd, message });
  }

  private openFile(filePath: string, line: number): void {
    // Jest escribe rutas relativas a la carpeta donde corrió (en un monorepo, el paquete)
    if (!path.isAbsolute(filePath) && this.lastCwd && fs.existsSync(path.join(this.lastCwd, filePath))) {
      filePath = path.join(this.lastCwd, filePath);
    }
    const workspacePath: string | undefined = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
    if (workspacePath) {
      openFileAtPathAndLine(filePath, line, workspacePath);
    } else {
      void vscode.window.showTextDocument(vscode.Uri.file(filePath));
    }
  }

  /** Abre el spec de la ejecución actual o, con source = true, el archivo que prueba. */
  private openCurrentFile(source: boolean): { StatusResult: string; ErrorMessage?: string } {
    const specPath: string | undefined = this.viewState.filePath;
    if (!specPath) {
      return { StatusResult: 'FAILURE', ErrorMessage: 'Open File and Open Test work when a single spec file was run' };
    }
    const target: string = source ? specPath.replace(/\.spec\.ts$/, '.ts') : specPath;
    if (source && !fs.existsSync(target)) {
      return { StatusResult: 'FAILURE', ErrorMessage: `File not found: ${path.basename(target)}` };
    }
    this.openFile(target, 1);
    return { StatusResult: 'OK' };
  }

  /**
   * Procesa una solicitud del panel Testing: ▶ en el árbol, en el margen del
   * editor o "Run All" (sin include: todos los archivos cargados).
   * @param request - La solicitud de ejecución.
   * @param token - Cancelación: el ■ del panel Testing detiene Jest.
   */
  private runTestsRequest(request: vscode.TestRunRequest, token: vscode.CancellationToken, mode: RunMode = 'run'): void {
    const include: vscode.TestItem[] = request.include ? [...request.include] : this.topLevelItems();
    if (include.length === 0) {
      return;
    }
    token.onCancellationRequested(() => this.stopCurrentTests());

    // un único describe/test: su archivo filtrado con -t; si no, los archivos completos
    if (include.length === 1 && include[0].id.includes('##')) {
      const [file, fullName]: string[] = splitTestItemId(include[0].id);
      void this.runTests([file], fullName, describeItemIds.has(include[0].id), mode);
      return;
    }
    const files: string[] = Array.from(new Set(include.map((item: vscode.TestItem) => splitTestItemId(item.id)[0])));
    void this.runTests(files, undefined, false, mode);
  }

  private topLevelItems(): vscode.TestItem[] {
    const items: vscode.TestItem[] = [];
    this.controller.items.forEach((item: vscode.TestItem) => items.push(item));
    return items;
  }

  /**
   * Ejecuta Jest sobre specs o carpetas.
   * @param targets - Archivos .spec.ts y/o carpetas.
   * @param fullName - Nombre completo de un describe o test para filtrar con -t (opcional).
   * @param isDescribe - true si fullName es un describe (abarca a sus hijos).
   * @param mode - run: normal; debug: bajo el depurador de Node; coverage: con --coverage.
   */
  public async runTests(targets: string[], fullName?: string, isDescribe: boolean = false, mode: RunMode = 'run'): Promise<void> {
    targets = targets.map((target: string) => specKey(target));
    if (targets.length === 0) {
      return;
    }
    this.lastRun = { targets, fullName, isDescribe };
    const seq: number = ++this.runSeq;

    const workspaceRoot: string | undefined = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
    const isFolder = (target: string): boolean => fs.existsSync(target) && fs.statSync(target).isDirectory();

    // Items del panel Testing que abarca esta ejecución (se descubren si hacía falta)
    const specFiles: string[] = targets.flatMap((target: string) => (isFolder(target) ? findSpecFilesIn(target) : [target]));
    const fileItems: vscode.TestItem[] = specFiles
      .filter((spec: string) => fs.existsSync(spec))
      .map((spec: string) => this.controller.items.get(specKey(spec)) ?? discoverTests(this.controller, spec));
    const scoped: vscode.TestItem | undefined = fullName && fileItems[0]
      ? findChild(fileItems[0], testItemId(fileItems[0].id, fullName))
      : undefined;
    const scopeItems: vscode.TestItem[] = scoped ? [scoped] : fileItems;

    // solo se actualizan los tests que entran en esta ejecución: con -t, Jest
    // reporta los filtrados como "pending" y no deben quedar como omitidos
    const inScopeMap: Map<string, vscode.TestItem> = new Map();
    scopeItems.forEach((item: vscode.TestItem) => collectItems(item, inScopeMap));
    const inScope: Set<string> = new Set(inScopeMap.keys());

    await vscode.commands.executeCommand('workbench.view.extension.test');
    // la ejecución se asocia a su perfil: VS Code le pide a ESE perfil el detalle de cobertura
    const run: vscode.TestRun = this.controller.createTestRun(new vscode.TestRunRequest(scopeItems, undefined, this.profiles[mode]));
    scopeItems.forEach((item: vscode.TestItem) => markStarted(run, item));

    // Panel de resultados
    const single: boolean = targets.length === 1;
    const label: string = single ? path.basename(targets[0]) : `${targets.length} targets`;
    if (this.panel === null) {
      this.openWebview(label);
    } else {
      this.panel.title = `Jest-R ${label}`;
    }

    const jest: JestBinary | null = workspaceRoot ? findJest(targets[0], workspaceRoot) : null;
    const pattern: string | undefined = fullName ? testNamePattern(fullName, isDescribe) : undefined;
    const modeArgs: string[] = mode === 'debug' ? ['--runInBand'] : mode === 'coverage' ? ['--coverage'] : [];

    const jestArgs: string[] = ['--json', '--testLocationInResults', ...modeArgs, ...targets.map(toJestPath)];
    if (mode !== 'debug') {
      jestArgs.unshift('--verbose');
    }
    if (pattern) {
      jestArgs.push('-t', pattern);
    }
    let coverageDir: string | undefined;
    if (mode === 'coverage') {
      // carpeta temporal: el reporte no ensucia el proyecto del usuario
      coverageDir = fs.mkdtempSync(path.join(os.tmpdir(), 'jest-reporter-coverage-'));
      jestArgs.push('--coverageReporters=json', `--coverageDirectory=${coverageDir}`);
    }

    const cmdTargets: string[] = targets.map((target: string) => toJestPath(path.relative(jest?.root ?? workspaceRoot ?? '', target) || '.'));
    const cmd: string = ['npx jest', ...modeArgs, ...cmdTargets.map(quoteArg), ...(pattern ? ['-t', quoteArg(pattern)] : [])].join(' ');
    this.lastCwd = jest?.root ?? workspaceRoot;

    this.setViewState({
      status: 'loading',
      mode,
      filename: label,
      // Open File / Open Test solo tienen sentido con un único spec
      filePath: single && targets[0].endsWith('.spec.ts') ? targets[0] : undefined,
      title: fullName,
      cmd,
    });

    const fail = (reason: string, notify?: string): void => {
      if (notify) {
        void vscode.window.showErrorMessage(`Jest Reporter: ${notify}`);
      }
      scopeItems.forEach((item: vscode.TestItem) => run.errored(item, new vscode.TestMessage(reason)));
      this.showError(reason);
      removeDir(coverageDir);
      run.end();
    };

    if (!jest) {
      run.appendOutput('Jest is not installed.\r\n');
      fail('Jest was not found in node_modules.\nRun "npm install" in the project and try again.', 'Jest was not found in node_modules. Run "npm install" in the project.');
      return;
    }

    /** Fin común de los tres modos: resultados, cobertura y cierre de la ejecución. */
    const finish = (output: string, outputError: string): void => {
      if (seq !== this.runSeq || this.viewState.status === 'stopped') {
        // detenida o reemplazada por otra ejecución: su salida ya no es la que la UI muestra
        removeDir(coverageDir);
        run.end();
        return;
      }
      if (this.panel === null) {
        this.openWebview(label);
      }
      const coverage: FileCoverageData[] = coverageDir ? readCoverage(coverageDir) : [];
      removeDir(coverageDir);

      // Que los tests fallen (exit 1) es normal: el error real es no tener resultados
      if (!this.processJestResults(run, output, outputError, inScope, coverageDir ? coverage : undefined)) {
        const reason: string = stripAnsi(outputError).trim() || 'Jest did not return results.';
        scopeItems.forEach((item: vscode.TestItem) => run.errored(item, new vscode.TestMessage(reason)));
      }
      this.publishCoverage(run, coverage);
      run.end();
    };

    if (mode === 'debug') {
      await this.debugJest(run, jest, jestArgs, seq, finish, fail);
      return;
    }

    /* Sin shell: node + jest.js recibe los argumentos tal cual (un título
       con comillas o paréntesis no rompe nada) y Stop mata a Jest, no a una
       shell intermedia. El .bin con shell queda solo de respaldo. */
    const jestProcess: ChildProcess = jest.script
      ? spawn('node', [jest.script, ...jestArgs], { cwd: jest.root, shell: false })
      : spawn(jest.bin as string, jestArgs.map(quoteArg), { cwd: jest.root, shell: true });
    this.currentJestProcess = jestProcess;

    let output: string = '';
    let outputError: string = '';
    jestProcess.stdout?.on('data', (data: Buffer) => {
      output += data.toString();
    });
    jestProcess.stderr?.on('data', (data: Buffer) => {
      outputError += data.toString();
      run.appendOutput(data.toString().replace(/\r?\n/g, '\r\n'));
    });

    jestProcess.on('close', () => {
      if (this.currentJestProcess === jestProcess) {
        this.currentJestProcess = null;
      }
      finish(output, outputError);
    });

    jestProcess.on('error', (error: Error) => {
      if (this.currentJestProcess !== jestProcess) {
        return;
      }
      this.currentJestProcess = null;
      fail(`Could not start Jest:\n${error.message}`, `could not start Jest: ${error.message}`);
    });
  }

  /**
   * Modo debug: Jest bajo el depurador de Node (--runInBand: un solo proceso,
   * los breakpoints se respetan), enlazado a la ejecución del panel Testing.
   * El depurador es dueño del proceso, así que los resultados se leen de
   * --outputFile cuando la sesión termina.
   */
  private async debugJest(
    run: vscode.TestRun,
    jest: JestBinary,
    jestArgs: string[],
    seq: number,
    finish: (output: string, outputError: string) => void,
    fail: (reason: string, notify?: string) => void
  ): Promise<void> {
    if (!jest.script) {
      fail('Debugging needs node_modules/jest/bin/jest.js, which was not found.');
      return;
    }

    const id: string = `jest-reporter-${Date.now()}-${seq}`;
    const outFile: string = path.join(os.tmpdir(), `${id}.json`);
    const folder: vscode.WorkspaceFolder | undefined =
      vscode.workspace.getWorkspaceFolder(vscode.Uri.file(jest.root)) ?? vscode.workspace.workspaceFolders?.[0];

    const config: vscode.DebugConfiguration = {
      type: 'node',
      request: 'launch',
      name: 'Jest Reporter: Debug',
      program: jest.script,
      args: [...jestArgs, `--outputFile=${outFile}`],
      cwd: jest.root,
      console: 'integratedTerminal',
      internalConsoleOptions: 'neverOpen',
      skipFiles: ['<node_internals>/**'],
      jestReporterId: id, // para reconocer la sesión al terminar
    };

    const disposables: vscode.Disposable[] = [];
    const ended: Promise<void> = new Promise<void>((resolve: () => void) => {
      disposables.push(vscode.debug.onDidStartDebugSession((session: vscode.DebugSession) => {
        if (session.configuration.jestReporterId === id && !session.parentSession) {
          this.currentDebugSession = session;
        }
      }));
      disposables.push(vscode.debug.onDidTerminateDebugSession((session: vscode.DebugSession) => {
        if (session.configuration.jestReporterId === id && !session.parentSession) {
          resolve();
        }
      }));
    });

    const started: boolean = await vscode.debug.startDebugging(folder, config, { testRun: run });
    if (!started) {
      disposables.forEach((d: vscode.Disposable) => d.dispose());
      fail('The debugger could not start. Check that the JavaScript debugger is enabled in VS Code.');
      return;
    }

    await ended;
    disposables.forEach((d: vscode.Disposable) => d.dispose());
    this.currentDebugSession = null;

    let output: string = '';
    try {
      output = fs.readFileSync(outFile, 'utf8');
    } catch {
      output = '';
    }
    fs.rmSync(outFile, { force: true });
    finish(output, output ? '' : 'The debug session ended before Jest reported results.');
  }

  /** Resumen para la vista: rutas relativas a donde corrió Jest, sin el detalle por línea. */
  private coverageView(files: FileCoverageData[]): CoverageView {
    const strip = ({ path: filePath, details: _details, ...counts }: FileCoverageData) => ({
      path: filePath,
      relative: toJestPath(path.relative(this.lastCwd ?? '', filePath)),
      ...counts,
    });
    return { files: files.map(strip), totals: totals(files) };
  }

  /** Cobertura al panel Testing de VS Code (resaltado en el editor y vista Test Coverage). */
  private publishCoverage(run: vscode.TestRun, files: FileCoverageData[]): void {
    for (const file of files) {
      const uri: vscode.Uri = vscode.Uri.file(file.path);
      const count = (c: { covered: number; total: number }): vscode.TestCoverageCount => new vscode.TestCoverageCount(c.covered, c.total);
      run.addCoverage(new vscode.FileCoverage(uri, count(file.statements), count(file.branches), count(file.functions)));
      this.coverageDetails.set(uri.toString(), file);
    }
  }

  /** Detalle por línea que VS Code pide al abrir un archivo con la cobertura activa. */
  private loadDetailedCoverage(fileCoverage: vscode.FileCoverage): vscode.FileCoverageDetail[] {
    const file: FileCoverageData | undefined = this.coverageDetails.get(fileCoverage.uri.toString());
    if (!file) {
      return [];
    }
    const range = (s: { line: number; column: number; endLine: number; endColumn: number }): vscode.Range =>
      new vscode.Range(new vscode.Position(s.line, s.column), new vscode.Position(s.endLine, s.endColumn));

    const statements: vscode.FileCoverageDetail[] = file.details.statements.map((st) => new vscode.StatementCoverage(
      st.count,
      range(st),
      st.branches.map((b) => new vscode.BranchCoverage(b.count, range(b)))
    ));
    const declarations: vscode.FileCoverageDetail[] = file.details.functions.map((fn) =>
      new vscode.DeclarationCoverage(fn.name || '(anonymous)', fn.count, range(fn)));
    return [...statements, ...declarations];
  }

  /**
   * Lee el JSON de Jest, lo manda a la vista y marca cada test en el panel Testing.
   * @returns false si no hubo resultados que leer (la vista ya muestra el error).
   */
  private processJestResults(
    run: vscode.TestRun,
    output: string,
    outputError: string,
    inScope: Set<string>,
    coverage?: FileCoverageData[]
  ): boolean {
    const index: number = output.indexOf('{');
    let results: JestResults | null = null;
    if (index >= 0) {
      try {
        results = JSON.parse(output.substring(index).trim()) as JestResults;
      } catch {
        results = null;
      }
    }

    if (!results || !Array.isArray(results.testResults)) {
      const detail: string = stripAnsi(outputError).trim() || stripAnsi(output).trim() || 'Jest produced no output.';
      this.showError(`Jest did not return results.\n\n${detail}`);
      return false;
    }

    results.outputError = outputError;
    results.testResults.forEach((file: JestTestResult) => {
      (file.assertionResults || []).forEach((assertion: JestAssertionResult) => {
        assertion.failureMessages = dedupeMessages(assertion.failureMessages);
      });
    });

    this.setViewState({
      ...this.viewState,
      status: 'results',
      results,
      coverage: coverage ? this.coverageView(coverage) : undefined,
    });
    state.setTestResults(results);
    this.markResults(run, results, inScope);
    return true;
  }

  /** Cruza cada resultado de Jest con su TestItem por nombre completo (anidados incluidos). */
  private markResults(run: vscode.TestRun, results: JestResults, inScope: Set<string>): void {
    for (const file of results.testResults) {
      const key: string = specKey(file.name);
      const fileItem: vscode.TestItem | undefined =
        this.controller.items.get(key) ?? (fs.existsSync(key) ? discoverTests(this.controller, key) : undefined);
      if (!fileItem) {
        continue;
      }

      // suite que no llegó a correr (import roto, error de sintaxis…)
      if (!file.assertionResults?.length && file.status === 'failed') {
        run.errored(fileItem, new vscode.TestMessage(stripAnsi(file.message || 'Test suite failed to run')));
        continue;
      }

      const byId: Map<string, vscode.TestItem> = new Map();
      collectItems(fileItem, byId);

      for (const assertion of file.assertionResults || []) {
        const item: vscode.TestItem | undefined = byId.get(testItemId(fileItem.id, fullNameOf(assertion)));
        if (!item || (inScope.size > 0 && !inScope.has(item.id))) {
          continue;
        }
        if (assertion.status === 'passed') {
          run.passed(item, assertion.duration);
        } else if (assertion.status === 'failed') {
          run.failed(item, this.failureMessage(item, fileItem, assertion), assertion.duration);
        } else if (isSkipped(assertion.status)) {
          run.skipped(item);
        }
      }
    }
  }

  /** TestMessage con la línea exacta del fallo y, si se puede, Expected/Received para la vista de diff. */
  private failureMessage(item: vscode.TestItem, fileItem: vscode.TestItem, assertion: JestAssertionResult): vscode.TestMessage {
    const text: string = stripAnsi(assertion.failureMessages.join('\n\n'));
    const message: vscode.TestMessage = new vscode.TestMessage(text);

    const pair: { expected: string; actual: string } | null = expectedActual(text);
    if (pair) {
      message.expectedOutput = pair.expected;
      message.actualOutput = pair.actual;
    }

    const where: { line: number; column: number } | null = fileItem.uri ? failureLocation(text, fileItem.uri.fsPath) : null;
    if (where && fileItem.uri) {
      message.location = new vscode.Location(fileItem.uri, new vscode.Position(where.line - 1, Math.max(0, where.column - 1)));
    } else if (item.uri && item.range) {
      message.location = new vscode.Location(item.uri, item.range);
    }
    return message;
  }

  /**
   * Busca y abre un método en el archivo TypeScript basándose en el nombre de la prueba.
   * Analiza el código de la prueba para encontrar llamadas a métodos y luego busca esos métodos en el archivo .ts
   * @param specPath - Ruta del archivo .spec.ts
   * @param tsPath - Ruta del archivo .ts correspondiente
   * @param testName - Nombre de la prueba (ej: "should create" o "HomeComponent should create")
   * @param workspacePath - Ruta del workspace
   */
  private findAndOpenMethod(specPath: string, tsPath: string, testName: string, workspacePath: string): void {

    // Normalizar las rutas
    specPath = specPath.replace(/\//gm, '\\');
    tsPath = tsPath.replace(/\//gm, '\\');

    const isSpecAbsolute: boolean = path.isAbsolute(specPath);
    const isTsAbsolute: boolean = path.isAbsolute(tsPath);

    const finalSpecPath: string = isSpecAbsolute ? specPath : path.join(workspacePath, specPath);
    const finalTsPath: string = isTsAbsolute ? tsPath : path.join(workspacePath, tsPath);

    console.log('🔍 Analizando prueba en:', finalSpecPath);
    console.log('🔍 Buscando método en:', finalTsPath);
    console.log('📝 Nombre de la prueba:', testName);

    // Verificar si los archivos existen
    if (!fs.existsSync(finalSpecPath)) {
      vscode.window.showWarningMessage(`No se encontró el archivo de prueba: ${finalSpecPath}`);
      return;
    }

    if (!fs.existsSync(finalTsPath)) {
      vscode.window.showWarningMessage(`No se encontró el archivo: ${finalTsPath}`);
      return;
    }

    // 1. Leer el archivo de prueba y extraer los métodos llamados en el test específico
    const specContent: string = fs.readFileSync(finalSpecPath, 'utf8');
    const methodsCalledInTest: string[] = this.extractMethodCallsFromTest(specContent, testName);

    console.log('📞 Métodos encontrados en la prueba:', methodsCalledInTest);

    // 2. Leer el archivo TypeScript y crear un mapa de métodos con sus líneas
    const tsContent: string = fs.readFileSync(finalTsPath, 'utf8');
    const methodMap: Map<string, number> = this.buildMethodMap(tsContent);

    console.log('📋 Métodos disponibles en el archivo:', Array.from(methodMap.keys()));

    // 3. Buscar el primer método llamado en la prueba que exista en el archivo
    let foundLine: number = 0;
    let foundMethod: string = '';

    for (const methodName of methodsCalledInTest) {
      if (methodMap.has(methodName)) {
        foundLine = methodMap.get(methodName)!;
        foundMethod = methodName;
        console.log(`✅ Encontrado método "${foundMethod}" en línea ${foundLine}`);
        break;
      }
    }

    // Si no se encontró ningún método de la prueba, intentar con patrones del nombre de la prueba
    if (foundLine === 0) {
      const methodPatterns: string[] = this.extractMethodPatterns(testName);
      for (const pattern of methodPatterns) {
        if (methodMap.has(pattern)) {
          foundLine = methodMap.get(pattern)!;
          foundMethod = pattern;
          console.log(`✅ Encontrado método "${foundMethod}" por patrón en línea ${foundLine}`);
          break;
        }
      }
    }

    // Si aún no se encontró, abrir en la línea 1
    if (foundLine === 0) {
      foundLine = 1;
      console.log('⚠️ No se encontró un método específico, abriendo archivo en línea 1');
      vscode.window.showInformationMessage(`Opening ${path.basename(finalTsPath)} (no specific method found)`);
    } else {
      vscode.window.showInformationMessage(`Opening ${path.basename(finalTsPath)} at method: ${foundMethod}`);
    }

    // Abrir el archivo en la línea encontrada
    openFileAtPathAndLine(finalTsPath, foundLine, workspacePath);
  }

  /**
   * Extrae las llamadas a métodos dentro de un test específico en el archivo .spec.ts
   * Busca patrones como: component.methodName(), fixture.methodName(), service.methodName()
   * @param specContent - Contenido del archivo .spec.ts
   * @param testName - Nombre de la prueba
   * @returns Array de nombres de métodos llamados
   */
  private extractMethodCallsFromTest(specContent: string, testName: string): string[] {
    const methods: string[] = [];
    const lines: string[] = specContent.split('\n');

    // Encontrar el bloque de la prueba específica
    let inTargetTest: boolean = false;
    let braceCount: number = 0;
    let testStarted: boolean = false;

    for (let i: number = 0; i < lines.length; i++) {
      const line: string = lines[i];

      // Buscar el inicio del test: it('testName', ...
      if (line.includes(`it('${testName}'`) || line.includes(`it("${testName}"`) || line.includes(`it(\`${testName}\``)) {
        inTargetTest = true;
        testStarted = false;
      }

      if (inTargetTest) {
        // Contar llaves para saber cuándo termina el test
        const openBraces: number = (line.match(/\{/g) || []).length;
        const closeBraces: number = (line.match(/\}/g) || []).length;

        if (openBraces > 0) testStarted = true;
        braceCount += openBraces - closeBraces;

        // Extraer llamadas a métodos: component.method(), fixture.method(), etc.
        // Patrón: (component|fixture|service|instance)\.(\w+)\(
        const methodCallRegex: RegExp = /(?:component|fixture|service|instance)\.(\w+)\(/g;
        let match: RegExpExecArray | null;

        while ((match = methodCallRegex.exec(line)) !== null) {
          const methodName: string = match[1];
          if (!methods.includes(methodName)) {
            methods.push(methodName);
          }
        }

        // Si cerramos todas las llaves, terminamos el test
        if (testStarted && braceCount === 0) {
          break;
        }
      }
    }

    return methods;
  }

  /**
   * Construye un mapa de métodos y sus líneas en el archivo TypeScript
   * @param tsContent - Contenido del archivo .ts
   * @returns Map con nombre del método como clave y número de línea como valor
   */
  private buildMethodMap(tsContent: string): Map<string, number> {
    const methodMap: Map<string, number> = new Map<string, number>();
    const lines: string[] = tsContent.split('\n');

    for (let i: number = 0; i < lines.length; i++) {
      const line: string = lines[i].trim();

      // Buscar métodos: methodName() { o methodName(): type {
      // También constructor
      const methodRegex: RegExp = /^(?:public|private|protected)?\s*(\w+)\s*\([^)]*\)\s*(?::\s*[^{]+)?\s*\{/;
      const match: RegExpMatchArray | null = line.match(methodRegex);

      if (match) {
        const methodName: string = match[1];
        if (!methodMap.has(methodName)) {
          methodMap.set(methodName, i + 1); // +1 porque las líneas empiezan en 1
          console.log(`📌 Método encontrado: ${methodName} en línea ${i + 1}`);
        }
      }
    }

    return methodMap;
  }

  /**
   * Extrae posibles patrones de nombre de método desde el nombre de una prueba.
   * @param testName - Nombre de la prueba
   * @returns Array de posibles nombres de método
   */
  private extractMethodPatterns(testName: string): string[] {
    const patterns: string[] = [];

    // Remover prefijos comunes de pruebas
    const cleanName: string = testName
      .replace(/^(should|must|can|will|does)\s+/i, '')
      .replace(/\s+(correctly|properly|successfully)$/i, '');

    // Si contiene "create", buscar constructor y ngOnInit
    if (/\bcreate\b/i.test(testName)) {
      patterns.push('constructor', 'ngOnInit');
    }

    // Convertir palabras separadas por espacios a camelCase
    // Ej: "calculate total" -> "calculateTotal"
    const words: string[] = cleanName.split(/\s+/);
    if (words.length > 1) {
      const camelCase: string = words[0].toLowerCase() + words.slice(1).map((w: string) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase()).join('');
      patterns.push(camelCase);
    }

    // Añadir la palabra principal (primera palabra significativa)
    if (words.length > 0 && words[0].length > 2) {
      patterns.push(words[0].toLowerCase());
    }

    console.log('🔎 Patrones de búsqueda:', patterns);
    return patterns;
  }

  /**
   * Detiene el proceso Jest actualmente en ejecución.
   */
  private stopCurrentTests(): void {
    // sin proceso no hay nada que detener (el ■ del panel Testing puede llegar tarde)
    if (this.currentJestProcess) {
      this.currentJestProcess.kill();
      this.currentJestProcess = null;
    } else if (this.currentDebugSession) {
      void vscode.debug.stopDebugging(this.currentDebugSession);
    } else {
      return;
    }
    this.setViewState({ ...this.viewState, status: 'stopped', results: undefined, coverage: undefined, message: undefined });
  }

  /**
   * Ejecuta un comando en la terminal integrada de VS Code.
   * @param command - El comando a ejecutar.
   */
  private runCommandInTerminal(command: string, cwd?: string): void {
    // se reutiliza la terminal "Jest Reporter" mientras sea de la misma carpeta
    let terminal: vscode.Terminal | undefined = vscode.window.terminals.find((t: vscode.Terminal) => t.name === 'Jest Reporter');
    if (terminal && cwd && this.terminalCwd !== cwd) {
      terminal.dispose();
      terminal = undefined;
    }
    if (!terminal) {
      terminal = vscode.window.createTerminal({ name: 'Jest Reporter', cwd });
      this.terminalCwd = cwd;
    }
    terminal.show();
    terminal.sendText(command);
  }
}

// ─── Helpers del árbol de tests ──────────────────────────────────────────────

/** Jest recibe rutas con / en todos los sistemas. */
function toJestPath(target: string): string {
  return target.replace(/\\/g, '/');
}

function findChild(root: vscode.TestItem, id: string): vscode.TestItem | undefined {
  if (root.id === id) {
    return root;
  }
  let found: vscode.TestItem | undefined;
  root.children.forEach((child: vscode.TestItem) => {
    found = found ?? findChild(child, id);
  });
  return found;
}

function collectItems(root: vscode.TestItem, into: Map<string, vscode.TestItem>): void {
  into.set(root.id, root);
  root.children.forEach((child: vscode.TestItem) => collectItems(child, into));
}

function markStarted(run: vscode.TestRun, root: vscode.TestItem): void {
  run.started(root);
  root.children.forEach((child: vscode.TestItem) => markStarted(run, child));
}

/** coverage-final.json de una carpeta temporal → datos de cobertura ([] si no hay). */
function readCoverage(dir: string): FileCoverageData[] {
  try {
    return parseIstanbul(JSON.parse(fs.readFileSync(path.join(dir, 'coverage-final.json'), 'utf8')));
  } catch {
    return [];
  }
}

function removeDir(dir: string | undefined): void {
  if (dir) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}
