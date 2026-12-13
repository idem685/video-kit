# Herramientas

Este kit espera `ffmpeg.exe` y `ffprobe.exe`. No se versionan (son binarios grandes).

Opciones:

1. Copiarlos acá: `tools/ffmpeg.exe`, `tools/ffprobe.exe`.
2. Tenerlos en el PATH.
3. Definir `tools.ffmpeg` en `project.json` con una ruta relativa al proyecto.
4. Usar la variable de entorno `FFMPEG`.

El kit busca en ese orden y usa `ffprobe` junto a `ffmpeg` si existe.
