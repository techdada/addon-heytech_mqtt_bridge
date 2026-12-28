## 2.0.2

- Version in der Home-Assistant-Add-on-Konfiguration config.yaml auf 2.0.2 angehoben; Anwendung und Versionsdokumentation angeglichen.

## 2.0.1

- Add-on-Version und Anwendung konsistent auf 2.0.1 angehoben, damit Home Assistant den neuen Entwicklungsstand als Update erkennt.

## 2.0.0

- `master` ist der Entwicklungszweig für 2.0; Geräteprogrammierung und die Anwendung lokaler Kanalentwürfe sind noch nicht freigegeben.

- Deutsche Weboberfläche ausschließlich über Home Assistant Ingress, interner Port 8099 ohne Host-Portfreigabe.
- Admin-Prüfung für alle Seiten und APIs anhand Supervisor-Verbindung und dessen Benutzergruppen; CSRF-Schutz für Änderungen.
- Frisches, exklusives Auslesen der sechs vorhandenen Leseblöcke über dieselbe HEYtech-Verbindung. Polling pausiert; eintreffende Bedienbefehle werden währenddessen ausdrücklich verworfen.
- Persistente, ausdrücklich unvollständige Geräte-Teilstände mit Originalbytes, Prüfsummen und Download; Teilantworten bleiben als solche gekennzeichnet.
- Kanalansicht mit einer Zeile pro eingerichtetem Element: Name, Typ Rollo oder Lampe/Schaltgerät sowie getrennte Öffnungs-/Schließlaufzeiten als Entwurf.
- Schaltzeiten, Wochenprogramme und Automatiken werden nicht nachgebildet. Der Import übernimmt ausschließlich Kanalnamen; die vollständige Originaldatei bleibt unverändert archivierbar und herunterladbar.
- Ausgelesene Kanaltypen werden übernommen; fehlende Typen und Laufzeiten bleiben ausdrücklich unbekannt. Keine Ableitung von Motorlaufzeiten aus Schaltzeit- oder Automatik-Dauerwerten.
- Geräteprogrammierung und Wiederherstellung bleiben gesperrt: Parameterformate, echte .hts-Referenzexporte und modell-/firmwarespezifische Rückleseprüfungen sind noch nicht belegt.
- Bestehende MQTT-Steuerung, Discovery, Topics und Telnet-Befehlsbytes erhalten. Abhängigkeiten über Lockdatei reproduzierbar installieren.
- 39 bestehende Regressionstests und 11 neue Tests einschließlich echtem Node-Prozessstart, TCP-/MQTT-Gegenüber, HTTP-APIs und Ausschluss von Wochenprogrammen aus der Bearbeitung.

## 1.3.1

- Auf-/Ab-Tasten bleiben unabhängig vom zuletzt gemeldeten Endstand bedienbar, da auch Wandschalter die Rollläden bewegen können.
- MQTT-Cover verwenden dafür den HA-Optimistic-Modus; echte Positionsrückmeldungen bleiben aktiv.

## 1.3.0

- Kurze Controller-Ausfälle werden für 60 Sekunden abgefedert: HA behält Verfügbarkeit und letzte Werte.
- Gültige Controller-Antworten beenden die Schonfrist; reine TCP-Reconnects verlängern sie nicht.
- Unbeantwortete Anfragen führen nach 60 Sekunden zu „nicht verfügbar“ und erneuten Verbindungsversuchen.
- Befehle bleiben bei getrennter Steuerung in der begrenzten FIFO-Warteschlange und werden nach Wiederverbindung abgearbeitet.
- Sensoren mit gültigen Messwerten werden im selben HA-Gerät automatisch entdeckt, einschließlich Regen und Alarm als Binärsensoren.
- Fehlende Sensorwerte werden ausgeschlossen; gültige Nullwerte werden übernommen. Sensorzustände werden nach jedem Klima-Update veröffentlicht.
- Nach einer bereits initialisierten Telnet-Wiederverbindung wird die Steuerung mit dem vorhandenen Refresh-Befehl geprüft.

## 1.2.0

- Eingerichtete, benannte Rollläden werden automatisch per MQTT-Discovery als Home-Assistant-Cover angelegt.
- Auf, Ab, Stopp und Prozentpositionen verwenden die bestehenden Steuerbefehle.
- Discovery und Positionen werden nach MQTT- und Home-Assistant-Neustarts erneut bereitgestellt.
- Entfernte oder auf Standardnamen zurückgesetzte Kanäle werden aus der eigenen Discovery entfernt.
- Die HA-Verfügbarkeit folgt der Telnet-Verbindung; ein MQTT-Last-Will meldet einen Bridge-Ausfall.
- Discovery-Präfix ist über `discovery_prefix` konfigurierbar, standardmäßig `homeassistant`.

## 1.1.1

- Rollladenstatus wird nur beim ersten Empfang und bei geänderten Werten protokolliert.

## 1.1.0

- Gesendete Fahrbefehle, automatische Stopps und Szenen werden auch ohne Debug-Modus auf Info-Level protokolliert.
- Versionsangaben von Add-on und Node.js-Anwendung vereinheitlicht.

## 1.0.11

- Erkannte Kanäle werden beim Start mit Typ, Kanalnummer und Namen im normalen Log ausgegeben.
- Aktionslogs für Auf, Ab, Stopp, Prozent, Tilt, Level, Ein und Szenen wiederhergestellt.

## 1.0.10

- SMN-Kanallisten werden wieder bis zum anschließenden `start_sti` gesammelt, bevor das Geräteinventar übernommen wird.
- Die allgemeine Frame-Resynchronisierung verwirft keine laufende SMN-Kanalliste mehr.

## 1.0.8

- Kanallisten mit CR-Trennzeichen werden korrekt eingelesen, damit benannte MQTT-Ziele wie `shutter.Buero` erreichbar bleiben.

## 1.0.7

- MQTT- und Telnet-Verbindungen voneinander entkoppelt.
- Telnet-Wiederverbindung nach 10 Sekunden.
- Wartezeit bei Tilt-Befehlen korrigiert.
- Fehlerhafte Software-Gruppenbefehle vorläufig deaktiviert.
- Ausstehende Tilt-Stopps werden nach einer Telnet-Wiederverbindung zuerst gesendet.
- MQTT-Befehle, Geräte und Prozentwerte werden geprüft; asynchrone Fehler abgefangen.
- Telnet-Antworten werden auch bei aufgeteilten und zusammengefassten Paketen verarbeitet.
- Statusabfragen starten nur einmal; Empfangspuffer und Befehlswarteschlange sind begrenzt.
- Level-Werte werden aus JSON-`val` oder `value` gelesen und auf 0 bis 100 begrenzt.
- Temperatur- und Winddaten werden im Sensorinventar korrekt übernommen.
- Die Steuerungs-PIN wird im Debugprotokoll maskiert.
- Ungenutzte Alt-Skripte und die ungenutzte `config`-Abhängigkeit entfernt.
