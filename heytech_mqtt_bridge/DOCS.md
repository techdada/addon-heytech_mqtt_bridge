# Befehle und Fehlerbehandlung

## Installation, Update und Weboberfläche ab 2.0.0

Das Add-on bleibt im Verzeichnis `heytech_mqtt_bridge` dieses Add-on-Repositories.
Das Repository wie bisher in Home Assistant als Add-on-Repository verwenden,
den Add-on-Store aktualisieren und Version 2.0.0 installieren beziehungsweise
aktualisieren. Lokale Installation: das vollständige Verzeichnis
`heytech_mqtt_bridge` nach `/addons/heytech_mqtt_bridge` kopieren, lokale Add-ons
neu laden und installieren. Kein zusätzliches Node.js oder Python auf dem
Home-Assistant-Host installieren. Der Container baut die bestehende Node-Anwendung
einschließlich Weboberfläche und installiert die Abhängigkeiten per `npm ci`.

Für die Oberfläche werden Home Assistant und Supervisor **2026.12.0 oder neuer**
vorausgesetzt. Anschließend in den Add-on-Informationen „Weboberfläche öffnen“
verwenden. Der Aufruf erfolgt ausschließlich durch Ingress. Es gibt keine
Portfreigabe für 8099 und keine separate Anmeldung. Ältere Supervisor-Versionen
ohne nachweisbare Benutzergruppen werden mit HTTP 403 abgewiesen; dadurch kann
ein Update des Supervisors für die Oberfläche erforderlich sein.

`panel_admin: true` beschränkt auch direkte Ingress-API-Anfragen auf Admins im
geprüften Supervisor-Stand. Zusätzlich kontrolliert der Webserver bei **jedem**
Aufruf die tatsächliche Socket-Gegenstelle `172.30.32.2`, die vom Supervisor
gesetzten Header `X-Remote-User-Id` und `X-Remote-User-Groups` mit `system-admin`
sowie den Ingress-Pfad. `X-Forwarded-For` ersetzt diese Gegenstellenprüfung nicht.
Der Ingress-Pfad stammt aus `X-Forwarded-Prefix`, ersatzweise `X-Ingress-Path`.
Fehlende oder unklare Nachweise führen zu 403. Änderungen an Dateien oder
Geräteabfragen benötigen POST und ein benutzer-/sitzungsgebundenes CSRF-Token.
Alle Links, Assets, Formulare und Weiterleitungen sind relativ.

`options` und `schema` behalten ihre bisherigen Betriebsparameter. Die
Weboberfläche verwendet dieselbe HEYtech-Instanz und denselben Telnet-Transport
wie MQTT. Ein Auslesevorgang startet nur bei vollständig initialisierter,
verbundener und nicht beschäftigter Steuerung. Während der maximal sechs
aufeinanderfolgenden Abfragen mit jeweils 10 Sekunden Timeout pausieren
Polling/Refresh. Neue MQTT-Bedienbefehle werden mit Warnung **abgewiesen und nicht
vorgemerkt**, damit nach dem Auslesen keine verspätete Fahrt entsteht. Bereits
aktive zeitgesteuerte Fahrten verhindern den Beginn. Nach Erfolg, Abbruch,
Browser-Verbindungsverlust oder Timeout wird die Sperre freigegeben. Die
bestehende Warteschlange bei gewöhnlichem Telnet-Ausfall bleibt erhalten.

## Auslesen, Originaldateien und Entwürfe

„Gerät jetzt auslesen“ liest Modell (`smo`), Firmware (`sfi`), Kanalanzahl (`smc`),
Kanalnamen/-arten (`smn`), Öffnungspositionen (`sop`) und Klima-/Sensorwerte (`skd`).
Die Befehle und Antwortmarker stammen aus dem bestehenden Add-on. Rohantworten
werden einschließlich ihrer Bytes und SHA-256 erhalten; UTF-8 beziehungsweise
Windows-1252 wird für die Anzeige erkannt. Die tatsächliche Kodierung der
Anlage wurde noch nicht mit einem Mitschnitt bestätigt.

Dies sind **Teilstände, keine vollständigen Gerätesicherungen**. Auch ein
erfolgreicher 6/6-Lesevorgang enthält keine Schaltzeit- oder Automatikprogramme.
Diese Programme werden bewusst nicht nachgebildet. Bei späterem Fehler bleiben
bereits empfangene Blöcke als unvollständiger Teilstand gespeichert.

Dateien liegen persistent unter `/data/heytech-config`, mit zufälligen IDs,
Dateirechten 0600 und Verzeichnisrechten 0700. Add-on-Updates erhalten `/data`;
vor einem Update ein Home-Assistant-Backup einschließlich Add-on-Daten erstellen.
Teilstände und Entwürfe lassen sich als JSON herunterladen. Maximal 200 Einträge
werden angelegt; danach werden neue Einträge mit einer verständlichen Meldung
abgewiesen und keine bestehenden Sicherungen automatisch gelöscht.

Ein `.hts`-Import archiviert die Originaldatei bis 1 MiB **bytegenau**, ohne etwas
an die Steuerung zu senden. Der eingefügte Inhalt eines echten HEYcontrol-Exports
wurde mit `heytech_hts.py` abgeglichen: 2198 Abschnitte und 12971 Werte werden
identisch erkannt. Die Originaldatei vom Netzlaufwerk war nicht zugänglich;
ursprüngliche Dateikodierung, Zeilenenden und die Annahme geänderter Dateien durch
HEYcontrol sind deshalb weiter unbestätigt. Die aktuelle Oberfläche übernimmt
ausschließlich Kanalnamen aus `[Motor-Namen_]`, keine Schaltzeiten, Szenarien
oder Automatiken. Sonstige Felder und Binärdaten bleiben ausschließlich im
archivierten Original erhalten. Dateien ohne erkannte Kanalnamen sind nur
archivierbar. Doppelte Kanalnummern werden abgewiesen. Die aufbereitete
Ablagedatei ist auf 8 MiB begrenzt.

## Kanäle, Typen und Laufzeiten

Pro eingerichtetem Einzelkanal gibt es genau eine Zeile: Name, Typ und bei
Rollläden eine Laufzeit zum Öffnen sowie eine zum Schließen. Leere Namen,
Standardnamen `Motor N`/`N LEER`, Softwaregruppen und Szenen werden ausgeschlossen.
Der bereitgestellte Export ergibt zehn eingerichtete Elemente.

Der bestehende Client interpretiert Kanaltyp 1 als Rollo und Typ 2 als
Schaltgerät, beispielsweise eine Lampe. Im Entwurf werden nur diese beiden
Typen angeboten. Aus einer Geräteabfrage wird der gelieferte Typ übernommen;
der bereitgestellte HTS-Text enthält keine eindeutige Typzuordnung. Fehlende
Angaben bleiben deshalb „nicht ausgelesen“, statt als Rollo vorbelegt zu werden.

Getrennte Motorlaufzeiten sind im Export ebenfalls nicht belegt. Die vielen
`Dauer`-Werte gehören zu einzelnen Schaltzeiten beziehungsweise Automatiken und
werden **nicht** als Motorlaufzeiten verwendet. Öffnen/Schließen sind vorerst
manuelle Entwurfsangaben in Sekunden. Zulässig sind 0,1 bis 3600 Sekunden mit
einer Nachkommastelle; dies ist eine Formulargrenze, keine bestätigte
Firmwaregrenze. Für Lampen sind Laufzeiten deaktiviert und werden serverseitig
nicht übernommen. Namen sind auf 120 Zeichen begrenzt; Komma und Steuerzeichen
sind ausgeschlossen. Die Prüfungen gelten auch für direkte API-Aufrufe.

Änderungen werden separat gespeichert, mit Alt-/Neuwertvergleich und
Revisionsprüfung gegen zwei gleichzeitig offene Tabs. Schaltzeiten,
Wochenprogramme, Szenarien, Gruppenprogramme und Automatiken sind auch im
Backend nicht bearbeitbar. Die vorhandene normale MQTT-Bedienung bleibt erhalten.

Herunterladbar sind das unveränderte `.hts`-Original und ein separater
JSON-Entwurf. Es wird **keine veränderte, angeblich HEYcontrol-kompatible .hts-Datei**
erzeugt. Ein Teilstand kann als Entwurf für Kanalnamen geöffnet werden; auch diese
Änderungen bleiben ausschließlich offline.

## Geräteprogrammierung und Wiederherstellung

Alle Programmier- und Wiederherstellungsfunktionen sind in Version 2.0.0
gesperrt. Auch direkte `/apply`-/`/api/apply`-Aufrufe eines Admins mit gültigem
CSRF-Token enden mit HTTP 423. Importierte Freigabeflags oder ein bestimmter
Modellname können diese Sperre nicht öffnen. Es werden weder Schaltzeitenspeicher
initialisiert noch Parameter geschrieben. Bestehende normale Fahrbefehle bleiben
außerhalb des exklusiven Auslesens funktionsfähig.

Zur Dateiwiederherstellung kann das archivierte `.hts`-Original unverändert
heruntergeladen werden. Eine Wiederherstellung auf das Gerät ist noch nicht
implementiert. Dafür fehlen die Nachweise für vollständige Sicherung,
Schreibformat, Einzelblock-/Komplettübertragung und Rücklesen. Es gibt keine
automatischen Schreibwiederholungen oder automatische Gerätewiederherstellung.
Eine spätere Freigabe erfordert frisches Vorher-Lesen mit Konflikterkennung,
ein geeignetes Backup, ausdrückliche Bestätigung und geprüfte Rücklesekontrolle.

Nachweise, genaue Lücken und die Trennung von Emulator-, Datei- und Gerätetests:
siehe [PROTOCOL_EVIDENCE.md](PROTOCOL_EVIDENCE.md).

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
