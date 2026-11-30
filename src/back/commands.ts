import * as vscode from 'vscode';
import * as fs from 'fs';
import * as path from 'path';
import { addTestsToTestExplorer, specFor, updateTestFile } from './gitFileWatcher';
import state from './state';

/**
 * "Run Test File": desde la barra del editor, el menú contextual o la paleta
 * (ahí no llega uri: se usa el editor activo). Acepta el spec o el archivo
 * que prueba (app.ts → app.spec.ts).
 */
export function registerRunJestTestCommand(context: vscode.ExtensionContext, controller: vscode.TestController): void {
  context.subscriptions.push(
    vscode.commands.registerCommand('extension.runJestTest', (fileUri?: vscode.Uri) => {
      const target: string | undefined = fileUri?.fsPath ?? vscode.window.activeTextEditor?.document.uri.fsPath;
      const spec: string | null = target ? specFor(target) : null;
      if (!spec) {
        void vscode.window.showErrorMessage('Jest Reporter: open or select a .spec.ts file to run its tests.');
        return;
      }

      addTestsToTestExplorer(controller, spec);
      void state.getTestRunner()?.runTests([spec]);
    })
  );
}

/** "Run All Tests in Folder": Jest con la carpeta como patrón de ruta. */
export function registerRunTestsInFolderCommand(context: vscode.ExtensionContext): void {
  context.subscriptions.push(
    vscode.commands.registerCommand('extension.runTestsInFolder', (folderUri?: vscode.Uri) => {
      const folder: string | undefined = folderUri?.fsPath;
      if (!folder || !fs.existsSync(folder) || !fs.statSync(folder).isDirectory()) {
        void vscode.window.showErrorMessage('Jest Reporter: select a folder in the Explorer to run its tests.');
        return;
      }
      void state.getTestRunner()?.runTests([folder]);
    })
  );
}

/**
 * Al guardar un spec se refresca su árbol; al guardar un .ts / .html se
 * refresca el spec que le corresponde, si existe.
 */
export function registerFileSaveListener(context: vscode.ExtensionContext, controller: vscode.TestController): void {
  context.subscriptions.push(
    vscode.workspace.onDidSaveTextDocument((document: vscode.TextDocument) => {
      const spec: string | null = specFor(document.uri.fsPath);
      if (spec) {
        updateTestFile(controller, spec);
      }
    })
  );
}

/** Un spec borrado o renombrado desaparece del panel en vez de quedar huérfano. */
export function registerSpecWatcher(context: vscode.ExtensionContext, controller: vscode.TestController): void {
  const watcher: vscode.FileSystemWatcher = vscode.workspace.createFileSystemWatcher('**/*.spec.ts', true, true, false);
  watcher.onDidDelete((uri: vscode.Uri) => updateTestFile(controller, path.normalize(uri.fsPath)));
  context.subscriptions.push(watcher);
}
