import { execFileSync } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import * as vscode from 'vscode';
import { discoverTests } from './testDiscovery';
import { getOpenTestFile } from './utils';

/**
 * Archivos .ts / .html modificados según `git status`. Un proyecto sin Git
 * (o sin git instalado) no es un error: simplemente no hay cambios que mirar,
 * así que se devuelve [] sin mostrar nada al usuario.
 * @returns Rutas absolutas de los archivos modificados.
 */
export function getGitChangedFiles(workspacePath?: string): string[] {
  const root: string | undefined = workspacePath ?? vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
  if (!root || !fs.existsSync(path.join(root, '.git'))) {
    return [];
  }

  try {
    // -z: rutas sin comillas ni escapes, separadas por NUL (soporta espacios)
    const output: string = execFileSync('git', ['status', '--porcelain', '-z', '--untracked-files=all'], {
      cwd: root,
      encoding: 'utf8',
    });
    return parsePorcelainZ(output)
      .filter((file: string) => file.endsWith('.ts') || file.endsWith('.html'))
      .map((file: string) => path.resolve(root, file));
  } catch (error) {
    console.warn('[jest-reporter] git status falló:', (error as Error).message);
    return [];
  }
}

/**
 * Salida de `git status --porcelain -z` → rutas. Cada entrada es "XY ruta";
 * en un renombrado (R/C) la ruta de origen viene en la entrada siguiente y se descarta.
 */
export function parsePorcelainZ(output: string): string[] {
  const entries: string[] = output.split('\0');
  const files: string[] = [];
  for (let i = 0; i < entries.length; i++) {
    const entry: string = entries[i];
    if (entry.length < 4) {
      continue;
    }
    const status: string = entry.slice(0, 2);
    files.push(entry.slice(3));
    if (status[0] === 'R' || status[0] === 'C') {
      i++; // ruta de origen
    }
  }
  return files;
}

/** Spec que corresponde a un archivo: él mismo si es spec; si no, el .spec.ts hermano si existe. */
export function specFor(file: string): string | null {
  if (file.endsWith('.spec.ts')) {
    return file;
  }
  const spec: string = file.replace(/\.(ts|html)$/, '.spec.ts');
  return spec !== file && fs.existsSync(spec) ? spec : null;
}

/**
 * Actualiza un archivo de prueba específico en el explorador.
 * Si el archivo ya existe, lo reemplaza con los cambios; si ya no existe, lo quita.
 * @param controller - El controlador de pruebas.
 * @param filePath - Ruta del archivo de prueba a actualizar.
 */
export function updateTestFile(controller: vscode.TestController, filePath: string): void {
  const normalizedPath: string = path.normalize(filePath);

  // el id puede haberse guardado con otra forma de la ruta (mayúsculas de unidad, barras)
  const existing: string[] = [];
  controller.items.forEach((item: vscode.TestItem) => {
    if (path.normalize(item.id).toLowerCase() === normalizedPath.toLowerCase()) {
      existing.push(item.id);
    }
  });
  existing.forEach((id: string) => controller.items.delete(id));

  if (fs.existsSync(normalizedPath)) {
    discoverTests(controller, normalizedPath);
  }
}

/**
 * Specs relevantes ahora mismo: los de los archivos modificados en Git, el
 * del archivo indicado y el spec abierto en el editor. Sin duplicados.
 */
export function collectRelevantSpecs(openFilePath?: string): string[] {
  const candidates: string[] = getGitChangedFiles();
  if (openFilePath) {
    candidates.push(openFilePath);
  }
  const openTestFile: vscode.TextDocument | undefined = getOpenTestFile();
  if (openTestFile) {
    candidates.push(openTestFile.uri.fsPath);
  }

  const specs: Map<string, string> = new Map();
  for (const file of candidates) {
    const spec: string | null = specFor(file);
    if (spec) {
      specs.set(path.normalize(spec).toLowerCase(), path.normalize(spec));
    }
  }
  return Array.from(specs.values());
}

/**
 * Deja en el panel Testing solo los specs relevantes (ver collectRelevantSpecs).
 * @param controller - El controlador de pruebas.
 * @param openFilePath - Archivo sobre el que se actuó (se incluye siempre su spec).
 * @returns Los specs añadidos.
 */
export function addTestsToTestExplorer(controller: vscode.TestController, openFilePath?: string): string[] {
  const specs: string[] = collectRelevantSpecs(openFilePath);

  controller.items.replace([]);
  specs.forEach((spec: string) => discoverTests(controller, spec));
  return specs;
}
