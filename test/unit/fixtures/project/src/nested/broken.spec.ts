const missing = require('./does-not-exist');

it('never runs', () => {
  expect(missing).toBeDefined();
});
