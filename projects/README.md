# Proyectos

Un video por carpeta.

- `demo-vertical/` — ejemplo 9:16 de 3 s, sin audio.
- `demo-horizontal/` — ejemplo 16:9 de 2 s, sin audio.

Ambos nacen sin metadatos ni HUD: sirven como referencia de lo que se espera. Son ejemplos anteriores al flujo de gates/`elements`: no tienen `.approval.json` ni `PROJECT.md`.

Cada proyecto incluye `audio/` con `sources/`, `candidates/`, `selected/`, `mixes/`, `licenses/` y `audio-manifest.json`; `audio/SOUND_MANIFEST.md` se genera con `node kit/audio.js --project projects/<slug>`. El soundboard es opcional y solo se agrega si se pide.

Los ejemplos se pueden borrar cuando ya no sirvan. Sus `renders/` están ignorados por git.

Crear uno nuevo:

```powershell
node kit/scaffold.js nombre-del-video --duration 20 --title "Título"
```

Flujo, gates y convenciones: `AGENTS.md` y `docs/GUIA.md`.
