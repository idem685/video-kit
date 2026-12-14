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
    soundboard.json
    soundboard-data.js
    SOUND_MANIFEST.md
  lib/
    soundboard.html
    soundboard.js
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
node kit/lint-scenes.js
```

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

Genera un frame por plano a media resolución y una hoja 3 columnas en `renders/previews/plans/`. Si el layout está mal, se corrige acá, no después de 1500 frames.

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

- `--draft` = `--scale 0.5`: viewport 1080×1920 con `deviceScaleFactor=0.5`, salida 540×960.
- La salida draft va a `renders/frames/draft_540x960/` y no se mezcla con el master.
- `--scale 0.25` permite pruebas más rápidas; `--scale 1` es el master.
- `--format jpeg --quality 95`: más rápido, ideal para revisión.
- `--format png`: master sin pérdida.
- `--workers 2`: dos páginas en paralelo (más RAM).
- `--cache false`: fuerza re-render del rango.
- `--from` / `--to`: renderizar solo un tramo.

El manifiesto `.render_manifest.json` guarda el hash de la escena + `project.json` + timeline + escala. Si nada cambió, el rango se saltea. Si cambiás solo el cierre, renderizá solo el cierre.

## 4.1 Determinismo

No uses capturas PNG para probar determinismo. El script compara hashes de estado entre una pasada secuencial y una aleatoria:

```powershell
node kit/check-determinism.js --project projects/nombre-del-video --samples 750
```

Si la escena usa canvas/WebGL, exponé `window.__frameState()` con el estado relevante. Si no, se hashea el HTML de `#stage` (o `body`).

## 4.2 Sonido

Si la pieza lleva audio, aplicá `docs/SOUND_WORKFLOW.md`. En resumen:

1. Cargar recursos en `audio/soundboard.json` con frame, escena, fuente y licencia.
2. Guardar respaldos en `audio/licenses/`.
3. Armar 2–3 mezclas completas en `audio/mixes/` (WAV 48 kHz).
4. Generar manifiesto y datos:

```powershell
node kit/audio.js --project projects/nombre-del-video
```

5. Comparar en `lib/soundboard.html`.
6. Validar:

```powershell
node kit/audio.js --project projects/nombre-del-video --strict
```

7. Apuntar la mezcla elegida en `project.json`:

```json
"audio": { "mix": "audio/mixes/mix_elegida.wav" }
```

## 5. Encode

```powershell
node kit/encode.js --project projects/nombre-del-video --ext png
```

Toma el audio de `project.json` (`audio.mix`) si existe. Si no, genera video mudo. Salida: `renders/entrega/<slug>.mp4`.

`--ext jpg` sirve para revisiones rápidas; el master final se encodea desde PNG.

Si el MP4 está abierto en un reproductor, Windows bloquea la escritura. Cerrá el reproductor o usá `--out` con otro nombre.

## 6. QC

```powershell
node kit/qc.js --project projects/nombre-del-video
```

Verifica frames, duración, resolución, fps, códec, audio, loudness, true peak, tamaño, bitrate y MD5. Genera:

- `renders/qc/qc_<archivo>.json`
- `renders/previews/qc/contact_sheet.png`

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
