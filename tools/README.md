# Herramientas

Este kit espera `ffmpeg.exe` y `ffprobe.exe`. No se versionan (son binarios grandes).

Orden real de búsqueda de FFmpeg (`kit/project.js → findFfmpeg`):

1. `project.json → tools.ffmpeg` (ruta relativa al proyecto).
2. Variable de entorno `FFMPEG`.
3. `tools/ffmpeg.exe` en la raíz del kit (y `tools/ffprobe.exe` junto a él si existe).
4. `tools/ffmpeg.exe` dentro del proyecto.
5. `build/tools/ffmpeg.exe` dentro del proyecto.
6. `ffmpeg` del PATH.

Opciones para instalarlos:

- Copiarlos en `tools/ffmpeg.exe` y `tools/ffprobe.exe`.
- Tenerlos en el PATH.
- Definir `tools.ffmpeg` en `project.json` con una ruta relativa al proyecto.
- Definir la variable de entorno `FFMPEG`.

En Windows, si no los tenés:

```powershell
winget install Gyan.FFmpeg
```

Cerrá y abrí la terminal para que tome el PATH. Después verificá con:

```powershell
node kit/doctor.js
```
