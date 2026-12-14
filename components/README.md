# Componentes

Escenas base para copiar, no para importar. Cada proyecto nace con `scene-starter` y después evoluciona libremente.

## Disponibles

- `scene-starter/` — apertura, cuerpo y cierre; 9:16 y 16:9; título desde `project.json → elements.main_title` (`data-el="main_title"`), textos de apoyo desde `content`; sin metadatos, timecodes ni HUD.
- `soundboard/` — interfaz local offline opcional para escuchar efectos y comparar mezclas. **No se copia por defecto**; usarla solo si el usuario la pide explícitamente.

## Cómo sumar un componente

1. Hacé el plano en un proyecto real.
2. Si se repite en otro video, copiá la escena o el bloque a `components/<nombre>/`.
3. Documentá qué espera del `project.json`.

No agregues componentes “por si acaso”. Se crean cuando ya se repitieron al menos dos veces.
