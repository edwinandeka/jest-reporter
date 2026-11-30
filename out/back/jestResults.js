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
exports.stripAnsi = stripAnsi;
exports.escapeTestNamePattern = escapeTestNamePattern;
exports.testNamePattern = testNamePattern;
exports.quoteArg = quoteArg;
exports.findJest = findJest;
exports.dedupeMessages = dedupeMessages;
exports.failureLocation = failureLocation;
exports.expectedActual = expectedActual;
exports.isSkipped = isSkipped;
exports.fullNameOf = fullNameOf;
/**
 * Funciones puras sobre Jest: argumentos, ubicación del binario y lectura de
 * resultados. Sin dependencia de vscode, para poder probarlas aisladas.
 */
const fs = __importStar(require("fs"));
const path = __importStar(require("path"));
// eslint-disable-next-line no-control-regex -- ESC (\x1b) es justo lo que hay que quitar
const ANSI_RX = /\x1b\[[0-9;]*m/g;
function stripAnsi(text) {
    return String(text || '').replace(ANSI_RX, '');
}
/** -t es una expresión regular: un título con ( ) [ ] . * … tiene que ir escapado. */
function escapeTestNamePattern(title) {
    return '^' + title.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '$';
}
/**
 * Patrón -t para un título de describe o de test: un describe tiene que
 * abarcar a sus hijos ("Calc" → "Calc adds"), así que no se ancla al final.
 */
function testNamePattern(fullName, isDescribe) {
    const escaped = escapeTestNamePattern(fullName);
    return isDescribe ? escaped.replace(/\$$/, '( |$)') : escaped;
}
/**
 * Comillas para mostrar un comando de terminal (solo para el usuario; Jest
 * se lanza sin shell). Solo se escapan las comillas dobles: escapar $ o \
 * con barra rompería el patrón en PowerShell, donde la barra es literal;
 * "^x$" se lee igual en bash y en PowerShell.
 */
function quoteArg(arg) {
    return /^[\w./:@=-]+$/.test(arg) ? arg : `"${arg.replace(/"/g, '\\"')}"`;
}
/**
 * Busca Jest desde la carpeta del test hacia arriba hasta la raíz del
 * workspace: en un monorepo cada paquete puede tener su propio Jest.
 */
function findJest(startPath, workspaceRoot, platform = process.platform) {
    const stop = path.resolve(workspaceRoot);
    let dir = path.resolve(startPath);
    if (fs.existsSync(dir) && fs.statSync(dir).isFile()) {
        dir = path.dirname(dir);
    }
    for (;;) {
        const script = path.join(dir, 'node_modules', 'jest', 'bin', 'jest.js');
        const bin = path.join(dir, 'node_modules', '.bin', platform === 'win32' ? 'jest.cmd' : 'jest');
        const hasScript = fs.existsSync(script);
        const hasBin = fs.existsSync(bin);
        if (hasScript || hasBin) {
            return { root: dir, script: hasScript ? script : null, bin: hasBin ? bin : null };
        }
        const parent = path.dirname(dir);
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
function dedupeMessages(messages) {
    const seen = new Set();
    return (messages || []).filter((message) => {
        const key = stripAnsi(message).trim();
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
function failureLocation(message, specPath) {
    const text = stripAnsi(message).replace(/\\/g, '/');
    const spec = specPath.replace(/\\/g, '/');
    const rx = new RegExp(spec.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + ':(\\d+):(\\d+)', 'i');
    const match = text.match(rx);
    return match ? { line: Number(match[1]), column: Number(match[2]) } : null;
}
/**
 * Expected / Received de los matchers simples (toBe, toEqual con valores
 * cortos…): con ellos VS Code ofrece su vista de diff en el panel Testing.
 */
function expectedActual(message) {
    const text = stripAnsi(message);
    const match = text.match(/^\s*Expected[^:\n]*:\s*(.+)\n\s*Received[^:\n]*:\s*(.+)$/m);
    return match ? { expected: match[1].trim(), actual: match[2].trim() } : null;
}
/** Jest reporta it.skip como "pending" y test.todo como "todo": ambos son omitidos. */
function isSkipped(status) {
    return status === 'pending' || status === 'skipped' || status === 'todo' || status === 'disabled';
}
/** fullName como lo arma Jest: ancestros + título separados por espacio. */
function fullNameOf(assertion) {
    if (assertion.ancestorTitles) {
        return [...assertion.ancestorTitles, assertion.title].join(' ');
    }
    return assertion.fullName || assertion.title;
}
//# sourceMappingURL=jestResults.js.map