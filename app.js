"use strict";

const el = {
  sentence: document.getElementById("sentence"),
  speak: document.getElementById("btn-speak"),
  back: document.getElementById("btn-back"),
  clear: document.getElementById("btn-clear"),
  title: document.getElementById("page-title"),
  message: document.getElementById("message"),
  grid: document.getElementById("grid"),
  coreBar: document.getElementById("core-bar"),
  edit: document.getElementById("btn-edit"),
  editPage: document.getElementById("edit-page"),
};

let config = null;
let sentence = [];
let editing = false;
let currentPageId = null;
const media = { audio: new Map(), images: new Map() }; // Schlüssel → Object-URL der Datei aus IndexedDB
let currentUtterance = null; // Referenz halten, sonst brechen manche Browser die Ausgabe ab

/* ---------- Hilfen ---------- */

function showMessage(text) {
  el.message.textContent = text;
  el.message.hidden = !text;
}

function findPage(id) {
  return config.pages.find((page) => page.id === id);
}

function findTile(cfg, id) {
  return [cfg.coreBar, ...cfg.pages.map((page) => page.tiles ?? [])].flat().find((tile) => tile.id === id);
}

const audioKey = (tile) => tile.audioKey ?? `audio-${tile.id}`;
const imageKey = (tile) => `image-${tile.id}`;
const spokenText = (tile) => tile.speak || tile.label;

// Satzanfänge der Core-Leiste („Ich möchte“) gehören ohne eigene Einstellung ebenfalls in den Satz
const goesToSentence = (tile) => tile.addToSentence ?? tile.role === "starter";

function setMedia(store, key, blob) {
  const oldUrl = media[store].get(key);
  if (oldUrl) URL.revokeObjectURL(oldUrl);
  if (blob) media[store].set(key, URL.createObjectURL(blob));
  else media[store].delete(key);
}

// Schwarz oder Weiß – je nachdem, was auf der Kachelfarbe (#rrggbb) mehr Kontrast hat
function textColorFor(hex) {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  const luminance = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  return luminance > 0.179 ? "#000" : "#fff";
}

function applyColor(node, color = "#ffffff") {
  node.style.backgroundColor = color;
  node.style.color = textColorFor(color);
}

/* ---------- Wiedergabe: eigene Audio-Datei, sonst Sprachausgabe ---------- */

function pickVoice({ voiceName }, language) {
  const voices = speechSynthesis.getVoices();
  const normalize = (lang) => lang.replace("_", "-").toLowerCase();
  return (
    voices.find((v) => voiceName && v.name === voiceName) ||
    voices.find((v) => normalize(v.lang) === language.toLowerCase()) ||
    voices.find((v) => normalize(v.lang).startsWith("de")) ||
    null
  );
}

const player = new Audio();
let playRun = 0; // erhöht sich bei jedem Start/Stopp und beendet so ältere Abläufe

function stopPlayback() {
  playRun++;
  player.pause();
  if ("speechSynthesis" in window) speechSynthesis.cancel();
}

// Löst mit true auf, wenn die Datei bis zum Ende lief, sonst mit false
function playAudio(url) {
  return new Promise((resolve) => {
    player.onended = () => resolve(true);
    player.onerror = () => resolve(false);
    player.src = url;
    player.play().then(() => showMessage(""), () => resolve(false));
  });
}

function speak(text, tts = config.meta.tts ?? {}) {
  if (!("speechSynthesis" in window)) {
    showMessage("Dieser Browser unterstützt keine Sprachausgabe.");
    return Promise.resolve();
  }

  const language = config.meta.language ?? "de-DE";
  const utterance = new SpeechSynthesisUtterance(text);
  const voice = pickVoice(tts, language);
  if (voice) utterance.voice = voice;
  utterance.lang = voice ? voice.lang : language;
  utterance.rate = tts.rate ?? 1;
  utterance.pitch = tts.pitch ?? 1;

  return new Promise((resolve) => {
    utterance.onstart = () => showMessage("");
    utterance.onend = resolve;
    utterance.onerror = (event) => {
      // Abbruch durch den nächsten Tastendruck ist kein Fehler
      if (event.error !== "canceled" && event.error !== "interrupted") {
        showMessage("Sprachausgabe hat nicht funktioniert.");
      }
      resolve();
    };
    currentUtterance = utterance;
    speechSynthesis.speak(utterance);
  });
}

// Spielt Teile { url?, text } nacheinander. Ergebnis false: eine Audio-Datei war nicht abspielbar.
async function playParts(parts, tts) {
  stopPlayback();
  const run = playRun;
  let audioOk = true;
  for (const { url, text } of parts) {
    const played = url ? await playAudio(url) : false;
    if (run !== playRun) return true; // inzwischen abgebrochen
    if (played) continue;
    if (url) audioOk = false;
    await speak(text, tts);
    if (run !== playRun) return audioOk;
  }
  return audioOk;
}

function play(tiles) {
  const parts = [];
  for (const tile of tiles) {
    const url = media.audio.get(audioKey(tile));
    const last = parts.at(-1);
    // Aufeinanderfolgende Wörter ohne Audio-Datei als ein Satz sprechen, das klingt flüssiger
    if (!url && last && !last.url) last.text += ` ${spokenText(tile)}`;
    else parts.push({ url, text: spokenText(tile) });
  }
  return playParts(parts);
}

/* ---------- Satzleiste ---------- */

function renderSentence() {
  el.sentence.replaceChildren(
    ...sentence.map((tile) => {
      const node = document.createElement("span");
      node.className = "sentence-tile";
      fillTile(node, tile);
      return node;
    })
  );
  el.sentence.scrollLeft = el.sentence.scrollWidth;

  const empty = sentence.length === 0;
  el.speak.disabled = empty;
  el.back.disabled = empty;
  el.clear.disabled = empty;
}

function setSentence(tiles) {
  sentence = tiles;
  renderSentence();
}

/* ---------- Kacheln und Seiten ---------- */

// Bild und Text einsetzen; ohne Bild erscheint der Text immer, auch wenn er ausgeblendet werden soll
function fillTile(node, tile, imageUrl = media.images.get(imageKey(tile))) {
  const showLabel = !imageUrl || !tile.hideLabel;
  const parts = [];
  if (imageUrl) {
    const image = document.createElement("img");
    image.className = "tile-image";
    image.alt = showLabel ? "" : tile.label;
    image.draggable = false;
    image.src = imageUrl;
    parts.push(image);
  }
  if (showLabel) {
    const label = document.createElement("span");
    label.className = "tile-label";
    label.textContent = tile.label;
    parts.push(label);
  }
  node.replaceChildren(...parts);
  applyColor(node, tile.color);
}

function onTileTap(tile) {
  if (editing) {
    openTileEditor(tile);
  } else if (tile.action === "nav") {
    // Seitenwechsel ist stumm, außer es ist eine Audio-Datei hinterlegt
    if (media.audio.has(audioKey(tile))) play([tile]);
    showPage(tile.targetPage);
  } else if (goesToSentence(tile)) {
    setSentence([...sentence, tile]);
  } else {
    play([tile]);
  }
}

function createTile(tile) {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "tile";
  fillTile(button, tile);
  if (tile.action === "nav") {
    button.classList.add("tile-nav");
    button.disabled = !editing && !findPage(tile.targetPage); // Zielseite existiert (noch) nicht
  }
  button.addEventListener("click", () => onTileTap(tile));
  return button;
}

function showPage(id) {
  const page = findPage(id);
  if (!page) return;
  const { cols, rows } = page.grid;
  currentPageId = id;
  el.editPage.value = id;
  el.title.textContent = page.title;
  el.grid.style.gridTemplateColumns = `repeat(${cols}, minmax(0, 1fr))`;
  el.grid.style.gridTemplateRows = `repeat(${rows}, minmax(72px, 1fr))`;
  el.grid.replaceChildren(...page.tiles.map(createTile));
  el.grid.scrollTop = 0;
}

function renderAll() {
  el.editPage.replaceChildren(...config.pages.map((page) => new Option(page.title, page.id)));
  el.coreBar.replaceChildren(...config.coreBar.map(createTile));
  renderSentence();
  showPage(currentPageId ?? config.pages[0].id);
}

/* ---------- Start ---------- */

el.speak.addEventListener("click", () => play(sentence));
el.back.addEventListener("click", () => setSentence(sentence.slice(0, -1)));
el.clear.addEventListener("click", () => setSentence([]));

// Gespeicherten Stand laden; null, wenn noch nichts gespeichert wurde
async function loadStored() {
  const stored = await db.load();
  for (const store of ["audio", "images"]) {
    for (const [key, blob] of stored[store]) setMedia(store, key, blob);
  }
  return stored.config;
}

async function init() {
  let storageFailed = false;
  try {
    config = await loadStored();
  } catch (error) {
    // Ohne Speicher bleibt die App mit den Startdaten benutzbar
    console.error(error);
    storageFailed = true;
  }

  if (!config) config = await loadDefaults();
  if (!config) return;

  // Stimmenliste früh anstoßen, manche Browser laden sie verzögert
  if ("speechSynthesis" in window) speechSynthesis.getVoices();

  renderAll();
  el.edit.hidden = false;
  if (storageFailed) showMessage("Gespeicherte Änderungen konnten nicht geladen werden.");
}

async function loadDefaults() {
  try {
    const response = await fetch("default-config.json", { cache: "no-cache" });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    return await response.json();
  } catch (error) {
    console.error(error);
    showMessage(
      location.protocol === "file:"
        ? "Bitte die App über einen lokalen Webserver öffnen (nicht per Doppelklick auf index.html)."
        : "Die Konfiguration (default-config.json) konnte nicht geladen werden."
    );
    return null;
  }
}

init();
