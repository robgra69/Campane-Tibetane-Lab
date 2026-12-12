/* ============================================================================
   [MODULO 4] DATABASE INDEXEDDB, ARCHIVIO, EXPORT CSV/JSON & CONFRONTO (db.js)
   ============================================================================ */

function openDB() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = e => {
      const db = e.target.result;
      if (!db.objectStoreNames.contains(DB_STORE)) {
        db.createObjectStore(DB_STORE, { keyPath: 'id' });
      }
    };
    req.onsuccess = e => resolve(e.target.result);
    req.onerror = e => reject(e.target.error);
  });
}

async function loadArchiveFromDB() {
  try {
    const db = await openDB();
    const tx = db.transaction(DB_STORE, 'readonly');
    const store = tx.objectStore(DB_STORE);
    const req = store.getAll();
    req.onsuccess = () => {
      state.archive = req.result || [];
      renderArchiveTable();
      renderCompareChecklist();
    };
  } catch (err) {
    console.warn('IndexedDB non disponibile, uso memoria temporanea:', err);
  }
}

async function saveBowlToDB(record) {
  state.archive.unshift(record);
  try {
    const db = await openDB();
    const tx = db.transaction(DB_STORE, 'readwrite');
    tx.objectStore(DB_STORE).put(record);
  } catch (err) {
    console.error('Errore salvataggio DB:', err);
  }
  renderArchiveTable();
  renderCompareChecklist();
}

async function deleteBowlFromDB(id) {
  state.archive = state.archive.filter(b => b.id !== id);
  try {
    const db = await openDB();
    const tx = db.transaction(DB_STORE, 'readwrite');
    tx.objectStore(DB_STORE).delete(id);
  } catch (err) {
    console.error('Errore eliminazione DB:', err);
  }
  renderArchiveTable();
  renderCompareChecklist();
}

function renderArchiveTable() {
  const tbody = document.getElementById('archiveTableBody');
  if (!state.archive.length) {
    tbody.innerHTML = '<tr><td colspan="9" style="text-align:center; color:var(--text-muted);">Nessuna campana salvata in archivio.</td></tr>';
    return;
  }
  tbody.innerHTML = state.archive.map(b => `
    <tr>
      <td><strong>${b.name}</strong><br><span style="font-size:0.76rem; color:var(--text-muted);">${b.diameter || '-'} cm | ${b.weight || '-'} g</span></td>
      <td>${b.type}</td>
      <td><strong>${b.metrics.f0} Hz</strong> (${b.metrics.noteInfo.note})</td>
      <td>${b.metrics.f0a} / ${b.metrics.f0b} Hz<br><span style="font-size:0.76rem; color:var(--accent-cyan);">Δf = ${b.metrics.doubletDelta} Hz</span></td>
      <td>${b.metrics.rt60} s</td>
      <td>${b.metrics.qFactor}</td>
      <td><span class="score-pill" style="font-size:0.8rem;">${b.evaluation.totalScore}/100</span></td>
      <td style="max-width:260px; font-size:0.8rem; color:var(--text-secondary);">${b.notes || b.evaluation.summary}</td>
      <td class="no-print">
        <button class="btn" style="padding:4px 8px; font-size:0.78rem;" onclick="loadBowlIntoView('${b.id}')">Carica</button>
        <button class="btn btn-danger" style="padding:4px 8px; font-size:0.78rem;" onclick="deleteBowlFromDB('${b.id}')">Elimina</button>
      </td>
    </tr>
  `).join('');
}

function loadBowlIntoView(id) {
  const bowl = state.archive.find(b => b.id === id);
  if (!bowl) return;
  state.currentAnalysis = bowl;
  document.getElementById('bowlName').value = bowl.name;
  document.getElementById('bowlDiameter').value = bowl.diameter || '';
  document.getElementById('bowlWeight').value = bowl.weight || '';
  document.getElementById('bowlType').value = bowl.type;
  document.getElementById('malletType').value = bowl.mallet || '';
  document.getElementById('bowlNotes').value = bowl.notes || '';
  updateAnalysisUI(bowl);
  document.querySelector('[data-tab="tab-measure"]').click();
}

function exportArchiveCSV() {
  if (!state.archive.length) {
    alert('Nessun dato in archivio da esportare.');
    return;
  }
  const headers = ['Nome', 'Tipologia', 'Diametro_cm', 'Peso_g', 'Fondamentale_Hz', 'Nota', 'f0a_Hz', 'f0b_Hz', 'Battimento_Delta_Hz', 'RT60_s', 'Fattore_Q', 'Armonico_f1_Hz', 'Centroide_Hz', 'Punteggio', 'Valutazione', 'Note_Personali'];
  const rows = state.archive.map(b => [
    `"${(b.name || '').replace(/"/g, '""')}"`,
    `"${b.type}"`,
    b.diameter || '',
    b.weight || '',
    b.metrics.f0,
    b.metrics.noteInfo.note,
    b.metrics.f0a,
    b.metrics.f0b,
    b.metrics.doubletDelta,
    b.metrics.rt60,
    b.metrics.qFactor,
    b.metrics.f1,
    b.metrics.centroid,
    b.evaluation.totalScore,
    `"${(b.evaluation.summary || '').replace(/"/g, '""')}"`,
    `"${(b.notes || '').replace(/"/g, '""')}"`
  ].join(';'));

  const csvContent = '\uFEFF' + [headers.join(';'), ...rows].join('\n');
  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `Archivio_Campane_Tibetane_${new Date().toISOString().slice(0, 10)}.csv`;
  a.click();
  URL.revokeObjectURL(url);
}

function exportArchiveJSON() {
  const blob = new Blob([JSON.stringify(state.archive, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `Backup_AcousticLab_${new Date().toISOString().slice(0, 10)}.json`;
  a.click();
  URL.revokeObjectURL(url);
}

function renderCompareChecklist() {
  const container = document.getElementById('compareCheckboxes');
  if (!state.archive.length) {
    container.innerHTML = '<div style="color:var(--text-muted); font-size:0.88rem;">Salva almeno 2 campane in archivio per attivare il confronto.</div>';
    return;
  }
  container.innerHTML = state.archive.map(b => `
    <label style="display:flex; align-items:center; gap:10px; background:var(--bg-elevated); padding:10px; border-radius:6px; cursor:pointer;">
      <input type="checkbox" value="${b.id}" onchange="handleCompareSelection()" style="width:auto;">
      <span><strong>${b.name}</strong> — ${b.metrics.f0} Hz (${b.metrics.noteInfo.note}) | Q: ${b.metrics.qFactor} | RT60: ${b.metrics.rt60}s</span>
    </label>
  `).join('');
}

function handleCompareSelection() {
  const checked = Array.from(document.querySelectorAll('#compareCheckboxes input:checked')).slice(0, 4);
  const selected = checked.map(cb => state.archive.find(b => b.id === cb.value)).filter(Boolean);
  drawRadarComparison(selected);

  const box = document.getElementById('pairingAnalysisBox');
  const details = document.getElementById('pairingDetails');
  if (selected.length >= 2) {
    box.style.display = 'block';
    const sorted = [...selected].sort((a, b) => a.metrics.f0 - b.metrics.f0);
    const lines = [];
    for (let i = 0; i < sorted.length - 1; i++) {
      const fLow = sorted[i].metrics.f0;
      const fHigh = sorted[i + 1].metrics.f0;
      const diff = (fHigh - fLow).toFixed(2);
      const ratio = (fHigh / fLow).toFixed(3);
      let intervalType = 'Intervallo libero';
      if (diff <= 14) intervalType = `Battimento Binaurale Acustico (${diff} Hz)`;
      else if (Math.abs(ratio - 1.5) < 0.04) intervalType = 'Quinta Giusta (3:2 - Armonia profonda)';
      else if (Math.abs(ratio - 2.0) < 0.05) intervalType = 'Ottava (2:1 - Fusione totale)';
      else if (Math.abs(ratio - 1.25) < 0.04) intervalType = 'Terza Maggiore (5:4 - Apertura)';
      lines.push(`• <strong>${sorted[i].name}</strong> (${fLow} Hz) + <strong>${sorted[i + 1].name}</strong> (${fHigh} Hz) → Δf = ${diff} Hz | Rapporto ${ratio}x → <em>${intervalType}</em>`);
    }
    details.innerHTML = lines.join('<br>');
  } else {
    box.style.display = 'none';
  }
}
