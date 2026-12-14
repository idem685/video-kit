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

## 2. Fuentes permitidas y control de licencias

### Bancos prioritarios

- **Mixkit** — `https://mixkit.co/free-sound-effects/`
- **Pixabay** — `https://pixabay.com/sound-effects/`
- **Freesound** — `https://freesound.org/` (verificar licencia individual)

Para Freesound:

- Aceptar **CC0** sin restricciones.
- Aceptar **CC-BY** solo con atribución registrada y verificable.
- Rechazar CC-BY-NC y cualquier licencia que impida uso comercial.
- Registrar autor, URL del sonido y URL de la licencia.

### Síntesis y procesamiento propio

Combinar bancos con síntesis y procesamiento en **FFmpeg**:

- envolventes y fades;
- pitch shift;
- ecualización;
- compresión;
- reverberación;
- saturación suave;
- edición de textura y sala.

No se permite concatenar archivos crudos sin diseño. Un whoosh de banco puede ser la materia prima, no el resultado final.

### Prohibiciones de licencia

- Cero descargas indiscriminadas.
- Cero archivos sin licencia verificable.
- Cero previews recortados o de baja calidad como audio final.
- Cero música de “fondo” sin registrar.

### Manejo de bloqueos de descarga

Si una plataforma bloquea la descarga directa por consola, requiere login o impide automatización:

1. No forzar la descarga.
2. Generar un catálogo estructurado con:
   - nombre del sonido;
   - URL de escucha;
   - URL de descarga;
   - licencia;
   - uso previsto;
   - frame/escena.
3. Pedir intervención manual para descargar.
4. Guardar el archivo aprobado en `audio/candidates/` o `audio/selected/`.
5. Registrar todo en `SOUND_MANIFEST.md` y en `audio/soundboard.json`.

Nunca usar un preview de baja calidad como reemplazo.

---

## 3. Anti-patrones prohibidos

No usar:

- sonidos genéricos de videojuegos (monedas, power-ups, lasers);
- notificaciones de sistema (WhatsApp, iOS, Windows);
- whooshes artificiales repetidos sin variación (el mismo whoosh 6 veces seguidas);
- alarmas cliché;
- transiciones corporativas baratas;
- risers genéricos de librería sin diseño;
- saturación en graves;
- clipping o “loudness war”;
- sonidos que no pertenecen al universo de la pieza.

Si un whoosh se repite, variar al menos pitch, filtro, duración o envolvente. Si no se justifica, se elimina.

---

## 4. Exploración comparativa y soundboard local

Antes de aprobar el audio final:

1. Generar **2 o 3 propuestas completas** de mezcla, no fragmentos.
2. Cada propuesta es un WAV a **48 kHz** sincronizado con los frames del proyecto.
3. Nombrarlas claro:

```
audio/mixes/mix_A_base_seca.wav
audio/mixes/mix_B_textura.wav
audio/mixes/mix_C_impactos.wav
```

4. Construir o actualizar el soundboard del proyecto:

```
lib/soundboard.html
lib/soundboard.js
audio/soundboard-data.js
```

5. Abrir `lib/soundboard.html` en el navegador. Es 100% offline: no usa CDN, fuentes externas ni servidor.
6. Reproducir efectos individuales, ver origen, licencia, frame y escena.
7. Comparar las mezclas completas A/B/C antes de renderizar el video.

El soundboard no reemplaza el manifiesto: lo visualiza.

---

## 5. Estándar técnico de mezcla

- WAV, **48 kHz**, 24 bit, estéreo.
- Niveles balanceados con margen de seguridad.
- Objetivo recomendado: **−14 LUFS integrados**, true peak **≤ −1.5 dBTP**.
- Ajustar al estándar del proyecto si existe uno definido.
- Graves limpios: sin barro, sin saturación, sin bombos que tapen la voz.
- Verificar en auriculares y en parlante pequeño de teléfono.
- La voz o el texto en pantalla deben seguir entendiéndose con el audio puesto.
- Fades de entrada/salida en todos los cues para evitar clicks.
- Silencio digital limpio entre eventos cuando corresponda.

### Procesamiento con FFmpeg

Ejemplos de referencia (ajustar valores por oído y medición):

```powershell
# Recorte con fades
ffmpeg -i raw.wav -ss 0.25 -to 1.10 -af "afade=t=in:st=0:d=0.02,afade=t=out:st=0.80:d=0.05" -ar 48000 out.wav

# Pitch shift (subir ~3 semitonos)
ffmpeg -i raw.wav -af "asetrate=48000*1.1892,aresample=48000,atempo=0.8409" out.wav

# Ecualización: limpiar graves y abrir aire
ffmpeg -i raw.wav -af "highpass=f=90,lowpass=f=16000,equalizer=f=250:t=q:w=1:g=-2" out.wav

# Compresión suave
ffmpeg -i raw.wav -af "acompressor=threshold=-18dB:ratio=3:attack=8:release=120:makeup=2" out.wav

# Espacio/reverb simple
ffmpeg -i raw.wav -af "aecho=0.7:0.6:60|120:0.25|0.15" out.wav

# Reverb por convolución (requiere impulso)
ffmpeg -i raw.wav -i impulso.wav -filter_complex "[0:a][1:a]afir=dry=8:wet=4" out.wav

# Medición de loudness
ffmpeg -hide_banner -i mix.wav -af ebur128=peak=true -f null NUL
```

No usar estos comandos como receta fija: son punto de partida. El criterio es la escucha y la medición.

---

## 6. Estructura estándar de audio por proyecto

```
projects/<slug>/
  audio/
    sources/          librería base y síntesis propia
    candidates/       descargas en evaluación
    selected/         recursos aprobados
    mixes/            propuestas completas y mezcla final en WAV 48 kHz
    licenses/         respaldos de licencia (PDF, TXT, capturas)
    soundboard.json   datos estructurados para el soundboard
    soundboard-data.js generado por kit/audio.js
    SOUND_MANIFEST.md  registro humano y legal
    README.md
  lib/
    soundboard.html
    soundboard.js
```

Reglas:

- El scaffold copia `components/soundboard/` a `lib/` en cada proyecto nuevo.
- `sources/` y `selected/` no se mezclan: lo aprobado vive en `selected/`.
- `candidates/` se limpia o archiva después de decidir.
- `licenses/` guarda la prueba, no solo la URL.
- `mixes/` contiene solo WAV 48 kHz.
- Todo archivo de `candidates/`, `selected/` y `mixes/` debe estar registrado.

---

## 7. `SOUND_MANIFEST.md`

Cada sonido candidato o seleccionado debe registrar:

| Campo | Obligatorio |
|---|---|
| Nombre original | Sí |
| Autor / fuente | Sí |
| URL de origen | Sí |
| Duración | Sí |
| Formato | Sí |
| Licencia exacta | Sí |
| Uso comercial habilitado | Sí |
| Archivo de licencia (respaldo local) | Sí |
| Frame / escena | Sí |
| Justificación de uso | Sí |
| Archivo local | Sí |

El manifiesto se genera desde `audio/soundboard.json` con:

```powershell
node kit/audio.js --project projects/<slug>
```

### Ejemplo de `soundboard.json`

```json
{
  "project": "mi-video",
  "fps": 30,
  "entries": [
    {
      "file": "selected/whoosh_01.wav",
      "name": "Whoosh de entrada",
      "source": "Mixkit",
      "author": "",
      "url": "https://mixkit.co/free-sound-effects/...",
      "license": "Mixkit Free License",
      "license_file": "licenses/mixkit_whoosh_01.txt",
      "commercial": true,
      "frame": 240,
      "scene": "Testimonio 01",
      "note": "Marca el corte al primer testimonio"
    }
  ],
  "mixes": [
    { "file": "mixes/mix_A.wav", "name": "Propuesta A", "note": "Base seca" },
    { "file": "mixes/mix_B.wav", "name": "Propuesta B", "note": "Con textura" }
  ]
}
```

Los `file` son relativos a `audio/`. Los frames salen de la timeline, no de segundos escritos a mano.

Para validar con salida de error:

```powershell
node kit/audio.js --project projects/<slug> --strict
```

Ojo: `--strict` **no** es un dry-run. `kit/audio.js` siempre regenera `SOUND_MANIFEST.md` y `audio/soundboard-data.js` (con y sin `--strict`); el flag solo cambia el código de salida (1 si hay pendientes). No existe modo de validación sin escritura: si necesitás validar sin tocar archivos, revisá los pendientes que imprime en consola con una corrida normal, asumiendo que el manifiesto se regenera.

`--strict` falla si:

- falta un archivo registrado;
- hay un archivo en `candidates/`, `selected/` o `mixes/` sin registrar;
- falta licencia, fuente, URL o uso comercial;
- falta frame o escena en un efecto;
- una mezcla no es WAV 48 kHz;
- hay menos de 2 mezclas completas.

`audio.js --strict` valida registro, licencias y formato; **no** mide loudness. El loudness/true peak se verifican sobre el MP4 final con `node kit/qc.js --strict`.

---

## 8. Flujo de trabajo paso a paso

1. Leer `timeline.json` / `project.json` y listar los cues con frame exacto.
2. Definir la identidad sonora: base, acentos, transiciones, textura, silencio.
3. Buscar o sintetizar candidatos.
4. Registrar cada candidato en `audio/soundboard.json`.
5. Descargar y guardar licencias en `audio/licenses/`.
6. Procesar en FFmpeg si hace falta.
7. Aprobar recursos y moverlos a `audio/selected/`.
8. Armar 2–3 mezclas completas en `audio/mixes/`.
9. Ejecutar `node kit/audio.js --project ...` para generar manifiesto y datos del soundboard.
10. Abrir `lib/soundboard.html`, revisar efectos y comparar mezclas.
11. Aprobar una mezcla con el usuario.
12. Apuntar `project.json` a la mezcla elegida:

```json
"audio": { "mix": "audio/mixes/mix_elegida.wav" }
```

13. Renderizar y encodear el video. El encode toma ese audio automáticamente.
14. Verificar loudness y true peak en el MP4 final con `node kit/qc.js --strict` (objetivo −14 LUFS ±1,5 LU, true peak ≤ −1,0 dBTP; ajustable por CLI o `qc` en `project.json`).

---

## 9. Handoff al video

- El video no conoce detalles del diseño sonoro: solo recibe una mezcla.
- `kit/encode.js` lee `project.json → audio.mix`.
- Si no hay mezcla, el video sale mudo.
- El QC mide loudness y true peak del MP4, no del WAV.
- Si cambia un corte visual, se re-sincroniza el audio y se vuelve a mezclar el tramo afectado.

---

## 10. Checklist antes de aprobar

- [ ] Todos los cues están al frame correcto.
- [ ] No hay segundos hardcodeados que deban venir de la timeline.
- [ ] Cada archivo tiene licencia y fuente registradas.
- [ ] Las licencias están respaldadas en `audio/licenses/`.
- [ ] No hay previews de baja calidad como audio final.
- [ ] No hay sonidos genéricos de juego, notificaciones ni alarmas cliché.
- [ ] Los whooshes repetidos varían.
- [ ] Hay 2–3 mezclas completas en WAV 48 kHz.
- [ ] El soundboard abre offline y reproduce todo.
- [ ] La mezcla elegida está en `project.json`.
- [ ] No hay clipping; true peak ≤ −1.5 dBTP.
- [ ] Se entiende en auriculares y en parlante de teléfono.
