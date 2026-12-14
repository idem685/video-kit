# FLUJO DE DISEÑO SONORO Y AUDIO

Este documento es obligatorio para cualquier proyecto de `video-kit` que incluya sonido: efectos, ambiente, música, locución o mezcla final.

El audio no se agrega al final para “tapar” el video. Se diseña como una arquitectura coherente, sincronizada al frame y verificable.

---

## 1. Principio de identidad sonora

Cada pieza tiene una identidad sonora propia:

- una base (ambiente, drone, pulso o silencio deliberado);
- acentos (impactos, clicks, golpes secos);
- transiciones (whooshes, barridos, cortes);
- textura (ruido, aire, sala);
- y silencio como recurso narrativo.

La identidad se define antes de mezclar. No se arma eligiendo sonidos sueltos al azar.

### Sincronización al frame, no a segundos hardcodeados

Todo cue se deriva de `timeline.json` o de la configuración temporal del proyecto:

```js
const fps = timeline.fps;                       // 30
const frame = timeline.shots[0].start;          // frame exacto de un corte/plano/cue
const seconds = frame / fps;                    // 8.0
const delayMs = Math.round((frame / fps) * 1000); // 8000
```

El campo exacto depende de tu timeline (`shots`, `acts`, `cues` o la estructura que use la escena); la fuente de verdad es el frame entero, nunca segundos escritos a mano.

Reglas:

- Nunca escribir `adelay=8000` “a mano” si ese 8000 sale de un frame.
- Si cambia la duración o el orden de escenas, el audio se recalcula.
- Los cortes de audio deben caer en el frame exacto del corte visual.
- Los fades de entrada/salida se calculan en frames o milisegundos derivados del fps.
- Si el proyecto no tiene `timeline.json`, usar los rangos de `project.json` o una timeline propia, pero siempre con frames como fuente de verdad.

---

## 2. Muestras reales y control de licencias

### Prohibición de síntesis como base

No generar tonos matemáticos, ruido blanco ni golpes artificiales con FFmpeg como pista principal. El sonido base debe ser una muestra real:

- acústica;
- orgánica;
- vocal;
- foley;
- cinematográfica.

La síntesis y el procesamiento se permiten como **capa de diseño** sobre muestras reales (envolventes, pitch, EQ, compresión, reverb), nunca como reemplazo de la materia prima.

### Bancos prioritarios

- **Mixkit** — `https://mixkit.co/free-sound-effects/`
- **Pixabay** — `https://pixabay.com/sound-effects/`
- **Freesound** — `https://freesound.org/` (verificar licencia individual)

Para Freesound:

- Aceptar **CC0** sin restricciones.
- Aceptar **CC-BY** solo con atribución registrada y verificable.
- Rechazar CC-BY-NC y cualquier licencia que impida uso comercial.
- Registrar autor, URL del sonido y URL de la licencia.

### Descarga acotada

Seleccionar únicamente entre **8 y 25 muestras clave** que respondan a la textura narrativa real de la pieza.

- No descargar decenas de archivos redundantes.
- No descargar “por si acaso”.
- Si una muestra no entra en la mezcla, se descarta y se registra la decisión.

### Verificación con ffprobe

Cada muestra candidata o seleccionada se verifica:

```powershell
ffprobe -v error -show_entries format=duration,format_name ^
  -show_entries stream=codec_name,sample_rate,channels -of json archivo.wav
```

Registrar duración, sample rate, canales y formato. Los recursos aprobados para mezcla deben estar a 48 kHz.

### Prohibiciones de licencia

- Cero descargas indiscriminadas.
- Cero archivos sin licencia verificable.
- Cero previews recortados o de baja calidad como audio final.
- Cero música de “fondo” sin registrar.

### Manejo de bloqueos de descarga

Si una plataforma bloquea la descarga directa por consola, requiere login o impide automatización:

1. No forzar la descarga.
2. Generar un catálogo estructurado con nombre, URL de escucha, URL de descarga, licencia, uso previsto y frame/escena.
3. Pedir intervención manual para descargar.
4. Guardar el archivo aprobado en `audio/candidates/` o `audio/selected/`.
5. Registrar todo en `SOUND_MANIFEST.md` y en `audio/audio-manifest.json`.

Nunca usar un preview de baja calidad como reemplazo.

---

## 3. Anti-patrones prohibidos

No usar:

- tonos matemáticos, ruido blanco o golpes sintéticos como base;
- sonidos genéricos de videojuegos (monedas, power-ups, lasers);
- notificaciones de sistema (WhatsApp, iOS, Windows);
- whooshes artificiales repetidos sin variación;
- alarmas cliché;
- transiciones corporativas baratas;
- risers genéricos de librería sin diseño;
- saturación en graves;
- clipping o “loudness war”;
- sonidos que no pertenecen al universo de la pieza.

Si un whoosh se repite, variar al menos pitch, filtro, duración o envolvente. Si no se justifica, se elimina.

---

## 4. Exploración comparativa: 3 a 5 mezclas

Antes de aprobar el audio final:

1. Generar **3 a 5 propuestas completas** de mezcla, no fragmentos.
2. Cada propuesta es un WAV a **48 kHz**, estéreo, con la **duración exacta del video**.
3. Normalizar alrededor de **−14 LUFS** y true peak **≤ −1.0 dBTP**.
4. Nombrarlas claro:

```
audio/mixes/A_editorial.wav
audio/mixes/B_cinematico.wav
audio/mixes/C_textura.wav
```

5. Entregar los `.wav` en carpeta para audición inmediata.
6. **No construir ni actualizar un soundboard HTML salvo que el usuario lo pida explícitamente.**
7. Detenerse y esperar la elección humana. No seguir con el master ni con el video hasta tener mezcla ganadora.

El soundboard local existe como recurso opcional (`components/soundboard/`), pero no es parte del flujo por defecto.

---

## 5. Estándar técnico de mezcla

- WAV, **48 kHz**, 24 bit, estéreo.
- Duración exacta del video (mismos frames).
- Niveles balanceados con margen de seguridad.
- Objetivo: **≈ −14 LUFS integrados**, true peak **≤ −1.0 dBTP**.
- Graves limpios: sin barro, sin saturación, sin bombos que tapen la voz.
- Verificar en auriculares y en parlante pequeño de teléfono.
- La voz o el texto en pantalla deben seguir entendiéndose con el audio puesto.
- Fades de entrada/salida en todos los cues para evitar clicks.
- Silencio digital limpio entre eventos cuando corresponda.

### Procesamiento con FFmpeg

La síntesis no se usa como base. Estos comandos son para procesar muestras reales:

```powershell
# Recorte con fades
ffmpeg -i real.wav -ss 0.25 -to 1.10 -af "afade=t=in:st=0:d=0.02,afade=t=out:st=0.80:d=0.05" -ar 48000 out.wav

# Pitch shift (subir ~3 semitonos)
ffmpeg -i real.wav -af "asetrate=48000*1.1892,aresample=48000,atempo=0.8409" out.wav

# Ecualización: limpiar graves y abrir aire
ffmpeg -i real.wav -af "highpass=f=90,lowpass=f=16000,equalizer=f=250:t=q:w=1:g=-2" out.wav

# Compresión suave
ffmpeg -i real.wav -af "acompressor=threshold=-18dB:ratio=3:attack=8:release=120:makeup=2" out.wav

# Espacio/reverb simple
ffmpeg -i real.wav -af "aecho=0.7:0.6:60|120:0.25|0.15" out.wav

# Reverb por convolución (requiere impulso)
ffmpeg -i real.wav -i impulso.wav -filter_complex "[0:a][1:a]afir=dry=8:wet=4" out.wav

# Medición de loudness
ffmpeg -hide_banner -i mix.wav -af ebur128=peak=true -f null NUL
```

No usar estos comandos como receta fija: son punto de partida. El criterio es la escucha y la medición.

---

## 6. Estructura estándar de audio por proyecto

```
projects/<slug>/
  audio/
    sources/             muestras originales
    candidates/          descargas en evaluación
    selected/            recursos aprobados
    mixes/               3-5 propuestas y mezcla final en WAV 48 kHz
    licenses/            respaldos de licencia (PDF, TXT, capturas)
    audio-manifest.json  datos estructurados (lo crea el scaffold)
    SOUND_MANIFEST.md    generado por `node kit/audio.js` (no se edita a mano)
```

Reglas:

- `sources/` y `selected/` no se mezclan: lo aprobado vive en `selected/`.
- `candidates/` se limpia o archiva después de decidir.
- `licenses/` guarda la prueba, no solo la URL.
- `mixes/` contiene solo WAV 48 kHz estéreo.
- Todo archivo de `candidates/`, `selected/` y `mixes/` debe estar registrado.
- El scaffold no crea soundboard HTML ni `SOUND_MANIFEST.md` por defecto: el manifiesto se genera con `kit/audio.js`.

---

## 7. `SOUND_MANIFEST.md` y `audio-manifest.json`

`SOUND_MANIFEST.md` es un artefacto generado (registro legal/técnico). El resumen narrativo y la tabla corta de fuentes viven en el único `PROJECT.md` del proyecto; no crear reportes de audio separados.

Cada muestra candidata o seleccionada debe registrar:

| Campo | Obligatorio |
|---|---|
| Nombre original | Sí |
| Autor / fuente | Sí |
| URL de origen | Sí |
| Duración | Sí |
| Formato | Sí |
| Sample rate / canales | Sí |
| Licencia exacta | Sí |
| Uso comercial habilitado | Sí |
| Archivo de licencia (respaldo local) | Sí |
| Frame / escena | Sí |
| Justificación de uso | Sí |
| Archivo local | Sí |

El manifiesto se genera desde `audio/audio-manifest.json` con:

```powershell
node kit/audio.js --project projects/<slug>
```

### Ejemplo de `audio-manifest.json`

```json
{
  "project": "mi-video",
  "fps": 30,
  "entries": [
    {
      "file": "selected/whoosh_real_01.wav",
      "name": "Whoosh de entrada",
      "source": "Mixkit",
      "author": "",
      "url": "https://mixkit.co/free-sound-effects/...",
      "license": "Mixkit Free License",
      "license_file": "licenses/mixkit_whoosh_real_01.txt",
      "commercial": true,
      "frame": 240,
      "scene": "Testimonio 01",
      "note": "Marca el corte al primer testimonio"
    }
  ],
  "mixes": [
    { "file": "mixes/A_editorial.wav", "name": "Propuesta A", "note": "Base seca" },
    { "file": "mixes/B_cinematico.wav", "name": "Propuesta B", "note": "Con textura" },
    { "file": "mixes/C_textura.wav", "name": "Propuesta C", "note": "Más aire" }
  ]
}
```

Los `file` son relativos a `audio/`. Los frames salen de la timeline, no de segundos escritos a mano.

Para validar sin generar:

```powershell
node kit/audio.js --project projects/<slug> --strict
```

`--strict` (flujo completo de diseño sonoro) falla con exit 1 si hay cualquier pendiente; comportamiento real de `kit/audio.js`:

- hay menos de 8 o más de 25 muestras en `entries`;
- falta un campo obligatorio de una muestra: `file`, `name`, `source`, `url`, `license`, `license_file`, `scene`, `note`; o `commercial` no es `true`; o `frame` no es número ≥0 o cae fuera de la timeline;
- falta un archivo registrado, no existe su `license_file`, o hay archivos de audio sin registrar en `candidates/`, `selected/` o `mixes/`;
- una muestra en `selected/` no está a 48 kHz;
- hay menos de 3 o más de 5 mezclas;
- una mezcla no existe o no se puede leer, no es WAV, no es 48 kHz, no es estéreo, o dura más/menos de 0.05 s respecto de la duración del proyecto;
- loudness fuera de −15..−13 LUFS o true peak > −1.0 dBTP en una mezcla;
- `project` o `fps` del manifiesto no coinciden con `project.json` (aviso).

Notas: `audio.js` **no** verifica la profundidad de bits (24 bit es estándar de entrega, no control automático). Sin `--strict`, `audio.js` no falla: informa los mismos pendientes, mide las mezclas registradas y genera `SOUND_MANIFEST.md` igual. El loudness se mide sobre las mezclas WAV listadas en `audio-manifest.json` (con `ffmpeg ebur128=peak=true`); no mide el MP4 final.

---

## 8. Flujo de trabajo paso a paso

1. Leer `timeline.json` / `project.json` y listar los cues con frame exacto.
2. Definir la identidad sonora: base, acentos, transiciones, textura, silencio.
3. Buscar entre 8 y 25 muestras reales; verificar con `ffprobe`.
4. Registrar cada muestra en `audio/audio-manifest.json`.
5. Guardar licencias en `audio/licenses/`.
6. Procesar en FFmpeg si hace falta (siempre sobre muestras reales).
7. Aprobar recursos y moverlos a `audio/selected/`.
8. Armar 3–5 mezclas completas en `audio/mixes/`.
9. Ejecutar `node kit/audio.js --project ... --strict` (flujo completo; ver §7 para las reglas exactas).
10. Entregar los WAV en carpeta y esperar elección. Sin soundboard salvo pedido.
11. Apuntar `project.json` a la mezcla elegida **antes de aprobar el draft**:

```json
"audio": { "mix": "audio/mixes/mix_elegida.wav" }
```

12. **Draft (etapa 3):** con contact aprobado, `render --profile draft` → `encode --profile draft` (incluye la mezcla) → verificar el MP4 draft con `ffprobe`/`ffmpeg ebur128` y mostrar el video junto con los valores de loudness/true peak de la mezcla → con el OK del usuario, `approve --stage draft`. La aprobación de draft fija el SHA1 de la mezcla; si después cambiás la mezcla, el draft caduca: re-encodeá el draft (los frames se reutilizan por caché) y pedí nueva aprobación. (El QC de video valida resolución nativa: sobre un draft 540×960 reporta falla de resolución esperada; se usa sobre el master.)
13. **Master (etapa 4):** con el draft aprobado, `render --profile master` → `encode --profile master` (incluye la mezcla aprobada) → QC con `--loudness`. El master ya sale con audio; `mux-audio.js` solo hace falta para re-multiplexar/reemplazar audio aprobado sobre un master existente (por ejemplo, un MP4 mudo o una nueva copia), sin re-renderizar frames, y exige draft vigente con la misma mezcla:

```powershell
node kit/mux-audio.js --project projects/<slug>
# para reemplazar el master canónico con respaldo/verificación/restauración:
node kit/mux-audio.js --project projects/<slug> --replace
```

14. Verificar el MP4 final:
    - `node kit/qc.js --project projects/<slug> --loudness` (QC individual: identidad, perfil, loudness y true peak del audio del MP4; mide o reutiliza `ebur128` y escribe `validation_status`).
    - `node kit/status.js --project projects/<slug> --json` → confirmar `delivery.verified === true` y revisar `next_allowed`.
    - **Fallback manual** solo si `qc.js --loudness` no pudo medir o se requiere comprobación independiente:

```powershell
ffmpeg -hide_banner -i renders/entrega/<slug>.mp4 -af ebur128=peak=true -f null NUL
```

    En la salida manual, leer `I:` (LUFS integrado) y `Peak:` (true peak) del resumen final. Reportar los valores junto al resto de la entrega. Si `mux-audio.js --replace` cambió el master, hay que repetir `qc.js --loudness` sobre el archivo nuevo.

---

## 9. Handoff al video

- El video no conoce detalles del diseño sonoro: solo recibe una mezcla.
- Si el master ya existe, **no se vuelve a abrir el navegador ni se re-renderizan frames**.
- `kit/mux-audio.js` usa `-c:v copy` y recodifica solo el audio a AAC 192k / 48 kHz. Exige aprobación de draft vigente con la misma mezcla; no sirve para colar una mezcla no aprobada. Toda salida se registra como `operation: "mux"` en `.encodes.json` + sidecar; `--replace` reemplaza el master canónico con temporal verificado por `ffprobe`/SHA1, respaldo `.bak`, registro y restauración ante fallo.
- `kit/encode.js` incorpora la mezcla configurada en `audio.mix` al crear el draft y el master; si no hay mezcla, el video sale mudo.
- Si cambia un corte visual, cambia el `visual_hash`: se invalida el draft aprobado; hay que re-sincronizar el audio, re-mezclar y repetir draft/aprobación antes del master.
- El QC individual (`node kit/qc.js --project ... --loudness`) mide o reutiliza loudness y true peak del MP4 final y registra `validation_status`; `qc --strict` es solo para lotes de más de 2 videos. La medición manual con `ffmpeg ebur128` queda como fallback (§8 paso 14). Las mediciones de la mezcla WAV las registra `kit/audio.js` en `SOUND_MANIFEST.md`.

---

## 10. Checklist antes de aprobar (flujo completo)

- [ ] Todos los cues están al frame correcto.
- [ ] No hay segundos hardcodeados que deban venir de la timeline.
- [ ] La base sonora son muestras reales, no tonos ni ruido sintetizado.
- [ ] Hay entre 8 y 25 muestras clave registradas.
- [ ] Cada archivo tiene licencia, fuente y respaldo local.
- [ ] No hay previews de baja calidad como audio final.
- [ ] No hay sonidos genéricos de juego, notificaciones ni alarmas cliché.
- [ ] Los whooshes repetidos varían.
- [ ] Hay 3–5 mezclas completas en WAV 48 kHz estéreo.
- [ ] Cada mezcla dura exactamente lo mismo que el video.
- [ ] Loudness ≈ −14 LUFS; true peak ≤ −1.0 dBTP medidos.
- [ ] La mezcla elegida está en `project.json` **antes** de aprobar el draft.
- [ ] Draft aprobado con esa mezcla; master encodado con esa mezcla (mux solo si hizo falta re-multiplexar sin re-render; `--replace` con respaldo si se reemplaza el canónico).
- [ ] Loudness/true peak del MP4 final verificados con `qc.js --loudness` (o fallback manual) y reportados; `status.js` confirma `delivery.verified`.
- [ ] Se entiende en auriculares y en parlante de teléfono.

---

## 11. Procedimiento simplificado: solo locución provista, sin diseño sonoro

Aplica cuando la pieza usa **únicamente locución/voz provista** (por el usuario o una fuente narrativa) y **no** requiere diseño sonoro creado: sin música, efectos, ambiente diseñado, ni selección entre propuestas de mezcla. Si hay cualquier capa diseñada, aplica el flujo completo §1–§10.

### 11.1 Qué exime y qué no

| Aspecto | Flujo completo | Procedimiento simplificado |
|---|---|---|
| Identidad sonora con capas (base/acentos/transiciones/textura) | Obligatoria | **No aplica** |
| 8–25 muestras de banco | Obligatorio | **No aplica** (alcanza registrar la locución provista) |
| 3–5 mezclas completas para elección | Obligatorio | **No aplica** (hay una mezcla final) |
| `audio.js --strict` como gate | Obligatorio | **No aplica como gate** (falla por conteos; ver §11.3) |
| Locución real, no sintetizada como base | Obligatorio | **Obligatorio** |
| No alterar velocidad/tono/timbre de la locución sin pedido | Obligatorio | **Obligatorio** |
| Registro en `audio/audio-manifest.json` + `SOUND_MANIFEST.md` | Obligatorio | **Obligatorio** (con lo que exista; ver §11.2) |
| Mezcla final WAV 48 kHz, estéreo, duración del video (±0.05 s) | Obligatorio | **Obligatorio** |
| Loudness ≈ −14 LUFS (rango −15..−13) y true peak ≤ −1.0 dBTP | Obligatorio | **Obligatorio** (medido y reportado) |
| Gates de aprobación contact → draft → master | Obligatorio | **Obligatorio** (sin cambios) |
| QC del MP4 final (`qc --loudness`) | Obligatorio | **Obligatorio** |
| Loudness/true peak del MP4 final | Medido y reportado | **Medido con `qc.js --loudness`** (o fallback manual) y reportado |
| `qc --strict` | Solo lotes >2 videos | **No aplica** en pieza individual |
| Licencias | Muestras de banco con respaldo | Documentar el origen de la locución tal cual; si la licencia no es verificable, reportarlo como pendiente editorial (no inventar) |

### 11.2 Qué herramientas validan realmente

| Control | Herramienta | ¿Automático? |
|---|---|---|
| Duración, formato, sample rate y canales de locución y mezcla | `ffprobe` (manual) · `kit/audio.js` (automático sobre los `file` registrados en el manifiesto) | Parcial: `audio.js` lo vuelca en `SOUND_MANIFEST.md`; no bloquea sin `--strict` |
| Duración de la mezcla vs. video (±0.05 s), WAV, 48 kHz, estéreo | `kit/audio.js` (aviso) | Automático (aviso, no bloquea sin `--strict`) |
| Loudness y true peak de la mezcla | `kit/audio.js` (mide cada mezcla registrada con `ebur128` y lo escribe en `SOUND_MANIFEST.md`) o `ffmpeg ebur128` manual | Automático si la mezcla está en `audio-manifest.json → mixes`; los límites (−15..−13 / ≤ −1.0) solo **fallan** con `--strict`, que en este procedimiento no se usa como gate → el agente debe **leer y reportar** los valores |
| Loudness y true peak del MP4 final | `node kit/qc.js --project ... --loudness` (mide o reutiliza `ebur128` del MP4; `--strict` solo lotes) | **Automático**; `ffmpeg ebur128` manual queda como fallback si QC no pudo medir |
| Resolución, fps, duración, pista de audio del MP4 final | `node kit/qc.js --project ... --loudness` (o rápido), sobre el MP4 final a resolución nativa | Automático (un draft 540×960 reporta falla de resolución esperada) |
| Gates de draft/master y coincidencia de mezcla | `approve.js`, `render.js`, `encode.js`, `mux-audio.js` | Automático |

`kit/audio.js --strict` **no debe usarse como gate** en este procedimiento: con 0–1 muestras y 1 mezcla siempre reporta pendientes por conteo (8–25 muestras, 3–5 mezclas). No significa que el audio esté mal: significa que no aplica el flujo de diseño sonoro.

### 11.3 Paso a paso

1. **Guardar archivos.** Copiá la locución original sin modificar a `audio/sources/`. Generá/guardá la mezcla final en `audio/mixes/<nombre>.wav` (WAV 48 kHz estéreo, 24 bit recomendado — `audio.js` no verifica bit depth —, duración exacta del video). Si procesaste la locución (fades, EQ, normalización), hacelo sobre muestras reales y registrá qué se hizo.
2. **Registrar en `audio/audio-manifest.json`.**
   - `entries`: la locución provista con los campos que puedas completar honestamente (`file`, `name`, `source`, `url` si existe, `license`, `license_file` si hay respaldo local, `commercial`, `frame`, `scene`, `note`). Si un campo no existe o no se puede verificar, dejalo vacío y reportalo como pendiente; no inventes licencias.
   - `mixes`: `{ "file": "mixes/<nombre>.wav", "name": "Mezcla final", "note": "Locución provista" }`.
   - Los `file` son relativos a `audio/`.
3. **Generar manifiesto y medir la mezcla:**
   ```powershell
   node kit/audio.js --project projects/<slug>
   ```
   Genera `audio/SOUND_MANIFEST.md`, inspecciona los archivos registrados y escribe duración/SR/canales/LUFS/true peak de la mezcla. Los avisos por cantidad de muestras/mezclas son esperados y no bloquean este procedimiento; los avisos de formato, sample rate, canales, duración o loudness/peak de la mezcla sí deben corregirse antes de seguir.
4. **Leer y reportar los resultados de la mezcla** (sin repetir la medición si no cambió el archivo):
   - Usá los valores que `node kit/audio.js` ya midió y escribió en `audio/SOUND_MANIFEST.md` (duración, SR/canales, LUFS integrado y true peak). Dejá constancia en el reporte al usuario de esos resultados y del criterio: WAV 48 kHz estéreo, duración = duración del video (±0.05 s), LUFS integrado ≈ −14 (rango −15..−13), true peak ≤ −1.0 dBTP.
   - No hace falta repetir `ffprobe`/`ffmpeg ebur128` sobre la misma mezcla si `audio.js` pudo inspeccionarla y medirla correctamente y el archivo no cambió. Ejecutá la verificación manual solo como fallback si `audio.js` no pudo medir el archivo, si necesitás una comprobación independiente o si la mezcla se modificó después de generar el manifiesto.
   - Si la mezcla no cumple el criterio, corregila y repetí 3–4 (regenerando `SOUND_MANIFEST.md`).
5. **Declarar la mezcla antes del draft** en `project.json`: `"audio": { "mix": "audio/mixes/<nombre>.wav" }`.
6. **Draft (etapa 3):** render draft → encode draft (`--profile draft --ext jpg`, incluye el audio) → verificar el MP4 draft con `ffprobe` y mostrar video + valores de loudness/peak de la mezcla → con el OK explícito del usuario, `approve --stage draft`. (No uses `qc.js` rápido sobre el draft: valida resolución nativa y va a reportar 540×960 como falla esperada.)
7. **Master (etapa 4):** render master → encode master (`--profile master --ext png`, incluye el audio) → QC con `--loudness`:
   ```powershell
   node kit/qc.js --project projects/<slug> --loudness
   node kit/status.js --project projects/<slug> --json
   ```
   Confirmar `validation_status: "validated"` y `delivery.verified === true` (si el proyecto no tiene audio, `partial` también es aceptable según QC).
8. **Loudness/true peak del MP4 final:** los mide o reutiliza `qc.js --loudness` sobre el audio del MP4 (verificá `measurements.loudness.status`). Si configurás `project.json → qc` se aplican umbrales; si no, se informan los valores sin inventar objetivos. Si el MP4 no cumple el criterio operativo (−15..−13 LUFS, true peak ≤ −1.0 dBTP), revisar la mezcla y re-encodear (la compresión AAC puede variar levemente el true peak). **Fallback manual** solo si `qc.js --loudness` no pudo medir:
   ```powershell
   ffmpeg -hide_banner -i renders/entrega/<slug>.mp4 -af ebur128=peak=true -f null NUL
   ```
   Tras un `mux-audio.js --replace`, repetir `qc.js --loudness` porque cambia el SHA1 del master.
9. **Mux:** solo si hace falta re-multiplexar/reemplazar el audio aprobado sobre un master existente; `mux-audio.js` exige draft vigente con esa misma mezcla, no re-renderiza frames y registra `operation: "mux"`. Para reemplazar el master canónico usar `--replace` (respaldo/verificación/restauración) y volver a correr `qc.js --loudness`.
10. **Dejar registro en `PROJECT.md` (sección Audio):** indicar “Procedimiento aplicado: simplificado (locución provista)”, qué controles se ejecutaron y sus resultados (o dónde están: `SOUND_MANIFEST.md` / reporte), y que no aplican: identidad sonora con capas, 8–25 muestras, 3–5 mezclas, soundboard. En el chat, reportar loudness y true peak medidos.

### 11.4 Checklist antes de aprobar (simplificado)

- [ ] La locución provista es real y no fue sintetizada como base; no se alteró su interpretación sin pedido.
- [ ] `audio/sources/` conserva el original; la mezcla final está en `audio/mixes/` como WAV 48 kHz estéreo de duración exacta (±0.05 s).
- [ ] `audio-manifest.json` registra locución y mezcla; `node kit/audio.js` generó `SOUND_MANIFEST.md` sin avisos de formato/duración/loudness/peak en la mezcla.
- [ ] Loudness de la mezcla ≈ −14 LUFS (−15..−13) y true peak ≤ −1.0 dBTP medidos y reportados.
- [ ] `project.json → audio.mix` apunta a la mezcla **antes** del draft.
- [ ] Draft aprobado explícitamente; master encodado con la misma mezcla; QC `--loudness` con `validation_status: "validated"` (o `partial` si no hay audio) y `delivery.verified === true` en `status.js`.
- [ ] Loudness/true peak del MP4 final medidos con `qc.js --loudness` (o fallback `ffmpeg ebur128`) y reportados.
- [ ] `PROJECT.md` documenta el procedimiento simplificado, controles ejecutados y los que no aplican.
- [ ] Origen/licencia de la locución documentado tal cual; si no es verificable, reportado como pendiente.
