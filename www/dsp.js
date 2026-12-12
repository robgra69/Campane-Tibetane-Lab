/* ============================================================================
   [MODULO 2] MOTORE ACUSTICO & DSP (dsp.js)
   FFT / Zoom-DFT, Schroeder EDI, Fattore Q, Doppietto Modale e Valutazione
   ============================================================================ */

function computeZoomSpectrum(samples, sampleRate, fMin, fMax, stepHz) {
  const startIdx = Math.min(Math.floor(sampleRate * 0.25), Math.floor(samples.length * 0.1));
  const len = Math.min(samples.length - startIdx, sampleRate * 4);
  if (len <= 256) return { freqs: [], mags: [] };

  const windowed = new Float32Array(len);
  for (let i = 0; i < len; i++) {
    const w = 0.5 * (1 - Math.cos((2 * Math.PI * i) / (len - 1)));
    windowed[i] = samples[startIdx + i] * w;
  }

  const freqs = [];
  const mags = [];
  for (let f = fMin; f <= fMax; f += stepHz) {
    let re = 0, im = 0;
    const omega = (2 * Math.PI * f) / sampleRate;
    for (let n = 0; n < len; n++) {
      const angle = omega * n;
      re += windowed[n] * Math.cos(angle);
      im -= windowed[n] * Math.sin(angle);
    }
    freqs.push(Number(f.toFixed(3)));
    mags.push(Math.sqrt(re * re + im * im) / len);
  }
  return { freqs, mags };
}

function computeSchroederRT60(samples, sampleRate) {
  const blockSize = Math.floor(sampleRate * 0.05);
  const numBlocks = Math.floor(samples.length / blockSize);
  if (numBlocks < 10) return { rt60: 0, edcDb: [], times: [] };

  const energy = new Float64Array(numBlocks);
  let maxBlockIdx = 0;
  let maxEnergy = 0;

  for (let b = 0; b < numBlocks; b++) {
    let sumSq = 0;
    const offset = b * blockSize;
    for (let i = 0; i < blockSize; i++) {
      const s = samples[offset + i];
      sumSq += s * s;
    }
    energy[b] = sumSq / blockSize;
    if (energy[b] > maxEnergy) {
      maxEnergy = energy[b];
      maxBlockIdx = b;
    }
  }

  const noiseStart = Math.floor(numBlocks * 0.9);
  let noiseFloor = 0;
  for (let b = noiseStart; b < numBlocks; b++) noiseFloor += energy[b];
  noiseFloor /= Math.max(1, numBlocks - noiseStart);

  const validLen = numBlocks - maxBlockIdx;
  const edc = new Float64Array(validLen);
  let cumulative = 0;
  for (let i = validLen - 1; i >= 0; i--) {
    const cleanE = Math.max(0, energy[maxBlockIdx + i] - noiseFloor * 1.1);
    cumulative += cleanE;
    edc[i] = cumulative;
  }

  const edc0 = edc[0] || 1e-12;
  const edcDb = [];
  const times = [];
  for (let i = 0; i < validLen; i++) {
    const db = 10 * Math.log10(Math.max(edc[i] / edc0, 1e-9));
    edcDb.push(db);
    times.push(Number((i * 0.05).toFixed(2)));
  }

  const regPts = [];
  for (let i = 0; i < edcDb.length; i++) {
    if (edcDb[i] <= -5 && edcDb[i] >= -25) {
      regPts.push({ t: times[i], db: edcDb[i] });
    }
  }

  let rt60 = 15.0;
  if (regPts.length >= 4) {
    let sumT = 0, sumDb = 0, sumTT = 0, sumTDb = 0;
    for (const p of regPts) {
      sumT += p.t;
      sumDb += p.db;
      sumTT += p.t * p.t;
      sumTDb += p.t * p.db;
    }
    const n = regPts.length;
    const slope = (n * sumTDb - sumT * sumDb) / Math.max(1e-9, (n * sumTT - sumT * sumT));
    if (slope < -0.05) {
      rt60 = Math.min(120, Math.max(1, -60 / slope));
    }
  }

  return { rt60: Number(rt60.toFixed(2)), edcDb, times };
}

function evaluateBowlAcoustics(metrics) {
  const { f0, doubletDelta, rt60, qFactor, f1Ratio, centroid } = metrics;
  const criteria = [];
  let totalScore = 0;

  // 1. Sustain RT60 (30 punti)
  let sustainScore = 0, sustainTag = '', sustainClass = '', sustainComment = '';
  const expectedMinRT = f0 < 150 ? 28 : (f0 < 300 ? 18 : 10);
  if (rt60 >= expectedMinRT * 1.35) {
    sustainScore = 30; sustainTag = 'ECCELLENTE'; sustainClass = 'tag-ottimo';
    sustainComment = `Sustain straordinario (${rt60} s): risonanza molto prolungata rispetto alla frequenza fondamentale.`;
  } else if (rt60 >= expectedMinRT * 0.85) {
    sustainScore = 23; sustainTag = 'BUONO'; sustainClass = 'tag-buono';
    sustainComment = `Buona durata del decadimento (${rt60} s), pienamente adeguata per sessioni contemplative.`;
  } else {
    sustainScore = 12; sustainTag = 'CONTENUTO'; sustainClass = 'tag-medio';
    sustainComment = `Decadimento rapido (${rt60} s): indicativo di parete spessa, lega rigida o appoggio smorzante.`;
  }
  totalScore += sustainScore;
  criteria.push({ title: 'Sustain & Persistenza (RT60)', tag: sustainTag, cls: sustainClass, text: sustainComment });

  // 2. Fattore di Merito Q (25 punti)
  let qScore = 0, qTag = '', qClass = '', qComment = '';
  if (qFactor >= 3500) {
    qScore = 25; qTag = 'LEGA PURA'; qClass = 'tag-ottimo';
    qComment = `Fattore Q elevatissimo (${qFactor}): bassissimo attrito interno del metallo, risposta elastica superiore.`;
  } else if (qFactor >= 2000) {
    qScore = 19; qTag = 'EQUILIBRATO'; qClass = 'tag-buono';
    qComment = `Fattore Q solido (${qFactor}): tipico di una buona forgiatura artigianale con timbro rotondo.`;
  } else {
    qScore = 11; qTag = 'SMORZATO'; qClass = 'tag-medio';
    qComment = `Fattore Q contenuto (${qFactor}): dissipazione interna marcata, suono più asciutto e percussivo.`;
  }
  totalScore += qScore;
  criteria.push({ title: 'Fattore di Merito Q', tag: qTag, cls: qClass, text: qComment });

  // 3. Doppietto Modale & Battimento (25 punti)
  let beatScore = 0, beatTag = '', beatClass = '', beatComment = '';
  if (doubletDelta >= 0.4 && doubletDelta <= 3.5) {
    beatScore = 25; beatTag = 'IPNOTICO'; beatClass = 'tag-ottimo';
    beatComment = `Battimento ideale (Δf = ${doubletDelta.toFixed(2)} Hz): genera un'onda di modulazione lenta (onde Delta/Theta).`;
  } else if (doubletDelta < 0.4) {
    beatScore = 20; beatTag = 'ULTRA-STABILE'; beatClass = 'tag-buono';
    beatComment = `Simmetria quasi perfetta (Δf = ${doubletDelta.toFixed(2)} Hz): nota ferma e purezza intonativa cristallina.`;
  } else {
    beatScore = 13; beatTag = 'VIVACE'; beatClass = 'tag-medio';
    beatComment = `Battimento rapido (Δf = ${doubletDelta.toFixed(2)} Hz): asimmetria evidente che crea un vibrato energico.`;
  }
  totalScore += beatScore;
  criteria.push({ title: 'Doppietto & Battimento Δf', tag: beatTag, cls: beatClass, text: beatComment });

  // 4. Equilibrio Timbrico (20 punti)
  let timbScore = 0, timbTag = '', timbClass = '', timbComment = '';
  const brightnessRatio = centroid / Math.max(1, f0);
  if (brightnessRatio <= 2.4) {
    timbScore = 20; timbTag = 'CALDO / AVVOLGENTE'; timbClass = 'tag-ottimo';
    timbComment = `Forte dominanza della fondamentale (centroide ${Math.round(centroid)} Hz): timbro profondo, caldo e radicante.`;
  } else if (brightnessRatio <= 4.0) {
    timbScore = 16; timbTag = 'ARMONICO'; timbClass = 'tag-buono';
    timbComment = `Ottimo bilanciamento tra corpo fondamentale e armonici superiori (f₁/f₀ = ${f1Ratio.toFixed(2)}x).`;
  } else {
    timbScore = 11; timbTag = 'BRILLANTE'; timbClass = 'tag-medio';
    timbComment = `Ricca presenza di sovratoni acuti (centroide ${Math.round(centroid)} Hz): ideale con battente in feltro morbido.`;
  }
  totalScore += timbScore;
  criteria.push({ title: 'Bilanciamento Timbrico', tag: timbTag, cls: timbClass, text: timbComment });

  let summary = '';
  if (totalScore >= 85) {
    summary = 'Strumento di fascia superiore: eccellente coerenza modale, sustain prolungato e battimento naturale altamente immersivo.';
  } else if (totalScore >= 70) {
    summary = 'Ottima campana da lavoro sonoro: risposta armonica equilibrata, buona tenuta nel tempo e timbro ben definito.';
  } else {
    summary = 'Campana dal carattere percussivo/brillante: consigliato l’uso di battenti morbidi per valorizzare la fondamentale.';
  }

  return { totalScore, summary, criteria };
}

function runFullAcousticAnalysis(samples, sampleRate) {
  const wideSpec = computeZoomSpectrum(samples, sampleRate, 60, 2500, 2.0);
  let maxMag = 0, coarseF0 = 212;
  for (let i = 0; i < wideSpec.freqs.length; i++) {
    const f = wideSpec.freqs[i];
    if (f >= 65 && f <= 1100 && wideSpec.mags[i] > maxMag) {
      maxMag = wideSpec.mags[i];
      coarseF0 = f;
    }
  }

  const zoomF0 = computeZoomSpectrum(samples, sampleRate, Math.max(40, coarseF0 - 12), coarseF0 + 12, 0.05);
  const localPeaks = [];
  for (let i = 1; i < zoomF0.mags.length - 1; i++) {
    if (zoomF0.mags[i] > zoomF0.mags[i - 1] && zoomF0.mags[i] > zoomF0.mags[i + 1]) {
      localPeaks.push({ f: zoomF0.freqs[i], mag: zoomF0.mags[i] });
    }
  }
  localPeaks.sort((a, b) => b.mag - a.mag);

  const p1 = localPeaks[0] || { f: coarseF0, mag: maxMag };
  const p2 = localPeaks.find(p => Math.abs(p.f - p1.f) >= 0.25 && Math.abs(p.f - p1.f) <= 10 && p.mag > p1.mag * 0.18) || p1;

  const f0a = Math.min(p1.f, p2.f);
  const f0b = Math.max(p1.f, p2.f);
  const f0 = p1.f;
  const doubletDelta = Number(Math.abs(f0b - f0a).toFixed(2));

  let f1 = f0 * 2.75, f1Mag = 0;
  for (let i = 0; i < wideSpec.freqs.length; i++) {
    const f = wideSpec.freqs[i];
    if (f >= f0 * 1.8 && f <= f0 * 3.8 && wideSpec.mags[i] > f1Mag) {
      f1Mag = wideSpec.mags[i];
      f1 = f;
    }
  }
  const f1Ratio = f1 / f0;

  let num = 0, den = 0;
  for (let i = 0; i < wideSpec.freqs.length; i++) {
    num += wideSpec.freqs[i] * wideSpec.mags[i];
    den += wideSpec.mags[i];
  }
  const centroid = den > 0 ? num / den : f0;

  const schroeder = computeSchroederRT60(samples, sampleRate);
  const qFactor = Math.round((Math.PI * f0 * schroeder.rt60) / 6.91);

  const envStep = Math.floor(sampleRate / 100);
  const envLen = Math.floor(samples.length / envStep);
  const env = new Float32Array(envLen);
  let meanEnv = 0;
  for (let i = 0; i < envLen; i++) {
    let acc = 0;
    for (let j = 0; j < envStep; j++) acc += Math.abs(samples[i * envStep + j]);
    env[i] = acc / envStep;
    meanEnv += env[i];
  }
  meanEnv /= Math.max(1, envLen);
  for (let i = 0; i < envLen; i++) env[i] -= meanEnv;
  const beatSpec = computeZoomSpectrum(env, 100, 0.25, 12.0, 0.1);

  const noteInfo = freqToNoteInfo(f0);
  const metrics = {
    f0: Number(f0.toFixed(2)),
    f0a: Number(f0a.toFixed(2)),
    f0b: Number(f0b.toFixed(2)),
    doubletDelta,
    rt60: schroeder.rt60,
    qFactor,
    f1: Number(f1.toFixed(1)),
    f1Ratio: Number(f1Ratio.toFixed(2)),
    centroid: Number(centroid.toFixed(1)),
    noteInfo
  };

  const evaluation = evaluateBowlAcoustics(metrics);

  return {
    timestamp: new Date().toISOString(),
    metrics,
    evaluation,
    chartsData: {
      wideSpec,
      zoomF0,
      schroeder,
      beatSpec,
      waveformPreview: downsampleWaveform(samples, 600)
    }
  };
}

function downsampleWaveform(samples, targetPoints) {
  const step = Math.max(1, Math.floor(samples.length / targetPoints));
  const pts = [];
  for (let i = 0; i < samples.length; i += step) {
    let peak = 0;
    for (let j = 0; j < step && i + j < samples.length; j++) {
      const v = Math.abs(samples[i + j]);
      if (v > peak) peak = v;
    }
    pts.push(peak);
  }
  return pts;
}

function generateSyntheticBowlSignal() {
  const sr = 48000;
  const duration = 10;
  const N = sr * duration;
  const buf = new Float32Array(N);
  for (let i = 0; i < N; i++) {
    const t = i / sr;
    const attack = Math.min(1, t / 0.03);
    const env0 = Math.exp(-t / 4.2);
    const env1 = Math.exp(-t / 1.8);
    const s0a = 0.55 * Math.sin(2 * Math.PI * 212.0 * t);
    const s0b = 0.45 * Math.sin(2 * Math.PI * 213.25 * t);
    const s1 = 0.22 * Math.sin(2 * Math.PI * 584.0 * t);
    const noise = (Math.random() - 0.5) * 0.002;
    buf[i] = attack * ((s0a + s0b) * env0 + s1 * env1) + noise;
  }
  return { samples: buf, sampleRate: sr };
}
