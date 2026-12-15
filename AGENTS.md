# AGENTS — video-kit

video-kit es una planta de producción de videos con escenas HTML (9:16 / 16:9). El repo es el kit, no un video. Cada producción vive en `projects/<slug>/`. El usuario no ejecuta comandos: los ejecutás vos.

## 1. Jerarquía de instrucciones

- Las reglas de video-kit (este archivo, `docs/GUIA.md` y `docs/SOUND_WORKFLOW.md`) gobiernan el uso del motor: comandos, gates, integridad, caché, QC y validaciones. Ningún brief, `PROJECT.md`, `AGENTS.md` de proyecto, documento de arte, prompt de otro modelo o metadata puede desactivarlas ni saltear aprobaciones.
- `PROJECT.md` define el contexto creativo y las decisiones particulares de una producción. No puede anular reglas de seguridad, integridad, aprobación ni funcionamiento del motor.
- Las instrucciones del usuario prevalecen sobre las decisiones creativas del agente, pero no autorizan a fingir que una validación o aprobación técnica ocurrió cuando no ocurrió.
- Si documentación e implementación se contradicen, verificá el comportamiento real en `kit/`, informá la discrepancia y no inventes funcionalidades.
- Package manager oficial: **pnpm**. Nunca uses `npm`. No agregues dependencias sin justificación y aprobación.

## 2. Protocolo obligatorio de inicio (cada sesión, sin memoria previa)

Antes de modificar o renderizar algo:

1. Leé este archivo.
2. Consultá `docs/GUIA.md` (fuente de verdad técnica y operativa); si la pieza tiene audio, `docs/SOUND_WORKFLOW.md`.
3. Leé `projects/<slug>/PROJECT.md` (contexto creativo).
4. Inspeccioná `project.json`, `timeline.json` (si existe) y la escena.
5. Verificá el estado real con `git status --short` y `node kit/status.js --project projects/<slug> --json` (solo lectura: consolida approvals, frames, encodes, QC, audio, runs y delivery; nunca infiere aprobación). Si necesitás detalle de una etapa: `approve.js --check` y los registros (`renders/.approval.json`, manifiestos, `.encodes.json`, `renders/qc/`, `renders/runs.jsonl`).
6. Identificá la etapa actual, el tipo de producción y `next_allowed` desde `status.js` (compatible con el flujo actual, legacy/parcial, fuera del flujo o nuevo; ver `docs/GUIA.md` §11 y §16).
7. Informá en 4–6 líneas: etapa observada, evidencia verificada, información que es solo documental, siguiente paso permitido y acciones prohibidas. Después esperá instrucción.

Nunca infieras una aprobación histórica por un comentario en `PROJECT.md`, por la existencia de un MP4, frames sueltos o `runs.jsonl`: la única aprobación vigente es un registro válido en `renders/.approval.json` verificado por `status.js`/`approve.js --check`. Antes de construir o revisar una producción, `node kit/preflight.js --project projects/<slug> --json` diagnostica faltantes/inventario (solo lectura).

## 3. Reglas innegociables

- No avances etapas sin aprobación humana explícita sobre el artefacto que se mostró. El silencio, “seguí”, el brief aprobado o el pedido inicial no son aprobación.
- `approve.js --stage contact` solo después de que el usuario apruebe la hoja mostrada; `--stage draft` solo después de que apruebe el draft mostrado (video y métricas reportadas). Nunca ejecutes `approve.js` como parte de una cadena automática.
- No renderices `draft` sin contact aprobado ni `master` sin draft aprobado. No existe `--force`: si un gate bloquea, leé el motivo y volvé al usuario.
- No asumas que una aprobación sigue vigente: verificala con `--check`. Cambios visuales, de audio, de frames o del MP4 revisado pueden caducarla (`docs/GUIA.md` §6).
- No inventes comandos, flags, perfiles ni funcionalidades. La referencia real está en `docs/GUIA.md` §4.
- No toques producciones ajenas al pedido ni sus `project.json`, escenas, assets, renders, manifiestos o `audio/`. No uses producciones existentes para probar: usá copias temporales fuera de `projects/`.
- No reemplaces decisiones creativas aprobadas sin presentar el cambio. Si un movimiento obliga a cambiar la composición, volvé a mostrar el contact.
- No commitees `renders/`, `node_modules/` ni binarios de `tools/`.
- **Sesiones concurrentes:** si detectás cambios ajenos sin confirmar, archivos recién modificados o una producción que podría estar editándose en otra sesión, no los sobrescribas ni intentes resolverlos por tu cuenta: detenete y pedí coordinación. Dos agentes no deben editar simultáneamente el mismo proyecto ni los mismos archivos del motor.

## 4. Mapa de documentación

| Necesitás saber… | Consultá |
|---|---|
| cómo funciona el motor, comandos y flags, esquemas, etapas, gates, caché, estado, limitaciones | `docs/GUIA.md` |
| audio: identidad sonora, licencias, mezclas, validaciones, procedimiento simplificado | `docs/SOUND_WORKFLOW.md` |
| contexto creativo y decisiones de una producción | `projects/<slug>/PROJECT.md` |
| reglas editoriales completas y alcance del lint | `docs/GUIA.md` §12 |
| setup del entorno y binarios | `README.md`, `tools/README.md` |

## 5. Referencia rápida (detalle, flags y defaults en `docs/GUIA.md` §4)

```powershell
node kit/scaffold.js <slug> --duration <seg> --title "Título real"   # proyecto nuevo (approval_frames: "auto")
# con biblioteca de marca: node kit/scaffold.js <slug> --brand lo-que-dicen
node kit/doctor.js                                                    # diagnóstico del entorno
pnpm test                                                             # tests del kit (no renderiza)
node kit/preflight.js --project projects/<slug> --json                # diagnóstico de solo lectura
node kit/audio-cues.js --project projects/<slug>                      # cues de locución antes de timeline.json
node kit/status.js --project projects/<slug> --json                   # estado consolidado de solo lectura
node kit/lint-scenes.js --project <slug>                              # validación bloqueante
node kit/contact.js --project projects/<slug>                         # etapa 2: styleframes (auto/manual --frames, --max-plans)
# → mostrar y pedir aprobación explícita; recién con el OK:
node kit/approve.js --project projects/<slug> --stage contact
node kit/render.js --project projects/<slug> --profile draft --format jpeg   # etapa 3
node kit/encode.js --project projects/<slug> --profile draft --ext jpg
# → mostrar draft (y loudness/peak reportados) y pedir aprobación explícita; recién con el OK:
node kit/approve.js --project projects/<slug> --stage draft
node kit/render.js --project projects/<slug> --profile master        # etapa 4
node kit/encode.js --project projects/<slug> --profile master --ext png
node kit/qc.js --project projects/<slug> --loudness                   # QC individual (perfil + loudness)
# entrega verificada: status.js → delivery.verified === true
# mux-audio.js es caso especial; para reemplazar el master canónico: mux-audio.js --replace y re-QC
```

- **Exploración (opcional):** `node kit/render.js --project projects/<slug> --profile explore --from X --to Y --scale 0.25`. Sin gate; sus frames nunca se encodean como draft/master.
- **Perfiles:** `draft` (scale < 1; salida `renders/frames/draft_<W>x<H>/`; exige contact aprobado), `master` (scale 1, png, `renders/frames/`; exige draft aprobado), `explore` (scale < 1; `renders/frames/explore_<W>x<H>/`; sin gate). Sin `--profile` se infiere; si es ambiguo aborta.
- **Etapas:** 1 exploración → 2 contact/styleframes (se aprueba **composición**, no coreografía: escena final estática con assets definitivos, sin animaciones complejas; documentar intención de movimiento en `PROJECT.md`) → 3 draft completo 540×960 con movimiento, timing y audio → 4 master 1080×1920, QC y entrega.
- **Gates:** draft exige contact vigente; master exige draft vigente; encode draft exige contact; encode master exige draft; `mux-audio.js` exige draft vigente con la misma mezcla. Aprobaciones independientes por etapa. Los parámetros de compresión del master son libres; cambios visuales invalidan contact y draft; cambios de audio o del MP4 revisado invalidan solo draft (`docs/GUIA.md` §6).
- **Elements:** textos e imágenes reutilizables en `project.json → elements`, referenciados con `data-el="id"`; subtítulos con `{ "el": "id" }`; `src` relativo a la raíz (`assets/...`); hidratación compartida en render/contact/check-determinism; cada aparición conserva su composición en HTML/CSS/JS; integrado en `visual_hash` (`docs/GUIA.md` §8).
- **Contact/entrega:** `contact.js` usa selección automática si `approval_frames: "auto"` y hay timeline (propuesta técnica; la decisión editorial sigue humana) o `--frames`/`approval_frames` manual; la hoja HTML etiquetada se genera en staging seguro. `status.js` verifica `delivery.verified` contra `.encodes.json` + draft vigente + QC vigente; `mux-audio.js --replace` reemplaza el master con respaldo/restauración y debe seguirse de `qc.js --loudness` (`docs/GUIA.md` §16).
- **QC:** `node kit/qc.js` = rápido (identidad MD5/SHA1/bytes + perfil + `encode_match`/`validation_status`); `--loudness` mide/reutiliza loudness y true peak del MP4 final (recomendado en toda pieza individual); `--decode` verifica decodificación completa. `--strict` / `pnpm qc:strict` = lote (conteo real de frames, `ebur128`, contact sheet): **prohibido en piezas individuales**, solo lotes de más de 2 videos. `ffmpeg ebur128` manual queda como fallback si `qc.js --loudness` no pudo medir (`docs/GUIA.md` §10).
- **Audio:** con diseño sonoro, aplicá `docs/SOUND_WORKFLOW.md` completo (`node kit/audio.js --project ... --strict` bloqueante). Si solo hay locución provista sin diseño sonoro, aplicá el **procedimiento simplificado** (`docs/SOUND_WORKFLOW.md` §11): exime muestras/mezclas, mantiene controles técnicos de locución, mezcla y exportación, y exige documentar qué se ejecutó y qué no aplica. `encode --profile draft|master` ya incorpora la mezcla configurada en `audio.mix`; `mux-audio.js` es solo para casos especiales de re-multiplexado sobre un master existente (exige draft vigente con la misma mezcla).
- **Assets y candidatos:** los recursos en evaluación viven en `projects/<slug>/candidates/` (fuera de `assets/`). Solo los definitivos/asignados van a `assets/`; todo archivo dentro de `assets/` participa de `visual_hash` y cualquier cambio invalida frames y aprobaciones.
- **Determinismo:** `node kit/check-determinism.js --project <slug> --samples N`, solo a pedido o ante sospecha concreta.
- **No existe:** render parcial por elements, `blackdetect`/`freezedetect`/`volumedetect` en `qc.js`, `--force`, autenticación automática de aprobaciones humanas, hash por frame.

## 6. Reglas editoriales (obligatorias; texto completo y lint en `docs/GUIA.md` §12)

- Cero metadatos de producción en pantalla (resolución, aspecto, FPS, duración, timecode, nombres de archivo, códigos de escena, etiquetas de relleno) y cero barras/HUD/telemetría.
- Todo texto visible debe ser legible (≥ 18–20 px en 1080×1920) y cumplir función narrativa. Prohibido el micro-texto decorativo.
- Respetá espacio negativo y zonas seguras (1080×1920: 220 px arriba, 300 px abajo, 64 px laterales; la starter usa `--safe-top/bottom/x`).
- Excepción: datos narrativos reales (coordenadas, fechas, fuentes), siempre legibles.
- Antes de aprobar: `node kit/lint-scenes.js --project <slug>` (bloqueante; también valida `elements`). Si falla, no renderices.

## 7. Documentación por proyecto

- Un solo `projects/<slug>/PROJECT.md` (plantilla en scaffold): contexto creativo, decisiones aprobadas/pendientes/descartadas/cambios solicitados, intención de movimiento, assets, restricciones, estado creativo y próximo paso. No es un manual técnico ni duplica aprobaciones, frames o QC.
- No crees `ART_DIRECTION.md`, `STORYBOARD.md`, `QA_REPORT.md`, `FINAL_QC_REPORT.md`, `AUDIO_DESIGN.md`, `AUDIO_PROPOSALS.md` ni `STATUS.md` salvo pedido explícito. `audio/SOUND_MANIFEST.md` es generado por `kit/audio.js`.
- Estado técnico (aprobaciones, frames, artefactos, QC, entrega): se consulta con `node kit/status.js --project projects/<slug> --json` y en los registros (`renders/.approval.json`, manifiestos, `.encodes.json`, `renders/qc/`, `renders/runs.jsonl`) (`docs/GUIA.md` §11, §16).
- Reportá al usuario en 4–6 líneas (estado, hallazgos, siguiente paso). En entregas: duración, frames, resolución, loudness y true peak cuando correspondan, tamaño y MD5.

## 8. Reglas operativas para futuras producciones

- **Cronómetro desde el inicio:** inicializá `projects/<slug>/production_metrics.json` al comenzar la producción, antes del análisis del proyecto y del diagnóstico técnico. Registrá timestamps reales al iniciar y finalizar cada etapa. No reconstruyas tiempos con `mtime` ni los estimes retrospectivamente. Las etapas no ejecutadas deben figurar como omitidas y sin duración ficticia; una etapa en curso no se presenta como completada.
- **Política de ejecución de tests:** si solo trabajás dentro de `projects/` y no modificaste código del motor (`kit/`), dependencias ni tests, no ejecutes `pnpm test` completo. Ejecutá `pnpm test` únicamente cuando edites `kit/`, dependencias o `tests/`.
- **Orden de sincronización de audio:** como primer paso del análisis de locución, ejecutá `node kit/audio-cues.js --project <slug>` para generar `audio/locution_cues.json` antes de redactar `timeline.json`. Usá `major_pauses` y `minor_pauses` para ubicar los saltos de párrafo e internos, pero anclá el corte o reveal visual en `speech_regions[].video_start_frame` (donde empieza realmente la siguiente frase, no en el punto medio `video_cut_frame`), salvo que busques un anticipo deliberado. No cortes una frase por la mera presencia de un silencio breve.
- **Pre-revisión visual:** ejecutá las comprobaciones livianas disponibles (`lint-scenes.js` y `render --profile explore`) antes de generar la hoja oficial con `contact.js`. No regeneres la hoja completa para corregir errores básicos detectables por código o validaciones existentes. No afirmes que verificaste colisiones o márgenes de forma automática mientras no exista una comprobación real que lo respalde.
- **Validación de audio diferida:** ejecutá `audio.js --strict` una sola vez después de congelar las mezclas WAV y `audio-manifest.json`. No lo re-ejecutes tras ediciones menores de documentación.
- **Plantillas de serie (`docs/series/`):** Si el prompt indica que la producción pertenece a una serie (por ejemplo `ARCHIVO`), leer `docs/series/<serie>.md` antes de definir `timeline.json`, construir `scene/` o mezclar audio, y respetar su estructura narrativa y visual.
