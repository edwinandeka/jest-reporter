import * as path from 'path';
import * as vscode from 'vscode';

/**
 * Abre un archivo en el editor de VS Code en una línea específica.
 * Normaliza las rutas de Windows y posiciona el cursor en la línea indicada.
 * @param filePath - Ruta relativa o absoluta del archivo.
 * @param line - Número de línea (base 1) donde posicionar el cursor.
 * @param workspacePath - Ruta del workspace para resolver rutas relativas.
 */
export function openFileAtPathAndLine(filePath: string, line: number, workspacePath: string): void {
  // Normalizar la ruta
  filePath = filePath.replace(/\//gm, '\\');

  // Determinar si es una ruta absoluta (contiene : en Windows o empieza con / en Unix)
  const isAbsolute: boolean = path.isAbsolute(filePath);

  // Si es relativa, unirla con workspacePath; si es absoluta, usarla directamente
  const finalPath: string = isAbsolute ? filePath : path.join(workspacePath, filePath);
  const openPath: vscode.Uri = vscode.Uri.file(finalPath);

  vscode.workspace.openTextDocument(openPath).then((doc: vscode.TextDocument) => {
    vscode.window.showTextDocument(doc).then((editor: vscode.TextEditor) => {
      const position: vscode.Position = new vscode.Position(line - 1, 0); // Línea es 1-based, posición es 0-based
      editor.selection = new vscode.Selection(position, position);
      editor.revealRange(new vscode.Range(position, position));
    });
  });
}
