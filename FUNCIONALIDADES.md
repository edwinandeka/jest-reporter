# Jest Reporter — Funcionalidades

Inventario de lo que hace la extensión después de migrar el webview a **Titan JS v3**.

- [1. Extensión](#1-extensión)
- [2. Panel de resultados](#2-panel-de-resultados-componentes-titan-appjest)
- [3. Librería host `titanWebview.ts`](#3-librería-host-titanwebviewts)
- [4. Bridge y tema](#4-bridge-y-tema-lado-webview)
- [5. Core de Titan v3](#5-core-de-titan-v3-lo-agregado)
- [Problemas conocidos](#problemas-conocidos)

---

## 1. Extensión

### Descubrimiento de tests

| # | Funcionalidad | Dónde |
|---|---|---|
| 1 | Al abrir VS Code busca los `*.spec.ts` del proyecto | `src/back/extension.ts` |
| 2 | Con `jestTestExplorer.autoOpen` activo (viene así por defecto) agrega los primeros 10 al panel Testing y lo abre | `src/back/extension.ts` |
| 3 | Lee los `describe` / `it` de cada spec y los muestra como árbol en el panel Testing | `src/back/testDiscovery.ts` |
| 4 | Al guardar un `.spec.ts`, refresca sus tests | `src/back/commands.ts` |
| 5 | Al guardar un `.ts` o `.html`, refresca el `.spec.ts` que le corresponde, si existe | `src/back/commands.ts` |

### Ejecución

| # | Funcionalidad | Dónde |
|---|---|---|
| 6 | Botón ▶ **Run Test File** en la barra del editor cuando hay un `.spec.ts` abierto | `package.json` |
| 7 | La misma opción en el menú contextual del editor y del explorador | `package.json` |
| 8 | Ejecución desde el panel Testing, por archivo o por un `it` individual (`-t "título"`) | `src/back/testRunner.ts` |
| 9 | Corre Jest con `--json --verbose --testLocationInResults` | `src/back/testRunner.ts` |
| 10 | Marca cada test en el panel Testing como pasado, fallido u omitido, con el mensaje de error | `src/back/testRunner.ts` |
| 11 | Si Jest no está instalado, muestra un aviso | `src/back/testRunner.ts` |

---

## 2. Panel de resultados (componentes Titan `app/jest/*`)

### Componentes

Cada componente es una vista Titan en `src/front/containers/app/jest/<vista>/` con su `.html`, `.js` y `.css`.

```
index      página: arma el layout y monta los demás (no pinta nada)
├── toolbar   título, archivo, Run/Stop, Only failed, Open File/Test
├── status    vacío / ejecutando / error      ┐ comparten el centro:
├── suites    suites y casos                  │ cada uno se muestra u oculta
├── output    "Full Test Output"              ┘ solo según el estado
└── footer    resumen + comando
```

| Componente | Visible cuando | Rutas que usa |
|---|---|---|
| `index` | Siempre | Ninguna |
| `toolbar` | Siempre (las acciones, fuera de `idle`) | `jest/run-again`, `jest/stop`, `jest/open-source`, `jest/open-test` |
| `status` | `idle`, `loading`, `error` | Ninguna |
| `suites` | `results` | `jest/open-file` |
| `output` | `results` con salida en stderr | Ninguna |
| `footer` | Hay comando (cualquier estado menos `idle`) | `jest/run-in-terminal` |

**Cómo se comunican:**
- **Con la extensión:** cada componente escucha `jest/state` por su cuenta (`JestShared.watchState`) y pide el estado inicial al montarse. Así cada uno funciona solo.
- **Entre componentes:** por `Titan.events`. `toolbar` emite `jest:failed-only` y `suites` lo escucha. La extensión no se entera.
- **Arranque:** `index` devuelve la promesa de montar las 5 hijas, así el aviso de "ready" a la extensión sale cuando todas ya están suscritas.

**Compartido:**
- `src/front/js/jest-shared.js` (`JestShared`): escape, `formatMessage`, iconos, `watchState`, `send`/`notify` y preferencias. Las vistas lo cargan con `scripts: ["jest-shared.js"]` y se descarga una sola vez.
- `src/front/css/jest.css`: botones, bloques de código, enlaces y colores de estado. Es global (no se scopea) y todo lleva prefijo `jest-`.

Los casos de test son plantilla HTML dentro de `suites`, no sub-vistas: una ejecución puede traer cientos.

### Estados

| # | Estado | Qué muestra |
|---|---|---|
| 12 | Inicial | "Run a spec file to see its results here." |
| 13 | En ejecución | Spinner, nombre del archivo (y del test, si se corrió uno solo) y "Status: In progress…" |
| 14 | Resultados | Las suites con sus casos |
| 15 | Error | El mensaje en un bloque de texto: Jest no instalado, salida ilegible, detenido por el usuario… |

### Barra superior

| # | Funcionalidad |
|---|---|
| 16 | Título y nombre del archivo actual |
| 17 | **▶ Run Again**: repite la última ejecución con los mismos parámetros |
| 18 | Mientras corre, el botón pasa a **■ Stop** y detiene Jest |
| 19 | **Only failed**: oculta los casos que pasaron y las suites sin fallos. Se recuerda al cerrar y reabrir el panel |
| 20 | **Open File**: abre el `.ts` que se está probando (avisa si no existe) |
| 21 | **Open Test**: abre el `.spec.ts` |

### Lista de resultados

| # | Funcionalidad |
|---|---|
| 22 | Cada suite muestra su ruta con ✅ o ❌ |
| 23 | Cada caso muestra ✅, ❌ o ⏭️, con fondo verde o rojo según el resultado |
| 24 | Los casos fallidos se despliegan con un clic, o con Enter o Espacio desde el teclado |
| 25 | Si una suite no llegó a correr (por ejemplo, un import roto), su error se muestra como un caso más |
| 26 | El mensaje de error resalta `Error:`, las claves, strings y números, y las líneas `+` / `-` del diff |
| 27 | Las rutas `archivo.ts:línea:columna` del stack son enlaces que abren el archivo en esa línea |
| 28 | Sección **Full Test Output** con la salida completa de Jest en stderr |

### Pie

| # | Funcionalidad |
|---|---|
| 29 | Resumen: suites pasadas/fallidas/total, tests pasados/fallidos/total y snapshots |
| 30 | El comando equivalente: `./node_modules/.bin/jest "…" -t "…"` |
| 31 | Clic en el comando o en ▶ lo ejecuta en la terminal "Jest Reporter" |

### Aspecto

| # | Funcionalidad |
|---|---|
| 32 | Sigue el tema de VS Code (claro, oscuro o alto contraste) y cambia en vivo |
| 33 | Usa las fuentes de la interfaz y del editor de VS Code |

### Comunicación con la extensión

La vista habla con la extensión solo a través de estas rutas:

| Ruta | Dirección | Qué hace |
|---|---|---|
| `jest/state` | vista → extensión | Pide el estado actual al montarse |
| `jest/state` | extensión → vista | Envía el nuevo estado cada vez que cambia |
| `jest/run-again` | vista → extensión | Repite la última ejecución |
| `jest/stop` | vista → extensión | Detiene Jest |
| `jest/open-file` | vista → extensión | Abre `{ path, line }` |
| `jest/open-source` | vista → extensión | Abre el `.ts` probado |
| `jest/open-test` | vista → extensión | Abre el `.spec.ts` |
| `jest/run-in-terminal` | vista → extensión | Ejecuta el comando actual en la terminal. El comando lo arma la extensión, no la vista |

---

## 3. Librería host `titanWebview.ts`

Archivo: `src/back/titan/titanWebview.ts`. No depende de Jest, así que se puede usar en cualquier extensión.

| # | Funcionalidad |
|---|---|
| 34 | `createTitanPanel(context, opciones)` crea un WebviewPanel con una app Titan |
| 35 | `registerTitanView(context, id, opciones)` hace lo mismo en la barra lateral o el panel inferior |
| 36 | `panel.on(ruta, handler)` atiende cada `WebService.emit` de la vista. Lo que retorna es la respuesta |
| 37 | `panel.emit(ruta, datos)` envía eventos a la vista |
| 38 | Si la vista aún no ha montado, guarda el último evento de cada ruta y lo entrega cuando está lista |
| 39 | Funciona como "mini Genesis": lee `containers/<c>/<m>/<v>/` con `.html`, `.js`, `.css` e `.i18n.json` |
| 40 | Valida los nombres de las vistas para que no se pueda salir de la carpeta `containers/` con `../` |
| 41 | Genera el HTML con CSP, nonce y las URIs del webview |
| 42 | En modo desarrollo recarga la vista sola al guardar un archivo |
| 43 | Si un handler lanza una excepción o no existe, la vista recibe `FAILURE` con el mensaje y nunca se queda colgada |
| 44 | Avisa si se registra dos veces la misma ruta |

Ejemplo:

```ts
const panel = createTitanPanel(context, {
  viewType: 'webview-jest-reporter',
  title: 'Jest-R',
  root: 'src/front',
  initialView: { container: 'app', module: 'jest', view: 'results' },
});

panel.on('jest/run-again', () => { /* ... */ });
panel.emit('jest/state', { status: 'loading' });
```

---

## 4. Bridge y tema (lado webview)

| # | Funcionalidad | Archivo |
|---|---|---|
| 45 | Configura Titan para VS Code y arranca la vista inicial | `src/front/js/titan-vscode-bridge.js` |
| 46 | `Titan.vscode.getState()` / `setState()` guardan estado que sobrevive a cerrar el panel | `src/front/js/titan-vscode-bridge.js` |
| 47 | Mapea los tokens de Titan (`--surface-*`, `--text-*`, `--danger`…) a las variables `--vscode-*` | `src/front/css/vscode-theme.css` |

---

## 5. Core de Titan v3 (lo agregado)

Archivo: `titan-framework-3.0.0.js`. El original está en `titan-demo/js/` y hay una copia en `src/front/js/`.

| # | Funcionalidad |
|---|---|
| 48 | `Titan.config({ host })` permite servir los recursos desde otra URI |
| 49 | `Titan.config({ transport })` reemplaza el render y las llamadas a PHP |
| 50 | `WebService.emit(ruta, datos, { loading, abortSignal })` siempre resuelve con `StatusResult` |
| 51 | `WebService.on` / `off` escuchan eventos del host. Dentro de la vista la baja es automática |
| 52 | `WebService.post` con transporte configurado falla con un mensaje que indica usar `emit` |
| 53 | Sin `host` ni `transport`, todo funciona exactamente igual que antes |

Ejemplo en una vista:

```js
WebService.emit('jest/run-again').then((data) => {
  if (data.StatusResult !== 'OK') {
    Titan.ui.toast(data.ErrorMessage || 'Error', 'error');
  }
});

WebService.on('jest/state', (state) => this.render(state));
```

---

## Problemas conocidos

| Problema | Detalle |
|---|---|
| `extension.runTestsInFolder` no funciona | "Run All Tests in Folder" está en el menú del explorador (`package.json`), pero no está registrado en el código: VS Code responde "command not found". Ya pasaba antes de la migración |
| `findAndOpenMethod` sin uso | La función para ir del test al método que prueba existe en `testRunner.ts`, pero ninguna parte de la UI la llama |
| CSP con `'unsafe-eval'` | Es necesario porque Titan ejecuta el JS de las vistas con `new Function`. Todo el código sale de la carpeta de la extensión |
| Copia del framework | `titan-framework-3.0.0.js/.css` y jQuery están copiados en `src/front/`. Si cambia el core en `titan-demo`, hay que volver a copiarlos |
| Falta probar en VS Code | La vista se probó en el navegador con un host simulado. Falta probarla con F5 en VS Code |
