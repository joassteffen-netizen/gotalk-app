"use strict";

// Schlanke IndexedDB-Schicht: Konfiguration (inkl. TTS-Einstellungen), Audio-Dateien und Bilder.
const db = (() => {
  const NAME = "gotalk";
  const VERSION = 1;
  const STORES = ["config", "audio", "images"];
  let opening = null;

  function open() {
    opening ??= new Promise((resolve, reject) => {
      const request = indexedDB.open(NAME, VERSION);
      request.onupgradeneeded = () => {
        for (const store of STORES) request.result.createObjectStore(store);
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    return opening;
  }

  // Führt work(tx) aus und wartet, bis die Transaktion wirklich abgeschlossen ist
  async function transact(mode, work) {
    const database = await open();
    return new Promise((resolve, reject) => {
      const tx = database.transaction(STORES, mode);
      const result = {};
      tx.oncomplete = () => resolve(result);
      tx.onabort = () => reject(tx.error);
      work(tx, result);
    });
  }

  // Liefert { config, audio: Map(key → Blob), images: Map(key → Blob) }
  function load() {
    return transact("readonly", (tx, result) => {
      tx.objectStore("config").get("current").onsuccess = (event) => {
        result.config = event.target.result ?? null;
      };
      for (const store of ["audio", "images"]) {
        result[store] = new Map();
        tx.objectStore(store).openCursor().onsuccess = (event) => {
          const cursor = event.target.result;
          if (!cursor) return;
          result[store].set(cursor.key, cursor.value);
          cursor.continue();
        };
      }
    });
  }

  // Speichert alles zusammen oder gar nichts.
  // media: [{ store: "audio" | "images", key, blob }] – blob null löscht den Eintrag
  // replaceAll: vorher alle vorhandenen Audio-Dateien und Bilder entfernen (Backup-Import)
  function save(config, media = [], replaceAll = false) {
    return transact("readwrite", (tx) => {
      if (replaceAll) for (const store of STORES) tx.objectStore(store).clear();
      tx.objectStore("config").put(config, "current");
      for (const { store, key, blob } of media) {
        if (blob) tx.objectStore(store).put(blob, key);
        else tx.objectStore(store).delete(key);
      }
    });
  }

  return { load, save };
})();
