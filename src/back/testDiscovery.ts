import * as vscode from 'vscode';
import * as fs from 'fs';
import * as path from 'path';

/**
 * Bloque encontrado en un spec: un describe (con hijos) o un test.
 * fullName es el mismo que Jest reporta (ancestros + título separados por
 * espacio): es la clave con la que se cruzan los resultados.
 */
export interface ParsedBlock {
  kind: 'describe' | 'test';
  name: string;
  fullName: string;
  line: number;
  children: ParsedBlock[];
}

/**
 * describe / it / test al inicio de la línea, con sus variantes:
 * fdescribe, xit, it.only, test.skip, it.each(...)(...), test.concurrent…
 * Exigir el inicio de línea evita falsos positivos como submit("...").
 */
const BLOCK_RX: RegExp =
  /^\s*(describe|fdescribe|xdescribe|it|fit|xit|test|xtest)(?:\.(?:only|skip|todo|concurrent|failing))*(?:\.each\s*(?:\([^)]*\)|`[^`]*`))?\s*\(\s*(['"`])((?:\\.|(?!\2).)*)\2/;

/** Quita strings y comentarios de línea para contar llaves sin que "{" dentro de un texto engañe. */
function stripNoise(line: string): string {
  return line
    .replace(/(['"`])(?:\\.|(?!\1).)*\1/g, '""')
    .replace(/\/\/.*$/, '');
}

/**
 * Lee la estructura de un spec por líneas, siguiendo la profundidad de
 * llaves para saber dentro de qué describe está cada test (anidados
 * incluidos). No es un parser de TypeScript: cubre el código de tests
 * habitual sin añadir dependencias.
 */
export function parseTestFile(source: string): ParsedBlock[] {
  const roots: ParsedBlock[] = [];
  const stack: { block: ParsedBlock; depth: number }[] = [];
  let depth: number = 0;

  source.split('\n').forEach((line: string, index: number) => {
    // un describe se cierra cuando la profundidad vuelve a la de su línea
    while (stack.length && stack[stack.length - 1].depth >= depth) {
      stack.pop();
    }

    const match: RegExpMatchArray | null = line.match(BLOCK_RX);
    if (match) {
      const name: string = match[3].replace(/\\(.)/g, '$1');
      const parent: ParsedBlock | undefined = stack[stack.length - 1]?.block;
      const block: ParsedBlock = {
        kind: /describe$/.test(match[1]) ? 'describe' : 'test',
        name,
        fullName: parent ? `${parent.fullName} ${name}` : name,
        line: index,
        children: [],
      };
      (parent ? parent.children : roots).push(block);
      if (block.kind === 'describe') {
        stack.push({ block, depth });
      }
    }

    const clean: string = stripNoise(line);
    depth += (clean.match(/{/g) || []).length - (clean.match(/}/g) || []).length;
  });

  return roots;
}

/**
 * Ruta canónica de un spec, la misma que da vscode.Uri.fsPath: en Windows
 * VS Code escribe la unidad en minúscula (f:\) y Jest en mayúscula (F:\);
 * sin normalizar, los resultados no encontrarían su TestItem.
 */
export function specKey(filePath: string): string {
  return vscode.Uri.file(path.normalize(filePath)).fsPath;
}

/** Id de un TestItem: el archivo para el nodo raíz, archivo##fullName para el resto. */
export function testItemId(filePath: string, fullName?: string): string {
  return fullName ? `${filePath}##${fullName}` : filePath;
}

/** [archivo, fullName] de un id ("" si es el nodo del archivo). */
export function splitTestItemId(id: string): string[] {
  const at: number = id.indexOf('##');
  return at < 0 ? [id, ''] : [id.slice(0, at), id.slice(at + 2)];
}

/** Ids de los TestItems que son describe: al ejecutarlos, -t tiene que abarcar a sus hijos. */
export const describeItemIds: Set<string> = new Set();

/**
 * Descubre y registra las pruebas de un archivo .spec.ts en el controlador.
 * Reemplaza el nodo del archivo si ya existía.
 * @param controller - El controlador de pruebas.
 * @param filePath - Ruta del archivo de prueba a analizar.
 * @returns El TestItem del archivo.
 */
export function discoverTests(controller: vscode.TestController, filePath: string): vscode.TestItem {
  filePath = specKey(filePath);
  const fileUri: vscode.Uri = vscode.Uri.file(filePath);
  const source: string = fs.readFileSync(filePath, 'utf8');
  const lines: string[] = source.split('\n');

  const fileItem: vscode.TestItem = controller.createTestItem(testItemId(filePath), path.basename(filePath), fileUri);

  const addBlocks = (parent: vscode.TestItem, blocks: ParsedBlock[]): void => {
    for (const block of blocks) {
      const item: vscode.TestItem = controller.createTestItem(testItemId(filePath, block.fullName), block.name, fileUri);
      item.range = new vscode.Range(
        new vscode.Position(block.line, 0),
        new vscode.Position(block.line, lines[block.line].replace(/\r$/, '').length)
      );
      if (block.kind === 'describe') {
        describeItemIds.add(item.id);
      }
      parent.children.add(item);
      addBlocks(item, block.children);
    }
  };
  addBlocks(fileItem, parseTestFile(source));

  controller.items.add(fileItem);
  return fileItem;
}

/**
 * Specs bajo una carpeta (sin node_modules ni carpetas ocultas).
 * @param dir - Carpeta donde buscar.
 * @param limit - Máximo de archivos a devolver.
 */
export function findSpecFilesIn(dir: string, limit: number = 500): string[] {
  const found: string[] = [];
  const walk = (current: string): void => {
    if (found.length >= limit) {
      return;
    }
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(current, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (found.length >= limit) {
        return;
      }
      const full: string = path.join(current, entry.name);
      if (entry.isDirectory()) {
        if (entry.name !== 'node_modules' && !entry.name.startsWith('.')) {
          walk(full);
        }
      } else if (entry.name.endsWith('.spec.ts')) {
        found.push(full);
      }
    }
  };
  walk(dir);
  return found;
}
