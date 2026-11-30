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
exports.getGitChangedFiles = getGitChangedFiles;
exports.parsePorcelainZ = parsePorcelainZ;
exports.specFor = specFor;
exports.updateTestFile = updateTestFile;
exports.collectRelevantSpecs = collectRelevantSpecs;
exports.addTestsToTestExplorer = addTestsToTestExplorer;
const child_process_1 = require("child_process");
const fs = __importStar(require("fs"));
const path = __importStar(require("path"));
const vscode = __importStar(require("vscode"));
const testDiscovery_1 = require("./testDiscovery");
const utils_1 = require("./utils");
/**
 * Archivos .ts / .html modificados según `git status`. Un proyecto sin Git
 * (o sin git instalado) no es un error: simplemente no hay cambios que mirar,
 * así que se devuelve [] sin mostrar nada al usuario.
 * @returns Rutas absolutas de los archivos modificados.
 */
function getGitChangedFiles(workspacePath) {
    const root = workspacePath ?? vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
    if (!root || !fs.existsSync(path.join(root, '.git'))) {
        return [];
    }
    try {
        // -z: rutas sin comillas ni escapes, separadas por NUL (soporta espacios)
        const output = (0, child_process_1.execFileSync)('git', ['status', '--porcelain', '-z', '--untracked-files=all'], {
            cwd: root,
            encoding: 'utf8',
        });
        return parsePorcelainZ(output)
            .filter((file) => file.endsWith('.ts') || file.endsWith('.html'))
            .map((file) => path.resolve(root, file));
    }
    catch (error) {
        console.warn('[jest-reporter] git status falló:', error.message);
        return [];
    }
}
/**
 * Salida de `git status --porcelain -z` → rutas. Cada entrada es "XY ruta";
 * en un renombrado (R/C) la ruta de origen viene en la entrada siguiente y se descarta.
 */
function parsePorcelainZ(output) {
    const entries = output.split('\0');
    const files = [];
    for (let i = 0; i < entries.length; i++) {
        const entry = entries[i];
        if (entry.length < 4) {
            continue;
        }
        const status = entry.slice(0, 2);
        files.push(entry.slice(3));
        if (status[0] === 'R' || status[0] === 'C') {
            i++; // ruta de origen
        }
    }
    return files;
}
/** Spec que corresponde a un archivo: él mismo si es spec; si no, el .spec.ts hermano si existe. */
function specFor(file) {
    if (file.endsWith('.spec.ts')) {
        return file;
    }
    const spec = file.replace(/\.(ts|html)$/, '.spec.ts');
    return spec !== file && fs.existsSync(spec) ? spec : null;
}
/**
 * Actualiza un archivo de prueba específico en el explorador.
 * Si el archivo ya existe, lo reemplaza con los cambios; si ya no existe, lo quita.
 * @param controller - El controlador de pruebas.
 * @param filePath - Ruta del archivo de prueba a actualizar.
 */
function updateTestFile(controller, filePath) {
    const normalizedPath = path.normalize(filePath);
    // el id puede haberse guardado con otra forma de la ruta (mayúsculas de unidad, barras)
    const existing = [];
    controller.items.forEach((item) => {
        if (path.normalize(item.id).toLowerCase() === normalizedPath.toLowerCase()) {
            existing.push(item.id);
        }
    });
    existing.forEach((id) => controller.items.delete(id));
    if (fs.existsSync(normalizedPath)) {
        (0, testDiscovery_1.discoverTests)(controller, normalizedPath);
    }
}
/**
 * Specs relevantes ahora mismo: los de los archivos modificados en Git, el
 * del archivo indicado y el spec abierto en el editor. Sin duplicados.
 */
function collectRelevantSpecs(openFilePath) {
    const candidates = getGitChangedFiles();
    if (openFilePath) {
        candidates.push(openFilePath);
    }
    const openTestFile = (0, utils_1.getOpenTestFile)();
    if (openTestFile) {
        candidates.push(openTestFile.uri.fsPath);
    }
    const specs = new Map();
    for (const file of candidates) {
        const spec = specFor(file);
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
function addTestsToTestExplorer(controller, openFilePath) {
    const specs = collectRelevantSpecs(openFilePath);
    controller.items.replace([]);
    specs.forEach((spec) => (0, testDiscovery_1.discoverTests)(controller, spec));
    return specs;
}
//# sourceMappingURL=gitFileWatcher.js.map