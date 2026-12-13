# Proyectos

Un video por carpeta.

- `demo-vertical/` — ejemplo 9:16 de 3 s, sin audio.
- `demo-horizontal/` — ejemplo 16:9 de 2 s, sin audio.

Ambos nacen sin metadatos ni HUD: sirven como referencia de lo que se espera.

Cada proyecto incluye `audio/` con `sources/`, `candidates/`, `selected/`, `mixes/`, `licenses/`, `soundboard.json`, `SOUND_MANIFEST.md` y `lib/soundboard.html` + `soundboard.js`.

Los ejemplos se pueden borrar cuando ya no sirvan. Sus `renders/` están ignorados por git.

Crear uno nuevo:

```powershell
node kit/scaffold.js nombre-del-video --duration 20 --title "Título"
```
