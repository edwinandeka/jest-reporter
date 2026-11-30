import * as vscode from 'vscode';
import { registerRunJestTestCommand, registerRunTestsInFolderCommand, registerFileSaveListener, registerSpecWatcher } from './commands';
import state from './state';
import { collectRelevantSpecs } from './gitFileWatcher';
import { discoverTests } from './testDiscovery';
import { TestRunner } from './testRunner';

// eslint-disable-next-line @typescript-eslint/no-var-requires
const version: string = require('../../package.json').version;

/** Cuántos specs se cargan al abrir si no hay cambios en Git que los elijan. */
const INITIAL_SPECS: number = 10;

/**
 * Busca archivos .spec.ts en el workspace.
 * @returns Promise con array de archivos encontrados.
 */
async function findSpecFiles(limit: number): Promise<vscode.Uri[]> {
  return vscode.workspace.findFiles('**/*.spec.ts', '**/node_modules/**', limit);
}

/**
 * Activa la extensión Jest Reporter.
 * Inicializa el controlador de pruebas y registra los comandos necesarios.
 * @param context - El contexto de activación de la extensión.
 */
export async function activate(context: vscode.ExtensionContext): Promise<void> {
  if (!state.getController()) {
    const controllerInstance: vscode.TestController = vscode.tests.createTestController(
      'jestTestController',
      `Jest Reporter ${version}`
    );
    state.setController(controllerInstance);
    context.subscriptions.push(controllerInstance);
  }

  const controller: vscode.TestController | null = state.getController();
  if (!controller) {
    return;
  }

  // Una sola instancia de TestRunner y un solo RunProfile
  const testRunner: TestRunner = new TestRunner(controller, context);
  testRunner.registerRunProfile();
  state.setTestRunner(testRunner);

  registerRunJestTestCommand(context, controller);
  registerRunTestsInFolderCommand(context);
  registerFileSaveListener(context, controller);
  registerSpecWatcher(context, controller);

  // Specs iniciales: los que tocan los cambios de Git; si no hay, los primeros del proyecto
  let specs: string[] = collectRelevantSpecs();
  if (specs.length === 0) {
    specs = (await findSpecFiles(INITIAL_SPECS)).map((uri: vscode.Uri) => uri.fsPath);
  }
  specs.forEach((spec: string) => discoverTests(controller, spec));

  // autoOpen solo decide si se abre el panel Testing, como dice su descripción
  const autoOpen: boolean = vscode.workspace.getConfiguration('jestTestExplorer').get<boolean>('autoOpen', true);
  if (autoOpen && specs.length > 0) {
    await vscode.commands.executeCommand('workbench.view.extension.test');
  }
}

/**
 * Desactiva la extensión y limpia los recursos.
 */
export function deactivate(): void {
  state.clear();
}
