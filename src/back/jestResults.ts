/**
 * Funciones puras sobre Jest: argumentos, ubicación del binario y lectura de
 * resultados. Sin dependencia de vscode, para poder probarlas aisladas.
 */
import * as fs from 'fs';
import * as path from 'path';

// eslint-disable-next-line no-control-regex -- ESC (\x1b) es justo lo que hay que quitar
const ANSI_RX: RegExp = /\x1b\[[0-9;]*m/g;

export function stripAnsi(text: string): string {
  return String(text || '').replace(ANSI_RX, '');
}

/** -t es una expresión regular: un título con ( ) [ ] . * … tiene que ir escapado. */
export function escapeTestNamePattern(title: string): string {
  return '^' + title.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '$';
}

/**
 * Patrón -t para un título de describe o de test: un describe tiene que
 * abarcar a sus hijos ("Calc" → "Calc adds"), así que no se ancla al final.
 */
export function testNamePattern(fullName: string, isDescribe: boolean): string {
  const escaped: string = escapeTestNamePattern(fullName);
  return isDescribe ? escaped.replace(/\$$/, '( |$)') : escaped;
}

/**
 * Comillas para mostrar un comando de terminal (solo para el usuario; Jest
 * se lanza sin shell). Solo se escapan las comillas dobles: escapar $ o \
 * con barra rompería el patrón en PowerShell, donde la barra es literal;
 * "^x$" se lee igual en bash y en PowerShell.
 */
export function quoteArg(arg: string): string {
  return /^[\w./:@=-]+$/.test(arg) ? arg : `"${arg.replace(/"/g, '\\"')}"`;
}

export interface JestBinary {
  /** carpeta del proyecto (la que tiene node_modules/jest): cwd de la ejecución */
  root: string;
  /** node_modules/jest/bin/jest.js: se lanza con node, sin shell */
  script: string | null;
  /** node_modules/.bin/jest(.cmd): respaldo si no está el script */
  bin: string | null;
}

/**
 * Busca Jest desde la carpeta del test hacia arriba hasta la raíz del
 * workspace: en un monorepo cada paquete puede tener su propio Jest.
 */
export function findJest(startPath: string, workspaceRoot: string, platform: string = process.platform): JestBinary | null {
  const stop: string = path.resolve(workspaceRoot);
  let dir: string = path.resolve(startPath);
  if (fs.existsSync(dir) && fs.statSync(dir).isFile()) {
    dir = path.dirname(dir);
  }

  for (;;) {
    const script: string = path.join(dir, 'node_modules', 'jest', 'bin', 'jest.js');
    const bin: string = path.join(dir, 'node_modules', '.bin', platform === 'win32' ? 'jest.cmd' : 'jest');
    const hasScript: boolean = fs.existsSync(script);
    const hasBin: boolean = fs.existsSync(bin);
    if (hasScript || hasBin) {
      return { root: dir, script: hasScript ? script : null, bin: hasBin ? bin : null };
    }
    const parent: string = path.dirname(dir);
    if (dir === stop || parent === dir || !dir.toLowerCase().startsWith(stop.toLowerCase())) {
      return null;
    }
    dir = parent;
  }
}

/**
 * Quita los mensajes de fallo repetidos ENTEROS. No toca líneas sueltas: un
 * diff legítimo repite líneas ("a",  "a",) y quitarlas cambiaría el diff.
 */
export function dedupeMessages(messages: string[]): string[] {
  const seen: Set<string> = new Set();
  return (messages || []).filter((message: string) => {
    const key: string = stripAnsi(message).trim();
    if (!key || seen.has(key)) {
      return false;
    }
    seen.add(key);
    return true;
  });
}

/**
 * Línea y columna (base 1) donde falló el test dentro del spec: el primer
 * frame del stack que apunta a ese archivo.
 */
export function failureLocation(message: string, specPath: string): { line: number; column: number } | null {
  const text: string = stripAnsi(message).replace(/\\/g, '/');
  const spec: string = specPath.replace(/\\/g, '/');
  const rx: RegExp = new RegExp(spec.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + ':(\\d+):(\\d+)', 'i');
  const match: RegExpMatchArray | null = text.match(rx);
  return match ? { line: Number(match[1]), column: Number(match[2]) } : null;
}

/**
 * Expected / Received de los matchers simples (toBe, toEqual con valores
 * cortos…): con ellos VS Code ofrece su vista de diff en el panel Testing.
 */
export function expectedActual(message: string): { expected: string; actual: string } | null {
  const text: string = stripAnsi(message);
  const match: RegExpMatchArray | null = text.match(/^\s*Expected[^:\n]*:\s*(.+)\n\s*Received[^:\n]*:\s*(.+)$/m);
  return match ? { expected: match[1].trim(), actual: match[2].trim() } : null;
}

/** Jest reporta it.skip como "pending" y test.todo como "todo": ambos son omitidos. */
export function isSkipped(status: string): boolean {
  return status === 'pending' || status === 'skipped' || status === 'todo' || status === 'disabled';
}

/** fullName como lo arma Jest: ancestros + título separados por espacio. */
export function fullNameOf(assertion: { ancestorTitles?: string[]; title: string; fullName?: string }): string {
  if (assertion.ancestorTitles) {
    return [...assertion.ancestorTitles, assertion.title].join(' ');
  }
  return assertion.fullName || assertion.title;
}
