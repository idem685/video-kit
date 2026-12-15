# GUÍA OPERATIVA — video-kit

Fuente de verdad técnica y operativa del kit. Todo lo que sigue describe el comportamiento **real** de `kit/` y `package.json`. Si algo no coincide con el código, manda el código: verificá en `kit/`, informá la discrepancia y no inventes funcionalidades.

Contrato obligatorio para agentes: `AGENTS.md`. Audio especializado: `docs/SOUND_WORKFLOW.md`. Presentación y quickstart: `README.md`.

## Índice

1. [Arquitectura y capacidades](#1-arquitectura-y-capacidades)
2. [Proyecto: estructura, configuración y escena](#2-proyecto-estructura-configuración-y-escena)
3. [Etapas de producción](#3-etapas-de-producción)
4. [Referencia de comandos](#4-referencia-de-comandos)
5. [Flujo de trabajo paso a paso](#5-flujo-de-trabajo-paso-a-paso)
6. [Aprobaciones y gates](#6-aprobaciones-y-gates)
7. [Render, caché, hashes, telemetría y determinismo](#7-render-caché-hashes-telemetría-y-determinismo)
8. [Elements: contenido compartido](#8-elements-contenido-compartido)
9. [Audio](#9-audio)
10. [Encode, QC y exportación](#10-encode-qc-y-exportación)
11. [Estado técnico y recuperación de contexto](#11-estado-técnico-y-recuperación-de-contexto)
12. [Reglas editoriales y lint](#12-reglas-editoriales-y-lint)
13. [Limitaciones conocidas y errores frecuentes](#13-limitaciones-conocidas-y-errores-frecuentes)
14. [Tests y verificación](#14-tests-y-verificación)
15. [Preflight (diagnóstico de solo lectura)](#15-preflight-diagnóstico-de-solo-lectura)
16. [Estado consolidado (`status.js`) y entrega verificada](#16-estado-consolidado-statusjs-y-entrega-verificada)
17. [Reglas operativas para producciones](#17-reglas-operativas-para-producciones)

---

## 1. Arquitectura y capacidades

video-kit es un pipeline de render de escenas HTML con Chromium headless (Puppeteer), FFmpeg/FFprobe y Node.js. No es un framework de componentes ni un CMS: cada proyecto tiene su propia escena (HTML/CSS/JS) y el kit aporta captura determinista, caché, gates de aprobación, encode, audio, QC y lint.

| Módulo (`kit/`) | Responsabilidad |
|---|---|
| `project.js` | Carga `project.json`/timeline; fingerprints; `computeHashes()` (`visual_hash`, `config_hash`, `render_key`); búsqueda de navegador/FFmpeg/FFprobe; telemetría `runs.jsonl`. |
| `elements.js` | Registro `elements`: validación, rutas de imagen, resolución de subtítulos, huella para `visual_hash`, bootstrap/hidratación compartida (`window.__ELEMENTS__`, `[data-el]`). |
| `approval.js` | Lógica de gates y perfiles: inspección de contact/frames/artefactos, `.approval.json` (v2), registro de encodes, invalidación, resolución de perfiles. |
| `approve.js` | CLI para registrar/verificar/revocar aprobaciones humanas (`--stage contact|draft`). |
| `render.js` | Captura frames con Chromium en perfiles `draft`/`master`/`explore`; caché incremental; inyecta datos de escena; aplica gates; telemetría. |
| `contact.js` | Perfil `contact`: selección `--frames` / `approval_frames` / automática (`approval_frames: "auto"`) con `--max-plans`; capturas puras + hoja HTML etiquetada en Chromium + `.contact_manifest.json`; staging seguro. |
| `contact-plans.js` | Librería pura de selección de planos (`cli`/`config`/`auto`/`default`) con puntos estables, eventos internos, deduplicación, separación mínima y cap estratificado. |
| `encode.js` | Codifica frames a MP4 con FFmpeg; valida manifiesto/cobertura/dimensiones; aplica gates; registra artefacto en `.encodes.json`; usa `output-profile.js`. |
| `output-profile.js` | Perfil técnico compartido encode/QC (`h264`, `yuv420p`, BT.709, AAC 48 kHz estéreo). |
| `mux-audio.js` | Re-multiplexa audio sobre un MP4 existente con `-c:v copy`; exige draft vigente con la misma mezcla; registra `operation: "mux"` y soporta `--replace` seguro con respaldo/restauración. |
| `qc.js` | QC rápido (`ffprobe` + MD5/SHA1/bytes) con perfil de video/audio, `encode_match`, `validation_status`, `--loudness`/`--remeasure`/`--decode`; `--strict` de lote. |
| `preflight.js` | Diagnóstico de solo lectura: inventario `assets/`/`candidates/`, placeholders, refs estáticas, audio delegado, `assets-manifest.json`; JSON o resumen. |
| `status.js` | Estado consolidado de solo lectura: contacto/draft/master, frames, encodes, QC, audio, runs, delivery y `next_allowed`. |
| `timeline.js` | Validación pura y conservadora de `timeline.json` (capas secuenciales/paralelas, rangos, refs, cues). |
| `audio-analysis.js` | Análisis de audio de solo lectura: probe, loudness/true peak, silencios, segmentos aproximados y conversiones seg→frames. |
| `audio.js` | Genera `audio/SOUND_MANIFEST.md` desde `audio/audio-manifest.json`; `--strict` valida flujo completo de diseño sonoro; `--soundboard` opcional. |
| `check-determinism.js` | Compara el estado de frames (secuencial vs orden aleatorio) sin capturas PNG. |
| `lint-scenes.js` | Lint editorial + validación de `elements` y subtítulos; bloqueante con exit 1. |
| `scaffold.js` | Crea proyecto nuevo desde `components/scene-starter` con `project.json`, `PROJECT.md`, `audio-manifest.json`, `candidates/` y carpetas; `approval_frames: "auto"`. |
| `doctor.js` | Verifica Node ≥20, Edge/Chrome, FFmpeg/FFprobe y `puppeteer-core`. |

Dependencia única: `puppeteer-core` (package manager oficial: `pnpm`; ver `README.md`).

---

## 2. Proyecto: estructura, configuración y escena

### 2.1 Estructura creada por `scaffold.js`

```
projects/<slug>/
  project.json
  PROJECT.md
  scene/                     copia de components/scene-starter (index.html)
  candidates/                recursos candidatos en evaluación (fuera de assets/ y de visual_hash)
  assets/capturas/  assets/media/  assets/logos/
  assets/brand/  assets/fonts/  assets/textures/          (solo con --brand)
  audio/sources/  audio/candidates/  audio/selected/  audio/mixes/  audio/licenses/
  audio/base/music/  audio/base/sfx/  audio/base/licenses/   (solo con --brand)
  audio/audio-manifest.json  {project, fps, entries: [], mixes: []}
  renders/frames/  previews/  entrega/  qc/
```

- La preproducción se documenta con `docs/PRODUCTION_BRIEF_TEMPLATE.md` (guion hablado, textos visuales aprobados, mapa de assets, storyboard y dirección de arte).
- **Candidatos vs. assets:** los recursos en evaluación viven en `candidates/` (raíz del proyecto, fuera de `assets/`); no participan del render ni de `visual_hash`. En `assets/` van solo los recursos definitivos/asignados. Todo archivo dentro de `assets/` participa de `visual_hash` (incluidos archivos no referenciados o auxiliares): agregar, quitar o modificar uno invalida frames y aprobaciones. Pasá un recurso de `candidates/` a `assets/` solo cuando esté aprobado/seleccionado.
- **Biblioteca de marca (`--brand`):** `assets/brands/<nombre>/` es una biblioteca compartida del repo. `scaffold.js --brand <nombre>` copia `brand/` → `assets/brand/`, `fonts/` → `assets/fonts/`, `textures/` → `assets/textures/` y `audio_base/` → `audio/base/` como archivos reales. La marca `lo-que-dicen` incluye isotipo, tipografías OFL, textura editorial y base de música/SFX Mixkit con respaldos de licencia, documentada en `brand_manifest.json`. No copia fotos, locuciones ni mezclas finales de una producción.
- El scaffold **no** crea `audio/SOUND_MANIFEST.md` (lo genera `kit/audio.js`) ni `audio/README.md`.
- `audio/locution_cues.json` es opcional: lo genera `kit/audio-cues.js` para analizar pausas de locución; ningún proyecto existente lo necesita para funcionar.
- `renders/` está ignorado por git (`.gitignore`: `projects/*/renders/`, `projects/*/assets/media/*`, `node_modules/`, binarios de `tools/`).
- Las escenas pueden agregar carpetas propias dentro de `assets/` (por ejemplo `photos/`, `fonts/`, `textures/`, `brand/`); el kit no las exige ni las crea.
- Archivos generados por el motor dentro de `renders/`: manifiestos, frames, `.approval.json`, `.encodes.json`, sidecars `.encode.json`, `runs.jsonl`, `qc/qc_*.json`, `previews/plans/*`, `previews/qc/contact_sheet.png`. No se editan a mano.

### 2.2 `project.json`

| Clave | Default / tipo | Uso |
|---|---|---|
| `name` | string | Nombre del proyecto; se usa en salidas por defecto y reportes. |
| `title` | string | Título; el starter lo usa como fallback si no hay `elements.main_title`. |
| `width`, `height` | 1080, 1920 | Resolución nativa / viewport. `--aspect 16x9` en scaffold usa 1920×1080. |
| `fps` | 30 | FPS del proyecto y del MP4. |
| `duration_sec` | 10 (o `timeline.duration_sec`) | Duración esperada (usada por QC y validaciones). |
| `total_frames` | `round(duration*fps)` (o `timeline.total_frames`) | Cantidad de frames de la timeline. |
| `accent` | `#E11D2E` | Color de acento; el starter lo aplica como `--accent`. |
| `scene` | `scene/index.html` | Ruta de la escena (relativa al proyecto). |
| `timeline` | `null` | Ruta a `timeline.json` o `null`. El kit lo lee, resuelve `{el}` y lo inyecta como `window.__TIMELINE__`. |
| `elements` | opcional | Registro de textos/imágenes compartidos (ver §8). |
| `content` | objeto | `kicker`, `subtitle`, `lines[]`, `closeKicker`, `close`, `disclaimer`: contenido que consume la escena starter. Escenas propias pueden ignorarlo. |
| `approval_frames` | `[{name,frame}]` \| `"auto"` | Planos del contact sheet. `"auto"` (default de proyectos nuevos) usa selección automática si hay timeline; si no, fallback legacy 3 (inicio/medio/cierre). `[]` equivale a ausente. |
| `paths` | `{frames, previews, delivery, qc}` | Directorios de salida bajo el proyecto. |
| `outputs.video` | `renders/entrega/<name>.mp4` | Ruta por defecto del master (encode `master`). |
| `audio.mix` | `''` | Ruta (relativa al proyecto) de la mezcla; si está configurada, se usa en encode y mux. Un archivo inexistente hace fallar encode/mux. |
| `tools.ffmpeg` | opcional | Ruta a FFmpeg relativa al proyecto. |
| `browser.executablePath` | opcional | Fuerza Edge/Chrome. Alternativa: `EDGE_PATH`. |
| `qc` | opcional | Umbrales opcionales (`lufs_target`, `lufs_tolerance`, `true_peak_max`, `duration_tolerance` 0.05, `audio_sync_tolerance` 0.1), `expected` para perfil de video/audio y `expected.enforce` (ver §10.2). Si no se declaran objetivos LUFS/true peak, QC los informa sin inventar cumplimiento. |

`config_hash` es el SHA1 del `project.json` completo. `visual_hash` cubre solo la config visual: todas las claves **excepto** `audio`, `approval_frames`, `paths`, `outputs`, `tools`, `browser` y `elements` (este último se integra aparte, §7).

### 2.3 `timeline.json` (opcional)

El kit solo lo parsea, valida referencias `{ "el": "id" }` en `subtitles[].lines` y lo inyecta. El resto de la estructura la define y consume la escena. Convención real observada en producciones con timeline:

```json
{
  "version": "v1",
  "fps": 30,
  "duration_sec": 46.4667,
  "total_frames": 1394,
  "source_audio": { "file": "audio/sources/narracion.mp3", "duration_sec": 44.67, "codec": "mp3", "sample_rate": 44100, "channels": 1 },
  "mix": { "file": "audio/mixes/mezcla.wav", "duration_sec": 46.4667, "sample_rate": 48000, "channels": 2 },
  "acts":  [{ "id": "act1", "label": "…", "start": 0, "end": 291, "from_sec": 0.0, "to_sec": 9.733 }],
  "shots": [{ "id": "s01", "act": "act1", "label": "…", "start": 0, "end": 98 }],
  "subtitles": [
    { "start": 0, "end": 105, "lines": ["Texto literal", { "el": "subject_name" }] }
  ],
  "cues": [{ "id": "nombre", "frame": 292, "sec": 9.733 }]
}
```

- Tiempos en **frames enteros**; `start` inclusivo, `end` exclusivo (convención de las escenas: `frame >= start && frame < end`).
- `details` como `source_audio`/`mix`/`acts`/`shots`/`cues` no son validados por el kit: son convención de escena.
- Un proyecto sin `timeline.json` recibe `window.__TIMELINE__ = null`.
- Para subtítulos referenciados, ver §8.4.

### 2.4 Contrato de escena

La escena es HTML/CSS/JS libre. Debe exponer:

```js
window.renderFrame = function (n) { /* dibuja el frame n (0-based) de forma determinista */ };
window.__ready = true;   // cuando la escena está inicializada (fonts/layout)
```

El kit, antes de capturar o evaluar, hace en este orden:

1. Inyecta antes de cargar la página: `window.__PROJECT__` (config tal cual), `window.__TIMELINE__` (copia con subtítulos resueltos) y `window.__ELEMENTS__` (src de imágenes como URL `file://`), más el bootstrap de elements (`window.__applyElements()`, `window.__elementsReady`).
2. `page.goto(scene, { waitUntil: 'networkidle0' })`.
3. Llama `window.__applyElements()` y espera hidratación de `[data-el]` + carga/decode de imágenes.
4. Espera `window.__ready === true` (timeout 30 s) y `document.fonts.ready`.
5. Recién entonces ejecuta `renderFrame(n)` y captura/evalúa.

Notas para escenas:

- No uses `fetch` ni servidor: todo va por archivos locales e inyección.
- `vmin` funciona igual en 9:16 y 16:9; la starter setea `document.documentElement.dataset.aspect = '16x9' | '9x16'` y variables `--accent`, `--safe-top/bottom/x`.
- Si la escena se abre suelta en un navegador (sin kit), `window.__PROJECT__`/`__ELEMENTS__` no existen: usá fallbacks (la starter lo hace con `cfg.title`).
- Si la escena lee contenido de `[data-el]` durante su inicialización, llamá `window.__applyElements()` antes de leer o esperá `window.__elementsReady` (la promesa resuelve `{ok, error?}`).
- Para `check-determinism.js`, si usás canvas/WebGL exponé `window.__frameState()` devolviendo el estado relevante; si no, se hashea `#stage` o `body`.
- `window.__PLACEHOLDER__` no existe; no hay más variables inyectadas.

---

## 3. Etapas de producción

| Etapa | Artefacto / comando | Qué se puede hacer | Qué está prohibido |
|---|---|---|---|
| 0. Proyecto | `scaffold.js` | Crear estructura, editar escena/config, assets, audio. | Renderizar master sin gates. |
| 1. Exploración (opcional) | `render --profile explore` | Frames sueltos a escala reducida, pruebas de recursos/movimiento. | Habilitar etapas: no requiere gate y sus frames no se encodean como draft/master. |
| 2. Contact sheet / styleframes | `contact.js` → mostrar → OK humano → `approve --stage contact` | Dirección de arte estática sobre la escena final con assets definitivos: composición, encuadre, jerarquía, tipografía, paleta, imágenes, texturas, gráfica. Documentar intención de movimiento por plano en `PROJECT.md`. | Implementar animaciones complejas, transiciones o movimientos antes de aprobar; empezar el draft sin aprobación de contact; usar maquetas descartables. |
| 3. Draft completo | `render --profile draft` + `encode --profile draft` → mostrar video (métricas de mezcla reportadas) → OK humano → `approve --stage draft` | Implementar movimientos, animaciones, transiciones y timing **sobre las composiciones aprobadas**; mezcla de audio definida en `audio.mix`. | Cambiar sustancialmente la composición aprobada sin volver a presentarla; renderizar master sin draft aprobado; aprobar sin mostrar el MP4. |
| 4. Master | `render --profile master` + `encode --profile master` (+ mux si aplica) + `qc.js` rápido | Render nativo PNG, encode final, QC rápido, entrega. | Renderizar antes de que el draft esté aprobado; cambiar la dirección aprobada; usar `qc --strict` en pieza individual. |

**Se aprueba composición en la etapa 2, no coreografía.** Si un movimiento obliga a cambiar la composición durante la etapa 3, hay que volver a presentar el cambio (la aprobación de contact caduca sola al cambiar `visual_hash`).

**Sobre el orden de aprobación y el audio:** la mezcla que irá al master debe estar definida en `project.json → audio.mix` **antes de aprobar el draft**, porque la aprobación de draft fija el SHA1 de la mezcla. Si cambiás la mezcla después, el draft caduca: re-encodeá el draft (los frames se reutilizan por caché), mostralo y aprobalo de nuevo. El `mux-audio.js` posterior exige que la mezcla coincida con la del draft aprobado.

---

## 4. Referencia de comandos

Todos los scripts se invocan con `node kit/<script>.js ...`. Reglas generales de rutas:

- `--project` se resuelve contra el directorio actual (usá `projects/<slug>` o ruta absoluta; `lint-scenes.js` además acepta el slug suelto).
- Las rutas de los flags de archivo de los scripts de proyecto (`--video`, `--audio`, `--out`, `--frames`, `--video` de qc/mux) se resuelven relativas al **directorio del proyecto** salvo que sean absolutas.
- `scaffold.js --out` se resuelve relativo a la raíz del kit si no es absoluta.

### `kit/scaffold.js`

```
node kit/scaffold.js <slug> [--aspect 9x16|16x9] [--width N] [--height N] [--fps N]
                     [--duration <seg>] [--title "..."] [--accent "#RRGGBB"]
                     [--brand <nombre>] [--force] [--out <dir>]
# también: node kit/scaffold.js --project <slug> ...
```

- Defaults: `aspect 9x16` (1080×1920), `fps 30`, `duration 10`, `title` derivado del slug, `accent #E11D2E`, `out projects` (relativo a la raíz del kit si no es absoluto).
- Crea `project.json` (incluye `elements.main_title` con el título en mayúsculas), `PROJECT.md` (plantilla creativa), `audio/audio-manifest.json`, carpetas y copia `components/scene-starter` a `scene/`.
- `--project <slug>` es un alias del slug posicional (misma semántica).
- `--brand <nombre>` copia la biblioteca `assets/brands/<nombre>/` como archivos reales: `brand/` → `assets/brand/`, `fonts/` → `assets/fonts/`, `textures/` → `assets/textures/`, `audio_base/` → `audio/base/`. La marca debe existir; si no, exit 1 con mensaje claro. Sin `--brand` el scaffold no toca estas carpetas.
- `--force`: sobrescribe `project.json`, `PROJECT.md`, `scene/` y, si se usa `--brand`, los archivos de la biblioteca de marca. No borra `renders/` ni `audio/`.
- Exit 1 si falta slug, la marca no existe, el proyecto existe sin `--force`.

### `kit/doctor.js`

```
node kit/doctor.js
```

Verifica Node ≥20, Edge/Chrome, FFmpeg, FFprobe y `puppeteer-core`. Exit 1 si falta algo. No usa `--project`.

### `kit/lint-scenes.js`

```
node kit/lint-scenes.js                    # escaneo global: components/ + projects/*/project.json
node kit/lint-scenes.js --project <slug|ruta>
```

- Valida reglas editoriales en HTML de escenas (`components/` y `projects/`), textos de `project.json` (`title`, `content.*`, `elements.*.value`) y valida `elements`/`timeline`/`data-el` de cada proyecto (§12).
- Exit 1 si hay errores; avisos (`AVISO`) no bloquean (p. ej. element declarado no usado).

### `kit/contact.js` (perfil `contact`)

```
node kit/contact.js --project projects/<slug> [--frames 0,240,600] [--max-plans 12] [--scale 0.5] [--out <dir>]
```

- **Precedencia de planos:** `--frames` (lista manual, precedencia absoluta) > `project.json → approval_frames` array no vacío > automático si `timeline.json` tiene `shots`/`acts`/`subtitles` > fallback legacy 3 (`0`, medio, último). `approval_frames: "auto"` (default en proyectos nuevos) o `[]` habilita el modo automático; `[]` equivale a ausente.
- **Selección automática (`source: "auto"`, `selector_version: "auto-1"`):** propone puntos técnicos estables (midpoint interior de cada segmento base; eventos de cambio de subtítulo y cues en el punto interior posterior al evento, nunca el frame exacto; descarta eventos sin interior; deduplica y exige separación mínima `max(1, round(fps*0.35))`; bases tienen prioridad sobre eventos). Es una propuesta técnica de revisión, **no** reemplaza el criterio editorial humano; `--frames` permite sobrescribir antes de aprobar. El fallback sin timeline usa `selector_version: "default-1"`.
- **Tope de planos:** `--max-plans` > `project.json → contact.max_plans` > 12; debe ser entero 1..24 (valor inválido = error explícito, sin corrección silenciosa). Si los candidatos superan el tope se aplica muestreo estratificado determinista preservando primero y último (cuando el tope permite ambos); con tope 1 se elige un único candidato base representativo. Se emite warning informativo.
- Escala: default 0.5; se limita a 0.1–0.5 (nunca supera 0.5). Capturas individuales PNG puras (sin rótulos).
- Salida (default `renders/previews/plans/`): `plan_01_<name>.png`, …, `plan_contact_sheet.png` (grilla HTML de 3 columnas ~1150 px renderizada en Chromium, con etiqueta debajo de cada imagen: `#NN · frame NNNN · mm:ss.mmm · name/shot/act · reason`) y `.contact_manifest.json`. Si usás `--out` distinto del default, `approve.js` no encuentra el manifiesto (busca en `renders/previews/plans/`): usalo solo para previews sueltas.
- **Staging seguro:** capturas y hoja se generan en un directorio temporal; los artefactos/manifiesto anteriores no se reemplazan hasta completar toda la generación. Ante fallo se conservan los anteriores y se limpian solo los temporales.
- La selección efectiva queda registrada en `.contact_manifest.json`: `frames_identity`, `selection_source: "cli"|"config"|"auto"|"default"`, `config_frames_identity`, `selector_version`/`max_auto_plans` cuando aplica y en `plans[]` `reason`/`shot_id`/`act_id`/`label`. En `auto`/`default`, `approve.js` recomputa la selección con la versión y el tope registrados (`stale_plans` si no coincide o si la versión es desconocida); con `--frames` se conserva la lógica de selección manual y `approval_frames`.
- No requiere aprobaciones. Exit 1 si la escena no existe, `--max-plans` es inválido o falla captura/hoja.

### `kit/approve.js`

```
node kit/approve.js --project projects/<slug> --stage contact|draft [--check] [--revoke] [--note "..."]

# Para draft, opcional: --frames <dir de frames draft>
```

- `--stage contact`: exige `.contact_manifest.json` vigente (visual_hash/render_key/planos/hoja actuales); registra aprobación en `renders/.approval.json`.
- `--stage draft`: exige aprobación de contact vigente + frames draft completos y vigentes + MP4 draft encodado y registrado en `.encodes.json` con SHA1 coincidente + audio actual coincidente. Registra contenido + artefacto revisado.
- `--check`: no escribe; exit 0 si la aprobación existe y sigue vigente (imprime registro); exit 1 con el motivo si falta o caducó.
- `--revoke`: elimina la aprobación de esa etapa (exit 1 si no existía).
- `--note`: texto libre guardado en el registro.
- `--frames`: fuerza el directorio de frames draft a usar (si hay más de un `renders/frames/draft_*`).
- No existe `--force`. Exit 1 ante cualquier fallo.

### `kit/render.js`

```
node kit/render.js --project projects/<slug> [--profile draft|master|explore]
                   [--draft] [--scale 0.5] [--format png|jpeg] [--quality 95]
                   [--from N] [--to N] [--workers 1] [--cache false] [--out <dir>]
```

| Flag | Default | Notas |
|---|---|---|
| `--profile draft` | — | Exige `scale < 1`; escribe fuera de `renders/frames`; requiere aprobación de contact. |
| `--profile master` | — | Exige `scale 1`, `--format png` y directorio nativo `renders/frames`; requiere aprobación de draft. |
| `--profile explore` | — | Exige `scale < 1`; sin gate; salida `renders/frames/explore_<W>x<H>/`. Sus manifiestos no se encodean. |
| `--draft` | — | Alias: equivale a `--profile draft --scale 0.5` (sin `--profile`). |
| `--scale` | 1 (0.5 si `--draft`/`draft`/`explore`) | Se limita a 0.1–1. |
| `--format` | `png` | `jpeg` o `jpg` (se normaliza a `jpeg`). |
| `--quality` | 95 | Solo afecta a jpeg. |
| `--from` / `--to` | 0 / `total_frames` | Rango `[from, to)`. |
| `--workers` | 1 | Páginas en paralelo; no cambia píxeles. |
| `--cache false` | cache activa | Ignora manifiesto existente para reutilizar frames. |
| `--out` | según perfil | Draft no puede escribir en `renders/frames`; master no puede escribir fuera de `renders/frames`. |

Inferencia sin `--profile`: `scale < 1` → `draft`; `scale 1` + `format png` + salida `renders/frames` → `master`; cualquier otra combinación (p. ej. `scale 1 --format jpeg`) aborta con “Perfil ambiguo”.

Salidas: `renders/frames/` (master), `renders/frames/draft_<W>x<H>/` (draft), `renders/frames/explore_<W>x<H>/` (explore). Escribe/actualiza `.render_manifest.json` en cada frame confirmado. Gate antes de crear directorios y antes de lanzar Chromium. Exit 1 en error/bloqueo; 130/143 si se interrumpe por SIGINT/SIGTERM.

### `kit/encode.js`

```
node kit/encode.js --project projects/<slug> [--profile draft|master] [--frames <dir>]
                   [--ext png|jpg] [--audio <ruta>] [--crf 18] [--preset medium]
                   [--bitrate 192k] [--out <archivo.mp4>]
```

- Perfil: explícito o inferido del manifiesto de frames (`draft` si scale < 1 y directorio no nativo; `master` si scale 1 y directorio nativo `renders/frames`; manifiestos con `profile` manda). Perfiles mezclados o ambiguos abortan.
- Directorio de frames: `--frames` si se indica; si no: `--profile draft` → el `renders/frames/draft_*` más reciente con perfil draft; `--profile master` → `renders/frames`; sin perfil → `renders/frames` si tiene manifiesto, si no el draft más reciente.
- Salida por defecto: master → `project.json → outputs.video`; draft → `renders/entrega/<name>_draft_<W>x<H>.mp4`. El draft nunca puede escribir la ruta del master.
- Gates: encode draft exige contact vigente; encode master exige draft vigente (contenido visual, frames, mezcla y MP4 revisado actuales). Los parámetros de compresión del master son libres.
- Valida manifiesto (`visual_hash`/`render_key` actuales), `--ext` contra formato del manifiesto, cobertura completa `0..total_frames-1`, tamaño > 0 y dimensiones de cabecera acordes.
- Audio: `--audio` o `project.config.audio.mix` si existe; si está configurada y no existe → exit 1; sin mezcla → video mudo. El audio efectivamente resuelto se valida en el gate: en master debe coincidir con la mezcla aprobada del draft (un `--audio` distinto bloquea). Audio AAC 192k / 48 kHz / estéreo. Video H.264 `libx264`, `yuv420p`, BT.709, `+faststart`.
- Registra el artefacto en `renders/entrega/.encodes.json` y `<salida>.encode.json` (perfil, frames, audio, parámetros, SHA1/bytes/dimensiones/duración).
- Exit 1 sin invocar FFmpeg ante cualquier validación/gate; exit ≠0 si FFmpeg falla (p. ej. MP4 abierto en reproductor).

### `kit/mux-audio.js`

```
node kit/mux-audio.js --project projects/<slug> [--video <mp4>] [--audio <ruta>] [--bitrate 192k] [--out <mp4>] [--replace]
```

- **Caso especial:** `encode --profile master` ya incorpora la mezcla configurada en `audio.mix`. `mux-audio.js` es solo para re-multiplexar/reemplazar audio sobre un master existente (por ejemplo, un master mudo o una nueva copia sin re-renderizar frames); no es un paso obligatorio del flujo estándar.
- Video por defecto: `outputs.video`; audio por defecto: `audio.mix`. Sin `--replace`, salida por defecto: `<video>_audio.mp4` (`--out` no puede ser igual al video de entrada); se advierte si la salida no coincide con `outputs.video` y se imprime el comando `qc.js --loudness` siguiente.
- Gate: exige draft vigente con la misma mezcla (SHA1) — si cambió el audio, bloquea.
- Usa `-c:v copy`, audio AAC (bitrate configurable, 48 kHz, `-shortest`, `+faststart`). No abre navegador ni renderiza frames.
- **Registro obligatorio:** toda salida se registra en `renders/entrega/.encodes.json` y `<salida>.encode.json` con `operation: "mux"`, `source_video`, `source_video_sha1`, `audio`, `visual_hash` de frames/contexto y `artifact{sha1,bytes,width,height,duration_sec}`.
- **`--replace` seguro (Windows incluido):** reemplaza el destino (por defecto el video de entrada / `outputs.video`). Pasos: temporal en el mismo directorio → verificación `ffprobe` (video+audio, duración > 0) + SHA1/bytes → master anterior movido a `<destino>.bak-<pid>-<ts>.mp4` → temporal renombrado al destino → escritura de `.encodes.json` + sidecar → **solo tras registro exitoso** se elimina `.bak`. Si FFmpeg o la verificación fallan se limpia el temporal y el original queda intacto. Si falla el respaldo por bloqueo (`EBUSY`/`EPERM`/`EACCES`) se limpia el temporal y se informa el código. Si falla el rename o el registro se intenta restaurar el `.bak` y el registro previo, informando explícitamente si la restauración también fallara (p. ej. por bloqueo); no se promete atomicidad mágica.

### `kit/qc.js`

```
node kit/qc.js --project projects/<slug> [--strict] [--video <mp4>] [--contacts true|false]
               [--loudness] [--remeasure] [--decode]
               [--lufs-target <LUFS>] [--lufs-tolerance <LU>] [--true-peak-max <dBTP>]
               [--duration-tolerance 0.05]
```

- **Rápido (default):** una pasada de `ffprobe` + identidad (`md5`, `sha1`, `size_bytes` en una sola lectura). Valida checks básicos (existencia/tamaño, resolución, fps, duración ±tolerancia, pista de audio esperada/legible) y perfil de video/audio: `video_codec`, `pix_fmt`, `color_space`/`color_primaries`/`color_transfer`, `audio_codec`/`sample_rate`/`channels`, CFR aproximado (metadatos `avg_frame_rate`/`r_frame_rate`), sincronía audio/video (tolerancia explícita 0.1 s o `qc.audio_sync_tolerance`) y streams inesperados. Los checks de perfil son **bloqueantes** si el archivo coincide con una entrada de `.encodes.json` (`encode_match.state === "matched"`) o si `project.json → qc.expected.enforce === true`; en legacy/custom no registrados son **warnings** (los checks básicos siguen bloqueantes). Los metadatos de color ausentes en el contenedor se reportan `not_verified` (warning), sin inventar valores.
- **`--loudness`:** agrega/reutiliza `ebur128=peak=true` sobre el audio del MP4 en modo rápido, sin `-count_frames` ni contact sheet. Reutiliza una medición previa de `renders/qc/qc_<archivo>.json` solo si coinciden ruta completa normalizada, `sha1`, `size_bytes`, versión del medidor, parámetros del filtro, versión de FFmpeg e índice de stream de audio, y no se pasó `--remeasure`; nunca reutiliza mediciones de un WAV. `--remeasure` implica `--loudness` e ignora la medición previa.
- **`--decode`:** agrega decodificación completa con `ffmpeg -v error -i <video> -f null -`. Sin el flag queda `not_executed`.
- **Umbrales:** si `lufs_target`/`true_peak_max` se configuran (CLI o `project.json → qc`) se aplican; si no existen, se informan LUFS y true peak medidos sin inventar objetivos ni afirmar cumplimiento.
- **`encode_match`:** `matched` (entrada en `.encodes.json` con misma ruta y SHA1/bytes coincidentes), `identity_mismatch` (misma ruta pero identidad distinta; nunca se degrada a legacy no registrado), `unregistered` (sin entrada; no es discrepancia de identidad).
- **`validation_status` (precedencia):** `failed` (algún control obligatorio falló) > `not_validated` (identidad no verificable/no registrada o discrepancia con el registro) > `partial` (obligatorios OK pero falta medición relevante, p. ej. audio sin `--loudness`) > `validated` (obligatorios aprobados e identidad verificada). Los checks individuales usan `pass|fail|warning|skipped|not_executed|not_applicable|not_verified`.
- **Lote (`--strict`):** agrega `-count_frames` (conteo real de frames), `ebur128` sobre la pista de audio, contact sheet en `renders/previews/qc/contact_sheet.png` (`--contacts false` lo desactiva) y fallas estrictas por frames, duración, umbrales configurados y peak. Sin pista de audio, loudness/peak son no aplicables.
- `--video` permite analizar otro MP4 (por defecto `outputs.video`; ruta relativa al proyecto).
- Campos legacy conservados: `mode`, `strict`, `frames`, `expected_frames`, `duration_sec`, `width`, `height`, `fps`, `video_codec`, `audio`, `audio_expected`, `loudness_lufs`, `loudness_measured`, `true_peak_dbfs`, `lufs_target`, `lufs_tolerance`, `true_peak_max_dbfs`, `size_bytes`, `bitrate_bps`, `md5`, `fast_failures`, `strict_failures`, `warnings`. Campos nuevos: `schema_version: 2`, `validation_status`, `sha1`, `identity`, `identity_verified`, `encode_match`, `expected`, `measurements.loudness` (status `measured|reused|omitted|failed|not_applicable`), `checks`, `blocking_failures`, `decode_checked`, `decode_ok`, `cfr_approximate`, `audio_sync_delta_sec`, `audio_sync_tolerance_sec`.
- **`--strict` está prohibido en piezas individuales** (regla operativa): solo lotes de más de 2 videos en una misma ejecución. En piezas individuales el QC final es `node kit/qc.js --project ... --loudness`.
- `qc.js` **no** ejecuta `blackdetect`, `freezedetect`, `volumedetect` ni determinismo.

### `kit/status.js` (solo lectura)

```
node kit/status.js --project projects/<slug> [--json] [--no-hash]
```

- Consolida en un comando: tipo (`A|B|C|new`), etapa, `contact` (incluye `selection_source` y versión/tope), `draft`, cobertura de frames draft/master, encodes verificados por SHA1 (`--no-hash` → `not_verified`), último QC vigente y `validation_status`, `audio.mix`, últimas corridas de `runs.jsonl` (tolera líneas corruptas), `delivery` y `next_allowed`.
- **Solo lectura estricta:** no escribe archivos/manifiestos/logs, no llama `startRun`, no ejecuta render/encode/qc/lint ni corrige estados. Exit 0 si pudo analizar (aunque haya bloqueos/pendientes); exit 1 si faltan argumentos o `project.json` es inexistente/inválido (diagnóstico por stderr; con `--json` no emite reporte en esos errores de carga).
- **Estados:** `approved | not_approved | pending | invalid | stale | incomplete | not_verifiable | missing`. Nunca infiere aprobación desde `PROJECT.md`, MP4 sueltos, frames o `runs.jsonl`; reutiliza `approval.js` para todos los gates. El detalle de `delivery.verified` y `next_allowed` está en §16.

### `kit/check-determinism.js`

```
node kit/check-determinism.js --project projects/<slug> [--samples N] [--from N] [--to N] [--seed 12345]
```

- Ejecuta dos pasadas (secuencial y orden aleatorio con semilla) y compara hashes del estado por frame (`window.__frameState()` o `outerHTML` de `#stage`/`body`). No escribe imágenes. Usa los mismos datos/hidratación de escena que render/contact.
- `--samples` limita la cantidad de frames muestreados (p. ej. 120). Exit 1 si hay mismatches. Opt-in: no forma parte del flujo por defecto.

### `kit/audio.js`

```
node kit/audio.js --project projects/<slug> [--strict] [--soundboard]
```

- Lee `audio/audio-manifest.json` (o, si no existe, el legado `audio/soundboard.json`), inspecciona archivos con `ffprobe` y mide loudness/true peak de cada mezcla con `ebur128`. Genera `audio/SOUND_MANIFEST.md`.
- `--strict`: exit 1 si hay cualquier pendiente/aviso (reglas exactas en `docs/SOUND_WORKFLOW.md` §7). Pensado para el flujo completo de diseño sonoro.
- `--soundboard`: genera `audio/soundboard-data.js` (solo si el usuario lo pide).
- No falla sin `--strict`: informa pendientes y genera el manifiesto igual.

### `kit/audio-cues.js`

```
node kit/audio-cues.js --project <slug|projects/<slug>> [--input <ruta>]
                       [--offset-sec 1.0] [--closing-sec 1.5]
                       [--noise -38dB] [--min-silence 0.10] [--major-threshold 0.25]
```

- Primer paso del análisis de locución, antes de redactar `timeline.json`. No modifica el audio ni `timeline.json`: escribe `audio/locution_cues.json` (JSON con 2 espacios).
- `--project`: acepta `<slug>` o `projects/<slug>`. Lee `fps` de `project.json` (fallback `30` si no existe o no está definido).
- `--input`: opcional, ruta relativa al proyecto (o absoluta). Si se omite, autodetecta el único archivo de `audio/sources/` con extensión `.mp3`, `.wav`, `.m4a`, `.aac`, `.ogg` o `.flac`; con 0 o más de 1 archivo sale con exit 1 y mensaje claro.
- Obtiene duración, sample rate y canales con `ffprobe`; ejecuta una pasada de `ffmpeg silencedetect=noise=<noise>:d=<min-silence>` y parsea `silence_start`, `silence_end` y `silence_duration`.
- Calcula `leading_silence_sec`, `trailing_silence_sec`, `speech_start_sec`, `speech_end_sec`, `effective_speech_sec`, `voice_start_video_sec`/`voice_start_frame`, `recommended_total_sec`/`recommended_total_frames`, y listas `speech_regions`, `major_pauses` (duración ≥ `major_threshold`) y `minor_pauses` (entre `min_silence` y `major_threshold`).
- Los tiempos de fuente se mapean al video sumando `offset_sec`. Cada pausa interna incluye `source_mid_sec`, `video_cut_sec` y `video_cut_frame` (punto medio del silencio desplazado por el offset). Son referencias técnicas para revisión editorial, no cortes automáticos.
- Exit 1 ante proyecto inexistente, audio fuente faltante/ambiguo, parámetros inválidos o fallo de `ffprobe`/`ffmpeg`.

### `pnpm` scripts (`package.json`)

| Script | Equivale a |
|---|---|
| `pnpm new` | `node kit/scaffold.js` |
| `pnpm render` | `node kit/render.js` |
| `pnpm contact` | `node kit/contact.js` |
| `pnpm approve` | `node kit/approve.js` |
| `pnpm encode` | `node kit/encode.js` |
| `pnpm encode:draft` / `pnpm encode:master` | `node kit/encode.js --profile draft` / `--profile master` |
| `pnpm render:draft` | `node kit/render.js --profile draft --format jpeg` |
| `pnpm render:full` | `node kit/render.js --profile master` |
| `pnpm qc` / `pnpm qc:strict` | `node kit/qc.js` / `node kit/qc.js --strict` |
| `pnpm audio` / `pnpm mux` | `node kit/audio.js` / `node kit/mux-audio.js` |
| `pnpm lint` | `node kit/lint-scenes.js` |
| `pnpm doctor` | `node kit/doctor.js` |
| `pnpm check:determinism` | `node kit/check-determinism.js` |
| `pnpm test` | `node --test` (corre `tests/`) |

Los flags extra se agregan después del script (`pnpm render --project projects/<slug> --profile draft`).

---

## 5. Flujo de trabajo paso a paso

```powershell
# 0. Crear proyecto
node kit/scaffold.js mi-video --duration 20 --title "Título real"
# con marca compartida: node kit/scaffold.js mi-video --brand lo-que-dicen
# (horizontal: --aspect 16x9; otro tamaño: --width/--height; --out para pruebas temporales)

# 1. Editar escena, assets, project.json/PROJECT.md/elements; audio según SOUND_WORKFLOW
node kit/preflight.js --project projects/mi-video   # diagnóstico de solo lectura (opcional/recomendado)
node kit/lint-scenes.js --project mi-video          # bloqueante

# 2. Etapa 2 — styleframes/contact sheet (auto si approval_frames="auto" y hay timeline; --frames manual)
node kit/contact.js --project projects/mi-video
# → mostrar plan_contact_sheet.png al usuario y pedir aprobación explícita. DETENERSE.
node kit/approve.js --project projects/mi-video --stage contact   # solo tras el OK

# 3. Etapa 3 — draft completo
node kit/render.js --project projects/mi-video --profile draft --format jpeg
node kit/encode.js --project projects/mi-video --profile draft --ext jpg
# → mostrar el MP4 draft (y la medición de loudness/peak de la mezcla) y pedir aprobación explícita. DETENERSE.
node kit/approve.js --project projects/mi-video --stage draft     # solo tras el OK

# 4. Etapa 4 — master (encode master ya incluye audio.mix si está configurado)
node kit/render.js --project projects/mi-video --profile master
node kit/encode.js --project projects/mi-video --profile master --ext png
node kit/qc.js --project projects/mi-video --loudness   # QC individual con identidad + loudness
node kit/status.js --project projects/mi-video --json   # estado consolidado y delivery.verified
```

- Al iniciar cada sesión: `git status --short` y `node kit/status.js --project projects/mi-video --json` (solo lectura) reemplazan la reconstrucción manual de manifiestos/encodes/QC/runs.
- Si el usuario pide cambios en cualquier etapa: aplicalos, regenerá el artefacto de esa etapa y pedí nueva aprobación. Las aprobaciones caducan solas (§6).
- `encode --profile master` ya incorpora la mezcla configurada en `project.json → audio.mix`. `mux-audio.js` es solo un caso especial para re-multiplexar audio aprobado sobre un master existente (p. ej. master mudo o nueva copia) y exige draft vigente con la misma mezcla; no forma parte de la secuencia estándar.
- `qc.js` valida contra la resolución nativa del proyecto (`width`×`height`): úsalo sobre el MP4 final. Un draft 540×960 produce una falla de resolución esperada; para el draft, la verificación la hacen `encode.js` + `approve --stage draft` y, si necesitás métricas, `ffprobe`/`ffmpeg ebur128` manuales (§10.3).
- `encode --profile master` ya incluye `audio.mix`; `mux-audio.js` es solo caso especial. Si hay que reemplazar el master, usar `mux-audio.js --replace` (respaldo/verificación/restauración) y luego re-ejecutar `qc.js --loudness`.
- Si cambiás solo la mezcla de audio: no re-renderices frames; re-encodeá el draft y pedí nueva aprobación.
- Si cambia cualquier contenido visual (escena, assets, config visual, timeline o elements), cambia `visual_hash` y se invalida toda la caché de frames del perfil: hay que renderizar el perfil completo (`render --profile master` o `draft`) antes de encodear. `--from/--to` sirve para reanudar o completar un render del mismo estado visual (por ejemplo, tras una interrupción), no para aplicar cambios visuales parciales; el encode siempre valida cobertura completa del manifiesto.

---

## 6. Aprobaciones y gates

### 6.1 Registro

Archivo `renders/.approval.json`, versión **2**. Las aprobaciones son independientes por etapa; aprobar draft no borra contact. Las aprobaciones caducadas **no se borran solas**: quedan como registro histórico y `approve.js --check` las informa caducadas con el motivo; `--revoke` las elimina. Registros v1 se ignoran.

```json
{
  "version": 2,
  "project": "mi-video",
  "approvals": {
    "contact": {
      "stage": "contact", "approved_at": "ISO-8601", "profile": "contact", "note": null,
      "visual_hash": "…", "render_key": "…",
      "artifact": {
        "kind": "contact_sheet", "path": "renders/previews/plans/plan_contact_sheet.png",
        "sha1": "…", "bytes": 0, "plans_count": 14,
        "plans": [{ "file": "plan_01_x.png", "frame": 40, "sha1": "…" }],
        "frames_identity": "…", "fingerprint": "…"
      }
    },
    "draft": {
      "stage": "draft", "approved_at": "ISO-8601", "profile": "draft", "note": null,
      "content": {
        "visual_hash": "…", "fps": 30, "duration_sec": 20,
        "frames": { "render_key": "…", "list_hash": "…", "count": 600, "format": "jpeg", "quality": 95, "scale": 0.5, "width": 540, "height": 960, "fps": 30 },
        "audio": { "rel": "audio/mixes/final.wav", "sha1": "…", "bytes": 0 }
      },
      "content_hash": "…",
      "reviewed_artifact": {
        "kind": "video", "path": "renders/entrega/mi-video_draft_540x960.mp4",
        "sha1": "…", "bytes": 0,
        "encode": { "vcodec": "libx264", "crf": "18", "preset": "medium", "pix_fmt": "yuv420p", "fps": 30, "audio_codec": "aac", "audio_bitrate": "192k", "audio_rate": 48000, "audio_channels": 2, "shortest": true }
      }
    }
  }
}
```

Registro contact: identifica la hoja + planos + `approval_frames` + parámetros de captura. Registro draft: `content` + `content_hash` es el **contenido audiovisual aprobado** (visual, identidad de frames, mezcla, fps/duración); `reviewed_artifact` es el **MP4 concreto revisado** (SHA1/bytes/path) y sus parámetros de encode, que son informativos.

### 6.2 Qué exige cada operación

| Operación | Requisito vigente |
|---|---|
| `render --profile draft` / `encode --profile draft` | Aprobación `contact` vigente. |
| `render --profile master` | Aprobaciones `contact` y `draft` vigentes. |
| `encode --profile master` | Contact + draft vigentes; contenido (visual, frames draft, mezcla) coincide con lo aprobado, incluida la mezcla resuelta para el encode (con o sin `--audio`); frames master actuales (validados contra el proyecto). |
| `mux-audio.js` | Draft vigente con la **misma mezcla** (SHA1) que se va a muxear. |
| `render --profile explore` / `contact.js` / `check-determinism.js` / `lint-scenes.js` / `qc.js` | Sin aprobaciones. |

No hay `--force` ni bypass. Un gate bloqueado explica qué falta o qué cambió.

### 6.3 Qué invalida una aprobación

| Cambio | contact | draft | Frames en caché |
|---|---|---|---|
| `scene/`, `assets/`, config visual de `project.json`, `timeline.json` | caduca | caduca | se invalidan |
| `elements` (texto, `src`, `alt` o contenido de imagen) | caduca | caduca | se invalidan |
| `audio.mix` o contenido del archivo de mezcla | no afecta | caduca | **se conservan** |
| Re-encode del draft (cambia el MP4 revisado) | no afecta | caduca | se conservan |
| Editar/borrar el MP4 draft o el contact sheet/planos | — | caduca (draft) / caduca (contact) | — |
| Cambiar `--crf`/`--preset`/`--bitrate` del **master** | no afecta | no afecta | no afecta |
| Re-render de master (mismo contenido) | no afecta | no afecta | reutiliza por caché |
| Cambiar `approval_frames` | contact: regenerar hoja (el manifiesto de contact queda desactualizado) | no afecta por sí solo | no afecta |
| Cambiar `paths`, `outputs`, `tools`, `browser` | no afecta visual_hash | no afecta | puede cambiar `renderer_id` si cambia el navegador |

Verificación sin escribir: `node kit/approve.js --project projects/<slug> --stage contact --check` y `--stage draft --check`.

### 6.4 Alcance real de los gates

- `approve.js` valida existencia y vigencia del registro y de los artefactos; **no puede autenticar una decisión humana**. Que se haya esperado la confirmación explícita del usuario sobre el artefacto mostrado es responsabilidad operativa del agente.
- La integridad de frames es por manifiesto (`render_key` + lista completa de nombres): **no hay hash criptográfico por imagen**. Un frame reemplazado a mano conservando el manifiesto no se detecta.
- `contact.js` guarda sha1 de cada plano y de la hoja; el draft guarda sha1 del MP4 revisado. `approval.js` recalcula hashes al verificar.
- Aprobar contact exige que la hoja y el `.contact_manifest.json` actuales existan y correspondan al estado visual actual.
- Aprobar draft exige que exista el MP4 draft encodado para los frames y la mezcla actuales (registro en `.encodes.json` + SHA1 coincidente).

---

## 7. Render, caché, hashes, telemetría y determinismo

### 7.1 Hashes (`kit/project.js computeHashes`)

- **`visual_hash`** = SHA1 de: fingerprint de `scene/` + fingerprint de `assets/` + `visualConfig(project.json)` + `timeline` (JSON) + `elements=<fingerprint>` si el proyecto declara elements no vacío. El fingerprint de `assets/` incluye **todos** los archivos dentro de esa carpeta (también no referenciados o auxiliares); por eso los candidatos viven en `candidates/` fuera de `assets/` (§2.1).
  - `visualConfig`: todas las claves de `project.json` ordenadas **excepto** `audio`, `approval_frames`, `paths`, `outputs`, `tools`, `browser`, `elements`.
  - Fingerprint de directorio: archivos ordenados por ruta relativa normalizada; archivos < 5 MB → SHA1 del contenido; ≥ 5 MB → `meta:<size>:<mtimeMs>`.
  - `elements` fingerprint: JSON canónico por id (texto: `value`; imagen: `src` normalizado, `alt`, contenido del archivo con la misma regla <5 MB / ≥5 MB). Proyectos sin `elements` (o `{}`) no agregan término: su `visual_hash` es idéntico al histórico.
- **`config_hash`** = SHA1 del `project.json` completo (incluye audio, paths, tools, etc.).
- **`render_key`** = SHA1 de `visual_hash` + `scale` + `dsf` + `format` + `quality` + `viewport` (width×height del proyecto) + `output` (width×height de salida) + `fps` + `renderer_id`.
  - `renderer_id` = versión de `puppeteer-core` + argumentos de lanzamiento + basename/tamaño/mtime del navegador resuelto. Un update de navegador o de puppeteer cambia `render_key` (invalida caché y aprobaciones que dependan de frames).

### 7.2 Manifiestos

`.render_manifest.json` dentro de cada directorio de frames:

```json
{
  "visual_hash": "…", "config_hash": "…", "render_key": "…", "profile": "draft",
  "renderer_id": "…", "format": "jpeg", "quality": 95,
  "width": 1080, "height": 1920, "output_width": 540, "output_height": 960,
  "scale": 0.5, "fps": 30, "frames": ["f_00000.jpg", "…"]
}
```

- `.contact_manifest.json` (en `renders/previews/plans/`): `version`, `profile: "contact"`, `visual_hash`, `render_key`, `scale`, `layout`, `output_width/height`, `frames_identity`, `selection_source` (`cli|config|auto|default`), `config_frames_identity`, `selector_version`/`max_auto_plans` cuando aplica, `selection_warnings`, `plans[{name,frame,file,sha1,reason?,shot_id?,act_id?,label?}]`, `sheet{file,sha1,bytes}`.
- `.encodes.json` (en `renders/entrega/`): `{ version: 1, entries: [{ profile, out, operation?, source_video?, source_video_sha1?, frames_dir, frames_render_key, frames_list_hash, visual_hash, audio, encode, artifact{sha1,bytes,width,height,duration_sec}, created_at }] }`. Cada MP4 encodado o muxeado tiene además sidecar `<salida>.encode.json` con la misma entrada; las entradas de mux usan `operation: "mux"` y `profile: "master"`.

### 7.3 Caché

- Un frame se reutiliza solo si está en `frames[]` del manifiesto, el archivo existe con tamaño > 0 y el manifiesto coincide en `render_key` (y `visual_hash`). Si el manifiesto es incompatible, se reconstruye la caché (no se reutiliza nada).
- El progreso se persiste frame a frame: captura a temporal + rename + manifiesto con escritura atómica. Una interrupción (SIGINT/SIGTERM o incluso corte forzado) conserva los frames confirmados; la corrida siguiente renderiza solo los faltantes.
- Cambiar audio, `approval_frames`, `paths`, `outputs`, `tools` (salvo que cambie el navegador resuelto) o `profile` no cambia `render_key`. Cambiar cualquier cosa visual o `elements` sí.
- `--cache false` ignora el manifiesto (re-renderiza el rango).

### 7.4 Telemetría

Cada corrida de `render`, `contact`, `check-determinism`, `encode` y `qc` agrega una línea JSON a `renders/runs.jsonl` (el `blocked` de gates también se registra con `status: "blocked"`). `preflight.js` y `status.js` son de solo lectura y **no** agregan líneas:

`ts, run_id, script, status (ok|error|interrupted|blocked), exit_code, error, visual_hash, config_hash, render_key, frames_total, frames_cached, frames_rendered, workers, scale, format, wall_ms, browser_launch_ms, page_ready_ms, eval_ms_median, screenshot_ms_median, encode_fps, qc_passes`

Ubicación real: `projects/<slug>/renders/runs.jsonl` (la escribe `kit/project.js → startRun` en `<project.dir>/renders/runs.jsonl`, incluso si `project.json → paths` cambia otras salidas). Cada línea es un JSON independiente.

Para decidir `--workers`: leé las últimas corridas de `render` con el mismo `render_key`/escala/formato (por ejemplo `Get-Content projects/<slug>/renders/runs.jsonl -Tail 20` o parseando las líneas JSON), descartá corridas bloqueadas/error/interrumpidas y compará medianas de 3 corridas comparables. Mirá `wall_ms`, `frames_rendered`, `frames_cached`, `eval_ms_median`, `screenshot_ms_median`, `browser_launch_ms` y `page_ready_ms`; usá `wall_ms` por frame renderizado (no por frame total) y no compares corridas con distinta cantidad de frames en caché, escena u output. Si `--workers 2` no mejora la mediana con evidencia, dejá el default 1. No cambies el default del motor por una sola muestra.

### 7.5 Determinismo

`check-determinism.js` compara dos pasadas (secuencial y aleatoria) del estado por frame. No usa capturas. Si la escena expone `window.__frameState()`, hashea ese valor (string o JSON); si no, `#stage` o `body` (`outerHTML`). Opt-in: solo a pedido o ante sospecha concreta.

---

## 8. Elements: contenido compartido

`project.json → elements` centraliza textos e imágenes reutilizados. No es un sistema de componentes ni de estilos: aporta **contenido**; la composición sigue en HTML/CSS/JS de cada escena.

### 8.1 Declaración

```json
"elements": {
  "main_title":   { "type": "text",  "value": "VOCES QUE DESBORDAN" },
  "subject_name": { "type": "text",  "value": "Nombre Apellido" },
  "case_photo":   { "type": "image", "src": "assets/foto-caso.png", "alt": "Fotografía del caso" }
}
```

- `text`: `value` string no vacío. `image`: `src` string relativo a la **raíz del proyecto** (nunca `../assets/...`, URLs absolutas ni rutas con `/` inicial o unidad), `alt` string opcional. No hay otros tipos.
- IDs: `^[a-z][a-z0-9_]*$` (minúsculas, dígitos, `_`, empiezan con letra), semánticos y estables.
- `elements` es opcional; `{}` equivale a no tener elements (no altera hashes).

### 8.2 Uso en la escena (`data-el`)

```html
<h1 class="title" data-el="main_title"></h1>
<span class="byline" data-el="subject_name"></span>
<img class="photo photo--left" data-el="case_photo" style="object-position: 60% 20%">
<img class="photo photo--right" data-el="case_photo" style="object-position: 30% 80%">
```

- Múltiples apariciones del mismo id permitidas.
- La hidratación asigna `textContent` (nunca `innerHTML`) para `text` y `src`/`alt` para `image`. No modifica clases, estilos, atributos ni animaciones: cada aparición conserva su composición (recorte, posición, escala, rotación, máscaras, filtros, opacidad, timing).
- Para `text`, el nodo debe ser de solo texto (sin hijos HTML) y no un elemento vacío/reemplazado (`img`, `input`, `br`, `hr`, `video`, `audio`, `source`, `canvas`, `svg`, `picture`, `track`, `embed`, `object`, `iframe`, `textarea`, `select`). Para `image`, el nodo debe ser `<img>`.
- Errores en tiempo de ejecución (id inexistente, tipo incompatible, contenedor con hijos, imagen que no carga) abortan la captura con `[elements] …` antes de generar frames.

### 8.3 Hidratación y disponibilidad

- `render.js`, `contact.js` y `check-determinism.js` usan la misma implementación (`kit/elements.js`): validan el registro/rutas/subtítulos **antes de lanzar el navegador**, inyectan `window.__PROJECT__`, `window.__TIMELINE__` y `window.__ELEMENTS__` (imágenes como URL `file://`), y tras `goto` ejecutan `window.__applyElements()` esperando imágenes antes de `__ready`/captura.
- El bootstrap hidrata también en `DOMContentLoaded` y expone:
  - `window.__applyElements()` → `Promise<{ ok: boolean, error?: string }>` (idempotente).
  - `window.__elementsReady` → última promesa de `__applyElements()`.
- Si la escena se abre fuera del kit, `window.__ELEMENTS__` no existe: usá fallback (la starter cae a `cfg.title`). Si la escena necesita el contenido durante su inicialización, llamá `window.__applyElements()` antes de leer el DOM.
- `window.__ELEMENTS__` contiene `{ type: "text", value }` o `{ type: "image", src: "file:///…", alt? }` para cada id.

### 8.4 Subtítulos referenciados (`timeline.json`)

```json
"subtitles": [
  { "start": 312, "end": 397, "lines": [{ "el": "subject_name" }, "era jefe administrativo"] },
  { "start": 397, "end": 442, "lines": ["de treinta años,"] }
]
```

- Cada línea de `lines` puede ser un string literal o un objeto `{ "el": "<id>" }` (única clave) que debe existir y ser de tipo `text`.
- `start`, `end`, orden y cantidad de líneas no se tocan; el archivo `timeline.json` no se modifica. El kit inyecta a la escena una copia de `__TIMELINE__` con las líneas ya resueltas como strings, por lo que las escenas existentes que esperan strings siguen funcionando.
- El kit no valida el resto de la estructura de la timeline.

### 8.5 Validación (`lint-scenes.js`)

Además del lint editorial, valida en cada proyecto:

- `elements`: objeto, IDs válidos, tipo `text|image`, `value` string no vacío, `src` string, `alt` string si existe, rutas relativas a la raíz que existan y no escapen del proyecto.
- `data-el` en la escena: id existente; `image` solo en `<img>`; `text` en nodos de texto sin hijos HTML; detecta incompatibilidades con número de línea.
- Referencias `{ "el": … }` en subtítulos: existencia y tipo `text`.
- Elementos declarados pero no usados (ni en escena/JS/CSS ni en timeline) → `AVISO`, no error.
- La detección de hijos HTML en lint es por regex; la verificación autoritativa es la del DOM durante la hidratación.

### 8.6 Caché, hashes y limitaciones

- Cambiar un texto, `src`, `alt` o el contenido del archivo de imagen cambia `visual_hash` y `render_key` → se regeneran todos los frames y caducan contact y draft. No hay renderizado parcial por dependencias.
- `alt` también forma parte de la huella (cambiarlo invalida caché aunque no cambie píxeles).
- Limitaciones: solo `text` e `image`; sin interpolación/plantillas en subtítulos; imágenes ≥ 5 MB por tamaño+mtime; la hidratación de `data-el` ocurre en `DOMContentLoaded` o al llamar `__applyElements()`.

---

## 9. Audio

El flujo completo de diseño sonoro (identidad, muestras reales con licencia, 8–25 recursos, 3–5 mezclas, validación `audio.js --strict`) está en **`docs/SOUND_WORKFLOW.md`** y es obligatorio cuando la pieza tiene diseño sonoro.

Puntos de integración con el pipeline de video:

- La mezcla elegida se declara en `project.json`: `"audio": { "mix": "audio/mixes/<archivo>.wav" }`.
- **Antes de aprobar el draft**: la mezcla debe estar elegida y presente en `audio.mix`; `encode --profile draft` incluye el audio y la aprobación de draft fija su SHA1. Cambiar la mezcla después caduca el draft (re-encode draft + nueva aprobación).
- `encode --profile master` incluye el audio configurado en el MP4 final (AAC 192k / 48 kHz estéreo). Si el master ya existe y solo se necesita reemplazar/agregar el audio aprobado, `mux-audio.js` lo hace con `-c:v copy`, registra `operation: "mux"` y soporta `--replace` seguro (respaldo/verificación/restauración); exige draft vigente con la misma mezcla y luego hay que repetir `qc.js --loudness`.
- Si `audio.mix` está configurado pero el archivo no existe, `encode.js` y `mux-audio.js` fallan. Sin `audio.mix` el video sale mudo.
- `audio.js --strict` valida el **flujo completo de diseño sonoro** (reglas en SOUND_WORKFLOW §7). Para piezas que solo usan locución provista y no requieren diseño sonoro existe el **procedimiento simplificado** (SOUND_WORKFLOW §11): exime de las reglas de cantidad de muestras/mezclas pero mantiene controles técnicos de locución, mezcla y exportación; las mediciones de mezcla las registra `audio.js` y las del MP4 final `qc.js --loudness`.
- El QC individual usa `node kit/qc.js --project projects/<slug> --loudness` (mide/reutiliza loudness y true peak del MP4 final); `qc --strict` sigue siendo solo para lotes. `ffmpeg ebur128` manual queda como fallback (§10.3).

---

## 10. Encode, QC y exportación

### 10.1 Encode

Ver referencia en §4 (`kit/encode.js`). Reglas clave:

- Valida antes de invocar FFmpeg: manifiesto actual, perfil, cobertura completa de frames, tamaño > 0, dimensiones de cabecera acordes, extensión pedida = formato del manifiesto.
- Gates: draft exige contact vigente; master exige draft vigente. El master puede usar `--crf`, `--preset`, `--bitrate` distintos a los del draft sin nueva aprobación (la compresión no es parte del contenido aprobado).
- Registra cada MP4 en `.encodes.json` + sidecar. Re-encodear el draft cambia su SHA1 → el draft aprobado caduca hasta nueva aprobación.
- Si el MP4 destino está abierto en un reproductor, FFmpeg falla por permiso: cerrarlo o usar otro `--out`.

### 10.2 QC de video

| | Rápido (`node kit/qc.js`) + `--loudness` | Lote (`--strict` / `pnpm qc:strict`) |
|---|---|---|
| Uso | **Toda pieza individual** (MP4 final a resolución nativa del proyecto) | **Solo lotes de más de 2 videos** en una misma ejecución |
| Pasadas | 1 `ffprobe` + identidad (MD5/SHA1/bytes en una lectura); `--loudness` agrega `ebur128` (o lo reutiliza) sin contar frames ni hoja | `ffprobe -count_frames` + `ebur128` (si hay audio) + contact sheet |
| Valida | estructura básica + perfil video/audio (codec, pix_fmt, color, AAC/SR/canales, CFR aprox., sync, streams), `encode_match` y `validation_status` | lo anterior + frames reales vs `total_frames`, umbrales de loudness/peak configurados |
| Loudness / true peak | Con `--loudness`: mide el audio del MP4; reutiliza medición previa válida por ruta/SHA1/bytes/versión/parámetros/FFmpeg; `--remeasure` fuerza; umbrales solo si configurados | Sí, sobre la pista de audio del MP4 |
| Contact sheet | No (salvo `--contacts true`) | Sí (`renders/previews/qc/contact_sheet.png`), salvo `--contacts false` |
| Exit | 1 si falla un control obligatorio (básico, perfil bloqueante, decode/loudness solicitados) | 1 si falla cualquier validación bloqueante |
| Reporte | `renders/qc/qc_<archivo>.json` (`schema_version: 2`, `mode: "fast"`) | mismo path (`mode: "strict"`) |

La resolución esperada por `qc.js` es siempre `project.json → width × height` (nativa): un draft 540×960 o un video de otra resolución reporta falla de resolución esperada. `frames` en el modo rápido se toma de metadatos (`nb_frames`) si existen; puede ser `null` y no se compara con `total_frames`. No ejecuta `blackdetect`, `freezedetect`, `volumedetect` ni determinismo.

`validation_status` tiene precedencia `failed > not_validated > partial > validated`: solo hay `validated` con todos los controles obligatorios aplicables aprobados e identidad verificada contra `.encodes.json`; con audio sin `--loudness` queda `partial`; sin registro/identidad verificable o con `identity_mismatch` queda `not_validated`. `--no-hash` en `status.js` no reemplaza esta verificación.

### 10.3 Loudness y true peak del MP4 final

En una pieza individual, ejecutá:

```powershell
node kit/qc.js --project projects/<slug> --loudness
```

Mide `ebur128=peak=true` sobre el audio del MP4 final, registra LUFS y true peak en `renders/qc/qc_<archivo>.json` (`measurements.loudness.status: "measured"`) y, en corridas posteriores sobre el mismo archivo, reutiliza la medición (`status: "reused"`, `reused: true`) sin volver a ejecutar `ebur128` si coinciden ruta normalizada completa, SHA1, bytes, versión del medidor, filtro y versión de FFmpeg; `--remeasure` fuerza una medición nueva. Si configurás `project.json → qc` (`lufs_target`, `lufs_tolerance`, `true_peak_max`) se aplican como umbrales; si no los configurás, se informan los valores medidos sin inventar objetivos. Criterio operativo de entrega: ≈ −14 LUFS (rango −15..−13) y true peak ≤ −1.0 dBTP.

**Fallback manual** (solo si `qc.js --loudness` no pudo medir o se requiere comprobación independiente):

```powershell
ffmpeg -hide_banner -i renders/entrega/mi-video.mp4 -af ebur128=peak=true -f null NUL
```

Para mezclas WAV, `node kit/audio.js --project ...` (sin `--strict`) mide cada mezcla registrada en `audio-manifest.json` y escribe los valores en `SOUND_MANIFEST.md`; no hace falta repetir `ffprobe`/`ebur128` sobre la misma mezcla si no cambió.

### 10.4 Entrega

- Video final canónico: `renders/entrega/<slug>.mp4` (o `project.json → outputs.video`).
- Verificación de entrega: `node kit/status.js --project projects/<slug> --json` → `delivery.verified === true` solo si el canónico existe, coincide con `project.outputs.video`, tiene entrada `profile: "master"` (encode o mux) con SHA1/bytes coincidentes en `.encodes.json`, aprobación `draft` vigente con mismo `visual_hash` y reporte QC vigente con `identity.sha1` coincidente y `validation_status: "validated"` (o `"partial"` solo si el proyecto no tiene audio). Otros MP4 en `renders/entrega/` se listan como `alternates` (`draft`, `mux_alternate`, `master_alternate`, `unregistered`).
- Reemplazo seguro del master: `node kit/mux-audio.js --project projects/<slug> --replace` (gate draft con misma mezcla; temporal + `ffprobe` + SHA1/bytes + `.bak` + rename + registro + eliminación de `.bak`; ante fallo restaura/intenta restaurar e informa); después re-ejecutar `qc.js --loudness`. Sin `--replace` la salida `<video>_audio.mp4` se registra como alterno y se advierte que no es el canónico.
- QC: `renders/qc/qc_<archivo>.json`; Previews: `renders/previews/`; Audio: `audio/mixes/`, `audio/audio-manifest.json`, `audio/SOUND_MANIFEST.md`.
- Documento del proyecto: `PROJECT.md` (estado creativo y próximo paso; el estado técnico se consulta con `status.js` y los registros).
- Reportar al usuario: duración, frames, resolución, loudness y true peak (cuando corresponda), tamaño, MD5 y ruta.

---

## 11. Estado técnico y recuperación de contexto

No existe `STATUS.md` (documento manual): el estado técnico se consulta con `node kit/status.js --project projects/<slug> --json` (solo lectura, ver §16) y con los registros persistidos. El estado **creativo** (decisiones, pendientes, próximo paso) vive en `PROJECT.md`. `status.js` consolida gates de `approval.js`, cobertura de frames, encodes verificados por SHA1, QC vigente, `audio.mix`, últimas corridas de `runs.jsonl` y `delivery.verified`; nunca infiere aprobaciones desde `PROJECT.md` ni MP4 sueltos.

### 11.1 Qué se puede verificar y qué no

| Información | Fuente | ¿Verificable por el kit? |
|---|---|---|
| Aprobación contact/draft vigente | `renders/.approval.json` + `node kit/approve.js --project … --stage contact|draft --check` | **Sí**: recalcula hashes y valida artefactos |
| Stage actual según el flujo del kit | resultado de `--check` + manifiestos/encodes | **Sí** (§11.4) |
| Frames renderizados y cobertura | `.render_manifest.json` (`profile`, `render_key`, `frames[]`, escala) | **Parcial**: cobertura se valida completo con `encode.js`; `approve --check` valida identidad |
| Frames pendientes | `total_frames` vs manifiesto | **Sí** (comparar `frames.length`/cobertura) |
| MP4 encodados por el kit | `renders/entrega/.encodes.json` (+ sidecar) | **Sí**: SHA1/bytes/perfil/audio/parámetros |
| QC ejecutado | `renders/qc/qc_*.json` / resumen en `runs.jsonl` | **Sí** (existencia y contenido del reporte; no re-ejecuta) |
| Últimas corridas y errores | `renders/runs.jsonl` | **Sí** (registro) |
| Decisiones creativas, brief, aprobaciones históricas no registradas | `PROJECT.md`, documentos locales | **Solo documental**: no prueban aprobación vigente |
| Por qué se decidió algo, ideas descartadas, conversaciones | `PROJECT.md` / historial | **No reconstruible** si no está escrito |
| Master producido con scripts locales fuera del kit | archivos en `renders/` | **Verificable solo como archivo** (ffprobe/MD5); no hay garantía de que corresponda al estado visual actual |

**Regla dura:** una aprobación histórica solo existe si está en `.approval.json` v2 y `--check` da OK. Un comentario en `PROJECT.md`, un `qa-report.md`, un MP4 en `entrega/` o un commit no son aprobación vigente.

### 11.2 Tipos de producción

**A. Compatible con el flujo actual**
Tiene `renders/.approval.json` v2 y/o manifiestos/encodes generados por el kit.

1. `approve.js --check` de contact y draft.
2. Mirar manifiestos: `renders/frames/.render_manifest.json` (master), `renders/frames/draft_*/.render_manifest.json`, `renders/entrega/.encodes.json`, `renders/qc/`, últimas líneas de `runs.jsonl`.
3. Determinar etapa:
   - contact no vigente → etapa 2 (hay que generar/mostrar hoja y aprobar).
   - contact vigente y draft no vigente → etapa 3 (falta draft completo + encode + aprobación).
   - draft vigente → etapa 4 permitida (master) o ya entregado si existe master + encode + QC.
   - Si un `--check` falla, informar el motivo exacto que devuelve el script (qué cambió o qué falta).

**B. Legacy o parcialmente compatible**
Restos de versiones anteriores: `.approval.json` v1 o inexistente, contact sin `.contact_manifest.json`, manifiestos sin `profile`/`render_key`, frames viejos sueltos.

- Bajo el flujo actual **no hay aprobaciones vigentes** (v1 se ignora; sin registro no hay aprobación). No intentes aprobar artefactos viejos: `approve.js` los rechazará si no corresponden al estado actual.
- Los renders existentes se pueden inventariar (manifiestos/dirs/fechas), pero para continuar el flujo hay que regenerar el eslabón que corresponda (normalmente contact → draft → master según §5). Informar el costo (re-render).
- Un master/entrega legacy existente no se re-renderiza ni se re-encodea por iniciativa propia: informar y pedir instrucción.

**C. Producido con scripts personalizados o fuera del flujo estándar**
Sin `.approval.json`, sin `.encodes.json` o con directorios/archivos creados por scripts locales (p. ej. `frames_v3/` sin `.render_manifest.json`), reportes locales (`qa-report.md`), MP4 final en `entrega/` o fuera del kit. Pueden existir restos del kit (un `.contact_manifest.json`, manifiestos viejos sin `profile` o con `visual_hash` desactualizado, reportes de QC sin campo `mode`) o un MP4 entregado: **nada de eso equivale a aprobación vigente**.

- Tratarlo como **caja negra documental**: podés verificar con `ffprobe` o con `node kit/qc.js --project projects/<slug> --video <mp4>` (el QC rápido solo lee el MP4: resolución, fps, duración, pista de audio), y validar `project.json`/escena actuales con `lint-scenes.js`.
- **No hay forma de verificar** con el kit que ese MP4 corresponda a la escena/config actuales ni que existió aprobación humana. No se infiere aprobación ni se declara “aprobado”: se informa como “artefacto existente, no verificado por el flujo de gates; evidencia documental en `PROJECT.md`/reportes locales”.
- No ejecutes gates/renders/encodes sobre esa producción sin instrucción explícita del usuario; si se pide continuar con el flujo actual, el punto de partida será la etapa 2 (contact) y habrá que decidir con el usuario qué hacer con los artefactos legacy (no se borran ni se sobrescriben).

### 11.3 Sesiones concurrentes

Antes de tocar archivos, `git status --short` y revisar mtimes recientes en el proyecto/kit. Si hay cambios sin confirmar que no son tuyos, archivos del motor modificados por otra sesión o una producción que podría estar renderizándose/editándose:

- No sobrescribas, no hagas `reset`/`checkout`/`clean`, no borres temporales ajenos.
- No ejecutes renders/encodes sobre ese proyecto.
- Informá el hallazgo y pedí coordinación al usuario.
- Dos agentes no deben editar simultáneamente el mismo `projects/<slug>/` ni los mismos archivos de `kit/`.

### 11.4 Plantilla de reporte de estado (para el chat)

```
Estado — <slug>
- Tipo: A (flujo actual) | B (legacy/parcial) | C (fuera de flujo/scripts locales) | new
- Verificado (`node kit/status.js --project projects/<slug> --json`): contact <estado>; draft <estado>; frames <n/total>; master <estado>; QC <estado/validation_status>; delivery.verified <true/false>
- Documental (no verificado): <decisiones de PROJECT.md, reportes locales, entregas previas>
- No reconstruible: <lo que falte>
- Próximo paso permitido (`next_allowed`): <operación/comando/requires_human> — Acciones prohibidas: <ej. render master, approve, tocar archivos>
```

---

## 12. Reglas editoriales y lint

Estas reglas son obligatorias y bloqueantes (las verifica `lint-scenes.js`, pero el criterio manda aunque el lint no detecte todo).

### 12.1 Cero metadatos de producción en pantalla

Prohibido renderizar dentro del cuadro información técnica de archivo o render:

- resolución (`1080x1920`, `1920x1080`, `1080 × 1920`);
- aspect ratio (`9:16`, `16:9`, `4:5`);
- frame rate (`30 FPS`, `30fps`);
- duración (`25 S`, `50 s`);
- timecodes de producción (`00:00:00:00`);
- nombres de archivo;
- códigos internos de escena (`SCENE_01`, `E01_P02`, `WIP`, `TEASER / 01`);
- etiquetas genéricas de relleno (`SECCIÓN`, `MÓDULO`, `PIEZA / 01`, `IDEAS / 03`, siglas internas).

Tampoco se permiten barras superiores/inferiores con telemetría, chips técnicos, reglas de progreso con rótulos ni pies de página de producción.

### 12.2 Prohibición de micro-textos decorativos (“ruido de HUD”)

- No usar texto menor a **18–20 px en 1080×1920** solo para rellenar bordes, esquinas o espacios vacíos (el lint marca `px < 18` y `vmin`/`vw` < 1.7).
- Todo texto visible debe cumplir una función narrativa o informativa real y ser legible en un teléfono.
- Si un texto no aporta información, se elimina; no se agrega para “equilibrar”.

### 12.3 Espacio negativo y zonas seguras

- El aire es un recurso de composición.
- En 9:16, márgenes superior e inferior (tapados por la UI de Reels/TikTok) limpios: sin barras, timecodes, rótulos técnicos ni pies de página.
- Ningún elemento narrativo importante dentro de las zonas tapadas.
- La starter usa `--safe-top`, `--safe-bottom`, `--safe-x`: respetarlas o ampliarlas, nunca reducirlas.
- Zonas seguras de referencia en 1080×1920: **220 px arriba, 300 px abajo, 64 px laterales**. Escalar proporcionalmente en otros tamaños.

### 12.4 Excepción única

Solo datos narrativos reales: coordenadas geográficas reales, una fecha histórica real, fuente y/o fecha de una cita periodística. Aun así, legibles (≥ 18–20 px en 1080×1920) y con función informativa, nunca decorativa.

### 12.5 Aplicación y control

- La plantilla `components/scene-starter/index.html` nace limpia: sin top/bottom bar, timecode, resolución, etiqueta de aspecto ni barras de progreso con texto.
- Antes de aprobar una escena: `node kit/lint-scenes.js --project <slug>` (o global `node kit/lint-scenes.js`). Si falla, corregí la escena/`project.json`; no renderices.
- Si el pedido creativo “necesita” un dato en pantalla, preguntá si es narrativo; si no lo es, no va.
- No reemplaces la limpieza por una estética de “interfaz/HUD”.

### 12.6 Alcance real de `lint-scenes.js`

- Escanea HTML de `components/` y de `projects/` (excluye `node_modules`, `renders`, `lib`, `soundboard`, ocultos): detecta por regex en texto visible timecodes, resoluciones, FPS, aspect ratio, códigos de escena (`SCENE_…`, `E01_P02`), etiquetas (`WIP`, `TEASER`, `SECCIÓN`, `MÓDULO`, `PIEZA / 01`, `IDEAS / 03`) y `font-size` chico (`px < 18`; `vmin|vw < 1.7`). Las siglas internas específicas de una producción no están hardcodeadas en el motor: se controlan editorialmente o con reglas propias del proyecto.
- Escanea textos de `project.json` (`title`, `content.*`, `elements.*.value`) con las mismas reglas.
- Valida `elements`, `data-el` y referencias de subtítulos (§8.5) por proyecto.
- Los avisos (`AVISO`) no cambian el exit code; los errores sí (exit 1).

---

## 13. Limitaciones conocidas y errores frecuentes

**Limitaciones**
- Sin hash criptográfico por frame: la identidad es manifiesto (`render_key` + lista). Un frame editado a mano conservando el manifiesto no se detecta.
- Archivos ≥ 5 MB se identifican por tamaño + mtime: una edición que conserve exactamente ambos podría no detectarse.
- Un update de navegador o de `puppeteer-core` cambia `renderer_id` → cambia `render_key` (invalida caché y aprobaciones que dependan de frames; hay que re-renderizar).
- `approve.js` no autentica decisiones humanas; solo valida registros/artefactos.
- `qc.js` no ejecuta `blackdetect`/`freezedetect`/`volumedetect` ni determinismo; sin `--loudness` el QC rápido no mide loudness/true peak. Los metadatos de color ausentes en el contenedor se reportan `not_verified` (warning).
- `--strict` de `qc.js` es solo para lotes; `audio.js --strict` es para el flujo completo de diseño sonoro (las piezas de solo locución usan el procedimiento simplificado de SOUND_WORKFLOW §11).
- `status.js --no-hash` omite SHA1 de artefactos (encode/QC/delivery quedan `not_verified`/no verificados); no reemplaza la verificación real de entrega.
- No hay renderizado parcial por elements: cualquier cambio de contenido invalida todos los frames.
- `elements`: solo `text` e `image`; `text` no admite hijos HTML; `image` solo en `<img>`; sin plantillas/interpolación; hidratación en `DOMContentLoaded` o `__applyElements()`.
- El lint de `data-el` con hijos HTML es por regex; la hidratación en navegador es la verificación autoritativa.
- No hay `STATUS.md` manual: el estado se consulta con `kit/status.js` (solo lectura) y los registros; `status.js` nunca infiere aprobaciones.
- Windows: un MP4 abierto en un reproductor bloquea el encode/mux (usar otro `--out` o cerrarlo).
- FFmpeg/FFprobe: se buscan en orden `project.json tools.ffmpeg` → `FFMPEG` → `tools/` del kit → `project/tools` → `project/build/tools` → PATH.

**Errores frecuentes**
- Correr `render --profile draft` antes de aprobar contact, o `encode --profile master` antes de aprobar draft → gate bloqueado.
- Cambiar la mezcla después de aprobar el draft y intentar master/mux → draft caducado; re-encode draft + nueva aprobación.
- Renderizar con `--scale 1 --format jpeg` sin `--profile` → perfil ambiguo.
- Apuntar `audio.mix` a un archivo inexistente → encode/mux fallan.
- Editar `renders/` a mano o borrar manifiestos → el gate/encode no pueden validar; hay que re-renderizar.
- Abrir la escena directo en el navegador y esperar `elements` → no hay bootstrap; usar fallback.
- Usar `--strict` en una pieza individual (prohibido por regla operativa).
- Suponer que un MP4 en `entrega/` implica aprobación.

---

## 14. Tests y verificación

- `pnpm test` ejecuta `node --test` sobre `tests/` (no renderiza escenas; genera fixtures sintéticos con FFmpeg en directorios temporales fuera del repo):
  - `tests/contact-plans.test.js` (9 tests): selección pura `--frames`/config/auto/default, eventos, separación mínima y cap.
  - `tests/contact-auto.test.js` (5 tests): contact automático, hoja etiquetada, gates de selección y staging seguro.
  - `tests/output-profile.test.js` (2 tests): constantes compartidas encode/QC.
  - `tests/qc-modes.test.js` (12 tests): QC rápido vs `--strict`, perfil, `validation_status`, loudness medida/reutilizada, `--decode`, identidad.
  - `tests/elements.test.js` (8 tests): texto compartido, imagen compartida y estilos por aparición, rutas/escape, subtítulos, lint de elements, consistencia contact/render/determinism, caché/hashes, aprobaciones, regresión sin elements.
  - `tests/gates-regression.test.js` (6 tests): gates de draft/master, audio efectivo, selección `--frames` de contact.
  - `tests/timeline.test.js` (8 tests): validación pura de capas, rangos, refs `{el}`, cues y coherencia con el proyecto.
  - `tests/audio-analysis.test.js` (6 tests): conversiones seg→frames, probe, loudness, silencios y análisis aproximado.
  - `tests/preflight.test.js` (18 tests): CLI, inventario, audio delegado, `assets-manifest.json`, solo lectura y errores.
  - `tests/status.test.js` (5 tests): estados de todo el ciclo, legacy, JSON corrupto, `--no-hash`, errores CLI y solo lectura.
  - `tests/mux-delivery.test.js` (5 tests): mux registrado como alterno, `--replace` exitoso/fallo FFmpeg/fallo registro con restauración y `delivery.verified`.
  - `tests/e2e-workflow.test.js` (1 test): flujo integral scaffold → preflight → contact auto → invalidación → draft/master/QC reutilizado → mux replace → status delivery.
  - `tests/scaffold-brand.test.js` (3 tests): copia real de la biblioteca de marca, estructura, error de marca inexistente y compatibilidad sin `--brand`.
  - `tests/audio-cues.test.js` (4 tests): regiones de voz, pausas mayores/menores, `video_cut_frame` con offset, `recommended_total_frames`, error sin audio fuente, ambigüedad sin `--input` y flags CLI/fallback de fps.
  - Total actual: 92 tests.
- `pnpm lint` = `node kit/lint-scenes.js` (global, bloqueante).
- `node kit/doctor.js` verifica el entorno.
- Los tests y el lint no deben ejecutarse sobre producciones reales para probar cambios: usar copias temporales fuera de `projects/` o los fixtures de `tests/`.

---

## 15. Preflight (diagnóstico de solo lectura)

`kit/preflight.js` es un diagnóstico previo/de apoyo que **orquesta y agrega** información sin reparar nada. Delegación: carga de proyecto y binarios en `project.js`; `elements`/data-el/refs `{el}` en `elements.js`; estructura de timeline en `timeline.js`; inspección de audio/silencios en `audio-analysis.js`. El inventario de `assets/` y `candidates/`, referencias estáticas de escena, duplicados, placeholders y `assets-manifest.json` son responsabilidad de preflight.

### Uso y opciones CLI

```powershell
node kit/preflight.js --project projects/<slug> [--json] [--no-audio] [--no-hash]
                      [--silence-db -35] [--silence-min 0.25]
                      [--max-hash-bytes 52428800] [--assets-only]
```

| Flag | Default | Efecto |
|---|---|---|
| `--project` | requerido | Directorio del proyecto con `project.json`. |
| `--json` | `false` | stdout contiene **solo** JSON estructurado (`schema_version: 1`); diagnóstico humano solo si no se usa. |
| `--no-audio` | `false` | Omite `probeAudio`/`analyzeAudioFile`: no mide ni analiza audio, marca `skipped`/`checked: false` (la existencia de `audio.mix` y `source_audio.file` se sigue reportando). |
| `--no-hash` | `false` | No calcula SHA1 de assets; `sha1: null`, `hash_skipped: true`, sin duplicados por hash. |
| `--silence-db` | `-35` | Umbral dB pasado a `silencedetect` para `timeline.source_audio.file`. |
| `--silence-min` | `0.25` | Duración mínima de silencio en segundos para `silencedetect`. |
| `--max-hash-bytes` | `52428800` | Archivos mayores no se hashean (`hash_skipped: true`); se informa en `info`. |
| `--assets-only` | `false` | Diagnóstico rápido de assets/candidates + `assets-manifest.json` + referencias faltantes estáticas; omite placeholders y validaciones de proyecto, `elements`, `timeline` y audio. Conserva el chequeo de existencia de la escena configurada. |

### Códigos de salida y `--json`

- Exit `0`: `summary.blocking === 0` (puede haber warnings, info, pendientes humanos o no verificables).
- Exit `1`: existe al menos un `blocking`, o argumentos inválidos (`--project` faltante, números inválidos), o `project.json` inexistente/JSON inválido.
- **Argumentos o proyecto inválidos:** el diagnóstico va por `stderr`, `stdout` queda vacío y el exit es `1`. Con `--json` **no** se emite un JSON de reporte en esos casos de error de carga/CLI.
- **Proyecto cargado con `--json`:** `stdout` es únicamente el JSON (`schema_version: 1`, `tool: "preflight"`, `generated_at`, `project`, `summary`, `checks`, `assets`, `audio`, `timeline`, `pending_human`, `not_verifiable`), sin texto adicional. Sin `--json`, imprime un resumen humano compacto de 10–25 líneas.

### Severidades

| Campo | Significado |
|---|---|
| `blocking` | Problema que impide dar el proyecto por listo: escena o `audio.mix`/timeline configurados inexistentes, errores de `elements`, `timeline` o refs `{el}`, `audio.mix` con duración distinta del proyecto (±0.05 s) o inspección fallida. |
| `warning` | Requiere atención pero no bloquea: placeholders del starter o `PROJECT.md`, duplicados SHA1, archivos de `assets/` sin referencia estática detectable, `unsupported`, referencias estáticas rotas de escena, `source_audio` faltante o advertencias del análisis de audio, `assets-manifest.json` inválido/inestructurado. |
| `info` | Información no bloqueante (p. ej. timeline ausente, gaps de acts, hashes omitidos por tamaño). |
| `pending_human` | Decisión que requiere una persona: p. ej. ítems de `assets-manifest.json` con `verified !== true`. No afecta el exit code. |
| `not_verifiable` | Declaración explícita de lo que el programa no puede verificar: identidad visual de personas/lugares, derechos/licencias reales y calidad estética/editorial. |

### Inventario de assets

Enumera archivos regulares de `assets/` y `candidates/` (omite ocultos), con `path` relativo al proyecto, `source_root: "assets" | "candidates"`, `kind`, `format`, `bytes`, dimensiones en imágenes PNG/JPEG por cabecera, `sha1` (según `--no-hash`/`--max-hash-bytes`), `referenced_by`, grupos `duplicates` por SHA1, `missing`, `unreferenced` y `unsupported` (cabecera PNG/JPEG inválida o archivo vacío). También detecta placeholders conocidos del starter (`content.lines` y bloques sin completar de `PROJECT.md`) y referencias estáticas locales en HTML/CSS/JS de `scene/`.

**Referencias contempladas para `referenced_by`:** `elements` de tipo image (`src`), `timeline.source_audio.file`/`timeline.mix.file` si apuntan a `assets/`/`candidates/`, y referencias estáticas de escena (`src=`, `href=`, `url(...)` y tokens locales con extensión hacia `assets/`/`candidates/`), resolviendo relativo al proyecto y al archivo de escena.

**Límites del análisis estático (importante):** no puede ver rutas construidas dinámicamente en JS (concatenaciones, variables, `fetch`, imports con alias, URLs calculadas), HTML inyectado en runtime, rutas en atributos `data-*`, nombres sin extensión o con caracteres fuera de la heurística, archivos ocultos ni recursos externos por CDN. Por lo tanto, `assets.unreferenced` significa **“sin referencia estática detectable”**, no “archivo que nunca se usa”. Puede haber falsos positivos de desuso y falsos negativos de referencias rotas; la verificación definitiva es humana/editorial. Los archivos de `candidates/` no se incluyen en `unreferenced` (son candidatos por definición).

### Audio y `assets-manifest.json`

- **`audio.mix`:** solo verifica existencia, `probeAudio` y coincidencia de duración con el proyecto (±0.05 s). **No ejecuta `ebur128` ni mide loudness/true peak de la mezcla**; eso sigue siendo responsabilidad de `kit/audio.js` y de `qc.js` para el MP4 final.
- **`timeline.source_audio.file`:** si existe y no se pasa `--no-audio`, delega en `audio-analysis.js` (`analyzeAudioFile`), conservando warnings, parámetros de silencios (`short` <0.5 s vs. `long` ≥0.5 s) y `voice_segments_approx` con `approximate: true, editorial: false`. Es una referencia técnica aproximada, nunca un corte editorial automático.
- **`assets-manifest.json` (opcional, raíz del proyecto):** si existe se valida de forma tolerante: JSON inválido, `assets` no-array, ítems no objeto y campos con tipo inválido (`id`, `file`, `kind`, `role`, `status`, `source`, `author`, `url`, `license`, `verified`, `appearances`) son `warning` no bloqueantes; `file` inexistente o ruta inválida también son warning. Los ítems usados/asignados (o sin estado candidato/descartado) con `verified !== true` se listan en `pending_human` con su contexto; los candidatos/descartados no referenciados no se marcan pendientes. El manifiesto no verifica derechos reales ni identidad ni inventa datos faltantes.

### Solo lectura: qué garantiza y qué no

- **Garantiza:** no crear ni modificar archivos dentro del proyecto, no generar miniaturas/renders, no escribir manifiestos, logs ni `renders/runs.jsonl`, no modificar `project.json`/`timeline.json`/`elements`, no lanzar Chromium y no ejecutar FFmpeg con salida a archivo. Usa `fs` en modo lectura (`existsSync`, `statSync`, `readdirSync`, `readFileSync`, `openSync(..., 'r')`, `readSync`, `closeSync`) y solo procesos externos de solo lectura vía `audio-analysis.js`: `ffprobe` a stdout y `ffmpeg` con `-f null NUL`/`/dev/null` para `ebur128`/`silencedetect`.
- **No garantiza:** que el proyecto sea correcto editorialmente, que las identidades de personas/lugares sean correctas, que existan permisos de publicación (solo registra lo declarado), que la calidad visual/artística sea adecuada ni que las referencias estáticas representen todo el uso real en runtime. No repara ni corrige problemas: solo informa. No sustituye las aprobaciones humanas, el lint, `audio.js`, `qc.js` ni la revisión visual.

---

## 16. Estado consolidado (`status.js`) y entrega verificada

```powershell
node kit/status.js --project projects/<slug> [--json] [--no-hash]
```

`kit/status.js` es estrictamente de solo lectura: no escribe archivos/manifiestos/logs, no llama `startRun`, no ejecuta render/encode/qc/lint y no corrige estados. Exit `0` si analizó el proyecto (aunque haya bloqueos/pendientes); exit `1` si faltan argumentos o `project.json` no existe/es inválido (diagnóstico por `stderr`, sin JSON en `stdout`).

**Información reportada:** `project {name,type,stage,outputs_video,audio_mix}`; `contact {status,selection_source,selector_version,max_auto_plans,...}`; `draft {status,frames,audio,...}`; `master {status,frames,encode,...}`; `encodes {registry,entries con verified/SHA1/bytes}`; `qc {status,validation_status,current,identity_match,loudness,canonical}`; `audio.mix`; `runs` (últimas corridas válidas de `renders/runs.jsonl`, tolerando líneas corruptas); `delivery`; `blockers`/`blocked`; `allowed`; `next_allowed {operation,command,requires_human,reason}`.

**Vocabulario de estados:** `approved | not_approved | pending | invalid | stale | incomplete | not_verifiable | missing`. Regla dura: nunca se infiere aprobación desde `PROJECT.md`, desde la existencia de un MP4 o frames sueltos, ni desde `runs.jsonl`; solo vale el registro validado por `approval.js`. Nunca un QC se reporta vigente si el SHA1/bytes actuales del MP4 no coinciden con `identity` del reporte.

**Tipos:** `A` (artefactos/registros del flujo actual), `B` (legacy/parcial: v1, manifiestos viejos, frames sueltos), `C` (fuera de flujo/scripts locales) o `new` (sin artefactos en `renders/`).

**`delivery.verified === true` requiere todo:**
1. El master canónico (`project.outputs.video`) existe.
2. Tiene una entrada `profile: "master"` (encode o mux) con `out` coincidente y SHA1/bytes coincidentes en `.encodes.json` (con `--no-hash` esto queda `not_verified` y no se verifica).
3. La aprobación `draft` está vigente y `visual_hash` del master coincide con el `visual_hash` aprobado en draft.
4. Existe un reporte QC vigente para el mismo camino con `identity.sha1` (y bytes si están) coincidente y `validation_status: "validated"` — o `"partial"` solo si el proyecto no tiene audio configurado.

**Alternos en `renders/entrega/`:** todo MP4 que no sea el canónico se lista en `delivery.alternates` con `classification`: `draft` (entrada profile draft), `mux_alternate` (entrada operation mux), `master_alternate` (otra entrada master) o `unregistered` (sin registro). Un alterno nunca cuenta como master entregado.

`next_allowed` indica la próxima operación permitida con comando exacto y `requires_human` (p. ej. `contact.js`/`render.js`/`encode.js`/`qc.js`/`approve.js --stage contact|draft`/`deliver`), reutilizando `approval.js` (`checkStage`, `checkRenderGate`, `checkEncodeGate`, `inspectContact`, `inspectFrames`, `draftContext`, `resolveAudio`).

---

## 17. Reglas operativas para producciones

Complementan §3–§5 y `AGENTS.md` §8. Buscan evitar trabajo repetido sin cambiar gates ni validaciones.

### 17.1 Cronómetro real desde el inicio

- Crear `projects/<slug>/production_metrics.json` al comenzar la producción, antes de leer el brief, analizar assets o ejecutar `preflight`/`doctor`.
- Registrar `started_at` y `ended_at` con timestamps reales (por ejemplo `Get-Date -Format o`) al iniciar y cerrar cada etapa. No reconstruir tiempos con `mtime` ni estimarlos después.
- Estructura mínima:

```json
{
  "project": "<slug>",
  "started_at": "2026-12-14T20:00:00.000-03:00",
  "finished_at": null,
  "stages": [
    {
      "id": "stage_1_reading",
      "name": "Lectura y estado",
      "started_at": "2026-12-14T20:00:00.000-03:00",
      "ended_at": null,
      "status": "in_progress"
    }
  ]
}
```

- `status`: `in_progress | completed | omitted | blocked`. Una etapa omitida no lleva duración inventada; una etapa en curso no se informa como completada.

### 17.2 Política de ejecución de tests

- Si el trabajo se limita a `projects/` y no se modificó `kit/`, dependencias ni `tests/`, **no** ejecutar `pnpm test` completo.
- Ejecutar `pnpm test` cuando se edite `kit/`, dependencias o `tests/`, o cuando el usuario lo pida.

### 17.3 Orden de sincronización de audio

- Como primer paso del análisis de locución, antes de redactar `timeline.json`, ejecutar `node kit/audio-cues.js --project <slug>` (ver §4). Genera `audio/locution_cues.json` con regiones de voz, pausas mayores/menores y frames recomendados.
- La utilidad analiza la pista original con `ffmpeg silencedetect` (internamente). Para depuración manual, el comando equivalente es:

```powershell
ffmpeg -hide_banner -i audio/sources/<locucion> -af silencedetect=noise=-38dB:d=0.10 -f null NUL
```

(En Linux/macOS: `-f null /dev/null`.)

- Usar los silencios detectados como **referencias** de sincronización, no como límites automáticos de frase. Verificar auditivamente las pausas y no cortar una frase por la mera presencia de un silencio breve.
- Documentar comando, umbral, resultados y ajustes (por ejemplo en `timeline.json → sync_notes` y/o `PROJECT.md`).

### 17.4 Pre-revisión visual antes de `contact.js`

- Ejecutar `node kit/lint-scenes.js --project <slug>` y capturas livianas con `node kit/render.js --project <slug> --profile explore --from X --to Y --scale 0.25`.
- Revisar candidatos/estructura de escena antes de generar la hoja oficial. Evitar regenerar `contact.js` para corregir errores básicos detectables por lint, código o previews.
- No afirmar verificación automática de colisiones, overflow o márgenes: en esta tanda no existe una herramienta de layout que lo respalde.

### 17.5 Validación de audio diferida

- Ejecutar `node kit/audio.js --project <slug> --strict` **una sola vez** después de congelar las mezclas WAV y `audio-manifest.json`.
- No re-ejecutarlo tras ediciones menores de documentación; las mediciones deben corresponder a los archivos definitivos. El QC final del MP4 sigue siendo independiente (`qc.js --loudness`).

