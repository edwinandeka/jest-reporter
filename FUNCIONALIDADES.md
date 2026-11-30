# Jest Reporter — Funcionalidades

Inventario de lo que hace la extensión después de migrar el webview a **Titan JS v3**, con el estado verificado de cada funcionalidad.

**Leyenda de estado**
- ✅ **Verificada**: probada automáticamente; la columna "Cómo" dice dónde.
- 🔧 **Corregida**: estaba rota o incompleta; se arregló y quedó verificada.
- ✨ **Mejorada**: funcionaba, pero se amplió; quedó verificada.

**Cómo se verificó**
- **Unit:** `npm test` (64 pruebas en `test/unit/`). Usan un `vscode` simulado y **ejecutan Jest de verdad** sobre `test/unit/fixtures/project`.
- **Navegador:** la vista Titan montada con un host simulado y resultados reales de Jest, revisada con scripts y capturas en ancho normal, angosto, tema oscuro y tema claro.
- Falta una pasada manual con F5 dentro de VS Code.

- [1. Extensión](#1-extensión)
- [2. Panel de resultados](#2-panel-de-resultados-componentes-titan-appjest)
- [3. Librería host `titanWebview.ts`](#3-librería-host-titanwebviewts)
- [4. Bridge y tema](#4-bridge-y-tema-lado-webview)
- [5. Core de Titan v3](#5-core-de-titan-v3-lo-agregado)
- [Pruebas](#pruebas)
- [Pendientes](#pendientes)

---

## 1. Extensión

### Descubrimiento de tests

| # | Funcionalidad | Estado | Cómo | Notas |
|---|---|---|---|---|
| 1 | Al abrir VS Code carga los specs relevantes: los de archivos modificados en Git y el spec abierto; si no hay, los primeros 10 del proyecto | 🔧 | Unit | Antes se llamaba 10 veces a una función que **borraba todo** cada vez (solo quedaba el último) y ejecutaba `git status` 10 veces |
| 2 | `jestTestExplorer.autoOpen` (activo por defecto) abre el panel Testing | 🔧 | Unit | Ahora solo controla abrir el panel, como dice su descripción. Los tests se cargan siempre |
| 3 | Lee `describe` / `it` / `test` y arma el árbol en el panel Testing | 🔧 | Unit | Antes no reconocía `test()`, describes anidados ni tests sin describe, y `it(` coincidía dentro de `submit(`. Soporta `it.skip`, `it.only`, `it.each`, `fit`, `xit` y llaves dentro de strings. Los IDs usan el nombre completo de Jest, así que dos tests homónimos en distintos describes ya no chocan |
| 4 | Al guardar un `.spec.ts`, refresca sus tests | ✅ | Unit | |
| 5 | Al guardar un `.ts` o `.html`, refresca su `.spec.ts` | ✅ | Unit | |
| — | Un spec borrado desaparece del panel Testing | ✨ | Unit (watcher) | Nueva |
| — | Proyecto sin Git: sin ventanas de error | 🔧 | Unit | Antes mostraba "El proyecto no es un repositorio Git" en cada llamada |
| — | `git status` con espacios en las rutas y renombrados | 🔧 | Unit (repo real) | Usa `--porcelain -z` |

### Ejecución

| # | Funcionalidad | Estado | Cómo | Notas |
|---|---|---|---|---|
| 6 | Botón ▶ **Run Test File** en la barra del editor | ✨ | Unit | También funciona desde la paleta de comandos (usa el editor activo) y desde el `.ts` que se prueba |
| 7 | La misma opción en los menús contextuales del editor y del explorador | ✅ | Unit | Se verifica que cada comando de `package.json` esté registrado |
| — | **Run All Tests in Folder** (explorador) | 🔧 | Unit (Jest real) | **No existía**: estaba en el menú, pero VS Code respondía "command not found" |
| 8 | Ejecución desde el panel Testing: archivo, describe, test individual o "Run All" | 🔧 | Unit (Jest real) | `-t` ahora escapa los caracteres de regex (títulos con `"`, `(`). Un describe ejecuta a todos sus hijos. "Run All" (sin selección) ya hace algo. El ■ del panel Testing detiene Jest |
| 9 | Lanza Jest con `--json --verbose --testLocationInResults` | 🔧 | Unit (Jest real) | Se lanza con `node jest.js` **sin shell**: Stop ahora mata a Jest (antes solo mataba la shell) y las comillas en los títulos no rompen nada. Busca Jest subiendo desde el spec (monorepos) |
| 10 | Marca cada test en el panel Testing como pasado, fallido u omitido | 🔧 | Unit (Jest real) | Antes: solo 2 niveles, emparejaba por título, `it.skip` (`pending`) nunca se marcaba y un fallo normal (exit 1) marcaba todo el archivo como error. Además, **ejecutar un solo test marcaba como omitidos a sus hermanos** |
| — | El error apunta a la línea exacta del fallo y ofrece el diff Expected/Received de VS Code | ✨ | Unit (Jest real) | Nueva |
| — | Una suite que no llega a correr (import roto) se marca como error con su mensaje | ✨ | Unit (Jest real) | Nueva |
| — | La limpieza de mensajes ya no altera los diffs | 🔧 | Unit | Antes borraba líneas repetidas **dentro** del diff (por ejemplo, dos `"a",` en un arreglo) |
| 11 | Si Jest no está instalado: aviso en VS Code y en el panel, con la solución | ✅ | Unit | |

### Perfiles Debug y Coverage

En el panel Testing, cada test, describe o archivo tiene tres acciones: **Run**, **Debug** y **Run with Coverage**. Las tres están también en el margen del editor.

| # | Funcionalidad | Estado | Cómo | Notas |
|---|---|---|---|---|
| 54 | Perfil **Jest Reporter: Debug** | ✨ | Unit (Jest real) | Lanza Jest con `--runInBand` bajo el depurador de Node (los breakpoints se respetan) y enlaza la sesión a la ejecución del panel Testing. El depurador es dueño del proceso, así que los resultados se leen de `--outputFile` al terminar la sesión |
| 55 | Stop durante el debug cierra la sesión y muestra "Run stopped" | ✨ | Unit | También desde el ■ del panel Testing |
| 56 | Perfil **Jest Reporter: Coverage** | ✨ | Unit (Jest real) | `--coverage` con reporte JSON de Istanbul en una **carpeta temporal**: no deja `coverage/` en el proyecto. Respeta `-t`: con un solo test se mide solo lo que ese test ejecuta |
| 57 | Cobertura en VS Code: resaltado línea por línea en el editor, ramas y funciones, y la vista Test Coverage | ✨ | Unit | Se publica con `run.addCoverage` y el detalle se entrega cuando VS Code lo pide (`loadDetailedCoverage`) |
| 58 | Los tests se siguen marcando como pasados o fallidos en Debug y en Coverage | ✨ | Unit (Jest real) | |

---

## 2. Panel de resultados (componentes Titan `app/jest/*`)

### Componentes

Cada componente es una vista Titan en `src/front/containers/app/jest/<vista>/` con su `.html`, `.js` y `.css`.

```
index      página: arma el layout y monta los demás (no pinta nada)
├── toolbar   título, archivo, Run/Stop, Only failed, Open File/Test, progreso
├── status    vacío / ejecutando / detenido / error   ┐ comparten el centro:
├── suites    suites y casos                          │ cada uno se muestra u oculta
├── coverage  tabla de cobertura (modo Coverage)      │ solo según el estado
├── output    "Full Test Output" (plegado)            ┘
└── footer    resumen + comando
```

| Componente | Visible cuando | Rutas que usa |
|---|---|---|
| `index` | Siempre | Ninguna |
| `toolbar` | Siempre (las acciones, fuera de `idle`) | `jest/run-again` (con `mode`), `jest/stop`, `jest/open-source`, `jest/open-test` |
| `status` | `idle`, `loading`, `stopped`, `error` | Ninguna |
| `suites` | `results` | `jest/open-file` |
| `coverage` | `results` de una ejecución con Coverage | `jest/open-file` |
| `output` | `results` con salida en stderr | Ninguna |
| `footer` | Hay comando (cualquier estado menos `idle`) | `jest/run-in-terminal` |

**Cómo se comunican:**
- **Con la extensión:** cada componente escucha `jest/state` por su cuenta (`JestShared.watchState`) y pide el estado inicial al montarse.
- **Entre componentes:** por `Titan.events`. `toolbar` emite `jest:failed-only` y `suites` lo escucha.
- **Arranque:** `index` devuelve la promesa de montar las 5 hijas, así el aviso de "ready" a la extensión sale cuando todas ya están suscritas.

**Compartido:**
- `src/front/js/jest-shared.js` (`JestShared`): iconos SVG, escape, `formatMessage`, duraciones, `watchState`, `send`/`notify` y preferencias.
- `src/front/css/jest.css`: botones con la anatomía de VS Code, iconos, bloques de código y colores de estado.

### Estados

| # | Estado | Qué muestra | Estado | Cómo |
|---|---|---|---|---|
| 12 | Inicial | "No results yet" con instrucciones para empezar | ✨ | Navegador |
| 13 | En ejecución | Archivo › test, barra de progreso bajo el toolbar y "Running…" en el pie. En Debug: "Debugging tests…" con una pista; en Coverage: "Running tests with coverage…" | ✨ | Navegador |
| 14 | Resultados | Suites y casos | ✅ | Navegador |
| 15 | Error | "The tests could not run", el mensaje **como texto** (no como HTML) y cómo recuperarse | 🔧 | Navegador (prueba con un `<img onerror>`) |
| — | Detenido | "Run stopped" | ✨ | Unit + Navegador | Nuevo. Antes Stop se mostraba como error |

### Barra superior

| # | Funcionalidad | Estado | Cómo |
|---|---|---|---|
| 16 | Título y nombre del archivo actual | ✅ | Navegador |
| 17 | **Run Again** repite la última ejecución (archivo, carpeta o test) | ✅ | Unit (Jest real) + Navegador |
| 18 | Mientras corre, el botón pasa a **Stop**, que mata a Jest de verdad | 🔧 | Unit (Jest real) + Navegador |
| 19 | **Only failed** (toggle): oculta lo que pasó; se recuerda al reabrir | ✅ | Navegador |
| 20 | **Open File**: abre el `.ts` probado (avisa si no existe) | ✅ | Unit + Navegador |
| 21 | **Open Test**: abre el `.spec.ts`. Con una carpeta o varios archivos explica por qué no aplica | ✨ | Unit + Navegador |
| 59 | **Debug** y **Coverage**: repiten la última ejecución en ese modo. Se deshabilitan mientras algo corre | ✨ | Unit + Navegador |

### Lista de resultados

| # | Funcionalidad | Estado | Cómo |
|---|---|---|---|
| 22 | Encabezado de suite: archivo resaltado, carpeta atenuada, "2 failed · 1 passed · 1 skipped · 38 ms" o "failed to run" | ✨ | Navegador |
| 23 | Caso con icono de estado, describes atenuados y duración | ✨ | Navegador |
| 24 | Desplegar fallos con clic o con Enter / Espacio. El primer fallo viene abierto | ✨ | Navegador |
| 25 | Una suite que no corrió muestra su error como "Test suite failed to run" | ✅ | Navegador |
| 26 | Resaltado de `Error:`, claves, strings, números y diff `+` / `-` | ✅ | Navegador |
| 27 | Rutas `archivo:línea:col` como enlaces a esa línea. Las rutas relativas se resuelven desde donde corrió Jest | 🔧 | Unit + Navegador |
| — | En el stack, tu código resaltado y node_modules / Node atenuados | ✨ | Navegador | Se corrigió que `Object.<anonymous>` (tu código) se atenuara |
| 28 | **Full Test Output** plegado, con su número de líneas | ✨ | Navegador |

### Cobertura (componente `coverage`)

| # | Funcionalidad | Estado | Cómo |
|---|---|---|---|
| 60 | Tabla por archivo: Statements, Branches, Functions y Lines, con porcentaje y una barra fina | ✨ | Navegador (cobertura real) |
| 61 | Color por umbral: verde ≥80%, ámbar ≥50%, rojo menor; "—" si no hay nada que medir (por ejemplo, un archivo sin ramas) | ✨ | Navegador |
| 62 | Fila "All files" con los totales cuando hay más de un archivo | ✨ | Navegador |
| 63 | Cada archivo es un enlace que lo abre en el editor (ahí VS Code pinta la cobertura por línea) | ✨ | Navegador |
| 64 | En ancho angosto quedan Statements y Lines, sin desbordar la página | ✨ | Navegador |

### Pie

| # | Funcionalidad | Estado | Cómo |
|---|---|---|---|
| 29 | Resumen: fallidos, pasados, omitidos, tests, suites, snapshots y duración total; con Coverage, "Lines NN%" coloreado por umbral | ✨ | Navegador |
| 30 | Comando equivalente (`npx jest <ruta> -t "<patrón>"`), que funciona en bash y en PowerShell | 🔧 | Unit |
| 31 | **Run in Terminal** lo ejecuta en la carpeta del proyecto donde corrió Jest | ✨ | Unit + Navegador |

### Aspecto

| # | Funcionalidad | Estado | Cómo |
|---|---|---|---|
| 32 | Sigue el tema de VS Code (claro, oscuro, alto contraste) y cambia en vivo | ✅ | Navegador (claro y oscuro) |
| 33 | Usa las fuentes y la escala de texto de VS Code; scrollbars, selección y foco con sus colores | ✨ | Navegador |

### Comunicación con la extensión

| Ruta | Dirección | Qué hace |
|---|---|---|
| `jest/state` | vista → extensión | Pide el estado actual al montarse |
| `jest/state` | extensión → vista | Envía el nuevo estado cada vez que cambia (`idle`, `loading`, `results`, `stopped`, `error`) |
| `jest/run-again` | vista → extensión | Repite la última ejecución; `{ mode: 'debug' | 'coverage' }` la repite en ese modo |
| `jest/stop` | vista → extensión | Detiene Jest |
| `jest/open-file` | vista → extensión | Abre `{ path, line }` |
| `jest/open-source` | vista → extensión | Abre el `.ts` probado |
| `jest/open-test` | vista → extensión | Abre el `.spec.ts` |
| `jest/run-in-terminal` | vista → extensión | Ejecuta el comando actual en la terminal. El comando lo arma la extensión, no la vista |

---

## 3. Librería host `titanWebview.ts`

Archivo: `src/back/titan/titanWebview.ts`. No depende de Jest, así que se puede usar en cualquier extensión.

| # | Funcionalidad | Estado | Cómo |
|---|---|---|---|
| 34 | `createTitanPanel(context, opciones)` crea un WebviewPanel con una app Titan | ✅ | Unit |
| 35 | `registerTitanView(context, id, opciones)` para la barra lateral o el panel inferior | ✅ | Unit |
| 36 | `panel.on(ruta, handler)` atiende `WebService.emit`; lo que retorna (también async) es la respuesta | ✅ | Unit |
| 37 | `panel.emit(ruta, datos)` envía eventos a la vista | ✅ | Unit |
| 38 | Si la vista no ha montado, guarda el último evento de cada ruta y lo entrega al estar lista | ✅ | Unit |
| 39 | "Mini Genesis": lee `containers/<c>/<m>/<v>/` con html, css, js e i18n | ✅ | Unit |
| 40 | Rechaza nombres de vista que intenten salir de `containers/` (`../`) | ✅ | Unit |
| 41 | HTML con CSP y nonce; el JSON de arranque escapa `<` para no poder cerrar el `<script>` | ✅ | Unit |
| 42 | En modo desarrollo recarga la vista al guardar un archivo, y deja de vigilar al cerrarse | ✅ | Unit |
| 43 | Handler que lanza una excepción o ruta sin handler → la vista recibe `FAILURE` y nunca se queda colgada | ✅ | Unit |
| 44 | Avisa si se registra dos veces la misma ruta | ✅ | Unit |

Ejemplo:

```ts
const panel = createTitanPanel(context, {
  viewType: 'webview-jest-reporter',
  title: 'Jest-R',
  root: 'src/front',
  initialView: { container: 'app', module: 'jest', view: 'index' },
});

panel.on('jest/run-again', () => { /* ... */ });
panel.emit('jest/state', { status: 'loading' });
```

---

## 4. Bridge y tema (lado webview)

| # | Funcionalidad | Archivo | Estado | Cómo |
|---|---|---|---|---|
| 45 | Configura Titan para VS Code y arranca la vista inicial | `src/front/js/titan-vscode-bridge.js` | ✅ | Navegador |
| 46 | `Titan.vscode.getState()` / `setState()` guardan estado que sobrevive a cerrar el panel | `src/front/js/titan-vscode-bridge.js` | ✅ | Navegador |
| 47 | Mapea los tokens de Titan a `--vscode-*`; el rojo de **texto** usa `errorForeground` (contraste en tema claro) | `src/front/css/vscode-theme.css` | 🔧 | Navegador |

---

## 5. Core de Titan v3 (lo agregado)

Archivo: `titan-framework-3.0.0.js`. El original está en `titan-demo/js/` y la copia en `src/front/js/` es idéntica (verificado byte a byte).

| # | Funcionalidad | Estado | Cómo |
|---|---|---|---|
| 48 | `Titan.config({ host })` permite servir los recursos desde otra URI | ✅ | Navegador |
| 49 | `Titan.config({ transport })` reemplaza el render y las llamadas a PHP | ✅ | Navegador |
| 50 | `WebService.emit(ruta, datos, { loading, abortSignal })` siempre resuelve con `StatusResult`; con abort rechaza `{ aborted: true }` | ✅ | Navegador |
| 51 | `WebService.on` / `off`: la suscripción se da de baja sola al destruir la vista | ✅ | Navegador (5 suscripciones → 0) |
| 52 | `WebService.post` con transporte configurado falla con un mensaje que indica usar `emit` | ✅ | Navegador |
| 53 | Sin `transport`, `emit` explica que hace falta configurarlo; el resto funciona igual que antes | ✅ | Navegador |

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

## Pruebas

```bash
npm test        # compila, lint y 64 pruebas unitarias (Jest real sobre test/unit/fixtures/project)
```

| Archivo | Cubre |
|---|---|
| `test/unit/discovery.test.js` | 3 |
| `test/unit/activation.test.js` | 1, 2, 4, 5, 6, 7, comandos registrados, Git |
| `test/unit/jestResults.test.js` | Patrón `-t`, búsqueda de Jest (monorepo), mensajes, línea del fallo, diff |
| `test/unit/runner.test.js` | 8–11, carpeta, 17, 18, 20, 27, 31 (con Jest real) |
| `test/unit/titanWebview.test.js` | 34–44 |
| `test/unit/profiles.test.js` | 54–59: perfiles registrados, Coverage con Jest real (API de VS Code, detalle por línea, sin carpeta `coverage/` en el proyecto), Debug con Jest real (configuración, enlace a la ejecución, resultados vía `--outputFile`, Stop) y lector de Istanbul |

La configuración vive en `test/unit/jest.config.js` y no en la raíz a propósito: las pruebas lanzan Jest desde la raíz del repo, y ese Jest interno debe usar la configuración por defecto.

---

## Pendientes

| Tema | Detalle |
|---|---|
| Probar en VS Code (F5) | Todo está verificado fuera de VS Code; falta una pasada manual dentro del editor. En especial Debug (el depurador real de VS Code) y el resaltado de cobertura en el editor |
| `findAndOpenMethod` sin uso | La función para ir del test al método que prueba existe en `testRunner.ts`, pero ninguna parte de la UI la llama |
| `it.each` con `%s` | El árbol muestra el título con `%s`; Jest reporta cada caso con su valor, así que esos casos no se marcan en el panel Testing (sí aparecen en el panel de resultados) |
| CSP con `'unsafe-eval'` | Necesario porque Titan ejecuta el JS de las vistas con `new Function`. Todo el código sale de la carpeta de la extensión |
| Copia del framework | Si cambia el core en `titan-demo`, hay que volver a copiarlo a `src/front/js/` |
