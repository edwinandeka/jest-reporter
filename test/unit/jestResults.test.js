/* Funciones puras de jestResults: argumentos, binario, limpieza y lectura de fallos. */
const fs = require('fs');
const os = require('os');
const path = require('path');
const r = require('../../out/back/jestResults');

describe('-t pattern', () => {
  it('escapes regex characters and anchors a test name', () => {
    const p = r.testNamePattern('Calc handles "quotes" and (parens)', false);
    expect(new RegExp(p).test('Calc handles "quotes" and (parens)')).toBe(true);
    expect(new RegExp(p).test('Calc handles "quotes" and (parens) more')).toBe(false);
  });

  it('a describe pattern covers its children but not a similarly named sibling', () => {
    const p = new RegExp(r.testNamePattern('Calc', true));
    expect(p.test('Calc adds')).toBe(true);
    expect(p.test('Calc')).toBe(true);
    expect(p.test('Calculator adds')).toBe(false);
  });
});

describe('findJest', () => {
  it('walks up from the test to the package that has Jest (monorepo)', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'jr-mono-'));
    const pkg = path.join(root, 'packages/a');
    fs.mkdirSync(path.join(pkg, 'node_modules/jest/bin'), { recursive: true });
    fs.mkdirSync(path.join(pkg, 'src'), { recursive: true });
    fs.writeFileSync(path.join(pkg, 'node_modules/jest/bin/jest.js'), '');
    fs.writeFileSync(path.join(pkg, 'src/x.spec.ts'), '');

    const found = r.findJest(path.join(pkg, 'src/x.spec.ts'), root);
    expect(found.root).toBe(pkg);
    expect(found.script).toBe(path.join(pkg, 'node_modules/jest/bin/jest.js'));
  });

  it('returns null when Jest is not installed', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'jr-nojest-'));
    expect(r.findJest(root, root)).toBeNull();
  });
});

describe('failure messages', () => {
  it('drops repeated messages but keeps repeated lines inside a diff', () => {
    const diff = '- Expected\n+ Received\n\n  Array [\n    "a",\n    "a",\n  ]';
    expect(r.dedupeMessages([diff, diff, ''])).toEqual([diff]);
  });

  it('finds the failing line inside the spec, not in node_modules', () => {
    const msg = 'Error\n    at Object.<anonymous> (F:\\proj\\src\\a.spec.ts:12:7)\n    at x (F:\\proj\\node_modules\\jest\\run.js:3:1)';
    expect(r.failureLocation(msg, 'f:\\proj\\src\\a.spec.ts')).toEqual({ line: 12, column: 7 });
  });

  it('reads Expected / Received of simple matchers', () => {
    const msg = '\u001b[2mexpect(\u001b[22mreceived).toBe(expected)\n\nExpected: \u001b[32m-3\u001b[39m\nReceived: \u001b[31m-2\u001b[39m';
    expect(r.expectedActual(msg)).toEqual({ expected: '-3', actual: '-2' });
  });

  it('treats pending and todo as skipped', () => {
    expect(['pending', 'todo', 'skipped'].every(r.isSkipped)).toBe(true);
    expect(r.isSkipped('failed')).toBe(false);
  });

  it('builds the full name like Jest does', () => {
    expect(r.fullNameOf({ ancestorTitles: ['A', 'B'], title: 'c' })).toBe('A B c');
  });

  it('quotes terminal args only when needed', () => {
    expect(r.quoteArg('src/a.spec.ts')).toBe('src/a.spec.ts');
    expect(r.quoteArg('^A "b"$')).toBe('"^A \\"b\\"$"');
  });
});
