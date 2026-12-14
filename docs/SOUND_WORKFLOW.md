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
const fps = timeline.fps;                 // 30
const frame = timeline.protagonists[0].start; // 240
const seconds = frame / fps;              // 8.0
const delayMs = Math.round((frame / fps) * 1000); // 8000
```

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
    audio-manifest.json  datos estructurados
    SOUND_MANIFEST.md    registro humano y legal
    README.md
```

Reglas:

- `sources/` y `selected/` no se mezclan: lo aprobado vive en `selected/`.
- `candidates/` se limpia o archiva después de decidir.
- `licenses/` guarda la prueba, no solo la URL.
- `mixes/` contiene solo WAV 48 kHz estéreo.
- Todo archivo de `candidates/`, `selected/` y `mixes/` debe estar registrado.
- El scaffold no crea soundboard HTML por defecto.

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

`--strict` falla si:

- hay menos de 8 o más de 25 muestras;
- falta un archivo registrado o hay uno sin registrar;
- falta licencia, fuente, URL, respaldo o uso comercial;
- falta frame o escena en una muestra;
- hay menos de 3 o más de 5 mezclas;
- una mezcla no es WAV 48 kHz estéreo;
- una mezcla no dura lo mismo que el video;
- loudness fuera de −15..−13 LUFS o true peak > −1.0 dBTP.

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
9. Ejecutar `node kit/audio.js --project ... --strict`.
10. Entregar los WAV en carpeta y esperar elección. Sin soundboard salvo pedido.
11. Apuntar `project.json` a la mezcla elegida:

```json
"audio": { "mix": "audio/mixes/mix_elegida.wav" }
```

12. Renderizar y encodear el master visual si aún no existe.
13. Multiplexar el audio aprobado sin re-renderizar:

```powershell
node kit/mux-audio.js --project projects/<slug>
```

14. Verificar loudness y true peak del MP4 final con `node kit/qc.js`.

---

## 9. Handoff al video

- El video no conoce detalles del diseño sonoro: solo recibe una mezcla.
- Si el master ya existe, **no se vuelve a abrir el navegador ni se re-renderizan frames**.
- `kit/mux-audio.js` usa `-c:v copy` y recodifica solo el audio a AAC 192k / 48 kHz.
- `kit/encode.js` puede incorporar audio al crear el master desde cero.
- Si no hay mezcla, el video sale mudo.
- Si cambia un corte visual, se re-sincroniza el audio y se vuelve a mezclar el tramo afectado; después se multiplexa de nuevo.
- El QC mide loudness y true peak del MP4, no del WAV.

---

## 10. Checklist antes de aprobar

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
- [ ] Loudness ≈ −14 LUFS; true peak ≤ −1.0 dBTP.
- [ ] La mezcla elegida está en `project.json`.
- [ ] El MP4 final se multiplexó con `-c:v copy`, sin re-render.
- [ ] Se entiende en auriculares y en parlante de teléfono.
