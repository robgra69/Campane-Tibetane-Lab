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
