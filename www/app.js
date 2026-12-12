/* ============================================================================
   [MODULO 5] GESTIONE INTERFACCIA UI, AUDIO LIVE & EVENT LISTENERS (app.js)
   ============================================================================ */

function updateAnalysisUI(analysis) {
  const { metrics, evaluation } = analysis;
  document.getElementById('kpiF0').textContent = `${metrics.f0} Hz`;
  document.getElementById('kpiF0Diff').textContent = `432Hz: ${metrics.noteInfo.cents432 >= 0 ? '+' : ''}${metrics.noteInfo.cents432}c | 440Hz: ${metrics.noteInfo.cents440 >= 0 ? '+' : ''}${metrics.noteInfo.cents440}c`;
  document.getElementById('detectedNoteBadge').textContent = `Nota: ${metrics.noteInfo.note}`;

  document.getElementById('kpiDoublet').textContent = `${metrics.f0a} / ${metrics.f0b}`;
  document.getElementById('kpiBeatFreq').textContent = `Battimento Δf: ${metrics.doubletDelta} Hz`;

  document.getElementById('kpiRT60').textContent = `${metrics.rt60} s`;
  document.getElementById('kpiQ').textContent = metrics.qFactor;
  document.getElementById('kpiF1').textContent = `${metrics.f1} Hz`;
  document.getElementById('kpiRatio1').textContent = `Rapporto f₁/f₀: ${metrics.f1Ratio}x`;

  document.getElementById('kpiCentroid').textContent = `${metrics.centroid} Hz`;
  const ratio = metrics.centroid / Math.max(1, metrics.f0);
  document.getElementById('kpiWarmth').textContent = ratio <= 2.4 ? 'Caldo / Profondo' : (ratio <= 4 ? 'Bilanciato' : 'Brillante');

  const evalBox = document.getElementById('evaluationContainer');
  evalBox.style.display = 'block';
  document.getElementById('evalTotalScore').textContent = `Punteggio: ${evaluation.totalScore} / 100`;
  document.getElementById('evalSummaryText').textContent = evaluation.summary;

  document.getElementById('evalCardsGrid').innerHTML = evaluation.criteria.map(c => `
    <div class="eval-item">
      <span class="eval-tag ${c.cls}">${c.tag}</span>
      <div style="font-weight:700; margin-bottom:4px;">${c.title}</div>
      <div style="color:var(--text-secondary);">${c.text}</div>
    </div>
  `).join('');

  document.getElementById('btnSaveBowl').disabled = false;
  renderAllAnalysisCharts(analysis);
}

// Navigazione Tab
document.querySelectorAll('.tab-btn').forEach(btn => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('.tab-btn').forEach(b => b.classList.remove('active'));
    document.querySelectorAll('.tab-panel').forEach(p => p.classList.remove('active'));
    btn.classList.add('active');
    const target = document.getElementById(btn.dataset.tab);
    target.classList.add('active');
    if (btn.dataset.tab === 'tab-charts' && state.currentAnalysis) {
      renderAllAnalysisCharts(state.currentAnalysis);
    }
    if (btn.dataset.tab === 'tab-compare') {
      handleCompareSelection();
    }
  });
});

// Attivazione Microfono & Registrazione
let scriptNode = null;
let recBuffer = [];

document.getElementById('btnStartMic').addEventListener('click', async () => {
  try {
    state.micStream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false }
    });
    state.audioCtx = new (window.AudioContext || window.webkitAudioContext)();
    state.sampleRate = state.audioCtx.sampleRate;
    const source = state.audioCtx.createMediaStreamSource(state.micStream);

    scriptNode = state.audioCtx.createScriptProcessor(4096, 1, 1);
    scriptNode.onaudioprocess = e => {
      if (state.isRecording) {
        const input = e.inputBuffer.getChannelData(0);
        recBuffer.push(new Float32Array(input));
      }
    };
    source.connect(scriptNode);
    scriptNode.connect(state.audioCtx.destination);

    state.isLive = true;
    document.getElementById('statusDot').className = 'dot live';
    document.getElementById('statusText').textContent = `Microfono attivo (${state.sampleRate} Hz). Pronto per registrare il colpo.`;
    document.getElementById('btnRecord').disabled = false;
  } catch (err) {
    alert('Impossibile accedere al microfono: ' + err.message);
  }
});

let recTimeout = null;
document.getElementById('btnRecord').addEventListener('click', () => {
  recBuffer = [];
  state.isRecording = true;
  document.getElementById('statusDot').className = 'dot rec';
  document.getElementById('statusText').textContent = 'Registrazione in corso (12 secondi)... Colpisci la campana e lascia vibrare.';
  document.getElementById('btnRecord').disabled = true;
  document.getElementById('btnStop').disabled = false;

  recTimeout = setTimeout(() => finishRecordingAndAnalyze(), 12000);
});

document.getElementById('btnStop').addEventListener('click', () => {
  clearTimeout(recTimeout);
  finishRecordingAndAnalyze();
});

function finishRecordingAndAnalyze() {
  if (!state.isRecording) return;
  state.isRecording = false;
  document.getElementById('statusDot').className = 'dot live';
  document.getElementById('statusText').textContent = 'Analisi DSP completata.';
  document.getElementById('btnRecord').disabled = false;
  document.getElementById('btnStop').disabled = true;

  const totalLen = recBuffer.reduce((acc, arr) => acc + arr.length, 0);
  if (totalLen < state.sampleRate) {
    alert('Registrazione troppo breve (almeno 1 secondo).');
    return;
  }
  const merged = new Float32Array(totalLen);
  let offset = 0;
  for (const chunk of recBuffer) {
    merged.set(chunk, offset);
    offset += chunk.length;
  }

  state.currentAnalysis = runFullAcousticAnalysis(merged, state.sampleRate);
  updateAnalysisUI(state.currentAnalysis);
}

// Caricamento File Audio Esterno
document.getElementById('audioFileInput').addEventListener('change', async e => {
  const file = e.target.files[0];
  if (!file) return;
  document.getElementById('statusText').textContent = `Decodifica e analisi file "${file.name}" in corso...`;
  const arrayBuf = await file.arrayBuffer();
  const ctx = new (window.AudioContext || window.webkitAudioContext)();
  const audioBuf = await ctx.decodeAudioData(arrayBuf);
  const channelData = audioBuf.getChannelData(0);
  state.currentAnalysis = runFullAcousticAnalysis(channelData, audioBuf.sampleRate);
  if (!document.getElementById('bowlName').value) {
    document.getElementById('bowlName').value = file.name.replace(/\.[^/.]+$/, '');
  }
  updateAnalysisUI(state.currentAnalysis);
  document.getElementById('statusText').textContent = `Analisi completata per "${file.name}".`;
});

// Simulazione Test Campana 212 Hz
document.getElementById('btnDemoData').addEventListener('click', () => {
  const sim = generateSyntheticBowlSignal();
  state.currentAnalysis = runFullAcousticAnalysis(sim.samples, sim.sampleRate);
  if (!document.getElementById('bowlName').value) {
    document.getElementById('bowlName').value = 'Campana Test 212 Hz (Simulazione)';
    document.getElementById('bowlDiameter').value = '24';
    document.getElementById('bowlWeight').value = '1650';
  }
  updateAnalysisUI(state.currentAnalysis);
  document.getElementById('statusText').textContent = 'Simulazione 212 Hz elaborata con successo.';
});

// Salvataggio in Archivio
document.getElementById('btnSaveBowl').addEventListener('click', async () => {
  if (!state.currentAnalysis) return;
  const name = document.getElementById('bowlName').value.trim() || `Campana ${state.currentAnalysis.metrics.f0} Hz`;
  const record = {
    id: 'bowl_' + Date.now(),
    name,
    diameter: document.getElementById('bowlDiameter').value,
    weight: document.getElementById('bowlWeight').value,
    type: document.getElementById('bowlType').value,
    mallet: document.getElementById('malletType').value,
    notes: document.getElementById('bowlNotes').value,
    mode: document.getElementById('modeSelect').value,
    ...state.currentAnalysis
  };
  await saveBowlToDB(record);
  alert(`"${name}" salvata nell'archivio!`);
});

// Export / Import / Stampa
document.getElementById('btnExportCSV').addEventListener('click', exportArchiveCSV);
document.getElementById('btnExportJSON').addEventListener('click', exportArchiveJSON);
document.getElementById('btnPrintCatalog').addEventListener('click', () => window.print());

document.getElementById('importJsonInput').addEventListener('change', async e => {
  const file = e.target.files[0];
  if (!file) return;
  try {
    const text = await file.text();
    const imported = JSON.parse(text);
    if (Array.isArray(imported)) {
      for (const item of imported) {
        if (item.id && item.metrics) await saveBowlToDB(item);
      }
      alert(`Importate ${imported.length} campane nel database!`);
    }
  } catch (err) {
    alert('File JSON non valido: ' + err.message);
  }
});

// Inizializzazione all'avvio
window.addEventListener('DOMContentLoaded', () => {
  loadArchiveFromDB();
});
