/* ============================================================================
   [MODULO 1] CONFIGURAZIONE, STATO GLOBALE & UTILITÀ MUSICALI (state.js)
   ============================================================================ */
const APP_VERSION = '2.2.0';
const DB_NAME = 'TibetanBowlAcousticLabDB';
const DB_STORE = 'bowls';

const state = {
  audioCtx: null,
  analyser: null,
  micStream: null,
  isLive: false,
  isRecording: false,
  sampleRate: 48000,
  recordedSamples: null,
  currentAnalysis: null,
  archive: [],
  selectedCompareIds: []
};

const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];

function freqToNoteInfo(freq) {
  if (!freq || freq <= 0) return { note: '--', cents440: 0, cents432: 0 };
  const midi440 = 69 + 12 * Math.log2(freq / 440);
  const rounded440 = Math.round(midi440);
  const cents440 = Math.round((midi440 - rounded440) * 100);
  const noteName = NOTE_NAMES[((rounded440 % 12) + 12) % 12];
  const octave = Math.floor(rounded440 / 12) - 1;

  const midi432 = 69 + 12 * Math.log2(freq / 432);
  const cents432 = Math.round((midi432 - Math.round(midi432)) * 100);

  return {
    note: `${noteName}${octave}`,
    cents440,
    cents432
  };
}
