# PRODUCTION BRIEF — <título de la pieza>

> Plantilla canónica de preproducción para `video-kit`. La completan el usuario y ChatGPT antes de que OpenCode construya el proyecto. Es la **especificación de la producción**: OpenCode la materializa y no reinterpreta decisiones ya aprobadas (guion, orden narrativo, textos, dirección de arte, locución).
>
> Si un dato no está confirmado, escribí `pendiente` y explicalo en "Decisiones pendientes". No inventes rutas, autores, licencias ni permisos.

## 1. Datos técnicos y formato

| Campo | Valor |
|---|---|
| Slug / nombre del proyecto | `pendiente` |
| Objetivo de comunicación | `pendiente` |
| Formato / aspecto | `9x16` / `16x9` |
| Resolución de trabajo y master | `1080×1920` (indicar si es distinta) |
| FPS | `30` |
| Duración estimada | `— s` (referencia de guion/storyboard; si hay audio real, manda la duración real de la mezcla) |
| Duración real del audio / mezcla | `— s` (medida con `ffprobe`; indicar archivo) |
| Zonas seguras | `220 px arriba, 300 px abajo, 64 px laterales` en 1080×1920, o las que se definan |
| Códec / contenedor de entrega | MP4 H.264 `yuv420p` + AAC 48 kHz estéreo (si aplica) |
| Entregables esperados | Master, fuentes editables, brief, créditos, QA, miniatura, versión limpia u otros: `pendiente` |
| Restricciones técnicas particulares | `—` |

## 2. Guion hablado definitivo (intocable por OpenCode)

> Texto literal de la locución aprobada. OpenCode no lo reescribe, resume ni reordena. Si se corrige, se actualiza acá antes de reconstruir.

```text
<pegar acá el guion hablado definitivo, línea por línea>
```

- Archivo de locución provisto: `pendiente` (ruta local o `pendiente`)
- Notas de pronunciación / nombres propios / cifras: `pendiente`
- Licencia / origen de la locución: `pendiente` (no inventar)

## 3. Textos visuales, rótulos y placas aprobados

> Texto que está **autorizado en pantalla** aunque no se pronuncie en la locución. Distinto de lo hablado y de la decisión creativa de composición. Copiar literalmente; respetar mayúsculas, tildes y puntuación.

| ID / ubicación | Texto exacto en pantalla | Tipo | Dónde aparece (acto/plano) | Justificación editorial |
|---|---|---|---|---|
| `TXT_...` | `...` | placa / rótulo / crédito / dato | `pendiente` | `...` |

- Textos prohibidos o que no deben aparecer: `pendiente`
- Fuentes de datos citadas (si hay fechas, cifras, fuentes): `pendiente`

## 4. Mapa de assets

> Convención de carpetas:
> - `candidates/`: recursos candidatos en evaluación (no participan del render ni de `visual_hash`).
> - `assets/`: solo recursos definitivos/asignados que participan de la pieza (todo archivo dentro de `assets/` participa de `visual_hash`; cambiarlo invalida frames y aprobaciones).
>
> El brief describe el ID lógico y el archivo/estado. La identidad de personas, lugares o acontecimientos dudosos debe confirmarla una persona.

| ID lógico | Descripción / qué representa | Archivo local o candidato (`candidates/...` o `assets/...`) | Estado | Fuente | Autor | URL | Licencia | Respaldo de licencia | Uso comercial | Apariciones previstas |
|---|---|---|---|---|---|---|---|---|---|---|
| `IMG_...` | `...` | `pendiente` | disponible / candidato / asignado / descartado | `pendiente` | `pendiente` | `pendiente` | `pendiente` | `pendiente` | `pendiente` | acto/plano |
| `LOGO_...` | `...` | `pendiente` | ... | `pendiente` | `pendiente` | `pendiente` | `pendiente` | `pendiente` | `pendiente` | ... |
| `FONT_...` | tipografía | `pendiente` | ... | `pendiente` | `pendiente` | `pendiente` | `pendiente` | `pendiente` | `pendiente` | — |

- Assets prohibidos o descartados: `pendiente`
- Recursos faltantes conocidos: `pendiente`
- Audio / locución / mezcla: ver §2 y `docs/SOUND_WORKFLOW.md` (el registro legal/técnico vive en `audio/audio-manifest.json`).

## 5. Storyboard / tabla de planos

> Orden narrativo aprobado. Los frames son referencias; si la duración real del audio difiere de la estimada, ajustar rangos manteniendo orden, contenido y jerarquía. No cambiar el orden sin nueva aprobación.

| Acto | Plano | Rango estimado (s o frames) / referencia de audio | Composición / qué se ve | Texto en pantalla (ref. §3) | Asset asociado (ref. §4) | Intención de movimiento | Frame de revisión sugerido |
|---|---|---|---|---|---|---|---|
| `act1` | `s01` | `0–? s` / `pendiente` | `...` | `—` / `TXT_...` | `IMG_...` | `...` | `pendiente` |
| `act1` | `s02` | `?–? s` / `pendiente` | `...` | `...` | `...` | `...` | `pendiente` |

- Apertura: `pendiente`
- Cierre: `pendiente`
- Transiciones previstas: `pendiente`
- Momentos que requieren revisión especial: `pendiente`

## 6. Dirección de arte

- **Paleta:** colores exactos (HEX/RGB) y uso de cada uno: `pendiente`
- **Tipografías:** familias, pesos, tamaños/roles y archivos locales si existen: `pendiente`
- **Retícula / composición:** alineación, márgenes, jerarquía, uso de espacio negativo: `pendiente`
- **Estilo fotográfico / tratamiento de imagen:** recortes, duotono, grano, contraste, color: `pendiente`
- **Recursos gráficos permitidos:** líneas, placas, texturas, marcas, animaciones base: `pendiente`
- **Recursos prohibidos:** imágenes, estilos, efectos, marcas o recursos que no deben usarse: `pendiente`
- **Tratamiento del movimiento:** tipo de entradas/salidas, transiciones, ritmo, qué debe permanecer quieto: `pendiente`
- **Referencias visuales:** `pendiente`

## 7. Restricciones editoriales y factuales

- Enfoque periodístico / tono: `pendiente`
- Límites factuales (qué no afirmar, qué citar, qué evitar): `pendiente`
- Citas, fuentes y atribuciones obligatorias: `pendiente`
- Restricciones legales / de imagen / de publicación: `pendiente`
- Reglas editoriales de `video-kit` aplicables: sin metadatos de producción en pantalla, sin micro-texto decorativo, texto legible y zonas seguras (`docs/GUIA.md §12`).

## 8. Criterios de aprobación

- [ ] Fidelidad a la locución y al guion hablado.
- [ ] Exactitud de todos los textos en pantalla (sin agregar, quitar ni reescribir).
- [ ] Correspondencia entre imágenes y sujetos/contexto (identidad confirmada por persona).
- [ ] Respeto de paleta, tipografías, retícula y dirección de arte.
- [ ] Legibilidad, espacio negativo y zonas seguras.
- [ ] Ausencia de metadatos de producción y micro-texto decorativo.
- [ ] Calidad técnica de video y audio (resolución, fps, duración, loudness/true peak, integridad).
- [ ] Procedencia y derechos de publicación verificados por persona.

## 9. Decisiones pendientes

- `[ ]` `pendiente` (quién decide, qué falta y si bloquea el inicio)

## 10. Notas para OpenCode

- Este brief es la especificación; no reinterpretar guion, textos, orden, paleta ni tipografías.
- Materializar las decisiones aprobadas; si un movimiento obliga a cambiar composición, volver a presentar contact.
- No inventar datos faltantes ni procedencias; preguntar por lo bloqueante.
