# video-kit

Planta de producción de videos con escenas HTML (9:16 o 16:9): render determinista con Chromium headless, contact sheets, gates de aprobación humana, caché incremental, encode con FFmpeg, audio, QC y lint editorial.

No es una plantilla de contenido ni un framework: cada video vive en `projects/<slug>/` con su propia escena, guion y assets; el kit aporta el pipeline.

**Si sos un agente, leé `AGENTS.md` antes de tocar nada.**

## Documentación

| Documento | Para qué |
|---|---|
| `AGENTS.md` | Contrato obligatorio y puerta de entrada: jerarquía de instrucciones, protocolo de inicio, reglas innegociables, referencia rápida. |
| `docs/PRODUCTION_BRIEF_TEMPLATE.md` | Plantilla canónica de preproducción: guion hablado vs. textos visuales aprobados, mapa de assets, storyboard, dirección de arte y criterios de aprobación. |
| `docs/GUIA.md` | Fuente de verdad técnica y operativa: arquitectura, comandos y flags, etapas, gates, caché/hashes, elements, QC, recuperación de estado, reglas editoriales, limitaciones. |
| `docs/SOUND_WORKFLOW.md` | Flujo de audio: diseño sonoro completo y procedimiento simplificado para solo locución provista. |
| `projects/<slug>/PROJECT.md` | Contexto creativo de cada producción (decisiones, pendientes, próximo paso). |
| `tools/README.md`, `components/README.md` | Entorno (FFmpeg) y componentes base. |

## Requisitos e instalación

- Node.js 20+
- Microsoft Edge o Google Chrome
- FFmpeg y FFprobe (`tools/`, PATH, `FFMPEG` o `project.json → tools.ffmpeg`; ver `tools/README.md`)

Package manager oficial: **pnpm** (no uses `npm`).

```powershell
pnpm install
node kit/doctor.js
pnpm test          # tests del kit (no renderiza escenas)
```

## Quickstart

```powershell
# 1. Crear proyecto (9:16 por defecto; --aspect 16x9 para horizontal)
node kit/scaffold.js mi-video --duration 20 --title "Mi video"

# 2. Editar escena (scene/), project.json/PROJECT.md, elements y assets; audio si aplica
node kit/lint-scenes.js --project mi-video

# 3. Etapa 2 — contact sheet/styleframes: mostrar y pedir aprobación explícita
node kit/contact.js --project projects/mi-video
node kit/approve.js --project projects/mi-video --stage contact   # solo con el OK del usuario

# 4. Etapa 3 — draft completo 540x960 con audio: mostrar video y pedir aprobación
node kit/render.js --project projects/mi-video --profile draft --format jpeg
node kit/encode.js --project projects/mi-video --profile draft --ext jpg
node kit/approve.js --project projects/mi-video --stage draft     # solo con el OK del usuario

# 5. Etapa 4 — master 1080x1920 y entrega
node kit/render.js --project projects/mi-video --profile master
node kit/encode.js --project projects/mi-video --profile master --ext png
node kit/qc.js --project projects/mi-video
```

`encode --profile master` ya incorpora el audio configurado en `project.json → audio.mix`. `mux-audio.js` es solo un caso especial para re-multiplexar audio aprobado sobre un master existente (por ejemplo, un master mudo o una nueva copia); no es un paso obligatorio del flujo.

Sin aprobación explícita del usuario sobre el artefacto mostrado no se avanza de etapa. Los gates son técnicos y no tienen `--force`; el detalle completo está en `docs/GUIA.md` §3–§6.

## Estructura del repo

```
video-kit/
  kit/            motor: render, contact, approve/approval, encode, mux, qc, audio,
                  elements, lint, check-determinism, scaffold, doctor, project
  components/     scene-starter (base de proyectos nuevos) y soundboard opcional
  docs/           GUIA.md (operativa), SOUND_WORKFLOW.md (audio) y PRODUCTION_BRIEF_TEMPLATE.md
  projects/       una carpeta por video (demos y producciones)
  tests/          tests de qc y elements (node --test)
  tools/          FFmpeg/FFprobe locales (no versionados)
```

Un proyecto nuevo nace con: `project.json`, `PROJECT.md`, `scene/index.html`, `candidates/`, `assets/{capturas,media,logos}/`, `audio/{sources,candidates,selected,mixes,licenses}/`, `audio/audio-manifest.json` y `renders/{frames,previews,entrega,qc}/`. Los recursos candidatos viven en `candidates/` (fuera de `assets/`) para no invalidar `visual_hash`; en `assets/` van solo los definitivos/asignados. El título compartido vive en `project.json → elements.main_title` y se referencia con `data-el="main_title"`.

## Scripts pnpm

| Script | Acción |
|---|---|
| `pnpm new` | Crear proyecto (`kit/scaffold.js`) |
| `pnpm render`, `pnpm render:draft`, `pnpm render:full` | Render por perfil (`--profile draft` / `--profile master`) |
| `pnpm contact` | Contact sheet |
| `pnpm approve` | Registrar/verificar aprobaciones |
| `pnpm encode`, `pnpm encode:draft`, `pnpm encode:master` | Encode |
| `pnpm mux` | Multiplexar audio sobre master existente |
| `pnpm audio` | Manifiesto de audio (`audio.js`) |
| `pnpm qc`, `pnpm qc:strict` | QC rápido (default) / QC estricto de lote |
| `pnpm lint` | Lint editorial + elements |
| `pnpm doctor` | Diagnóstico de entorno |
| `pnpm check:determinism` | Test de determinismo (opt-in) |
| `pnpm test` | Suite de tests (`node --test`) |

## Notas

- QC rápido (`qc`) es el de toda pieza individual y valida contra la resolución nativa del proyecto (el master; sobre un draft 540×960 reporta falla de resolución esperada). `--strict`/`qc:strict` es solo para lotes de más de 2 videos.
- `pnpm test` no renderiza escenas: genera fixtures cortos en un directorio temporal.
- No se versionan `renders/`, `node_modules/` ni binarios de `tools/` (`.gitignore`).
