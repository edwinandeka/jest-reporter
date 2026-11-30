/**
 * Doble del módulo `vscode` para las pruebas unitarias. Implementa solo lo
 * que usa la extensión, y GRABA lo que pasa (mensajes, estados de cada test,
 * comandos) para que las pruebas lo verifiquen.
 */
const path = require('path');

const recorder = {
  messages: [],      // { level, text }
  commands: [],      // ids ejecutados con executeCommand
  runs: [],          // TestRuns creados
  terminals: [],     // { name, cwd, sent: [] }
  reset() {
    this.messages = [];
    this.commands = [];
    this.runs = [];
    this.terminals = [];
  },
};

/* ── Tipos básicos ─────────────────────────────────────────────────────── */

class Uri {
  constructor(fsPath) {
    this.fsPath = fsPath;
    this.scheme = 'file';
    this.path = fsPath.replace(/\\/g, '/');
  }
  static file(p) {
    // como VS Code en Windows: unidad en minúscula
    let fsPath = path.normalize(p);
    if (/^[A-Z]:/.test(fsPath)) fsPath = fsPath[0].toLowerCase() + fsPath.slice(1);
    return new Uri(fsPath);
  }
  static joinPath(base, ...segments) {
    return new Uri(path.join(base.fsPath, ...segments));
  }
  toString() {
    return 'file:///' + this.path;
  }
}

class Position {
  constructor(line, character) {
    this.line = line;
    this.character = character;
  }
}

class Range {
  constructor(start, end) {
    this.start = start;
    this.end = end;
  }
}

class Selection extends Range {
  constructor(anchor, active) {
    super(anchor, active);
    this.anchor = anchor;
    this.active = active;
  }
}

class Location {
  constructor(uri, rangeOrPosition) {
    this.uri = uri;
    this.range = rangeOrPosition;
  }
}

class TestMessage {
  constructor(message) {
    this.message = message;
  }
}

class Disposable {
  constructor(fn) {
    this.fn = fn;
  }
  dispose() {
    if (this.fn) this.fn();
  }
}

class EventEmitter {
  constructor() {
    this.listeners = [];
    this.event = (fn) => {
      this.listeners.push(fn);
      return new Disposable(() => (this.listeners = this.listeners.filter((l) => l !== fn)));
    };
  }
  fire(value) {
    this.listeners.forEach((fn) => fn(value));
  }
}

/* ── Testing API ───────────────────────────────────────────────────────── */

class TestItemCollection {
  constructor() {
    this.map = new Map();
  }
  get size() {
    return this.map.size;
  }
  add(item) {
    this.map.set(item.id, item);
  }
  get(id) {
    return this.map.get(id);
  }
  delete(id) {
    this.map.delete(id);
  }
  replace(items) {
    this.map = new Map(items.map((i) => [i.id, i]));
  }
  forEach(fn) {
    Array.from(this.map.values()).forEach((item) => fn(item, this));
  }
  [Symbol.iterator]() {
    return Array.from(this.map.entries())[Symbol.iterator]();
  }
}

class TestRunRequest {
  constructor(include, exclude) {
    this.include = include;
    this.exclude = exclude;
  }
}

function createTestRun(request) {
  const run = {
    request,
    states: new Map(),     // id -> { state, message?, duration? }
    output: '',
    ended: false,
    started(item) { run.states.set(item.id, { state: 'started' }); },
    passed(item, duration) { run.states.set(item.id, { state: 'passed', duration }); },
    failed(item, message, duration) { run.states.set(item.id, { state: 'failed', message, duration }); },
    errored(item, message) { run.states.set(item.id, { state: 'errored', message }); },
    skipped(item) { run.states.set(item.id, { state: 'skipped' }); },
    appendOutput(text) { run.output += text; },
    end() { run.ended = true; },
  };
  recorder.runs.push(run);
  return run;
}

function createTestController(id, label) {
  return {
    id,
    label,
    items: new TestItemCollection(),
    profiles: [],
    createTestItem(itemId, itemLabel, uri) {
      return { id: itemId, label: itemLabel, uri, range: undefined, children: new TestItemCollection() };
    },
    createRunProfile(profileLabel, kind, runHandler, isDefault) {
      const profile = { label: profileLabel, kind, runHandler, isDefault };
      this.profiles.push(profile);
      return profile;
    },
    createTestRun,
    dispose() {},
  };
}

/* ── workspace / window / commands ─────────────────────────────────────── */

const registeredCommands = new Map();
const saveListeners = [];
let configuration = {};

const vscode = {
  Uri,
  Position,
  Range,
  Selection,
  Location,
  TestMessage,
  Disposable,
  EventEmitter,
  TestRunRequest,
  TestRunProfileKind: { Run: 1, Debug: 2, Coverage: 3 },
  ExtensionMode: { Production: 1, Development: 2, Test: 3 },
  ViewColumn: { One: 1, Two: 2 },

  tests: { createTestController },

  workspace: {
    workspaceFolders: undefined,
    findFiles: async () => [],
    getConfiguration: () => ({ get: (key, def) => (key in configuration ? configuration[key] : def) }),
    onDidSaveTextDocument: (fn) => {
      saveListeners.push(fn);
      return new Disposable();
    },
    createFileSystemWatcher: () => {
      const deleted = new EventEmitter();
      return { onDidCreate: () => new Disposable(), onDidChange: () => new Disposable(), onDidDelete: deleted.event, fireDelete: (u) => deleted.fire(u), dispose() {} };
    },
    openTextDocument: async (uri) => ({ uri }),
  },

  window: {
    visibleTextEditors: [],
    activeTextEditor: undefined,
    terminals: [],
    showErrorMessage: (text) => { recorder.messages.push({ level: 'error', text }); return Promise.resolve(); },
    showWarningMessage: (text) => { recorder.messages.push({ level: 'warning', text }); return Promise.resolve(); },
    showInformationMessage: (text) => { recorder.messages.push({ level: 'info', text }); return Promise.resolve(); },
    showTextDocument: async (doc) => ({ document: doc, selection: null, revealRange() {} }),
    createTerminal: (opts) => {
      const terminal = { name: opts.name, cwd: opts.cwd, sent: [], show() {}, sendText(t) { this.sent.push(t); }, dispose() {} };
      recorder.terminals.push(terminal);
      vscode.window.terminals = [...vscode.window.terminals, terminal];
      return terminal;
    },
    createWebviewPanel: () => {
      const disposed = new EventEmitter();
      const received = new EventEmitter();
      const panel = {
        title: '',
        posted: [],
        webview: {
          options: {},
          html: '',
          cspSource: 'vscode-resource:',
          asWebviewUri: (u) => u,
          postMessage(msg) { panel.posted.push(msg); return Promise.resolve(true); },
          onDidReceiveMessage: received.event,
          receive: (msg) => received.fire(msg),
        },
        onDidDispose: disposed.event,
        reveal() {},
        dispose() { disposed.fire(); },
      };
      vscode.window.lastPanel = panel;
      return panel;
    },
    registerWebviewViewProvider: () => new Disposable(),
  },

  commands: {
    registerCommand: (id, fn) => {
      registeredCommands.set(id, fn);
      return new Disposable(() => registeredCommands.delete(id));
    },
    executeCommand: async (id, ...args) => {
      recorder.commands.push(id);
      const fn = registeredCommands.get(id);
      return fn ? fn(...args) : undefined;
    },
  },

  /* ── utilidades solo para las pruebas ── */
  __recorder: recorder,
  __commands: registeredCommands,
  __fireSave: (document) => saveListeners.forEach((fn) => fn(document)),
  __setConfig: (c) => { configuration = c; },
};

module.exports = vscode;
