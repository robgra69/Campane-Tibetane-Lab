# Campane Tibetane Acoustic Lab Pro - Build APK con GitHub

Questo pacchetto contiene tutto il necessario per generare automaticamente il file `.apk` per Android tramite **GitHub Actions**, senza dover installare Android Studio sul tuo PC.

## Procedura passo-passo (3 minuti)

1. **Estrai questo file ZIP** sul tuo computer (vedrai la cartella `www/`, `package.json`, `capacitor.config.json` e la cartella nascosta `.github/workflows/build-apk.yml`).
2. **Crea un nuovo repository su GitHub** (es. `campane-tibetane-app`, pubblico o privato).
3. **Carica tutti i file estratti** nel repository:
   - Assicurati che nel repository sia presente anche il file `.github/workflows/build-apk.yml` (se carichi da browser GitHub, usa *"Add file -> Upload files"* trascinando l'intero contenuto della cartella estratta, inclusa la cartella `.github`).
4. **Avvia la compilazione automatica**:
   - Appena carichi i file su `main`, GitHub avvia in automatico il workflow **Build Android APK** nella scheda **Actions** del repository.
   - Attendi circa 2-3 minuti finché compare la spunta verde.
5. **Scarica e installa l'APK sul telefono**:
   - Entra nel run completato dentro la scheda **Actions**, scorri fino a **Artifacts** e scarica **`Campane-Tibetane-Lab-APK`**.
   - Estrai `app-debug.apk`, trasferiscilo sul telefono Android e installalo.
