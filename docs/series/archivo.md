# Serie: ARCHIVO (`lo-que-dicen`)

Formato documental breve sobre personajes, hechos o expedientes históricos/políticos de Argentina, diseñado para vertical `1080×1920` a `30 fps`.

## 1. Estructura narrativa (7 escenas · ~55–65 s)
1. **Gancho / Desenlace (`01`):** Arranca por el final, la contradicción o el dato judicial/histórico más fuerte. No empezar con biografía cronológica.
2. **Origen / Contraste (`02`):** Salto hacia atrás en el tiempo mostrando de dónde venía el personaje o el hecho.
3. **Ascenso / Promesa (`03`):** El momento de máxima exposición, promesa pública o punto de inflexión (ideal para recorte de diario en papel hueso `#F4F1EA` con sello rojo).
4. **Giro / Transformación (`04`):** Placa tipográfica de hitos clave, cifras o medidas concretas con fechas en rojo `#C8102E`.
5. **Sombras / Controversias (`05`):** Composición tipo expediente dividido (2 fotos B&N a la izquierda + 3 fichas técnicas en `IBM Plex Mono` de `35 px` a la derecha).
6. **Veredicto dividido + Pregunta (`06`):** Síntesis neutral de dos líneas en `Anton` blanco `#FFFFFF` + pregunta abierta al espectador en rojo `#C8102E` (sincronizada con el inicio exacto de la pregunta en la voz, con `line-height >= 1.15` para que tildes y signos no toquen la línea superior).
7. **Cierre institucional (`07` · `1,5 s`):** Fondo `#121212` limpio con isotipo rojo centrado y `@loquedicen.ar` en `#F4F1EA`.

## 2. Reglas técnicas y aprendizajes probados
- **Respiro inicial obligatorio (`1,0 s` / `30 frames`):** La Escena 01 arranca activa en el frame `0` (foto B&N, etiqueta superior `ARCHIVO XX · CATEGORÍA`, fecha gigante en rojo y regla), mientras la locución entra recién en el frame `30` (`1,000 s`) para evitar que la primera palabra salga mordida en reproductores de redes.
- **Paleta y tipografía (`--brand lo-que-dicen`):** Fondo `#121212` + `grain.png`, titulares en `Anton` (`#FFFFFF` / `#F4F1EA`), fichas técnicas en `IBM Plex Mono`, acentos en `#C8102E` (máximo 10% del cuadro).
- **Tratamiento visual:** Todas las fotografías históricas en escala de grises (B&N) con contraste editorial, viñeta oscura y movimiento Ken Burns sutil. Variar escala y densidad entre placas para evitar efecto diapositiva.
- **Audio estándar:** Mezcla recomendada `A_editorial.wav` (cama rítmica firme con ducking sobre voz + golpes sutiles en cambios de fecha/sello) normalizada a `-14,0 LUFS` y true peak `<= -1,1 dBTP`.
- **Rigor documental:** Verificar fechas, cargos y estados procesales antes de grabar la locución. Registrar autor/licencia de fotos externas para incluir en la descripción del posteo (no sobreimprimir créditos en pantalla).