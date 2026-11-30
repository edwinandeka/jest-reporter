/**
 * Pruebas unitarias de la extensión (sobre el JS compilado en out/).
 * Vive aquí y no en la raíz a propósito: las pruebas lanzan Jest de verdad
 * contra test/unit/fixtures/project desde la raíz del repo, y ese Jest
 * interno debe usar la configuración por defecto, no esta.
 */
module.exports = {
  rootDir: '../..',
  testMatch: ['<rootDir>/test/unit/**/*.test.js'],
  moduleNameMapper: { '^vscode$': '<rootDir>/test/unit/vscode.mock.js' },
  testTimeout: 60000,
};
