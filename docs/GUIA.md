# GUÍA — DE LA IDEA AL MP4

## 1. Crear el proyecto

```powershell
node kit/scaffold.js nombre-del-video --duration 20 --title "Título real"
```

Para horizontal:

```powershell
node kit/scaffold.js nombre-del-video --aspect 16x9 --duration 30
```

Queda:

```
projects/nombre-del-video/
  project.json
  scene/index.html
  assets/capturas/
  assets/media/
  assets/logos/
  audio/
    sources/
    candidates/
    selected/
    mixes/
    licenses/
    audio-manifest.json
    SOUND_MANIFEST.md
  renders/
```

## 1.1 Reglas visuales obligatorias

Antes de editar la escena, leé la sección **“Criterios Editoriales y Prohibiciones Visuales en Pantalla”** de `AGENTS.md`. Resumen:

- Nada de resolución, aspecto, FPS, duración, timecodes, nombres de archivo, códigos de escena ni etiquetas de relleno en pantalla.
- Nada de micro-textos decorativos: todo texto visible debe ser legible y tener función narrativa.
- El espacio negativo se respeta; los márgenes superiores e inferiores quedan limpios.
- La única excepción son datos narrativos reales (coordenadas, fechas, fuentes), siempre legibles.

Control bloqueante:

```powershell
node kit/lint-scenes.js --project nombre-del-video   # un proyecto puntual
node kit/lint-scenes.js                                # o escaneo global
```

## 1.2 Documentación mínima

Cada proyecto mantiene **un solo `PROJECT.md`** (máximo 1 pantalla) con tiempos/frames, decisiones visuales, tabla corta de audio/licencias y ruta del master.

No crear `ART_DIRECTION.md`, `STORYBOARD.md`, `QA_REPORT.md`, `FINAL_QC_REPORT.md`, `AUDIO_DESIGN.md` ni `AUDIO_PROPOSALS.md` salvo pedido explícito. Las validaciones se resumen en 4–6 líneas en el chat. `SOUND_MANIFEST.md` es un artefacto generado, no un reporte.

## 2. Editar la escena

La escena es libre. El starter trae tres actos (apertura, cuerpo, cierre) y textos de ejemplo. No trae barras, timecodes ni etiquetas técnicas. Cambiá:

- `project.json`: título, duración, color de acento.
- `scene/index.html`: layout, animaciones, textos.
- `assets/`: capturas, fotos, logos.

Si el video es una serie, podés agregar `timeline.json` y leerlo desde la escena con `window.__TIMELINE__`.

## 3. Aprobar barato

```powershell
node kit/contact.js --project projects/nombre-del-video
```

Genera un frame por plano a media resolución y una hoja 3 columnas en `renders/previews/plans/`. Si el layout está mal, se corrige acá, no después de 1500 frames. **Este es el paso de aprobación humana de la dirección visual**: no renderices el master sin aprobación.

Definí los planos en `project.json`:

```json
"approval_frames": [
  { "name": "apertura", "frame": 0 },
  { "name": "testimonio", "frame": 300 },
  { "name": "cierre", "frame": 1499 }
]
```

O pasalos por CLI: `--frames 0,300,1499`.

## 4. Render por rangos

```powershell
# Exploración: 540x960
node kit/render.js --project projects/nombre-del-video --draft --format jpeg

# Master: 1080x1920 (solo aprobado)
node kit/render.js --project projects/nombre-del-video --format png
```

- `--draft` = `--scale 0.5`: viewport 1080×1920 con `deviceScaleFactor=0.5`, salida 540×960. Usalo **solo cuando sea necesario validar movimiento complejo**; para aprobar composición alcanza el contact del paso 3.
- La salida draft va a `renders/frames/draft_540x960/` y no se mezcla con el master.
- `--scale 0.25` permite pruebas más rápidas; `--scale 1` es el master.
- `--format jpeg --quality 95`: más rápido, ideal para revisión.
- `--format png`: master sin pérdida.
- `--workers`: el default del kit es `1`. En el hardware de referencia (Ryzen 7 3700U, 7,4 GB RAM) las páginas paralelas no aceleraron el render; subilo por CLI solo si tu escena se beneficia (más RAM por página extra). El resultado en píxeles no cambia.
- `--cache false`: fuerza re-render del rango.
- `--from` / `--to`: renderizar solo un tramo.

El manifiesto `.render_manifest.json` guarda `visual_hash`, `config_hash` y `render_key`. El `visual_hash` cubre todos los archivos de `scene/` y de `assets/` (con su ruta relativa; <5 MB por SHA1 de contenido, ≥5 MB por tamaño+mtime), la config visual de `project.json` y la timeline. El `render_key` agrega scale, formato, calidad, viewport, `deviceScaleFactor`, fps e identidad del renderer. Un frame se reutiliza solo si está en el manifiesto, el archivo existe con tamaño válido y el `render_key` coincide. Cambiar `audio.mix` o `approval_frames` no invalida ningún frame; cambiar una imagen de `assets/` sí. Si cambiás solo el cierre, renderizá solo el cierre.

El manifiesto se persiste en cada frame (captura a temporal + rename; manifiesto con escritura atómica) y el render maneja SIGINT/SIGTERM intentando cerrar limpio. Una interrupción —incluso un corte forzado— conserva los frames confirmados: la corrida siguiente reutiliza esos y renderiza solo los faltantes. En Windows, terminaciones duras del proceso pueden no ejecutar handlers, pero la persistencia incremental protege igual el progreso. Manifiestos de versiones anteriores del kit (sin `render_key`) no se reutilizan: se reconstruye la caché de forma segura en la primera corrida.

Cada corrida (render/contact/check-determinism/encode/qc) deja una línea JSON en `renders/runs.jsonl` con tiempos por fase (launch, page ready, evaluate/screenshot medianos, encode fps, pasadas QC) y conteos de frames. Para comparar mejoras, repetí la misma corrida 3 veces y compará medianas.

## 4.1 Determinismo

No uses capturas PNG para probar determinismo. El script compara hashes de estado entre una pasada secuencial y una aleatoria. Ejecutalo solo a pedido o ante sospecha concreta, no como etapa obligatoria:

```powershell
node kit/check-determinism.js --project projects/nombre-del-video --samples 120
```

Si la escena usa canvas/WebGL, exponé `window.__frameState()` con el estado relevante. Si no, se hashea el HTML de `#stage` (o `body`).

## 4.2 Sonido

Si la pieza lleva audio, aplicá `docs/SOUND_WORKFLOW.md`. En resumen:

1. Cargar entre 8 y 25 muestras reales en `audio/audio-manifest.json` con frame, escena, fuente y licencia.
2. Guardar respaldos en `audio/licenses/`.
3. Armar 3–5 mezclas completas en `audio/mixes/` (WAV 48 kHz estéreo, duración exacta, ≈ −14 LUFS, true peak ≤ −1.0 dBTP).
4. Generar manifiesto:

```powershell
node kit/audio.js --project projects/nombre-del-video
```

5. Entregar los `.wav` en carpeta y esperar elección. Sin soundboard salvo pedido explícito.
6. Validar:

```powershell
node kit/audio.js --project projects/nombre-del-video --strict
```

7. Apuntar la mezcla elegida en `project.json`:

```json
"audio": { "mix": "audio/mixes/mix_elegida.wav" }
```

8. Multiplexar sobre el master existente, sin re-renderizar:

```powershell
node kit/mux-audio.js --project projects/nombre-del-video
```

## 5. Encode

```powershell
node kit/encode.js --project projects/nombre-del-video --ext png
```

Antes de invocar FFmpeg, el encode valida el manifiesto del directorio de frames: debe existir, su `visual_hash` y `render_key` deben coincidir con el proyecto actual para el perfil solicitado, y deben estar presentes todos los frames `0..total_frames-1` registrados, con tamaño válido y dimensiones de cabecera acordes. Ante cualquier discrepancia aborta con exit 1 sin tocar FFmpeg: nunca encodees frames mezclados o de una versión anterior.

Toma el audio de `project.json` (`audio.mix`) si existe. Si no, genera video mudo. Salida: `renders/entrega/<slug>.mp4`.

`--ext jpg` sirve para revisiones rápidas; el master final se encodea desde PNG. Para revisar en movimiento un draft ya renderizado:

```powershell
node kit/encode.js --project projects/nombre-del-video --frames renders/frames/draft_540x960 --ext jpg --preset veryfast --crf 28
```

Si el MP4 está abierto en un reproductor, Windows bloquea la escritura. Cerrá el reproductor o usá `--out` con otro nombre.

## 6. QC

```powershell
node kit/qc.js --project projects/nombre-del-video --strict
```

Verifica frames, duración, resolución, fps, códec, audio, loudness, true peak, tamaño, bitrate y MD5. Genera:

- `renders/qc/qc_<archivo>.json`
- `renders/previews/qc/contact_sheet.png`

Con `--strict`, el proceso termina con código ≠ 0 si la cantidad de frames no coincide, la duración sale de la tolerancia (default ±0,05 s), hay un problema crítico de integridad, el loudness integrado queda fuera de −14 LUFS ±1,5 LU o el true peak supera −1,0 dBTP. Los umbrales se pueden ajustar por CLI (`--lufs-target`, `--lufs-tolerance`, `--true-peak-max`, `--duration-tolerance`) o en `project.json`:

```json
"qc": { "lufs_target": -14, "lufs_tolerance": 1.5, "true_peak_max": -1.0, "duration_tolerance": 0.05 }
```

Si el video no tiene pista de audio, loudness/true peak se registran como no aplicables y no hacen fallar el modo estricto. El QC mide y reporta; nunca modifica el audio del archivo.

## 7. 9:16 y 16:9

El motor toma tamaño y fps de `project.json`. La escena starter usa unidades `vmin`, así que el mismo layout funciona en ambos formatos. Para planos que necesiten otra composición, usá una variante:

```css
[data-aspect="16x9"] .open-title { font-size: 12vmin; }
```

Y en la escena:

```js
document.documentElement.dataset.aspect = cfg.width > cfg.height ? '16x9' : '9x16';
```

## 8. Blender

Flujo recomendado:

1. Render en Blender a la resolución del proyecto, 30 fps, PNG.
2. Secuencia en `assets/media/plan_###/`.
3. En la escena, mapear `n` al frame correspondiente de la secuencia.
4. Si el plano es full-screen, también podés encodealo aparte y concatenarlo con FFmpeg.

Para overlays con alpha: PNG RGBA y composición en la escena o con `ffmpeg -filter_complex overlay`.

## 9. Convenciones

- Un proyecto = una carpeta en `projects/`.
- Nombres de archivo sin espacios, minúsculas.
- No tocar `renders/` a mano; se regenera.
- Series: `timeline.json`; piezas únicas: HTML directo.
- Cada video conserva su escena. El kit no impone estructura.
