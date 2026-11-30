"use strict";
/**
 * Lectura del reporte de cobertura de Jest (Istanbul, coverage-final.json).
 * Sin dependencia de vscode: TestRunner convierte esto en FileCoverage y la
 * vista lo pinta como tabla.
 *
 * Istanbul da las posiciones con línea base 1 y columna base 0; aquí todo
 * sale ya en base 0 (lo que usa vscode.Position).
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.parseIstanbulFile = parseIstanbulFile;
exports.parseIstanbul = parseIstanbul;
exports.totals = totals;
function span(loc) {
    const line = Math.max(0, loc.start.line - 1);
    const column = Math.max(0, loc.start.column ?? 0);
    const endLine = Math.max(line, (loc.end?.line ?? loc.start.line) - 1);
    // Istanbul usa null / Infinity para "hasta el final de la línea"
    const rawEnd = loc.end?.column ?? null;
    const endColumn = rawEnd === null || !isFinite(rawEnd) ? column + 1 : Math.max(0, rawEnd);
    return { line, column, endLine, endColumn };
}
function contains(outer, inner) {
    const startsAfter = inner.line > outer.line || (inner.line === outer.line && inner.column >= outer.column);
    const endsBefore = inner.endLine < outer.endLine || (inner.endLine === outer.endLine && inner.endColumn <= outer.endColumn);
    return startsAfter && endsBefore;
}
function count(values) {
    return { covered: values.filter((v) => v > 0).length, total: values.length };
}
/** Un archivo de Istanbul → cobertura con resumen y detalle. */
function parseIstanbulFile(file) {
    const statements = Object.keys(file.statementMap).map((id) => ({
        ...span(file.statementMap[id]),
        count: file.s[id] ?? 0,
        branches: [],
    }));
    // cada rama se cuelga de la sentencia más interna que la contiene
    const branchCounts = [];
    Object.keys(file.branchMap).forEach((id) => {
        const hits = file.b[id] || [];
        file.branchMap[id].locations.forEach((loc, i) => {
            const hit = hits[i] ?? 0;
            branchCounts.push(hit);
            if (!loc || !loc.start || loc.start.line == null) {
                return;
            }
            const where = span(loc);
            const owner = statements
                .filter((st) => contains(st, where))
                .sort((a, b) => (b.line - a.line) || (b.column - a.column))[0];
            owner?.branches.push({ ...where, count: hit });
        });
    });
    const functions = Object.keys(file.fnMap).map((id) => ({
        ...span(file.fnMap[id].decl ?? file.fnMap[id].loc),
        name: file.fnMap[id].name,
        count: file.f[id] ?? 0,
    }));
    // línea cubierta = alguna sentencia que empieza en ella se ejecutó
    const lineHits = new Map();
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
function parseIstanbul(json) {
    return Object.keys(json || {})
        .map((key) => parseIstanbulFile({ ...json[key], path: json[key].path || key }))
        .sort((a, b) => a.path.localeCompare(b.path));
}
/** Suma de varios archivos (fila de totales). */
function totals(files) {
    const sum = (key) => files.reduce((acc, f) => ({ covered: acc.covered + f[key].covered, total: acc.total + f[key].total }), { covered: 0, total: 0 });
    return { statements: sum('statements'), branches: sum('branches'), functions: sum('functions'), lines: sum('lines') };
}
//# sourceMappingURL=coverage.js.map