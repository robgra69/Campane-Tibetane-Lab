/* ==========================================================================
   Campane Tibetane Acoustic Lab Pro 2.0 — app.js
   Ideazione: Roberto Grasso
   Allineato 100% a index.html
   ========================================================================== */

'use strict';

// ==================== COSTANTI & CONFIGURAZIONE ====================
const SETTINGS_LS_KEY = 'campane_lab_settings_v20';
const ARCHIVE_LS_KEY = 'campane_lab_archive_fallback_v20';

const DEFAULT_CHART_LAYOUT = [
  { id: 'fft', label: '1. Spettro FFT & Picchi', enabled: true },
  { id: 'wave', label: '2. Oscilloscopio Stabilizzato', enabled: true },
  { id: 'decay', label: '3. Decadimento Schroeder EDI', enabled: true },
  { id: 'doublet', label: '4. Doppietto Modale (±10 Hz)', enabled: true },
  { id: 'waterfall', label: '5. Sonogramma Spettrale', enabled: true },
  { id: 'stab', label: '6. Deriva Intonativa & DFT Beat', enabled: true }
];

const COMPARE_PALETTE = [
  { code: 'A', stroke: '#f59e0b', fill: 'rgba(245, 158, 11, 0.16)', textClass: 'text-amber-300', badgeClass: 'border-amber-500/50 bg-amber-500/15 text-amber-300' },
  { code: 'B', stroke: '#22d3ee', fill: 'rgba(34, 211, 238, 0.15)', textClass: 'text-cyan-300', badgeClass: 'border-cyan-500/50 bg-cyan-500/15 text-cyan-300' },
  { code: 'C', stroke: '#10b981', fill: 'rgba(16, 185, 129, 0.15)', textClass: 'text-emerald-300', badgeClass: 'border-emerald-500/50 bg-emerald-500/15 text-emerald-300' },
  { code: 'D', stroke: '#fb7185', fill: 'rgba(251, 113, 133, 0.15)', textClass: 'text-rose-300', badgeClass: 'border-rose-500/50 bg-rose-500/15 text-rose-300' },
  { code: 'E', stroke: '#a855f7', fill: 'rgba(168, 85, 247, 0.15)', textClass: 'text-violet-300', badgeClass: 'border-violet-500/50 bg-violet-500/15 text-violet-300' }
];

const SIM_PRESETS = {
  jambati96: { name: 'Jambati Madre Sub 96 Hz', mode: 'percussion', f0: 96.2, beat: 1.15, ratio1: 2.76, tau0: 28.0, tau1: 7.5 },
  jambati174: { name: 'Jambati Cuore 174 Hz', mode: 'percussion', f0: 174.3, beat: 1.45, ratio1: 2.78, tau0: 22.5, tau1: 6.2 },
  thadobati256: { name: 'Thadobati 256 Hz', mode: 'percussion', f0: 256.4, beat: 1.75, ratio1: 2.81, tau0: 17.0, tau1: 4.8 },
  jhumka396: { name: 'Jhumka 396 Hz (Svasata)', mode: 'percussion', f0: 396.2, beat: 2.10, ratio1: 2.01, tau0: 14.5, tau1: 4.2 },
  mani432: { name: 'Mani 432 Hz (Bordo Spesso)', mode: 'rubbing', f0: 432.0, beat: 0.85, ratio1: 2.79, tau0: 18.0, tau1: 4.5 },
  manipuri528: { name: 'Manipuri 528 Hz', mode: 'percussion', f0: 528.3, beat: 2.35, ratio1: 2.84, tau0: 12.2, tau1: 3.1 },
  rubbing220: { name: 'Sfregamento + Rilascio 220 Hz', mode: 'rubbing', f0: 220.4, beat: 1.25, ratio1: 2.77, tau0: 21.0, tau1: 5.5 }
};

const DEFAULT_SETTINGS = {
  a4: 440,
  micProfile: 'mems',
  minF0: 65,
  triggerDb: -42,
  mallet: 'Feltro Medio',
  distance: '20 cm',
  sustainStrictness: 1.30,
  captureDuration: '20',
  fftRange: 1000,
  fftPeaksCount: 6,
  showFftPeakLabels: true,
  chartLayout: JSON.parse(JSON.stringify(DEFAULT_CHART_LAYOUT))
};

// ==================== STATO GLOBALE ====================
let appSettings = loadSettings();

let audioCtx = null;
let micStream = null;
let analyserNode = null;
let micSourceNode = null;
let simGainNode = null;
let simOscillators = [];
let wakeLockSentinel = null;

let isMicActive = false;
let isSimMode = false;
let currentMode = 'percussion'; // 'percussion' | 'rubbing' | 'combined'
let combinedWizardStep = 1; // 1 = percussion, 2 = rubbing
let activeTabId = 'tab-measure';
let activeChartSource = 'percussion';

let isLiveChartsOpen = false;
let isLiveSustainOpen = false;

let rafLoopId = null;
let captureStartTime = 0;
let captureFrames = [];
let waterfallHistory = [];
let liveWaterfallHistory = [];
let liveSustainHistory = [];

let optimalWaveSnapshot = null;
let optimalWaveScore = -Infinity;
let selectedFftPeakFreq = null;
let renderedFftPeakPoints = [];
let oscSmoothedF0 = 200;
let oscSmoothedPeak = 0.05;

let currentMeasurement = {
  percussion: null,
  rubbing: null,
  activeResult: null,
  combinedScore: null
};

let chartBundles = {
  percussion: null,
  rubbing: null
};

let archiveItems = [];
let editingBellId = null;
let selectedSetIds = new Set();
let dbInstance = null;

// ==================== INIZIALIZZAZIONE ====================
document.addEventListener('DOMContentLoaded', async () => {
  applySettingsToUI();
  renderChartLayoutControls();
  applyChartLayoutOrderAndVisibility();
  bindAllUIEvents();
  await initArchiveStorage();
  updateAllChartComments(null);
});

function loadSettings() {
  try {
    const raw = localStorage.getItem(SETTINGS_LS_KEY);
    if (!raw) return JSON.parse(JSON.stringify(DEFAULT_SETTINGS));
    const parsed = JSON.parse(raw);
    const merged = { ...JSON.parse(JSON.stringify(DEFAULT_SETTINGS)), ...parsed };
    if (!Array.isArray(merged.chartLayout) || merged.chartLayout.length !== DEFAULT_CHART_LAYOUT.length) {
      merged.chartLayout = JSON.parse(JSON.stringify(DEFAULT_CHART_LAYOUT));
    }
    return merged;
  } catch (_) {
    return JSON.parse(JSON.stringify(DEFAULT_SETTINGS));
  }
}

function saveSettings() {
  try {
    localStorage.setItem(SETTINGS_LS_KEY, JSON.stringify(appSettings));
  } catch (_) {}
}

function applySettingsToUI() {
  const setVal = (id, v) => { const el = document.getElementById(id); if (el) el.value = String(v); };
  setVal('cfg-a4', appSettings.a4);
  setVal('cfg-mic-profile', appSettings.micProfile);
  setVal('cfg-min-f0', appSettings.minF0);
  setVal('cfg-trigger-db', appSettings.triggerDb);
  setVal('cfg-mallet', appSettings.mallet);
  setVal('cfg-distance', appSettings.distance);
  setVal('cfg-sustain-strictness', Number(appSettings.sustainStrictness).toFixed(2));
  setVal('inline-sustain-strictness', Number(appSettings.sustainStrictness).toFixed(2));
  setVal('cfg-duration', appSettings.captureDuration);
  setVal('chart-fft-range-select', appSettings.fftRange);
  setVal('chart-fft-peaks-count', appSettings.fftPeaksCount);

  const headerA4 = document.getElementById('header-a4-val');
  if (headerA4) headerA4.textContent = String(appSettings.a4);

  const summaryBadge = document.getElementById('settings-summary-badge');
  if (summaryBadge) {
    const micLbl = appSettings.micProfile === 'studio' ? 'Studio' : 'MEMS';
    summaryBadge.textContent = `La4=${appSettings.a4}Hz • ${micLbl} • f0≥${appSettings.minF0}Hz • Trigger ${appSettings.triggerDb}dB • ${appSettings.mallet} • ${appSettings.distance}`;
  }

  const lblBtn = document.getElementById('btn-toggle-fft-labels');
  if (lblBtn) {
    lblBtn.textContent = `Etichette: ${appSettings.showFftPeakLabels !== false ? 'ON' : 'OFF'}`;
  }
}

// ==================== BINDING EVENTI UI ====================
function bindAllUIEvents() {
  // 1. Navigazione schede in basso (.nav-tab-btn)
  document.querySelectorAll('.nav-tab-btn').forEach(btn => {
    btn.addEventListener('click', () => activateTab(btn.dataset.tab));
  });

  // 2. WakeLock & Toggle veloce La4 nell'header
  document.getElementById('btn-wakelock')?.addEventListener('click', toggleWakeLock);
  document.getElementById('btn-header-a4')?.addEventListener('click', () => {
    appSettings.a4 = appSettings.a4 === 440 ? 432 : 440;
    saveSettings();
    applySettingsToUI();
    if (currentMeasurement.activeResult) updateDashboardUI(currentMeasurement.activeResult);
    showToast(`Diapason impostato a La4 = ${appSettings.a4} Hz`, 'info');
  });

  // 3. Banner caricamento archivio
  document.getElementById('btn-clear-loaded-archive')?.addEventListener('click', () => {
    editingBellId = null;
    document.getElementById('loaded-archive-banner')?.classList.add('hidden');
    showToast('Modalità Nuova Misura Libera attiva.', 'info');
  });

  // 4. Menu a tendina Parametri, Simulatore DSP & Ascolta f0
  const toggleMenuBtn = document.getElementById('btn-toggle-settings-menu');
  const menuBody = document.getElementById('settings-menu-body');
  const togglePill = document.getElementById('settings-toggle-pill');
  if (toggleMenuBtn && menuBody) {
    toggleMenuBtn.addEventListener('click', () => {
      const isHidden = menuBody.classList.toggle('hidden');
      toggleMenuBtn.setAttribute('aria-expanded', String(!isHidden));
      if (togglePill) togglePill.textContent = isHidden ? 'Apri Menu ▼' : 'Chiudi Menu ▲';
    });
  }

  // Select parametri nel menu
  document.getElementById('cfg-a4')?.addEventListener('change', e => {
    appSettings.a4 = Number(e.target.value) || 440;
    saveSettings(); applySettingsToUI();
    if (currentMeasurement.activeResult) updateDashboardUI(currentMeasurement.activeResult);
  });
  document.getElementById('cfg-mic-profile')?.addEventListener('change', e => {
    appSettings.micProfile = e.target.value; saveSettings(); applySettingsToUI();
  });
  document.getElementById('cfg-min-f0')?.addEventListener('change', e => {
    appSettings.minF0 = Number(e.target.value) || 65; saveSettings(); applySettingsToUI();
  });
  document.getElementById('cfg-trigger-db')?.addEventListener('change', e => {
    appSettings.triggerDb = Number(e.target.value) || -42; saveSettings(); applySettingsToUI();
  });
  document.getElementById('cfg-mallet')?.addEventListener('change', e => {
    appSettings.mallet = e.target.value; saveSettings(); applySettingsToUI();
  });
  document.getElementById('cfg-distance')?.addEventListener('change', e => {
    appSettings.distance = e.target.value; saveSettings(); applySettingsToUI();
  });

  const onStrictnessChange = val => {
    appSettings.sustainStrictness = Number(val) || 1.30;
    saveSettings();
    applySettingsToUI();
    if (currentMeasurement.activeResult) {
      recalculateActiveStrictness();
    }
  };
  document.getElementById('cfg-sustain-strictness')?.addEventListener('change', e => onStrictnessChange(e.target.value));
  document.getElementById('inline-sustain-strictness')?.addEventListener('change', e => onStrictnessChange(e.target.value));

  document.getElementById('cfg-duration')?.addEventListener('change', e => {
    appSettings.captureDuration = e.target.value;
    saveSettings();
  });

  // Simulatore DSP & Ascolta f0 nel menu
  document.getElementById('btn-run-sim')?.addEventListener('click', () => {
    const presetKey = document.getElementById('sim-preset')?.value || 'jambati174';
    startAcquisition(true, presetKey);
  });
  document.getElementById('btn-listen-f0')?.addEventListener('click', playReferenceF0Tone);

  // 5. Selettori Modalità (.mode-btn: percussion / rubbing / combined)
  document.querySelectorAll('.mode-btn').forEach(btn => {
    btn.addEventListener('click', () => setAcquisitionMode(btn.dataset.mode));
  });

  // 6. Pulsanti Controllo Microfono, Forza Misura, Reset, Grafici Live
  document.getElementById('btn-mic-toggle')?.addEventListener('click', () => {
    if (isMicActive) {
      stopAcquisition(true);
    } else {
      startAcquisition(false);
    }
  });
  document.getElementById('btn-force-capture')?.addEventListener('click', () => {
    if (isMicActive) {
      stopAcquisition(true);
    } else {
      showToast('Avvia prima il microfono o il simulatore DSP.', 'warn');
    }
  });
  document.getElementById('btn-reset-capture')?.addEventListener('click', resetCurrentCapture);

  document.getElementById('btn-toggle-live-charts')?.addEventListener('click', () => {
    isLiveChartsOpen = !isLiveChartsOpen;
    const box = document.getElementById('live-realtime-box');
    const btn = document.getElementById('btn-toggle-live-charts');
    if (box) box.classList.toggle('hidden', !isLiveChartsOpen);
    if (btn) {
      btn.setAttribute('aria-pressed', String(isLiveChartsOpen));
      btn.textContent = isLiveChartsOpen ? 'Grafici Live: ON' : 'Grafici Live: OFF';
    }
  });

  document.getElementById('btn-toggle-live-sustain')?.addEventListener('click', () => {
    isLiveSustainOpen = !isLiveSustainOpen;
    const panel = document.getElementById('live-sustain-panel');
    const btn = document.getElementById('btn-toggle-live-sustain');
    if (panel) panel.classList.toggle('hidden', !isLiveSustainOpen);
    if (btn) {
      btn.setAttribute('aria-pressed', String(isLiveSustainOpen));
      btn.textContent = isLiveSustainOpen ? 'Sustain Live: ON' : 'Sustain Live: OFF';
    }
  });

  // 7. Controlli Scheda 2 (Grafici & Onda)
  document.getElementById('btn-chart-src-perc')?.addEventListener('click', () => {
    if (!chartBundles.percussion) { showToast('Nessun rilievo in Percussione disponibile.', 'warn'); return; }
    activeChartSource = 'percussion';
    syncChartSourceButtonsUI();
    updateAllChartComments(chartBundles.percussion.result);
    if (!isMicActive) redrawAllCharts();
  });
  document.getElementById('btn-chart-src-rub')?.addEventListener('click', () => {
    if (!chartBundles.rubbing) { showToast('Nessun rilievo in Sfregamento disponibile.', 'warn'); return; }
    activeChartSource = 'rubbing';
    syncChartSourceButtonsUI();
    updateAllChartComments(chartBundles.rubbing.result);
    if (!isMicActive) redrawAllCharts();
  });

  document.getElementById('btn-reset-chart-layout')?.addEventListener('click', () => {
    appSettings.chartLayout = JSON.parse(JSON.stringify(DEFAULT_CHART_LAYOUT));
    saveSettings();
    renderChartLayoutControls();
    applyChartLayoutOrderAndVisibility();
    if (!isMicActive) redrawAllCharts();
    showToast('Ordine grafici ripristinato.', 'info');
  });

  document.getElementById('chart-fft-range-select')?.addEventListener('change', e => {
    appSettings.fftRange = Number(e.target.value) || 1000;
    saveSettings();
    if (!isMicActive) redrawAllCharts();
  });
  document.getElementById('chart-fft-peaks-count')?.addEventListener('change', e => {
    appSettings.fftPeaksCount = Number(e.target.value) || 6;
    saveSettings();
    if (!isMicActive) redrawAllCharts();
  });
  document.getElementById('btn-toggle-fft-labels')?.addEventListener('click', () => {
    appSettings.showFftPeakLabels = !(appSettings.showFftPeakLabels !== false);
    saveSettings();
    applySettingsToUI();
    if (!isMicActive) redrawAllCharts();
  });

  document.getElementById('canvas-fft')?.addEventListener('click', handleFftCanvasClick);
  document.getElementById('btn-set-selected-f0')?.addEventListener('click', () => {
    if (selectedFftPeakFreq) window.reassignModalPeak(selectedFftPeakFreq, 'f0');
  });
  document.getElementById('btn-set-selected-f1')?.addEventListener('click', () => {
    if (selectedFftPeakFreq) window.reassignModalPeak(selectedFftPeakFreq, 'f1');
  });

  document.getElementById('osc-scale-v')?.addEventListener('change', () => { if (!isMicActive) drawOscilloscopeChart(); });
  document.getElementById('osc-scale-h')?.addEventListener('change', () => { if (!isMicActive) drawOscilloscopeChart(); });

  // Toggle accordion commenti per singolo grafico (.btn-chart-comment)
  document.querySelectorAll('.btn-chart-comment').forEach(btn => {
    btn.addEventListener('click', () => {
      const key = btn.dataset.chartComment;
      const panel = document.getElementById(`panel-comment-${key}`);
      const arrow = btn.querySelector('.comment-arrow');
      if (!panel) return;
      const isHidden = panel.classList.toggle('hidden');
      btn.setAttribute('aria-expanded', String(!isHidden));
      if (arrow) arrow.textContent = isHidden ? 'Mostra ▼' : 'Nascondi ▲';
    });
  });

  // 8. Salvataggio & Archivio
  document.getElementById('btn-save-archive')?.addEventListener('click', handleSaveBellToArchive);
  document.getElementById('arch-search')?.addEventListener('input', renderArchiveGrid);
  document.getElementById('arch-filter-type')?.addEventListener('change', renderArchiveGrid);
  document.getElementById('arch-sort')?.addEventListener('change', renderArchiveGrid);

  // 9. Esportazione & Modale Catalogo
  document.getElementById('btn-export-catalog')?.addEventListener('click', openCatalogPreviewModal);
  document.getElementById('btn-catalog-close')?.addEventListener('click', () => {
    document.getElementById('catalog-modal')?.classList.add('hidden');
  });
  document.getElementById('btn-catalog-download')?.addEventListener('click', downloadCatalogHtmlFile);
  document.getElementById('btn-catalog-print')?.addEventListener('click', triggerPrintCatalog);
  document.getElementById('btn-print-archive-pdf')?.addEventListener('click', triggerPrintCatalog);
  document.getElementById('btn-export-csv')?.addEventListener('click', exportArchiveCSV);
  document.getElementById('btn-export-json')?.addEventListener('click', exportArchiveJSON);
  document.getElementById('input-import-json')?.addEventListener('change', importArchiveJSON);

  // 10. Confronto Multiplo (5 campane) & Compositore Set
  for (let i = 0; i < 5; i++) {
    document.getElementById(`cmp-select-${i}`)?.addEventListener('change', () => {
      updateComparisonDetails();
      drawRadarChart();
      drawOverlayFftChart();
    });
  }
  document.getElementById('btn-play-cmp-seq')?.addEventListener('click', playComparisonSequence);
  document.getElementById('btn-play-binaural')?.addEventListener('click', playBinauralComparison);
  document.getElementById('btn-play-set-seq')?.addEventListener('click', playSetTherapeuticSequence);
  document.getElementById('btn-play-set-chord')?.addEventListener('click', playSetChord);

  // 11. Resize finestra
  window.addEventListener('resize', () => {
    if (!isMicActive) {
      redrawAllCharts();
      if (activeTabId === 'tab-compare') {
        drawRadarChart();
        drawOverlayFftChart();
      }
    }
  });
}

// ==================== NAVIGAZIONE, MODALITÀ & WAKELOCK ====================
function activateTab(tabId) {
  activeTabId = tabId;
  document.querySelectorAll('.tab-panel').forEach(p => p.classList.add('hidden'));
  document.getElementById(tabId)?.classList.remove('hidden');

  document.querySelectorAll('.nav-tab-btn').forEach(btn => {
    const active = btn.dataset.tab === tabId;
    btn.setAttribute('aria-selected', String(active));
  });

  if (tabId === 'tab-charts' && !isMicActive) {
    requestAnimationFrame(() => redrawAllCharts());
  } else if (tabId === 'tab-compare') {
    requestAnimationFrame(() => {
      drawRadarChart();
      drawOverlayFftChart();
    });
  }
}

function setAcquisitionMode(mode) {
  currentMode = mode;
  document.querySelectorAll('.mode-btn').forEach(btn => {
    btn.setAttribute('aria-pressed', String(btn.dataset.mode === mode));
  });

  const wiz = document.getElementById('combined-wizard');
  if (wiz) {
    wiz.classList.toggle('hidden', mode !== 'combined');
    if (mode === 'combined') {
      combinedWizardStep = currentMeasurement.percussion && !currentMeasurement.rubbing ? 2 : 1;
      updateCombinedWizardUI();
    }
  }
}

function updateCombinedWizardUI() {
  const lbl = document.getElementById('wizard-progress-label');
  const s1 = document.getElementById('wiz-step-1');
  const s2 = document.getElementById('wiz-step-2');
  const s1Score = document.getElementById('wiz-step-1-score');
  const s2Score = document.getElementById('wiz-step-2-score');

  const pDone = currentMeasurement.percussion !== null;
  const rDone = currentMeasurement.rubbing !== null;

  if (s1Score) s1Score.textContent = pDone ? `${currentMeasurement.percussion.modeScore}/100` : '--';
  if (s2Score) s2Score.textContent = rDone ? `${currentMeasurement.rubbing.modeScore}/100` : '--';
  if (lbl) lbl.textContent = pDone && rDone ? 'Completato 2/2' : `Step ${combinedWizardStep}/2`;

  if (s1) {
    s1.className = combinedWizardStep === 1
      ? 'p-2 rounded-xl border border-amber-500/50 bg-amber-500/10 text-amber-200 flex items-center justify-between'
      : 'p-2 rounded-xl border border-slate-800 bg-slate-900 text-slate-300 flex items-center justify-between';
  }
  if (s2) {
    s2.className = combinedWizardStep === 2
      ? 'p-2 rounded-xl border border-cyan-500/50 bg-cyan-500/10 text-cyan-200 flex items-center justify-between'
      : 'p-2 rounded-xl border border-slate-800 bg-slate-900 text-slate-400 flex items-center justify-between';
  }
}

async function toggleWakeLock() {
  const dot = document.getElementById('wakelock-dot');
  const lbl = document.getElementById('wakelock-label');
  if (!('wakeLock' in navigator)) {
    showToast('WakeLock non supportato da questo browser.', 'warn');
    return;
  }
  try {
    if (wakeLockSentinel) {
      await wakeLockSentinel.release();
      wakeLockSentinel = null;
      if (dot) dot.className = 'w-2 h-2 rounded-full bg-slate-500';
      if (lbl) lbl.textContent = 'Schermo: OFF';
      showToast('Blocco schermo disattivato.', 'info');
    } else {
      wakeLockSentinel = await navigator.wakeLock.request('screen');
      if (dot) dot.className = 'w-2 h-2 rounded-full bg-emerald-400';
      if (lbl) lbl.textContent = 'Schermo: ON';
      showToast('Schermo mantenuto sempre attivo.', 'success');
    }
  } catch (_) {
    showToast('Impossibile attivare il blocco schermo.', 'warn');
  }
}

function showToast(msg, type = 'info') {
  const container = document.getElementById('toast-container');
  if (!container) return;
  const palette = {
    info: 'border-cyan-500/50 bg-slate-900/95 text-cyan-200',
    success: 'border-emerald-500/50 bg-slate-900/95 text-emerald-200',
    warn: 'border-amber-500/50 bg-slate-900/95 text-amber-200',
    error: 'border-rose-500/50 bg-slate-900/95 text-rose-200'
  };
  const el = document.createElement('div');
  el.className = `px-4 py-2.5 rounded-2xl border shadow-xl text-xs font-semibold transition-opacity duration-300 ${palette[type] || palette.info}`;
  el.textContent = msg;
  container.appendChild(el);
  setTimeout(() => {
    el.style.opacity = '0';
    setTimeout(() => el.remove(), 320);
  }, 3400);
}

// ==================== ENGINE AUDIO & DSP REAL-TIME ====================
async function ensureAudioContext() {
  if (!audioCtx) {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    audioCtx = new AudioCtx();
  }
  if (audioCtx.state === 'suspended') {
    await audioCtx.resume();
  }
  return audioCtx;
}

function getEffectiveAcquisitionMode(presetKey = null) {
  if (presetKey && SIM_PRESETS[presetKey]) {
    return SIM_PRESETS[presetKey].mode;
  }
  if (currentMode === 'combined') {
    return combinedWizardStep === 2 ? 'rubbing' : 'percussion';
  }
  return currentMode;
}

async function startAcquisition(useSimulator = false, presetKey = 'jambati174') {
  if (isMicActive) stopAcquisition(false);

  try {
    await ensureAudioContext();

    analyserNode = audioCtx.createAnalyser();
    analyserNode.fftSize = 8192;
    analyserNode.smoothingTimeConstant = 0.35;

    if (useSimulator) {
      isSimMode = true;
      const preset = SIM_PRESETS[presetKey] || SIM_PRESETS.jambati174;
      setAcquisitionMode(preset.mode);
      setupRealisticBowlSimulator(analyserNode, preset);
      // Apri automaticamente i Grafici Live durante il simulatore
      if (!isLiveChartsOpen) {
        document.getElementById('btn-toggle-live-charts')?.click();
      }
      showToast(`Simulatore DSP avviato: ${preset.name}`, 'info');
    } else {
      isSimMode = false;
      micStream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: false,
          noiseSuppression: false,
          autoGainControl: false
        }
      });
      micSourceNode = audioCtx.createMediaStreamSource(micStream);
      micSourceNode.connect(analyserNode);
    }

    isMicActive = true;
    captureStartTime = performance.now();
    captureFrames = [];
    waterfallHistory = [];
    liveWaterfallHistory = [];
    liveSustainHistory = [];
    optimalWaveSnapshot = null;
    optimalWaveScore = -Infinity;
    oscSmoothedF0 = presetKey && SIM_PRESETS[presetKey] ? SIM_PRESETS[presetKey].f0 : 200;
    oscSmoothedPeak = 0.05;

    document.getElementById('acquisition-confirmed-banner')?.classList.add('hidden');
    updateAcquisitionStatusUI(true);
    runRealtimeAnalysisLoop();
  } catch (err) {
    isMicActive = false;
    showToast(`Errore avvio audio: ${err.message || err}`, 'error');
  }
}

function setupRealisticBowlSimulator(targetAnalyser, preset) {
  const now = audioCtx.currentTime;
  const f0 = preset.f0;
  const partials = [
    { freq: f0, gain: 0.44, tau: preset.tau0 },
    { freq: f0 + preset.beat, gain: 0.40, tau: preset.tau0 * 0.98 },
    { freq: f0 * preset.ratio1, gain: 0.16, tau: preset.tau1 },
    { freq: f0 * 5.24, gain: 0.055, tau: preset.tau1 * 0.42 },
    { freq: f0 * 6.82, gain: 0.022, tau: preset.tau1 * 0.22 }
  ];

  simGainNode = audioCtx.createGain();
  simGainNode.gain.setValueAtTime(1.0, now);
  simGainNode.connect(targetAnalyser);
  simGainNode.connect(audioCtx.destination);

  simOscillators = partials.map(p => {
    const osc = audioCtx.createOscillator();
    const g = audioCtx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(p.freq, now);

    if (preset.mode === 'percussion') {
      g.gain.setValueAtTime(0.0001, now);
      g.gain.exponentialRampToValueAtTime(p.gain, now + 0.025);
      g.gain.exponentialRampToValueAtTime(0.0001, now + Math.min(45, p.tau * 2.2));
    } else {
      g.gain.setValueAtTime(0.001, now);
      g.gain.exponentialRampToValueAtTime(p.gain * 0.85, now + 1.8);
      g.gain.setValueAtTime(p.gain * 0.85, now + 8.5);
      g.gain.exponentialRampToValueAtTime(0.0001, now + 8.5 + p.tau * 1.9);
    }

    osc.connect(g);
    g.connect(simGainNode);
    osc.start(now);
    return osc;
  });
}

function stopAcquisition(finalize = true) {
  if (rafLoopId) {
    cancelAnimationFrame(rafLoopId);
    rafLoopId = null;
  }

  simOscillators.forEach(osc => {
    try { osc.stop(); osc.disconnect(); } catch (_) {}
  });
  simOscillators = [];
  if (simGainNode) {
    try { simGainNode.disconnect(); } catch (_) {}
    simGainNode = null;
  }

  if (micSourceNode) {
    try { micSourceNode.disconnect(); } catch (_) {}
    micSourceNode = null;
  }
  if (micStream) {
    micStream.getTracks().forEach(t => t.stop());
    micStream = null;
  }

  const wasActive = isMicActive;
  isMicActive = false;
  updateAcquisitionStatusUI(false);

  if (finalize && wasActive && captureFrames.length >= 6) {
    const effMode = getEffectiveAcquisitionMode();
    const result = analyzeCapturedFrames(captureFrames, effMode);
    if (result) {
      applyMeasurementResult(result, optimalWaveSnapshot, waterfallHistory, captureFrames);
      const banner = document.getElementById('acquisition-confirmed-banner');
      if (banner) banner.classList.remove('hidden');

      if (currentMode === 'combined') {
        if (combinedWizardStep === 1) {
          combinedWizardStep = 2;
          updateCombinedWizardUI();
          showToast('Step 1/2 (Percussione) completato! Ora esegui lo Step 2/2 (Sfregamento).', 'success');
        } else {
          updateCombinedWizardUI();
          showToast('Analisi Combinata 50/50 completata!', 'success');
        }
      } else {
        showToast(`Analisi ${effMode === 'percussion' ? 'Percussione' : 'Sfregamento'} congelata sul fotogramma ottimale.`, 'success');
      }
    }
  } else if (finalize && wasActive) {
    showToast('Acquisizione troppo breve per il calcolo metrologico.', 'warn');
  }
}

function resetCurrentCapture() {
  if (isMicActive) stopAcquisition(false);
  captureFrames = [];
  waterfallHistory = [];
  liveWaterfallHistory = [];
  liveSustainHistory = [];
  optimalWaveSnapshot = null;
  optimalWaveScore = -Infinity;

  const tDisp = document.getElementById('timer-display');
  const tPct = document.getElementById('timer-pct-label');
  const tBar = document.getElementById('timer-progress-bar');
  const tSub = document.getElementById('timer-sublabel');
  if (tDisp) tDisp.textContent = '00.0 s';
  if (tPct) tPct.textContent = '0%';
  if (tBar) tBar.style.width = '0%';
  if (tSub) tSub.textContent = 'Pronto • Finestra azzerata';
  document.getElementById('acquisition-confirmed-banner')?.classList.add('hidden');
  showToast('Buffer di acquisizione azzerato.', 'info');
}

function updateAcquisitionStatusUI(active) {
  const micBtn = document.getElementById('btn-mic-toggle');
  const statusPill = document.getElementById('capture-status-pill');
  const timerSub = document.getElementById('timer-sublabel');

  if (micBtn) {
    if (active) {
      micBtn.textContent = 'Ferma & Analizza';
      micBtn.className = 'flex-1 min-w-[140px] px-4 py-3 rounded-2xl bg-rose-600 hover:bg-rose-500 text-white font-bold text-xs sm:text-sm shadow-lg shadow-rose-600/25 transition';
    } else {
      micBtn.textContent = 'Attiva Microfono';
      micBtn.className = 'flex-1 min-w-[140px] px-4 py-3 rounded-2xl bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-xs sm:text-sm shadow-lg shadow-emerald-600/20 transition';
    }
  }

  if (statusPill) {
    if (active) {
      statusPill.textContent = isSimMode ? 'SIMULATORE DSP ATTIVO' : 'MIC IN REGISTRAZIONE';
      statusPill.className = 'px-2.5 py-1 rounded-full text-[11px] font-mono font-bold bg-emerald-500/20 text-emerald-300 border border-emerald-500/50 animate-pulse';
    } else {
      statusPill.textContent = 'MIC SPENTO';
      statusPill.className = 'px-2.5 py-1 rounded-full text-[11px] font-mono font-semibold bg-slate-800 text-slate-300 border border-slate-700';
    }
  }

  if (timerSub && active) {
    timerSub.textContent = isSimMode ? 'Sintesi DSP modale in corso...' : 'Acquisizione ad alta risoluzione attiva...';
  }
}

function runRealtimeAnalysisLoop() {
  if (!isMicActive || !analyserNode || !audioCtx) return;

  const sampleRate = audioCtx.sampleRate;
  const fftSize = analyserNode.fftSize;
  const binWidth = sampleRate / fftSize;
  const freqBins = new Float32Array(analyserNode.frequencyBinCount);
  const timeDomain = new Float32Array(fftSize);

  analyserNode.getFloatFrequencyData(freqBins);
  analyserNode.getFloatTimeDomainData(timeDomain);

  // Compensazione profilo microfono (MEMS vs Studio)
  const compSpectrum = new Float32Array(freqBins.length);
  const isMems = appSettings.micProfile === 'mems';
  for (let i = 0; i < freqBins.length; i++) {
    const hz = i * binWidth;
    let val = Math.max(-110, freqBins[i]);
    if (isMems && hz > 30 && hz < 140) {
      val += (140 - hz) * 0.045;
    }
    compSpectrum[i] = val;
  }

  const minF0 = Number(appSettings.minF0) || 65;
  const topPeaks = detectSpectralPeaks(compSpectrum, binWidth, minF0, 3800, 10);
  const dominant = topPeaks[0] || { hz: 200, db: -85 };

  // Livello RMS & Peak / Crest Factor
  let sumSq = 0;
  let absPeak = 0;
  for (let i = 0; i < timeDomain.length; i++) {
    const a = Math.abs(timeDomain[i]);
    if (a > absPeak) absPeak = a;
    sumSq += timeDomain[i] * timeDomain[i];
  }
  const rms = Math.sqrt(sumSq / timeDomain.length);
  const currentDb = clamp(20 * Math.log10(Math.max(rms, 1e-6)), -90, 0);
  const peakDb = clamp(20 * Math.log10(Math.max(absPeak, 1e-6)), -90, 0);
  const crestDb = Math.max(0, peakDb - currentDb);

  // Aggiorna VU-meter nella Scheda 1
  const dbLbl = document.getElementById('live-db-label');
  const dbBar = document.getElementById('live-db-bar');
  const splStatus = document.getElementById('strike-spl-status');
  const crestLbl = document.getElementById('strike-crest-label');

  if (dbLbl) dbLbl.textContent = `${currentDb.toFixed(1)} dBFS`;
  if (dbBar) dbBar.style.width = `${clamp(((currentDb + 90) / 90) * 100, 2, 100)}%`;
  if (crestLbl) crestLbl.textContent = `Crest: ${crestDb.toFixed(1)} dB`;
  if (splStatus) {
    if (currentDb > -3.5) splStatus.textContent = '⚠ Segnale troppo alto (rischio clipping)';
    else if (currentDb >= -18) splStatus.textContent = '✓ Livello ottimo per analisi metrologica';
    else if (currentDb >= Number(appSettings.triggerDb || -42)) splStatus.textContent = '● Rilevazione attiva in corso';
    else splStatus.textContent = 'Coerenza d’attacco: in attesa segnale';
  }

  const elapsedSec = (performance.now() - captureStartTime) / 1000;
  const durSetting = appSettings.captureDuration;
  const maxDur = durSetting === 'auto' ? 25 : (Number(durSetting) || 20);
  const pct = clamp((elapsedSec / maxDur) * 100, 0, 100);

  const tDisp = document.getElementById('timer-display');
  const tPct = document.getElementById('timer-pct-label');
  const tBar = document.getElementById('timer-progress-bar');
  if (tDisp) tDisp.textContent = `${elapsedSec.toFixed(1)} s`;
  if (tPct) tPct.textContent = `${Math.round(pct)}%`;
  if (tBar) tBar.style.width = `${pct}%`;

  captureFrames.push({
    t: elapsedSec,
    spectrum: new Float32Array(compSpectrum),
    dominantHz: dominant.hz,
    dominantDb: dominant.db,
    rmsDb: currentDb,
    sampleRate,
    fftSize
  });

  if (elapsedSec >= 0.18 && currentDb > -52 && currentDb < -2.5) {
    const cleanliness = dominant.db - currentDb * 0.25;
    if (cleanliness > optimalWaveScore) {
      optimalWaveScore = cleanliness;
      optimalWaveSnapshot = new Float32Array(timeDomain);
    }
  }
  if (!optimalWaveSnapshot && elapsedSec >= 0.1) {
    optimalWaveSnapshot = new Float32Array(timeDomain);
  }

  const wfRow = downsampleSpectrumForWaterfall(compSpectrum, binWidth, 40, appSettings.fftRange || 1000, 96);
  waterfallHistory.push(wfRow);
  if (waterfallHistory.length > 140) waterfallHistory.shift();

  liveWaterfallHistory.push(wfRow);
  if (liveWaterfallHistory.length > 90) liveWaterfallHistory.shift();

  liveSustainHistory.push({ t: elapsedSec, db: dominant.db });
  if (liveSustainHistory.length > 260) liveSustainHistory.shift();

  const liveData = { compSpectrum, binWidth, topPeaks, dominantHz: dominant.hz, currentDb };

  if (isLiveChartsOpen) {
    drawLiveRealtimeCharts(timeDomain, sampleRate, liveData);
  }
  if (activeTabId === 'tab-charts') {
    renderChartsTabLive(timeDomain, sampleRate, liveData);
  }

  // Stop automatico in modalità Auto-Suono se il segnale scende sotto soglia dopo almeno 5s
  if (durSetting === 'auto' && elapsedSec >= 5.5 && currentDb < -72) {
    stopAcquisition(true);
    return;
  }

  if (elapsedSec >= maxDur) {
    stopAcquisition(true);
    return;
  }

  rafLoopId = requestAnimationFrame(runRealtimeAnalysisLoop);
}

async function playReferenceF0Tone() {
  try {
    await ensureAudioContext();
    const targetHz = currentMeasurement.activeResult?.f0Hz || Number(appSettings.a4) || 440;
    const now = audioCtx.currentTime;
    const osc = audioCtx.createOscillator();
    const gain = audioCtx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(targetHz, now);
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.exponentialRampToValueAtTime(0.22, now + 0.05);
    gain.gain.exponentialRampToValueAtTime(0.0005, now + 2.4);
    osc.connect(gain);
    gain.connect(audioCtx.destination);
    osc.start(now);
    osc.stop(now + 2.45);
    showToast(`Diapason f₀: ${targetHz.toFixed(2)} Hz`, 'info');
  } catch (_) {}
}

function recalculateActiveStrictness() {
  ['percussion', 'rubbing'].forEach(k => {
    const b = chartBundles[k];
    if (!b || !b.result) return;
    const r = b.result;
    r.sustainBreakdown = computeStrictSustainScore(r.f0Hz, r.teff_f0, r.qFactor, r.tailPurityRatio);
    r.sustainScore = r.sustainBreakdown.total;
    const dynScore = clamp(30 + r.snrDb * 1.15, 20, 98);
    r.modeScore = r.mode === 'percussion'
      ? Math.round(0.28 * r.sustainScore + 0.27 * r.stabilityScore + 0.20 * r.harmonicsScore + 0.17 * r.depthScore + 0.08 * dynScore)
      : Math.round(0.32 * r.antiChatterScore + 0.28 * r.stabilityScore + 0.18 * r.depthScore + 0.22 * r.sustainScore);
  });
  currentMeasurement.percussion = chartBundles.percussion?.result || null;
  currentMeasurement.rubbing = chartBundles.rubbing?.result || null;
  currentMeasurement.activeResult = chartBundles[activeChartSource]?.result || currentMeasurement.percussion || currentMeasurement.rubbing;
  currentMeasurement.combinedScore = computeCombinedEvaluation(currentMeasurement.percussion, currentMeasurement.rubbing);
  if (currentMeasurement.activeResult) {
    updateDashboardUI(currentMeasurement.activeResult);
    updateAllChartComments(currentMeasurement.activeResult);
  }
}

function applyMeasurementResult(res, waveSnap, wfHist, frames) {
  const modeKey = res.mode === 'rubbing' ? 'rubbing' : 'percussion';
  currentMeasurement[modeKey] = res;
  currentMeasurement.activeResult = res;
  currentMeasurement.combinedScore = computeCombinedEvaluation(currentMeasurement.percussion, currentMeasurement.rubbing);

  chartBundles[modeKey] = {
    mode: modeKey,
    result: res,
    wave: waveSnap ? new Float32Array(waveSnap) : null,
    waterfall: wfHist ? wfHist.map(r => new Float32Array(r)) : [],
    frames: frames ? [...frames] : [],
    timestampStr: new Date().toLocaleTimeString('it-IT')
  };

  activeChartSource = modeKey;
  syncChartSourceButtonsUI();
  updateDashboardUI(res);
  updateAllChartComments(res);
  redrawAllCharts();
}

// ==================== ANALISI SPETTRALE & METROLOGICA ====================
function detectSpectralPeaks(spectrum, binWidth, minHz, maxHz, maxPeaks = 10) {
  const minBin = Math.max(2, Math.floor(minHz / binWidth));
  const maxBin = Math.min(spectrum.length - 3, Math.ceil(maxHz / binWidth));
  const candidates = [];

  for (let b = minBin; b <= maxBin; b++) {
    const v = spectrum[b];
    if (v > -82 && v >= spectrum[b - 1] && v >= spectrum[b + 1] && v >= spectrum[b - 2] && v >= spectrum[b + 2]) {
      const alpha = spectrum[b - 1];
      const beta = v;
      const gamma = spectrum[b + 1];
      const denom = alpha - 2 * beta + gamma;
      const delta = Math.abs(denom) > 1e-6 ? 0.5 * (alpha - gamma) / denom : 0;
      const exactHz = (b + clamp(delta, -0.5, 0.5)) * binWidth;
      candidates.push({ hz: exactHz, freq: exactHz, db: v, bin: b });
    }
  }

  candidates.sort((a, b) => b.db - a.db);
  const filtered = [];
  for (const c of candidates) {
    if (!filtered.some(p => Math.abs(p.hz - c.hz) < Math.max(4.5, c.hz * 0.025))) {
      filtered.push(c);
      if (filtered.length >= maxPeaks) break;
    }
  }
  return filtered;
}

function downsampleSpectrumForWaterfall(spectrum, binWidth, minHz, maxHz, targetCols) {
  const row = new Float32Array(targetCols);
  const span = Math.max(50, maxHz - minHz);
  for (let c = 0; c < targetCols; c++) {
    const fStart = minHz + (c / targetCols) * span;
    const fEnd = minHz + ((c + 1) / targetCols) * span;
    const b0 = Math.max(1, Math.floor(fStart / binWidth));
    const b1 = Math.min(spectrum.length - 1, Math.max(b0, Math.ceil(fEnd / binWidth)));
    let peak = -105;
    for (let b = b0; b <= b1; b++) {
      if (spectrum[b] > peak) peak = spectrum[b];
    }
    row[c] = peak;
  }
  return row;
}

function analyzeCapturedFrames(frames, mode, forcedF0Hz = null, forcedF1Hz = null) {
  if (!frames || frames.length < 4) return null;

  const sampleRate = frames[0].sampleRate || 48000;
  const fftSize = frames[0].fftSize || 8192;
  const binWidth = sampleRate / fftSize;
  const numBins = frames[0].spectrum.length;

  const earlyFrames = frames.filter(f => f.t <= 3.5);
  const specPool = earlyFrames.length >= 3 ? earlyFrames : frames;
  const avgSpec = new Float32Array(numBins);

  for (let b = 0; b < numBins; b++) {
    let linSum = 0;
    for (const fr of specPool) {
      linSum += Math.pow(10, fr.spectrum[b] / 10);
    }
    avgSpec[b] = 10 * Math.log10(Math.max(linSum / specPool.length, 1e-11));
  }

  let floorSum = 0, floorCnt = 0;
  for (let b = Math.floor(numBins * 0.72); b < numBins; b++) {
    floorSum += avgSpec[b];
    floorCnt++;
  }
  const noiseFloorDb = floorCnt > 0 ? floorSum / floorCnt : -84;

  const minF0 = Number(appSettings.minF0) || 65;
  const peaks = detectSpectralPeaks(avgSpec, binWidth, minF0, 4200, 12);
  const byFreq = [...peaks].sort((a, b) => a.freq - b.freq);

  let f0Peak = byFreq[0] || { freq: 200, db: -20 };
  if (forcedF0Hz !== null) {
    f0Peak = peaks.reduce((best, p) => (Math.abs(p.freq - forcedF0Hz) < Math.abs(best.freq - forcedF0Hz) ? p : best), { freq: forcedF0Hz, db: -18 });
  } else if (byFreq.length >= 2 && byFreq[1].db - byFreq[0].db > 14 && byFreq[0].freq < 85) {
    f0Peak = byFreq[1];
  }
  const f0Hz = f0Peak.freq;

  const overtones = byFreq.filter(p => p.freq > f0Hz * 1.45);
  let f1Peak = overtones[0] || { freq: f0Hz * 2.78, db: f0Peak.db - 12 };
  if (forcedF1Hz !== null) {
    f1Peak = peaks.reduce((best, p) => (Math.abs(p.freq - forcedF1Hz) < Math.abs(best.freq - forcedF1Hz) ? p : best), { freq: forcedF1Hz, db: f0Peak.db - 10 });
  }
  const f1Hz = f1Peak.freq;
  const f1Ratio = f1Hz / Math.max(1, f0Hz);

  const f0Bin = Math.round(f0Hz / binWidth);
  const f1Bin = Math.round(f1Hz / binWidth);
  const rawDecaySeries = [];
  const rawF1Series = [];
  const centsSeries = [];

  for (const fr of frames) {
    let peakF0Db = -105;
    let bestSubBin = f0Bin;
    for (let b = Math.max(1, f0Bin - 3); b <= Math.min(numBins - 2, f0Bin + 3); b++) {
      if (fr.spectrum[b] > peakF0Db) {
        peakF0Db = fr.spectrum[b];
        bestSubBin = b;
      }
    }

    let peakF1Db = -105;
    for (let b = Math.max(1, f1Bin - 3); b <= Math.min(numBins - 2, f1Bin + 3); b++) {
      if (fr.spectrum[b] > peakF1Db) peakF1Db = fr.spectrum[b];
    }

    rawDecaySeries.push({ t: fr.t, f0Db: peakF0Db, db: peakF0Db });
    rawF1Series.push({ t: fr.t, db: peakF1Db });

    if (peakF0Db > noiseFloorDb + 8 && bestSubBin > 1 && bestSubBin < numBins - 2) {
      const a = fr.spectrum[bestSubBin - 1];
      const bt = fr.spectrum[bestSubBin];
      const g = fr.spectrum[bestSubBin + 1];
      const d = a - 2 * bt + g;
      const shift = Math.abs(d) > 1e-6 ? 0.5 * (a - g) / d : 0;
      const instHz = (bestSubBin + clamp(shift, -0.5, 0.5)) * binWidth;
      const cents = 1200 * Math.log2(Math.max(20, instHz) / f0Hz);
      if (Math.abs(cents) < 35) centsSeries.push(cents);
    }
  }

  const upperEnvF0 = computeUpperPeakEnvelope(rawDecaySeries.map(d => ({ t: d.t, db: d.f0Db })));
  const upperEnvF1 = computeUpperPeakEnvelope(rawF1Series);

  const schroederF0 = computeSchroederEnergyDecay(upperEnvF0, noiseFloorDb);
  const schroederF1 = computeSchroederEnergyDecay(upperEnvF1, noiseFloorDb);

  const teff_f0 = schroederF0.teff;
  const t20_f0 = schroederF0.t20;
  const teff_f1 = Math.min(teff_f0 * 0.85, schroederF1.teff);
  const decayRateDbSec = Math.abs(schroederF0.slope);
  const qFactor = Math.round(0.681 * f0Hz * teff_f0);
  const tailPurityRatio = clamp(teff_f0 / Math.max(0.8, teff_f1), 1.0, 9.5);

  const sustainBreakdown = computeStrictSustainScore(f0Hz, teff_f0, qFactor, tailPurityRatio);
  const sustainScore = sustainBreakdown.total;

  const meanCents = centsSeries.length > 0 ? centsSeries.reduce((a, b) => a + b, 0) / centsSeries.length : 0;
  const varianceCents = centsSeries.length > 1
    ? centsSeries.reduce((acc, c) => acc + Math.pow(c - meanCents, 2), 0) / centsSeries.length
    : 0.25;
  const sigmaCents = clamp(Math.sqrt(varianceCents), 0.05, 18.0);
  const r2 = schroederF0.r2;

  const dftResult = computeDftWahWahSpectrum(rawDecaySeries, schroederF0.slope, schroederF0.intercept, noiseFloorDb);
  const beatHz = dftResult.beatHz;
  const beatDepthDb = dftResult.depthDb;

  const sigmaScore = clamp(100 - sigmaCents * 18, 22, 99);
  const r2Score = clamp((r2 - 0.70) * 320, 25, 99);
  const stabilityScore = Math.round(0.55 * sigmaScore + 0.45 * r2Score);

  const idealRatios = [2.0, 2.78, 3.0, 4.0, 5.25, 6.80];
  let consonanceAcc = 0;
  for (const p of peaks) {
    const r = p.freq / f0Hz;
    if (r < 1.1) { consonanceAcc += 95; continue; }
    let minDiff = Infinity;
    for (const ir of idealRatios) {
      const diffCents = Math.abs(1200 * Math.log2(r / ir));
      if (diffCents < minDiff) minDiff = diffCents;
    }
    consonanceAcc += clamp(98 - minDiff * 0.45, 35, 98);
  }
  const consonanceScore = peaks.length > 0 ? consonanceAcc / peaks.length : 70;
  const densityScore = peaks.length >= 3 && peaks.length <= 6 ? 92 : (peaks.length === 2 || peaks.length === 7 ? 78 : 60);
  const snrDb = Math.max(0, f0Peak.db - noiseFloorDb);
  const hnrScore = clamp(32 + snrDb * 1.15, 20, 98);
  const harmonicsScore = Math.round(0.55 * consonanceScore + 0.25 * densityScore + 0.20 * hnrScore);

  let overtonePower = 0;
  for (const p of peaks) {
    if (p.freq > f0Hz * 1.35) overtonePower += Math.pow(10, p.db / 10);
  }
  const f0Power = Math.pow(10, f0Peak.db / 10);
  const f0DominanceDb = overtonePower > 0 ? 10 * Math.log10(f0Power / overtonePower) : 16;
  const domScore = clamp(52 + f0DominanceDb * 2.8, 18, 98);

  let weightedFreqSum = 0, totalLinearPow = 0;
  for (const p of peaks) {
    const lin = Math.pow(10, p.db / 10);
    weightedFreqSum += p.freq * lin;
    totalLinearPow += lin;
  }
  const centroidHz = totalLinearPow > 0 ? weightedFreqSum / totalLinearPow : f0Hz;
  const centroidRatio = centroidHz / Math.max(1, f0Hz);
  const centroidScore = clamp(102 - Math.max(0, centroidRatio - 1.10) * 38, 20, 98);
  const droneScore = clamp(35 + tailPurityRatio * 20, 20, 98);
  const depthScore = Math.round(0.45 * domScore + 0.35 * centroidScore + 0.20 * droneScore);

  const antiChatterScore = computeStrictAntiChatterScore(avgSpec, f0Hz, binWidth, noiseFloorDb);
  const dynScore = clamp(30 + snrDb * 1.15, 20, 98);

  const modeScore = mode === 'percussion'
    ? Math.round(0.28 * sustainScore + 0.27 * stabilityScore + 0.20 * harmonicsScore + 0.17 * depthScore + 0.08 * dynScore)
    : Math.round(0.32 * antiChatterScore + 0.28 * stabilityScore + 0.18 * depthScore + 0.22 * sustainScore);

  const doubletInfo = computeModalDoubletZoom(avgSpec, f0Hz, sampleRate, fftSize);

  return {
    mode, modeScore, f0Hz, f1Hz, f1Ratio, teff_f0, t20_f0, teff_f1, decayRateDbSec, qFactor,
    tailPurityRatio, sustainBreakdown, sustainScore, stabilityScore, harmonicsScore, depthScore,
    antiChatterScore, sigmaCents, r2, beatHz, beatDepthDb, dftSpectrum: dftResult.spectrum,
    doubletData: doubletInfo.points, doubletMetrics: doubletInfo.metrics, centsSeries,
    upperEnvF0, upperEnvF1, schroederCurve: schroederF0.curve, isoF0: schroederF0,
    f0DominanceDb, centroidRatio, snrDb, noiseFloorDb, peaks, avgSpectrum: avgSpec,
    sampleRate, fftSize
  };
}

function computeUpperPeakEnvelope(points) {
  if (points.length < 5) return points;
  const out = [];
  for (let i = 0; i < points.length; i++) {
    let localMax = -120;
    for (let j = Math.max(0, i - 3); j <= Math.min(points.length - 1, i + 3); j++) {
      if (points[j].db > localMax) localMax = points[j].db;
    }
    out.push({ t: points[i].t, db: localMax });
  }
  return out;
}

function computeSchroederEnergyDecay(envPoints, noiseFloorDb) {
  if (envPoints.length < 5) {
    return { teff: 7.0, t20: 7.0, slope: -2.8, intercept: -5, r2: 0.90, startT: 0, endT: 4, peakDb: -5, curve: [] };
  }
  const peakDb = Math.max(...envPoints.slice(0, Math.min(12, envPoints.length)).map(p => p.db));
  const validPoints = envPoints.filter(p => p.db >= noiseFloorDb + 5.5);
  const pts = validPoints.length >= 5 ? validPoints : envPoints;

  const linEnergy = pts.map(p => Math.pow(10, p.db / 10));
  const totalEnergy = linEnergy.reduce((a, b) => a + b, 0) || 1e-12;
  let cumEnergy = totalEnergy;
  const ediCurve = pts.map((p, idx) => {
    const dbEdi = peakDb + 10 * Math.log10(Math.max(cumEnergy / totalEnergy, 1e-9));
    cumEnergy -= linEnergy[idx];
    return { t: p.t, db: dbEdi };
  });

  let win = ediCurve.filter(p => p.db <= peakDb - 3.0 && p.db >= peakDb - 18.0);
  if (win.length < 4) win = ediCurve.slice(0, Math.max(4, Math.floor(ediCurve.length * 0.75)));

  const n = win.length;
  let sumT = 0, sumY = 0, sumTT = 0, sumTY = 0;
  for (const p of win) { sumT += p.t; sumY += p.db; sumTT += p.t * p.t; sumTY += p.t * p.db; }
  const denom = n * sumTT - sumT * sumT;
  let slope = Math.abs(denom) > 1e-9 ? (n * sumTY - sumT * sumY) / denom : -2.0;
  if (slope > -0.22) slope = -0.22;
  const intercept = (sumY - slope * sumT) / n;

  const meanY = sumY / n;
  let ssTot = 0, ssRes = 0;
  for (const p of win) {
    ssTot += Math.pow(p.db - meanY, 2);
    ssRes += Math.pow(p.db - (slope * p.t + intercept), 2);
  }
  const r2 = ssTot > 1e-6 ? clamp(1 - ssRes / ssTot, 0.5, 0.999) : 0.94;
  const teff = clamp(-20.0 / slope, 1.0, 95);

  return { teff, t20: teff * 0.96, slope, intercept, r2, startT: win[0].t, endT: win[win.length - 1].t, peakDb, curve: ediCurve };
}

function computeDftWahWahSpectrum(decaySeries, slope, intercept, noiseFloorDb) {
  const valid = decaySeries.filter(d => d.f0Db > noiseFloorDb + 7.5);
  if (valid.length < 18) return { beatHz: 0, depthDb: 0, spectrum: [] };

  const detrended = valid.map(d => ({ t: d.t, val: d.f0Db - (slope * d.t + intercept) }));
  const sortedVals = detrended.map(x => x.val).sort((a, b) => a - b);
  const depthDb = Math.max(0, (sortedVals[Math.floor(sortedVals.length * 0.90)] || 0) - (sortedVals[Math.floor(sortedVals.length * 0.10)] || 0));

  const spectrum = [];
  let bestFreq = 0, bestMag = 0;
  const n = detrended.length;

  for (let f = 0.25; f <= 12.001; f += 0.05) {
    let re = 0, im = 0;
    for (let i = 0; i < n; i++) {
      const angle = 2 * Math.PI * f * detrended[i].t;
      re += detrended[i].val * Math.cos(angle);
      im -= detrended[i].val * Math.sin(angle);
    }
    const mag = (2 / n) * Math.sqrt(re * re + im * im);
    const freqRounded = Number(f.toFixed(2));
    spectrum.push({ freq: freqRounded, mag });
    if (mag > bestMag) { bestMag = mag; bestFreq = freqRounded; }
  }

  return { beatHz: depthDb < 1.0 ? 0 : bestFreq, depthDb, spectrum };
}

function computeModalDoubletZoom(avgSpec, f0Hz, sampleRate, fftSize) {
  const binWidth = sampleRate / fftSize;
  const points = [];
  const minF = Math.max(20, f0Hz - 10);
  const maxF = f0Hz + 10;

  for (let f = minF; f <= maxF; f += 0.05) {
    const centerBin = f / binWidth;
    const b0 = Math.floor(centerBin);
    let linSum = 0, wSum = 0;
    for (let k = Math.max(1, b0 - 3); k <= Math.min(avgSpec.length - 2, b0 + 4); k++) {
      const d = centerBin - k;
      const w = Math.abs(d) < 1e-6 ? 1.0 : Math.sin(Math.PI * d) / (Math.PI * d) * Math.exp(-0.35 * d * d);
      linSum += Math.pow(10, avgSpec[k] / 10) * Math.max(0, w);
      wSum += Math.max(0, w);
    }
    points.push({ freq: Number(f.toFixed(2)), db: 10 * Math.log10(Math.max(linSum / Math.max(1e-6, wSum), 1e-11)) });
  }

  const localPeaks = [];
  for (let i = 2; i < points.length - 2; i++) {
    if (points[i].db >= points[i - 1].db && points[i].db >= points[i + 1].db &&
        points[i].db >= points[i - 2].db && points[i].db >= points[i + 2].db) {
      localPeaks.push(points[i]);
    }
  }
  localPeaks.sort((a, b) => b.db - a.db);
  const primary = localPeaks[0] || { freq: f0Hz, db: -10 };
  const secondary = localPeaks.find(p => Math.abs(p.freq - primary.freq) >= 0.35 && p.db >= primary.db - 18) || null;

  let f0a = primary, f0b = secondary;
  if (f0a && f0b && f0a.freq > f0b.freq) [f0a, f0b] = [f0b, f0a];

  return {
    points,
    metrics: {
      hasDoublet: Boolean(f0a && f0b),
      f0a,
      f0b,
      deltaF: (f0a && f0b) ? Math.abs(f0b.freq - f0a.freq) : 0,
      ampDiffDb: (f0a && f0b) ? Math.abs(f0b.db - f0a.db) : 99
    }
  };
}

function computeStrictAntiChatterScore(avgSpec, f0Hz, binWidth, noiseFloorDb) {
  const f0Bin = Math.round(f0Hz / binWidth);
  const highStartBin = Math.min(avgSpec.length - 1, Math.round(2200 / binWidth));
  let lowPeak = -100;
  for (let b = Math.max(1, f0Bin - 4); b <= Math.min(avgSpec.length - 1, f0Bin + 4); b++) {
    if (avgSpec[b] > lowPeak) lowPeak = avgSpec[b];
  }
  let highAvg = 0, count = 0;
  for (let b = highStartBin; b < avgSpec.length; b++) { highAvg += avgSpec[b]; count++; }
  highAvg = count > 0 ? highAvg / count : noiseFloorDb;
  return Math.round(clamp(30 + (lowPeak - highAvg) * 1.15, 20, 98));
}

function clamp(val, min, max) {
  return Math.max(min, Math.min(max, val));
}

// ==================== COMMENTI PER GRAFICO & CALIBRAZIONE ====================
function updateAllChartComments(res) {
  const ids = ['fft', 'wave', 'decay', 'doublet', 'waterfall', 'stab'];
  if (!res) {
    ids.forEach(id => {
      const badge = document.getElementById(`badge-score-${id}`);
      const content = document.getElementById(`content-comment-${id}`);
      if (badge) badge.textContent = 'In attesa';
      if (content) content.textContent = 'Esegui una misura dal microfono o avvia il Simulatore DSP dal menu parametri.';
    });
    return;
  }

  const analyses = buildPerChartProfessionalAnalyses(res);
  const modeTag = res.mode === 'rubbing' ? 'SFREGAMENTO' : 'PERCUSSIONE';

  const summaryFft = document.getElementById('chart-fft-summary');
  if (summaryFft) summaryFft.textContent = `f0 ${res.f0Hz.toFixed(1)}Hz • ${res.peaks.length} picchi`;
  const summaryDecay = document.getElementById('chart-decay-summary');
  if (summaryDecay) summaryDecay.textContent = `Teff ${res.teff_f0.toFixed(1)}s • Q ${res.qFactor}`;
  const summaryDoublet = document.getElementById('chart-doublet-summary');
  if (summaryDoublet) summaryDoublet.textContent = res.doubletMetrics?.hasDoublet ? `Δf = ${res.doubletMetrics.deltaF.toFixed(2)} Hz` : 'Picco unico centrato';
  const summaryStab = document.getElementById('chart-stab-summary');
  if (summaryStab) summaryStab.textContent = `DFT Beat: ${res.beatHz.toFixed(2)} Hz • σ ${res.sigmaCents.toFixed(2)}c`;

  ids.forEach(id => {
    const item = analyses[id];
    if (!item) return;
    const badge = document.getElementById(`badge-score-${id}`);
    const content = document.getElementById(`content-comment-${id}`);
    if (badge) badge.textContent = `${item.score}/100 • ${item.shortVerdict}`;
    if (content) {
      content.innerHTML = `
        <div class="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-slate-800/80">
          <div class="flex flex-wrap items-center gap-2">
            <span class="px-2 py-0.5 rounded bg-slate-800 text-amber-300 font-mono font-bold text-[10px]">❄ ${modeTag}</span>
            <span class="px-2.5 py-0.5 rounded-lg bg-emerald-500/15 border border-emerald-500/40 text-emerald-300 font-mono font-bold text-[11px]">★ ${item.bestFeature}</span>
          </div>
          <span class="font-mono font-extrabold text-amber-300 text-xs">Valutazione: ${item.score} / 100</span>
        </div>
        <p class="text-slate-100 leading-[1.65]">${item.commentary}</p>
        <p class="text-slate-300 text-[11.5px] bg-slate-900/80 border border-slate-800 rounded-xl px-3 py-2"><strong class="text-amber-300">Giudizio Tecnico:</strong> ${item.technicalVerdict}</p>
      `;
    }
  });
}

function buildPerChartProfessionalAnalyses(res) {
  const note0 = freqToNoteInfo(res.f0Hz);
  const sb = res.sustainBreakdown;
  const dm = res.doubletMetrics || { hasDoublet: false, deltaF: 0, ampDiffDb: 99 };

  const fftScore = Math.round(0.60 * res.harmonicsScore + 0.40 * res.depthScore);
  const intervalName = identifyOrganologicalInterval(res.f1Ratio);
  const fftBest = res.f0DominanceDb >= 6 ? `Dominanza f0 (+${res.f0DominanceDb.toFixed(1)} dB)` : `Accordo Modale (${intervalName})`;

  const waveScore = Math.round(0.55 * res.depthScore + 0.45 * res.antiChatterScore);
  const doubletScore = dm.hasDoublet && dm.deltaF >= 0.35
    ? Math.round(clamp(68 + (dm.deltaF <= 2.4 ? 18 : 8) + (dm.ampDiffDb <= 4.5 ? 12 : 4), 25, 98))
    : 82;
  const waterfallScore = Math.round(0.50 * res.sustainScore + 0.50 * res.harmonicsScore);

  return {
    fft: {
      score: fftScore,
      shortVerdict: fftScore >= 80 ? 'Eccellente' : 'Buono',
      bestFeature: fftBest,
      commentary: `Fondamentale a <strong>${res.f0Hz.toFixed(2)} Hz (${note0.full})</strong> con <strong>${res.peaks.length} parziali</strong> (SNR ${res.snrDb.toFixed(1)} dB) e f1 a <strong>${res.f1Hz.toFixed(1)} Hz</strong> (${res.f1Ratio.toFixed(2)}×, ${intervalName}).`,
      technicalVerdict: fftScore >= 82 ? 'Distribuzione armonica eccellente e spettro pulito.' : 'Buon bilanciamento spettrale.'
    },
    wave: {
      score: waveScore,
      shortVerdict: waveScore >= 80 ? 'Pulita' : 'Regolare',
      bestFeature: `Indice Anti-Chatter ${res.antiChatterScore}/100`,
      commentary: `Portante a <strong>${res.f0Hz.toFixed(2)} Hz</strong> (T = ${(1000 / Math.max(20, res.f0Hz)).toFixed(2)} ms) con modulazione di battimento <strong>${res.beatDepthDb.toFixed(1)} dB</strong>.`,
      technicalVerdict: waveScore >= 82 ? 'Forma d’onda fluida e arrotondata.' : 'Onda coerente e controllata.'
    },
    decay: {
      score: res.sustainScore,
      shortVerdict: sb.sustainClass.replace('Sustain ', ''),
      bestFeature: `Q = ${res.qFactor} • Teff ${res.teff_f0.toFixed(1)}s`,
      commentary: `Curva Schroeder EDI (-3 → -18 dB): <strong>Teff = ${res.teff_f0.toFixed(1)} s</strong> (${res.decayRateDbSec.toFixed(2)} dB/s), <strong>Q = ${res.qFactor}</strong>, pulizia coda <strong>${res.tailPurityRatio.toFixed(2)}×</strong>.`,
      technicalVerdict: res.sustainScore >= 82 ? 'Sustain superiore: bordone lungo e vellutato.' : 'Persistenza energetica regolare.'
    },
    doublet: {
      score: doubletScore,
      shortVerdict: dm.hasDoublet ? `Δf ${dm.deltaF.toFixed(2)}Hz` : 'Nota Pura',
      bestFeature: dm.hasDoublet ? `f0a ${dm.f0a.freq.toFixed(2)} / f0b ${dm.f0b.freq.toFixed(2)} Hz` : 'Simmetria Costruttiva',
      commentary: dm.hasDoublet
        ? `Scissione modale <strong>f0a = ${dm.f0a.freq.toFixed(2)} Hz</strong> e <strong>f0b = ${dm.f0b.freq.toFixed(2)} Hz</strong> con <strong>Δf = ${dm.deltaF.toFixed(2)} Hz</strong> (${classifyBrainwave(dm.deltaF)}).`
        : `Picco fondamentale singolo e compatto attorno a <strong>${res.f0Hz.toFixed(2)} Hz</strong> (Δf < 0.35 Hz).`,
      technicalVerdict: dm.hasDoublet ? 'Doppietto artigianale ben definito.' : 'Emissione continua e ferma.'
    },
    waterfall: {
      score: waterfallScore,
      shortVerdict: waterfallScore >= 80 ? 'Omogeneo' : 'Coerente',
      bestFeature: `Estinzione Acuti ${res.tailPurityRatio.toFixed(2)}×`,
      commentary: `Banda fondamentale a <strong>${res.f0Hz.toFixed(1)} Hz</strong> costante nel tempo mentre f1 (${res.f1Hz.toFixed(1)} Hz) decanta progressivamente.`,
      technicalVerdict: 'Evoluzione timbrica ordinata.'
    },
    stab: {
      score: res.stabilityScore,
      shortVerdict: `σ ${res.sigmaCents.toFixed(2)}c`,
      bestFeature: `σ = ${res.sigmaCents.toFixed(2)}c • R² = ${res.r2.toFixed(3)}`,
      commentary: `Deriva media <strong>σ = ${res.sigmaCents.toFixed(2)} cents</strong>, linearità <strong>R² = ${res.r2.toFixed(3)}</strong> e battimento DFT a <strong>${res.beatHz.toFixed(2)} Hz</strong>.`,
      technicalVerdict: res.stabilityScore >= 82 ? 'Intonazione granitica e battimento regolare.' : 'Buona tenuta intonativa.'
    }
  };
}

function getPhysicalReferenceParameters(f0Hz) {
  const strict = Number(appSettings.sustainStrictness) || 1.30;
  const teffRef = clamp(9.5 + 3900.0 / Math.max(40, f0Hz), 10.5, 48.0) * strict;
  const qRef = 0.681 * f0Hz * teffRef;
  let registerName = 'Medio (225–420 Hz)';
  if (f0Hz < 130) registerName = 'Sub-Basso (<130 Hz)';
  else if (f0Hz < 225) registerName = 'Basso (130–225 Hz)';
  else if (f0Hz >= 720) registerName = 'Acuto (>720 Hz)';
  else if (f0Hz >= 420) registerName = 'Medio-Acuto (420–720 Hz)';
  return { teffRef, qRef, registerName, strict };
}

function mapRatioToStrictScore(ratio) {
  if (ratio <= 0) return 0;
  if (ratio < 1.0) return clamp(74.0 * Math.pow(ratio, 1.45), 8, 74);
  return clamp(74.0 + 25.0 * (1.0 - Math.exp(-(ratio - 1.0) / 0.25)), 74, 99);
}

function computeStrictSustainScore(f0Hz, teff_f0, qFactor, tailPurityRatio) {
  const ref = getPhysicalReferenceParameters(f0Hz);
  const qScore = mapRatioToStrictScore(qFactor / Math.max(1, ref.qRef));
  const tScore = mapRatioToStrictScore(teff_f0 / Math.max(0.5, ref.teffRef));
  const tailScore = mapRatioToStrictScore(tailPurityRatio / 2.65);
  const total = Math.round(clamp(0.50 * qScore + 0.35 * tScore + 0.15 * tailScore, 0, 99));

  let sustainClass = 'Coda Breve / Smorzata';
  if (total >= 91) sustainClass = 'Sustain Museale / Raro';
  else if (total >= 80) sustainClass = 'Sustain Eccellente';
  else if (total >= 66) sustainClass = 'Sustain Professionale';
  else if (total >= 50) sustainClass = 'Sustain Standard / Medio';

  return {
    total, sustainClass, qScore: Math.round(qScore), tScore: Math.round(tScore), tailScore: Math.round(tailScore),
    qRef: Math.round(ref.qRef), teffRef: Number(ref.teffRef.toFixed(1)), register: ref.registerName,
    formulaSummary: `Q:${Math.round(qScore)}×50% + EDI:${Math.round(tScore)}×35% + Coda:${Math.round(tailScore)}×15% | Target: ${ref.teffRef.toFixed(1)}s • Q ${Math.round(ref.qRef)}`
  };
}

function computeCombinedEvaluation(percRes, rubRes) {
  const vPerc = percRes ? percRes.modeScore : null;
  const vRub = rubRes ? rubRes.modeScore : null;
  if (vPerc !== null && vRub !== null) {
    const baseAvg = 0.50 * vPerc + 0.50 * vRub;
    const diff = Math.abs(vPerc - vRub);
    const dominanceBonus = Math.max(vPerc, vRub) > 88 && diff > 7 ? Math.min(2.5, 0.20 * (diff - 7)) : 0;
    const pitchShiftCents = Math.abs(1200 * Math.log2(percRes.f0Hz / rubRes.f0Hz));
    const coherencePenalty = pitchShiftCents > 4.0 ? Math.min(8.0, (pitchShiftCents - 4.0) * 0.65) : 0;
    const finalScore = Math.round(clamp(baseAvg + dominanceBonus - coherencePenalty, 0, 99));
    let vocation = 'Equilibrato (Percussione & Canto)';
    if (vPerc - vRub >= 6) vocation = 'Vocazione Percussiva';
    else if (vRub - vPerc >= 6) vocation = 'Vocazione Cantabile (Sfregamento)';
    return { isCombined: true, vPerc, vRub, finalScore, dominanceBonus, coherencePenalty, pitchShiftCents, vocation };
  }
  return {
    isCombined: false, vPerc, vRub, finalScore: vPerc ?? vRub ?? 0, dominanceBonus: 0, coherencePenalty: 0, pitchShiftCents: 0,
    vocation: vPerc !== null ? 'Rilievo Singolo: Percussione' : 'Rilievo Singolo: Sfregamento'
  };
}

// ==================== UI HELPERS & DASHBOARD ====================
function freqToNoteInfo(freqHz) {
  const a4 = appSettings.a4 || 440;
  const midi = 69 + 12 * Math.log2(Math.max(10, freqHz) / a4);
  const nearestMidi = Math.round(midi);
  const cents = Math.round((midi - nearestMidi) * 100);
  const names = ['Do', 'Do#', 'Re', 'Re#', 'Mi', 'Fa', 'Fa#', 'Sol', 'Sol#', 'La', 'La#', 'Si'];
  const noteName = names[((nearestMidi % 12) + 12) % 12];
  const octave = Math.floor(nearestMidi / 12) - 1;
  return { noteName, octave, cents, full: `${noteName}${octave} (${cents >= 0 ? '+' : ''}${cents}c)` };
}

function classifyBrainwave(hz) {
  if (hz <= 0.1) return 'Monomodale (0 Hz)';
  if (hz < 4.0) return 'Onda Delta (0.5–4 Hz)';
  if (hz < 8.0) return 'Onda Theta (4–8 Hz)';
  if (hz <= 12.5) return 'Onda Alpha (8–12 Hz)';
  return 'Onda Beta (>12.5 Hz)';
}

function identifyOrganologicalInterval(ratio) {
  const refs = [
    { r: 1.00, name: 'Fondamentale f0' },
    { r: 2.00, name: 'Ottava Giusta (2:1)' },
    { r: 2.78, name: 'Quinta Composta Himalayana' },
    { r: 3.00, name: 'Dodicesima Giusta (3:1)' },
    { r: 4.00, name: 'Doppia Ottava (4:1)' },
    { r: 5.25, name: 'Doppia Ottava + 3ª Magg.' },
    { r: 6.80, name: 'Parziale Acuto Brillante' }
  ];
  let best = refs[0], bestCents = Infinity;
  for (const item of refs) {
    const c = 1200 * Math.log2(ratio / item.r);
    if (Math.abs(c) < Math.abs(bestCents)) { bestCents = c; best = item; }
  }
  return `${best.name} (${bestCents >= 0 ? '+' : ''}${Math.round(bestCents)}c)`;
}

function setElText(id, text) {
  const el = document.getElementById(id);
  if (el) el.textContent = text;
}
function setElHtml(id, html) {
  const el = document.getElementById(id);
  if (el) el.innerHTML = html;
}

function updateDashboardUI(res) {
  const comb = currentMeasurement.combinedScore || computeCombinedEvaluation(currentMeasurement.percussion, currentMeasurement.rubbing);
  const sb = res.sustainBreakdown;

  setElText('snap-score-perc', comb.vPerc !== null ? `${comb.vPerc}/100` : '--');
  setElText('snap-score-rub', comb.vRub !== null ? `${comb.vRub}/100` : '--');
  setElText('snap-score-comb', `${comb.finalScore}/100`);
  setElText('snap-bonus-tag', comb.isCombined ? `Bonus: +${comb.dominanceBonus.toFixed(1)} pt` : '50/50 + Bonus');

  const note0 = freqToNoteInfo(res.f0Hz);
  setElText('snap-f0-hz', `${res.f0Hz.toFixed(2)} Hz`);
  setElText('snap-f0-note', `${note0.full} (La4=${appSettings.a4})`);
  setElText('snap-f1-hz', `${res.f1Hz.toFixed(1)} Hz`);
  setElText('snap-f1-ratio', `Rapporto: ${res.f1Ratio.toFixed(2)}×`);
  setElText('snap-q-factor', `Q ${res.qFactor}`);
  setElText('snap-t20-rate', `Teff: ${res.teff_f0.toFixed(1)}s | Rif: ${sb.teffRef}s`);
  setElText('snap-beat-hz', res.beatHz > 0 ? `${res.beatHz.toFixed(2)} Hz` : 'Pura (0 Hz)');
  setElText('snap-beat-desc', `σ=${res.sigmaCents.toFixed(2)}c • R²=${res.r2.toFixed(3)}`);
  setElText('snap-harm-score', `${res.harmonicsScore} / 100`);
  setElText('snap-harm-desc', `Parziali: ${res.peaks.length} • f1/f0 ${res.f1Ratio.toFixed(2)}×`);
  setElText('snap-depth-score', `${res.depthScore} / 100`);
  setElText('snap-depth-desc', `Dom f0: ${res.f0DominanceDb >= 0 ? '+' : ''}${res.f0DominanceDb.toFixed(1)} dB`);

  setBar('sustain', res.sustainScore, sb.formulaSummary);
  setBar('stability', res.stabilityScore, `Deriva σ=${res.sigmaCents.toFixed(2)}c • R²=${res.r2.toFixed(3)} • Beat DFT ${res.beatHz.toFixed(2)} Hz`);
  setBar('harmonics', res.harmonicsScore, `f1/f0 = ${res.f1Ratio.toFixed(2)}× • ${res.peaks.length} parziali • SNR ${res.snrDb.toFixed(1)} dB`);
  setBar('depth', res.depthScore, `Dominanza f0: ${res.f0DominanceDb >= 0 ? '+' : ''}${res.f0DominanceDb.toFixed(1)} dB • Centroide: ${res.centroidRatio.toFixed(2)}× f0`);
  setBar('perc', comb.vPerc ?? 0, comb.vPerc !== null ? 'Valutazione colpo ponderata.' : 'Esegui un rilievo in Percussione.');
  setBar('rub', comb.vRub ?? 0, comb.vRub !== null ? 'Valutazione canto continuo + tenuta.' : 'Esegui un rilievo in Sfregamento.');

  setElText('det-t20-f0', `${res.teff_f0.toFixed(1)}s / ${res.t20_f0.toFixed(1)}s`);
  setElText('det-t20-f1', `${res.teff_f1.toFixed(1)} s`);
  setElText('det-tail-ratio', `${res.tailPurityRatio.toFixed(2)}×`);
  setElText('det-decay-rate', `${res.decayRateDbSec.toFixed(2)} dB/s`);
  setElText('det-drift', `${res.sigmaCents.toFixed(2)} cents`);
  setElText('det-r2', res.r2.toFixed(3));
  setElText('det-f0-dom', `${res.f0DominanceDb >= 0 ? '+' : ''}${res.f0DominanceDb.toFixed(1)} dB`);
  setElText('det-centroid', `${res.centroidRatio.toFixed(2)}× / ${res.snrDb.toFixed(0)}dB`);
  setElText('det-snr', `SNR: ${res.snrDb.toFixed(1)} dB`);

  const structured = buildStructuredProfessionalJudgment(res, comb);
  setElText('judg-tier-badge', structured.tierLabel);
  setElText('judg-profile-tag', structured.profileTag);
  setElText('judg-exec-meta', structured.execMeta);
  setElHtml('judg-executive-summary', structured.executiveHtml);
  setElHtml('judg-timbre', structured.timbre);
  setElHtml('judg-strengths', structured.strengths);
  setElHtml('judg-flaws', structured.flaws);
  setElHtml('judg-best-use', structured.bestUse);
  setElHtml('judg-pairings', structured.pairings);

  renderPeaksTable(res.peaks, res.f0Hz, res.f1Hz);
}

function setBar(key, score, desc) {
  setElText(`bar-${key}-val`, `${score}/100`);
  const fill = document.getElementById(`bar-${key}-fill`);
  if (fill) fill.style.width = `${Math.max(4, Math.min(100, score))}%`;
  setElText(`bar-${key}-desc`, desc);
}

function buildStructuredProfessionalJudgment(res, comb) {
  const note0 = freqToNoteInfo(res.f0Hz);
  const sb = res.sustainBreakdown;
  const score = comb.finalScore;

  let tierLabel = 'Standard / Uso Ritmico Breve';
  if (score >= 90) tierLabel = 'Strumento Master / Collezione';
  else if (score >= 78) tierLabel = 'Professionale da Sessione';
  else if (score >= 62) tierLabel = 'Buono Strumento di Pratica';

  const intervalLabel = Math.abs(res.f1Ratio - 2.0) < 0.14
    ? 'prossimo all’ottava giusta (2.00×)'
    : (Math.abs(res.f1Ratio - 2.78) < 0.18 ? 'prossimo alla quinta composta himalayana (2.78×)' : 'con assetto modale asimmetrico');
  const warmthLabel = res.centroidRatio <= 1.28 ? 'scuro, caldo e avvolgente' : (res.centroidRatio <= 1.65 ? 'equilibrato' : 'aperto e cristallino');
  const beatPhrase = res.beatHz > 0 ? `battimento DFT a <strong>${res.beatHz.toFixed(2)} Hz</strong> (${classifyBrainwave(res.beatHz)})` : 'emissione lineare monomodale';

  const execPara1 = `<strong>Inquadramento:</strong> Classificato come <strong>${tierLabel}</strong> (${score}/100) nel registro <strong>${sb.register}</strong>, intonato su <strong>${res.f0Hz.toFixed(2)} Hz (${note0.full})</strong> con timbro ${warmthLabel} e f1 a <strong>${res.f1Hz.toFixed(1)} Hz</strong> (${res.f1Ratio.toFixed(2)}×, ${intervalLabel}).`;
  const execPara2 = `<strong>Energia &amp; Stabilità:</strong> Fattore <strong>Q = ${res.qFactor}</strong> con <strong>Teff = ${res.teff_f0.toFixed(1)} s</strong> (target ${sb.teffRef} s, Sustain <strong>${res.sustainScore}/100</strong>). Stabilità <strong>${res.stabilityScore}/100</strong> (σ = ${res.sigmaCents.toFixed(2)}c, R² = ${res.r2.toFixed(3)}) e ${beatPhrase}.`;
  const execPara3 = `<strong>Verdetto:</strong> ${score >= 86 ? 'Strumento di altissimo pregio acustico, idoneo a bagni sonori professionali e lavoro terapeutico profondo.' : (score >= 70 ? 'Strumento solido e bilanciato per pratica meditativa e armonizzazione.' : 'Strumento con decadimento rapido, indicato per accenti ritmici o pulizia energetica.')}`;

  const strengths = [];
  if (res.qFactor >= sb.qRef * 0.85) strengths.push(`<strong>Alta efficienza modale:</strong> Q = ${res.qFactor}, Teff = ${res.teff_f0.toFixed(1)} s.`);
  if (res.tailPurityRatio >= 2.0) strengths.push(`<strong>Pulizia coda (${res.tailPurityRatio.toFixed(2)}×):</strong> i sovratoni svaniscono lasciando la fondamentale pura.`);
  if (res.beatHz >= 0.55 && res.beatHz <= 2.10) strengths.push(`<strong>Pulsazione wah-wah (${res.beatHz.toFixed(2)} Hz):</strong> battimento lento e ipnotico.`);
  if (strengths.length === 0) strengths.push(`<strong>Attacco leggibile:</strong> fondamentale centrata su ${res.f0Hz.toFixed(1)} Hz (SNR ${res.snrDb.toFixed(1)} dB).`);

  const flaws = [];
  if (res.teff_f0 < sb.teffRef * 0.72) flaws.push(`<strong>Sustain sotto target (${res.teff_f0.toFixed(1)}s vs ${sb.teffRef}s):</strong> smorzamento interno rapido.`);
  if (res.beatHz > 3.2) flaws.push(`<strong>Battimento vivace (${res.beatHz.toFixed(2)} Hz):</strong> modulazione rapida.`);
  if (res.sigmaCents > 1.8) flaws.push(`<strong>Deriva intonativa (σ = ${res.sigmaCents.toFixed(2)}c).</strong>`);

  const selectedType = (document.getElementById('save-type')?.value || '').toLowerCase();
  let bestUse = '';
  if (selectedType === 'jhumka') {
    bestUse = '• <strong>Proiezione direzionale &amp; Apertura (Jhumka):</strong> grazie al profilo svasato “a fiore”, irradia armonici luminosi verso l’alto; ideale per apertura del plesso cardiaco/gola e diffusione ambientale.';
  } else if (selectedType === 'mani') {
    bestUse = '• <strong>Tenuta cantabile &amp; Focalizzazione (Mani):</strong> il bordo rinforzato garantisce grande stabilità di sfregamento e sustain concentrato; eccellente per lavoro mirato su punti energetici e canto continuo.';
  } else if (res.f0Hz < 130) {
    bestUse = '• <strong>Lavoro somatico a contatto:</strong> plesso solare, zona lombare, piedi e radicamento.';
  } else if (res.f0Hz < 225) {
    bestUse = '• <strong>Armonizzazione area cuore/torace:</strong> distensione e riequilibrio emotivo.';
  } else if (res.f0Hz < 420) {
    bestUse = '• <strong>Centratura &amp; Canto continuo:</strong> risposta al bordo per bordoni melodici.';
  } else {
    bestUse = '• <strong>Pulizia campo sottile &amp; Risveglio:</strong> chiusura sessione e contrappunto.';
  }

  return {
    tierLabel,
    profileTag: `${comb.vocation} • ${sb.register}`,
    execMeta: `Voto ${score}/100 • Rigore ${(Number(appSettings.sustainStrictness) || 1.30).toFixed(2)}×`,
    executiveHtml: `<p>${execPara1}</p><p>${execPara2}</p><p>${execPara3}</p>`,
    executivePlain: `${execPara1.replace(/<[^>]+>/g, '')} ${execPara2.replace(/<[^>]+>/g, '')} ${execPara3.replace(/<[^>]+>/g, '')}`,
    timbre: `<p>• <strong>Intonazione:</strong> ${res.f0Hz.toFixed(2)} Hz — <strong>${note0.full}</strong> (${appSettings.mallet}, ${appSettings.distance}).</p><p>• <strong>Profondità (${res.depthScore}/100):</strong> Centroide ${res.centroidRatio.toFixed(2)}× f0, Dom. f0 ${res.f0DominanceDb.toFixed(1)} dB.</p>`,
    strengths: strengths.map(s => `<p>• ${s}</p>`).join(''),
    flaws: flaws.length > 0 ? flaws.map(f => `<p>• ${f}</p>`).join('') : '<p>• <strong>Nessuna criticità acustica rilevata.</strong></p>',
    bestUse,
    pairings: `<p>• Affianca una campana a <strong>${(res.f0Hz + 2.0).toFixed(1)} Hz</strong> (Δ~2 Hz Delta), <strong>${(res.f0Hz + 6.0).toFixed(1)} Hz</strong> (Δ~6 Hz Theta), quinta giusta (~${(res.f0Hz * 1.4983).toFixed(1)} Hz) o ottava (~${(res.f0Hz * 2.0).toFixed(1)} Hz).</p>`
  };
}

function renderPeaksTable(peaks, f0Hz, f1Hz) {
  const tbody = document.getElementById('peaks-tbody');
  if (!tbody) return;
  if (!peaks || peaks.length === 0) {
    tbody.innerHTML = '<tr><td colspan="7" class="py-4 text-center text-slate-500 font-sans">Nessun picco spettrale acquisito.</td></tr>';
    return;
  }
  const maxDb = Math.max(...peaks.map(p => p.db));
  tbody.innerHTML = peaks.map((p, idx) => {
    const note = freqToNoteInfo(p.freq);
    const ratio = p.freq / f0Hz;
    const isF0 = Math.abs(p.freq - f0Hz) < 2.5;
    const isF1 = !isF0 && Math.abs(p.freq - f1Hz) < 4.0;
    const badge = isF0 ? '<span class="ml-1.5 px-1.5 py-0.5 rounded bg-amber-500/20 text-amber-300 text-[10px]">f0</span>'
      : (isF1 ? '<span class="ml-1.5 px-1.5 py-0.5 rounded bg-sky-500/20 text-sky-300 text-[10px]">f1</span>' : '');
    return `
      <tr class="hover:bg-slate-900/60">
        <td class="py-2 px-2 text-slate-400">${idx + 1}</td>
        <td class="py-2 px-2 font-bold text-slate-100">${p.freq.toFixed(2)} Hz${badge}</td>
        <td class="py-2 px-2 text-slate-300">${note.full}</td>
        <td class="py-2 px-2 text-amber-300">${ratio.toFixed(2)}×</td>
        <td class="py-2 px-2 text-cyan-300 font-sans">${identifyOrganologicalInterval(ratio)}</td>
        <td class="py-2 px-2 text-slate-300">${(p.db - maxDb).toFixed(1)} dB</td>
        <td class="py-2 px-2 text-right space-x-1">
          <button type="button" onclick="reassignModalPeak(${p.freq}, 'f0')" class="px-2 py-0.5 rounded bg-amber-500/20 hover:bg-amber-500/40 text-amber-300 text-[10px]">f0</button>
          <button type="button" onclick="reassignModalPeak(${p.freq}, 'f1')" class="px-2 py-0.5 rounded bg-sky-500/20 hover:bg-sky-500/40 text-sky-300 text-[10px]">f1</button>
        </td>
      </tr>
    `;
  }).join('');
}

window.reassignModalPeak = function(freqHz, role) {
  if (!currentMeasurement.activeResult) return;
  const cur = currentMeasurement.activeResult;
  const modeKey = cur.mode === 'rubbing' ? 'rubbing' : 'percussion';
  const prevBundle = chartBundles[modeKey];
  const sourceFrames = (prevBundle && Array.isArray(prevBundle.frames) && prevBundle.frames.length > 0) ? prevBundle.frames : captureFrames;
  if (!sourceFrames || sourceFrames.length === 0) return;

  const updated = analyzeCapturedFrames(sourceFrames, cur.mode, role === 'f0' ? freqHz : cur.f0Hz, role === 'f1' ? freqHz : cur.f1Hz);
  applyMeasurementResult(updated, prevBundle ? prevBundle.wave : optimalWaveSnapshot, prevBundle ? prevBundle.waterfall : waterfallHistory, sourceFrames);
  showToast(`Riassegnato ${role.toUpperCase()} a ${freqHz.toFixed(2)} Hz.`, 'info');
};

function handleFftCanvasClick(e) {
  const canvas = e.currentTarget;
  const rect = canvas.getBoundingClientRect();
  const clickX = e.clientX - rect.left;
  const clickY = e.clientY - rect.top;

  let nearest = null, bestDist = 26;
  for (const pt of renderedFftPeakPoints) {
    const dist = Math.hypot(pt.x - clickX, pt.y - clickY);
    if (dist < bestDist) {
      bestDist = dist;
      nearest = pt;
    }
  }
  if (nearest) {
    selectedFftPeakFreq = nearest.freq;
    const note = freqToNoteInfo(nearest.freq);
    setElText('fft-selected-peak-info', `Picco selezionato: ${nearest.freq.toFixed(2)} Hz (${note.full}) • Livello ${nearest.db.toFixed(1)} dBFS`);
    document.getElementById('fft-selected-peak-actions')?.classList.remove('hidden');
    drawFftSpectrumChart();
  }
}

// ==================== LAYOUT GRAFICI & CANVAS DRAWING ====================
function syncChartSourceButtonsUI() {
  const bPerc = document.getElementById('btn-chart-src-perc');
  const bRub = document.getElementById('btn-chart-src-rub');
  const badgePerc = document.getElementById('badge-src-perc');
  const badgeRub = document.getElementById('badge-src-rub');
  const pill = document.getElementById('charts-active-source-pill');
  const bannerTxt = document.getElementById('charts-frozen-banner-text');

  if (badgePerc) badgePerc.textContent = chartBundles.percussion ? `(${chartBundles.percussion.result.modeScore}/100)` : '(--)';
  if (badgeRub) badgeRub.textContent = chartBundles.rubbing ? `(${chartBundles.rubbing.result.modeScore}/100)` : '(--)';

  if (bPerc) {
    bPerc.disabled = !chartBundles.percussion;
    bPerc.setAttribute('aria-pressed', String(activeChartSource === 'percussion'));
  }
  if (bRub) {
    bRub.disabled = !chartBundles.rubbing;
    bRub.setAttribute('aria-pressed', String(activeChartSource === 'rubbing'));
  }

  const activeBundle = getActiveChartBundle();
  if (pill) {
    pill.textContent = activeBundle
      ? `${activeBundle.mode === 'rubbing' ? 'SFREGAMENTO' : 'PERCUSSIONE'} • ${activeBundle.timestampStr}`
      : 'IN ATTESA';
  }
  if (bannerTxt && activeBundle) {
    bannerTxt.textContent = `❄ Situazione ottimale congelata (${activeBundle.mode === 'rubbing' ? 'Sfregamento' : 'Percussione'} • f0 ${activeBundle.result.f0Hz.toFixed(2)} Hz).`;
  }
}

function renderChartLayoutControls() {
  const container = document.getElementById('chart-layout-controls');
  if (!container) return;
  container.innerHTML = '';
  appSettings.chartLayout.forEach((item, index) => {
    const card = document.createElement('div');
    card.className = 'flex items-center justify-between gap-2 px-3 py-2 rounded-2xl bg-slate-950 border border-slate-800 text-xs';
    card.innerHTML = `
      <label class="flex items-center gap-2 cursor-pointer flex-1 truncate">
        <input type="checkbox" ${item.enabled ? 'checked' : ''} class="chart-vis-chk accent-amber-500 rounded" data-id="${item.id}" />
        <span class="font-semibold text-slate-200 truncate">${item.label}</span>
      </label>
      <div class="flex items-center gap-1 shrink-0">
        <button type="button" class="chart-move-up px-1.5 py-0.5 rounded bg-slate-800 text-slate-300" data-idx="${index}">↑</button>
        <button type="button" class="chart-move-down px-1.5 py-0.5 rounded bg-slate-800 text-slate-300" data-idx="${index}">↓</button>
      </div>
    `;
    container.appendChild(card);
  });

  container.querySelectorAll('.chart-vis-chk').forEach(chk => {
    chk.addEventListener('change', e => {
      const entry = appSettings.chartLayout.find(x => x.id === e.target.dataset.id);
      if (entry) { entry.enabled = e.target.checked; saveSettings(); applyChartLayoutOrderAndVisibility(); if (!isMicActive) redrawAllCharts(); }
    });
  });
  container.querySelectorAll('.chart-move-up').forEach(btn => {
    btn.addEventListener('click', () => {
      const idx = Number(btn.dataset.idx);
      if (idx > 0) {
        [appSettings.chartLayout[idx - 1], appSettings.chartLayout[idx]] = [appSettings.chartLayout[idx], appSettings.chartLayout[idx - 1]];
        saveSettings(); renderChartLayoutControls(); applyChartLayoutOrderAndVisibility(); if (!isMicActive) redrawAllCharts();
      }
    });
  });
  container.querySelectorAll('.chart-move-down').forEach(btn => {
    btn.addEventListener('click', () => {
      const idx = Number(btn.dataset.idx);
      if (idx < appSettings.chartLayout.length - 1) {
        [appSettings.chartLayout[idx + 1], appSettings.chartLayout[idx]] = [appSettings.chartLayout[idx], appSettings.chartLayout[idx + 1]];
        saveSettings(); renderChartLayoutControls(); applyChartLayoutOrderAndVisibility(); if (!isMicActive) redrawAllCharts();
      }
    });
  });
}

function applyChartLayoutOrderAndVisibility() {
  const parent = document.getElementById('charts-container');
  if (!parent) return;
  appSettings.chartLayout.forEach(item => {
    const card = document.getElementById(`chart-card-${item.id}`);
    if (card) { card.classList.toggle('hidden', !item.enabled); parent.appendChild(card); }
  });
}

function getActiveChartBundle() {
  return chartBundles[activeChartSource] || chartBundles.percussion || chartBundles.rubbing || null;
}

function setupHiDpiCanvas(canvas) {
  if (!canvas) return null;
  const rect = canvas.getBoundingClientRect();
  if (rect.width === 0 || rect.height === 0) return null;
  const dpr = window.devicePixelRatio || 1;
  canvas.width = Math.round(rect.width * dpr);
  canvas.height = Math.round(rect.height * dpr);
  const ctx = canvas.getContext('2d');
  ctx.scale(dpr, dpr);
  return { ctx, w: rect.width, h: rect.height };
}

function redrawAllCharts() {
  drawFftSpectrumChart();
  drawOscilloscopeChart();
  drawDecayChart();
  drawModalDoubletChart();
  drawWaterfallChart();
  drawStabilityAndDftBeatCharts();
}

// ==================== RENDER LIVE NELLA SCHEDA 2 (GRAFICI) ====================
function renderChartsTabLive(timeDomain, sampleRate, liveData) {
  const fftSetup = setupHiDpiCanvas(document.getElementById('canvas-fft'));
  if (fftSetup) {
    const { ctx, w, h } = fftSetup;
    ctx.fillStyle = '#05070c';
    ctx.fillRect(0, 0, w, h);

    const minHz = 40, maxHz = appSettings.fftRange || 1000, spanHz = Math.max(100, maxHz - minHz);
    const padL = 44, padR = 16, padT = 38, padB = 26, plotW = Math.max(40, w - padL - padR), plotH = Math.max(40, h - padT - padB);

    ctx.strokeStyle = 'rgba(51, 65, 85, 0.35)';
    for (let db = -90; db <= 0; db += 15) {
      const y = padT + ((-db) / 95) * plotH;
      ctx.beginPath(); ctx.moveTo(padL, y); ctx.lineTo(padL + plotW, y); ctx.stroke();
      ctx.fillStyle = '#64748b'; ctx.font = '9px monospace'; ctx.textAlign = 'right';
      ctx.fillText(`${db}`, padL - 6, y + 3);
    }
    const stepHz = maxHz <= 600 ? 100 : (maxHz <= 1000 ? 160 : (maxHz <= 1500 ? 250 : (maxHz <= 3000 ? 500 : 1000)));
    for (let hz = minHz; hz <= maxHz; hz += stepHz) {
      const x = padL + ((hz - minHz) / spanHz) * plotW;
      ctx.beginPath(); ctx.moveTo(x, padT); ctx.lineTo(x, padT + plotH); ctx.stroke();
      ctx.fillStyle = '#64748b'; ctx.font = '9px monospace'; ctx.textAlign = 'center';
      ctx.fillText(`${hz}Hz`, x, h - 8);
    }

    const spec = liveData.compSpectrum;
    const binWidth = liveData.binWidth;
    const minBin = Math.max(1, Math.floor(minHz / binWidth));
    const maxBin = Math.min(spec.length - 1, Math.ceil(maxHz / binWidth));

    ctx.strokeStyle = '#f59e0b';
    ctx.lineWidth = 1.8;
    ctx.beginPath();
    for (let b = minBin; b <= maxBin; b++) {
      const x = padL + clamp((b * binWidth - minHz) / spanHz, 0, 1) * plotW;
      const y = padT + ((-Math.max(-95, Math.min(0, spec[b]))) / 95) * plotH;
      b === minBin ? ctx.moveTo(x, y) : ctx.lineTo(x, y);
    }
    ctx.stroke();

    const maxPeaks = Number(appSettings.fftPeaksCount) || 6;
    const visiblePeaks = liveData.topPeaks.filter(p => p.hz >= minHz && p.hz <= maxHz).slice(0, maxPeaks);
    visiblePeaks.forEach((p, idx) => {
      const px = padL + ((p.hz - minHz) / spanHz) * plotW;
      const py = padT + ((-Math.max(-95, Math.min(0, p.db))) / 95) * plotH;
      ctx.fillStyle = idx === 0 ? '#22d3ee' : '#34d399';
      ctx.beginPath(); ctx.arc(px, py, 3.8, 0, Math.PI * 2); ctx.fill();
      if (appSettings.showFftPeakLabels !== false) {
        ctx.font = 'bold 9.5px monospace'; ctx.textAlign = 'center';
        ctx.fillText(`${p.hz.toFixed(1)}Hz`, clamp(px, padL + 32, padL + plotW - 32), Math.max(14, py - 9));
      }
    });

    ctx.fillStyle = '#22d3ee';
    ctx.font = 'bold 10px monospace';
    ctx.textAlign = 'right';
    ctx.fillText('● LIVE IN CORSO', padL + plotW - 4, 16);
  }

  const waveSetup = setupHiDpiCanvas(document.getElementById('canvas-wave'));
  if (waveSetup) {
    const { ctx, w, h } = waveSetup;
    ctx.fillStyle = '#05070c';
    ctx.fillRect(0, 0, w, h);

    const padL = 48, padR = 16, padT = 18, padB = 24;
    const plotW = Math.max(40, w - padL - padR);
    const plotH = Math.max(40, h - padT - padB);
    const midY = padT + plotH / 2;

    ctx.strokeStyle = 'rgba(51, 65, 85, 0.35)';
    [0.25, 0.5, 0.75].forEach(frac => {
      const y = padT + frac * plotH;
      ctx.beginPath(); ctx.moveTo(padL, y); ctx.lineTo(padL + plotW, y); ctx.stroke();
    });
    ctx.strokeStyle = '#475569';
    ctx.beginPath(); ctx.moveTo(padL, midY); ctx.lineTo(padL + plotW, midY); ctx.stroke();

    const f0Hint = liveData.dominantHz || 200;
    const hMode = document.getElementById('osc-scale-h')?.value || 'auto4';
    const targetMs = hMode === 'auto4' ? clamp((4 / Math.max(35, f0Hint)) * 1000, 4, 110) : Number(hMode);
    const samplesToShow = Math.min(timeDomain.length - 64, Math.max(48, Math.round((targetMs / 1000) * sampleRate)));

    const { wave, startIdx, subSampleOffset, peak } = extractStabilizedWaveform(timeDomain, sampleRate, f0Hint, samplesToShow);
    const vMode = document.getElementById('osc-scale-v')?.value || 'auto';
    const maxAmp = vMode === 'auto' ? Math.max(0.005, peak * 1.20) : Number(vMode);

    ctx.strokeStyle = '#34d399';
    ctx.lineWidth = 2.1;
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    ctx.beginPath();
    for (let i = 0; i < samplesToShow; i++) {
      const sampleVal = sampleWaveInterpolated(wave, startIdx + subSampleOffset + i);
      const x = padL + (i / (samplesToShow - 1)) * plotW;
      const y = midY - clamp(sampleVal / maxAmp, -1, 1) * (plotH * 0.45);
      i === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y);
    }
    ctx.stroke();

    ctx.fillStyle = '#22d3ee';
    ctx.font = 'bold 10px monospace';
    ctx.textAlign = 'right';
    ctx.fillText(`● LIVE • ${targetMs.toFixed(1)} ms • Sub-sample Sync`, padL + plotW - 4, h - 7);
  }

  const decaySetup = setupHiDpiCanvas(document.getElementById('canvas-decay'));
  if (decaySetup) {
    const { ctx, w, h } = decaySetup;
    ctx.fillStyle = '#05070c';
    ctx.fillRect(0, 0, w, h);

    const padL = 46, padR = 18, padT = 22, padB = 26;
    const plotW = Math.max(40, w - padL - padR), plotH = Math.max(40, h - padT - padB);
    ctx.strokeStyle = 'rgba(51, 65, 85, 0.35)';
    [-20, -40, -60, -80].forEach(db => {
      const y = padT + ((-db) / 90) * plotH;
      ctx.beginPath(); ctx.moveTo(padL, y); ctx.lineTo(padL + plotW, y); ctx.stroke();
      ctx.fillStyle = '#64748b'; ctx.font = '9px monospace'; ctx.textAlign = 'right';
      ctx.fillText(`${db}dB`, padL - 5, y + 3);
    });

    if (liveSustainHistory.length >= 2) {
      const t0 = liveSustainHistory[0].t;
      const t1 = Math.max(t0 + 1, liveSustainHistory[liveSustainHistory.length - 1].t);
      ctx.strokeStyle = '#f59e0b';
      ctx.lineWidth = 2.2;
      ctx.beginPath();
      liveSustainHistory.forEach((pt, idx) => {
        const x = padL + ((pt.t - t0) / (t1 - t0)) * plotW;
        const y = padT + ((-pt.db) / 90) * plotH;
        idx === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y);
      });
      ctx.stroke();
    }
    ctx.fillStyle = '#22d3ee';
    ctx.font = 'bold 10px monospace';
    ctx.textAlign = 'right';
    ctx.fillText('● INVILUPPO LIVE (Schroeder EDI al termine)', padL + plotW - 4, 15);
  }

  const wfSetup = setupHiDpiCanvas(document.getElementById('canvas-waterfall'));
  if (wfSetup && liveWaterfallHistory.length > 0) {
    const { ctx, w, h } = wfSetup;
    ctx.fillStyle = '#05070c';
    ctx.fillRect(0, 0, w, h);
    const rows = liveWaterfallHistory.length;
    const cols = liveWaterfallHistory[0].length;
    const cellW = w / cols, cellH = h / rows;
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const norm = clamp((liveWaterfallHistory[r][c] + 90) / 85, 0, 1);
        ctx.fillStyle = `hsl(${250 - norm * 215}, 88%, ${8 + norm * 52}%)`;
        ctx.fillRect(c * cellW, r * cellH, Math.ceil(cellW), Math.ceil(cellH));
      }
    }
  }
}

function drawFftSpectrumChart() {
  const setup = setupHiDpiCanvas(document.getElementById('canvas-fft'));
  if (!setup) return;
  const { ctx, w, h } = setup;
  ctx.fillStyle = '#05070c'; ctx.fillRect(0, 0, w, h);
  renderedFftPeakPoints = [];

  const bundle = getActiveChartBundle();
  const res = bundle ? bundle.result : null;
  const spectrum = res ? res.avgSpectrum : null;
  const minHz = 40, maxHz = appSettings.fftRange || 1000, spanHz = Math.max(100, maxHz - minHz);
  const padL = 44, padR = 16, padT = 38, padB = 26, plotW = Math.max(40, w - padL - padR), plotH = Math.max(40, h - padT - padB);

  ctx.strokeStyle = 'rgba(51, 65, 85, 0.35)';
  for (let db = -90; db <= 0; db += 15) {
    const y = padT + ((-db) / 95) * plotH;
    ctx.beginPath(); ctx.moveTo(padL, y); ctx.lineTo(padL + plotW, y); ctx.stroke();
    ctx.fillStyle = '#64748b'; ctx.font = '9px monospace'; ctx.textAlign = 'right';
    ctx.fillText(`${db}`, padL - 6, y + 3);
  }
  const stepHz = maxHz <= 600 ? 100 : (maxHz <= 1000 ? 160 : (maxHz <= 1500 ? 250 : (maxHz <= 3000 ? 500 : 1000)));
  for (let hz = minHz; hz <= maxHz; hz += stepHz) {
    const x = padL + ((hz - minHz) / spanHz) * plotW;
    ctx.beginPath(); ctx.moveTo(x, padT); ctx.lineTo(x, padT + plotH); ctx.stroke();
    ctx.fillStyle = '#64748b'; ctx.font = '9px monospace'; ctx.textAlign = 'center';
    ctx.fillText(`${hz}Hz`, x, h - 8);
  }
  if (!spectrum) return;

  const binWidth = (res.sampleRate || 48000) / (res.fftSize || 8192);
  const minBin = Math.max(1, Math.floor(minHz / binWidth));
  const maxBin = Math.min(spectrum.length - 1, Math.ceil(maxHz / binWidth));

  ctx.strokeStyle = '#f59e0b'; ctx.lineWidth = 1.8; ctx.beginPath();
  for (let b = minBin; b <= maxBin; b++) {
    const x = padL + clamp((b * binWidth - minHz) / spanHz, 0, 1) * plotW;
    const y = padT + ((-Math.max(-95, Math.min(0, spectrum[b]))) / 95) * plotH;
    b === minBin ? ctx.moveTo(x, y) : ctx.lineTo(x, y);
  }
  ctx.stroke();

  if (res.peaks && res.peaks.length > 0) {
    const maxPeaks = Number(appSettings.fftPeaksCount) || 6;
    const selected = [...res.peaks].sort((a, b) => b.db - a.db).slice(0, maxPeaks).sort((a, b) => a.freq - b.freq);
    selected.filter(p => p.freq >= minHz && p.freq <= maxHz).forEach((p, idx) => {
      const isF0 = Math.abs(p.freq - res.f0Hz) < 2.5;
      const isF1 = !isF0 && Math.abs(p.freq - res.f1Hz) < 4.5;
      const isUserSel = selectedFftPeakFreq !== null && Math.abs(p.freq - selectedFftPeakFreq) < 1.5;
      const color = isUserSel ? '#22d3ee' : (isF0 ? '#fbbf24' : (isF1 ? '#38bdf8' : '#34d399'));
      const role = isF0 ? 'f₀' : (isF1 ? 'f₁' : `f${idx + 1}`);
      const px = padL + ((p.freq - minHz) / spanHz) * plotW;
      const py = padT + ((-Math.max(-95, Math.min(0, p.db))) / 95) * plotH;

      renderedFftPeakPoints.push({ x: px, y: py, freq: p.freq, db: p.db });

      if (isUserSel) {
        ctx.strokeStyle = '#22d3ee';
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.arc(px, py, 8, 0, Math.PI * 2);
        ctx.stroke();
      }

      ctx.fillStyle = color; ctx.beginPath(); ctx.arc(px, py, isUserSel ? 4.8 : 3.8, 0, Math.PI * 2); ctx.fill();
      if (appSettings.showFftPeakLabels !== false || isUserSel) {
        ctx.font = 'bold 9.5px monospace'; ctx.textAlign = 'center';
        ctx.fillText(`${role} ${p.freq.toFixed(1)}Hz`, clamp(px, padL + 35, padL + plotW - 35), Math.max(14, py - 10));
      }
    });
  }
}

// ==================== OSCILLOSCOPIO STABILIZZATO (SUB-CAMPIONE + ISTERESI) ====================
function smoothOscillatorTracking(rawF0, rawPeak) {
  const validF0 = (typeof rawF0 === 'number' && Number.isFinite(rawF0) && rawF0 >= 40 && rawF0 <= 2500)
    ? rawF0
    : oscSmoothedF0;

  const f0Alpha = Math.abs(validF0 - oscSmoothedF0) / Math.max(1, oscSmoothedF0) > 0.35 ? 0.12 : 0.28;
  oscSmoothedF0 = oscSmoothedF0 * (1 - f0Alpha) + validF0 * f0Alpha;

  if (typeof rawPeak === 'number' && Number.isFinite(rawPeak)) {
    const safePeak = Math.max(0.004, rawPeak);
    const pkAlpha = safePeak > oscSmoothedPeak ? 0.35 : 0.08;
    oscSmoothedPeak = Math.max(0.004, oscSmoothedPeak * (1 - pkAlpha) + safePeak * pkAlpha);
  }

  return {
    lockedF0: oscSmoothedF0,
    lockedPeak: oscSmoothedPeak,
    peak: oscSmoothedPeak
  };
}

function extractStabilizedWaveform(rawWave, sampleRate, f0HintHz, samplesToShow) {
  const len = rawWave ? rawWave.length : 0;
  if (!rawWave || len < samplesToShow + 64) {
    return {
      wave: rawWave || new Float32Array(0),
      startIdx: 0,
      subSampleOffset: 0,
      peak: 0.02,
      lockedPeak: 0.02
    };
  }

  const { lockedF0 } = smoothOscillatorTracking(f0HintHz, null);

  const halfWin = clamp(Math.round(sampleRate / (lockedF0 * 32)), 2, 12);
  const smooth = new Float32Array(len);
  let runSum = 0;
  const fullWin = halfWin * 2 + 1;

  for (let i = 0; i < Math.min(len, fullWin); i++) runSum += rawWave[i];
  for (let i = 0; i < len; i++) {
    if (i > halfWin && i + halfWin < len) {
      runSum += rawWave[i + halfWin] - rawWave[i - halfWin - 1];
    }
    smooth[i] = runSum / fullWin;
  }

  const searchLimit = Math.max(64, len - samplesToShow - 24);
  let framePeak = 0.004;
  for (let i = 0; i < searchLimit; i++) {
    const a = Math.abs(smooth[i]);
    if (a > framePeak) framePeak = a;
  }
  const { peak } = smoothOscillatorTracking(lockedF0, framePeak);

  const armThreshold = -peak * 0.28;
  const minSlopeLookahead = Math.max(2, Math.round(sampleRate / (lockedF0 * 10)));
  let armed = false;
  let triggerIdx = 0;
  let subSampleOffset = 0;

  for (let i = 2; i < searchLimit; i++) {
    if (!armed && smooth[i] <= armThreshold) {
      armed = true;
    } else if (armed && smooth[i - 1] <= 0 && smooth[i] > 0) {
      const lookIdx = Math.min(len - 1, i + minSlopeLookahead);
      if (smooth[lookIdx] > peak * 0.22) {
        triggerIdx = i;
        const dy = smooth[i] - smooth[i - 1];
        subSampleOffset = Math.abs(dy) > 1e-9 ? clamp(-smooth[i - 1] / dy, 0, 1) : 0;
        break;
      }
    }
  }

  return { wave: smooth, startIdx: triggerIdx, subSampleOffset, peak, lockedPeak: peak };
}

function sampleWaveInterpolated(wave, idxFloat) {
  if (!wave || wave.length === 0) return 0;
  if (wave.length === 1) return wave[0];
  const i0 = Math.max(0, Math.min(wave.length - 2, Math.floor(idxFloat)));
  const frac = idxFloat - i0;
  return wave[i0] * (1 - frac) + wave[i0 + 1] * frac;
}

function drawOscilloscopeChart() {
  const setup = setupHiDpiCanvas(document.getElementById('canvas-wave'));
  if (!setup) return;
  const { ctx, w, h } = setup;
  ctx.fillStyle = '#05070c';
  ctx.fillRect(0, 0, w, h);

  const bundle = getActiveChartBundle();
  const rawWave = bundle ? bundle.wave : null;
  const res = bundle ? bundle.result : null;
  const padL = 50, padR = 16, padT = 20, padB = 26;
  const plotW = Math.max(40, w - padL - padR);
  const plotH = Math.max(40, h - padT - padB);
  const midY = padT + plotH / 2;

  ctx.strokeStyle = 'rgba(51, 65, 85, 0.35)';
  ctx.lineWidth = 1;
  [0.25, 0.5, 0.75].forEach(frac => {
    const y = padT + frac * plotH;
    ctx.beginPath(); ctx.moveTo(padL, y); ctx.lineTo(padL + plotW, y); ctx.stroke();
  });
  for (let d = 1; d < 8; d++) {
    const x = padL + (d / 8) * plotW;
    ctx.beginPath(); ctx.moveTo(x, padT); ctx.lineTo(x, padT + plotH); ctx.stroke();
  }

  ctx.strokeStyle = '#64748b';
  ctx.beginPath(); ctx.moveTo(padL, midY); ctx.lineTo(padL + plotW, midY); ctx.stroke();

  if (!rawWave || rawWave.length < 32) return;

  const sr = (res && res.sampleRate) ? res.sampleRate : 48000;
  const f0Hint = (res && res.f0Hz) ? res.f0Hz : oscSmoothedF0;
  const hMode = document.getElementById('osc-scale-h')?.value || 'auto4';
  const targetMs = hMode === 'auto4'
    ? clamp((4 / Math.max(35, f0Hint)) * 1000, 4, 110)
    : Number(hMode);
  const samplesToShow = Math.min(rawWave.length - 64, Math.max(48, Math.round((targetMs / 1000) * sr)));

  const { wave, startIdx, subSampleOffset, peak } = extractStabilizedWaveform(rawWave, sr, f0Hint, samplesToShow);

  const vMode = document.getElementById('osc-scale-v')?.value || 'auto';
  const maxAmp = vMode === 'auto' ? Math.max(0.005, peak * 1.20) : Number(vMode);

  ctx.fillStyle = '#64748b';
  ctx.font = '9px monospace';
  ctx.textAlign = 'right';
  ctx.fillText(`+${maxAmp.toFixed(2)}`, padL - 6, padT + 8);
  ctx.fillText('0.00', padL - 6, midY + 3);
  ctx.fillText(`-${maxAmp.toFixed(2)}`, padL - 6, padT + plotH - 2);

  ctx.strokeStyle = 'rgba(16, 185, 129, 0.16)';
  ctx.setLineDash([3, 3]);
  [0.5, -0.5].forEach(lvl => {
    const y = midY - lvl * (plotH * 0.45);
    ctx.beginPath(); ctx.moveTo(padL, y); ctx.lineTo(padL + plotW, y); ctx.stroke();
  });
  ctx.setLineDash([]);

  ctx.fillStyle = 'rgba(16, 185, 129, 0.08)';
  ctx.beginPath();
  ctx.moveTo(padL, midY);
  for (let i = 0; i < samplesToShow; i++) {
    const sampleVal = sampleWaveInterpolated(wave, startIdx + subSampleOffset + i);
    const x = padL + (i / (samplesToShow - 1)) * plotW;
    const y = midY - clamp(sampleVal / maxAmp, -1, 1) * (plotH * 0.45);
    ctx.lineTo(x, y);
  }
  ctx.lineTo(padL + plotW, midY);
  ctx.closePath();
  ctx.fill();

  ctx.strokeStyle = '#34d399';
  ctx.lineWidth = 2.2;
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  ctx.beginPath();
  for (let i = 0; i < samplesToShow; i++) {
    const sampleVal = sampleWaveInterpolated(wave, startIdx + subSampleOffset + i);
    const x = padL + (i / (samplesToShow - 1)) * plotW;
    const y = midY - clamp(sampleVal / maxAmp, -1, 1) * (plotH * 0.45);
    i === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y);
  }
  ctx.stroke();

  const msPerDiv = targetMs / 8;
  ctx.fillStyle = '#94a3b8';
  ctx.font = '9.5px monospace';
  ctx.textAlign = 'right';
  ctx.fillText(`Finestra: ${targetMs.toFixed(1)} ms (${msPerDiv.toFixed(1)} ms/div) • Sub-sample Sync`, padL + plotW - 4, h - 7);
}

// ==================== GRAFICI LIVE IN TEMPO REALE (SCHEDA 1) ====================
function drawLiveRealtimeCharts(timeDomain, sampleRate, liveData) {
  const peakReadout = document.getElementById('live-peak-readout');
  if (peakReadout) {
    peakReadout.textContent = `Picco live: ${liveData.dominantHz.toFixed(1)} Hz (${liveData.currentDb.toFixed(1)} dB)`;
  }

  const fftSetup = setupHiDpiCanvas(document.getElementById('canvas-live-fft'));
  if (fftSetup) {
    const { ctx, w, h } = fftSetup;
    ctx.fillStyle = '#05070c';
    ctx.fillRect(0, 0, w, h);

    const minHz = 40, maxHz = 1000, spanHz = maxHz - minHz;
    const padL = 32, padR = 10, padT = 24, padB = 18;
    const plotW = Math.max(30, w - padL - padR);
    const plotH = Math.max(30, h - padT - padB);

    ctx.strokeStyle = 'rgba(51, 65, 85, 0.32)';
    ctx.lineWidth = 1;
    [200, 400, 600, 800].forEach(hz => {
      const x = padL + ((hz - minHz) / spanHz) * plotW;
      ctx.beginPath();
      ctx.moveTo(x, padT);
      ctx.lineTo(x, padT + plotH);
      ctx.stroke();
      ctx.fillStyle = '#64748b';
      ctx.font = '8.5px monospace';
      ctx.textAlign = 'center';
      ctx.fillText(`${hz}`, x, h - 5);
    });

    const spec = liveData.compSpectrum;
    const binWidth = liveData.binWidth;
    const minBin = Math.max(1, Math.floor(minHz / binWidth));
    const maxBin = Math.min(spec.length - 1, Math.ceil(maxHz / binWidth));

    ctx.strokeStyle = '#f59e0b';
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    for (let b = minBin; b <= maxBin; b++) {
      const x = padL + clamp((b * binWidth - minHz) / spanHz, 0, 1) * plotW;
      const y = padT + ((-Math.max(-95, Math.min(0, spec[b]))) / 95) * plotH;
      b === minBin ? ctx.moveTo(x, y) : ctx.lineTo(x, y);
    }
    ctx.stroke();

    const maxLivePeaks = Number(document.getElementById('live-fft-peaks-select')?.value || 3);
    const visiblePeaks = liveData.topPeaks.filter(p => p.hz >= minHz && p.hz <= maxHz).slice(0, maxLivePeaks);

    visiblePeaks.forEach((p, idx) => {
      const px = padL + ((p.hz - minHz) / spanHz) * plotW;
      const py = padT + ((-Math.max(-95, Math.min(0, p.db))) / 95) * plotH;
      ctx.fillStyle = idx === 0 ? '#22d3ee' : '#34d399';
      ctx.beginPath();
      ctx.arc(px, py, 3.2, 0, Math.PI * 2);
      ctx.fill();

      ctx.font = 'bold 8.5px monospace';
      ctx.textAlign = 'center';
      ctx.fillText(`${p.hz.toFixed(0)}Hz`, clamp(px, padL + 24, padL + plotW - 24), Math.max(12, py - 7));
    });
  }

  const waveSetup = setupHiDpiCanvas(document.getElementById('canvas-live-wave'));
  if (waveSetup) {
    const { ctx, w, h } = waveSetup;
    ctx.fillStyle = '#05070c';
    ctx.fillRect(0, 0, w, h);

    const padL = 10, padR = 10, padT = 18, padB = 14;
    const plotW = Math.max(30, w - padL - padR);
    const plotH = Math.max(30, h - padT - padB);
    const midY = padT + plotH / 2;

    ctx.strokeStyle = 'rgba(71, 85, 105, 0.45)';
    ctx.beginPath();
    ctx.moveTo(padL, midY);
    ctx.lineTo(padL + plotW, midY);
    ctx.stroke();

    const targetMs = Number(document.getElementById('live-osc-speed')?.value || 12);
    const zoomVal = document.getElementById('live-osc-zoom')?.value || 'auto';
    const samplesToShow = Math.min(timeDomain.length - 64, Math.max(48, Math.round((targetMs / 1000) * sampleRate)));
    const { wave, startIdx, subSampleOffset, peak } = extractStabilizedWaveform(timeDomain, sampleRate, liveData.dominantHz, samplesToShow);
    const maxAmp = zoomVal === 'auto' ? Math.max(0.015, peak * 1.20) : Number(zoomVal);

    ctx.strokeStyle = '#34d399';
    ctx.lineWidth = 2.0;
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    ctx.beginPath();
    for (let i = 0; i < samplesToShow; i++) {
      const sampleVal = sampleWaveInterpolated(wave, startIdx + subSampleOffset + i);
      const x = padL + (i / (samplesToShow - 1)) * plotW;
      const y = midY - clamp(sampleVal / maxAmp, -1, 1) * (plotH * 0.46);
      i === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y);
    }
    ctx.stroke();
  }

  if (isLiveSustainOpen) {
    drawLiveSustainChart();
  }
}

function drawLiveSustainChart() {
  const susSetup = setupHiDpiCanvas(document.getElementById('canvas-live-sustain'));
  if (!susSetup) return;
  const { ctx, w, h } = susSetup;
  ctx.fillStyle = '#05070c';
  ctx.fillRect(0, 0, w, h);

  const padL = 38, padR = 12, padT = 12, padB = 20;
  const plotW = Math.max(30, w - padL - padR);
  const plotH = Math.max(30, h - padT - padB);

  ctx.strokeStyle = 'rgba(51, 65, 85, 0.35)';
  ctx.lineWidth = 1;
  [-20, -40, -60, -80].forEach(db => {
    const y = padT + ((-db) / 90) * plotH;
    ctx.beginPath();
    ctx.moveTo(padL, y);
    ctx.lineTo(padL + plotW, y);
    ctx.stroke();
    ctx.fillStyle = '#64748b';
    ctx.font = '8.5px monospace';
    ctx.textAlign = 'right';
    ctx.fillText(`${db}`, padL - 5, y + 3);
  });

  if (liveSustainHistory.length < 2) return;

  const t0 = liveSustainHistory[0].t;
  const t1 = Math.max(t0 + 1, liveSustainHistory[liveSustainHistory.length - 1].t);

  ctx.strokeStyle = '#c084fc';
  ctx.lineWidth = 2.0;
  ctx.beginPath();
  liveSustainHistory.forEach((pt, idx) => {
    const x = padL + ((pt.t - t0) / (t1 - t0)) * plotW;
    const y = padT + ((-pt.db) / 90) * plotH;
    idx === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y);
  });
  ctx.stroke();

  const peakPt = liveSustainHistory.reduce((best, cur) => (cur.db > best.db ? cur : best), liveSustainHistory[0]);
  const lastPt = liveSustainHistory[liveSustainHistory.length - 1];
  const dt = Math.max(0.2, lastPt.t - peakPt.t);
  const dropDb = Math.max(0, peakPt.db - lastPt.db);
  const rate = dropDb / dt;
  const estT20 = rate > 0.15 ? clamp(20 / rate, 1, 90) : 0;

  const readout = document.getElementById('live-sustain-readout');
  if (readout) {
    readout.textContent = estT20 > 0
      ? `Teff live: ${estT20.toFixed(1)}s • Decadimento: -${rate.toFixed(2)} dB/s`
      : `Teff live: -- • Livello: ${lastPt.db.toFixed(1)} dBFS`;
  }
}

function drawDecayChart() {
  const setup = setupHiDpiCanvas(document.getElementById('canvas-decay'));
  if (!setup) return;
  const { ctx, w, h } = setup;
  ctx.fillStyle = '#05070c'; ctx.fillRect(0, 0, w, h);

  const bundle = getActiveChartBundle();
  const res = bundle ? bundle.result : null;
  if (!res || !res.upperEnvF0 || res.upperEnvF0.length < 2) return;

  const padL = 46, padR = 18, padT = 22, padB = 26, plotW = Math.max(40, w - padL - padR), plotH = Math.max(40, h - padT - padB);
  const tMin = res.upperEnvF0[0].t, tMax = Math.max(tMin + 1, res.upperEnvF0[res.upperEnvF0.length - 1].t), tSpan = tMax - tMin;

  ctx.strokeStyle = 'rgba(51, 65, 85, 0.35)';
  [-20, -40, -60, -80].forEach(db => {
    const y = padT + ((-db) / 90) * plotH;
    ctx.beginPath(); ctx.moveTo(padL, y); ctx.lineTo(padL + plotW, y); ctx.stroke();
    ctx.fillStyle = '#64748b'; ctx.font = '9px monospace'; ctx.textAlign = 'right';
    ctx.fillText(`${db}dB`, padL - 5, y + 3);
  });

  if (res.upperEnvF1 && res.upperEnvF1.length > 1) {
    ctx.strokeStyle = 'rgba(56, 189, 248, 0.65)'; ctx.lineWidth = 1.4; ctx.beginPath();
    res.upperEnvF1.forEach((p, idx) => {
      const x = padL + ((p.t - tMin) / tSpan) * plotW;
      const y = padT + ((-Math.max(-90, Math.min(0, p.db))) / 90) * plotH;
      idx === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y);
    });
    ctx.stroke();
  }

  ctx.strokeStyle = '#f59e0b'; ctx.lineWidth = 2.0; ctx.beginPath();
  res.upperEnvF0.forEach((p, idx) => {
    const x = padL + ((p.t - tMin) / tSpan) * plotW;
    const y = padT + ((-Math.max(-90, Math.min(0, p.db))) / 90) * plotH;
    idx === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y);
  });
  ctx.stroke();

  if (res.schroederCurve && res.schroederCurve.length > 1) {
    ctx.strokeStyle = '#c084fc'; ctx.lineWidth = 2.2; ctx.beginPath();
    res.schroederCurve.forEach((p, idx) => {
      const x = padL + ((p.t - tMin) / tSpan) * plotW;
      const y = padT + ((-Math.max(-90, Math.min(0, p.db))) / 90) * plotH;
      idx === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y);
    });
    ctx.stroke();
  }
}

function drawModalDoubletChart() {
  const setup = setupHiDpiCanvas(document.getElementById('canvas-doublet'));
  if (!setup) return;
  const { ctx, w, h } = setup;
  ctx.fillStyle = '#05070c'; ctx.fillRect(0, 0, w, h);

  const bundle = getActiveChartBundle();
  const res = bundle ? bundle.result : null;
  if (!res || !res.doubletData || res.doubletData.length < 4) return;

  const pts = res.doubletData;
  const fMin = pts[0].freq, fMax = pts[pts.length - 1].freq, fSpan = Math.max(0.5, fMax - fMin);
  const padL = 44, padR = 18, padT = 26, padB = 24, plotW = Math.max(40, w - padL - padR), plotH = Math.max(40, h - padT - padB);
  const maxDb = Math.max(...pts.map(p => p.db)), minDb = Math.max(-95, maxDb - 36), dbSpan = Math.max(12, maxDb - minDb);

  ctx.strokeStyle = '#fb7185'; ctx.lineWidth = 2.2; ctx.beginPath();
  pts.forEach((p, idx) => {
    const x = padL + ((p.freq - fMin) / fSpan) * plotW;
    const y = padT + ((maxDb - clamp(p.db, minDb, maxDb)) / dbSpan) * plotH;
    idx === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y);
  });
  ctx.stroke();

  const dm = res.doubletMetrics;
  if (dm && dm.f0a) {
    [dm.f0a, dm.f0b].filter(Boolean).forEach((pk, i) => {
      const px = padL + ((pk.freq - fMin) / fSpan) * plotW;
      const py = padT + ((maxDb - clamp(pk.db, minDb, maxDb)) / dbSpan) * plotH;
      ctx.fillStyle = i === 0 ? '#fbbf24' : '#38bdf8';
      ctx.beginPath(); ctx.arc(px, py, 4, 0, Math.PI * 2); ctx.fill();
      ctx.font = 'bold 9.5px monospace'; ctx.textAlign = 'center';
      ctx.fillText(`${i === 0 ? 'f0a' : 'f0b'} ${pk.freq.toFixed(2)}Hz`, px, Math.max(14, py - 9));
    });
  }
}

function drawWaterfallChart() {
  const setup = setupHiDpiCanvas(document.getElementById('canvas-waterfall'));
  if (!setup) return;
  const { ctx, w, h } = setup;
  ctx.fillStyle = '#05070c'; ctx.fillRect(0, 0, w, h);

  const bundle = getActiveChartBundle();
  const wfData = (bundle && bundle.waterfall && bundle.waterfall.length > 0) ? bundle.waterfall : waterfallHistory;
  if (!wfData || wfData.length === 0) return;

  const rows = wfData.length, cols = wfData[0].length, cellW = w / cols, cellH = h / rows;
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const norm = clamp((wfData[r][c] + 90) / 85, 0, 1);
      ctx.fillStyle = `hsl(${250 - norm * 215}, 88%, ${8 + norm * 52}%)`;
      ctx.fillRect(c * cellW, r * cellH, Math.ceil(cellW), Math.ceil(cellH));
    }
  }
}

function stabilizeCentsSeries(centsSeries, options = {}) {
  const windowSize = Math.max(1, options.windowSize || 5);
  const emaAlpha = clamp(options.emaAlpha ?? 0.25, 0.05, 1);
  const maxStepCents = options.maxStepCents ?? 25;

  if (!Array.isArray(centsSeries) || centsSeries.length === 0) return [];
  const validVals = centsSeries.filter(v => typeof v === 'number' && Number.isFinite(v));
  if (validVals.length === 0) return centsSeries.map(() => 0);

  const halfW = Math.floor(windowSize / 2);
  const medianFiltered = centsSeries.map((val, idx) => {
    if (typeof val !== 'number' || !Number.isFinite(val)) return null;
    const slice = [];
    for (let j = Math.max(0, idx - halfW); j <= Math.min(centsSeries.length - 1, idx + halfW); j++) {
      const candidate = centsSeries[j];
      if (typeof candidate === 'number' && Number.isFinite(candidate)) slice.push(candidate);
    }
    if (slice.length === 0) return val;
    slice.sort((a, b) => a - b);
    const mid = Math.floor(slice.length / 2);
    return slice.length % 2 !== 0 ? slice[mid] : (slice[mid - 1] + slice[mid]) / 2;
  });

  let prev = medianFiltered.find(v => v !== null) ?? 0;
  const stabilized = [];
  for (let i = 0; i < medianFiltered.length; i++) {
    const raw = medianFiltered[i];
    if (raw === null) {
      stabilized.push(prev);
      continue;
    }
    const delta = clamp(raw - prev, -maxStepCents, maxStepCents);
    const nextVal = prev * (1 - emaAlpha) + (prev + delta) * emaAlpha;
    stabilized.push(nextVal);
    prev = nextVal;
  }
  return stabilized;
}

function drawStabilityAndDftBeatCharts() {
  const setup = setupHiDpiCanvas(document.getElementById('canvas-stab'));
  if (!setup) return;
  const { ctx, w, h } = setup;
  ctx.fillStyle = '#05070c'; ctx.fillRect(0, 0, w, h);

  const bundle = getActiveChartBundle();
  const res = bundle ? bundle.result : null;
  if (!res || !res.centsSeries || res.centsSeries.length < 2) return;

  const smoothCents = stabilizeCentsSeries(res.centsSeries, { windowSize: 5, emaAlpha: 0.25, maxStepCents: 20 });
  const padL = 44, padR = 16, topH = h * 0.45, botTop = h * 0.54, botH = h * 0.36, plotW = Math.max(40, w - padL - padR);
  const midY = 16 + topH / 2;

  ctx.strokeStyle = 'rgba(51, 65, 85, 0.35)';
  ctx.lineWidth = 1;
  [0.25, 0.75].forEach(frac => {
    const y = 16 + topH * frac;
    ctx.beginPath(); ctx.moveTo(padL, y); ctx.lineTo(padL + plotW, y); ctx.stroke();
  });

  ctx.strokeStyle = '#475569'; ctx.beginPath(); ctx.moveTo(padL, midY); ctx.lineTo(padL + plotW, midY); ctx.stroke();

  ctx.fillStyle = '#64748b';
  ctx.font = '8.5px monospace';
  ctx.textAlign = 'right';
  ctx.fillText('+12c', padL - 5, 22);
  ctx.fillText('0c', padL - 5, midY + 3);
  ctx.fillText('-12c', padL - 5, 16 + topH - 2);

  ctx.strokeStyle = '#22d3ee';
  ctx.lineWidth = 2.0;
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  ctx.beginPath();
  smoothCents.forEach((c, idx) => {
    const x = padL + (idx / (smoothCents.length - 1)) * plotW;
    const y = midY - clamp(c / 12, -1, 1) * (topH * 0.44);
    idx === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y);
  });
  ctx.stroke();

  if (res.dftSpectrum && res.dftSpectrum.length > 0) {
    const maxMag = Math.max(0.5, ...res.dftSpectrum.map(d => d.mag));
    ctx.strokeStyle = '#a855f7';
    ctx.lineWidth = 2.0;
    ctx.lineJoin = 'round';
    ctx.beginPath();
    res.dftSpectrum.forEach((d, idx) => {
      const x = padL + ((d.freq - 0.25) / 11.75) * plotW;
      const y = botTop + botH - (d.mag / maxMag) * (botH - 12);
      idx === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y);
    });
    ctx.stroke();
  }
}

// ==================== STORAGE (INDEXEDDB + LOCALSTORAGE FALLBACK) ====================
function openBellDb() {
  return new Promise(resolve => {
    if (!window.indexedDB) { resolve(null); return; }
    try {
      const req = indexedDB.open('CampaneTibetaneLabPro2_0', 1);
      req.onupgradeneeded = e => {
        const db = e.target.result;
        if (!db.objectStoreNames.contains('bells')) db.createObjectStore('bells', { keyPath: 'id' });
      };
      req.onsuccess = e => resolve(e.target.result);
      req.onerror = () => resolve(null);
    } catch (_) { resolve(null); }
  });
}

async function initArchiveStorage() {
  dbInstance = await openBellDb();
  await reloadArchiveFromDb();
}

async function reloadArchiveFromDb() {
  let loaded = [];
  if (dbInstance) {
    loaded = await new Promise(resolve => {
      try {
        const tx = dbInstance.transaction('bells', 'readonly');
        const req = tx.objectStore('bells').getAll();
        req.onsuccess = () => resolve(req.result || []);
        req.onerror = () => resolve([]);
      } catch (_) { resolve([]); }
    });
  }
  if (!loaded || loaded.length === 0) {
    try {
      const lsRaw = localStorage.getItem(ARCHIVE_LS_KEY);
      if (lsRaw) loaded = JSON.parse(lsRaw) || [];
    } catch (_) {}
  }
  archiveItems = loaded || [];
  setElText('header-archive-count', String(archiveItems.length));
  renderArchiveGrid();
  refreshComparisonSelectors();
  renderSetComposerChecklist();
}

function syncArchiveLocalStorageFallback() {
  try {
    const slim = archiveItems.map(item => ({ ...item, photoDataUrl: null }));
    localStorage.setItem(ARCHIVE_LS_KEY, JSON.stringify(slim));
  } catch (_) {}
}

async function putBellInDb(record) {
  if (dbInstance) {
    await new Promise(resolve => {
      try {
        const tx = dbInstance.transaction('bells', 'readwrite');
        tx.objectStore('bells').put(record);
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
      } catch (_) { resolve(); }
    });
  }
  const idx = archiveItems.findIndex(x => x.id === record.id);
  if (idx >= 0) archiveItems[idx] = record;
  else archiveItems.push(record);
  syncArchiveLocalStorageFallback();
  await reloadArchiveFromDb();
}

async function deleteBellFromDb(id) {
  if (dbInstance) {
    await new Promise(resolve => {
      try {
        const tx = dbInstance.transaction('bells', 'readwrite');
        tx.objectStore('bells').delete(id);
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
      } catch (_) { resolve(); }
    });
  }
  archiveItems = archiveItems.filter(x => x.id !== id);
  syncArchiveLocalStorageFallback();
  await reloadArchiveFromDb();
}

function serializeResultForStorage(res) {
  if (!res) return null;
  const copy = { ...res };
  if (copy.avgSpectrum instanceof Float32Array) copy.avgSpectrum = Array.from(copy.avgSpectrum);
  return copy;
}

function serializeWaveForStorage(wave) {
  if (!wave) return null;
  const arr = wave instanceof Float32Array ? Array.from(wave) : wave;
  return arr.slice(0, 4096);
}

function serializeWaterfallForStorage(wf) {
  if (!wf || !Array.isArray(wf)) return [];
  return wf.slice(-90).map(row => (row instanceof Float32Array ? Array.from(row) : row));
}

function restoreResultFromStorage(res) {
  if (!res) return null;
  const copy = { ...res };
  if (Array.isArray(copy.avgSpectrum)) copy.avgSpectrum = new Float32Array(copy.avgSpectrum);
  return copy;
}

function captureAll6ChartsAsDataUrls() {
  const prevSource = activeChartSource;
  const out = { percussion: {}, rubbing: {} };

  ['percussion', 'rubbing'].forEach(src => {
    if (!chartBundles[src]) return;
    activeChartSource = src;
    redrawAllCharts();
    DEFAULT_CHART_LAYOUT.forEach(item => {
      const c = document.getElementById(`canvas-${item.id}`);
      if (c && c.width > 0 && c.height > 0) {
        try { out[src][item.id] = c.toDataURL('image/png'); } catch (_) {}
      }
    });
  });

  activeChartSource = prevSource;
  redrawAllCharts();
  return out;
}

async function handleSaveBellToArchive() {
  const res = currentMeasurement.activeResult;
  if (!res) { showToast('Esegui prima una misura acustica!', 'warn'); return; }

  const name = document.getElementById('save-name').value.trim() || `Campana ${freqToNoteInfo(res.f0Hz).noteName} (${Math.round(res.f0Hz)} Hz)`;
  const type = document.getElementById('save-type').value;
  const dims = document.getElementById('save-dims').value.trim() || 'N.D.';
  const vibRating = Number(document.getElementById('save-vib').value);
  const notes = document.getElementById('save-notes').value.trim();
  const photoInput = document.getElementById('save-photo');

  let photoDataUrl = null;
  if (photoInput.files && photoInput.files[0]) {
    photoDataUrl = await new Promise(resolve => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = () => resolve(null);
      reader.readAsDataURL(photoInput.files[0]);
    });
  } else if (editingBellId) {
    const prev = archiveItems.find(x => x.id === editingBellId);
    if (prev) photoDataUrl = prev.photoDataUrl || null;
  }

  const comb = currentMeasurement.combinedScore || computeCombinedEvaluation(currentMeasurement.percussion, currentMeasurement.rubbing);
  const structured = buildStructuredProfessionalJudgment(res, comb);
  const chartImages = captureAll6ChartsAsDataUrls();

  const bundlesSnapshot = {
    percussion: chartBundles.percussion ? {
      mode: 'percussion',
      result: serializeResultForStorage(chartBundles.percussion.result),
      wave: serializeWaveForStorage(chartBundles.percussion.wave),
      waterfall: serializeWaterfallForStorage(chartBundles.percussion.waterfall),
      timestampStr: chartBundles.percussion.timestampStr
    } : null,
    rubbing: chartBundles.rubbing ? {
      mode: 'rubbing',
      result: serializeResultForStorage(chartBundles.rubbing.result),
      wave: serializeWaveForStorage(chartBundles.rubbing.wave),
      waterfall: serializeWaterfallForStorage(chartBundles.rubbing.waterfall),
      timestampStr: chartBundles.rubbing.timestampStr
    } : null
  };

  const record = {
    id: editingBellId || `bell_${Date.now()}`,
    createdAt: new Date().toISOString(),
    name, type, dims, vibRating, notes, photoDataUrl,
    a4: appSettings.a4,
    mallet: appSettings.mallet,
    distance: appSettings.distance,
    sustainStrictness: appSettings.sustainStrictness,
    f0Hz: res.f0Hz,
    noteFull: freqToNoteInfo(res.f0Hz).full,
    f1Hz: res.f1Hz,
    f1Ratio: res.f1Ratio,
    qFactor: res.qFactor,
    teff_f0: res.teff_f0,
    t20_f0: res.t20_f0,
    decayRateDbSec: res.decayRateDbSec,
    tailPurityRatio: res.tailPurityRatio,
    beatHz: res.beatHz,
    sigmaCents: res.sigmaCents,
    r2: res.r2,
    f0DominanceDb: res.f0DominanceDb,
    centroidRatio: res.centroidRatio,
    snrDb: res.snrDb,
    sustainScore: res.sustainScore,
    stabilityScore: res.stabilityScore,
    harmonicsScore: res.harmonicsScore,
    depthScore: res.depthScore,
    scorePerc: comb.vPerc,
    scoreRub: comb.vRub,
    scoreCombined: comb.finalScore,
    tierLabel: structured.tierLabel,
    vocation: comb.vocation,
    judgmentPlain: structured.executivePlain,
    judgmentHtml: structured.executiveHtml,
    bundlesSnapshot,
    chartImages
  };

  await putBellInDb(record);
  editingBellId = null;
  document.getElementById('save-name').value = '';
  document.getElementById('save-notes').value = '';
  photoInput.value = '';
  showToast(`"${name}" salvata in archivio (${archiveItems.length} campane totali).`, 'success');
}

function renderArchiveGrid() {
  const grid = document.getElementById('archive-grid');
  if (!grid) return;
  const query = document.getElementById('arch-search')?.value.toLowerCase().trim() || '';
  const typeFilter = document.getElementById('arch-filter-type')?.value || 'all';
  const sortMode = document.getElementById('arch-sort')?.value || 'newest';

  let filtered = archiveItems.filter(item => {
    if (typeFilter !== 'all' && item.type !== typeFilter) return false;
    if (query) {
      const hay = `${item.name} ${item.noteFull} ${item.f0Hz} ${item.type} ${item.notes || ''} ${item.judgmentPlain || ''}`.toLowerCase();
      if (!hay.includes(query)) return false;
    }
    return true;
  });

  filtered.sort((a, b) => {
    if (sortMode === 'score') return (b.scoreCombined || 0) - (a.scoreCombined || 0);
    if (sortMode === 'f0_asc') return a.f0Hz - b.f0Hz;
    if (sortMode === 'q_desc') return (b.qFactor || 0) - (a.qFactor || 0);
    return new Date(b.createdAt) - new Date(a.createdAt);
  });

  if (filtered.length === 0) {
    grid.innerHTML = '<div class="col-span-full text-center py-8 text-xs text-slate-500">Nessuna campana trovata.</div>';
    return;
  }

  grid.innerHTML = filtered.map(item => `
    <div class="bg-slate-950/90 border border-slate-800 rounded-2xl p-4 flex flex-col justify-between gap-3">
      <div class="flex items-start justify-between gap-3">
        <div class="flex items-center gap-3">
          ${item.photoDataUrl ? `<img src="${item.photoDataUrl}" alt="${escapeHtml(item.name)}" class="w-12 h-12 rounded-xl object-cover border border-slate-700" />` : `<div class="w-12 h-12 rounded-xl bg-amber-500/15 border border-amber-500/30 flex items-center justify-center text-amber-400 font-mono font-bold text-xs">${Math.round(item.f0Hz)}Hz</div>`}
          <div>
            <h4 class="font-bold text-sm text-white">${escapeHtml(item.name)}</h4>
            <p class="text-[11px] font-mono text-slate-400">${item.type} • ${item.dims}</p>
            <p class="text-xs font-mono text-amber-300 mt-0.5">${item.f0Hz.toFixed(2)} Hz • ${item.noteFull}</p>
          </div>
        </div>
        <div class="px-3 py-1.5 rounded-xl bg-amber-500/15 border border-amber-500/40 text-right tabular-nums">
          <div class="text-[9px] uppercase text-amber-300 font-bold">Voto</div>
          <div class="text-base font-mono font-extrabold text-white">${item.scoreCombined}/100</div>
        </div>
      </div>

      <div class="grid grid-cols-4 gap-1.5 text-[10px] font-mono bg-slate-900/90 p-2 rounded-xl text-center tabular-nums">
        <div><span class="text-slate-500 block">Q</span><strong class="text-emerald-300">${item.qFactor}</strong></div>
        <div><span class="text-slate-500 block">Teff</span><strong class="text-slate-200">${Number(item.teff_f0 || item.t20_f0).toFixed(1)}s</strong></div>
        <div><span class="text-slate-500 block">Perc/Sfr</span><strong class="text-cyan-300">${item.scorePerc ?? '--'}/${item.scoreRub ?? '--'}</strong></div>
        <div><span class="text-slate-500 block">Beat</span><strong class="text-purple-300">${Number(item.beatHz).toFixed(2)}Hz</strong></div>
      </div>

      <div class="flex flex-wrap items-center justify-between gap-1.5 pt-2 border-t border-slate-800/80 text-xs">
        <div class="flex flex-wrap gap-1.5">
          <button type="button" onclick="loadBellIntoDashboard('${item.id}', 'tab-measure')" class="px-2.5 py-1.5 rounded-xl bg-amber-500/20 hover:bg-amber-500/35 text-amber-300 font-bold">Apri Scheda</button>
          <button type="button" onclick="loadBellIntoDashboard('${item.id}', 'tab-charts')" class="px-2.5 py-1.5 rounded-xl bg-cyan-500/20 hover:bg-cyan-500/35 text-cyan-300 font-bold">6 Grafici</button>
          <button type="button" onclick="playArchivedBellTone('${item.id}')" class="px-2.5 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200">▶ Suona</button>
        </div>
        <button type="button" onclick="deleteArchivedBell('${item.id}')" class="px-2.5 py-1.5 rounded-xl bg-rose-950/80 hover:bg-rose-900 text-rose-300">Elimina</button>
      </div>
    </div>
  `).join('');
}

window.loadBellIntoDashboard = function(id, targetTab = 'tab-measure') {
  const item = archiveItems.find(x => x.id === id);
  if (!item) return;

  editingBellId = item.id;
  document.getElementById('save-name').value = item.name;
  document.getElementById('save-type').value = item.type;
  document.getElementById('save-dims').value = item.dims;
  document.getElementById('save-vib').value = String(item.vibRating || 4);
  document.getElementById('save-notes').value = item.notes || '';

  if (item.bundlesSnapshot && (item.bundlesSnapshot.percussion || item.bundlesSnapshot.rubbing)) {
    const pSnap = item.bundlesSnapshot.percussion;
    const rSnap = item.bundlesSnapshot.rubbing;
    chartBundles.percussion = pSnap ? {
      mode: 'percussion',
      result: restoreResultFromStorage(pSnap.result),
      wave: pSnap.wave ? new Float32Array(pSnap.wave) : null,
      waterfall: pSnap.waterfall ? pSnap.waterfall.map(r => new Float32Array(r)) : [],
      timestampStr: pSnap.timestampStr || 'Archivio'
    } : null;
    chartBundles.rubbing = rSnap ? {
      mode: 'rubbing',
      result: restoreResultFromStorage(rSnap.result),
      wave: rSnap.wave ? new Float32Array(rSnap.wave) : null,
      waterfall: rSnap.waterfall ? rSnap.waterfall.map(r => new Float32Array(r)) : [],
      timestampStr: rSnap.timestampStr || 'Archivio'
    } : null;
  } else {
    const syntheticRes = {
      mode: item.scorePerc !== null ? 'percussion' : 'rubbing',
      modeScore: item.scoreCombined,
      f0Hz: item.f0Hz,
      f1Hz: item.f1Hz || item.f0Hz * 2.78,
      f1Ratio: item.f1Ratio || 2.78,
      teff_f0: item.teff_f0 || item.t20_f0 || 18,
      t20_f0: item.t20_f0 || 18,
      teff_f1: (item.teff_f0 || 18) * 0.35,
      decayRateDbSec: item.decayRateDbSec || 1.1,
      qFactor: item.qFactor || 2000,
      tailPurityRatio: item.tailPurityRatio || 2.8,
      sustainBreakdown: computeStrictSustainScore(item.f0Hz, item.teff_f0 || 18, item.qFactor || 2000, item.tailPurityRatio || 2.8),
      sustainScore: item.sustainScore || 80,
      stabilityScore: item.stabilityScore || 80,
      harmonicsScore: item.harmonicsScore || 80,
      depthScore: item.depthScore || 80,
      antiChatterScore: 85,
      sigmaCents: item.sigmaCents || 0.5,
      r2: item.r2 || 0.96,
      beatHz: item.beatHz || 1.4,
      beatDepthDb: 2.5,
      dftSpectrum: [],
      doubletData: [],
      doubletMetrics: { hasDoublet: false, deltaF: 0, ampDiffDb: 99 },
      centsSeries: [0, 0.2, -0.1, 0.1, 0],
      upperEnvF0: [{ t: 0, db: -6 }, { t: 10, db: -26 }],
      upperEnvF1: [{ t: 0, db: -14 }, { t: 10, db: -42 }],
      schroederCurve: [{ t: 0, db: -6 }, { t: 10, db: -26 }],
      f0DominanceDb: item.f0DominanceDb || 8,
      centroidRatio: item.centroidRatio || 1.3,
      snrDb: item.snrDb || 45,
      noiseFloorDb: -82,
      peaks: [{ freq: item.f0Hz, db: -6 }, { freq: item.f1Hz || item.f0Hz * 2.78, db: -16 }],
      avgSpectrum: null,
      sampleRate: 48000,
      fftSize: 8192
    };
    chartBundles.percussion = { mode: 'percussion', result: syntheticRes, wave: null, waterfall: [], timestampStr: 'Archivio' };
    chartBundles.rubbing = null;
  }

  currentMeasurement.percussion = chartBundles.percussion ? chartBundles.percussion.result : null;
  currentMeasurement.rubbing = chartBundles.rubbing ? chartBundles.rubbing.result : null;
  currentMeasurement.activeResult = currentMeasurement.percussion || currentMeasurement.rubbing;
  currentMeasurement.combinedScore = computeCombinedEvaluation(currentMeasurement.percussion, currentMeasurement.rubbing);
  activeChartSource = currentMeasurement.percussion ? 'percussion' : 'rubbing';

  const banner = document.getElementById('loaded-archive-banner');
  if (banner) {
    setElText('loaded-archive-text', `Scheda caricata: "${item.name}" (${item.f0Hz.toFixed(2)} Hz • Voto ${item.scoreCombined}/100)`);
    banner.classList.remove('hidden');
  }

  updateDashboardUI(currentMeasurement.activeResult);
  updateAllChartComments(currentMeasurement.activeResult);
  syncChartSourceButtonsUI();
  activateTab(targetTab);
};

window.deleteArchivedBell = async function(id) {
  await deleteBellFromDb(id);
  showToast('Campana rimossa dall’archivio.', 'info');
};

window.playArchivedBellTone = async function(id) {
  const item = archiveItems.find(x => x.id === id);
  if (!item) return;
  try {
    await ensureAudioContext();
    const now = audioCtx.currentTime;
    const master = audioCtx.createGain();
    master.gain.setValueAtTime(0.001, now);
    master.gain.exponentialRampToValueAtTime(0.22, now + 0.04);
    master.gain.exponentialRampToValueAtTime(0.0005, now + 3.2);
    master.connect(audioCtx.destination);

    [item.f0Hz, item.f0Hz + (item.beatHz || 1.2), item.f1Hz || item.f0Hz * 2.78].forEach((f, idx) => {
      const osc = audioCtx.createOscillator();
      const g = audioCtx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(f, now);
      g.gain.setValueAtTime(idx < 2 ? 0.45 : 0.14, now);
      osc.connect(g);
      g.connect(master);
      osc.start(now);
      osc.stop(now + 3.25);
    });
  } catch (_) {}
};

// ==================== EXPORT CSV / JSON / CATALOGO ====================
function buildCatalogDocumentHTML(options = {}) {
  const includeCharts = options.includeCharts !== false;
  const dateStr = new Date().toLocaleDateString('it-IT', { day: '2-digit', month: 'long', year: 'numeric' });
  const sorted = [...archiveItems].sort((a, b) => a.f0Hz - b.f0Hz);

  const cardsHtml = sorted.map((b, idx) => {
    const imgs = includeCharts ? ((b.chartImages && (b.chartImages.percussion || b.chartImages.rubbing)) || {}) : {};
    const imgEntries = Object.entries(imgs);
    const imgGrid = imgEntries.length > 0
      ? `<div class="charts-grid">
          ${imgEntries.map(([k, url]) => `
            <div class="chart-box">
              <div class="chart-lbl">${escapeHtml(k.toUpperCase())}</div>
              <img src="${url}" alt="Grafico ${escapeHtml(k)}" />
            </div>
          `).join('')}
        </div>`
      : '';

    return `
      <article class="bell-card">
        <div class="card-head">
          <div>
            <div class="card-meta">#${idx + 1} • ${escapeHtml(b.type)} • ${escapeHtml(b.dims)}</div>
            <h2 class="card-title">${escapeHtml(b.name)}</h2>
          </div>
          <div class="score-box">
            <div class="score-lbl">VOTO GLOBALE</div>
            <div class="score-val">${b.scoreCombined}/100</div>
          </div>
        </div>
        <div class="metrics-grid">
          <div><strong>Fondamentale f₀:</strong><br/>${b.f0Hz.toFixed(2)} Hz (${escapeHtml(b.noteFull)})</div>
          <div><strong>1° Sovratono f₁:</strong><br/>${Number(b.f1Hz).toFixed(1)} Hz (${Number(b.f1Ratio).toFixed(2)}×)</div>
          <div><strong>Fattore Q &amp; Teff:</strong><br/>Q ${b.qFactor} • ${Number(b.teff_f0 || b.t20_f0).toFixed(1)} s</div>
          <div><strong>Perc / Sfr / Beat:</strong><br/>${b.scorePerc ?? '--'} / ${b.scoreRub ?? '--'} • ${Number(b.beatHz).toFixed(2)} Hz</div>
        </div>
        <p class="judgment-txt">${escapeHtml(b.judgmentPlain || '')}</p>
        ${imgGrid}
      </article>
    `;
  }).join('');

  return `<!DOCTYPE html><html lang="it"><head><meta charset="UTF-8" />
    <title>Catalogo Campane Tibetane 2.0 — Roberto Grasso</title>
    <style>
      @page { size: A4 portrait; margin: 14mm; }
      * { box-sizing: border-box; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
      body { font-family: system-ui, -apple-system, Segoe UI, Roboto, sans-serif; max-width: 960px; margin: 0 auto; padding: 16px; color: #0f172a; background: #fff; }
      .doc-header { border-bottom: 2px solid #f59e0b; padding-bottom: 12px; margin-bottom: 18px; display: flex; justify-content: space-between; align-items: flex-end; gap: 12px; }
      .doc-kicker { font-size: 11px; font-weight: 800; color: #b45309; letter-spacing: 0.8px; }
      .doc-title { margin: 3px 0 0; font-size: 22px; color: #0f172a; }
      .doc-meta { text-align: right; font-size: 12px; color: #475569; }
      .bell-card { border: 1px solid #cbd5e1; border-radius: 12px; padding: 14px; margin-bottom: 14px; break-inside: avoid; page-break-inside: avoid; background: #ffffff; }
      .card-head { display: flex; justify-content: space-between; align-items: center; border-bottom: 1px solid #e2e8f0; padding-bottom: 8px; margin-bottom: 10px; gap: 10px; }
      .card-meta { font-size: 11px; font-weight: 700; color: #b45309; text-transform: uppercase; }
      .card-title { margin: 2px 0 0; font-size: 17px; color: #0f172a; }
      .score-box { text-align: right; background: #fffbeb; border: 1px solid #f59e0b; padding: 6px 12px; border-radius: 9px; flex-shrink: 0; }
      .score-lbl { font-size: 9px; color: #92400e; font-weight: 800; }
      .score-val { font-size: 18px; font-weight: 800; color: #0f172a; }
      .metrics-grid { display: grid; grid-template-columns: repeat(4, 1fr); gap: 8px; font-size: 11.5px; background: #f8fafc; padding: 9px; border-radius: 8px; margin-bottom: 10px; border: 1px solid #e2e8f0; }
      .judgment-txt { font-size: 12px; line-height: 1.5; color: #1e293b; margin: 0; }
      .charts-grid { display: grid; grid-template-columns: repeat(3, 1fr); gap: 8px; margin-top: 10px; }
      .chart-box { border: 1px solid #cbd5e1; border-radius: 8px; padding: 4px; background: #0f172a; break-inside: avoid; page-break-inside: avoid; }
      .chart-lbl { font-size: 9px; color: #fbbf24; font-family: monospace; margin-bottom: 3px; }
      .chart-box img { width: 100%; height: auto; border-radius: 4px; display: block; }
      @media print {
        body { max-width: none; padding: 0; }
        .bell-card { margin-bottom: 12px; }
      }
    </style>
  </head>
  <body>
    <header class="doc-header">
      <div>
        <div class="doc-kicker">CAMPANE TIBETANE ACOUSTIC LAB PRO 2.0</div>
        <h1 class="doc-title">Catalogo Acustico Certificato</h1>
      </div>
      <div class="doc-meta">Ideazione: <strong>Roberto Grasso</strong><br/>Data: ${dateStr} • ${sorted.length} strumenti</div>
    </header>
    ${cardsHtml}
  </body></html>`;
}

function triggerPrintCatalog() {
  if (archiveItems.length === 0) {
    showToast('Salva almeno una campana in archivio prima di stampare.', 'warn');
    return;
  }
  const html = buildCatalogDocumentHTML({ includeCharts: true });
  const modal = document.getElementById('catalog-modal');
  const iframe = document.getElementById('catalog-iframe');

  if (iframe && modal && !modal.classList.contains('hidden')) {
    try {
      iframe.contentWindow.focus();
      iframe.contentWindow.print();
      return;
    } catch (_) {}
  }

  const printFrame = document.createElement('iframe');
  printFrame.style.position = 'fixed';
  printFrame.style.right = '0';
  printFrame.style.bottom = '0';
  printFrame.style.width = '0';
  printFrame.style.height = '0';
  printFrame.style.border = '0';
  printFrame.setAttribute('aria-hidden', 'true');
  document.body.appendChild(printFrame);

  const cleanup = () => {
    setTimeout(() => {
      if (printFrame.parentNode) printFrame.parentNode.removeChild(printFrame);
    }, 1500);
  };

  printFrame.onload = () => {
    try {
      printFrame.contentWindow.focus();
      printFrame.contentWindow.print();
    } catch (_) {
      const win = window.open('', '_blank');
      if (win) {
        win.document.open();
        win.document.write(html);
        win.document.close();
        win.focus();
        setTimeout(() => win.print(), 250);
      }
    }
    cleanup();
  };

  printFrame.srcdoc = html;
}

function openCatalogPreviewModal() {
  if (archiveItems.length === 0) { showToast('Salva almeno una campana in archivio prima di generare il catalogo.', 'warn'); return; }
  const modal = document.getElementById('catalog-modal');
  const iframe = document.getElementById('catalog-iframe');
  if (iframe) iframe.srcdoc = buildCatalogDocumentHTML({ includeCharts: true });
  if (modal) modal.classList.remove('hidden');
}

async function exportTextFileUniversal(contentStr, fileName, mimeType) {
  const blob = new Blob([contentStr], { type: mimeType });

  try {
    const file = new File([blob], fileName, { type: mimeType });
    if (navigator.canShare && navigator.canShare({ files: [file] })) {
      await navigator.share({ files: [file], title: fileName });
      return true;
    }
  } catch (err) {
    if (err && err.name === 'AbortError') return false;
  }

  try {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = fileName;
    a.style.display = 'none';
    document.body.appendChild(a);
    a.click();
    setTimeout(() => {
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    }, 1000);
    return true;
  } catch (_) {}

  const win = window.open('', '_blank');
  if (win) {
    win.document.open();
    if (mimeType.includes('html')) {
      win.document.write(contentStr);
    } else {
      win.document.write(`<pre style="white-space:pre-wrap;word-break:break-word;font-family:monospace;padding:16px;">${escapeHtml(contentStr)}</pre>`);
    }
    win.document.close();
    return true;
  }
  return false;
}

async function downloadCatalogHtmlFile() {
  const html = buildCatalogDocumentHTML();
  const ok = await exportTextFileUniversal(
    html,
    `Catalogo_Campane_Tibetane_${new Date().toISOString().slice(0, 10)}.html`,
    'text/html;charset=utf-8'
  );
  if (ok) showToast('Catalogo HTML esportato.', 'success');
}

async function exportArchiveCSV() {
  if (archiveItems.length === 0) { showToast('Archivio vuoto.', 'warn'); return; }
  const headers = ['Nome', 'Tipologia', 'Dimensioni', 'f0_Hz', 'Nota', 'f1_Hz', 'Rapporto_f1_f0', 'Q_Factor', 'Teff_s', 'Beat_Hz', 'Deriva_Cents', 'Voto_Perc', 'Voto_Sfr', 'Voto_Globale'];
  const rows = archiveItems.map(b => [
    `"${(b.name || '').replace(/"/g, '""')}"`, b.type, `"${(b.dims || '').replace(/"/g, '""')}"`,
    b.f0Hz.toFixed(2), `"${b.noteFull}"`, Number(b.f1Hz).toFixed(2), Number(b.f1Ratio).toFixed(2),
    b.qFactor, Number(b.teff_f0 || b.t20_f0).toFixed(1), Number(b.beatHz).toFixed(2), Number(b.sigmaCents).toFixed(2),
    b.scorePerc ?? '', b.scoreRub ?? '', b.scoreCombined
  ].join(';'));
  const ok = await exportTextFileUniversal(
    '\uFEFF' + [headers.join(';'), ...rows].join('\n'),
    `Archivio_Campane_2_0_${new Date().toISOString().slice(0, 10)}.csv`,
    'text/csv;charset=utf-8'
  );
  if (ok) showToast('Esportazione CSV completata.', 'success');
}

async function exportArchiveJSON() {
  const ok = await exportTextFileUniversal(
    JSON.stringify(archiveItems, null, 2),
    `Backup_Campane_2_0_${new Date().toISOString().slice(0, 10)}.json`,
    'application/json'
  );
  if (ok) showToast('Backup JSON completato.', 'success');
}

async function importArchiveJSON(e) {
  const file = e.target.files && e.target.files[0];
  if (!file) return;
  try {
    const text = await file.text();
    const list = JSON.parse(text);
    if (!Array.isArray(list)) throw new Error('Formato non valido');
    for (const item of list) {
      if (item && item.f0Hz) await putBellInDb({ ...item, id: item.id || `bell_${Date.now()}_${Math.random()}` });
    }
    showToast(`Importate ${list.length} campane nell'archivio.`, 'success');
  } catch (_) {
    showToast('Errore durante l’importazione del JSON.', 'error');
  }
  e.target.value = '';
}

function escapeHtml(str) {
  return String(str || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

// ==================== MULTI-COMPARISON (FINO A 5 CAMPANE) & SET COMPOSER ====================
function getSelectedComparisonEntries() {
  const entries = [];
  for (let slot = 0; slot < 5; slot++) {
    const sel = document.getElementById(`cmp-select-${slot}`);
    if (!sel || !sel.value) continue;
    const bell = archiveItems.find(x => x.id === sel.value);
    if (bell && !entries.some(e => e.bell.id === bell.id)) {
      entries.push({ slot, palette: COMPARE_PALETTE[slot], bell });
    }
  }
  return entries;
}

function refreshComparisonSelectors() {
  const selects = [0, 1, 2, 3, 4].map(i => document.getElementById(`cmp-select-${i}`)).filter(Boolean);
  if (selects.length === 0) return;

  const prevValues = selects.map(s => s.value);

  selects.forEach((sel, idx) => {
    const placeholder = idx < 2 ? '— Seleziona campana —' : '— Nessuna (opzionale) —';
    const optionsHtml = `<option value="">${placeholder}</option>` + archiveItems.map(b =>
      `<option value="${b.id}">${escapeHtml(b.name)} • ${b.f0Hz.toFixed(1)} Hz (${b.noteFull}) [${b.scoreCombined}/100]</option>`
    ).join('');
    sel.innerHTML = optionsHtml;

    if (prevValues[idx] && archiveItems.some(b => b.id === prevValues[idx])) {
      sel.value = prevValues[idx];
    } else if (archiveItems[idx]) {
      sel.value = archiveItems[idx].id;
    } else {
      sel.value = '';
    }
  });

  updateComparisonDetails();
  drawRadarChart();
  drawOverlayFftChart();
}

function updateComparisonDetails() {
  const box = document.getElementById('cmp-details-box');
  const legendBar = document.getElementById('cmp-legend-bar');
  if (!box) return;
  const entries = getSelectedComparisonEntries();

  if (legendBar) {
    if (entries.length === 0) {
      legendBar.innerHTML = '<span class="text-slate-500">Nessuna campana selezionata nei 5 slot.</span>';
    } else {
      legendBar.innerHTML = entries.map(e => `
        <span class="px-2.5 py-1 rounded-xl border ${e.palette.badgeClass} inline-flex items-center gap-1.5">
          <span class="w-2.5 h-2.5 rounded-full" style="background:${e.palette.stroke}"></span>
          <strong>[${e.palette.code}] ${escapeHtml(e.bell.name)}</strong>
          <span class="opacity-85">(${e.bell.f0Hz.toFixed(1)} Hz • ${e.bell.scoreCombined}/100)</span>
        </span>
      `).join('');
    }
  }

  if (entries.length < 2) {
    box.innerHTML = '<div class="text-slate-400">Seleziona almeno 2 campane (fino a 5) nei selettori qui sopra per generare la tabella comparativa, i grafici multi-profilo e il verdetto sulla migliore.</div>';
    return;
  }

  const ranked = [...entries].sort((a, b) => (b.bell.scoreCombined || 0) - (a.bell.scoreCombined || 0));
  const winner = ranked[0];
  const runnerUp = ranked[1];
  const scoreGap = (winner.bell.scoreCombined || 0) - (runnerUp.bell.scoreCombined || 0);

  const bestSustain = [...entries].sort((a, b) => (b.bell.sustainScore || 0) - (a.bell.sustainScore || 0))[0];
  const bestQ = [...entries].sort((a, b) => (b.bell.qFactor || 0) - (a.bell.qFactor || 0))[0];
  const bestStab = [...entries].sort((a, b) => (b.bell.stabilityScore || 0) - (a.bell.stabilityScore || 0))[0];
  const bestHarm = [...entries].sort((a, b) => (b.bell.harmonicsScore || 0) - (a.bell.harmonicsScore || 0))[0];
  const bestDepth = [...entries].sort((a, b) => (b.bell.depthScore || 0) - (a.bell.depthScore || 0))[0];

  const strengthsList = [];
  if (bestQ.bell.id === winner.bell.id) strengthsList.push(`più alto Fattore di Qualità Q (<strong>${winner.bell.qFactor}</strong>, Teff ${Number(winner.bell.teff_f0 || winner.bell.t20_f0).toFixed(1)}s)`);
  if (bestStab.bell.id === winner.bell.id) strengthsList.push(`massima stabilità intonativa (<strong>${winner.bell.stabilityScore}/100</strong>, deriva σ = ${Number(winner.bell.sigmaCents).toFixed(2)} cents)`);
  if (bestHarm.bell.id === winner.bell.id) strengthsList.push(`ricchezza armonica superiore (<strong>${winner.bell.harmonicsScore}/100</strong>)`);
  if (bestDepth.bell.id === winner.bell.id) strengthsList.push(`profondità timbrica dominante (<strong>${winner.bell.depthScore}/100</strong>)`);
  if (strengthsList.length === 0) strengthsList.push(`miglior equilibrio complessivo tra sustain (${winner.bell.sustainScore}/100), stabilità (${winner.bell.stabilityScore}/100) e armonici (${winner.bell.harmonicsScore}/100)`);

  const pairs = [];
  for (let i = 0; i < entries.length; i++) {
    for (let j = i + 1; j < entries.length; j++) {
      const a = entries[i], b = entries[j];
      const deltaHz = Math.abs(a.bell.f0Hz - b.bell.f0Hz);
      const ratio = Math.max(a.bell.f0Hz, b.bell.f0Hz) / Math.min(a.bell.f0Hz, b.bell.f0Hz);
      let relation = '';
      if (deltaHz <= 12.5) relation = `Battimento binaurale <strong>${deltaHz.toFixed(2)} Hz</strong> (${classifyBrainwave(deltaHz)})`;
      else if (deltaHz >= 14 && deltaHz <= 36) relation = `⚠ Rugosità critica Plomp-Levelt (Δ ${deltaHz.toFixed(1)} Hz)`;
      else relation = `Rapporto intervallare <strong>${ratio.toFixed(3)}×</strong> (${identifyOrganologicalInterval(ratio)})`;
      pairs.push(`<span class="inline-block px-2.5 py-1 rounded-xl bg-slate-900 border border-slate-800 mr-1.5 mb-1.5"><strong>[${a.palette.code} + ${b.palette.code}]</strong> ${escapeHtml(a.bell.name)} ↔ ${escapeHtml(b.bell.name)}: ${relation}</span>`);
    }
  }

  const colHeaders = entries.map(e => `
    <th class="py-2 px-2.5 text-left border-b border-slate-800">
      <div class="inline-flex items-center gap-1.5 ${e.palette.textClass} font-extrabold">
        <span class="w-2.5 h-2.5 rounded-full" style="background:${e.palette.stroke}"></span>
        <span>[${e.palette.code}] ${escapeHtml(e.bell.name)}</span>
      </div>
      <div class="text-[10px] text-slate-400 font-normal">${escapeHtml(e.bell.type)} • ${escapeHtml(e.bell.dims)}</div>
    </th>
  `).join('');

  const buildRow = (label, getter, bestId = null) => `
    <tr class="border-b border-slate-800/60 hover:bg-slate-900/50">
      <td class="py-2 px-2.5 font-semibold text-slate-300 whitespace-nowrap">${label}</td>
      ${entries.map(e => {
        const isBest = bestId && e.bell.id === bestId;
        return `<td class="py-2 px-2.5 font-mono ${isBest ? 'text-emerald-300 font-extrabold' : 'text-slate-200'}">${getter(e.bell)}${isBest ? ' ★' : ''}</td>`;
      }).join('')}
    </tr>
  `;

  box.innerHTML = `
    <div class="rounded-2xl bg-gradient-to-br from-amber-500/15 via-slate-900 to-emerald-500/10 border border-amber-500/45 p-4 space-y-2">
      <div class="flex flex-wrap items-center justify-between gap-2">
        <span class="text-xs font-extrabold uppercase tracking-wider text-amber-300 flex items-center gap-2">
          <span>🏆 Verdetto Comparativo — Migliore del Confronto (${entries.length} Campane)</span>
        </span>
        <span class="px-2.5 py-0.5 rounded-full bg-amber-500/20 border border-amber-500/40 font-mono text-[11px] font-bold text-amber-200">
          1ª Classificata: [${winner.palette.code}] ${winner.bell.scoreCombined}/100 (+${scoreGap} pt su [${runnerUp.palette.code}])
        </span>
      </div>
      <p class="text-slate-100 text-[13px] leading-relaxed">
        La campana migliore del gruppo analizzato è <strong class="${winner.palette.textClass}">[${winner.palette.code}] ${escapeHtml(winner.bell.name)}</strong>
        (${winner.bell.f0Hz.toFixed(2)} Hz • ${winner.bell.noteFull}), che primeggia con un punteggio globale di <strong>${winner.bell.scoreCombined}/100</strong>
        (${escapeHtml(winner.bell.tierLabel || 'Professionale')}) grazie a ${strengthsList.join(', ')}.
      </p>
      <div class="flex flex-wrap gap-2 pt-1 text-[11px] font-mono text-slate-300">
        <span class="px-2 py-0.5 rounded bg-slate-900 border border-slate-800">★ Miglior Sustain: <strong class="text-emerald-300">[${bestSustain.palette.code}] ${bestSustain.bell.sustainScore}/100</strong></span>
        <span class="px-2 py-0.5 rounded bg-slate-900 border border-slate-800">★ Miglior Q: <strong class="text-emerald-300">[${bestQ.palette.code}] Q ${bestQ.bell.qFactor}</strong></span>
        <span class="px-2 py-0.5 rounded bg-slate-900 border border-slate-800">★ Più Stabile: <strong class="text-cyan-300">[${bestStab.palette.code}] ${bestStab.bell.stabilityScore}/100</strong></span>
        <span class="px-2 py-0.5 rounded bg-slate-900 border border-slate-800">★ Più Profonda: <strong class="text-orange-300">[${bestDepth.palette.code}] ${bestDepth.bell.depthScore}/100</strong></span>
      </div>
    </div>

    <div class="overflow-x-auto">
      <table class="w-full text-left text-xs tabular-nums">
        <thead>
          <tr>
            <th class="py-2 px-2.5 text-slate-400 font-mono border-b border-slate-800">Parametro Metrologico</th>
            ${colHeaders}
          </tr>
        </thead>
        <tbody>
          ${buildRow('Voto Globale', b => `${b.scoreCombined} / 100`, winner.bell.id)}
          ${buildRow('Voto Percussione / Sfreg.', b => `${b.scorePerc ?? '--'} / ${b.scoreRub ?? '--'}`)}
          ${buildRow('Frequenza Base f₀', b => `${b.f0Hz.toFixed(2)} Hz (${b.noteFull})`)}
          ${buildRow('Frequenza Secondaria f₁', b => `${Number(b.f1Hz).toFixed(1)} Hz (${Number(b.f1Ratio).toFixed(2)}×)`)}
          ${buildRow('Fattore Q & Teff EDI', b => `Q ${b.qFactor} • ${Number(b.teff_f0 || b.t20_f0).toFixed(1)} s`, bestQ.bell.id)}
          ${buildRow('Sustain Selettivo', b => `${b.sustainScore} / 100`, bestSustain.bell.id)}
          ${buildRow('Stabilità (σ & R²)', b => `${b.stabilityScore}/100 (σ ${Number(b.sigmaCents).toFixed(2)}c)`, bestStab.bell.id)}
          ${buildRow('Armonici & Profondità', b => `Arm ${b.harmonicsScore} • Prof ${b.depthScore}`, bestHarm.bell.id)}
          ${buildRow('Battimento Wah-Wah', b => `${Number(b.beatHz).toFixed(2)} Hz`)}
        </tbody>
      </table>
    </div>

    <div class="pt-1 space-y-1.5">
      <div class="text-[11px] font-bold uppercase tracking-wider text-slate-400">Relazioni Armoniche &amp; Battimenti a Coppie</div>
      <div>${pairs.join('')}</div>
    </div>
  `;
}

function drawRadarChart() {
  const setup = setupHiDpiCanvas(document.getElementById('canvas-radar'));
  if (!setup) return;
  const { ctx, w, h } = setup;
  ctx.fillStyle = '#05070c';
  ctx.fillRect(0, 0, w, h);

  const cx = w / 2, cy = h / 2 + 8, radius = Math.min(w, h) * 0.31;
  const axes = ['Sustain', 'Stabilità', 'Armonici', 'Profondità', 'Percussione', 'Sfregamento'];

  [0.25, 0.5, 0.75, 1.0].forEach(lvl => {
    ctx.strokeStyle = lvl === 1.0 ? 'rgba(148, 163, 184, 0.45)' : 'rgba(51, 65, 85, 0.4)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    axes.forEach((_, i) => {
      const a = (Math.PI * 2 * i) / axes.length - Math.PI / 2;
      const x = cx + Math.cos(a) * radius * lvl, y = cy + Math.sin(a) * radius * lvl;
      i === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y);
    });
    ctx.closePath();
    ctx.stroke();

    ctx.fillStyle = '#475569';
    ctx.font = '8.5px monospace';
    ctx.textAlign = 'left';
    ctx.fillText(`${Math.round(lvl * 100)}`, cx + 3, cy - radius * lvl + 9);
  });

  axes.forEach((lbl, i) => {
    const a = (Math.PI * 2 * i) / axes.length - Math.PI / 2;
    const xEnd = cx + Math.cos(a) * radius;
    const yEnd = cy + Math.sin(a) * radius;
    ctx.strokeStyle = 'rgba(51, 65, 85, 0.35)';
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.lineTo(xEnd, yEnd);
    ctx.stroke();

    ctx.fillStyle = '#cbd5e1';
    ctx.font = 'bold 10px sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(lbl, cx + Math.cos(a) * (radius + 20), cy + Math.sin(a) * (radius + 20) + 3);
  });

  const entries = getSelectedComparisonEntries();
  if (entries.length === 0) return;

  const plotPoly = (b, stroke, fill) => {
    const vals = [
      b.sustainScore || 50,
      b.stabilityScore || 50,
      b.harmonicsScore || 50,
      b.depthScore || 50,
      b.scorePerc ?? b.scoreCombined ?? 50,
      b.scoreRub ?? b.scoreCombined ?? 50
    ];
    ctx.strokeStyle = stroke;
    ctx.fillStyle = fill;
    ctx.lineWidth = 2.1;
    ctx.beginPath();
    const pts = vals.map((v, i) => {
      const a = (Math.PI * 2 * i) / axes.length - Math.PI / 2;
      const r = (clamp(v, 5, 100) / 100) * radius;
      return { x: cx + Math.cos(a) * r, y: cy + Math.sin(a) * r };
    });
    pts.forEach((p, i) => (i === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    pts.forEach(p => {
      ctx.fillStyle = stroke;
      ctx.beginPath();
      ctx.arc(p.x, p.y, 3, 0, Math.PI * 2);
      ctx.fill();
    });
  };

  entries.forEach(e => plotPoly(e.bell, e.palette.stroke, e.palette.fill));
}

function drawOverlayFftChart() {
  const setup = setupHiDpiCanvas(document.getElementById('canvas-overlay-fft'));
  if (!setup) return;
  const { ctx, w, h } = setup;
  ctx.fillStyle = '#05070c';
  ctx.fillRect(0, 0, w, h);

  const entries = getSelectedComparisonEntries();
  if (entries.length === 0) {
    ctx.fillStyle = '#64748b';
    ctx.font = '12px sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('Seleziona almeno una campana per visualizzare f₀ e f₁.', w / 2, h / 2);
    return;
  }

  const allFreqs = [];
  entries.forEach(e => {
    allFreqs.push(e.bell.f0Hz);
    if (e.bell.f1Hz) allFreqs.push(e.bell.f1Hz);
  });
  const rawMin = Math.min(...allFreqs);
  const rawMax = Math.max(...allFreqs);
  const minHz = Math.max(40, Math.floor((rawMin * 0.78) / 20) * 20);
  const maxHz = Math.max(minHz + 120, Math.ceil((rawMax * 1.12) / 50) * 50);
  const spanHz = maxHz - minHz;

  const padL = 96, padR = 24, padT = 26, padB = 34;
  const plotW = Math.max(60, w - padL - padR);
  const plotH = Math.max(60, h - padT - padB);

  const gridSteps = 5;
  ctx.strokeStyle = 'rgba(51, 65, 85, 0.35)';
  ctx.lineWidth = 1;
  for (let i = 0; i <= gridSteps; i++) {
    const hz = minHz + (spanHz * i) / gridSteps;
    const x = padL + (i / gridSteps) * plotW;
    ctx.beginPath();
    ctx.moveTo(x, padT);
    ctx.lineTo(x, padT + plotH);
    ctx.stroke();
    ctx.fillStyle = '#64748b';
    ctx.font = '9.5px monospace';
    ctx.textAlign = 'center';
    ctx.fillText(`${Math.round(hz)} Hz`, x, h - 10);
  }

  const laneH = plotH / entries.length;
  entries.forEach((e, idx) => {
    const cy = padT + laneH * (idx + 0.5);

    ctx.fillStyle = idx % 2 === 0 ? 'rgba(15, 23, 42, 0.55)' : 'rgba(15, 23, 42, 0.25)';
    ctx.fillRect(padL, padT + laneH * idx + 2, plotW, laneH - 4);

    ctx.fillStyle = e.palette.stroke;
    ctx.font = 'bold 10.5px monospace';
    ctx.textAlign = 'left';
    const shortName = e.bell.name.length > 11 ? e.bell.name.slice(0, 10) + '…' : e.bell.name;
    ctx.fillText(`[${e.palette.code}] ${shortName}`, 8, cy + 3);

    const x0 = padL + clamp((e.bell.f0Hz - minHz) / spanHz, 0, 1) * plotW;
    const f1Val = e.bell.f1Hz || e.bell.f0Hz * 2.78;
    const x1 = padL + clamp((f1Val - minHz) / spanHz, 0, 1) * plotW;

    ctx.strokeStyle = e.palette.stroke;
    ctx.setLineDash([4, 3]);
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.moveTo(x0, cy);
    ctx.lineTo(x1, cy);
    ctx.stroke();
    ctx.setLineDash([]);

    ctx.fillStyle = e.palette.stroke;
    ctx.beginPath();
    ctx.arc(x0, cy, 6.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#05070c';
    ctx.lineWidth = 1.5;
    ctx.stroke();

    ctx.fillStyle = '#f8fafc';
    ctx.font = 'bold 9.5px monospace';
    ctx.textAlign = 'center';
    ctx.fillText(`f₀ ${e.bell.f0Hz.toFixed(1)}Hz`, clamp(x0, padL + 36, padL + plotW - 36), cy - 11);

    ctx.fillStyle = e.palette.stroke;
    ctx.beginPath();
    ctx.moveTo(x1, cy - 6.5);
    ctx.lineTo(x1 + 6.5, cy);
    ctx.lineTo(x1, cy + 6.5);
    ctx.lineTo(x1 - 6.5, cy);
    ctx.closePath();
    ctx.fill();

    ctx.fillStyle = '#cbd5e1';
    ctx.font = '9px monospace';
    ctx.fillText(`f₁ ${f1Val.toFixed(0)}Hz`, clamp(x1, padL + 34, padL + plotW - 34), cy + 17);
  });
}

async function playComparisonSequence() {
  const entries = getSelectedComparisonEntries();
  if (entries.length === 0) {
    showToast('Seleziona almeno una campana da ascoltare.', 'warn');
    return;
  }
  try {
    await ensureAudioContext();
    const now = audioCtx.currentTime;
    entries.forEach((e, idx) => {
      const start = now + idx * 1.15;
      const osc = audioCtx.createOscillator();
      const g = audioCtx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(e.bell.f0Hz, start);
      g.gain.setValueAtTime(0.001, start);
      g.gain.exponentialRampToValueAtTime(0.24, start + 0.04);
      g.gain.exponentialRampToValueAtTime(0.0008, start + 1.35);
      osc.connect(g);
      g.connect(audioCtx.destination);
      osc.start(start);
      osc.stop(start + 1.4);
    });
    showToast(`Sequenza confronto avviata (${entries.length} campane).`, 'info');
  } catch (_) {}
}

async function playBinauralComparison() {
  const entries = getSelectedComparisonEntries();
  if (entries.length < 2) {
    showToast('Seleziona almeno 2 campane per ascoltare l’accordo/battimento.', 'warn');
    return;
  }
  try {
    await ensureAudioContext();
    const now = audioCtx.currentTime;
    const gainPerVoice = Math.min(0.18, 0.42 / entries.length);
    entries.forEach(e => {
      const osc = audioCtx.createOscillator();
      const g = audioCtx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(e.bell.f0Hz, now);
      g.gain.setValueAtTime(0.001, now);
      g.gain.exponentialRampToValueAtTime(gainPerVoice, now + 0.06);
      g.gain.exponentialRampToValueAtTime(0.0005, now + 4.95);
      osc.connect(g);
      g.connect(audioCtx.destination);
      osc.start(now);
      osc.stop(now + 5.0);
    });
    showToast(`Ascolto simultaneo di ${entries.length} campane (5s).`, 'info');
  } catch (_) {}
}

function renderSetComposerChecklist() {
  const box = document.getElementById('set-checklist');
  if (!box) return;
  if (archiveItems.length === 0) {
    box.innerHTML = '<div class="col-span-full text-slate-500">Nessuna campana in archivio.</div>';
    return;
  }
  box.innerHTML = archiveItems.map(b => `
    <label class="flex items-center gap-2 p-2.5 rounded-xl bg-slate-950 border border-slate-800 cursor-pointer">
      <input type="checkbox" value="${b.id}" ${selectedSetIds.has(b.id) ? 'checked' : ''} class="set-chk accent-amber-500" />
      <span class="truncate text-slate-200 font-semibold">${escapeHtml(b.name)}</span>
      <span class="ml-auto font-mono text-amber-400">${Math.round(b.f0Hz)}Hz</span>
    </label>
  `).join('');

  box.querySelectorAll('.set-chk').forEach(chk => {
    chk.addEventListener('change', e => {
      e.target.checked ? selectedSetIds.add(e.target.value) : selectedSetIds.delete(e.target.value);
      analyzeSelectedSet();
    });
  });
  analyzeSelectedSet();
}

function analyzeSelectedSet() {
  const out = document.getElementById('set-analysis-output');
  if (!out) return;
  const chosen = archiveItems.filter(b => selectedSetIds.has(b.id)).sort((a, b) => a.f0Hz - b.f0Hz);
  if (chosen.length < 2) { out.innerHTML = 'Seleziona almeno 2 campane per analizzare la matrice del set.'; return; }

  const lines = [];
  for (let i = 0; i < chosen.length; i++) {
    for (let j = i + 1; j < chosen.length; j++) {
      const a = chosen[i], b = chosen[j];
      const delta = Math.abs(b.f0Hz - a.f0Hz);
      const ratio = b.f0Hz / a.f0Hz;
      if (delta <= 12.5) lines.push(`<p>• <strong>${escapeHtml(a.name)} + ${escapeHtml(b.name)}</strong>: Battimento binaurale <strong>${delta.toFixed(2)} Hz</strong> (${classifyBrainwave(delta)}).</p>`);
      else if (delta >= 14 && delta <= 36) lines.push(`<p class="text-rose-300">• <strong>${escapeHtml(a.name)} + ${escapeHtml(b.name)}</strong>: ⚠ Rugosità critica Plomp-Levelt (Δ = ${delta.toFixed(1)} Hz).</p>`);
      else lines.push(`<p>• <strong>${escapeHtml(a.name)} + ${escapeHtml(b.name)}</strong>: Rapporto ${ratio.toFixed(3)}× (${identifyOrganologicalInterval(ratio)}).</p>`);
    }
  }
  out.innerHTML = lines.join('');
}

async function playSetTherapeuticSequence() {
  const chosen = archiveItems.filter(b => selectedSetIds.has(b.id)).sort((a, b) => a.f0Hz - b.f0Hz);
  if (chosen.length === 0) { showToast('Seleziona almeno una campana nel Compositore Set.', 'warn'); return; }
  await ensureAudioContext();
  const now = audioCtx.currentTime;
  chosen.forEach((b, idx) => {
    const start = now + idx * 1.1;
    const osc = audioCtx.createOscillator(), g = audioCtx.createGain();
    osc.type = 'sine'; osc.frequency.setValueAtTime(b.f0Hz, start);
    g.gain.setValueAtTime(0.001, start); g.gain.exponentialRampToValueAtTime(0.22, start + 0.04); g.gain.exponentialRampToValueAtTime(0.0005, start + 1.4);
    osc.connect(g); g.connect(audioCtx.destination); osc.start(start); osc.stop(start + 1.45);
  });
}

async function playSetChord() {
  const chosen = archiveItems.filter(b => selectedSetIds.has(b.id));
  if (chosen.length === 0) { showToast('Seleziona almeno una campana nel Compositore Set.', 'warn'); return; }
  await ensureAudioContext();
  const now = audioCtx.currentTime;
  chosen.forEach(b => {
    const osc = audioCtx.createOscillator(), g = audioCtx.createGain();
    osc.type = 'sine'; osc.frequency.setValueAtTime(b.f0Hz, now);
    g.gain.setValueAtTime(0.001, now); g.gain.exponentialRampToValueAtTime(0.14, now + 0.06); g.gain.exponentialRampToValueAtTime(0.0005, now + 4.9);
    osc.connect(g); g.connect(audioCtx.destination); osc.start(now); osc.stop(now + 5.0);
  });
}
