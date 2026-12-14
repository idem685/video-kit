# Audio

- Guardá la mezcla final en `audio/mixes/` (WAV 48 kHz estéreo, duración exacta del video; 24 bit recomendado).
- Apuntala en `project.json`:

```json
"audio": { "mix": "audio/mixes/mix.wav" }
```

- El manifiesto legal/técnico se genera con `node kit/audio.js --project projects/demo-horizontal` en `audio/SOUND_MANIFEST.md`.
- Flujo completo de diseño sonoro y procedimiento simplificado (solo locución provista): `docs/SOUND_WORKFLOW.md`.
- Sin `audio.mix` configurado, el encode genera video mudo.
