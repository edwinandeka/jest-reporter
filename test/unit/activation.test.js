/* Funcionalidades 1, 2, 4, 5 y 6–7: activación, Git, refresco al guardar, comandos. */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const vscode = require('vscode');

const { parsePorcelainZ, specFor, getGitChangedFiles, addTestsToTestExplorer } = require('../../out/back/gitFileWatcher');
const { specKey } = require('../../out/back/testDiscovery');

const PROJECT = path.join(__dirname, 'fixtures/project');
const CALC_SPEC = path.join(PROJECT, 'src/calc.spec.ts');
const CALC = path.join(PROJECT, 'src/calc.ts');

beforeEach(() => vscode.__recorder.reset());

describe('git status', () => {
  it('parses porcelain -z with spaces and renames', () => {
    const out = ' M src/a b.ts\0R  src/new.ts\0src/old.ts\0?? src/c.spec.ts\0';
    expect(parsePorcelainZ(out)).toEqual(['src/a b.ts', 'src/new.ts', 'src/c.spec.ts']);
  });

  it('returns [] without popups when the folder is not a git repo', () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'jr-nogit-'));
    expect(getGitChangedFiles(tmp)).toEqual([]);
    expect(vscode.__recorder.messages).toEqual([]);
  });

  it('lists changed .ts/.html files of a real repo', () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'jr-git-'));
    execFileSync('git', ['init', '-q'], { cwd: tmp });
    fs.writeFileSync(path.join(tmp, 'a b.ts'), '');
    fs.writeFileSync(path.join(tmp, 'notes.md'), '');
    expect(getGitChangedFiles(tmp)).toEqual([path.join(tmp, 'a b.ts')]);
  });
});

describe('specFor', () => {
  it('maps a source file to its sibling spec and a spec to itself', () => {
    expect(specFor(CALC_SPEC)).toBe(CALC_SPEC);
    expect(specFor(CALC)).toBe(CALC_SPEC);
    expect(specFor(path.join(PROJECT, 'src/nope.ts'))).toBeNull();
  });
});

describe('addTestsToTestExplorer', () => {
  it('keeps the requested spec even with no git changes, and does not stack popups', () => {
    vscode.workspace.workspaceFolders = [{ uri: vscode.Uri.file(PROJECT) }]; // sin .git
    const controller = vscode.tests.createTestController('t', 't');
    addTestsToTestExplorer(controller, CALC);
    addTestsToTestExplorer(controller, CALC);
    expect(Array.from(controller.items).map(([id]) => id)).toEqual([specKey(CALC_SPEC)]);
    expect(vscode.__recorder.messages).toEqual([]);
  });
});

describe('activation and commands', () => {
  let ext;
  let context;

  beforeAll(async () => {
    vscode.workspace.workspaceFolders = [{ uri: vscode.Uri.file(PROJECT) }];
    // findFiles simulado: lo que encontraría VS Code en el proyecto de ejemplo
    vscode.workspace.findFiles = async () => [vscode.Uri.file(CALC_SPEC)];
    vscode.__setConfig({ autoOpen: true });
    ext = require('../../out/back/extension');
    context = { subscriptions: [], extensionUri: vscode.Uri.file(path.join(__dirname, '../..')), extensionMode: 1 };
    await ext.activate(context);
  });

  it('1–2: loads the project specs once and opens the Testing view', () => {
    const state = require('../../out/back/state').default;
    const ids = Array.from(state.getController().items).map(([id]) => id);
    expect(ids).toEqual([specKey(CALC_SPEC)]);
  });

  it('registers every command declared in package.json', () => {
    const declared = require('../../package.json').contributes.commands.map((c) => c.command);
    declared.forEach((id) => expect(vscode.__commands.has(id)).toBe(true));
  });

  it('4: saving a spec refreshes its tree (new tests appear)', () => {
    const state = require('../../out/back/state').default;
    const controller = state.getController();
    const original = fs.readFileSync(CALC_SPEC, 'utf8');
    try {
      fs.writeFileSync(CALC_SPEC, original + "\ntest('added later', () => {});\n");
      vscode.__fireSave({ uri: vscode.Uri.file(CALC_SPEC) });
      const file = controller.items.get(specKey(CALC_SPEC));
      expect(file.children.get(`${file.id}##added later`)).toBeDefined();
    } finally {
      fs.writeFileSync(CALC_SPEC, original);
      vscode.__fireSave({ uri: vscode.Uri.file(CALC_SPEC) });
    }
  });

  it('5: saving the source file refreshes its spec', () => {
    const state = require('../../out/back/state').default;
    const controller = state.getController();
    controller.items.replace([]);
    vscode.__fireSave({ uri: vscode.Uri.file(CALC) });
    expect(controller.items.get(specKey(CALC_SPEC))).toBeDefined();
  });

  it('6: Run Test File from the palette without a .spec open explains what to do', async () => {
    vscode.window.activeTextEditor = undefined;
    await vscode.commands.executeCommand('extension.runJestTest');
    expect(vscode.__recorder.messages[0]).toEqual({ level: 'error', text: expect.stringContaining('.spec.ts') });
  });

  it('runTestsInFolder rejects a non-folder', async () => {
    await vscode.commands.executeCommand('extension.runTestsInFolder', vscode.Uri.file(CALC));
    expect(vscode.__recorder.messages[0].text).toContain('select a folder');
  });
});
