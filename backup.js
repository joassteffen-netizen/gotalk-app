"use strict";

// Backup als JSON-Datei exportieren und importieren. Nutzt commit(), $() usw. aus edit.js.

const BACKUP_FORMAT = "gotalk-backup";
const BACKUP_VERSION = 1;
const BACKUP_TYPES = { audio: Object.values(AUDIO_TYPES), images: Object.values(IMAGE_TYPES) };

let pendingBackup = null; // geprüftes Backup { config, changes }, das auf Bestätigung wartet

/* ---------- Export ---------- */

function blobToBase64(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result.slice(reader.result.indexOf(",") + 1));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

async function createBackup() {
  const stored = await db.load();
  const backup = {
    format: BACKUP_FORMAT,
    version: BACKUP_VERSION,
    createdAt: new Date().toISOString(),
    config, // aus der laufenden App: vor der ersten Änderung ist in IndexedDB noch nichts gespeichert
    audio: {},
    images: {},
  };
  for (const store of ["audio", "images"]) {
    for (const [key, blob] of stored[store]) {
      backup[store][key] = { type: blob.type, data: await blobToBase64(blob) };
    }
  }
  return new Blob([JSON.stringify(backup)], { type: "application/json" });
}

function download(blob, name) {
  const link = document.createElement("a");
  link.href = URL.createObjectURL(blob);
  link.download = name;
  document.body.append(link);
  link.click();
  link.remove();
  // Manche Browser lesen die Datei erst verzögert
  setTimeout(() => URL.revokeObjectURL(link.href), 60000);
}

function backupFileName() {
  const now = new Date();
  const two = (number) => String(number).padStart(2, "0");
  const date = `${now.getFullYear()}-${two(now.getMonth() + 1)}-${two(now.getDate())}`;
  return `gotalk-backup-${date}-${two(now.getHours())}${two(now.getMinutes())}.json`;
}

/* ---------- Import ---------- */

const isObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
const isText = (value) => typeof value === "string" && value !== "";
const isCount = (value) => Number.isInteger(value) && value > 0;

function isValidTile(tile) {
  return (
    isObject(tile) &&
    isText(tile.id) &&
    isText(tile.label) &&
    (tile.color === undefined || /^#[0-9a-f]{6}$/i.test(tile.color))
  );
}

function isValidPage(page) {
  return (
    isObject(page) &&
    isText(page.id) &&
    isText(page.title) &&
    isCount(page.grid?.cols) &&
    isCount(page.grid?.rows) &&
    Array.isArray(page.tiles) &&
    page.tiles.every(isValidTile)
  );
}

function isValidConfig(cfg) {
  return (
    isObject(cfg) &&
    isObject(cfg.meta) &&
    Array.isArray(cfg.coreBar) &&
    cfg.coreBar.every(isValidTile) &&
    Array.isArray(cfg.pages) &&
    cfg.pages.length > 0 &&
    cfg.pages.every(isValidPage)
  );
}

// Prüft die Datei vollständig, bevor am gespeicherten Stand etwas geändert wird
async function readBackup(file) {
  const backup = JSON.parse(await file.text());
  if (backup?.format !== BACKUP_FORMAT || backup.version !== BACKUP_VERSION || !isValidConfig(backup.config)) {
    throw new Error("Kein gültiges GoTalk-Backup");
  }
  const changes = [];
  for (const store of ["audio", "images"]) {
    if (!isObject(backup[store])) throw new Error(`Im Backup fehlt "${store}"`);
    for (const [key, entry] of Object.entries(backup[store])) {
      if (!BACKUP_TYPES[store].includes(entry?.type) || !isText(entry.data)) {
        throw new Error(`Ungültige Datei im Backup: ${key}`);
      }
      const bytes = Uint8Array.from(atob(entry.data), (char) => char.charCodeAt(0));
      changes.push({ store, key, blob: new Blob([bytes], { type: entry.type }) });
    }
  }
  return { config: backup.config, changes, createdAt: new Date(backup.createdAt) };
}

function describeBackup({ createdAt, changes }) {
  const date = Number.isNaN(createdAt.getTime())
    ? "unbekanntem Datum"
    : createdAt.toLocaleString("de-DE", { dateStyle: "medium", timeStyle: "short" });
  const audio = changes.filter((change) => change.store === "audio").length;
  return (
    `Backup vom ${date} (Audio-Dateien: ${audio}, Bilder: ${changes.length - audio}). ` +
    "Alle jetzigen Kacheln, Einstellungen, Audio-Dateien, Bilder und die PIN werden ersetzt."
  );
}

/* ---------- Dialog ---------- */

function showBackupState(status = "", error = "") {
  $("backup-status").textContent = status;
  showError("backup-error", error);
  $("backup-restore").hidden = !pendingBackup;
}

function setBackupBusy(busy) {
  for (const id of ["backup-export", "backup-import", "backup-restore"]) $(id).disabled = busy;
}

$("btn-backup").addEventListener("click", () => {
  pendingBackup = null;
  showBackupState();
  $("backup-dialog").showModal();
});

$("backup-export").addEventListener("click", async () => {
  pendingBackup = null;
  showBackupState("Backup wird erstellt …");
  setBackupBusy(true);
  try {
    download(await createBackup(), backupFileName());
    showBackupState("Backup erstellt. Bitte prüfen, ob die Datei gespeichert wurde.");
  } catch (error) {
    console.error(error);
    showBackupState("", "Das Backup konnte nicht erstellt werden.");
  } finally {
    setBackupBusy(false);
  }
});

$("backup-import").addEventListener("click", () => $("backup-file").click());

$("backup-file").addEventListener("change", async (event) => {
  const file = event.target.files[0];
  event.target.value = ""; // gleiche Datei erneut wählbar machen
  if (!file) return;
  pendingBackup = null;
  showBackupState("Backup wird geprüft …");
  setBackupBusy(true);
  try {
    pendingBackup = await readBackup(file);
    showBackupState(describeBackup(pendingBackup));
  } catch (error) {
    console.error(error);
    showBackupState("", "Diese Datei ist kein gültiges GoTalk-Backup. Es wurde nichts geändert.");
  } finally {
    setBackupBusy(false);
  }
});

$("backup-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  if (!pendingBackup) return;
  const { config: newConfig, changes } = pendingBackup;
  setBackupBusy(true);
  try {
    await commit(newConfig, changes, true);
    pendingBackup = null;
    showBackupState("Backup wurde wiederhergestellt.");
  } catch (error) {
    console.error(error);
    showBackupState(
      "",
      error?.name === "QuotaExceededError"
        ? "Der Speicher reicht für dieses Backup nicht aus. Es wurde nichts geändert."
        : "Wiederherstellen hat nicht funktioniert. Es wurde nichts geändert."
    );
  } finally {
    setBackupBusy(false);
  }
});
