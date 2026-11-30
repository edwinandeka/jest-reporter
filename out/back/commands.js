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
exports.registerRunJestTestCommand = registerRunJestTestCommand;
exports.registerRunTestsInFolderCommand = registerRunTestsInFolderCommand;
exports.registerFileSaveListener = registerFileSaveListener;
exports.registerSpecWatcher = registerSpecWatcher;
const vscode = __importStar(require("vscode"));
const fs = __importStar(require("fs"));
const path = __importStar(require("path"));
const gitFileWatcher_1 = require("./gitFileWatcher");
const state_1 = __importDefault(require("./state"));
/**
 * "Run Test File": desde la barra del editor, el menú contextual o la paleta
 * (ahí no llega uri: se usa el editor activo). Acepta el spec o el archivo
 * que prueba (app.ts → app.spec.ts).
 */
function registerRunJestTestCommand(context, controller) {
    context.subscriptions.push(vscode.commands.registerCommand('extension.runJestTest', (fileUri) => {
        const target = fileUri?.fsPath ?? vscode.window.activeTextEditor?.document.uri.fsPath;
        const spec = target ? (0, gitFileWatcher_1.specFor)(target) : null;
        if (!spec) {
            void vscode.window.showErrorMessage('Jest Reporter: open or select a .spec.ts file to run its tests.');
            return;
        }
        (0, gitFileWatcher_1.addTestsToTestExplorer)(controller, spec);
        void state_1.default.getTestRunner()?.runTests([spec]);
    }));
}
/** "Run All Tests in Folder": Jest con la carpeta como patrón de ruta. */
function registerRunTestsInFolderCommand(context) {
    context.subscriptions.push(vscode.commands.registerCommand('extension.runTestsInFolder', (folderUri) => {
        const folder = folderUri?.fsPath;
        if (!folder || !fs.existsSync(folder) || !fs.statSync(folder).isDirectory()) {
            void vscode.window.showErrorMessage('Jest Reporter: select a folder in the Explorer to run its tests.');
            return;
        }
        void state_1.default.getTestRunner()?.runTests([folder]);
    }));
}
/**
 * Al guardar un spec se refresca su árbol; al guardar un .ts / .html se
 * refresca el spec que le corresponde, si existe.
 */
function registerFileSaveListener(context, controller) {
    context.subscriptions.push(vscode.workspace.onDidSaveTextDocument((document) => {
        const spec = (0, gitFileWatcher_1.specFor)(document.uri.fsPath);
        if (spec) {
            (0, gitFileWatcher_1.updateTestFile)(controller, spec);
        }
    }));
}
/** Un spec borrado o renombrado desaparece del panel en vez de quedar huérfano. */
function registerSpecWatcher(context, controller) {
    const watcher = vscode.workspace.createFileSystemWatcher('**/*.spec.ts', true, true, false);
    watcher.onDidDelete((uri) => (0, gitFileWatcher_1.updateTestFile)(controller, path.normalize(uri.fsPath)));
    context.subscriptions.push(watcher);
}
//# sourceMappingURL=commands.js.map