const { add } = require('./calc');

describe('Calculator', () => {
  it('adds numbers', () => {
    expect(add(1, 1)).toBe(2);
  });

  describe('when negative (edge)', () => {
    test('keeps the sign', () => {
      expect(add(-1, -1)).toBe(-3);
    });
  });

  it.skip('skipped one', () => {});

  it('handles "quotes" and (parens)', () => {
    expect({ a: 1, b: [1, 1] }).toEqual({ a: 1, b: [1, 1] });
  });
});

test('top level test', () => {
  const label = "{ not a brace }";
  expect(label.length).toBeGreaterThan(0);
});
