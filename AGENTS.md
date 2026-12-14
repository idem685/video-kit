# AGENTS — cómo usar este repo

Este repo es un **kit de producción**, no un video. El usuario no ejecuta comandos: los ejecutás vos. Cada video vive en `projects/<slug>/`.

## Regla de oro

- No modifiques `kit/` salvo que el pedido sea mejorar el motor.
- No cambies la escena de un proyecto existente si el pedido es otro video.
- No reescribas `project.json` de otro proyecto.
- No commitees `renders/`, `node_modules/` ni binarios de `tools/`.

## Criterios Editoriales y Prohibiciones Visuales en Pantalla

Estas reglas son **permanentes y obligatorias** para todo proyecto que parta de este kit. No son sugerencias estéticas: son criterios de entrega. Si una escena las incumple, no se aprueba ni se renderiza.

### 1. Cero metadatos de producción en pantalla

Queda estrictamente prohibido renderizar dentro del cuadro de video información técnica de archivo o render:

- resolución (`1080x1920`, `1920x1080`, `1080 × 1920`);
- aspect ratio (`9:16`, `16:9`, `4:5`);
- frame rate (`30 FPS`, `30fps`);
- duración (`25 S`, `50 s`);
- timecodes de producción (`00:00:00:00`);
- nombres de archivo;
- códigos internos de escena (`SCENE_01`, `E01_P02`, `WIP`, `TEASER / 01`);
- etiquetas genéricas de relleno (`SECCIÓN`, `MÓDULO`, `LQD`, `PIEZA / 01`, `IDEAS / 03`).

Nada de esto puede aparecer como texto visible, ni como parte del diseño, ni “como estilo”. Tampoco se permiten barras superiores o inferiores con telemetría, chips técnicos, reglas de progreso con rótulos ni pies de página de producción.

### 2. Prohibición de micro-textos decorativos ilegibles (“ruido de HUD”)

- No usar texto pequeño (menor a **18–20 px en 1080×1920**) solo para rellenar bordes, esquinas o espacios vacíos.
- Todo texto visible debe cumplir una función narrativa o informativa real para el espectador final y ser legible en la pantalla de un teléfono móvil.
- Si un texto no aporta información, contexto o lectura, se elimina. No se agrega para “equilibrar” la composición.

### 3. Respeto real por el espacio negativo y zonas seguras

- El aire y el espacio vacío son recursos de composición, no errores que haya que llenar con texto chico.
- En formatos verticales (9:16), los márgenes superior e inferior (zonas tapadas por la UI de Reels/TikTok) deben mantenerse limpios: sin barras de telemetría, timecodes, rótulos técnicos ni pies de página.
- Ningún elemento narrativo importante debe quedar dentro de las zonas tapadas por la interfaz de la app.
- La escena starter usa `--safe-top`, `--safe-bottom` y `--safe-x`; respetarlas o ampliarlas, nunca reducirlas para “ganar espacio”.
- Zonas seguras de referencia en 1080×1920: **220 px arriba, 300 px abajo y 64 px laterales**. Escalar proporcionalmente en otros tamaños.

### 4. Excepción única

Solo se permiten datos o etiquetas pequeñas cuando forman parte genuina del contenido narrativo aprobado:

- coordenadas geográficas reales en una escena sobre un lugar;
- una fecha histórica real en un documental;
- la fuente y/o fecha de una cita periodística.

Aun en estos casos, el texto debe ser legible (≥ 18–20 px en 1080×1920) y tener función informativa, nunca decorativa.

### 5. Aplicación y control

- La plantilla `components/scene-starter/index.html` nace limpia: sin top bar, sin bottom bar, sin timecode, sin resolución, sin etiqueta de aspecto, sin barras de progreso con texto.
- Antes de aprobar una escena, ejecutá `node kit/lint-scenes.js --project <slug>` (o el escaneo global `node kit/lint-scenes.js`). Si falla, corregí la escena o el `project.json`; no renderices.
- Si el pedido creativo “necesita” un dato en pantalla, preguntá si es narrativo. Si no lo es, no va.
- No reemplaces la limpieza por una estética de “interfaz/HUD de software”. Un video no es un dashboard.

## REGLAS DE EFICIENCIA — PRODUCCIÓN AUDIOVISUAL CON AGENTES

**Principio general: baja resolución para explorar, alta resolución para aprobar y producir.**

Flujo por instancias, con aprobación humana entre etapas: **exploración → styleframes → preview 540×960 → master 1080×1920**. No saltear etapas ni encadenar renders masivos sin aprobación.

### 1. Resoluciones según etapa

Para formato vertical 9:16 (escalar proporcionalmente en otros ratios):

- **Exploraciones, alternativas visuales, styleframes preliminares, animatics y pruebas de movimiento:** `540 × 960` (escala 0.5x).
- **Contact sheets:** generar siempre a partir de capturas preliminares en `540 × 960`.
- **Imágenes definitivas aprobadas y render de video final:** `1080 × 1920`.
- Queda prohibido renderizar repetidamente PNGs a resolución completa durante etapas de exploración o ajuste visual.

Comandos:

```powershell
# Aprobar composición (planos clave a 0.5x, antes de renderizar todo)
node kit/contact.js --project projects/<slug>

# Solo si hay que validar movimiento complejo: exploración en draft
node kit/render.js --project projects/<slug> --draft --format jpeg

# Recién después de la aprobación: master final
node kit/render.js --project projects/<slug> --format png
```

`--draft` equivale a `--scale 0.5`. El viewport sigue siendo el del proyecto (por ejemplo 1080×1920) con `deviceScaleFactor=0.5`: fuentes, márgenes, saltos de línea y zonas seguras quedan idénticos al final. La salida va a `renders/frames/draft_540x960/`.

### 2. Control estricto de iteraciones visuales

- Hacer **una única pasada estructurada** de autocorrección visual por etapa, corrigiendo solo errores objetivos: legibilidad, alineación, superposición no deseada, contraste y zonas seguras.
- Después de esa revisión, entregar al usuario y detenerse para evaluación humana. No hacer rondas subjetivas por cuenta propia.
- Las fallas técnicas reales, errores de código o pruebas fallidas sí se resuelven antes de entregar.

### 3. Documentación mínima por proyecto (cero burocracia)

- Cada proyecto nuevo mantiene **un solo `PROJECT.md`** (máximo 1 pantalla) con: estructura de tiempos/frames, decisiones visuales clave, tabla corta de fuentes de audio/licencias y ruta del master final.
- `audio/SOUND_MANIFEST.md` es un artefacto generado (registro legal/técnico), no un reporte narrativo. No se duplica a mano.
- Prohibido crear `ART_DIRECTION.md`, `STORYBOARD.md`, `QA_REPORT.md`, `FINAL_QC_REPORT.md`, `AUDIO_DESIGN.md`, `AUDIO_PROPOSALS.md` o similares, salvo que el usuario lo pida explícitamente.
- Las salidas de `ffprobe`, `audio.js --strict` y `qc --strict` se resumen en **4–6 líneas en el chat**; no se redactan informes extra en disco.
- Actualizar `PROJECT.md` en el lugar; no regenerarlo ni crear variantes.
- Para piezas de menos de 60 s aplica siempre. En piezas mayores, ampliar solo si el usuario lo pide.

### 4. Pruebas técnicas eficientes (determinismo sin capturas)

- Separar la validación lógica del renderizado visual.
- **No generar capturas PNG para probar determinismo.**
- El test de determinismo **no es parte del flujo por defecto**: ejecutarlo solo si el usuario lo pide o si hay sospecha concreta de no determinismo. No correr baterías masivas por costumbre.
- Cuando se justifique, validar frames comparando el estado calculado o el hash del DOM/SVG/datos entre una pasada secuencial y otra aleatoria:

```powershell
node kit/check-determinism.js --project projects/<slug> --samples 120
```

- Si la escena usa canvas/WebGL, exponer `window.__frameState()` con el estado relevante. Si no, el script hashea el HTML de `#stage` (o `body`).
- Capturar PNG solo en los frames clave necesarios para evaluar composición.
- Reutilizar cachés y assets ya procesados; no repetir inspecciones ya hechas.
- **Caché e identidad visual:** el render valida `render_key` (visual_hash de `scene/` + `assets/` + config visual + timeline, más scale/formato/viewport/renderer). Cambiar `audio.mix` o `approval_frames` no invalida frames; cambiar un archivo de `assets/` sí. Manifiestos de versiones anteriores no se reutilizan: se reconstruye la caché en la primera corrida. El progreso se persiste frame a frame: interrumpir un render no pierde lo confirmado.
- **Telemetría:** cada corrida de render/contact/check-determinism/encode/qc deja una línea JSON en `renders/runs.jsonl` (tiempos por fase: launch, page ready, evaluate, screenshot, encode fps, pasadas QC). Usala para comparar antes/después con corridas repetidas (mediana de 3), no con una sola muestra.
- **Workers:** el default del kit es `--workers 1` (en el hardware de referencia, Ryzen 7 3700U / 7,4 GB, las páginas paralelas no aceleraron). Podés subirlo por CLI según la escena; el resultado en píxeles no cambia.

## Diseño sonoro y audio

Si el pedido toca sonido —efectos, ambiente, música, locución o mezcla— es **obligatorio** leer y aplicar `docs/SOUND_WORKFLOW.md` completo.

Reglas duras:

- **Frame-exact:** todo cue sale de `timeline.json` o de la configuración temporal del proyecto. Nunca hardcodear segundos a mano.
- **Identidad sonora:** el audio se diseña como arquitectura (base, acentos, transiciones, textura, silencio), no como adornos agregados al final.
- **Muestras reales, no síntesis:** prohibido generar tonos matemáticos, ruido blanco o golpes artificiales con FFmpeg como base. Usar siempre muestras acústicas, orgánicas, vocales, foley o cinematográficas de Mixkit, Pixabay o Freesound (CC0/CC-BY con uso comercial).
- **Descarga acotada:** seleccionar entre **8 y 25 muestras clave**. Nada de descargas masivas ni archivos redundantes.
- **Verificación:** cada muestra se valida con `ffprobe` (duración, sample rate, canales) y se registra en `audio/audio-manifest.json` + `audio/SOUND_MANIFEST.md`, con licencia y respaldo en `audio/licenses/`.
- **Propuestas:** entregar **3 a 5 mezclas completas** en WAV 48 kHz estéreo, duración exacta del video, ≈ −14 LUFS y true peak **≤ −1.0 dBTP** dentro de `audio/mixes/`.
- **Audición directa:** no construir ni actualizar soundboard HTML salvo pedido explícito del usuario. Entregar los `.wav` en carpeta y detenerse a esperar elección.
- **Anti-patrones:** nada de sonidos de videojuego, notificaciones de sistema, whooshes repetidos sin variación, alarmas cliché, transiciones corporativas baratas, saturación en graves ni bases sintéticas.
- **Validación bloqueante:** antes de entregar, `node kit/audio.js --project projects/<slug> --strict`.

Estructura de audio por proyecto:

```
audio/sources/           muestras originales
audio/candidates/        descargas en evaluación
audio/selected/          recursos aprobados
audio/mixes/             3-5 propuestas y mezcla final WAV 48 kHz
audio/licenses/          respaldo de licencias
audio/audio-manifest.json
audio/SOUND_MANIFEST.md
```

La mezcla elegida se apunta en `project.json`:

```json
"audio": { "mix": "audio/mixes/mix_elegida.wav" }
```

Y se integra al master existente **sin re-renderizar frames**:

```powershell
node kit/mux-audio.js --project projects/<slug>
```

El mux usa `-c:v copy` y recodifica solo el audio a AAC 192k / 48 kHz.

## Pedido típico: “hacé un video de X”

1. Crear el proyecto:

```powershell
node kit/scaffold.js <slug> --duration <segundos> --title "Título real"
```

Si es horizontal: `--aspect 16x9`. Si necesita otro tamaño: `--width` y `--height`.

2. Editar `projects/<slug>/project.json`:
   - `title`, `accent`, `content.lines`, `content.close`, `content.disclaimer`.
   - `audio.mix` cuando exista la mezcla final.
   - Mantené `PROJECT.md` actualizado; no crees reportes separados por etapa.

3. Editar la escena `projects/<slug>/scene/index.html`.
   - La escena debe exponer `window.__ready = true` y `window.renderFrame(n)`.
   - El motor inyecta `window.__PROJECT__` y `window.__TIMELINE__`; no uses `fetch` ni servidor.
   - Usá `vmin` para que el layout funcione en 9:16 y 16:9.
   - Assets en `assets/capturas/`, `assets/media/`, `assets/logos/`.
   - Nada de metadatos, timecodes ni micro-textos: leé la sección de criterios editoriales.
   - Antes de aprobar: `node kit/lint-scenes.js --project <slug>`. Es bloqueante.

3.1. Si la pieza lleva audio, seguí `docs/SOUND_WORKFLOW.md` antes de aprobar:
   - cargá entre 8 y 25 muestras reales en `audio/audio-manifest.json` con frame, escena, fuente y licencia;
   - generá 3–5 mezclas completas en `audio/mixes/`;
   - ejecutá `node kit/audio.js --project projects/<slug> --strict`;
   - entregá los `.wav` en carpeta y esperá la elección. No construyas soundboard salvo pedido explícito.

4. Lint puntual y aprobación barata antes de renderizar todo:

```powershell
node kit/lint-scenes.js --project <slug>
node kit/contact.js --project projects/<slug>
```

Mostrale al usuario la hoja de contactos. **Esperá la aprobación humana de la dirección visual**: no sigas sin aprobación si el pedido es visual.

5. (Opcional) Determinismo: **solo a pedido del usuario o ante sospecha concreta**. No es una etapa obligatoria ni una batería masiva por defecto.

```powershell
node kit/check-determinism.js --project projects/<slug> --samples 120
```

6. Solo cuando sea necesario validar movimiento complejo, explorá en modo draft:

```powershell
node kit/render.js --project projects/<slug> --draft --format jpeg
```

- `--draft` = 540×960 (scale 0.5) con layout idéntico al final.
- `jpeg` para revisión; `png` solo para master aprobado.
- La caché valida `render_key` y saltea solo frames confirmados en el manifiesto.
- No renderizar a 1080×1920 durante exploración o ajuste visual.

7. Recién después de la aprobación, master final:

```powershell
node kit/render.js --project projects/<slug> --format png
```

- Si cambió solo el cierre, renderizá ese rango; no todo el video. El encode valida que el manifiesto cubra la timeline completa con el `render_key` actual.

8. Encode (valida manifiesto, cobertura y dimensiones antes de invocar FFmpeg):

```powershell
node kit/encode.js --project projects/<slug> --ext png
```

8.1. Si hay mezcla aprobada y el master ya existe, multiplexá sin re-renderizar:

```powershell
node kit/mux-audio.js --project projects/<slug>
```

Usa `-c:v copy`; no vuelve a abrir el navegador ni renderiza frames.

9. QC estricto:

```powershell
node kit/qc.js --project projects/<slug> --strict
```

Verificá frames, duración, resolución, fps, loudness, true peak y MD5. En modo estricto, cualquier falla de frames/duración/loudness/true peak sale con código ≠ 0 (si no hay pista de audio, loudness se registra como no aplicable). Si algo no coincide con `project.json`, corregí antes de entregar.

## Formatos

- 9:16: 1080×1920, 30 fps.
- 16:9: 1920×1080, 30 fps.
- La escena starter ya tiene variantes con `data-aspect`.
- No estires un layout: si un plano no funciona en el otro aspecto, hacé una variante.

## Blender

Blender es proveedor de planos, no editor principal.

1. Renderizar secuencia PNG a la resolución y fps del proyecto.
2. Guardarla en `projects/<slug>/assets/media/`.
3. Usarla como capa en la escena (mapear `n` al frame de la secuencia).
4. Para alpha: PNG RGBA y composición en la escena o con FFmpeg.

## Herramientas

- Node 20+, Edge/Chrome, FFmpeg.
- Diagnóstico: `node kit/doctor.js`.
- FFmpeg se busca en: `project.json` (`tools.ffmpeg`), `FFMPEG`, `tools/ffmpeg.exe`, `tools/ffmpeg.exe` del proyecto, PATH.
- Si `pnpm install` no se corrió: `pnpm install`.

## Qué mirar antes de tocar

- `README.md` — panorama.
- `docs/GUIA.md` — flujo detallado.
- `docs/SOUND_WORKFLOW.md` — flujo de audio obligatorio.
- `projects/demo-vertical/` y `projects/demo-horizontal/` — ejemplos funcionando.
- `components/scene-starter/index.html` — base de escena.
- `components/soundboard/` — soundboard opcional, solo si el usuario lo pide.

## Entrega

- Video: `projects/<slug>/renders/entrega/<slug>.mp4`.
- QC: `projects/<slug>/renders/qc/qc_<archivo>.json`.
- Preview: `projects/<slug>/renders/previews/`.
- Audio: `projects/<slug>/audio/mixes/` + `SOUND_MANIFEST.md`.
- Documento único: `projects/<slug>/PROJECT.md`.

Reportá al usuario: duración, frames, resolución, loudness, true peak, tamaño y MD5. Si el MP4 está abierto en un reproductor, el encode falla por permiso: usá otro `--out` o pedile que lo cierre.
