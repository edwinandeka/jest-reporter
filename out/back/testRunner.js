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
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.TestRunner = void 0;
const vscode = __importStar(require("vscode"));
const path = __importStar(require("path"));
const child_process_1 = require("child_process");
const fs = __importStar(require("fs"));
const state_1 = __importDefault(require("./state"));
const backend_1 = require("./backend");
const titanWebview_1 = require("./titan/titanWebview");
const testDiscovery_1 = require("./testDiscovery");
const jestResults_1 = require("./jestResults");
/**
 * Clase que maneja la ejecución de pruebas Jest en VS Code.
 * Se encarga de ejecutar Jest, procesar los resultados y actualizar la UI.
 */
class TestRunner {
    /**
     * Crea una instancia de TestRunner.
     * @param controller - El controlador de pruebas de VS Code.
     * @param context - El contexto de la extensión.
     */
    constructor(controller, context) {
        this.panel = null;
        this.viewState = { status: 'idle' };
        /** Última ejecución, para "Run Again" */
        this.lastRun = null;
        this.currentJestProcess = null;
        this.controller = controller;
        this.context = context;
    }
    /**
     * Registra el RunProfile para ejecutar pruebas desde el Testing Panel.
     * Este método debe llamarse UNA SOLA VEZ durante la activación de la extensión.
     */
    registerRunProfile() {
        this.controller.createRunProfile('Jest Reporter', vscode.TestRunProfileKind.Run, (request, token) => this.runTestsRequest(request, token), true);
    }
    /**
     * Abre un panel webview para mostrar los resultados de las pruebas.
     * @param filename - Nombre del archivo de prueba que se está ejecutando.
     */
    openWebview(filename) {
        const panel = (0, titanWebview_1.createTitanPanel)(this.context, {
            viewType: 'webview-jest-reporter',
            title: `Jest-R ${filename || ''}`,
            root: 'src/front',
            initialView: { container: 'app', module: 'jest', view: 'index' },
            debug: this.context.extensionMode === vscode.ExtensionMode.Development,
        });
        // Rutas que la vista llama con WebService.emit(ruta, datos)
        panel.on('jest/state', () => ({ StatusResult: 'OK', state: this.viewState }));
        panel.on('jest/run-again', () => {
            if (!this.lastRun) {
                return { StatusResult: 'FAILURE', ErrorMessage: 'There is no previous run to repeat' };
            }
            void this.runTests(this.lastRun.targets, this.lastRun.fullName, this.lastRun.isDescribe);
            return undefined;
        });
        panel.on('jest/stop', () => {
            this.stopCurrentTests();
        });
        panel.on('jest/open-file', (data) => {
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
    setViewState(next) {
        this.viewState = next;
        this.panel?.emit('jest/state', next);
    }
    /** Error en la ejecución actual, conservando archivo y comando para la barra y el pie. */
    showError(message) {
        const { filename, filePath, title, cmd } = this.viewState;
        this.setViewState({ status: 'error', filename, filePath, title, cmd, message });
    }
    openFile(filePath, line) {
        // Jest escribe rutas relativas a la carpeta donde corrió (en un monorepo, el paquete)
        if (!path.isAbsolute(filePath) && this.lastCwd && fs.existsSync(path.join(this.lastCwd, filePath))) {
            filePath = path.join(this.lastCwd, filePath);
        }
        const workspacePath = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
        if (workspacePath) {
            (0, backend_1.openFileAtPathAndLine)(filePath, line, workspacePath);
        }
        else {
            void vscode.window.showTextDocument(vscode.Uri.file(filePath));
        }
    }
    /** Abre el spec de la ejecución actual o, con source = true, el archivo que prueba. */
    openCurrentFile(source) {
        const specPath = this.viewState.filePath;
        if (!specPath) {
            return { StatusResult: 'FAILURE', ErrorMessage: 'Open File and Open Test work when a single spec file was run' };
        }
        const target = source ? specPath.replace(/\.spec\.ts$/, '.ts') : specPath;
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
    runTestsRequest(request, token) {
        const include = request.include ? [...request.include] : this.topLevelItems();
        if (include.length === 0) {
            return;
        }
        token.onCancellationRequested(() => this.stopCurrentTests());
        // un único describe/test: su archivo filtrado con -t; si no, los archivos completos
        if (include.length === 1 && include[0].id.includes('##')) {
            const [file, fullName] = (0, testDiscovery_1.splitTestItemId)(include[0].id);
            void this.runTests([file], fullName, testDiscovery_1.describeItemIds.has(include[0].id));
            return;
        }
        const files = Array.from(new Set(include.map((item) => (0, testDiscovery_1.splitTestItemId)(item.id)[0])));
        void this.runTests(files);
    }
    topLevelItems() {
        const items = [];
        this.controller.items.forEach((item) => items.push(item));
        return items;
    }
    /**
     * Ejecuta Jest sobre specs o carpetas.
     * @param targets - Archivos .spec.ts y/o carpetas.
     * @param fullName - Nombre completo de un describe o test para filtrar con -t (opcional).
     * @param isDescribe - true si fullName es un describe (abarca a sus hijos).
     */
    async runTests(targets, fullName, isDescribe = false) {
        targets = targets.map((target) => (0, testDiscovery_1.specKey)(target));
        if (targets.length === 0) {
            return;
        }
        this.lastRun = { targets, fullName, isDescribe };
        const workspaceRoot = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
        const isFolder = (target) => fs.existsSync(target) && fs.statSync(target).isDirectory();
        // Items del panel Testing que abarca esta ejecución (se descubren si hacía falta)
        const specFiles = targets.flatMap((target) => (isFolder(target) ? (0, testDiscovery_1.findSpecFilesIn)(target) : [target]));
        const fileItems = specFiles
            .filter((spec) => fs.existsSync(spec))
            .map((spec) => this.controller.items.get((0, testDiscovery_1.specKey)(spec)) ?? (0, testDiscovery_1.discoverTests)(this.controller, spec));
        const scoped = fullName && fileItems[0]
            ? findChild(fileItems[0], (0, testDiscovery_1.testItemId)(fileItems[0].id, fullName))
            : undefined;
        const scopeItems = scoped ? [scoped] : fileItems;
        await vscode.commands.executeCommand('workbench.view.extension.test');
        const run = this.controller.createTestRun(new vscode.TestRunRequest(scopeItems));
        scopeItems.forEach((item) => markStarted(run, item));
        // Panel de resultados
        const single = targets.length === 1;
        const label = single ? path.basename(targets[0]) : `${targets.length} targets`;
        if (this.panel === null) {
            this.openWebview(label);
        }
        else {
            this.panel.title = `Jest-R ${label}`;
        }
        const jest = workspaceRoot ? (0, jestResults_1.findJest)(targets[0], workspaceRoot) : null;
        const jestArgs = ['--json', '--verbose', '--testLocationInResults', ...targets.map(toJestPath)];
        if (fullName) {
            jestArgs.push('-t', (0, jestResults_1.testNamePattern)(fullName, isDescribe));
        }
        const cmdTargets = targets.map((target) => toJestPath(path.relative(jest?.root ?? workspaceRoot ?? '', target) || '.'));
        const cmd = ['npx jest', ...cmdTargets.map(jestResults_1.quoteArg), ...(fullName ? ['-t', (0, jestResults_1.quoteArg)((0, jestResults_1.testNamePattern)(fullName, isDescribe))] : [])].join(' ');
        this.lastCwd = jest?.root ?? workspaceRoot;
        this.setViewState({
            status: 'loading',
            filename: label,
            // Open File / Open Test solo tienen sentido con un único spec
            filePath: single && targets[0].endsWith('.spec.ts') ? targets[0] : undefined,
            title: fullName,
            cmd,
        });
        if (!jest) {
            run.appendOutput('Jest is not installed.\r\n');
            void vscode.window.showErrorMessage('Jest Reporter: Jest was not found in node_modules. Run "npm install" in the project.');
            scopeItems.forEach((item) => run.errored(item, new vscode.TestMessage('Jest was not found in node_modules.')));
            run.end();
            this.showError('Jest was not found in node_modules.\nRun "npm install" in the project and try again.');
            return;
        }
        /* Sin shell: node + jest.js recibe los argumentos tal cual (un título
           con comillas o paréntesis no rompe nada) y Stop mata a Jest, no a una
           shell intermedia. El .bin con shell queda solo de respaldo. */
        const jestProcess = jest.script
            ? (0, child_process_1.spawn)('node', [jest.script, ...jestArgs], { cwd: jest.root, shell: false })
            : (0, child_process_1.spawn)(jest.bin, jestArgs.map(jestResults_1.quoteArg), { cwd: jest.root, shell: true });
        this.currentJestProcess = jestProcess;
        let output = '';
        let outputError = '';
        jestProcess.stdout?.on('data', (data) => {
            output += data.toString();
        });
        jestProcess.stderr?.on('data', (data) => {
            outputError += data.toString();
            run.appendOutput(data.toString().replace(/\r?\n/g, '\r\n'));
        });
        jestProcess.on('close', () => {
            // Detenido por el usuario o reemplazado por otra ejecución: su salida
            // ya no es la que la UI está mostrando, no debe pisarla.
            if (this.currentJestProcess !== jestProcess) {
                run.end();
                return;
            }
            this.currentJestProcess = null;
            if (this.panel === null) {
                this.openWebview(label);
            }
            // Que los tests fallen (exit 1) es normal: el error real es no tener resultados
            // solo se actualizan los tests que entraron en esta ejecución: con -t, Jest
            // reporta los filtrados como "pending" y no deben quedar como omitidos
            const inScope = new Map();
            scopeItems.forEach((item) => collectItems(item, inScope));
            if (!this.processJestResults(run, output, outputError, new Set(inScope.keys()))) {
                const reason = (0, jestResults_1.stripAnsi)(outputError).trim() || 'Jest did not return results.';
                scopeItems.forEach((item) => run.errored(item, new vscode.TestMessage(reason)));
            }
            run.end();
        });
        jestProcess.on('error', (error) => {
            if (this.currentJestProcess !== jestProcess) {
                return;
            }
            this.currentJestProcess = null;
            void vscode.window.showErrorMessage(`Jest Reporter: could not start Jest: ${error.message}`);
            scopeItems.forEach((item) => run.errored(item, new vscode.TestMessage(error.message)));
            this.showError(`Could not start Jest:\n${error.message}`);
            run.end();
        });
    }
    /**
     * Lee el JSON de Jest, lo manda a la vista y marca cada test en el panel Testing.
     * @returns false si no hubo resultados que leer (la vista ya muestra el error).
     */
    processJestResults(run, output, outputError, inScope) {
        const index = output.indexOf('{');
        let results = null;
        if (index >= 0) {
            try {
                results = JSON.parse(output.substring(index).trim());
            }
            catch {
                results = null;
            }
        }
        if (!results || !Array.isArray(results.testResults)) {
            const detail = (0, jestResults_1.stripAnsi)(outputError).trim() || (0, jestResults_1.stripAnsi)(output).trim() || 'Jest produced no output.';
            this.showError(`Jest did not return results.\n\n${detail}`);
            return false;
        }
        results.outputError = outputError;
        results.testResults.forEach((file) => {
            (file.assertionResults || []).forEach((assertion) => {
                assertion.failureMessages = (0, jestResults_1.dedupeMessages)(assertion.failureMessages);
            });
        });
        this.setViewState({ ...this.viewState, status: 'results', results });
        state_1.default.setTestResults(results);
        this.markResults(run, results, inScope);
        return true;
    }
    /** Cruza cada resultado de Jest con su TestItem por nombre completo (anidados incluidos). */
    markResults(run, results, inScope) {
        for (const file of results.testResults) {
            const key = (0, testDiscovery_1.specKey)(file.name);
            const fileItem = this.controller.items.get(key) ?? (fs.existsSync(key) ? (0, testDiscovery_1.discoverTests)(this.controller, key) : undefined);
            if (!fileItem) {
                continue;
            }
            // suite que no llegó a correr (import roto, error de sintaxis…)
            if (!file.assertionResults?.length && file.status === 'failed') {
                run.errored(fileItem, new vscode.TestMessage((0, jestResults_1.stripAnsi)(file.message || 'Test suite failed to run')));
                continue;
            }
            const byId = new Map();
            collectItems(fileItem, byId);
            for (const assertion of file.assertionResults || []) {
                const item = byId.get((0, testDiscovery_1.testItemId)(fileItem.id, (0, jestResults_1.fullNameOf)(assertion)));
                if (!item || (inScope.size > 0 && !inScope.has(item.id))) {
                    continue;
                }
                if (assertion.status === 'passed') {
                    run.passed(item, assertion.duration);
                }
                else if (assertion.status === 'failed') {
                    run.failed(item, this.failureMessage(item, fileItem, assertion), assertion.duration);
                }
                else if ((0, jestResults_1.isSkipped)(assertion.status)) {
                    run.skipped(item);
                }
            }
        }
    }
    /** TestMessage con la línea exacta del fallo y, si se puede, Expected/Received para la vista de diff. */
    failureMessage(item, fileItem, assertion) {
        const text = (0, jestResults_1.stripAnsi)(assertion.failureMessages.join('\n\n'));
        const message = new vscode.TestMessage(text);
        const pair = (0, jestResults_1.expectedActual)(text);
        if (pair) {
            message.expectedOutput = pair.expected;
            message.actualOutput = pair.actual;
        }
        const where = fileItem.uri ? (0, jestResults_1.failureLocation)(text, fileItem.uri.fsPath) : null;
        if (where && fileItem.uri) {
            message.location = new vscode.Location(fileItem.uri, new vscode.Position(where.line - 1, Math.max(0, where.column - 1)));
        }
        else if (item.uri && item.range) {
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
    findAndOpenMethod(specPath, tsPath, testName, workspacePath) {
        // Normalizar las rutas
        specPath = specPath.replace(/\//gm, '\\');
        tsPath = tsPath.replace(/\//gm, '\\');
        const isSpecAbsolute = path.isAbsolute(specPath);
        const isTsAbsolute = path.isAbsolute(tsPath);
        const finalSpecPath = isSpecAbsolute ? specPath : path.join(workspacePath, specPath);
        const finalTsPath = isTsAbsolute ? tsPath : path.join(workspacePath, tsPath);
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
        const specContent = fs.readFileSync(finalSpecPath, 'utf8');
        const methodsCalledInTest = this.extractMethodCallsFromTest(specContent, testName);
        console.log('📞 Métodos encontrados en la prueba:', methodsCalledInTest);
        // 2. Leer el archivo TypeScript y crear un mapa de métodos con sus líneas
        const tsContent = fs.readFileSync(finalTsPath, 'utf8');
        const methodMap = this.buildMethodMap(tsContent);
        console.log('📋 Métodos disponibles en el archivo:', Array.from(methodMap.keys()));
        // 3. Buscar el primer método llamado en la prueba que exista en el archivo
        let foundLine = 0;
        let foundMethod = '';
        for (const methodName of methodsCalledInTest) {
            if (methodMap.has(methodName)) {
                foundLine = methodMap.get(methodName);
                foundMethod = methodName;
                console.log(`✅ Encontrado método "${foundMethod}" en línea ${foundLine}`);
                break;
            }
        }
        // Si no se encontró ningún método de la prueba, intentar con patrones del nombre de la prueba
        if (foundLine === 0) {
            const methodPatterns = this.extractMethodPatterns(testName);
            for (const pattern of methodPatterns) {
                if (methodMap.has(pattern)) {
                    foundLine = methodMap.get(pattern);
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
        }
        else {
            vscode.window.showInformationMessage(`Opening ${path.basename(finalTsPath)} at method: ${foundMethod}`);
        }
        // Abrir el archivo en la línea encontrada
        (0, backend_1.openFileAtPathAndLine)(finalTsPath, foundLine, workspacePath);
    }
    /**
     * Extrae las llamadas a métodos dentro de un test específico en el archivo .spec.ts
     * Busca patrones como: component.methodName(), fixture.methodName(), service.methodName()
     * @param specContent - Contenido del archivo .spec.ts
     * @param testName - Nombre de la prueba
     * @returns Array de nombres de métodos llamados
     */
    extractMethodCallsFromTest(specContent, testName) {
        const methods = [];
        const lines = specContent.split('\n');
        // Encontrar el bloque de la prueba específica
        let inTargetTest = false;
        let braceCount = 0;
        let testStarted = false;
        for (let i = 0; i < lines.length; i++) {
            const line = lines[i];
            // Buscar el inicio del test: it('testName', ...
            if (line.includes(`it('${testName}'`) || line.includes(`it("${testName}"`) || line.includes(`it(\`${testName}\``)) {
                inTargetTest = true;
                testStarted = false;
            }
            if (inTargetTest) {
                // Contar llaves para saber cuándo termina el test
                const openBraces = (line.match(/\{/g) || []).length;
                const closeBraces = (line.match(/\}/g) || []).length;
                if (openBraces > 0)
                    testStarted = true;
                braceCount += openBraces - closeBraces;
                // Extraer llamadas a métodos: component.method(), fixture.method(), etc.
                // Patrón: (component|fixture|service|instance)\.(\w+)\(
                const methodCallRegex = /(?:component|fixture|service|instance)\.(\w+)\(/g;
                let match;
                while ((match = methodCallRegex.exec(line)) !== null) {
                    const methodName = match[1];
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
    buildMethodMap(tsContent) {
        const methodMap = new Map();
        const lines = tsContent.split('\n');
        for (let i = 0; i < lines.length; i++) {
            const line = lines[i].trim();
            // Buscar métodos: methodName() { o methodName(): type {
            // También constructor
            const methodRegex = /^(?:public|private|protected)?\s*(\w+)\s*\([^)]*\)\s*(?::\s*[^{]+)?\s*\{/;
            const match = line.match(methodRegex);
            if (match) {
                const methodName = match[1];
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
    extractMethodPatterns(testName) {
        const patterns = [];
        // Remover prefijos comunes de pruebas
        const cleanName = testName
            .replace(/^(should|must|can|will|does)\s+/i, '')
            .replace(/\s+(correctly|properly|successfully)$/i, '');
        // Si contiene "create", buscar constructor y ngOnInit
        if (/\bcreate\b/i.test(testName)) {
            patterns.push('constructor', 'ngOnInit');
        }
        // Convertir palabras separadas por espacios a camelCase
        // Ej: "calculate total" -> "calculateTotal"
        const words = cleanName.split(/\s+/);
        if (words.length > 1) {
            const camelCase = words[0].toLowerCase() + words.slice(1).map((w) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase()).join('');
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
    stopCurrentTests() {
        // sin proceso no hay nada que detener (el ■ del panel Testing puede llegar tarde)
        if (this.currentJestProcess) {
            this.currentJestProcess.kill();
            this.currentJestProcess = null;
            this.setViewState({ ...this.viewState, status: 'stopped', results: undefined, message: undefined });
        }
    }
    /**
     * Ejecuta un comando en la terminal integrada de VS Code.
     * @param command - El comando a ejecutar.
     */
    runCommandInTerminal(command, cwd) {
        // se reutiliza la terminal "Jest Reporter" mientras sea de la misma carpeta
        let terminal = vscode.window.terminals.find((t) => t.name === 'Jest Reporter');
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
exports.TestRunner = TestRunner;
// ─── Helpers del árbol de tests ──────────────────────────────────────────────
/** Jest recibe rutas con / en todos los sistemas. */
function toJestPath(target) {
    return target.replace(/\\/g, '/');
}
function findChild(root, id) {
    if (root.id === id) {
        return root;
    }
    let found;
    root.children.forEach((child) => {
        found = found ?? findChild(child, id);
    });
    return found;
}
function collectItems(root, into) {
    into.set(root.id, root);
    root.children.forEach((child) => collectItems(child, into));
}
function markStarted(run, root) {
    run.started(root);
    root.children.forEach((child) => markStarted(run, child));
}
//# sourceMappingURL=testRunner.js.map