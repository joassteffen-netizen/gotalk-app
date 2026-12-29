"use strict";

// PIN-geschützter Edit-Modus. Nutzt config, media, play() usw. aus app.js.

const $ = (id) => document.getElementById(id);

const AUDIO_TYPES = { mp3: "audio/mpeg", m4a: "audio/mp4", wav: "audio/wav" };
const IMAGE_TYPES = { png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", webp: "image/webp" };
const MAX_IMAGE_SIZE = 1000; // Pixel – größere Fotos werden verkleinert

/* ---------- Speichern ---------- */

// Speichert zuerst in IndexedDB und übernimmt die Änderung erst danach in die laufende App
async function commit(newConfig, changes = [], replaceAll = false) {
  await db.save(newConfig, changes, replaceAll);
  stopPlayback();
  config = newConfig;
  if (replaceAll) {
    for (const store of ["audio", "images"]) {
      for (const key of [...media[store].keys()]) setMedia(store, key, null);
    }
    sentence = [];
    currentPageId = null;
  }
  for (const { store, key, blob } of changes) setMedia(store, key, blob);
  // Geänderte Kacheln in der Satzleiste aktualisieren, gelöschte entfernen
  sentence = sentence.map((tile) => findTile(config, tile.id)).filter(Boolean);
  renderAll();
  // Browser bitten, die Daten nicht automatisch aufzuräumen
  navigator.storage?.persist?.().catch(() => {});
}

function saveErrorText(error) {
  console.error(error);
  return error?.name === "QuotaExceededError"
    ? "Der Speicher ist voll. Bitte eine kleinere Datei wählen."
    : "Speichern hat nicht funktioniert.";
}

function showError(id, text = "") {
  $(id).textContent = text;
  $(id).hidden = !text;
}

/* ---------- PIN und Modus ---------- */

function setEditing(on) {
  stopPlayback();
  editing = on;
  document.body.classList.toggle("editing", on);
  $("edit-bar").hidden = !on;
  $("btn-edit").hidden = on;
  renderAll();
}

$("btn-edit").addEventListener("click", () => {
  $("pin-form").reset();
  showError("pin-error");
  $("pin-dialog").showModal();
});

$("pin-form").addEventListener("submit", (event) => {
  event.preventDefault();
  if ($("pin-input").value !== String(config.meta.pinLock ?? "1234")) {
    $("pin-input").value = "";
    $("pin-input").focus();
    showError("pin-error", "Falsche PIN.");
    return;
  }
  $("pin-dialog").close();
  setEditing(true);
});

$("btn-edit-done").addEventListener("click", () => setEditing(false));
$("edit-page").addEventListener("change", (event) => showPage(event.target.value));

for (const button of document.querySelectorAll("[data-close]")) {
  button.addEventListener("click", () => button.closest("dialog").close());
}

/* ---------- Kachel bearbeiten und hinzufügen ---------- */

// draft.audio / draft.image: undefined = unverändert, null = entfernen, Blob = neu
let draft = null;

// Ohne crypto.randomUUID(): das fehlt, wenn die App per http im Heimnetz geöffnet wird
function newTileId() {
  let id;
  do {
    id = `t-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
  } while (findTile(config, id));
  return id;
}

// newOnPage: ID der Seite, auf der die Kachel beim Speichern neu angelegt wird
function openTileEditor(tile, newOnPage = null) {
  const isNav = tile.action === "nav";
  draft = {
    tile,
    newOnPage,
    audioUrl: media.audio.get(audioKey(tile)),
    imageUrl: media.images.get(imageKey(tile)),
    tempUrls: [],
  };
  $("tile-form").reset();
  $("tile-label").value = tile.label;
  $("tile-speak").value = tile.speak ?? "";
  $("tile-color").value = tile.color ?? "#ffffff";
  $("tile-sentence").checked = goesToSentence(tile);
  $("tile-hide-label").checked = Boolean(tile.hideLabel);
  // Navigationskacheln wechseln die Seite: kein Sprechtext, keine Satzleiste
  $("tile-speak-row").hidden = isNav;
  $("tile-sentence-row").hidden = isNav;
  $("tile-heading").textContent = newOnPage ? "Neue Kachel" : "Kachel bearbeiten";
  // Die Core-Leiste ist fest: ihre Kacheln lassen sich ändern, aber nicht löschen
  $("tile-delete").hidden = Boolean(newOnPage) || config.coreBar.includes(tile);
  showError("tile-error");
  renderDraft();
  $("tile-dialog").showModal();
  $("tile-dialog").scrollTop = 0;
}

$("btn-add-tile").addEventListener("click", () => {
  openTileEditor({ id: newTileId(), label: "", color: "#ffffff" }, currentPageId);
});

// Formularwerte auf eine Kopie der Kachel übertragen
function tileFromForm() {
  const tile = { ...draft.tile };
  tile.label = $("tile-label").value.trim();
  tile.color = $("tile-color").value;
  tile.hideLabel = $("tile-hide-label").checked;
  if (tile.action !== "nav") {
    tile.speak = $("tile-speak").value.trim();
    tile.addToSentence = $("tile-sentence").checked;
  }
  return tile;
}

function renderDraft() {
  const tile = tileFromForm();
  fillTile($("tile-preview"), tile, draft.imageUrl ?? null); // null: kein Bild, auch nicht das gespeicherte
  $("audio-status").textContent = draft.audioUrl ? "Audio-Datei vorhanden" : "Keine Audio-Datei";
  $("audio-remove").disabled = !draft.audioUrl;
  $("audio-play").disabled = !draft.audioUrl && (tile.action === "nav" || !spokenText(tile));
  $("image-status").textContent = draft.imageUrl ? "Bild vorhanden" : "Kein Bild – der Text wird angezeigt";
  $("image-remove").disabled = !draft.imageUrl;
}

function setDraftFile(kind, blob) {
  const url = blob ? URL.createObjectURL(blob) : undefined;
  if (url) draft.tempUrls.push(url);
  draft[kind] = blob;
  draft[`${kind}Url`] = url;
  renderDraft();
}

// Dateityp über die Endung bestimmen (Windows meldet nicht immer einen MIME-Typ)
function typeOf(file, types) {
  return types[file.name.split(".").pop().toLowerCase()];
}

async function prepareImage(file, type) {
  const url = URL.createObjectURL(file);
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    const scale = MAX_IMAGE_SIZE / Math.max(image.naturalWidth, image.naturalHeight);
    if (scale >= 1) return new Blob([file], { type });
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
    canvas.getContext("2d").drawImage(image, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, type, 0.9));
    if (!blob) throw new Error("Bild konnte nicht verkleinert werden");
    return blob;
  } finally {
    URL.revokeObjectURL(url);
  }
}

$("tile-form").addEventListener("input", (event) => {
  if (event.target.type !== "file") renderDraft();
});

$("audio-file").addEventListener("change", (event) => {
  const file = event.target.files[0];
  event.target.value = ""; // gleiche Datei erneut wählbar machen
  if (!file) return;
  const type = typeOf(file, AUDIO_TYPES);
  if (!type || !file.size) {
    showError("tile-error", "Bitte eine MP3-, M4A- oder WAV-Datei wählen.");
    return;
  }
  showError("tile-error");
  stopPlayback();
  setDraftFile("audio", new Blob([file], { type }));
});

$("image-file").addEventListener("change", async (event) => {
  const file = event.target.files[0];
  event.target.value = "";
  if (!file) return;
  const type = typeOf(file, IMAGE_TYPES);
  if (!type) {
    showError("tile-error", "Bitte ein PNG-, JPG- oder WEBP-Bild wählen.");
    return;
  }
  showError("tile-error");
  const target = draft;
  $("tile-save").disabled = true; // nicht speichern, solange das Bild noch verarbeitet wird
  try {
    const blob = await prepareImage(file, type);
    if (draft === target) setDraftFile("image", blob);
  } catch (error) {
    console.error(error);
    if (draft === target) showError("tile-error", "Dieses Bild kann nicht gelesen werden.");
  } finally {
    $("tile-save").disabled = false;
  }
});

$("audio-remove").addEventListener("click", () => {
  stopPlayback();
  setDraftFile("audio", null);
});
$("image-remove").addEventListener("click", () => setDraftFile("image", null));

$("audio-play").addEventListener("click", async () => {
  showError("tile-error");
  const target = draft;
  const audioOk = await playParts([{ url: draft.audioUrl, text: spokenText(tileFromForm()) }]);
  if (!audioOk && draft === target) {
    showError("tile-error", "Diese Audio-Datei kann nicht abgespielt werden.");
  }
});

$("tile-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const tile = tileFromForm();
  if (!tile.label) {
    showError("tile-error", "Bitte einen Kachel-Text eingeben.");
    return;
  }
  const changes = [];
  if (draft.audio !== undefined) changes.push({ store: "audio", key: audioKey(tile), blob: draft.audio });
  if (draft.image !== undefined) changes.push({ store: "images", key: imageKey(tile), blob: draft.image });

  const { newOnPage } = draft;
  const newConfig = structuredClone(config);
  if (newOnPage) newConfig.pages.find((page) => page.id === newOnPage).tiles.push(tile);
  else Object.assign(findTile(newConfig, tile.id), tile);
  $("tile-save").disabled = true;
  try {
    await commit(newConfig, changes);
    $("tile-dialog").close();
    if (newOnPage) el.grid.lastElementChild.scrollIntoView();
  } catch (error) {
    showError("tile-error", saveErrorText(error));
  } finally {
    $("tile-save").disabled = false;
  }
});

$("tile-dialog").addEventListener("close", () => {
  stopPlayback();
  $("tile-preview").replaceChildren();
  draft.tempUrls.forEach((url) => URL.revokeObjectURL(url));
  draft = null;
});

/* ---------- Kachel löschen ---------- */

$("tile-delete").addEventListener("click", () => {
  const { tile } = draft;
  const target = tile.action === "nav" && findPage(tile.targetPage);
  $("delete-text").textContent =
    `„${tile.label}“ wird mit Bild und Audio-Datei endgültig gelöscht.` +
    (target
      ? ` Achtung: Diese Kachel öffnet die Seite „${target.title}“. Seitenwechsel-Kacheln können in der App nicht neu angelegt werden.`
      : "");
  showError("delete-error");
  $("delete-dialog").showModal();
});

$("delete-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const { tile } = draft;
  const newConfig = structuredClone(config);
  const page = newConfig.pages.find((entry) => entry.id === currentPageId);
  page.tiles = page.tiles.filter((entry) => entry.id !== tile.id);

  // Bild und Audio nur entfernen, wenn keine andere Kachel (auch der Core-Leiste) sie benutzt
  const remaining = [newConfig.coreBar, ...newConfig.pages.map((entry) => entry.tiles)].flat();
  const changes = [];
  for (const [store, keyOf] of [["audio", audioKey], ["images", imageKey]]) {
    const key = keyOf(tile);
    if (!remaining.some((entry) => keyOf(entry) === key)) changes.push({ store, key, blob: null });
  }

  $("delete-confirm").disabled = true;
  try {
    await commit(newConfig, changes);
    $("delete-dialog").close();
    $("tile-dialog").close();
  } catch (error) {
    console.error(error);
    showError("delete-error", "Löschen hat nicht funktioniert.");
  } finally {
    $("delete-confirm").disabled = false;
  }
});

/* ---------- Stimme und Tempo ---------- */

function fillVoices(selected) {
  const voices = "speechSynthesis" in window ? speechSynthesis.getVoices() : [];
  const german = voices.filter((voice) => voice.lang.toLowerCase().startsWith("de"));
  const options = [new Option("Automatisch (Deutsch)", "")];
  for (const voice of german) options.push(new Option(voice.name, voice.name));
  if (selected && !german.some((voice) => voice.name === selected)) {
    options.push(new Option(`${selected} (hier nicht verfügbar)`, selected));
  }
  $("tts-voice").replaceChildren(...options);
  $("tts-voice").value = selected;
}

function showRate() {
  $("tts-rate-value").textContent = `${Number($("tts-rate").value).toLocaleString("de-DE")}×`;
}

function ttsFromForm() {
  return {
    ...config.meta.tts,
    voiceName: $("tts-voice").value || null,
    rate: Number($("tts-rate").value),
  };
}

$("btn-tts").addEventListener("click", () => {
  fillVoices(config.meta.tts?.voiceName ?? "");
  $("tts-rate").value = config.meta.tts?.rate ?? 1;
  showRate();
  showError("tts-error");
  $("tts-dialog").showModal();
});

$("tts-rate").addEventListener("input", showRate);

$("tts-test").addEventListener("click", () => {
  playParts([{ text: "Hallo, so klingt meine Stimme." }], ttsFromForm());
});

$("tts-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const newConfig = structuredClone(config);
  newConfig.meta.tts = ttsFromForm();
  try {
    await commit(newConfig);
    $("tts-dialog").close();
  } catch (error) {
    showError("tts-error", saveErrorText(error));
  }
});

$("tts-dialog").addEventListener("close", stopPlayback);

// Manche Browser liefern die Stimmen erst verzögert
if ("speechSynthesis" in window) {
  speechSynthesis.addEventListener?.("voiceschanged", () => {
    if ($("tts-dialog").open) fillVoices($("tts-voice").value);
  });
}
