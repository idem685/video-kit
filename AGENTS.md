# AGENTS — cómo usar este repo

Este repo es un **kit de producción**, no un video. El usuario no ejecuta comandos: los ejecutás vos. Cada video vive en `projects/<slug>/`.

## Regla de oro

- No modifiques `kit/` salvo que el pedido sea mejorar el motor.
- No cambies la escena de un proyecto existente si el pedido es otro video.
- No reescribas `project.json` de otro proyecto.
- No commitees `renders/`, `node_modules/` ni binarios de `tools/`.

## Pedido típico: “hacé un video de X”

1. Crear el proyecto:

```powershell
node kit/scaffold.js <slug> --duration <segundos> --title "Título real"
```

Si es horizontal: `--aspect 16x9`. Si necesita otro tamaño: `--width` y `--height`.

2. Editar `projects/<slug>/project.json`:
   - `title`, `accent`, `content.lines`, `content.close`, `content.disclaimer`.
   - `audio.mix` cuando exista la mezcla final.

3. Editar la escena `projects/<slug>/scene/index.html`.
   - La escena debe exponer `window.__ready = true` y `window.renderFrame(n)`.
   - El motor inyecta `window.__PROJECT__` y `window.__TIMELINE__`; no uses `fetch` ni servidor.
   - Usá `vmin` para que el layout funcione en 9:16 y 16:9.
   - Assets en `assets/capturas/`, `assets/media/`, `assets/logos/`.

4. Aprobación barata antes de renderizar todo:

```powershell
node kit/contact.js --project projects/<slug>
```

Mostrale al usuario la hoja de contactos. No sigas sin aprobación si el pedido es visual.

5. Renderizar solo lo necesario:

```powershell
node kit/render.js --project projects/<slug> --from 0 --to 300 --workers 2 --format jpeg
```

- `jpeg` para revisión; `png` para master.
- El caché saltea rangos sin cambios.
- Si cambió solo el cierre, renderizá solo el cierre.

6. Encode:

```powershell
node kit/encode.js --project projects/<slug> --ext jpg
```

7. QC:

```powershell
node kit/qc.js --project projects/<slug>
```

Verificá frames, duración, resolución, fps, loudness, true peak y MD5. Si algo no coincide con `project.json`, corregí antes de entregar.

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
- Si `npm install` no se corrió: `npm install`.

## Qué mirar antes de tocar

- `README.md` — panorama.
- `docs/GUIA.md` — flujo detallado.
- `projects/demo-vertical/` y `projects/demo-horizontal/` — ejemplos funcionando.
- `components/scene-starter/index.html` — base de escena.

## Entrega

- Video: `projects/<slug>/renders/entrega/<slug>.mp4`.
- QC: `projects/<slug>/renders/qc/qc_<archivo>.json`.
- Preview: `projects/<slug>/renders/previews/`.

Reportá al usuario: duración, frames, resolución, loudness, true peak, tamaño y MD5. Si el MP4 está abierto en un reproductor, el encode falla por permiso: usá otro `--out` o pedile que lo cierre.
