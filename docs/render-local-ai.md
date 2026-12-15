# Open-Source-KI auf dem bestehenden Render-Dienst

Der Render-Start startet die Website und einen CPU-Modellprozess im selben Dienst. Das Modell ist standardmäßig `onnx-community/Qwen2.5-1.5B-Instruct` (Qwen2.5, Apache-2.0), quantisiert mit `q4`. Kein separater KI-Server ist nötig. Der Modellprozess hört nur auf `127.0.0.1:3001`.

## Aktivierung

1. Diese Version auf dem bestehenden Render-Dienst bereitstellen. Startbefehl bleibt `npm run start`.
2. Den im sicheren Formular erzeugten gemeinsamen Schlüssel auch in Render als `LOCAL_AI_API_KEY` hinterlegen. Er muss exakt dem Schlüssel der App entsprechen; niemals mit `VITE_` beginnen lassen.
3. Mindestens 2 GB Arbeitsspeicher einplanen, besser 4 GB. Ein kostenloser 512-MB-Dienst reicht für dieses Modell nicht. Tarifänderungen sind nicht automatisch erfolgt.
4. `https://jds-business-ai.de/api/public/local-ai` muss auf diesen Render-Dienst zeigen. Bei einer anderen Domain `LOCAL_AI_PUBLIC_URL` in den App-Geheimnissen auf die tatsächliche HTTPS-Adresse dieser Schnittstelle setzen.
5. Der erste Aufruf lädt das Modell herunter und kann länger als das Anfragelimit dauern; dann übernimmt vorübergehend die bisherige KI. Der lokale Download läuft weiter. Anschließend erneut testen.

## Optionen

- `LOCAL_AI_MODEL`: anderer Transformers.js-kompatibler ONNX-Textgenerator.
- `LOCAL_AI_CACHE_DIR`: standardmäßig `/tmp/jds-business-ai-models`. Für beständigen Cache einen eigenen Render-Datenträger einrichten und dessen Pfad setzen. Ohne Datenträger kann nach einem Neustart ein erneuter Download nötig sein.
- `LOCAL_AI_PORT`: standardmäßig `3001`; nicht öffentlich freigeben.
- `LOCAL_AI_DISABLED=1`: Modellprozess deaktivieren, Website bleibt nutzbar.

Chat, Dokumentenerstellung und die bestehende JDS-Management-API nutzen lokale Textantworten bevorzugt. Bildanhänge, sehr große Eingaben und lokale Fehler nutzen die vorhandenen externen Anbieter. Credits und Dokument-Speicherung bleiben unverändert. Das ist daher keine Garantie, dass jede Anfrage ausschließlich lokal verarbeitet wird. Die kleine CPU-KI kann insbesondere bei längeren Rechtsvorlagen schwächer und langsamer als große Cloud-Modelle sein.

## Prüfung

`node --test scripts/local-ai.test.mjs` prüft Start, Eingabegrenzen und die Anbindung aller drei bestehenden KI-Funktionen. Ein echter Modelltest wurde mit `onnx-community/Qwen2.5-0.5B-Instruct` ausgeführt; das größere Standardmodell und die Verbindung zum produktiven Render-Dienst sind erst nach dessen Bereitstellung und Schlüsselkonfiguration prüfbar.