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
exports.activate = activate;
exports.deactivate = deactivate;
const vscode = __importStar(require("vscode"));
const commands_1 = require("./commands");
const state_1 = __importDefault(require("./state"));
const gitFileWatcher_1 = require("./gitFileWatcher");
const testDiscovery_1 = require("./testDiscovery");
const testRunner_1 = require("./testRunner");
// eslint-disable-next-line @typescript-eslint/no-var-requires
const version = require('../../package.json').version;
/** Cuántos specs se cargan al abrir si no hay cambios en Git que los elijan. */
const INITIAL_SPECS = 10;
/**
 * Busca archivos .spec.ts en el workspace.
 * @returns Promise con array de archivos encontrados.
 */
async function findSpecFiles(limit) {
    return vscode.workspace.findFiles('**/*.spec.ts', '**/node_modules/**', limit);
}
/**
 * Activa la extensión Jest Reporter.
 * Inicializa el controlador de pruebas y registra los comandos necesarios.
 * @param context - El contexto de activación de la extensión.
 */
async function activate(context) {
    if (!state_1.default.getController()) {
        const controllerInstance = vscode.tests.createTestController('jestTestController', `Jest Reporter ${version}`);
        state_1.default.setController(controllerInstance);
        context.subscriptions.push(controllerInstance);
    }
    const controller = state_1.default.getController();
    if (!controller) {
        return;
    }
    // Una sola instancia de TestRunner y un solo RunProfile
    const testRunner = new testRunner_1.TestRunner(controller, context);
    testRunner.registerRunProfile();
    state_1.default.setTestRunner(testRunner);
    (0, commands_1.registerRunJestTestCommand)(context, controller);
    (0, commands_1.registerRunTestsInFolderCommand)(context);
    (0, commands_1.registerFileSaveListener)(context, controller);
    (0, commands_1.registerSpecWatcher)(context, controller);
    // Specs iniciales: los que tocan los cambios de Git; si no hay, los primeros del proyecto
    let specs = (0, gitFileWatcher_1.collectRelevantSpecs)();
    if (specs.length === 0) {
        specs = (await findSpecFiles(INITIAL_SPECS)).map((uri) => uri.fsPath);
    }
    specs.forEach((spec) => (0, testDiscovery_1.discoverTests)(controller, spec));
    // autoOpen solo decide si se abre el panel Testing, como dice su descripción
    const autoOpen = vscode.workspace.getConfiguration('jestTestExplorer').get('autoOpen', true);
    if (autoOpen && specs.length > 0) {
        await vscode.commands.executeCommand('workbench.view.extension.test');
    }
}
/**
 * Desactiva la extensión y limpia los recursos.
 */
function deactivate() {
    state_1.default.clear();
}
//# sourceMappingURL=extension.js.map