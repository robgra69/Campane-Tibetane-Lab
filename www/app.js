'use strict';

const SETTINGS_KEY = 'ct_lab_pro_settings_2_0';
const ARCHIVE_LS_KEY = 'ct_lab_pro_archive_2_0';
const DB_NAME = 'CampaneTibetaneLabDB2';
const DB_STORE = 'bells';

const DEFAULT_CHART_LAYOUT = [
  { id: 'fft', label: '1. Spettro FFT', enabled: true },
  { id: 'wave', label: '2. Oscilloscopio', enabled: true },
  { id: 'decay', label: '3. Decadimento EDI', enabled: true },
  { id: 'doublet', label: '4. Doppietto f0a/f0b', enabled: true },
  { id: 'waterfall', label: '5. Sonogramma', enabled: true },
  { id: 'stab', label: '6. Stabilità & DFT Beat', enabled: true }
];

let appSettings = {
  a4: 440,
  micProfile: 'mems',
  minF0: 65,
  triggerDb: -42,
  mallet: 'Feltro Medio',
  distance: '20 cm',
  sustainStrictness: 1.30,
  fftRange: 1000,
  fftPeaksCount: 6,
  showFftPeakLabels: true,
  duration: '20',
  settingsOpen: false,
  simulatorOpen: false,
  chartLayout: JSON.parse(JSON.stringify(DEFAULT_CHART_LAYOUT))
};

let audioCtx = null;
let mediaStream = null;
let micSource = null;
let hpFilter = null;
let analyserNode = null;
let isMicActive = false;
let isCapturing = false;
let captureStartTime = 0;
let captureDurationTarget = 20;
let captureFrames = [];
let captureWaveTail = null;
let optimalWaveSnapshot = null;
let optimalWavePeakRms = -Infinity;
let waterfallHistory = [];
let liveRafId = null;
let wakeLockSentinel = null;
let isLiveChartsEnabled = false;
let renderedFftPeakPoints = [];
let selectedFftPeakFreq = null;

let chartBundles = { percussion: null, rubbing: null };
let activeChartSource = 'percussion';
let currentMode = 'percussion';
let currentMeasurement = {
  percussion: null,
  rubbing: null,
  activeResult: null,
  combinedScore: null
};

let archiveItems = [];
let editingBellId = null;
let selectedSetIds = new Set();

window.addEventListener('DOMContentLoaded', async () => {
  loadSettings();
  applySettingsToUI();
  renderChartLayoutControls();
  applyChartLayoutOrderAndVisibility();
  bindEvents();
  await initArchiveStorage();
  runDspSimulation(true);
});

function loadSettings() {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      appSettings = { ...appSettings, ...parsed };
      if (!Array.isArray(appSettings.chartLayout) || appSettings.chartLayout.length !== DEFAULT_CHART_LAYOUT.length) {
        appSettings.chartLayout = JSON.parse(JSON.stringify(DEFAULT_CHART_LAYOUT));
      }
    }
  } catch (e) {
    console.warn('Errore caricamento impostazioni:', e);
  }
}

function saveSettings() {
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(appSettings));
  } catch (e) {
    console.warn('Errore salvataggio impostazioni:', e);
  }
}

function applySettingsToUI() {
  document.getElementById('cfg-a4').value = String(appSettings.a4);
  document.getElementById('header-a4-val').textContent = String(appSettings.a4);
  document.getElementById('cfg-mic-profile').value = appSettings.micProfile;
  document.getElementById('cfg-min-f0').value = String(appSettings.minF0);
  document.getElementById('cfg-trigger-db').value = String(appSettings.triggerDb);
  document.getElementById('cfg-mallet').value = appSettings.mallet;
  document.getElementById('cfg-distance').value = appSettings.distance;
  document.getElementById('cfg-sustain-strictness').value = Number(appSettings.sustainStrictness).toFixed(2);
  document.getElementById('inline-sustain-strictness').value = Number(appSettings.sustainStrictness).toFixed(2);
  document.getElementById('cfg-duration').value = String(appSettings.duration);
  document.getElementById('chart-fft-range-select').value = String(appSettings.fftRange);
  document.getElementById('chart-fft-peaks-count').value = String(appSettings.fftPeaksCount);

  updateSettingsSummaryBadge();
  applyToggleMenusState();
  updateFftLabelsButtonUI();
  updateTimerIdleLabel();
}

function updateSettingsSummaryBadge() {
  const badge = document.getElementById('settings-summary-badge');
  if (badge) {
    badge.textContent = `La4=${appSettings.a4}Hz • ${appSettings.micProfile.toUpperCase()} • f0≥${appSettings.minF0}Hz • Trigger ${appSettings.triggerDb}dB • ${appSettings.mallet} • ${appSettings.distance}`;
  }
}

function applyToggleMenusState() {
  const sBody = document.getElementById('settings-menu-body');
  const sBtn = document.getElementById('btn-toggle-settings-menu');
  const sPill = document.getElementById('settings-toggle-pill');
  if (appSettings.settingsOpen) {
    sBody.classList.remove('hidden');
    sBtn.setAttribute('aria-expanded', 'true');
    sPill.textContent = 'Chiudi Menu ▲';
  } else {
    sBody.classList.add('hidden');
    sBtn.setAttribute('aria-expanded', 'false');
    sPill.textContent = 'Apri Menu ▼';
  }

  const simBody = document.getElementById('sim-menu-body');
  const simBtn = document.getElementById('btn-toggle-sim-menu');
  const simArrow = document.getElementById('sim-toggle-arrow');
  if (appSettings.simulatorOpen) {
    simBody.classList.remove('hidden');
    simBtn.setAttribute('aria-expanded', 'true');
    simArrow.textContent = '▲';
  } else {
    simBody.classList.add('hidden');
    simBtn.setAttribute('aria-expanded', 'false');
    simArrow.textContent = '▼';
  }
}

function updateFftLabelsButtonUI() {
  const btn = document.getElementById('btn-toggle-fft-labels');
  if (!btn) return;
  const on = appSettings.showFftPeakLabels !== false;
  btn.textContent = `Etichette: ${on ? 'ON' : 'OFF'}`;
  btn.className = on
    ? 'px-2.5 py-1 rounded-xl bg-amber-500/20 hover:bg-amber-500/30 text-amber-300 border border-amber-500/40 font-mono text-[11px] font-semibold transition'
    : 'px-2.5 py-1 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-400 border border-slate-700 font-mono text-[11px] font-semibold transition';
}

function updateTimerIdleLabel() {
  if (isCapturing) return;
  const dur = appSettings.duration;
  document.getElementById('timer-display').textContent = '00.0 s';
  document.getElementById('timer-sublabel').textContent =
    dur === 'auto'
      ? 'Auto-Suono (stop microfono al decadimento)'
      : `Finestra fissa: ${dur}s (stop auto microfono)`;
  document.getElementById('timer-progress-bar').style.width = '0%';
  document.getElementById('timer-pct-label').textContent = '0%';
}

function showToast(msg, type = 'info') {
  const container = document.getElementById('toast-container');
  const el = document.createElement('div');
  const colors = {
    info: 'bg-slate-900 border-slate-700 text-slate-100',
    success: 'bg-emerald-950/95 border-emerald-500/50 text-emerald-200',
    warn: 'bg-amber-950/95 border-amber-500/50 text-amber-200',
    error: 'bg-rose-950/95 border-rose-500/50 text-rose-200'
  };
  el.className = `px-4 py-3 rounded-2xl border text-xs font-semibold shadow-2xl transition-all duration-300 ${colors[type] || colors.info}`;
  el.textContent = msg;
  container.appendChild(el);
  setTimeout(() => {
    el.style.opacity = '0';
    setTimeout(() => el.remove(), 300);
  }, 3600);
}

// ==================== NAVIGATION & EVENT BINDING ====================
function activateTab(targetId) {
  document.querySelectorAll('.nav-tab-btn').forEach(btn => {
    btn.setAttribute('aria-selected', btn.dataset.tab === targetId ? 'true' : 'false');
  });

  document.querySelectorAll('.tab-panel').forEach(panel => {
    panel.classList.toggle('hidden', panel.id !== targetId);
  });

  requestAnimationFrame(() => {
    if (targetId === 'tab-charts') {
      syncChartSourceButtonsUI();
      redrawAllCharts();
    } else if (targetId === 'tab-archive') {
      renderArchiveGrid();
    } else if (targetId === 'tab-compare') {
      refreshComparisonSelectors();
      renderSetComposerChecklist();
      drawRadarChart();
      drawOverlayFftChart();
    }
  });
}

function bindEvents() {
  document.querySelectorAll('.nav-tab-btn').forEach(btn => {
    btn.addEventListener('click', e => {
      e.preventDefault();
      activateTab(btn.dataset.tab);
    });
  });

  document.getElementById('btn-toggle-settings-menu').addEventListener('click', () => {
    appSettings.settingsOpen = !appSettings.settingsOpen;
    saveSettings();
    applyToggleMenusState();
  });

  document.getElementById('btn-toggle-sim-menu').addEventListener('click', () => {
    appSettings.simulatorOpen = !appSettings.simulatorOpen;
    saveSettings();
    applyToggleMenusState();
  });

  document.getElementById('btn-wakelock').addEventListener('click', toggleWakeLock);
  document.getElementById('btn-header-a4').addEventListener('click', () => {
    appSettings.a4 = appSettings.a4 === 440 ? 432 : 440;
    applySettingsToUI();
    saveSettings();
    if (currentMeasurement.activeResult) {
      updateDashboardUI(currentMeasurement.activeResult);
      redrawAllCharts();
    }
    showToast(`Scala diapason impostata a La4 = ${appSettings.a4} Hz`, 'info');
  });

  document.getElementById('cfg-a4').addEventListener('change', e => {
    appSettings.a4 = Number(e.target.value);
    document.getElementById('header-a4-val').textContent = String(appSettings.a4);
    updateSettingsSummaryBadge();
    saveSettings();
    if (currentMeasurement.activeResult) {
      updateDashboardUI(currentMeasurement.activeResult);
      redrawAllCharts();
    }
  });
  document.getElementById('cfg-mic-profile').addEventListener('change', e => {
    appSettings.micProfile = e.target.value;
    updateSettingsSummaryBadge();
    saveSettings();
  });
  document.getElementById('cfg-min-f0').addEventListener('change', e => {
    appSettings.minF0 = Number(e.target.value);
    updateSettingsSummaryBadge();
    saveSettings();
    if (hpFilter && audioCtx) {
      hpFilter.frequency.setValueAtTime(appSettings.minF0 <= 35 ? 22 : 42, audioCtx.currentTime);
    }
  });
  document.getElementById('cfg-trigger-db').addEventListener('change', e => {
    appSettings.triggerDb = Number(e.target.value);
    updateSettingsSummaryBadge();
    saveSettings();
  });
  document.getElementById('cfg-mallet').addEventListener('change', e => {
    appSettings.mallet = e.target.value;
    updateSettingsSummaryBadge();
    saveSettings();
  });
  document.getElementById('cfg-distance').addEventListener('change', e => {
    appSettings.distance = e.target.value;
    updateSettingsSummaryBadge();
    saveSettings();
  });

  const handleStrictnessChange = val => {
    appSettings.sustainStrictness = Number(val);
    document.getElementById('cfg-sustain-strictness').value = Number(val).toFixed(2);
    document.getElementById('inline-sustain-strictness').value = Number(val).toFixed(2);
    saveSettings();
    if (currentMeasurement.activeResult) {
      const cur = currentMeasurement.activeResult;
      const modeKey = cur.mode === 'rubbing' ? 'rubbing' : 'percussion';
      const prevBundle = chartBundles[modeKey];
      const sourceFrames = (prevBundle && Array.isArray(prevBundle.frames) && prevBundle.frames.length > 0)
        ? prevBundle.frames
        : captureFrames;
      if (sourceFrames && sourceFrames.length > 0) {
        const updated = analyzeCapturedFrames(sourceFrames, cur.mode, cur.f0Hz, cur.f1Hz);
        const preservedWave = prevBundle ? prevBundle.wave : (optimalWaveSnapshot || captureWaveTail);
        const preservedWaterfall = prevBundle ? prevBundle.waterfall : waterfallHistory;
        applyMeasurementResult(updated, preservedWave, preservedWaterfall, sourceFrames);
      }
    }
  };
  document.getElementById('cfg-sustain-strictness').addEventListener('change', e => handleStrictnessChange(e.target.value));
  document.getElementById('inline-sustain-strictness').addEventListener('change', e => handleStrictnessChange(e.target.value));

  document.getElementById('cfg-duration').addEventListener('change', e => {
    appSettings.duration = e.target.value;
    saveSettings();
    updateTimerIdleLabel();
    showToast(`Finestra test memorizzata: ${appSettings.duration === 'auto' ? 'Auto-Suono' : appSettings.duration + 's'}`, 'info');
  });

  document.querySelectorAll('.mode-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      currentMode = btn.dataset.mode;
      document.querySelectorAll('.mode-btn').forEach(b => b.setAttribute('aria-pressed', b === btn ? 'true' : 'false'));
      const wiz = document.getElementById('combined-wizard');
      if (currentMode === 'combined') {
        wiz.classList.remove('hidden');
        updateWizardUI();
      } else {
        wiz.classList.add('hidden');
      }
    });
  });

  document.getElementById('btn-mic-toggle').addEventListener('click', toggleMicrophone);
  document.getElementById('btn-force-capture').addEventListener('click', () => {
    if (!isMicActive) {
      showToast('Attiva prima il microfono oppure usa il Simulatore DSP.', 'warn');
      return;
    }
    if (!isCapturing) startAcquisitionWindow();
    else finalizeAcquisitionWindow();
  });
  document.getElementById('btn-reset-capture').addEventListener('click', resetCaptureSession);

  const btnLiveCharts = document.getElementById('btn-toggle-live-charts');
  if (btnLiveCharts) {
    btnLiveCharts.addEventListener('click', () => {
      isLiveChartsEnabled = !isLiveChartsEnabled;
      const box = document.getElementById('live-realtime-box');
      btnLiveCharts.setAttribute('aria-pressed', isLiveChartsEnabled ? 'true' : 'false');
      btnLiveCharts.textContent = isLiveChartsEnabled ? 'Grafici Live: ON' : 'Grafici Live: OFF';
      if (box) box.classList.toggle('hidden', !isLiveChartsEnabled);
      if (isLiveChartsEnabled && !isMicActive) {
        toggleMicrophone();
      }
    });
  }

  document.getElementById('btn-clear-loaded-archive').addEventListener('click', () => {
    resetCaptureSession();
    document.getElementById('loaded-archive-banner').classList.add('hidden');
  });

  document.getElementById('btn-run-sim').addEventListener('click', () => runDspSimulation(false));
  document.getElementById('btn-listen-f0').addEventListener('click', playReferenceF0Tone);

  document.getElementById('btn-chart-src-perc').addEventListener('click', () => selectActiveChartSource('percussion'));
  document.getElementById('btn-chart-src-rub').addEventListener('click', () => selectActiveChartSource('rubbing'));

  document.querySelectorAll('.btn-chart-comment').forEach(btn => {
    btn.addEventListener('click', () => {
      const id = btn.dataset.chartComment;
      const panel = document.getElementById(`panel-comment-${id}`);
      const arrow = btn.querySelector('.comment-arrow');
      const isOpen = btn.getAttribute('aria-expanded') === 'true';
      panel.classList.toggle('hidden', isOpen);
      btn.setAttribute('aria-expanded', isOpen ? 'false' : 'true');
      if (arrow) arrow.textContent = isOpen ? 'Mostra ▼' : 'Nascondi ▲';
    });
  });

  document.getElementById('chart-fft-range-select').addEventListener('change', e => {
    appSettings.fftRange = Number(e.target.value);
    saveSettings();
    drawFftSpectrumChart();
  });
  document.getElementById('chart-fft-peaks-count').addEventListener('change', e => {
    appSettings.fftPeaksCount = Number(e.target.value);
    saveSettings();
    drawFftSpectrumChart();
  });
  document.getElementById('btn-toggle-fft-labels').addEventListener('click', () => {
    appSettings.showFftPeakLabels = !(appSettings.showFftPeakLabels !== false);
    saveSettings();
    updateFftLabelsButtonUI();
    drawFftSpectrumChart();
  });

  const canvasFftEl = document.getElementById('canvas-fft');
  if (canvasFftEl) {
    canvasFftEl.style.cursor = 'crosshair';
    canvasFftEl.addEventListener('click', e => {
      if (!renderedFftPeakPoints || renderedFftPeakPoints.length === 0) return;
      const rect = canvasFftEl.getBoundingClientRect();
      const clickX = e.clientX - rect.left;
      const clickY = e.clientY - rect.top;

      let closest = null;
      let minDist = 28;
      for (const pt of renderedFftPeakPoints) {
        const d = Math.hypot(pt.x - clickX, pt.y - clickY);
        if (d < minDist) {
          minDist = d;
          closest = pt;
        }
      }

      if (closest) {
        selectedFftPeakFreq = closest.freq;
        const bundle = getActiveChartBundle();
        const res = bundle ? bundle.result : null;
        const note = freqToNoteInfo(closest.freq);
        const ratio = res ? (closest.freq / res.f0Hz).toFixed(2) + '×' : '--';
        const infoEl = document.getElementById('fft-selected-peak-info');
        const actEl = document.getElementById('fft-selected-peak-actions');
        if (infoEl) {
          infoEl.innerHTML =
            `Picco selezionato: <strong class="text-amber-300">${closest.freq.toFixed(2)} Hz</strong> (${note.full}) • Rapporto: <strong class="text-cyan-300">${ratio}</strong> • Livello: <strong>${closest.db.toFixed(1)} dB</strong>`;
        }
        if (actEl) actEl.classList.remove('hidden');
        drawFftSpectrumChart();
      }
    });
  }

  const btnSetF0 = document.getElementById('btn-set-selected-f0');
  if (btnSetF0) {
    btnSetF0.addEventListener('click', () => {
      if (selectedFftPeakFreq) window.reassignModalPeak(selectedFftPeakFreq, 'f0');
    });
  }
  const btnSetF1 = document.getElementById('btn-set-selected-f1');
  if (btnSetF1) {
    btnSetF1.addEventListener('click', () => {
      if (selectedFftPeakFreq) window.reassignModalPeak(selectedFftPeakFreq, 'f1');
    });
  }

  document.getElementById('osc-scale-v').addEventListener('change', drawOscilloscopeChart);
  document.getElementById('osc-scale-h').addEventListener('change', drawOscilloscopeChart);
  document.getElementById('btn-reset-chart-layout').addEventListener('click', () => {
    appSettings.chartLayout = JSON.parse(JSON.stringify(DEFAULT_CHART_LAYOUT));
    saveSettings();
    renderChartLayoutControls();
    applyChartLayoutOrderAndVisibility();
    redrawAllCharts();
  });

  document.getElementById('btn-save-archive').addEventListener('click', handleSaveBellToArchive);
  document.getElementById('arch-search').addEventListener('input', renderArchiveGrid);
  document.getElementById('arch-filter-type').addEventListener('change', renderArchiveGrid);
  document.getElementById('arch-sort').addEventListener('change', renderArchiveGrid);
  document.getElementById('btn-export-csv').addEventListener('click', exportArchiveCSV);
  document.getElementById('btn-export-json').addEventListener('click', exportArchiveJSON);
  document.getElementById('input-import-json').addEventListener('change', importArchiveJSON);
  document.getElementById('btn-export-catalog').addEventListener('click', openCatalogPreviewModal);

  document.getElementById('btn-catalog-close').addEventListener('click', () => {
    document.getElementById('catalog-modal').classList.add('hidden');
  });
  document.getElementById('btn-catalog-print').addEventListener('click', async () => {
    if (archiveItems.length === 0) {
      showToast('Nessuna campana in archivio da stampare.', 'warn');
      return;
    }
    const htmlDoc = buildCatalogDocumentHTML();
    const isAndroidWebView = /Android/i.test(navigator.userAgent);

    if (!isAndroidWebView) {
      const printWin = window.open('', '_blank', 'width=900,height=700');
      if (printWin) {
        printWin.document.open();
        printWin.document.write(htmlDoc);
        printWin.document.close();
        setTimeout(() => {
          printWin.focus();
          printWin.print();
        }, 350);
        return;
      }
    }

    const printBox = document.getElementById('print-sheet-container');
    if (printBox) {
      printBox.innerHTML = htmlDoc.replace(/^[\s\S]*?<body[^>]*>/i, '').replace(/<\/body>[\s\S]*$/i, '');
    }
    try {
      window.print();
    } catch (_) {
      await exportTextFileUniversal(
        htmlDoc,
        `Catalogo_Stampa_PDF_${new Date().toISOString().slice(0, 10)}.html`,
        'text/html;charset=utf-8'
      );
    }
  });
  document.getElementById('btn-catalog-download').addEventListener('click', downloadCatalogHtmlFile);

  document.getElementById('cmp-select-a').addEventListener('change', () => {
    updateComparisonDetails();
    drawRadarChart();
    drawOverlayFftChart();
  });
  document.getElementById('cmp-select-b').addEventListener('change', () => {
    updateComparisonDetails();
    drawRadarChart();
    drawOverlayFftChart();
  });
  document.getElementById('btn-play-binaural').addEventListener('click', playBinauralComparison);
  document.getElementById('btn-play-set-chord').addEventListener('click', playSetChord);
  document.getElementById('btn-play-set-seq').addEventListener('click', playSetTherapeuticSequence);

  window.addEventListener('resize', () => {
    if (!document.getElementById('tab-charts').classList.contains('hidden')) redrawAllCharts();
    if (!document.getElementById('tab-compare').classList.contains('hidden')) {
      drawRadarChart();
      drawOverlayFftChart();
    }
  });
}

function selectActiveChartSource(source) {
  activeChartSource = source;
  syncChartSourceButtonsUI();
  const bundle = chartBundles[source];
  updateAllChartComments(bundle && bundle.result ? bundle.result : null);
  redrawAllCharts();
}

function syncChartSourceButtonsUI() {
  const btnP = document.getElementById('btn-chart-src-perc');
  const btnR = document.getElementById('btn-chart-src-rub');
  btnP.setAttribute('aria-pressed', activeChartSource === 'percussion' ? 'true' : 'false');
  btnR.setAttribute('aria-pressed', activeChartSource === 'rubbing' ? 'true' : 'false');

  const bP = chartBundles.percussion;
  const bR = chartBundles.rubbing;
  document.getElementById('badge-src-perc').textContent = bP ? `(${bP.result.modeScore}/100)` : '(--)';
  document.getElementById('badge-src-rub').textContent = bR ? `(${bR.result.modeScore}/100)` : '(--)';

  const curBundle = chartBundles[activeChartSource];
  const pill = document.getElementById('charts-active-source-pill');
  const bannerTxt = document.getElementById('charts-frozen-banner-text');
  if (curBundle && curBundle.result) {
    const labelType = activeChartSource === 'percussion' ? 'A. PERCUSSIONE' : 'B. SFREGAMENTO';
    pill.textContent = `❄ CONGELATO: ${labelType} • ${curBundle.result.f0Hz.toFixed(1)} Hz`;
    bannerTxt.textContent = `❄ Situazione ottimale congelata (${labelType} • ${curBundle.timestampStr}).`;
  } else {
    pill.textContent = 'IN ATTESA RILEVAZIONE';
    bannerTxt.textContent = `Nessuna rilevazione memorizzata per ${activeChartSource === 'percussion' ? 'A. Percussione' : 'B. Sfregamento'}.`;
  }
}

// ==================== WAKELOCK ====================
async function toggleWakeLock() {
  const dot = document.getElementById('wakelock-dot');
  const label = document.getElementById('wakelock-label');
  if (wakeLockSentinel) {
    try { await wakeLockSentinel.release(); } catch (_) {}
    wakeLockSentinel = null;
    dot.className = 'w-2 h-2 rounded-full bg-slate-500';
    label.textContent = 'Schermo: OFF';
    return;
  }
  if ('wakeLock' in navigator) {
    try {
      wakeLockSentinel = await navigator.wakeLock.request('screen');
      dot.className = 'w-2 h-2 rounded-full bg-emerald-400 animate-pulse';
      label.textContent = 'Schermo: ON';
      showToast('Schermo attivo bloccato per le misure.', 'success');
    } catch (_) {
      showToast('WakeLock non disponibile su questo dispositivo.', 'warn');
    }
  }
}

// ==================== AUDIO & ANDROID MICROPHONE ====================
async function ensureAudioContext() {
  if (!audioCtx) {
    const AudioContextClass = window.AudioContext || window.webkitAudioContext;
    audioCtx = new AudioContextClass();
  }
  if (audioCtx.state === 'suspended') {
    await audioCtx.resume();
  }
  return audioCtx;
}

async function toggleMicrophone() {
  if (isMicActive) {
    stopMicrophone(false);
    return;
  }
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    showToast('API Microfono non disponibile in questa WebView: verifica HTTPS/Capacitor o usa il Simulatore DSP.', 'error');
    return;
  }
  try {
    await ensureAudioContext();
    let stream = null;
    let lastError = null;
    for (const c of [
      { audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false, channelCount: 1 } },
      { audio: true }
    ]) {
      try {
        stream = await navigator.mediaDevices.getUserMedia(c);
        if (stream) break;
      } catch (err) {
        lastError = err;
      }
    }
    if (!stream) throw lastError || new Error('Permesso microfono negato');

    mediaStream = stream;
    micSource = audioCtx.createMediaStreamSource(mediaStream);
    hpFilter = audioCtx.createBiquadFilter();
    hpFilter.type = 'highpass';
    hpFilter.frequency.value = appSettings.minF0 <= 35 ? 22 : 42;
    hpFilter.Q.value = 0.707;

    analyserNode = audioCtx.createAnalyser();
    analyserNode.fftSize = 16384;
    analyserNode.smoothingTimeConstant = 0.15;

    micSource.connect(hpFilter);
    hpFilter.connect(analyserNode);

    isMicActive = true;
    document.getElementById('acquisition-confirmed-banner').classList.add('hidden');
    const btn = document.getElementById('btn-mic-toggle');
    btn.textContent = 'Disattiva Microfono';
    btn.classList.remove('bg-emerald-600', 'hover:bg-emerald-500');
    btn.classList.add('bg-rose-600', 'hover:bg-rose-500');
    document.getElementById('capture-status-pill').textContent = 'MIC ATTIVO • ATTESA SUONO';
    document.getElementById('capture-status-pill').className = 'px-2.5 py-1 rounded-full text-[11px] font-mono font-semibold bg-emerald-500/15 text-emerald-300 border border-emerald-500/40';

    startLiveMonitoringLoop();
  } catch (err) {
    const reason = err && err.name === 'NotAllowedError'
      ? 'Permesso microfono negato dalle impostazioni Android.'
      : 'Microfono non accessibile: verifica i permessi app o usa il Simulatore DSP.';
    showToast(reason, 'warn');
  }
}

function stopMicrophone(fromTimerCompletion = false) {
  if (liveRafId) {
    cancelAnimationFrame(liveRafId);
    liveRafId = null;
  }
  if (mediaStream) {
    mediaStream.getTracks().forEach(t => t.stop());
    mediaStream = null;
  }
  if (micSource) {
    try { micSource.disconnect(); } catch (_) {}
    micSource = null;
  }
  analyserNode = null;
  isMicActive = false;
  isCapturing = false;

  document.getElementById('live-db-bar').style.width = '2%';
  document.getElementById('live-db-label').textContent = '-90.0 dBFS';

  const btn = document.getElementById('btn-mic-toggle');
  btn.textContent = 'Attiva Microfono';
  btn.classList.remove('bg-rose-600', 'hover:bg-rose-500');
  btn.classList.add('bg-emerald-600', 'hover:bg-emerald-500');

  if (fromTimerCompletion) {
    document.getElementById('capture-status-pill').textContent = 'FINE TEMPO • MIC DISATTIVATO';
    document.getElementById('capture-status-pill').className = 'px-2.5 py-1 rounded-full text-[11px] font-mono font-bold bg-emerald-500/20 text-emerald-300 border border-emerald-500/45';
  } else {
    document.getElementById('capture-status-pill').textContent = 'MIC SPENTO';
    document.getElementById('capture-status-pill').className = 'px-2.5 py-1 rounded-full text-[11px] font-mono font-semibold bg-slate-800 text-slate-300 border border-slate-700';
    updateTimerIdleLabel();
  }
}

function resetCaptureSession() {
  if (isMicActive) stopMicrophone(false);
  isCapturing = false;
  captureFrames = [];
  captureWaveTail = null;
  optimalWaveSnapshot = null;
  optimalWavePeakRms = -Infinity;
  waterfallHistory = [];
  chartBundles = { percussion: null, rubbing: null };
  activeChartSource = 'percussion';
  editingBellId = null;
  selectedFftPeakFreq = null;
  document.getElementById('acquisition-confirmed-banner').classList.add('hidden');
  currentMeasurement = { percussion: null, rubbing: null, activeResult: null, combinedScore: null };
  updateWizardUI();
  updateTimerIdleLabel();
  syncChartSourceButtonsUI();
  updateAllChartComments(null);
  redrawAllCharts();
  showToast('Sessione azzerata: pronti per una nuova campana.', 'info');
}

function startAcquisitionWindow() {
  isCapturing = true;
  captureStartTime = performance.now();
  captureFrames = [];
  captureWaveTail = null;
  optimalWaveSnapshot = null;
  optimalWavePeakRms = -Infinity;
  waterfallHistory = [];
  captureDurationTarget = appSettings.duration === 'auto' ? Infinity : Number(appSettings.duration);
  document.getElementById('acquisition-confirmed-banner').classList.add('hidden');

  const pill = document.getElementById('capture-status-pill');
  pill.textContent = 'ACQUISIZIONE IN CORSO...';
  pill.className = 'px-2.5 py-1 rounded-full text-[11px] font-mono font-bold bg-amber-500/20 text-amber-300 border border-amber-500/50 animate-pulse';
}

function startLiveMonitoringLoop() {
  if (!analyserNode) return;
  const fftSize = analyserNode.fftSize;
  const freqBins = analyserNode.frequencyBinCount;
  const timeDomain = new Float32Array(fftSize);
  const freqDomain = new Float32Array(freqBins);
  const sampleRate = audioCtx.sampleRate;
  let lastFramePushTime = 0;
  let silenceFrames = 0;

  const tick = now => {
    if (!isMicActive || !analyserNode) return;
    analyserNode.getFloatTimeDomainData(timeDomain);
    analyserNode.getFloatFrequencyData(freqDomain);

    let sumSq = 0;
    let peakAbs = 0;
    for (let i = 0; i < timeDomain.length; i++) {
      const v = timeDomain[i];
      sumSq += v * v;
      if (Math.abs(v) > peakAbs) peakAbs = Math.abs(v);
    }
    const rms = Math.sqrt(sumSq / timeDomain.length);
    const rmsDb = 20 * Math.log10(Math.max(rms, 1e-6));
    const peakDb = 20 * Math.log10(Math.max(peakAbs, 1e-6));
    const crestDb = Math.max(0, peakDb - rmsDb);

    const pct = Math.max(2, Math.min(100, ((rmsDb + 85) / 85) * 100));
    document.getElementById('live-db-bar').style.width = `${pct.toFixed(1)}%`;
    document.getElementById('live-db-label').textContent = `${rmsDb.toFixed(1)} dBFS`;
    document.getElementById('strike-crest-label').textContent = `Crest: ${crestDb.toFixed(1)} dB`;

    if (isLiveChartsEnabled) {
      drawLiveRealtimeCharts(timeDomain, freqDomain, sampleRate, fftSize);
    }

    if (!isCapturing && rmsDb > appSettings.triggerDb) {
      startAcquisitionWindow();
      lastFramePushTime = 0;
      silenceFrames = 0;
      const splBadge = document.getElementById('strike-spl-status');
      if (peakDb >= -16 && peakDb <= -3.5) {
        splBadge.textContent = `Colpo ottimale (${peakDb.toFixed(1)} dBFS) • ${appSettings.mallet}`;
        splBadge.className = 'text-emerald-400 font-semibold';
      } else if (peakDb > -3.5) {
        splBadge.textContent = `Attacco molto forte (${peakDb.toFixed(1)} dBFS) — rischio saturazione`;
        splBadge.className = 'text-amber-400 font-semibold';
      } else {
        splBadge.textContent = `Attacco leggero (${peakDb.toFixed(1)} dBFS) • ${appSettings.mallet}`;
        splBadge.className = 'text-slate-400';
      }
    }

    if (isCapturing) {
      const elapsedSec = (now - captureStartTime) / 1000;
      if (elapsedSec >= 0.22 && elapsedSec <= 3.0 && rmsDb > optimalWavePeakRms && peakAbs < 0.96) {
        optimalWavePeakRms = rmsDb;
        optimalWaveSnapshot = Float32Array.from(timeDomain);
      }
      if (!optimalWaveSnapshot) optimalWaveSnapshot = Float32Array.from(timeDomain);

      if (Number.isFinite(captureDurationTarget)) {
        const rem = Math.max(0, captureDurationTarget - elapsedSec);
        const prog = Math.min(100, (elapsedSec / captureDurationTarget) * 100);
        document.getElementById('timer-display').textContent = `${elapsedSec.toFixed(1)} s`;
        document.getElementById('timer-sublabel').textContent = `Rimasti: ${rem.toFixed(1)} s / ${captureDurationTarget} s`;
        document.getElementById('timer-progress-bar').style.width = `${prog.toFixed(1)}%`;
        document.getElementById('timer-pct-label').textContent = `${Math.round(prog)}%`;
      } else {
        document.getElementById('timer-display').textContent = `${elapsedSec.toFixed(1)} s`;
        document.getElementById('timer-sublabel').textContent = 'Auto-Suono attivo (stop auto al decadimento)';
        document.getElementById('timer-progress-bar').style.width = `${Math.min(100, elapsedSec * 4)}%`;
        document.getElementById('timer-pct-label').textContent = 'AUTO';
      }

      if (now - lastFramePushTime >= 38) {
        lastFramePushTime = now;
        const frame = extractSpectralFrame(freqDomain, sampleRate, fftSize, elapsedSec, rmsDb);
        captureFrames.push(frame);
        waterfallHistory.push(frame.spectrumSlice);
        if (waterfallHistory.length > 140) waterfallHistory.shift();

        if (!Number.isFinite(captureDurationTarget) && elapsedSec > 2.4) {
          if (rmsDb < appSettings.triggerDb - 14) silenceFrames++;
          else silenceFrames = 0;
          if (silenceFrames >= 14 || elapsedSec >= 120) {
            finalizeAcquisitionWindow();
            return;
          }
        }
      }

      if (Number.isFinite(captureDurationTarget) && elapsedSec >= captureDurationTarget) {
        finalizeAcquisitionWindow();
        return;
      }
    }

    liveRafId = requestAnimationFrame(tick);
  };

  liveRafId = requestAnimationFrame(tick);
}

function resolveTargetModeForNewCapture() {
  if (currentMode === 'percussion') return 'percussion';
  if (currentMode === 'rubbing') return 'rubbing';
  if (!currentMeasurement.percussion || (currentMeasurement.percussion && currentMeasurement.rubbing)) {
    return 'percussion';
  }
  return 'rubbing';
}

function finalizeAcquisitionWindow() {
  isCapturing = false;
  stopMicrophone(true);

  if (captureFrames.length < 10) {
    showToast('Durata troppo breve per una regressione affidabile. Microfono disattivato.', 'warn');
    return;
  }

  const targetMode = resolveTargetModeForNewCapture();
  const result = analyzeCapturedFrames(captureFrames, targetMode);
  const frozenWave = optimalWaveSnapshot ? Float32Array.from(optimalWaveSnapshot) : new Float32Array(2048);
  const frozenWaterfall = waterfallHistory.map(row => Float32Array.from(row));
  const frozenFrames = [...captureFrames];

  applyMeasurementResult(result, frozenWave, frozenWaterfall, frozenFrames);

  const banner = document.getElementById('acquisition-confirmed-banner');
  const bannerText = document.getElementById('acquisition-confirmed-text');
  const labelMode = targetMode === 'percussion' ? 'Percussione' : 'Sfregamento';
  bannerText.textContent = `✓ ${labelMode} acquisita e congelata (${captureFrames.length} frame • FFT 16384) • Microfono disattivato`;
  banner.classList.remove('hidden');
}

function applyMeasurementResult(result, frozenWave = null, frozenWaterfall = null, frozenFrames = null) {
  const modeKey = result.mode === 'rubbing' ? 'rubbing' : 'percussion';

  if (currentMode === 'combined' && modeKey === 'percussion' && currentMeasurement.percussion && currentMeasurement.rubbing) {
    currentMeasurement.rubbing = null;
    chartBundles.rubbing = null;
  }

  currentMeasurement[modeKey] = result;
  currentMeasurement.activeResult = result;
  currentMeasurement.combinedScore = computeCombinedEvaluation(currentMeasurement.percussion, currentMeasurement.rubbing);

  const prevBundle = chartBundles[modeKey];
  chartBundles[modeKey] = {
    mode: modeKey,
    result,
    frames: frozenFrames || (prevBundle ? prevBundle.frames : captureFrames),
    wave: frozenWave || (prevBundle ? prevBundle.wave : (optimalWaveSnapshot || captureWaveTail)),
    waterfall: frozenWaterfall || (prevBundle ? prevBundle.waterfall : waterfallHistory),
    timestampStr: new Date().toLocaleTimeString('it-IT', { hour: '2-digit', minute: '2-digit', second: '2-digit' })
  };

  activeChartSource = modeKey;
  syncChartSourceButtonsUI();
  updateWizardUI();
  updateDashboardUI(result);
  updateAllChartComments(result);
  redrawAllCharts();

  if (currentMode === 'combined' && currentMeasurement.percussion && !currentMeasurement.rubbing) {
    showToast('Step 1 (Percussione) salvato e congelato! Ora rileva lo Step 2 (Sfregamento).', 'success');
  } else if (!result.isSilentBoot) {
    const lbl = modeKey === 'percussion' ? 'Percussione' : 'Sfregamento';
    showToast(`${lbl} aggiornata (${result.f0Hz.toFixed(1)} Hz • Voto ${result.modeScore}/100).`, 'success');
  }
}

function updateWizardUI() {
  const s1 = document.getElementById('wiz-step-1');
  const s2 = document.getElementById('wiz-step-2');
  const lbl = document.getElementById('wizard-progress-label');
  const comb = currentMeasurement.combinedScore;

  document.getElementById('wiz-step-1-score').textContent = comb && comb.vPerc !== null ? `${comb.vPerc}/100` : '--';
  document.getElementById('wiz-step-2-score').textContent = comb && comb.vRub !== null ? `${comb.vRub}/100` : '--';

  if (currentMeasurement.percussion && currentMeasurement.rubbing) {
    lbl.textContent = 'Completo (2/2) • Prossimo test sovrascrive';
    s1.className = 'p-2 rounded-xl border border-emerald-500/50 bg-emerald-500/10 text-emerald-200 flex items-center justify-between';
    s2.className = 'p-2 rounded-xl border border-emerald-500/50 bg-emerald-500/10 text-emerald-200 flex items-center justify-between';
  } else if (currentMeasurement.percussion) {
    lbl.textContent = 'Step 2/2 (Attesa Sfregamento)';
    s1.className = 'p-2 rounded-xl border border-emerald-500/50 bg-emerald-500/10 text-emerald-200 flex items-center justify-between';
    s2.className = 'p-2 rounded-xl border border-amber-500/50 bg-amber-500/10 text-amber-200 flex items-center justify-between';
  } else {
    lbl.textContent = 'Step 1/2 (Attesa Percussione)';
    s1.className = 'p-2 rounded-xl border border-amber-500/50 bg-amber-500/10 text-amber-200 flex items-center justify-between';
    s2.className = 'p-2 rounded-xl border border-slate-800 bg-slate-900 text-slate-400 flex items-center justify-between';
  }
}

// ==================== DSP SIMULATOR ====================
async function runDspSimulation(silentInit = false) {
  if (isMicActive) stopMicrophone(false);
  const presetEl = document.getElementById('sim-preset');
  const presetKey = silentInit ? 'jambati174' : (presetEl ? presetEl.value : 'jambati174');
  const presets = {
    jambati96: { name: 'Jambati Madre Sub 96 Hz', mode: 'percussion', f0: 96.4, beatHz: 1.15, f1Ratio: 2.78, f2Ratio: 5.26, t20_f0: 54.0, t20_f1: 14.0, driftAmp: 0.00012 },
    jambati174: { name: 'Jambati Cuore 174 Hz', mode: 'percussion', f0: 174.2, beatHz: 1.65, f1Ratio: 2.76, f2Ratio: 5.18, t20_f0: 31.0, t20_f1: 9.8, driftAmp: 0.00022 },
    thadobati256: { name: 'Thadobati 256 Hz', mode: 'percussion', f0: 256.0, beatHz: 1.95, f1Ratio: 2.78, f2Ratio: 5.31, t20_f0: 17.5, t20_f1: 6.4, driftAmp: 0.00035 },
    manipuri528: { name: 'Manipuri 528 Hz (Coda Rapida)', mode: 'percussion', f0: 528.0, beatHz: 2.35, f1Ratio: 2.00, f2Ratio: 4.02, t20_f0: 7.8, t20_f1: 3.4, driftAmp: 0.00055 },
    rubbing220: { name: 'Sfregamento + Rilascio 220 Hz', mode: 'rubbing', f0: 220.0, beatHz: 0.95, f1Ratio: 2.77, f2Ratio: 5.22, t20_f0: 23.0, t20_f1: 7.4, driftAmp: 0.00025 }
  };

  const p = presets[presetKey] || presets.jambati174;
  const simDurationSec = silentInit
    ? 14
    : (appSettings.duration === 'auto'
        ? Math.min(24, Math.max(10, Math.round(p.t20_f0 * 0.6)))
        : Math.min(120, Math.max(8, Number(appSettings.duration))));

  if (!silentInit) {
    try {
      await ensureAudioContext();
      const now = audioCtx.currentTime;
      const master = audioCtx.createGain();
      master.gain.setValueAtTime(0.001, now);
      master.gain.exponentialRampToValueAtTime(0.18, now + 0.04);
      master.gain.exponentialRampToValueAtTime(0.0008, now + 3.0);
      master.connect(audioCtx.destination);

      [p.f0 - p.beatHz / 2, p.f0 + p.beatHz / 2, p.f0 * p.f1Ratio].forEach((f, idx) => {
        const osc = audioCtx.createOscillator();
        const g = audioCtx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(f, now);
        g.gain.setValueAtTime(idx < 2 ? 0.45 : 0.16, now);
        if (idx === 2) g.gain.exponentialRampToValueAtTime(0.001, now + 1.3);
        osc.connect(g);
        g.connect(master);
        osc.start(now);
        osc.stop(now + 3.05);
      });
    } catch (_) {}
  }

  const sampleRate = 48000;
  const fftSize = 16384;
  const binWidth = sampleRate / fftSize;
  const numBins = Math.min(fftSize / 2, Math.ceil(6500 / binWidth));
  const dt = 0.04;
  const totalFrames = Math.floor(simDurationSec / dt);
  const frames = [];
  const simWaterfall = [];

  const f1 = p.f0 * p.f1Ratio;
  const f2 = p.f0 * p.f2Ratio;
  const decayRateF0 = 20 / p.t20_f0;
  const decayRateF1 = 20 / p.t20_f1;
  const releaseTime = p.mode === 'rubbing' ? simDurationSec * 0.42 : 0;

  for (let i = 0; i < totalFrames; i++) {
    const t = i * dt;
    const spec = new Float32Array(numBins).fill(-92);

    let envF0Db = -6;
    let envF1Db = -13;
    if (p.mode === 'rubbing' && t < releaseTime) {
      const buildup = 1 - Math.exp(-t / 0.45);
      envF0Db = -18 + 12 * buildup + 0.5 * Math.sin(2 * Math.PI * 0.4 * t);
      envF1Db = -28 + 10 * buildup;
    } else {
      const dtDecay = Math.max(0, t - releaseTime);
      const wahMod = 2.6 * Math.cos(2 * Math.PI * p.beatHz * dtDecay);
      envF0Db = -6 - decayRateF0 * dtDecay + wahMod;
      envF1Db = (p.mode === 'rubbing' ? -18 : -13) - decayRateF1 * dtDecay;
    }

    const instF0 = p.f0 * (1 + p.driftAmp * Math.exp(-t / 0.4) * Math.cos(2 * Math.PI * 0.7 * t));
    paintGaussianPeak(spec, instF0 - p.beatHz * 0.5, envF0Db - 2.2, binWidth, 1.25);
    paintGaussianPeak(spec, instF0 + p.beatHz * 0.5, envF0Db - 3.6, binWidth, 1.25);
    paintGaussianPeak(spec, f1, envF1Db, binWidth, 1.45);
    paintGaussianPeak(spec, f2, envF1Db - 11 - 1.4 * t, binWidth, 1.65);

    for (let b = 0; b < numBins; b++) {
      spec[b] += (Math.random() - 0.5) * 1.4;
    }

    const slice = buildDownsampledSpectrumSlice(spec, sampleRate, fftSize);
    simWaterfall.push(slice);
    if (simWaterfall.length > 140) simWaterfall.shift();

    frames.push({
      t,
      rmsDb: Math.max(-88, envF0Db - 3),
      spectrum: spec,
      spectrumSlice: slice,
      sampleRate,
      fftSize
    });
  }

  const wave = new Float32Array(8192);
  for (let n = 0; n < wave.length; n++) {
    const tn = n / sampleRate;
    const beatEnv = 0.82 + 0.18 * Math.cos(2 * Math.PI * p.beatHz * tn);
    wave[n] = beatEnv * (
      0.62 * Math.sin(2 * Math.PI * p.f0 * tn) +
      0.18 * Math.sin(2 * Math.PI * f1 * tn + 0.4) +
      0.06 * Math.sin(2 * Math.PI * f2 * tn + 1.1)
    );
  }
  captureWaveTail = wave;
  optimalWaveSnapshot = wave;
  captureFrames = frames;
  waterfallHistory = simWaterfall;

  document.getElementById('timer-display').textContent = `${simDurationSec.toFixed(1)} s`;
  document.getElementById('timer-sublabel').textContent = `Simulazione: ${p.name}`;
  document.getElementById('timer-progress-bar').style.width = '100%';
  document.getElementById('timer-pct-label').textContent = '100%';
  document.getElementById('strike-spl-status').textContent = `Colpo simulato (-6.0 dBFS) • ${appSettings.mallet}`;

  const targetMode = (!silentInit && currentMode === 'combined') ? resolveTargetModeForNewCapture() : p.mode;
  const result = analyzeCapturedFrames(frames, targetMode);
  result.isSilentBoot = Boolean(silentInit);
  applyMeasurementResult(result, wave, simWaterfall, frames);
}

function paintGaussianPeak(spec, freqHz, peakDb, binWidth, sigmaBins) {
  const center = freqHz / binWidth;
  const start = Math.max(1, Math.floor(center - 6 * sigmaBins));
  const end = Math.min(spec.length - 1, Math.ceil(center + 6 * sigmaBins));
  for (let b = start; b <= end; b++) {
    const dist = (b - center) / sigmaBins;
    const val = peakDb - 4.3429 * dist * dist;
    if (val > spec[b]) spec[b] = val;
  }
}

async function playReferenceF0Tone() {
  const res = currentMeasurement.activeResult;
  const freq = res ? res.f0Hz : 256;
  try {
    await ensureAudioContext();
    const now = audioCtx.currentTime;
    const osc = audioCtx.createOscillator();
    const gain = audioCtx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(freq, now);
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.exponentialRampToValueAtTime(0.22, now + 0.05);
    gain.gain.exponentialRampToValueAtTime(0.0005, now + 2.4);
    osc.connect(gain);
    gain.connect(audioCtx.destination);
    osc.start(now);
    osc.stop(now + 2.45);
    showToast(`Ascolto fondamentale f0: ${freq.toFixed(2)} Hz`, 'info');
  } catch (_) {}
}

// ==================== SPECTRAL & SCHROEDER DSP ====================
function buildDownsampledSpectrumSlice(spectrum, sampleRate, fftSize) {
  const maxHz = Math.max(1000, appSettings.fftRange);
  const binWidth = sampleRate / fftSize;
  const maxBin = Math.min(spectrum.length - 1, Math.ceil(maxHz / binWidth));
  const cols = 180;
  const slice = new Float32Array(cols);
  for (let c = 0; c < cols; c++) {
    const b0 = Math.floor((c / cols) * maxBin);
    const b1 = Math.max(b0 + 1, Math.floor(((c + 1) / cols) * maxBin));
    let maxVal = -100;
    for (let b = b0; b < b1; b++) {
      if (spectrum[b] > maxVal) maxVal = spectrum[b];
    }
    slice[c] = maxVal;
  }
  return slice;
}

function applyMicCompensationDb(freqHz) {
  if (appSettings.micProfile !== 'mems') return 0;
  if (freqHz < 70) return 6.5;
  if (freqHz < 120) return 3.8;
  if (freqHz < 180) return 1.5;
  return 0;
}

function extractSpectralFrame(freqDomain, sampleRate, fftSize, t, rmsDb) {
  const binWidth = sampleRate / fftSize;
  const maxBins = Math.min(freqDomain.length, Math.ceil(6500 / binWidth));
  const compensated = new Float32Array(maxBins);
  for (let i = 0; i < maxBins; i++) {
    compensated[i] = freqDomain[i] + applyMicCompensationDb(i * binWidth);
  }
  return {
    t,
    rmsDb,
    spectrum: compensated,
    spectrumSlice: buildDownsampledSpectrumSlice(compensated, sampleRate, fftSize),
    sampleRate,
    fftSize
  };
}

function interpolateSubBin(spectrum, binIndex, binWidth) {
  if (binIndex <= 1 || binIndex >= spectrum.length - 2) {
    return { freq: binIndex * binWidth, db: spectrum[binIndex] };
  }
  const alpha = spectrum[binIndex - 1];
  const beta = spectrum[binIndex];
  const gamma = spectrum[binIndex + 1];
  const denom = alpha - 2 * beta + gamma;
  const delta = Math.abs(denom) > 1e-9 ? 0.5 * (alpha - gamma) / denom : 0;
  const clampedDelta = Math.max(-0.5, Math.min(0.5, delta));
  return {
    freq: (binIndex + clampedDelta) * binWidth,
    db: beta - 0.25 * (alpha - gamma) * clampedDelta
  };
}

function detectModalPeaks(avgSpectrum, sampleRate, fftSize) {
  const binWidth = sampleRate / fftSize;
  const minBin = Math.max(2, Math.floor(appSettings.minF0 / binWidth));
  const maxBin = Math.min(avgSpectrum.length - 3, Math.ceil(6000 / binWidth));

  const sorted = Array.from(avgSpectrum.slice(minBin, maxBin)).sort((a, b) => a - b);
  const noiseFloorDb = sorted[Math.floor(sorted.length * 0.45)] || -85;

  const candidates = [];
  for (let b = minBin + 1; b < maxBin - 1; b++) {
    const v = avgSpectrum[b];
    if (v > noiseFloorDb + 8.5 && v >= avgSpectrum[b - 1] && v >= avgSpectrum[b + 1]) {
      const guardBins = Math.max(2, Math.round(14 / binWidth));
      let isLocalMax = true;
      for (let g = Math.max(minBin, b - guardBins); g <= Math.min(maxBin, b + guardBins); g++) {
        if (avgSpectrum[g] > v) { isLocalMax = false; break; }
      }
      if (isLocalMax) {
        const interp = interpolateSubBin(avgSpectrum, b, binWidth);
        candidates.push({ bin: b, freq: interp.freq, db: interp.db, prominence: interp.db - noiseFloorDb });
      }
    }
  }

  candidates.sort((a, b) => b.db - a.db);
  const topPeaks = candidates.slice(0, 12).sort((a, b) => a.freq - b.freq);
  return { peaks: topPeaks, noiseFloorDb };
}

function analyzeCapturedFrames(frames, mode, manualF0 = null, manualF1 = null) {
  const sampleRate = frames[0].sampleRate || 48000;
  const fftSize = frames[0].fftSize || 8192;
  const binWidth = sampleRate / fftSize;

  const stableFrames = frames.filter(f => f.t >= 0.14);
  const analysisSet = stableFrames.length >= 8 ? stableFrames : frames;

  const weightEndTime = Math.min(analysisSet[analysisSet.length - 1].t, 3.6);
  const avgSpec = new Float32Array(analysisSet[0].spectrum.length).fill(0);
  let count = 0;
  for (const f of analysisSet) {
    if (f.t <= weightEndTime || count < 10) {
      for (let b = 0; b < avgSpec.length; b++) {
        avgSpec[b] += Math.pow(10, f.spectrum[b] / 10);
      }
      count++;
    }
  }
  for (let b = 0; b < avgSpec.length; b++) {
    avgSpec[b] = 10 * Math.log10(Math.max(avgSpec[b] / Math.max(1, count), 1e-11));
  }

  const { peaks, noiseFloorDb } = detectModalPeaks(avgSpec, sampleRate, fftSize);

  let f0Peak = manualF0 ? (peaks.find(p => Math.abs(p.freq - manualF0) < 3) || { freq: manualF0, db: -10 }) : null;
  if (!f0Peak) {
    if (peaks.length > 0) {
      const maxDb = Math.max(...peaks.map(p => p.db));
      f0Peak = peaks.find(p => p.db >= maxDb - 18 && p.freq >= appSettings.minF0) || peaks[0];
    } else {
      f0Peak = { freq: 220, db: -30 };
    }
  }

  let f1Peak = manualF1 ? (peaks.find(p => Math.abs(p.freq - manualF1) < 5) || { freq: manualF1, db: -18 }) : null;
  if (!f1Peak) {
    const overtones = peaks.filter(p => p.freq > f0Peak.freq * 1.45);
    if (overtones.length > 0) {
      overtones.sort((a, b) => b.db - a.db);
      f1Peak = overtones[0];
    } else {
      f1Peak = { freq: f0Peak.freq * 2.78, db: f0Peak.db - 18 };
    }
  }

  const f0Hz = f0Peak.freq;
  const f1Hz = f1Peak.freq;
  const f1Ratio = f1Hz / Math.max(1, f0Hz);

  const f0CenterBin = Math.round(f0Hz / binWidth);
  const f1CenterBin = Math.round(f1Hz / binWidth);
  const bandRadiusBins = Math.max(2, Math.round(8 / binWidth));

  const trackedFrames = frames.map(f => {
    let powF0 = 0, maxBin = f0CenterBin, maxBinVal = -120;
    for (let b = Math.max(1, f0CenterBin - bandRadiusBins); b <= Math.min(f.spectrum.length - 2, f0CenterBin + bandRadiusBins); b++) {
      powF0 += Math.pow(10, f.spectrum[b] / 10);
      if (f.spectrum[b] > maxBinVal) { maxBinVal = f.spectrum[b]; maxBin = b; }
    }
    const f0Db = 10 * Math.log10(Math.max(powF0, 1e-11));
    const inst = interpolateSubBin(f.spectrum, maxBin, binWidth).freq;

    let powF1 = 0;
    for (let b = Math.max(1, f1CenterBin - bandRadiusBins); b <= Math.min(f.spectrum.length - 2, f1CenterBin + bandRadiusBins); b++) {
      powF1 += Math.pow(10, f.spectrum[b] / 10);
    }
    const f1Db = 10 * Math.log10(Math.max(powF1, 1e-11));

    return { t: f.t, f0Db, f1Db, instF0Hz: inst };
  });

  let analysisStartIndex = trackedFrames.findIndex(fr => fr.t >= 0.14);
  if (analysisStartIndex < 0) analysisStartIndex = 0;
  let releaseTime = 0;

  if (mode === 'rubbing') {
    let peakIdx = analysisStartIndex;
    for (let i = analysisStartIndex; i < trackedFrames.length; i++) {
      if (trackedFrames[i].f0Db > trackedFrames[peakIdx].f0Db) peakIdx = i;
    }
    for (let i = peakIdx; i < trackedFrames.length - 5; i++) {
      if (trackedFrames[i + 4].f0Db < trackedFrames[i].f0Db - 2.2) {
        analysisStartIndex = i;
        releaseTime = trackedFrames[i].t;
        break;
      }
    }
  }

  const decaySeries = trackedFrames.slice(analysisStartIndex);
  const upperEnvF0 = computeUpperPeakEnvelope(decaySeries.map(d => ({ t: d.t, db: d.f0Db })));
  const upperEnvF1 = computeUpperPeakEnvelope(decaySeries.map(d => ({ t: d.t, db: d.f1Db })));

  const schroederF0 = computeSchroederEnergyDecay(upperEnvF0, noiseFloorDb);
  const schroederF1 = computeSchroederEnergyDecay(upperEnvF1, noiseFloorDb);

  const teff_f0 = schroederF0.teff;
  const t20_f0 = schroederF0.t20;
  const teff_f1 = schroederF1.teff;
  const decayRateDbSec = 20 / Math.max(0.25, teff_f0);
  const qFactor = Math.round(0.681 * f0Hz * teff_f0);
  const tailPurityRatio = teff_f0 / Math.max(0.35, teff_f1);

  const sustainBreakdown = computeStrictSustainScore(f0Hz, teff_f0, qFactor, tailPurityRatio);
  const sustainScore = sustainBreakdown.total;

  const activeSignalFrames = decaySeries.filter(d => d.f0Db > noiseFloorDb + 8);
  const validPitchFrames = activeSignalFrames.length >= 6 ? activeSignalFrames : decaySeries;
  const centsSeries = validPitchFrames.map(d => 1200 * Math.log2(Math.max(10, d.instF0Hz) / f0Hz));
  const meanCents = centsSeries.reduce((a, b) => a + b, 0) / Math.max(1, centsSeries.length);
  const varianceCents = centsSeries.reduce((acc, c) => acc + Math.pow(c - meanCents, 2), 0) / Math.max(1, centsSeries.length);
  const sigmaCents = Math.sqrt(varianceCents);

  const dftResult = computeDftWahWahSpectrum(decaySeries, schroederF0.slope, schroederF0.intercept, noiseFloorDb);
  const beatHz = dftResult.beatHz;
  const beatDepthDb = dftResult.depthDb;
  const r2 = schroederF0.r2;

  const driftScore = clamp(100 - Math.max(0, sigmaCents - 0.35) * 24.0, 5, 100);
  const r2Score = clamp(Math.pow(clamp((r2 - 0.78) / 0.21, 0, 1), 1.45) * 100, 10, 100);

  let beatQualityScore = 76;
  if (beatHz === 0 || beatDepthDb < 1.0) beatQualityScore = 80;
  else if (beatHz >= 0.55 && beatHz <= 2.10) beatQualityScore = clamp(86 + Math.min(10, beatDepthDb * 1.4), 70, 96);
  else if (beatHz <= 3.20) beatQualityScore = 72;
  else beatQualityScore = clamp(68 - (beatHz - 3.20) * 14, 15, 68);

  const antiChatterScore = computeStrictAntiChatterScore(avgSpec, f0Hz, binWidth, noiseFloorDb);
  const stabilityScore = Math.round(0.38 * driftScore + 0.27 * beatQualityScore + 0.20 * r2Score + 0.15 * antiChatterScore);

  const idealRatios = [2.00, 2.78, 5.25];
  const closestErr = Math.min(...idealRatios.map(r => Math.abs(f1Ratio - r) / r));
  const consonanceScore = clamp(100 - closestErr * 460, 15, 100);
  const partialCount = peaks.length;
  const densityScore = partialCount >= 3 && partialCount <= 5 ? 92 : (partialCount === 2 || partialCount === 6 ? 76 : 56);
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
    f0DominanceDb, centroidRatio, snrDb, noiseFloorDb, releaseTime, peaks, avgSpectrum: avgSpec,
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

// ==================== CHART COMMENTS & CALIBRATION ====================
function updateAllChartComments(res) {
  const ids = ['fft', 'wave', 'decay', 'doublet', 'waterfall', 'stab'];
  if (!res) {
    ids.forEach(id => {
      const badge = document.getElementById(`badge-score-${id}`);
      const content = document.getElementById(`content-comment-${id}`);
      if (badge) badge.textContent = 'In attesa';
      if (content) content.textContent = 'Esegui una misura o avvia il Simulatore DSP per generare il commento tecnico.';
    });
    return;
  }

  const analyses = buildPerChartProfessionalAnalyses(res);
  const modeTag = res.mode === 'rubbing' ? 'SFREGAMENTO' : 'PERCUSSIONE';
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

// ==================== UI HELPERS ====================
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

function updateDashboardUI(res) {
  const comb = currentMeasurement.combinedScore || computeCombinedEvaluation(currentMeasurement.percussion, currentMeasurement.rubbing);
  const sb = res.sustainBreakdown;

  document.getElementById('snap-score-perc').textContent = comb.vPerc !== null ? `${comb.vPerc}/100` : '--';
  document.getElementById('snap-score-rub').textContent = comb.vRub !== null ? `${comb.vRub}/100` : '--';
  document.getElementById('snap-score-comb').textContent = `${comb.finalScore}/100`;
  document.getElementById('snap-bonus-tag').textContent = comb.isCombined ? `Bonus: +${comb.dominanceBonus.toFixed(1)} pt` : '50/50 + Bonus';

  const note0 = freqToNoteInfo(res.f0Hz);
  document.getElementById('snap-f0-hz').textContent = `${res.f0Hz.toFixed(2)} Hz`;
  document.getElementById('snap-f0-note').textContent = `${note0.full} (La4=${appSettings.a4})`;
  document.getElementById('snap-f1-hz').textContent = `${res.f1Hz.toFixed(1)} Hz`;
  document.getElementById('snap-f1-ratio').textContent = `Rapporto: ${res.f1Ratio.toFixed(2)}×`;
  document.getElementById('snap-q-factor').textContent = `Q ${res.qFactor}`;
  document.getElementById('snap-t20-rate').textContent = `Teff: ${res.teff_f0.toFixed(1)}s (Rif ${sb.teffRef}s)`;
  document.getElementById('snap-beat-hz').textContent = res.beatHz > 0 ? `${res.beatHz.toFixed(2)} Hz` : 'Pura (0 Hz)';
  document.getElementById('snap-beat-desc').textContent = `σ=${res.sigmaCents.toFixed(2)}c • R²=${res.r2.toFixed(3)}`;
  document.getElementById('snap-harm-score').textContent = `${res.harmonicsScore} / 100`;
  document.getElementById('snap-harm-desc').textContent = `Parziali: ${res.peaks.length} • f1/f0 ${res.f1Ratio.toFixed(2)}×`;
  document.getElementById('snap-depth-score').textContent = `${res.depthScore} / 100`;
  document.getElementById('snap-depth-desc').textContent = `Dom f0: ${res.f0DominanceDb >= 0 ? '+' : ''}${res.f0DominanceDb.toFixed(1)} dB`;

  setBar('sustain', res.sustainScore, sb.formulaSummary);
  setBar('stability', res.stabilityScore, `Deriva σ=${res.sigmaCents.toFixed(2)}c • R²=${res.r2.toFixed(3)} • Beat DFT ${res.beatHz.toFixed(2)} Hz`);
  setBar('harmonics', res.harmonicsScore, `f1/f0 = ${res.f1Ratio.toFixed(2)}× • ${res.peaks.length} parziali • SNR ${res.snrDb.toFixed(1)} dB`);
  setBar('depth', res.depthScore, `Dominanza f0: ${res.f0DominanceDb >= 0 ? '+' : ''}${res.f0DominanceDb.toFixed(1)} dB • Centroide: ${res.centroidRatio.toFixed(2)}× f0`);
  setBar('perc', comb.vPerc ?? 0, comb.vPerc !== null ? 'Valutazione colpo ponderata.' : 'Esegui un rilievo in Percussione.');
  setBar('rub', comb.vRub ?? 0, comb.vRub !== null ? 'Valutazione canto continuo + tenuta.' : 'Esegui un rilievo in Sfregamento.');

  document.getElementById('det-t20-f0').textContent = `${res.teff_f0.toFixed(1)}s / ${res.t20_f0.toFixed(1)}s`;
  document.getElementById('det-t20-f1').textContent = `${res.teff_f1.toFixed(1)} s`;
  document.getElementById('det-tail-ratio').textContent = `${res.tailPurityRatio.toFixed(2)}×`;
  document.getElementById('det-decay-rate').textContent = `${res.decayRateDbSec.toFixed(2)} dB/s`;
  document.getElementById('det-drift').textContent = `${res.sigmaCents.toFixed(2)} cents`;
  document.getElementById('det-r2').textContent = res.r2.toFixed(3);
  document.getElementById('det-f0-dom').textContent = `${res.f0DominanceDb >= 0 ? '+' : ''}${res.f0DominanceDb.toFixed(1)} dB`;
  document.getElementById('det-centroid').textContent = `${res.centroidRatio.toFixed(2)}× / ${res.snrDb.toFixed(0)}dB`;
  document.getElementById('det-snr').textContent = `SNR: ${res.snrDb.toFixed(1)} dB`;

  const structured = buildStructuredProfessionalJudgment(res, comb);
  document.getElementById('judg-tier-badge').textContent = structured.tierLabel;
  document.getElementById('judg-profile-tag').textContent = structured.profileTag;
  document.getElementById('judg-exec-meta').textContent = structured.execMeta;
  document.getElementById('judg-executive-summary').innerHTML = structured.executiveHtml;
  document.getElementById('judg-timbre').innerHTML = structured.timbre;
  document.getElementById('judg-strengths').innerHTML = structured.strengths;
  document.getElementById('judg-flaws').innerHTML = structured.flaws;
  document.getElementById('judg-best-use').innerHTML = structured.bestUse;
  document.getElementById('judg-pairings').innerHTML = structured.pairings;

  renderPeaksTable(res.peaks, res.f0Hz, res.f1Hz);
}

function setBar(key, score, desc) {
  document.getElementById(`bar-${key}-val`).textContent = `${score}/100`;
  document.getElementById(`bar-${key}-fill`).style.width = `${Math.max(4, Math.min(100, score))}%`;
  document.getElementById(`bar-${key}-desc`).textContent = desc;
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

  const bestUse = res.f0Hz < 130
    ? '• <strong>Lavoro somatico a contatto:</strong> plesso solare, zona lombare, piedi e radicamento.'
    : (res.f0Hz < 225 ? '• <strong>Armonizzazione area cuore/torace:</strong> distensione e riequilibrio emotivo.'
    : (res.f0Hz < 420 ? '• <strong>Centratura &amp; Canto continuo:</strong> risposta al bordo per bordoni melodici.'
    : '• <strong>Pulizia campo sottile &amp; Risveglio:</strong> chiusura sessione e contrappunto.'));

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

// ==================== CHART LAYOUT & CANVAS DRAWING ====================
function renderChartLayoutControls() {
  const container = document.getElementById('chart-layout-controls');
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
      if (entry) { entry.enabled = e.target.checked; saveSettings(); applyChartLayoutOrderAndVisibility(); redrawAllCharts(); }
    });
  });
  container.querySelectorAll('.chart-move-up').forEach(btn => {
    btn.addEventListener('click', () => {
      const idx = Number(btn.dataset.idx);
      if (idx > 0) {
        [appSettings.chartLayout[idx - 1], appSettings.chartLayout[idx]] = [appSettings.chartLayout[idx], appSettings.chartLayout[idx - 1]];
        saveSettings(); renderChartLayoutControls(); applyChartLayoutOrderAndVisibility(); redrawAllCharts();
      }
    });
  });
  container.querySelectorAll('.chart-move-down').forEach(btn => {
    btn.addEventListener('click', () => {
      const idx = Number(btn.dataset.idx);
      if (idx < appSettings.chartLayout.length - 1) {
        [appSettings.chartLayout[idx + 1], appSettings.chartLayout[idx]] = [appSettings.chartLayout[idx], appSettings.chartLayout[idx + 1]];
        saveSettings(); renderChartLayoutControls(); applyChartLayoutOrderAndVisibility(); redrawAllCharts();
      }
    });
  });
}

function applyChartLayoutOrderAndVisibility() {
  const parent = document.getElementById('charts-container');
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

function drawOscilloscopeChart() {
  const setup = setupHiDpiCanvas(document.getElementById('canvas-wave'));
  if (!setup) return;
  const { ctx, w, h } = setup;
  ctx.fillStyle = '#05070c'; ctx.fillRect(0, 0, w, h);

  const bundle = getActiveChartBundle();
  const wave = bundle ? bundle.wave : null;
  const res = bundle ? bundle.result : null;
  const padL = 48, padR = 16, padT = 18, padB = 24, plotW = Math.max(40, w - padL - padR), plotH = Math.max(40, h - padT - padB);
  const midY = padT + plotH / 2;

  ctx.strokeStyle = '#334155'; ctx.beginPath(); ctx.moveTo(padL, midY); ctx.lineTo(padL + plotW, midY); ctx.stroke();
  if (!wave || wave.length < 32) return;

  const sampleRate = res ? res.sampleRate : 48000;
  const f0Hz = res ? res.f0Hz : 200;
  const hMode = document.getElementById('osc-scale-h').value;
  const targetMs = hMode === 'auto4' ? clamp((4 / Math.max(35, f0Hz)) * 1000, 4, 110) : Number(hMode);
  const samplesToShow = Math.min(wave.length - 64, Math.max(32, Math.round((targetMs / 1000) * sampleRate)));

  let triggerIdx = 0;
  for (let i = 1; i < Math.max(1, wave.length - samplesToShow - 1); i++) {
    if (wave[i - 1] <= 0 && wave[i] > 0) { triggerIdx = i; break; }
  }
  const vMode = document.getElementById('osc-scale-v').value;
  let maxAmp = 1.0;
  if (vMode === 'auto') {
    let peak = 0.005;
    for (let i = triggerIdx; i < triggerIdx + samplesToShow; i++) if (Math.abs(wave[i]) > peak) peak = Math.abs(wave[i]);
    maxAmp = peak * 1.15;
  } else maxAmp = Number(vMode);

  ctx.strokeStyle = '#10b981'; ctx.lineWidth = 2; ctx.beginPath();
  for (let i = 0; i < samplesToShow; i++) {
    const x = padL + (i / (samplesToShow - 1)) * plotW;
    const y = midY - clamp(wave[triggerIdx + i] / maxAmp, -1, 1) * (plotH * 0.46);
    i === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y);
  }
  ctx.stroke();
}

function drawDecayChart() {
  const setup = setupHiDpiCanvas(document.getElementById('canvas-decay'));
  if (!setup) return;
  const { ctx, w, h } = setup;
  ctx.fillStyle = '#05070c'; ctx.fillRect(0, 0, w, h);

  const bundle = getActiveChartBundle();
  const res = bundle ? bundle.result : null;
  if (!res || !res.upperEnvF0 || res.upperEnvF0.length < 4) return;

  document.getElementById('chart-decay-summary').textContent = `Teff EDI: ${res.teff_f0.toFixed(1)}s (Q=${res.qFactor}) | Teff f1: ${res.teff_f1.toFixed(1)}s`;
  const padL = 46, padR = 18, padT = 22, padB = 26, plotW = Math.max(40, w - padL - padR), plotH = Math.max(40, h - padT - padB);
  const tMin = res.upperEnvF0[0].t, tMax = Math.max(tMin + 1, res.upperEnvF0[res.upperEnvF0.length - 1].t);
  const peakDb = res.isoF0.peakDb, dbTop = peakDb + 3, dbBot = peakDb - 45;
  const mapX = t => padL + ((t - tMin) / (tMax - tMin)) * plotW;
  const mapY = db => padT + clamp((dbTop - db) / (dbTop - dbBot), 0, 1) * plotH;

  ctx.strokeStyle = '#38bdf8'; ctx.lineWidth = 1.6; ctx.beginPath();
  res.upperEnvF1.forEach((pt, i) => i === 0 ? ctx.moveTo(mapX(pt.t), mapY(pt.db)) : ctx.lineTo(mapX(pt.t), mapY(pt.db)));
  ctx.stroke();

  ctx.strokeStyle = '#f59e0b'; ctx.lineWidth = 2.1; ctx.beginPath();
  res.upperEnvF0.forEach((pt, i) => i === 0 ? ctx.moveTo(mapX(pt.t), mapY(pt.db)) : ctx.lineTo(mapX(pt.t), mapY(pt.db)));
  ctx.stroke();

  if (res.schroederCurve && res.schroederCurve.length > 2) {
    ctx.strokeStyle = '#c084fc'; ctx.lineWidth = 2.2; ctx.setLineDash([5, 3]); ctx.beginPath();
    res.schroederCurve.forEach((pt, i) => i === 0 ? ctx.moveTo(mapX(pt.t), mapY(pt.db)) : ctx.lineTo(mapX(pt.t), mapY(pt.db)));
    ctx.stroke(); ctx.setLineDash([]);
  }
}

function drawModalDoubletChart() {
  const setup = setupHiDpiCanvas(document.getElementById('canvas-doublet'));
  if (!setup) return;
  const { ctx, w, h } = setup;
  ctx.fillStyle = '#05070c'; ctx.fillRect(0, 0, w, h);

  const bundle = getActiveChartBundle();
  const res = bundle ? bundle.result : null;
  if (!res || !res.doubletData || res.doubletData.length < 5) return;

  const padL = 44, padR = 16, padT = 24, padB = 24, plotW = Math.max(40, w - padL - padR), plotH = Math.max(40, h - padT - padB);
  const pts = res.doubletData, minF = pts[0].freq, maxF = pts[pts.length - 1].freq;
  const maxDb = Math.max(...pts.map(p => p.db)), minDb = maxDb - 36;

  ctx.strokeStyle = '#fb7185'; ctx.lineWidth = 2.2; ctx.beginPath();
  pts.forEach((p, idx) => {
    const x = padL + ((p.freq - minF) / Math.max(0.1, maxF - minF)) * plotW;
    const y = padT + clamp((maxDb - p.db) / (maxDb - minDb), 0, 1) * plotH;
    idx === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y);
  });
  ctx.stroke();
}

function drawWaterfallChart() {
  const setup = setupHiDpiCanvas(document.getElementById('canvas-waterfall'));
  if (!setup) return;
  const { ctx, w, h } = setup;
  ctx.fillStyle = '#05070c'; ctx.fillRect(0, 0, w, h);

  const bundle = getActiveChartBundle();
  const hist = bundle ? bundle.waterfall : null;
  if (!hist || hist.length === 0) return;

  const rows = hist.length, cols = hist[0].length, cellW = w / cols, cellH = h / rows;
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const norm = clamp((hist[r][c] + 90) / 85, 0, 1);
      ctx.fillStyle = `hsl(${250 - norm * 215}, 88%, ${8 + norm * 52}%)`;
      ctx.fillRect(c * cellW, r * cellH, Math.ceil(cellW), Math.ceil(cellH));
    }
  }
}

function drawStabilityAndDftBeatCharts() {
  const setup = setupHiDpiCanvas(document.getElementById('canvas-stab'));
  if (!setup) return;
  const { ctx, w, h } = setup;
  ctx.fillStyle = '#05070c'; ctx.fillRect(0, 0, w, h);

  const bundle = getActiveChartBundle();
  const res = bundle ? bundle.result : null;
  const padL = 48, padR = 16, plotW = Math.max(40, w - padL - padR), splitY = Math.round(h * 0.47);
  const topTop = 24, topH = Math.max(36, splitY - 14 - topTop), midTopY = topTop + topH / 2;

  ctx.fillStyle = '#0b101b'; ctx.fillRect(padL, topTop, plotW, topH);
  if (res && res.centsSeries && res.centsSeries.length > 1) {
    ctx.strokeStyle = '#22d3ee'; ctx.lineWidth = 2.2; ctx.beginPath();
    res.centsSeries.forEach((c, idx) => {
      const x = padL + (idx / (res.centsSeries.length - 1)) * plotW;
      const y = midTopY - (clamp(c, -12, 12) / 12) * (topH * 0.45);
      idx === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y);
    });
    ctx.stroke();
  }

  const botTop = splitY + 26, botBottom = h - 22, botH = Math.max(40, botBottom - botTop);
  ctx.fillStyle = '#0b101b'; ctx.fillRect(padL, botTop, plotW, botH);
  const mapBeatX = f => padL + ((f - 0.25) / 11.75) * plotW;

  if (res && res.dftSpectrum && res.dftSpectrum.length > 1) {
    const maxMag = Math.max(0.05, ...res.dftSpectrum.map(pt => pt.mag));
    ctx.strokeStyle = '#c084fc'; ctx.lineWidth = 2.2; ctx.beginPath();
    res.dftSpectrum.forEach((pt, idx) => {
      const x = mapBeatX(pt.freq);
      const y = botBottom - (pt.mag / maxMag) * (botH - 18);
      idx === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y);
    });
    ctx.stroke();
  }
}

function drawLiveRealtimeCharts(timeDomain, freqDomain, sampleRate, fftSize) {
  const fftSetup = setupHiDpiCanvas(document.getElementById('canvas-live-fft'));
  const waveSetup = setupHiDpiCanvas(document.getElementById('canvas-live-wave'));
  const maxLivePeaks = Number(document.getElementById('live-fft-peaks-select')?.value || 3);
  const windowMs = Number(document.getElementById('live-osc-speed')?.value || 12);
  const vZoom = document.getElementById('live-osc-zoom')?.value || 'auto';

  if (fftSetup) {
    const { ctx, w, h } = fftSetup;
    ctx.fillStyle = '#05070c';
    ctx.fillRect(0, 0, w, h);

    const minHz = 40;
    const maxHz = 1000;
    const binWidth = sampleRate / fftSize;
    const minBin = Math.max(1, Math.floor(minHz / binWidth));
    const maxBin = Math.min(freqDomain.length - 1, Math.ceil(maxHz / binWidth));

    const localPeaks = [];
    ctx.strokeStyle = '#f59e0b';
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    for (let b = minBin; b <= maxBin; b++) {
      const db = freqDomain[b] + applyMicCompensationDb(b * binWidth);
      const x = ((b * binWidth - minHz) / (maxHz - minHz)) * w;
      const y = ((-Math.max(-95, Math.min(0, db))) / 95) * (h - 22) + 18;
      b === minBin ? ctx.moveTo(x, y) : ctx.lineTo(x, y);

      if (b > minBin + 1 && b < maxBin - 1 && db > -72 && db >= freqDomain[b - 1] && db >= freqDomain[b + 1]) {
        const hz = interpolateSubBin(freqDomain, b, binWidth).freq;
        localPeaks.push({ hz, db, x, y });
      }
    }
    ctx.stroke();

    localPeaks.sort((a, b) => b.db - a.db);
    const topPeaks = [];
    for (const p of localPeaks) {
      if (!topPeaks.some(tp => Math.abs(tp.hz - p.hz) < 16)) topPeaks.push(p);
      if (topPeaks.length >= maxLivePeaks) break;
    }

    topPeaks.forEach((p, idx) => {
      ctx.fillStyle = idx === 0 ? '#22d3ee' : '#34d399';
      ctx.beginPath();
      ctx.arc(p.x, p.y, 3.2, 0, Math.PI * 2);
      ctx.fill();
      ctx.font = 'bold 9px monospace';
      ctx.textAlign = 'center';
      ctx.fillText(`${p.hz.toFixed(1)}Hz`, clamp(p.x, 26, w - 26), Math.max(13, p.y - 6));
    });

    const readout = document.getElementById('live-peak-readout');
    if (readout) {
      readout.textContent = topPeaks.length > 0
        ? `Picco live: ${topPeaks[0].hz.toFixed(1)} Hz (${topPeaks[0].db.toFixed(1)} dB)`
        : 'Picco live: silenzio';
    }
  }

  if (waveSetup) {
    const { ctx, w, h } = waveSetup;
    ctx.fillStyle = '#05070c';
    ctx.fillRect(0, 0, w, h);

    const midY = h / 2;
    ctx.strokeStyle = '#1e293b';
    ctx.beginPath();
    ctx.moveTo(0, midY);
    ctx.lineTo(w, midY);
    ctx.stroke();

    const samples = Math.min(timeDomain.length - 32, Math.max(64, Math.round((windowMs / 1000) * sampleRate)));
    let triggerIdx = 0;
    for (let i = 1; i < Math.max(1, timeDomain.length - samples - 1); i++) {
      if (timeDomain[i - 1] <= 0 && timeDomain[i] > 0) { triggerIdx = i; break; }
    }

    let maxAmp = 1.0;
    if (vZoom === 'auto') {
      let peak = 0.008;
      for (let i = triggerIdx; i < triggerIdx + samples; i++) {
        if (Math.abs(timeDomain[i]) > peak) peak = Math.abs(timeDomain[i]);
      }
      maxAmp = peak * 1.15;
    } else {
      maxAmp = Number(vZoom);
    }

    ctx.strokeStyle = '#10b981';
    ctx.lineWidth = 1.7;
    ctx.beginPath();
    const step = Math.max(1, Math.floor(samples / 600));
    for (let i = 0; i < samples; i += step) {
      const x = (i / samples) * w;
      const y = midY - clamp(timeDomain[triggerIdx + i] / maxAmp, -1, 1) * (h * 0.42);
      i === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y);
    }
    ctx.stroke();

    ctx.fillStyle = '#64748b';
    ctx.font = '9px monospace';
    ctx.textAlign = 'right';
    ctx.fillText(`${windowMs} ms`, w - 8, h - 6);
  }
}

// ==================== ARCHIVE & ANDROID-SAFE EXPORT ====================
function serializeResultBundle(bundle) {
  if (!bundle || !bundle.result) return null;
  const r = bundle.result;
  return {
    mode: bundle.mode,
    timestampStr: bundle.timestampStr || '',
    wave: bundle.wave ? Array.from(bundle.wave).slice(0, 2048) : [],
    waterfall: Array.isArray(bundle.waterfall) ? bundle.waterfall.slice(-80).map(row => Array.from(row)) : [],
    result: { ...r, avgSpectrum: r.avgSpectrum ? Array.from(r.avgSpectrum) : [] }
  };
}

function hydrateResultBundle(serialized) {
  if (!serialized || !serialized.result) return null;
  const r = serialized.result;
  return {
    mode: serialized.mode,
    timestampStr: serialized.timestampStr || 'Archivio',
    wave: Array.isArray(serialized.wave) && serialized.wave.length > 0 ? Float32Array.from(serialized.wave) : null,
    waterfall: Array.isArray(serialized.waterfall) ? serialized.waterfall.map(row => Float32Array.from(row)) : [],
    frames: [],
    result: { ...r, avgSpectrum: Array.isArray(r.avgSpectrum) && r.avgSpectrum.length > 0 ? Float32Array.from(r.avgSpectrum) : null }
  };
}

function openIndexedDB() {
  return new Promise((resolve, reject) => {
    if (!window.indexedDB) return reject(new Error('IndexedDB non supportato'));
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = e => {
      const db = e.target.result;
      if (!db.objectStoreNames.contains(DB_STORE)) db.createObjectStore(DB_STORE, { keyPath: 'id' });
    };
    req.onsuccess = e => resolve(e.target.result);
    req.onerror = e => reject(e.target.error);
  });
}

async function initArchiveStorage() {
  try {
    const db = await openIndexedDB();
    const tx = db.transaction(DB_STORE, 'readonly');
    archiveItems = await new Promise((resolve, reject) => {
      const r = tx.objectStore(DB_STORE).getAll();
      r.onsuccess = () => resolve(r.result || []);
      r.onerror = () => reject(r.error);
    });
  } catch (_) {
    try {
      const raw = localStorage.getItem(ARCHIVE_LS_KEY);
      archiveItems = raw ? JSON.parse(raw) : [];
    } catch (__) { archiveItems = []; }
  }
  updateArchiveCountBadge();
  renderArchiveGrid();
  refreshComparisonSelectors();
  renderSetComposerChecklist();
}

async function persistArchiveItem(item) {
  const idx = archiveItems.findIndex(x => x.id === item.id);
  if (idx >= 0) archiveItems[idx] = item;
  else archiveItems.unshift(item);

  try {
    const db = await openIndexedDB();
    db.transaction(DB_STORE, 'readwrite').objectStore(DB_STORE).put(item);
  } catch (_) {}
  try { localStorage.setItem(ARCHIVE_LS_KEY, JSON.stringify(archiveItems)); } catch (__) {}

  updateArchiveCountBadge();
  renderArchiveGrid();
  refreshComparisonSelectors();
  renderSetComposerChecklist();
}

async function deleteArchiveItem(id) {
  archiveItems = archiveItems.filter(x => x.id !== id);
  selectedSetIds.delete(id);
  try {
    const db = await openIndexedDB();
    db.transaction(DB_STORE, 'readwrite').objectStore(DB_STORE).delete(id);
  } catch (_) {}
  try { localStorage.setItem(ARCHIVE_LS_KEY, JSON.stringify(archiveItems)); } catch (__) {}
  updateArchiveCountBadge();
  renderArchiveGrid();
  refreshComparisonSelectors();
  renderSetComposerChecklist();
  showToast('Scheda eliminata dall’archivio.', 'info');
}

function updateArchiveCountBadge() {
  document.getElementById('header-archive-count').textContent = String(archiveItems.length);
}

async function compressPhotoToDataURL(file) {
  return new Promise(resolve => {
    if (!file) return resolve(null);
    const reader = new FileReader();
    reader.onload = ev => {
      const img = new Image();
      img.onload = () => {
        const canvas = document.createElement('canvas');
        const maxDim = 560;
        let w = img.width, h = img.height;
        if (w > maxDim || h > maxDim) {
          if (w > h) { h = Math.round((h * maxDim) / w); w = maxDim; }
          else { w = Math.round((w * maxDim) / h); h = maxDim; }
        }
        canvas.width = w; canvas.height = h;
        canvas.getContext('2d').drawImage(img, 0, 0, w, h);
        resolve(canvas.toDataURL('image/jpeg', 0.80));
      };
      img.onerror = () => resolve(null);
      img.src = ev.target.result;
    };
    reader.onerror = () => resolve(null);
    reader.readAsDataURL(file);
  });
}

async function handleSaveBellToArchive() {
  const res = currentMeasurement.activeResult;
  if (!res) { showToast('Esegui prima una misura o un test DSP prima di salvare.', 'warn'); return; }
  const nameInput = document.getElementById('save-name');
  const name = nameInput.value.trim() || `${document.getElementById('save-type').value} ${Math.round(res.f0Hz)} Hz`;
  const comb = currentMeasurement.combinedScore || computeCombinedEvaluation(currentMeasurement.percussion, currentMeasurement.rubbing);
  const noteInfo = freqToNoteInfo(res.f0Hz);
  const structured = buildStructuredProfessionalJudgment(res, comb);
  const photoFile = document.getElementById('save-photo').files[0];
  const existing = editingBellId ? archiveItems.find(x => x.id === editingBellId) : null;
  const photoData = photoFile ? await compressPhotoToDataURL(photoFile) : (existing ? existing.photoData : null);

  const item = {
    id: editingBellId || `bell_${Date.now()}`,
    createdAt: existing ? existing.createdAt : new Date().toISOString(),
    name,
    type: document.getElementById('save-type').value,
    dims: document.getElementById('save-dims').value.trim() || 'N/D',
    vib: Number(document.getElementById('save-vib').value),
    notes: document.getElementById('save-notes').value.trim(),
    photoData,
    a4Ref: appSettings.a4,
    mallet: appSettings.mallet,
    distance: appSettings.distance,
    sustainStrictness: appSettings.sustainStrictness,
    f0Hz: Number(res.f0Hz.toFixed(2)),
    noteFull: noteInfo.full,
    f1Hz: Number(res.f1Hz.toFixed(1)),
    f1Ratio: Number(res.f1Ratio.toFixed(2)),
    teff_f0: Number(res.teff_f0.toFixed(1)),
    qFactor: res.qFactor,
    beatHz: Number(res.beatHz.toFixed(2)),
    sigmaCents: Number(res.sigmaCents.toFixed(2)),
    r2: Number(res.r2.toFixed(3)),
    sustainScore: res.sustainScore,
    stabilityScore: res.stabilityScore,
    harmonicsScore: res.harmonicsScore,
    depthScore: res.depthScore,
    vPerc: comb.vPerc,
    vRub: comb.vRub,
    finalScore: comb.finalScore,
    vocation: comb.vocation,
    tierLabel: structured.tierLabel,
    executiveSummary: structured.executivePlain,
    peaks: res.peaks.slice(0, 8),
    savedBundles: {
      percussion: serializeResultBundle(chartBundles.percussion),
      rubbing: serializeResultBundle(chartBundles.rubbing)
    }
  };

  await persistArchiveItem(item);
  editingBellId = null;
  nameInput.value = '';
  document.getElementById('save-notes').value = '';
  document.getElementById('save-photo').value = '';
  showToast(`"${item.name}" salvata in archivio!`, 'success');
}

function renderArchiveGrid() {
  const grid = document.getElementById('archive-grid');
  const query = document.getElementById('arch-search').value.trim().toLowerCase();
  const typeFilter = document.getElementById('arch-filter-type').value;
  const sortBy = document.getElementById('arch-sort').value;

  let list = archiveItems.filter(item => {
    if (typeFilter !== 'all' && item.type !== typeFilter) return false;
    if (query) {
      const hay = `${item.name} ${item.noteFull} ${item.f0Hz} ${item.tierLabel || ''} ${item.notes || ''}`.toLowerCase();
      if (!hay.includes(query)) return false;
    }
    return true;
  });

  list.sort((a, b) => {
    if (sortBy === 'score') return (b.finalScore || 0) - (a.finalScore || 0);
    if (sortBy === 'f0_asc') return (a.f0Hz || 0) - (b.f0Hz || 0);
    if (sortBy === 'q_desc') return (b.qFactor || 0) - (a.qFactor || 0);
    return new Date(b.createdAt) - new Date(a.createdAt);
  });

  if (list.length === 0) {
    grid.innerHTML = '<div class="col-span-full text-center py-8 text-xs text-slate-500">Nessuna campana trovata.</div>';
    return;
  }

  grid.innerHTML = list.map(item => `
    <div class="bg-slate-950/90 border border-slate-800 rounded-2xl p-4 flex flex-col justify-between gap-3">
      <div class="flex items-start justify-between gap-3">
        <div class="flex items-center gap-3">
          ${item.photoData
            ? `<img src="${item.photoData}" alt="${escapeHtml(item.name)}" class="w-14 h-14 rounded-xl object-cover border border-slate-700 shrink-0" />`
            : `<div class="w-14 h-14 rounded-xl bg-slate-900 border border-slate-800 flex items-center justify-center text-amber-400 font-mono font-bold text-xs shrink-0">${Math.round(item.f0Hz)}Hz</div>`}
          <div>
            <div class="flex flex-wrap items-center gap-1.5">
              <h4 class="font-bold text-white text-sm">${escapeHtml(item.name)}</h4>
              <span class="px-2 py-0.5 rounded-full text-[10px] font-mono bg-amber-500/15 text-amber-300 border border-amber-500/30">${escapeHtml(item.type)}</span>
            </div>
            <div class="text-xs font-mono text-slate-300 mt-0.5">${item.f0Hz} Hz • ${escapeHtml(item.noteFull)}</div>
            <div class="text-[11px] text-slate-400">${escapeHtml(item.dims)} • ${item.tierLabel || 'Certificata'}</div>
          </div>
        </div>
        <div class="text-right shrink-0">
          <div class="text-xl font-mono font-extrabold text-amber-400 tabular-nums">${item.finalScore}/100</div>
          <div class="text-[10px] font-mono text-slate-400">P:${item.vPerc ?? '--'} | S:${item.vRub ?? '--'}</div>
        </div>
      </div>
      <div class="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-800/80 text-xs">
        <div class="flex flex-wrap gap-1.5">
          <button type="button" onclick="loadArchivedBellIntoLab('${item.id}', 'tab-measure')" class="px-2.5 py-1.5 rounded-xl bg-amber-500/20 text-amber-200 font-bold text-[11px]">Ricarica</button>
          <button type="button" onclick="loadArchivedBellIntoLab('${item.id}', 'tab-charts')" class="px-2.5 py-1.5 rounded-xl bg-cyan-500/20 text-cyan-200 font-bold text-[11px]">Grafici</button>
        </div>
        <button type="button" onclick="deleteArchiveItem('${item.id}')" class="px-2.5 py-1.5 rounded-xl bg-rose-950/80 text-rose-300 text-[11px]">Elimina</button>
      </div>
    </div>
  `).join('');
}

window.loadArchivedBellIntoLab = function(id, targetTab = 'tab-measure') {
  const item = archiveItems.find(x => x.id === id);
  if (!item) return;
  editingBellId = item.id;
  document.getElementById('save-name').value = item.name;
  document.getElementById('save-type').value = item.type;
  document.getElementById('save-dims').value = item.dims === 'N/D' ? '' : item.dims;
  document.getElementById('save-vib').value = String(item.vib || 4);
  document.getElementById('save-notes').value = item.notes || '';

  const banner = document.getElementById('loaded-archive-banner');
  document.getElementById('loaded-archive-text').textContent = `Scheda caricata: "${item.name}" (${item.f0Hz} Hz)`;
  banner.classList.remove('hidden');

  const bPerc = item.savedBundles && item.savedBundles.percussion ? hydrateResultBundle(item.savedBundles.percussion) : null;
  const bRub = item.savedBundles && item.savedBundles.rubbing ? hydrateResultBundle(item.savedBundles.rubbing) : null;
  chartBundles.percussion = bPerc;
  chartBundles.rubbing = bRub;
  currentMeasurement.percussion = bPerc ? bPerc.result : null;
  currentMeasurement.rubbing = bRub ? bRub.result : null;

  const primary = bPerc || bRub;
  if (primary && primary.result) {
    currentMeasurement.activeResult = primary.result;
    currentMeasurement.combinedScore = computeCombinedEvaluation(currentMeasurement.percussion, currentMeasurement.rubbing);
    activeChartSource = primary.mode;
    syncChartSourceButtonsUI();
    updateWizardUI();
    updateDashboardUI(primary.result);
    updateAllChartComments(primary.result);
    redrawAllCharts();
  }
  activateTab(targetTab);
};
window.deleteArchiveItem = deleteArchiveItem;

function escapeHtml(str) {
  return String(str || '').replace(/[&<>"']/g, m => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m]));
}

// Esportazione universale compatibile con Android WebView e Browser Desktop
async function exportTextFileUniversal(content, filename, mimeType) {
  try {
    const file = new File([content], filename, { type: mimeType });
    if (navigator.canShare && navigator.canShare({ files: [file] })) {
      await navigator.share({ files: [file], title: filename });
      showToast(`File "${filename}" condiviso / esportato.`, 'success');
      return;
    }
  } catch (err) {
    if (err && err.name === 'AbortError') return;
  }

  try {
    const blob = new Blob([content], { type: mimeType });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    setTimeout(() => { URL.revokeObjectURL(url); a.remove(); }, 300);
    showToast(`Esportazione "${filename}" avviata.`, 'success');
  } catch (_) {
    const dataUrl = `data:${mimeType};charset=utf-8,${encodeURIComponent(content)}`;
    window.open(dataUrl, '_blank');
  }
}

function exportArchiveCSV() {
  if (archiveItems.length === 0) { showToast('Archivio vuoto.', 'warn'); return; }
  const headers = ['Nome', 'Tipologia', 'Dimensioni', 'f0_Hz', 'Nota', 'f1_Hz', 'f1_f0', 'Teff_s', 'Q', 'Beat_Hz', 'Sigma_cents', 'Sustain', 'Stabilita', 'Armonici', 'Profondita', 'Percussione', 'Sfregamento', 'Voto_Finale', 'Classe'];
  const rows = archiveItems.map(i => [
    `"${(i.name || '').replace(/"/g, '""')}"`,
    `"${i.type}"`,
    `"${(i.dims || '').replace(/"/g, '""')}"`,
    i.f0Hz, `"${i.noteFull}"`, i.f1Hz, i.f1Ratio, i.teff_f0, i.qFactor, i.beatHz, i.sigmaCents,
    i.sustainScore, i.stabilityScore, i.harmonicsScore, i.depthScore,
    i.vPerc ?? '', i.vRub ?? '', i.finalScore, `"${i.tierLabel || ''}"`
  ].join(';'));

  const csvString = '\uFEFF' + [headers.join(';'), ...rows].join('\n');
  exportTextFileUniversal(csvString, `Archivio_Campane_2_0_${new Date().toISOString().slice(0, 10)}.csv`, 'text/csv;charset=utf-8');
}

function exportArchiveJSON() {
  if (archiveItems.length === 0) { showToast('Archivio vuoto.', 'warn'); return; }
  exportTextFileUniversal(JSON.stringify(archiveItems, null, 2), `Backup_Campane_2_0_${new Date().toISOString().slice(0, 10)}.json`, 'application/json');
}

function importArchiveJSON(e) {
  const file = e.target.files[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = async ev => {
    try {
      const imported = JSON.parse(ev.target.result);
      if (!Array.isArray(imported)) throw new Error('Formato non valido');
      for (const item of imported) {
        if (item && item.id && item.f0Hz) await persistArchiveItem(item);
      }
      showToast(`Importate ${imported.length} schede campane.`, 'success');
    } catch (_) {
      showToast('File JSON non valido.', 'error');
    }
  };
  reader.readAsText(file);
}

// ==================== CATALOG & COMPARE ====================
function buildCatalogDocumentHTML() {
  const today = new Date().toLocaleDateString('it-IT', { day: '2-digit', month: 'long', year: 'numeric' });
  const cardsHtml = archiveItems.map((item, idx) => `
    <article style="border:1px solid #cbd5e1;border-radius:12px;padding:14px;margin-bottom:14px;background:#f8fafc;">
      <div style="display:flex;justify-content:space-between;border-bottom:1px solid #e2e8f0;padding-bottom:8px;">
        <div><strong>${escapeHtml(item.type)} • #${idx + 1}</strong><h2 style="margin:4px 0;font-size:16px;">${escapeHtml(item.name)}</h2></div>
        <div style="background:#0f172a;color:#fbbf24;padding:6px 12px;border-radius:8px;font-weight:800;">${item.finalScore}/100</div>
      </div>
      <p style="font-size:12px;margin:8px 0;">f0: <strong>${item.f0Hz} Hz (${escapeHtml(item.noteFull)})</strong> • Q: <strong>${item.qFactor}</strong> • Teff: <strong>${item.teff_f0} s</strong></p>
      <p style="font-size:12px;color:#334155;margin:0;">${escapeHtml(item.executiveSummary || '')}</p>
    </article>
  `).join('');

  return `<!DOCTYPE html><html lang="it"><head><meta charset="UTF-8"><title>Catalogo Campane 2.0</title></head><body style="font-family:sans-serif;padding:20px;"><h1>Catalogo Acustico Campane Tibetane 2.0</h1><p>Roberto Grasso • ${today}</p>${cardsHtml}</body></html>`;
}

function openCatalogPreviewModal() {
  if (archiveItems.length === 0) { showToast('Salva almeno una campana in archivio.', 'warn'); return; }
  document.getElementById('catalog-iframe').srcdoc = buildCatalogDocumentHTML();
  document.getElementById('catalog-modal').classList.remove('hidden');
}

function downloadCatalogHtmlFile() {
  exportTextFileUniversal(buildCatalogDocumentHTML(), `Catalogo_Campane_2_0_${new Date().toISOString().slice(0, 10)}.html`, 'text/html;charset=utf-8');
}

function refreshComparisonSelectors() {
  const selA = document.getElementById('cmp-select-a');
  const selB = document.getElementById('cmp-select-b');
  if (!selA || !selB) return;
  if (archiveItems.length === 0) {
    selA.innerHTML = '<option value="">Archivio vuoto</option>';
    selB.innerHTML = '<option value="">Archivio vuoto</option>';
    return;
  }
  const opts = archiveItems.map(i => `<option value="${i.id}">${escapeHtml(i.name)} (${i.f0Hz} Hz)</option>`).join('');
  selA.innerHTML = opts; selB.innerHTML = opts;
  if (archiveItems.length > 1) selB.selectedIndex = 1;
  updateComparisonDetails();
}

function updateComparisonDetails() {
  const box = document.getElementById('cmp-details-box');
  const a = archiveItems.find(x => x.id === document.getElementById('cmp-select-a').value);
  const b = archiveItems.find(x => x.id === document.getElementById('cmp-select-b').value);
  if (!a || !b) return;
  const diffHz = Math.abs(a.f0Hz - b.f0Hz);
  box.innerHTML = `<strong>A:</strong> ${escapeHtml(a.name)} (${a.f0Hz} Hz) vs <strong>B:</strong> ${escapeHtml(b.name)} (${b.f0Hz} Hz) • Δf = <strong>${diffHz.toFixed(2)} Hz</strong> (${classifyBrainwave(diffHz)})`;
}

function drawRadarChart() {
  const setup = setupHiDpiCanvas(document.getElementById('canvas-radar'));
  if (!setup) return;
  const { ctx, w, h } = setup;
  ctx.fillStyle = '#05070c'; ctx.fillRect(0, 0, w, h);
  const a = archiveItems.find(x => x.id === document.getElementById('cmp-select-a').value);
  const b = archiveItems.find(x => x.id === document.getElementById('cmp-select-b').value);
  if (!a || !b) return;

  const cx = w / 2, cy = h / 2, radius = Math.min(w, h) * 0.34;
  const plotPoly = (item, stroke, fill) => {
    const vals = [item.sustainScore, item.stabilityScore, item.harmonicsScore, item.depthScore, item.vPerc ?? item.finalScore, item.vRub ?? item.finalScore];
    ctx.beginPath();
    vals.forEach((v, i) => {
      const r = (clamp(v, 0, 100) / 100) * radius;
      const ang = -Math.PI / 2 + (i * 2 * Math.PI) / 6;
      i === 0 ? ctx.moveTo(cx + r * Math.cos(ang), cy + r * Math.sin(ang)) : ctx.lineTo(cx + r * Math.cos(ang), cy + r * Math.sin(ang));
    });
    ctx.closePath(); ctx.fillStyle = fill; ctx.fill(); ctx.strokeStyle = stroke; ctx.lineWidth = 2; ctx.stroke();
  };
  plotPoly(a, '#f59e0b', 'rgba(245, 158, 11, 0.18)');
  plotPoly(b, '#22d3ee', 'rgba(34, 211, 238, 0.18)');
}

function drawOverlayFftChart() {
  const setup = setupHiDpiCanvas(document.getElementById('canvas-overlay-fft'));
  if (!setup) return;
  const { ctx, w, h } = setup;
  ctx.fillStyle = '#05070c'; ctx.fillRect(0, 0, w, h);
  const a = archiveItems.find(x => x.id === document.getElementById('cmp-select-a').value);
  const b = archiveItems.find(x => x.id === document.getElementById('cmp-select-b').value);
  if (!a || !b) return;

  const padL = 38, padR = 16, padT = 22, padB = 24, plotW = w - padL - padR, plotH = h - padT - padB;
  const maxHz = Math.max(1200, a.f1Hz * 1.2, b.f1Hz * 1.2);
  const drawPeaks = (item, color) => {
    (item.peaks || []).forEach(p => {
      const x = padL + clamp(p.freq / maxHz, 0, 1) * plotW;
      const y = padT + (1 - clamp((p.db + 85) / 85, 0.1, 1)) * plotH;
      ctx.strokeStyle = color; ctx.lineWidth = 3; ctx.beginPath(); ctx.moveTo(x, padT + plotH); ctx.lineTo(x, y); ctx.stroke();
    });
  };
  drawPeaks(a, '#f59e0b');
  drawPeaks(b, '#22d3ee');
}

async function playBinauralComparison() {
  const a = archiveItems.find(x => x.id === document.getElementById('cmp-select-a').value);
  const b = archiveItems.find(x => x.id === document.getElementById('cmp-select-b').value);
  if (!a || !b) { showToast('Seleziona due campane salvate.', 'warn'); return; }
  await ensureAudioContext();
  const now = audioCtx.currentTime;
  [a.f0Hz, b.f0Hz].forEach(freq => {
    const osc = audioCtx.createOscillator(), gain = audioCtx.createGain();
    osc.type = 'sine'; osc.frequency.setValueAtTime(freq, now);
    gain.gain.setValueAtTime(0.001, now); gain.gain.exponentialRampToValueAtTime(0.18, now + 0.08); gain.gain.exponentialRampToValueAtTime(0.0005, now + 5.0);
    osc.connect(gain); gain.connect(audioCtx.destination); osc.start(now); osc.stop(now + 5.05);
  });
}

function renderSetComposerChecklist() {
  const box = document.getElementById('set-checklist');
  if (archiveItems.length === 0) { box.innerHTML = '<div class="col-span-full text-slate-500">Salva alcune campane in archivio.</div>'; return; }
  box.innerHTML = archiveItems.map(item => `
    <label class="flex items-center gap-2 p-2.5 rounded-xl bg-slate-950 border border-slate-800 cursor-pointer">
      <input type="checkbox" class="set-chk accent-amber-500" value="${item.id}" ${selectedSetIds.has(item.id) ? 'checked' : ''} />
      <span class="font-semibold text-slate-200 truncate">${escapeHtml(item.name)}</span>
      <span class="ml-auto font-mono text-amber-400">${item.f0Hz}Hz</span>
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
  const selected = archiveItems.filter(x => selectedSetIds.has(x.id)).sort((a, b) => a.f0Hz - b.f0Hz);
  if (selected.length < 2) { out.innerHTML = 'Seleziona almeno 2 campane per analizzare il set.'; return; }
  const pairs = [];
  for (let i = 0; i < selected.length; i++) {
    for (let j = i + 1; j < selected.length; j++) {
      const df = Math.abs(selected[j].f0Hz - selected[i].f0Hz);
      const status = df <= 12 ? `<span class="text-cyan-400">Binaurale (${df.toFixed(2)} Hz)</span>`
        : (df >= 14 && df <= 36 ? `<span class="text-rose-400">Rugosità Plomp-Levelt (${df.toFixed(1)} Hz)</span>` : `<span class="text-emerald-400">Consonante</span>`);
      pairs.push(`• <strong>${escapeHtml(selected[i].name)}</strong> + <strong>${escapeHtml(selected[j].name)}</strong>: ${status}`);
    }
  }
  out.innerHTML = pairs.join('<br/>');
}

async function playSetChord() {
  const selected = archiveItems.filter(x => selectedSetIds.has(x.id));
  if (selected.length === 0) { showToast('Seleziona almeno una campana.', 'warn'); return; }
  await ensureAudioContext();
  const now = audioCtx.currentTime;
  const gVal = 0.28 / Math.sqrt(selected.length);
  selected.forEach(item => {
    const osc = audioCtx.createOscillator(), g = audioCtx.createGain();
    osc.type = 'sine'; osc.frequency.setValueAtTime(item.f0Hz, now);
    g.gain.setValueAtTime(0.001, now); g.gain.exponentialRampToValueAtTime(gVal, now + 0.08); g.gain.exponentialRampToValueAtTime(0.0005, now + 5.0);
    osc.connect(g); g.connect(audioCtx.destination); osc.start(now); osc.stop(now + 5.05);
  });
}

async function playSetTherapeuticSequence() {
  const selected = archiveItems.filter(x => selectedSetIds.has(x.id)).sort((a, b) => a.f0Hz - b.f0Hz);
  if (selected.length === 0) { showToast('Seleziona almeno una campana.', 'warn'); return; }
  await ensureAudioContext();
  const now = audioCtx.currentTime;
  selected.forEach((item, idx) => {
    const start = now + idx * 1.45;
    const osc = audioCtx.createOscillator(), g = audioCtx.createGain();
    osc.type = 'sine'; osc.frequency.setValueAtTime(item.f0Hz, start);
    g.gain.setValueAtTime(0.001, start); g.gain.exponentialRampToValueAtTime(0.22, start + 0.06); g.gain.exponentialRampToValueAtTime(0.0005, start + 3.2);
    osc.connect(g); g.connect(audioCtx.destination); osc.start(start); osc.stop(start + 3.25);
  });
}
