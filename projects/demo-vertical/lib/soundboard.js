(function () {
  'use strict';

  const data = window.SOUNDBOARD_DATA;
  const meta = document.getElementById('meta');
  const warningsBox = document.getElementById('warnings');
  const entriesBox = document.getElementById('entries');
  const mixesBox = document.getElementById('mixes');
  const search = document.getElementById('search');
  const sceneSelect = document.getElementById('scene');
  const mixA = document.getElementById('mixA');
  const mixB = document.getElementById('mixB');
  const status = document.getElementById('status');
  const abAudio = document.getElementById('abAudio');

  function escapeHtml(value) {
    return String(value === undefined || value === null ? '' : value)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function audioUrl(file) {
    return '../audio/' + String(file || '').split('/').map(encodeURIComponent).join('/');
  }

  function secondsLabel(value) {
    return typeof value === 'number' ? `${value.toFixed(2)} s` : '—';
  }

  if (!data) {
    meta.textContent = 'Sin datos. Generá audio/soundboard-data.js con: node kit/audio.js --project projects/<slug>';
    warningsBox.classList.remove('hidden');
    warningsBox.innerHTML = '<strong>No se encontró ../audio/soundboard-data.js</strong><p>El soundboard se abre desde <code>projects/&lt;slug&gt;/lib/soundboard.html</code>.</p>';
    return;
  }

  meta.textContent = `${data.title || data.project} · ${data.fps} fps · ${(data.entries || []).length} efecto(s) · ${(data.mixes || []).length} mezcla(s)`;

  if (Array.isArray(data.warnings) && data.warnings.length) {
    warningsBox.classList.remove('hidden');
    warningsBox.innerHTML = `<strong>${data.warnings.length} pendiente(s) de audio</strong><ul>${data.warnings.map(w => `<li>${escapeHtml(w)}</li>`).join('')}</ul>`;
  }

  const entries = Array.isArray(data.entries) ? data.entries : [];
  const scenes = [...new Set(entries.map(e => e.scene).filter(Boolean))];
  for (const scene of scenes) {
    const option = document.createElement('option');
    option.value = scene;
    option.textContent = scene;
    sceneSelect.appendChild(option);
  }

  if (!entries.length) {
    entriesBox.innerHTML = '<div class="empty">No hay efectos registrados. Agregalos en <code>audio/soundboard.json</code> y regenerá con <code>node kit/audio.js</code>.</div>';
  }

  const cards = [];
  entries.forEach(entry => {
    const card = document.createElement('article');
    card.className = 'card';
    const frame = typeof entry.frame === 'number' ? `#${String(entry.frame).padStart(4, '0')}` : 'sin frame';
    const commercial = entry.commercial === true
      ? '<span class="tag ok">Uso comercial</span>'
      : '<span class="tag bad">Revisar licencia</span>';
    card.innerHTML = `
      <h3>${escapeHtml(entry.name || entry.file)}</h3>
      <div class="row">
        <span class="frame">${escapeHtml(frame)}</span>
        <span>${escapeHtml(entry.scene || 'sin escena')}</span>
        <span>${entry.seconds !== null && entry.seconds !== undefined ? escapeHtml(`entra ${secondsLabel(entry.seconds)}`) : ''}</span>
      </div>
      <audio controls preload="none" src="${escapeHtml(audioUrl(entry.file))}"></audio>
      <div class="row">
        <span>${escapeHtml(entry.source || 'sin fuente')}</span>
        <span>${escapeHtml(entry.license || 'sin licencia')}</span>
        ${commercial}
      </div>
      <p class="note">${escapeHtml(entry.note || '')}</p>
      ${entry.url ? `<a href="${escapeHtml(entry.url)}" target="_blank" rel="noreferrer">Ver origen / licencia</a>` : ''}
    `;
    entriesBox.appendChild(card);
    cards.push({
      el: card,
      text: [entry.name, entry.scene, entry.source, entry.license, entry.note, entry.file].join(' ').toLowerCase(),
      scene: entry.scene || ''
    });
  });

  function applyFilters() {
    const term = search.value.trim().toLowerCase();
    const scene = sceneSelect.value;
    for (const card of cards) {
      const visible = (!term || card.text.includes(term)) && (!scene || card.scene === scene);
      card.el.classList.toggle('hidden', !visible);
    }
  }
  search.addEventListener('input', applyFilters);
  sceneSelect.addEventListener('change', applyFilters);

  const mixes = Array.isArray(data.mixes) ? data.mixes : [];
  if (!mixes.length) {
    mixesBox.innerHTML = '<div class="empty">No hay mezclas completas. El flujo pide 2 o 3 propuestas en <code>audio/mixes/</code>.</div>';
  }

  mixes.forEach((mix, index) => {
    const card = document.createElement('article');
    card.className = 'card';
    card.innerHTML = `
      <h3>${escapeHtml(mix.name || mix.file)}</h3>
      <div class="row">
        <span>${escapeHtml(secondsLabel(mix.duration))}</span>
        <span>${escapeHtml(mix.sampleRate ? `${mix.sampleRate} Hz` : '')}</span>
        <span>${escapeHtml(mix.format || '')}</span>
      </div>
      <audio controls preload="none" src="${escapeHtml(audioUrl(mix.file))}"></audio>
      <p class="note">${escapeHtml(mix.note || '')}</p>
    `;
    mixesBox.appendChild(card);

    const optionA = document.createElement('option');
    optionA.value = String(index);
    optionA.textContent = mix.name || mix.file;
    mixA.appendChild(optionA);
    const optionB = document.createElement('option');
    optionB.value = String(index);
    optionB.textContent = mix.name || mix.file;
    mixB.appendChild(optionB);
  });

  if (mixes.length > 1) mixB.value = '1';

  let queue = [];

  function next() {
    if (!queue.length) {
      status.textContent = 'Fin';
      return;
    }
    const mix = queue.shift();
    abAudio.src = audioUrl(mix.file);
    abAudio.play();
    status.textContent = `Reproduciendo ${mix.name || mix.file}`;
  }

  function playSelection(which) {
    const select = which === 'A' ? mixA : mixB;
    const mix = mixes[Number(select.value)];
    if (!mix) return;
    queue = [];
    abAudio.pause();
    abAudio.currentTime = 0;
    queue.push(mix);
    next();
  }

  document.getElementById('playA').addEventListener('click', () => playSelection('A'));
  document.getElementById('playB').addEventListener('click', () => playSelection('B'));
  document.getElementById('stop').addEventListener('click', () => {
    queue = [];
    abAudio.pause();
    abAudio.currentTime = 0;
    status.textContent = 'Detenido';
  });
  document.getElementById('compare').addEventListener('click', () => {
    const a = mixes[Number(mixA.value)];
    const b = mixes[Number(mixB.value)];
    if (!a || !b) return;
    abAudio.pause();
    abAudio.currentTime = 0;
    queue = [a, b];
    next();
  });

  abAudio.addEventListener('ended', next);
})();
