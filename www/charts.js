/* ============================================================================
   [MODULO 3] MOTORE GRAFICO CANVAS (charts.js)
   Rendering spettro principale, 6 grafici diagnostici e Radar comparativo
   ============================================================================ */

function setupCanvas(canvasId) {
  const canvas = document.getElementById(canvasId);
  if (!canvas) return null;
  const dpr = window.devicePixelRatio || 1;
  const rect = canvas.getBoundingClientRect();
  const w = rect.width || 600;
  const h = rect.height || 260;
  canvas.width = w * dpr;
  canvas.height = h * dpr;
  const ctx = canvas.getContext('2d');
  ctx.scale(dpr, dpr);
  ctx.clearRect(0, 0, w, h);
  return { ctx, w, h };
}

function drawLineChart(canvasId, xs, ys, options = {}) {
  const setup = setupCanvas(canvasId);
  if (!setup || !xs || xs.length === 0) return;
  const { ctx, w, h } = setup;
  const pad = { top: 20, right: 20, bottom: 28, left: 48 };
  const plotW = w - pad.left - pad.right;
  const plotH = h - pad.top - pad.bottom;

  const minX = options.minX !== undefined ? options.minX : xs[0];
  const maxX = options.maxX !== undefined ? options.maxX : xs[xs.length - 1];
  const minY = options.minY !== undefined ? options.minY : Math.min(...ys);
  const maxY = options.maxY !== undefined ? options.maxY : (Math.max(...ys) || 1);

  ctx.strokeStyle = '#1e2433';
  ctx.lineWidth = 1;
  for (let g = 0; g <= 4; g++) {
    const y = pad.top + (plotH * g) / 4;
    ctx.beginPath(); ctx.moveTo(pad.left, y); ctx.lineTo(pad.left + plotW, y); ctx.stroke();
  }

  ctx.strokeStyle = options.color || '#f59e0b';
  ctx.lineWidth = 2;
  ctx.beginPath();
  for (let i = 0; i < xs.length; i++) {
    const px = pad.left + ((xs[i] - minX) / Math.max(1e-6, maxX - minX)) * plotW;
    const py = pad.top + plotH - ((ys[i] - minY) / Math.max(1e-6, maxY - minY)) * plotH;
    if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
  }
  ctx.stroke();

  if (options.fill) {
    ctx.lineTo(pad.left + plotW, pad.top + plotH);
    ctx.lineTo(pad.left, pad.top + plotH);
    ctx.closePath();
    ctx.fillStyle = options.fill;
    ctx.fill();
  }

  ctx.fillStyle = '#94a3b8';
  ctx.font = '11px sans-serif';
  ctx.fillText(`${minX}${options.unitX || ''}`, pad.left, h - 8);
  ctx.fillText(`${maxX}${options.unitX || ''}`, pad.left + plotW - 35, h - 8);
  ctx.fillText(`${maxY.toFixed(1)}${options.unitY || ''}`, 6, pad.top + 8);
  ctx.fillText(`${minY.toFixed(1)}${options.unitY || ''}`, 6, pad.top + plotH);
}

function renderAllAnalysisCharts(analysis) {
  if (!analysis) return;
  const { chartsData, metrics } = analysis;

  drawLineChart('canvasMainSpectrum', chartsData.wideSpec.freqs, chartsData.wideSpec.mags, {
    color: '#10b981', fill: 'rgba(16, 185, 129, 0.14)', unitX: ' Hz'
  });

  const wfXs = chartsData.waveformPreview.map((_, i) => Number(((i / chartsData.waveformPreview.length) * 10).toFixed(1)));
  drawLineChart('chartWaveform', wfXs, chartsData.waveformPreview, {
    color: '#06b6d4', fill: 'rgba(6, 182, 212, 0.18)', minY: 0, unitX: ' s'
  });

  drawLineChart('chartSchroeder', chartsData.schroeder.times, chartsData.schroeder.edcDb, {
    color: '#f59e0b', minY: -60, maxY: 0, unitX: ' s', unitY: ' dB'
  });

  drawLineChart('chartDoublet', chartsData.zoomF0.freqs, chartsData.zoomF0.mags, {
    color: '#8b5cf6', fill: 'rgba(139, 92, 246, 0.2)', unitX: ' Hz'
  });

  drawLineChart('chartBeats', chartsData.beatSpec.freqs, chartsData.beatSpec.mags, {
    color: '#f43f5e', fill: 'rgba(244, 63, 94, 0.15)', unitX: ' Hz'
  });

  const setup5 = setupCanvas('chartHarmonics');
  if (setup5) {
    const { ctx, h } = setup5;
    const bars = [
      { label: `f₀ (${metrics.f0} Hz)`, val: 100, color: '#10b981' },
      { label: `f₁ (${metrics.f1} Hz)`, val: Math.min(100, Math.round((metrics.centroid / metrics.f0) * 28)), color: '#f59e0b' },
      { label: `Centroide (${metrics.centroid} Hz)`, val: Math.min(100, Math.round((metrics.centroid / 1000) * 65)), color: '#06b6d4' }
    ];
    bars.forEach((b, idx) => {
      const barW = 90;
      const x = 70 + idx * 150;
      const barH = (b.val / 100) * (h - 70);
      ctx.fillStyle = b.color;
      ctx.fillRect(x, h - 35 - barH, barW, barH);
      ctx.fillStyle = '#e2e8f0';
      ctx.font = '12px sans-serif';
      ctx.fillText(b.label, x - 10, h - 14);
    });
  }

  const tArr = [0, 2, 4, 6, 8, 10, 12];
  const f0Decay = tArr.map(t => Math.max(-60, -60 * (t / Math.max(5, metrics.rt60))));
  drawLineChart('chartBandDecay', tArr, f0Decay, {
    color: '#10b981', minY: -60, maxY: 0, unitX: ' s', unitY: ' dB'
  });
}

function drawRadarComparison(selectedBowls) {
  const setup = setupCanvas('chartRadar');
  if (!setup) return;
  const { ctx, w, h } = setup;
  const cx = w / 2;
  const cy = h / 2;
  const radius = Math.min(w, h) * 0.34;
  const axes = ['Sustain RT60', 'Purezza Q', 'Calore Timbrico', 'Stabilità Δf', 'Score Globale', 'Armonici'];
  const colors = ['#f59e0b', '#06b6d4', '#10b981', '#f43f5e'];

  ctx.strokeStyle = '#2e3446';
  for (let level = 1; level <= 4; level++) {
    const r = (radius * level) / 4;
    ctx.beginPath();
    for (let i = 0; i < axes.length; i++) {
      const ang = (Math.PI * 2 * i) / axes.length - Math.PI / 2;
      const x = cx + r * Math.cos(ang);
      const y = cy + r * Math.sin(ang);
      if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
    }
    ctx.closePath();
    ctx.stroke();
  }

  ctx.fillStyle = '#cbd5e1';
  ctx.font = '12px sans-serif';
  axes.forEach((label, i) => {
    const ang = (Math.PI * 2 * i) / axes.length - Math.PI / 2;
    const x = cx + (radius + 22) * Math.cos(ang);
    const y = cy + (radius + 22) * Math.sin(ang);
    ctx.textAlign = 'center';
    ctx.fillText(label, x, y);
  });

  selectedBowls.forEach((bowl, bIdx) => {
    const m = bowl.metrics;
    const vals = [
      Math.min(1, m.rt60 / 45),
      Math.min(1, m.qFactor / 4500),
      Math.min(1, Math.max(0.2, 1 - (m.centroid / m.f0 - 1) / 4)),
      Math.min(1, m.doubletDelta <= 3.5 ? 0.9 : 0.5),
      (bowl.evaluation?.totalScore || 75) / 100,
      Math.min(1, m.f1Ratio / 3.5)
    ];

    ctx.strokeStyle = colors[bIdx % colors.length];
    ctx.fillStyle = colors[bIdx % colors.length] + '33';
    ctx.lineWidth = 2.2;
    ctx.beginPath();
    vals.forEach((v, i) => {
      const ang = (Math.PI * 2 * i) / axes.length - Math.PI / 2;
      const x = cx + radius * v * Math.cos(ang);
      const y = cy + radius * v * Math.sin(ang);
      if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
    });
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
  });
}
