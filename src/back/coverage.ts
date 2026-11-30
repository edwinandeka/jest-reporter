/**
 * Lectura del reporte de cobertura de Jest (Istanbul, coverage-final.json).
 * Sin dependencia de vscode: TestRunner convierte esto en FileCoverage y la
 * vista lo pinta como tabla.
 *
 * Istanbul da las posiciones con línea base 1 y columna base 0; aquí todo
 * sale ya en base 0 (lo que usa vscode.Position).
 */

export interface Span {
  line: number;
  column: number;
  endLine: number;
  endColumn: number;
}

export interface Count {
  covered: number;
  total: number;
}

export interface FileCoverageData {
  path: string;
  statements: Count;
  branches: Count;
  functions: Count;
  lines: Count;
  details: {
    statements: Array<Span & { count: number; branches: Array<Span & { count: number }> }>;
    functions: Array<Span & { name: string; count: number }>;
  };
}

interface IstanbulLoc {
  start: { line: number; column: number | null };
  end: { line: number; column: number | null };
}

interface IstanbulFile {
  path: string;
  statementMap: Record<string, IstanbulLoc>;
  s: Record<string, number>;
  fnMap: Record<string, { name: string; decl?: IstanbulLoc; loc: IstanbulLoc }>;
  f: Record<string, number>;
  branchMap: Record<string, { loc?: IstanbulLoc; locations: IstanbulLoc[] }>;
  b: Record<string, number[]>;
}

function span(loc: IstanbulLoc): Span {
  const line: number = Math.max(0, loc.start.line - 1);
  const column: number = Math.max(0, loc.start.column ?? 0);
  const endLine: number = Math.max(line, (loc.end?.line ?? loc.start.line) - 1);
  // Istanbul usa null / Infinity para "hasta el final de la línea"
  const rawEnd: number | null = loc.end?.column ?? null;
  const endColumn: number = rawEnd === null || !isFinite(rawEnd) ? column + 1 : Math.max(0, rawEnd);
  return { line, column, endLine, endColumn };
}

function contains(outer: Span, inner: Span): boolean {
  const startsAfter: boolean = inner.line > outer.line || (inner.line === outer.line && inner.column >= outer.column);
  const endsBefore: boolean = inner.endLine < outer.endLine || (inner.endLine === outer.endLine && inner.endColumn <= outer.endColumn);
  return startsAfter && endsBefore;
}

function count(values: number[]): Count {
  return { covered: values.filter((v: number) => v > 0).length, total: values.length };
}

/** Un archivo de Istanbul → cobertura con resumen y detalle. */
export function parseIstanbulFile(file: IstanbulFile): FileCoverageData {
  const statements: FileCoverageData['details']['statements'] = Object.keys(file.statementMap).map((id: string) => ({
    ...span(file.statementMap[id]),
    count: file.s[id] ?? 0,
    branches: [],
  }));

  // cada rama se cuelga de la sentencia más interna que la contiene
  const branchCounts: number[] = [];
  Object.keys(file.branchMap).forEach((id: string) => {
    const hits: number[] = file.b[id] || [];
    file.branchMap[id].locations.forEach((loc: IstanbulLoc, i: number) => {
      const hit: number = hits[i] ?? 0;
      branchCounts.push(hit);
      if (!loc || !loc.start || loc.start.line == null) {
        return;
      }
      const where: Span = span(loc);
      const owner = statements
        .filter((st: Span) => contains(st, where))
        .sort((a: Span, b: Span) => (b.line - a.line) || (b.column - a.column))[0];
      owner?.branches.push({ ...where, count: hit });
    });
  });

  const functions: FileCoverageData['details']['functions'] = Object.keys(file.fnMap).map((id: string) => ({
    ...span(file.fnMap[id].decl ?? file.fnMap[id].loc),
    name: file.fnMap[id].name,
    count: file.f[id] ?? 0,
  }));

  // línea cubierta = alguna sentencia que empieza en ella se ejecutó
  const lineHits: Map<number, number> = new Map();
  statements.forEach((st) => lineHits.set(st.line, Math.max(lineHits.get(st.line) ?? 0, st.count)));

  return {
    path: file.path,
    statements: count(statements.map((st) => st.count)),
    branches: count(branchCounts),
    functions: count(functions.map((fn) => fn.count)),
    lines: count(Array.from(lineHits.values())),
    details: { statements, functions },
  };
}

/** coverage-final.json completo → un registro por archivo, ordenado por ruta. */
export function parseIstanbul(json: Record<string, IstanbulFile>): FileCoverageData[] {
  return Object.keys(json || {})
    .map((key: string) => parseIstanbulFile({ ...json[key], path: json[key].path || key }))
    .sort((a: FileCoverageData, b: FileCoverageData) => a.path.localeCompare(b.path));
}

/** Suma de varios archivos (fila de totales). */
export function totals(files: FileCoverageData[]): Omit<FileCoverageData, 'path' | 'details'> {
  const sum = (key: 'statements' | 'branches' | 'functions' | 'lines'): Count =>
    files.reduce((acc: Count, f: FileCoverageData) => ({ covered: acc.covered + f[key].covered, total: acc.total + f[key].total }), { covered: 0, total: 0 });
  return { statements: sum('statements'), branches: sum('branches'), functions: sum('functions'), lines: sum('lines') };
}
