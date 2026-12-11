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

Sensoren mit tatsächlich gelieferten, gültigen Werten werden im selben Gerät
angelegt: Temperatur, Feuchte, Wind, Helligkeit und gelieferte Rohwerte als
Sensoren, Regen und Alarm als Binärsensoren. Nullwerte und `false` sind gültig.
Leere, nicht numerische oder vom Controller als fehlend gemeldete Werte werden
nicht angeboten. Sensorzustände werden nach jedem Klima-Update veröffentlicht.
Discovery verwendet dafür zusätzlich die Komponenten `sensor` und
`binary_sensor`; die Geräteidentität bleibt dieselbe wie bei den Rollläden.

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

Die bisherigen MQTT-Topics und Steuer-Payloads bleiben unverändert. Das
Sensorinventar enthält zusätzlich das Merkmal `present` zur Kennzeichnung
fehlender Messwerte. Für HA gibt es folgende zusätzliche Topics unter
`state_topic_root`:

- `homeassistant/shutters`: gespeicherte Kopie des letzten Rollladeninventars
  einschließlich Positionen, damit HA sie nach einem Neustart wieder erhält.
- `homeassistant/sensors`: gespeicherte Kopie der gültigen Sensorwerte.
- `homeassistant/availability`: `ONLINE` nach eingelesenem Inventar und einer
  bestätigten Controller-Antwort. Kurze Controller-Ausfälle werden abgefedert,
  erst nach 60 Sekunden ohne Antwort wird `OFFLINE` gemeldet. Bei einem
  MQTT-Verbindungs- oder Prozessausfall veröffentlicht der Broker weiterhin
  den `OFFLINE`-Last-Will.

Die 60-Sekunden-Frist beginnt beim Telnet-Abbruch oder bei der ersten
unbeantworteten Anfrage. Reine TCP-Reconnects und weitere unbeantwortete
Anfragen setzen diese Frist nicht zurück; eine gültige Antwort dagegen schon.
Im Leerlauf ohne ausstehende Anfrage gibt es keinen künstlichen Timeout.
Nach einer bereits initialisierten Wiederverbindung wird der vorhandene
Klima-Refresh-Befehl zur Prüfung verwendet. Bleibt ein Socket stumm, wird er nach
dem Timeout als getrennt behandelt, damit Befehle in der Warteschlange bleiben.

Während der Schonfrist behält HA die letzten Werte und zeigt das Gerät weiter
als verfügbar. Befehle an die getrennte Steuerung werden in der vorhandenen
FIFO-Warteschlange gepuffert, nach Wiederverbindung einmalig in Reihenfolge
ausgeführt und nicht einfach verworfen. Die Grenze bleibt bei 256 wartenden
Befehlen. Auch nach Ablauf der Schonfrist bleiben bereits wartende Befehle bis
zur Wiederverbindung erhalten; ein Add-on-Neustart verwirft die Speicher-Queue.

Die Prozentposition entspricht weiterhin 0 = geschlossen und 100 = geöffnet.
Die Cover verwenden den HA-Optimistic-Modus, damit Auf und Ab nicht wegen
eines möglicherweise durch Wandschalter überholten Endstands gesperrt werden.
Nach einem Befehl kann HA zunächst eine geschätzte Position anzeigen; die
nächste Positionsrückmeldung der Steuerung aktualisiert sie wieder. Bei
tatsächlicher Nichtverfügbarkeit bleiben die Bedienelemente gesperrt.
Die bestehenden Telnet-Befehlsfolgen bleiben unverändert; nach einer
Wiederverbindung kommt die beschriebene Prüfung mit dem vorhandenen
Refresh-Befehl hinzu.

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
