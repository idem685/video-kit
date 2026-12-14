# video-kit

Motor reutilizable para producir videos con escenas HTML: render por rangos, caché, contact sheets, encode y QC. Sirve para piezas 9:16 o 16:9, con estructura libre por proyecto.

Si sos un agente, leé `AGENTS.md` antes de tocar nada.

No es una plantilla de contenido. Es la planta de producción: cada video mantiene su propia escena y su propio guion; el kit aporta el pipeline.

## Requisitos

- Node.js 20+
- Microsoft Edge o Google Chrome
- FFmpeg (en `tools/ffmpeg.exe`, en el PATH, o definido en `project.json`)

```powershell
npm install
node kit/doctor.js
```

## Estructura

```
video-kit/
  kit/                 motor: render, contact, encode, qc, scaffold
  components/          escenas base para copiar
  projects/            un proyecto por video
  docs/GUIA.md         flujo completo
```

## Proyecto nuevo

```powershell
node kit/scaffold.js mi-video --duration 20 --title "Mi video"
node kit/scaffold.js spot --aspect 16x9 --duration 30
```

Crea `projects/mi-video/` con `project.json`, escena starter, assets, audio y carpetas de salida.

## Flujo

```powershell
# 0. Control editorial (bloqueante)
node kit/lint-scenes.js

# 1. Explorar en draft 540x960
node kit/render.js --project projects/mi-video --draft --format jpeg

# 2. Aprobación rápida (1 frame por plano, 540x960)
node kit/contact.js --project projects/mi-video

# 3. Master final 1080x1920 (solo después de aprobar)
node kit/render.js --project projects/mi-video --format png

# 4. Encode
node kit/encode.js --project projects/mi-video --ext png

# 5. QC
node kit/qc.js --project projects/mi-video
```

## Eficiencia

- `--draft` equivale a `--scale 0.5`: salida 540×960 con layout 1080×1920 intacto.
- Los contact sheets se capturan siempre a 540×960.
- El master final se renderiza a resolución completa solo después de la aprobación.
- Determinismo sin PNGs:

```powershell
node kit/check-determinism.js --project projects/mi-video --samples 750
```

## project.json

```json
{
  "name": "mi-video",
  "title": "Mi video",
  "width": 1080,
  "height": 1920,
  "fps": 30,
  "duration_sec": 20,
  "total_frames": 600,
  "accent": "#E11D2E",
  "scene": "scene/index.html",
  "timeline": null,
  "approval_frames": [{ "name": "inicio", "frame": 0 }],
  "audio": { "mix": "audio/mix.wav" },
  "outputs": { "video": "renders/entrega/mi-video.mp4" },
  "tools": {}
}
```

- `timeline` es opcional. Usalo solo si el video es una serie con estructura repetible.
- `tools.ffmpeg` permite apuntar a un binario propio.
- `browser.executablePath` permite forzar Edge/Chrome.

## Escena

La escena es HTML/CSS/JS y debe exponer:

```js
window.__ready = true;        // cuando fuentes y layout están listos
window.renderFrame(n);        // dibuja el frame n (0-based)
```

El motor inyecta `window.__PROJECT__` y `window.__TIMELINE__` antes de cargar la página. No hace falta `fetch` ni servidor.

## Reglas visuales

Las reglas editoriales son obligatorias y están en `AGENTS.md`. En resumen: nada de resolución, aspecto, FPS, timecode, nombres de archivo ni códigos de escena en pantalla; nada de micro-textos decorativos; espacio negativo y zonas seguras limpios.

Control bloqueante antes de renderizar:

```powershell
node kit/lint-scenes.js
```

## Audio

El diseño sonoro tiene su propio flujo obligatorio en `docs/SOUND_WORKFLOW.md`: fuentes con licencia, manifiesto, 2–3 mezclas completas, soundboard offline y validación.

Cada proyecto nace con:

```
audio/sources/  candidates/  selected/  mixes/  licenses/
audio/soundboard.json
audio/SOUND_MANIFEST.md
lib/soundboard.html
lib/soundboard.js
```

```powershell
node kit/audio.js --project projects/mi-video --strict
```

## Blender

Blender entra como proveedor de planos, no como editor principal:

1. Renderizá una secuencia PNG a 30 fps con el mismo tamaño del proyecto.
2. Guardala en `projects/<slug>/assets/media/`.
3. Usala como fondo o capa dentro de la escena HTML (`<img>`/`<video>` o canvas).
4. El encode final sigue siendo el del kit.

Para composición con alpha, renderizá PNG RGBA y componé con FFmpeg antes del encode o dentro de la escena.

## GitHub

El repo está pensado para subirse tal cual. `.gitignore` excluye `node_modules`, `renders/` y binarios de `tools/`. Los proyectos conservan `project.json`, escena, audio y assets livianos.
