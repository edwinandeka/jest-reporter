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
Object.defineProperty(exports, "__esModule", { value: true });
exports.describeItemIds = void 0;
exports.parseTestFile = parseTestFile;
exports.specKey = specKey;
exports.testItemId = testItemId;
exports.splitTestItemId = splitTestItemId;
exports.discoverTests = discoverTests;
exports.findSpecFilesIn = findSpecFilesIn;
const vscode = __importStar(require("vscode"));
const fs = __importStar(require("fs"));
const path = __importStar(require("path"));
/**
 * describe / it / test al inicio de la línea, con sus variantes:
 * fdescribe, xit, it.only, test.skip, it.each(...)(...), test.concurrent…
 * Exigir el inicio de línea evita falsos positivos como submit("...").
 */
const BLOCK_RX = /^\s*(describe|fdescribe|xdescribe|it|fit|xit|test|xtest)(?:\.(?:only|skip|todo|concurrent|failing))*(?:\.each\s*(?:\([^)]*\)|`[^`]*`))?\s*\(\s*(['"`])((?:\\.|(?!\2).)*)\2/;
/** Quita strings y comentarios de línea para contar llaves sin que "{" dentro de un texto engañe. */
function stripNoise(line) {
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
function parseTestFile(source) {
    const roots = [];
    const stack = [];
    let depth = 0;
    source.split('\n').forEach((line, index) => {
        // un describe se cierra cuando la profundidad vuelve a la de su línea
        while (stack.length && stack[stack.length - 1].depth >= depth) {
            stack.pop();
        }
        const match = line.match(BLOCK_RX);
        if (match) {
            const name = match[3].replace(/\\(.)/g, '$1');
            const parent = stack[stack.length - 1]?.block;
            const block = {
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
        const clean = stripNoise(line);
        depth += (clean.match(/{/g) || []).length - (clean.match(/}/g) || []).length;
    });
    return roots;
}
/**
 * Ruta canónica de un spec, la misma que da vscode.Uri.fsPath: en Windows
 * VS Code escribe la unidad en minúscula (f:\) y Jest en mayúscula (F:\);
 * sin normalizar, los resultados no encontrarían su TestItem.
 */
function specKey(filePath) {
    return vscode.Uri.file(path.normalize(filePath)).fsPath;
}
/** Id de un TestItem: el archivo para el nodo raíz, archivo##fullName para el resto. */
function testItemId(filePath, fullName) {
    return fullName ? `${filePath}##${fullName}` : filePath;
}
/** [archivo, fullName] de un id ("" si es el nodo del archivo). */
function splitTestItemId(id) {
    const at = id.indexOf('##');
    return at < 0 ? [id, ''] : [id.slice(0, at), id.slice(at + 2)];
}
/** Ids de los TestItems que son describe: al ejecutarlos, -t tiene que abarcar a sus hijos. */
exports.describeItemIds = new Set();
/**
 * Descubre y registra las pruebas de un archivo .spec.ts en el controlador.
 * Reemplaza el nodo del archivo si ya existía.
 * @param controller - El controlador de pruebas.
 * @param filePath - Ruta del archivo de prueba a analizar.
 * @returns El TestItem del archivo.
 */
function discoverTests(controller, filePath) {
    filePath = specKey(filePath);
    const fileUri = vscode.Uri.file(filePath);
    const source = fs.readFileSync(filePath, 'utf8');
    const lines = source.split('\n');
    const fileItem = controller.createTestItem(testItemId(filePath), path.basename(filePath), fileUri);
    const addBlocks = (parent, blocks) => {
        for (const block of blocks) {
            const item = controller.createTestItem(testItemId(filePath, block.fullName), block.name, fileUri);
            item.range = new vscode.Range(new vscode.Position(block.line, 0), new vscode.Position(block.line, lines[block.line].replace(/\r$/, '').length));
            if (block.kind === 'describe') {
                exports.describeItemIds.add(item.id);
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
function findSpecFilesIn(dir, limit = 500) {
    const found = [];
    const walk = (current) => {
        if (found.length >= limit) {
            return;
        }
        let entries;
        try {
            entries = fs.readdirSync(current, { withFileTypes: true });
        }
        catch {
            return;
        }
        for (const entry of entries) {
            if (found.length >= limit) {
                return;
            }
            const full = path.join(current, entry.name);
            if (entry.isDirectory()) {
                if (entry.name !== 'node_modules' && !entry.name.startsWith('.')) {
                    walk(full);
                }
            }
            else if (entry.name.endsWith('.spec.ts')) {
                found.push(full);
            }
        }
    };
    walk(dir);
    return found;
}
//# sourceMappingURL=testDiscovery.js.map