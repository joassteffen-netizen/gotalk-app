# GoTalk-App (80/20 MVP)

## Ziel
Lokale Kommunikationsapp (AAC) angelehnt an GoTalk für ein Familienmitglied.
Fokus: große Touch-Ziele, hoher Kontrast, einfache Bedienung, wenig Komplexität.

## Tech-Stack
- Vanilla HTML, CSS, JavaScript (keine Frameworks, kein Build-Schritt).
- Sprache im UI: Deutsch (`de-DE`).
- Speicher: `default-config.json` als Startdaten, danach `IndexedDB` für Seiten, Einstellungen und eigene Audio-Dateien.

## 80/20-Funktionsumfang
- Feste Core-Leiste (z. B. Ja, Nein, Hilfe, Pause, Ich möchte).
- Rasterseiten (z. B. 2x2 bis 4x4) mit Seitenwechsel (Start, Essen, Orte, Gefühle).
- Satzleiste oben (Kacheln sammeln, „Sprechen“, „Zurück“, „Leeren“).
- Audio: eigene Tonspur aus IndexedDB bevorzugen (Upload/Aufnahme), sonst deutsche Web-Speech-API (Stimme & Tempo wählbar).
- PIN-geschützter Edit-Modus (Standard-PIN: 1234) zum Ändern von Text, Farbe und Audio.
- Backup als JSON-Export / Import.

## Bewusst NICHT im MVP
- Keine Szenen-Hotspots, kein Taster-Scanning, keine automatische Grammatik-/Gegensätze-Engine, kein Cloud-Sync, kein komplexes Service-Worker-Caching am Anfang.

## Arbeitsweise (API-Kosten schonen)
- Kleine, abgeschlossene Änderungen pro Auftrag.
- Nach jedem getesteten Schritt im Chat `/clear` nutzen.
