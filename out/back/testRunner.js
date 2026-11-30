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
const os = __importStar(require("os"));
const child_process_1 = require("child_process");
const fs = __importStar(require("fs"));
const state_1 = __importDefault(require("./state"));
const backend_1 = require("./backend");
const titanWebview_1 = require("./titan/titanWebview");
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
        this.lastTestPath = '';
        this.lastTestTitle = undefined;
        this.currentJestProcess = null;
        this.controller = controller;
        this.context = context;
        this._fileUri = vscode.Uri.file('');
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
            if (!this.lastTestPath) {
                return { StatusResult: 'FAILURE', ErrorMessage: 'There is no previous run to repeat' };
            }
            void this.runTests(this.lastTestPath, this.lastTestTitle);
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
            this.runCommandInTerminal(this.viewState.cmd);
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
    /** Comando equivalente para la terminal (el mismo que ve el usuario en el pie). */
    buildCommand(filePath, title) {
        let cmd = `./node_modules/.bin/jest "${filePath}"`;
        if (title) {
            cmd += ` -t "${title}"`;
        }
        return cmd;
    }
    openFile(filePath, line) {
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
            return { StatusResult: 'FAILURE', ErrorMessage: 'No test file selected' };
        }
        const target = source ? specPath.replace(/\.spec\.ts$/, '.ts') : specPath;
        if (source && !fs.existsSync(target)) {
            return { StatusResult: 'FAILURE', ErrorMessage: `File not found: ${path.basename(target)}` };
        }
        this.openFile(target, 1);
        return { StatusResult: 'OK' };
    }
    /**
     * Procesa una solicitud de ejecución de pruebas desde el panel de VS Code.
     * @param request - La solicitud de ejecución.
     * @param _token - Token de cancelación (no utilizado actualmente).
     */
    runTestsRequest(request, _token) {
        if (!request.include || request.include.length === 0) {
            return;
        }
        const id = request.include[0].id;
        if (id.includes('##')) {
            const [file, title] = id.split('##');
            this.runTests(file, title);
        }
        else if (request.include[0].uri) {
            this.runTests(request.include[0].uri.fsPath);
        }
    }
    /**
     * Ejecuta las pruebas Jest para un archivo específico.
     * @param fsPath - Ruta del archivo de prueba.
     * @param title - Título específico de prueba a ejecutar (opcional).
     */
    async runTests(fsPath, title) {
        // Guardar los parámetros de la última ejecución para poder re-ejecutar
        this.lastTestPath = fsPath;
        this.lastTestTitle = title;
        this.controller.items.forEach((item) => console.log(item.id));
        console.log('🚀 Ejecutando pruebas:', fsPath, title);
        // Obtener el testitem desde el controller
        const testItem = this.controller.items.get(fsPath);
        if (!testItem) {
            console.error('No se encontró el test item para:', fsPath);
            return;
        }
        const request = new vscode.TestRunRequest([testItem]);
        // 1) Dar foco al Panel de Pruebas antes de iniciar la ejecución
        await vscode.commands.executeCommand('workbench.view.extension.test');
        // 2) Ejecutar las pruebas de Jest
        const run = this.controller.createTestRun(request);
        const testItems = request.include || [];
        let testFiles = testItems.map((test) => test.uri?.fsPath).filter(Boolean);
        // 3) Asegurar que las rutas sean compatibles en Windows/Linux
        testFiles = testFiles.map((filePath) => filePath.replace(/\\/g, '/'));
        testItems.forEach((test) => {
            run.started(test);
            // Si tiene children es un describe también
            if (test.children.size > 0) {
                test.children.forEach((child) => {
                    run.started(child);
                    // Si tiene children es un it
                    if (child.children.size > 0) {
                        child.children.forEach((it) => {
                            run.started(it);
                        });
                    }
                });
            }
        });
        // 4) Obtener el nombre del archivo de prueba o si son varios del directorio
        const filename = testFiles.length > 1 ? 'Some files' : path.basename(testFiles[0]);
        // Abrir el WebView si no está abierto
        if (this.panel === null) {
            this.openWebview(filename);
        }
        else {
            this.panel.title = `Jest-R ${filename}`;
        }
        this.setViewState({
            status: 'loading',
            filename,
            filePath: testFiles[0],
            title,
            cmd: this.buildCommand(testFiles[0], title),
        });
        const jestPath = this.getJestPath();
        if (!jestPath) {
            run.appendOutput('⚠️ Jest no está instalado.\n');
            vscode.window.showErrorMessage('❌ Jest no encontrado. Ejecuta "npm install".');
            run.end();
            this.showError('Jest no instalado.');
            return;
        }
        const args = [
            '--json',
            '--verbose', // Muestra más detalles de cada test
            '--testLocationInResults' // Incluye la ubicación de cada test
        ];
        if (testFiles.length > 0) {
            args.push(...testFiles);
        }
        if (title) {
            // Ejecuta un solo `it(...)`
            args.push('-t', `"${title}"`);
        }
        console.log(`Ejecutando Jest: ${jestPath} ${args.join(' ')}`);
        const jestProcess = (0, child_process_1.spawn)(jestPath, args, {
            cwd: vscode.workspace.workspaceFolders?.[0].uri.fsPath,
            shell: true,
        });
        // Guardar referencia del proceso actual
        this.currentJestProcess = jestProcess;
        let output = '';
        let outputError = '';
        jestProcess.stdout?.on('data', (data) => {
            output += data.toString();
            console.log('📜 Jest Output:', data.toString());
        });
        jestProcess.stderr?.on('data', (data) => {
            outputError += data.toString();
            console.error('⚠️ Jest Error:', data.toString());
        });
        jestProcess.on('close', (code) => {
            // Detenido por el usuario o reemplazado por otra ejecución: su salida
            // ya no es la que la UI está mostrando, no debe pisarla.
            if (this.currentJestProcess !== jestProcess) {
                run.end();
                return;
            }
            // Limpiar referencia del proceso
            this.currentJestProcess = null;
            // Abrir el WebView si no está abierto
            if (this.panel === null) {
                this.openWebview(filename);
            }
            if (code !== 0) {
                run.appendOutput('❌ Error al ejecutar Jest:\n' + outputError + '\n');
                testItems.forEach((test) => run.failed(test, new vscode.TestMessage('Error:\n' + outputError), Date.now()));
                this.processJestResults(run, testFiles[0], output, outputError);
            }
            else {
                this.processJestResults(run, testFiles[0], output, outputError);
            }
            run.end();
        });
        jestProcess.on('error', (error) => {
            run.appendOutput('❌ Error al iniciar Jest:\n' + error.message + '\n');
            vscode.window.showErrorMessage(`❌ Error al ejecutar Jest: ${error.message}`);
            testItems.forEach((test) => run.failed(test, new vscode.TestMessage('Error:\n' + error.message), Date.now()));
            this.showError(`Error:\n${error.message}`);
            run.end();
        });
    }
    /**
     * Obtiene la ruta del ejecutable de Jest según el sistema operativo.
     * @returns Ruta al ejecutable de Jest o null si no existe.
     */
    getJestPath() {
        const workspaceFolders = vscode.workspace.workspaceFolders;
        if (!workspaceFolders || workspaceFolders.length === 0) {
            vscode.window.showErrorMessage('No workspace opened!');
            return null;
        }
        const workspacePath = workspaceFolders[0].uri.fsPath;
        // Determinar la ruta de Jest según el sistema operativo
        const jestPath = os.platform() === 'win32'
            ? path.join(workspacePath, 'node_modules', '.bin', 'jest.cmd')
            : path.join(workspacePath, 'node_modules', '.bin', 'jest');
        if (fs.existsSync(jestPath)) {
            return jestPath;
        }
        return null;
    }
    /**
     * Procesa los resultados JSON de Jest y actualiza el estado de las pruebas.
     * @param run - La instancia de ejecución de pruebas.
     * @param _fsPath - Ruta del archivo de prueba (no utilizado actualmente).
     * @param output - Salida estándar de Jest.
     * @param outputError - Salida de error de Jest.
     */
    processJestResults(run, _fsPath, output, outputError) {
        try {
            const index = output.indexOf('{');
            if (index === -1) {
                const errorMsg = `No se pudo procesar la salida de Jest.
Salida recibida: ${output.substring(0, 200)}...
Error: ${outputError}`;
                console.error(errorMsg);
                this.showError(errorMsg);
                throw new Error('No se encontró un objeto JSON válido en la salida de Jest.');
            }
            const jsonString = output.substring(index).trim();
            let results;
            try {
                results = JSON.parse(jsonString);
            }
            catch (parseError) {
                const errorMsg = `Error al parsear JSON de Jest: ${parseError.message}
Contenido recibido: ${jsonString.substring(0, 200)}...`;
                console.error(errorMsg);
                this.showError(errorMsg);
                throw parseError;
            }
            if (!results.testResults || !Array.isArray(results.testResults)) {
                const errorMsg = 'La respuesta de Jest no tiene el formato esperado (falta testResults)';
                console.error(errorMsg, results);
                this.showError(errorMsg);
                throw new Error(errorMsg);
            }
            // Normalizar la ruta con forward slashes para Jest (funciona en todos los OS)
            const relativePath = results.testResults[0].name.replace(/\\/g, '/');
            results.relativePath = relativePath;
            // Combinar stderr con los mensajes de error de cada test para mostrar el stack trace completo
            // Jest pone información valiosa en stderr que no está en el JSON
            results.outputError = outputError;
            // Guardar el output completo (incluye console.log y otros mensajes)
            results.fullOutput = output;
            // Mejorar los mensajes de error eliminando duplicados y organizando la información
            if (results.testResults) {
                results.testResults.forEach((testResult) => {
                    if (testResult.status === 'failed' && testResult.assertionResults) {
                        testResult.assertionResults.forEach((assertion) => {
                            if (assertion.status === 'failed' && assertion.failureMessages && assertion.failureMessages.length > 0) {
                                // Combinar todos los mensajes y dividir por líneas
                                const allMessages = assertion.failureMessages.join('\n');
                                const lines = allMessages.split('\n');
                                // Filtrar líneas duplicadas manteniendo el orden
                                const seenLines = new Set();
                                const uniqueLines = [];
                                for (const line of lines) {
                                    const trimmedLine = line.trim();
                                    // Ignorar líneas vacías y duplicados
                                    if (trimmedLine && !seenLines.has(trimmedLine)) {
                                        seenLines.add(trimmedLine);
                                        uniqueLines.push(line);
                                    }
                                }
                                // Reorganizar: primero el mensaje de error principal, luego el stack trace
                                const errorMessage = [];
                                const stackTrace = [];
                                let inStackTrace = false;
                                for (const line of uniqueLines) {
                                    // Detectar inicio del stack trace
                                    if (line.trim().startsWith('at ') || inStackTrace) {
                                        inStackTrace = true;
                                        stackTrace.push(line);
                                    }
                                    else {
                                        errorMessage.push(line);
                                    }
                                }
                                // Reconstruir el mensaje: error principal + stack trace organizado
                                assertion.failureMessages = [
                                    errorMessage.join('\n'),
                                    stackTrace.length > 0 ? '\n' + stackTrace.join('\n') : ''
                                ].filter(Boolean);
                            }
                        });
                    }
                });
            }
            // ✅ Enviar los resultados al WebView (fullOutput es el JSON crudo: la vista no lo usa)
            this.setViewState({
                ...this.viewState,
                status: 'results',
                results: { ...results, fullOutput: undefined },
            });
            state_1.default.setTestResults(results);
            results.testResults.forEach((testFileResult) => {
                const fileUri = vscode.Uri.file(testFileResult.name);
                // Procesar cada test result del archivo
                const parentTestItem = this.controller.items.get(fileUri.fsPath);
                if (parentTestItem) {
                    console.log(`Procesando pruebas del archivo: ${testFileResult.name}`);
                    this.markChildTests(run, parentTestItem, testFileResult.assertionResults);
                }
                else {
                    console.log(`⚠️ Archivo de prueba no encontrado en TestItems: ${testFileResult.name}`);
                }
            });
            run.end();
        }
        catch (error) {
            vscode.window.showErrorMessage(`Error al procesar los resultados de Jest: ${error.message}`);
        }
    }
    /**
     * Marca el estado de las pruebas hijas según los resultados de Jest.
     * @param run - La instancia de ejecución de pruebas.
     * @param testItem - El item de prueba padre.
     * @param results - Array de resultados de aserciones de Jest.
     */
    markChildTests(run, testItem, results) {
        // Iterar sobre los hijos del TestItem
        testItem.children.forEach((child) => {
            child.children.forEach((childTest) => {
                const result = results.find((r) => r.title === childTest.label);
                if (result) {
                    switch (result.status) {
                        case 'passed':
                            run.passed(childTest, result.duration || 0);
                            console.log(`✅ Marcado como pasado: ${child.label}`);
                            break;
                        case 'failed':
                            {
                                const message = new vscode.TestMessage(result.failureMessages.join('\n'));
                                run.failed(childTest, message, result.duration || 0);
                                console.log(`❌ Marcado como fallido: ${child.label}`);
                            }
                            break;
                        case 'skipped':
                            run.skipped(childTest);
                            console.log(`⏭️ Marcado como omitido: ${child.label}`);
                            break;
                    }
                }
                else {
                    console.log(`⚠️ Resultado no encontrado para: ${child.label}`);
                }
            });
        });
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
        let cleanName = testName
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
        if (this.currentJestProcess) {
            console.log('⏹️ Deteniendo pruebas...');
            this.currentJestProcess.kill('SIGTERM');
            this.currentJestProcess = null;
            this.setViewState({ ...this.viewState, status: 'stopped', results: undefined, message: undefined });
            vscode.window.showInformationMessage('Tests stopped');
        }
        else {
            vscode.window.showWarningMessage('No tests are currently running');
        }
    }
    /**
     * Ejecuta un comando en la terminal integrada de VS Code.
     * @param command - El comando a ejecutar.
     */
    runCommandInTerminal(command) {
        console.log('🔧 Ejecutando comando en terminal:', command);
        // Crear o reutilizar una terminal
        const terminals = vscode.window.terminals;
        let terminal = terminals.find((t) => t.name === 'Jest Reporter');
        if (!terminal) {
            terminal = vscode.window.createTerminal('Jest Reporter');
        }
        // Mostrar la terminal y ejecutar el comando
        terminal.show();
        terminal.sendText(command);
    }
}
exports.TestRunner = TestRunner;
//# sourceMappingURL=testRunner.js.map