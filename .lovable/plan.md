# Open-Source-KI direkt auf dem Render-Server

## Ziel
Chat, Dokumentenerstellung und die JDS-Management-API nutzen ein Open-Source-Sprachmodell, das innerhalb des bestehenden Render-Dienstes läuft. Es wird kein separater KI-Server und standardmäßig kein externer KI-Anbieter benötigt.

## Umsetzung
- Ein eigener lokaler Modellprozess startet zusammen mit dem vorhandenen Render-Webserver.
- Das Modell wird beim ersten Start geladen und danach im lokalen Modell-Cache wiederverwendet.
- Standard: `onnx-community/Qwen2.5-1.5B-Instruct`, quantisiert für CPU-Betrieb. Modell und Cache-Pfad bleiben über Umgebungsvariablen änderbar.
- Der Webserver nimmt Anfragen über eine geschützte interne Schnittstelle entgegen und leitet sie an das lokale Modell weiter.
- Die vorhandenen Chat-, Dokument- und JDS-Management-Funktionen verwenden diese Schnittstelle zuerst.
- Bei einem Modellfehler oder nicht unterstützten Bildanhängen bleiben die bisherigen Anbieter als Notfalllösung aktiv.
- Eingaben werden begrenzt und validiert; ein gemeinsamer geheimer Schlüssel schützt die Modell-Schnittstelle.

## Voraussetzungen und Grenzen
- Für das Standardmodell werden mindestens 2 GB RAM empfohlen; 4 GB sind für gleichzeitige Anfragen besser.
- Der erste Start kann wegen des Modell-Downloads mehrere Minuten dauern. CPU-Antworten sind langsamer als bei den bisherigen Cloud-Modellen.
- Bildverarbeitung bleibt zunächst auf der Notfalllösung; Textdateien und aus PDFs extrahierter Text laufen lokal.
- Nach einem Render-Neudownload kann der erste Start erneut länger dauern, sofern kein dauerhafter Datenträger für den Modell-Cache eingerichtet ist.

## Prüfung
- Produktionsbuild und Start der beiden Prozesse prüfen.
- Lokale Textantwort, Fehlerfall und geschützte Schnittstelle testen.
- Chat, Dokumentenerstellung und JDS-Management-Verbindung auf die neue Verarbeitung prüfen.
