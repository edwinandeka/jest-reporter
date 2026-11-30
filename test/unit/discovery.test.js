/* Funcionalidad 3: lectura de describe / it / test y árbol del panel Testing. */
const path = require('path');
const vscode = require('vscode');
const { parseTestFile, discoverTests, describeItemIds, specKey, splitTestItemId } = require('../../out/back/testDiscovery');

const SPEC = path.join(__dirname, 'fixtures/project/src/calc.spec.ts');

const names = (blocks) => blocks.map((b) => [b.kind, b.fullName, b.line, names(b.children)]);

describe('parseTestFile', () => {
  it('reads nested describes, test(), it.skip, top-level tests and titles with quotes', () => {
    const blocks = parseTestFile(require('fs').readFileSync(SPEC, 'utf8'));
    expect(names(blocks)).toEqual([
      ['describe', 'Calculator', 2, [
        ['test', 'Calculator adds numbers', 3, []],
        ['describe', 'Calculator when negative (edge)', 7, [
          ['test', 'Calculator when negative (edge) keeps the sign', 8, []],
        ]],
        ['test', 'Calculator skipped one', 13, []],
        ['test', 'Calculator handles "quotes" and (parens)', 15, []],
      ]],
      // la llave dentro del string no deja el test "dentro" de Calculator
      ['test', 'top level test', 20, []],
    ]);
  });

  it('ignores calls that only look like tests', () => {
    const src = [
      "describe('A', () => {",
      "  form.submit('x');",
      "  const it2 = wait('y');",
      "  fit('focused', () => {});",
      "  it.each([1, 2])('case %i', () => {});",
      "  test.only('only', () => {});",
      "});",
    ].join('\n');
    expect(names(parseTestFile(src))).toEqual([
      ['describe', 'A', 0, [
        ['test', 'A focused', 3, []],
        ['test', 'A case %i', 4, []],
        ['test', 'A only', 5, []],
      ]],
    ]);
  });

  it('unescapes quotes inside titles', () => {
    expect(parseTestFile("it('it\\'s fine', () => {});")[0].name).toBe("it's fine");
  });
});

describe('discoverTests', () => {
  it('builds the tree with Jest full names as ids, ranges and describe marks', () => {
    const controller = vscode.tests.createTestController('t', 't');
    const file = discoverTests(controller, SPEC);

    expect(file.id).toBe(specKey(SPEC));
    expect(controller.items.get(specKey(SPEC))).toBe(file);

    const calc = file.children.get(`${file.id}##Calculator`);
    const edge = calc.children.get(`${file.id}##Calculator when negative (edge)`);
    const sign = edge.children.get(`${file.id}##Calculator when negative (edge) keeps the sign`);
    expect(sign.label).toBe('keeps the sign');
    expect(sign.range.start.line).toBe(8);
    expect(describeItemIds.has(edge.id)).toBe(true);
    expect(describeItemIds.has(sign.id)).toBe(false);
    expect(file.children.get(`${file.id}##top level test`)).toBeDefined();
  });

  it('normalizes the path so Jest (F:\\) and VS Code (f:\\) agree', () => {
    if (process.platform !== 'win32') return;
    const upper = SPEC.replace(/^[a-z]:/, (d) => d.toUpperCase());
    const lower = SPEC.replace(/^[A-Z]:/, (d) => d.toLowerCase());
    expect(specKey(upper)).toBe(specKey(lower));
  });

  it('splits ids', () => {
    expect(splitTestItemId('a.spec.ts##A b')).toEqual(['a.spec.ts', 'A b']);
    expect(splitTestItemId('a.spec.ts')).toEqual(['a.spec.ts', '']);
  });
});
