# video-kit

Motor reutilizable para producir videos con escenas HTML: render por rangos, caché, contact sheets, encode y QC. Sirve para piezas 9:16 o 16:9, con estructura libre por proyecto.

Si sos un agente, leé `AGENTS.md` antes de tocar nada.

No es una plantilla de contenido. Es la planta de producción: cada video mantiene su propia escena y su propio guion; el kit aporta el pipeline.

## Requisitos

- Node.js 20+
- Microsoft Edge o Google Chrome
- FFmpeg (en `tools/ffmpeg.exe`, en el PATH, o definido en `project.json`)

```powershell
pnpm install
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

Crea `projects/mi-video/` con `project.json`, escena starter, assets, audio, `PROJECT.md` y carpetas de salida.

Documentación: un solo `PROJECT.md` por proyecto; no se crean reportes por etapa salvo pedido explícito.

## Flujo

```powershell
# 1. Control editorial (bloqueante)
node kit/lint-scenes.js --project mi-video

# 2. Aprobación rápida (1 frame por plano, 540x960)
node kit/contact.js --project projects/mi-video

# 3. Aprobación humana de la dirección visual.

# 4. Aprobación humana de la dirección visual.

# 5. (Opcional) determinismo, solo a pedido o ante sospecha
node kit/check-determinism.js --project projects/mi-video --samples 120

# 6. Solo si hay que validar movimiento complejo: draft completo 540x960
node kit/render.js --project projects/mi-video --draft --format jpeg

# 7. Master final 1080x1920 (solo después de aprobar)
node kit/render.js --project projects/mi-video --format png

# 8. Encode (valida manifiesto y cobertura antes de invocar FFmpeg)
node kit/encode.js --project projects/mi-video --ext png

# 9. Audio final sobre el master existente (sin re-render)
node kit/mux-audio.js --project projects/mi-video

# 10. QC estricto (exit != 0 si frames/duración/loudness/true peak fallan)
node kit/qc.js --project projects/mi-video --strict
```

## Eficiencia

- `--draft` equivale a `--scale 0.5`: salida 540×960 con layout 1080×1920 intacto.
- Los contact sheets se capturan siempre a 540×960.
- El master final se renderiza a resolución completa solo después de la aprobación.
- Determinismo sin PNGs, solo a pedido o ante sospecha:

```powershell
node kit/check-determinism.js --project projects/mi-video --samples 120
```

- **Telemetría:** render, contact, check-determinism, encode y qc dejan una línea JSON por corrida en `renders/runs.jsonl` (tiempos por fase —launch, page ready, evaluate, screenshot—, frames cacheados/renderizados, encode fps, pasadas QC). Compará medianas de 3 corridas, no muestras sueltas.
- **Workers:** el default es `--workers 1`; en el hardware de referencia las páginas paralelas no aceleraron. Podés subirlo por CLI según la escena.
- **Caché por `render_key`:** el manifiesto (`.render_manifest.json`) guarda `visual_hash` (scene/ + assets/ + config visual + timeline) y `render_key` (visual + scale/formato/calidad/viewport/fps/renderer). Un frame solo se reutiliza si está en el manifiesto, existe y el `render_key` coincide. Cambiar `audio.mix` o `approval_frames` no invalida frames; cambiar un archivo de `assets/` sí. El progreso se persiste frame a frame (temporal + rename + manifiesto atómico): una interrupción conserva lo confirmado y la corrida siguiente renderiza solo lo que falta. Manifiestos de versiones anteriores no se reutilizan: la primera corrida reconstruye la caché.
- **Fingerprint de archivos:** menos de 5 MB → SHA1 del contenido; 5 MB o más → tamaño + fecha de modificación (para no releer medios enormes en cada corrida). Limitación: un archivo grande modificado conservando tamaño y mtime exactos podría no detectarse.
- **QC estricto:** `--strict` falla (exit 1) ante frames/duración incorrectos, loudness fuera de −14 LUFS ±1.5 o true peak sobre −1,0 dBTP. Umbrales configurables por CLI (`--lufs-target`, `--lufs-tolerance`, `--true-peak-max`, `--duration-tolerance`) o en `project.json` bajo `qc`. Sin pista de audio, loudness/peak se registran como no aplicables y no fallan.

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

El diseño sonoro tiene su propio flujo obligatorio en `docs/SOUND_WORKFLOW.md`: muestras reales con licencia, 8–25 recursos, 3–5 mezclas completas y validación. Sin soundboard salvo pedido explícito.

Cada proyecto nace con:

```
audio/sources/  candidates/  selected/  mixes/  licenses/
audio/audio-manifest.json
audio/SOUND_MANIFEST.md
```

```powershell
node kit/audio.js --project projects/mi-video --strict
node kit/mux-audio.js --project projects/mi-video
```

`mux-audio.js` integra el WAV ganador al MP4 con `-c:v copy`, sin re-renderizar.

## Blender

Blender entra como proveedor de planos, no como editor principal:

1. Renderizá una secuencia PNG a 30 fps con el mismo tamaño del proyecto.
2. Guardala en `projects/<slug>/assets/media/`.
3. Usala como fondo o capa dentro de la escena HTML (`<img>`/`<video>` o canvas).
4. El encode final sigue siendo el del kit.

Para composición con alpha, renderizá PNG RGBA y componé con FFmpeg antes del encode o dentro de la escena.

## GitHub

El repo está pensado para subirse tal cual. `.gitignore` excluye `node_modules`, `renders/` y binarios de `tools/`. Los proyectos conservan `project.json`, escena, audio y assets livianos.
