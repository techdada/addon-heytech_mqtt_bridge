# Befehle und Fehlerbehandlung

## Automatische Home-Assistant-Erkennung

Wenn Home Assistant mit demselben MQTT-Broker verbunden ist und MQTT-Discovery
aktiviert ist, werden eingerichtete, benannte Rollläden automatisch als
Cover-Entitäten unter dem Gerät „HEYtech Rollladensteuerung“ angelegt. Eine
manuelle YAML-Konfiguration der einzelnen Rollläden ist nicht erforderlich.

Nur Rollladenkanäle aus dem vollständig eingelesenen Inventar werden
veröffentlicht. Leere Namen, Standardnamen wie `Motor 1` und `1 LEER`,
Software-Gruppen, Szenen und Sensoren werden nicht als Cover angelegt.
Die instabilen Tilt-Funktionen werden nicht als HA-Lamellensteuerung angeboten.

Discovery verwendet standardmäßig `homeassistant/cover/.../config`.
Bei einem anderen Discovery-Präfix in HA muss `discovery_prefix` im Add-on
entsprechend angepasst werden. Konfigurationen bleiben beim Broker gespeichert
und werden bei MQTT-Wiederverbindung sowie bei der Standard-HA-Startnachricht
`homeassistant/status = online` erneut veröffentlicht. Entfernte Kanäle werden
nach erneutem Einlesen des Inventars beim Add-on-Neustart auch aus der eigenen
gespeicherten Discovery entfernt; fremde Discovery-Einträge bleiben unberührt.

Entitäts-IDs hängen von den konfigurierten Steuer-/Status-Topic-Wurzeln und der
Kanalnummer ab und bleiben bei Umbenennung eines Rollladens stabil. Änderungen
der Topic-Wurzeln erzeugen eine neue Geräteidentität; alte Discovery-Einträge
der bisherigen Topic-Wurzeln müssen dann separat entfernt werden.

Die bisherigen MQTT-Topics und Payloads bleiben unverändert. Für HA kommen
zwei zusätzliche Topics unter `state_topic_root` hinzu:

- `homeassistant/shutters`: gespeicherte Kopie des letzten Rollladeninventars
  einschließlich Positionen, damit HA sie nach einem Neustart wieder erhält.
- `homeassistant/availability`: `ONLINE` nach eingelesenem Inventar und bei
  bestehender Telnet-Verbindung, sonst `OFFLINE`. Bei einem MQTT-Verbindungs-
  oder Prozessausfall veröffentlicht der Broker den `OFFLINE`-Last-Will.

Die Prozentposition entspricht weiterhin 0 = geschlossen und 100 = geöffnet.
Die bestehenden Statusabfragen und Telnet-Befehlsfolgen werden nicht verändert.

## Steuerbefehle

Die MQTT-Topics bleiben konfigurierbar über `control_topic_root` und
`state_topic_root`. Ein Steuer-Topic endet zum Beispiel auf `shutter.1` oder
`shutter.Wohnzimmer`.

Als Nachricht werden `up`, `down`, `stop`, `0percent` bis `100percent` und
`tilt350` unterstützt. Tilt nutzt weiterhin das Format mit drei bis vier Ziffern;
der zeitgesteuerte Stopp wird wie bisher nur bei Werten über 100 ms aktiviert.
Ein Szenario wird über `scene.1` mit der Nachricht `activate` gestartet.

JSON-Befehle verwenden `action`. Für `level` muss `val` oder `value` eine Zahl
zwischen 0 und 100 sein, zum Beispiel `{"action":"level","val":50}`.
Dimmer akzeptieren außerdem `{"action":"on","val":true}` beziehungsweise
`false`. Unbekannte Geräte, mehrdeutige Befehle und ungültige Werte werden
ignoriert und protokolliert. Software-Gruppen bleiben deaktiviert;
Hardware-Splitter werden weiterhin über ihren normalen Kanal angesteuert.

Telnet und MQTT verbinden sich unabhängig voneinander. Nach einem
Telnet-Abbruch erfolgt der automatische Verbindungsversuch nach 10 Sekunden.
Ein beim Abbruch ausstehender Tilt-Stopp wird nach Wiederverbindung vor neuen
Befehlen gesendet. Während eines Verbindungsabbruchs kann der Motor nicht
zeitgenau gestoppt werden; Timer und Telnet garantieren keine exakte physische
Motorlaufzeit. Ausstehende Stopps werden im Arbeitsspeicher gehalten und
überleben keinen Prozess- oder Stromausfall.

Die Positionsregelung für ältere Firmware wird nach 120 Sekunden abgebrochen
und fordert dann einen Stopp an. Ein erneuter Positionsbefehl sollte erst nach
Abschluss der vorherigen Fahrt erfolgen.

Die Warteschlange ist auf 256 ausstehende Befehle, MQTT-Nachrichten auf 4096
Bytes und Telnet-Antworten auf 65536 Zeichen begrenzt. Überzählige oder
übergroße Eingaben werden verworfen. Beim Debuggen wird die Steuerungs-PIN
in gesendeten Authentifizierungsbefehlen maskiert.

Die Regressionstests lassen sich lokal aus dem Add-on-Ordner mit `npm test`
oder `node tests/regression.js` ausführen. Sie benötigen keine installierten
Abhängigkeiten und keine Verbindung zu Broker oder Steuerung.
