# Protokollnachweise und Prüfstand für 2.0.0

## Tatsächlicher Transport

`app/modules/heytech.js` besitzt einen `net.Socket` mit `telnet-stream`.
Es wird kein COM-Port geöffnet. Die Weboberfläche verwendet diese bestehende
Instanz und den entschlüsselten Telnet-Nutzdatenstrom; keine zweite Verbindung,
kein externer Dienst und kein unabhängiger Poller. Bestehende Fahrbefehle und
MQTT-Topics wurden nicht umbenannt oder umkodiert. Konfigurationslesen hält eine
exklusive Sperre über alle sechs Abfragen. Der konfigurative Sender erlaubt nur
`smo`, `sfi`, `smc`, `smn`, `sop`, `skd`, jeweils mit bestehendem CR-Abschluss und
bestehender `rsc`-Authentisierung. Andere Befehle sind dort ausdrücklich verboten.

## Verfügbare Referenzen

- `HEYcontrol_V7.27.03.exe` lokal in Downloads, ausschließlich statisch gelesen.
  SHA-256: `8bd24876be763267dbd066a10fe11c74ede6345070e8bab4da1195cb719b6f4d`.
- `HEYcontrol.hlp` lokal gefunden; daraus wurden keine unbestätigten
  Felddefinitionen oder Schreibbefehle übernommen.
- `heytech_hts.py` wurde nachgereicht und unter Downloads gelesen. Das Skript
  erkennt INI-artige Abschnitte, erhält Originalbytes und ersetzt genau einen
  eindeutig vorhandenen Wert in einer neuen Datei, ohne Netzwerkzugriff.
- Der Inhalt von `Schaltzeiten_20210409.hts` wurde als Text eingefügt und geprüft.
  Die Datei auf Laufwerk Q: war nicht erreichbar. SHA-256 des **Textanhangs**:
  `6ea3a5a7622849654c9df25c4a51257341538864972c4cb3ee995863c327a1fe`.
  Dieser Hash ist kein Nachweis der ursprünglichen Datei-Bytes auf Q:.
- Kein Zugriff auf „shadow“, keine Live-Modell-/Firmwarebestätigung, keine
  Schreibtests oder Ausleseversuche an der realen Anlage.

`python tools/inspect-reference.py <Pfad-zur-EXE>` extrahiert Delphi-Stringliterale
mit Datei-Offsets und SHA-256. Es startet die EXE nicht. Benachbarte Zeichenketten
belegen mögliche Blocknamen, aber weder Nutzdatenformate noch Schreibwirkung,
Quittungen, Prüfsummen, Versionsgrenzen oder vollständige Übertragungsabläufe.

| Literal / Datei-Offset | Benachbarte Bezeichnung / Belegumfang |
| --- | --- |
| `smo` / `0x8c18c`, `smc` / `0x8c198`, `sfi` / `0x8c1a4` | bereits vorhandene Modell-/Kanal-/Firmwareabfragen |
| `sdt` / `0x8c1bc` | bestehende Initialisierung, keine neue Parameterfunktion |
| `smn` / `0x8c1d4` | Motor-Namen |
| `sbp` / `0x8c200` | Beschattungsparameter |
| `sft` / `0x8c274` | Feiertage, ausdrücklich kein belegter Schaltzeitenblock |
| `sdm` / `0x8c2b0`, `sda` / `0x8c2fc` | Dämmerung morgens/abends |
| `swp` / `0x8c348`, `srp` / `0x8c388` | Wind/Regen |
| `sjp` / `0x8c3c8`, `sta` / `0x8c40c` | Reversier-/Tastautomatik |
| `spp`, `sip`, `shp`, `sfp`, `sap`, `sas`, `sgz` | Temperatur-/Heizungs-/Feuchte-/Alarm-/Gruppenparameter, nur Kandidaten |

Weitere Literale enthalten `[Motor-Namen_]`, `[Szenario-Namen_]`,
`[Schaltzeit_`, `[Beschattung_Motor`, `[DaemmerungMorgen_Motor`, `[Wind_Motor`,
`[Regen_Motor`, `[Reversierung_Motor`, `[Parameter_]`, `[Szenarien_]` und
Feldnamen wie Richtung, Stunde, Minute, Dauer, Gruppe und Funktion.
Das allein validiert keine vollständige `.hts`-Datei. Die mitgeteilte
Initialisierung des Schaltzeitenspeichers beim Komplettschreiben wurde nicht
als sicheren Schreibpfad übernommen.

## Tatsächlich implementierter Umfang

| Bereich | Lesen | Schreiben | Modell-/Firmware-Nachweis |
| --- | --- | --- | --- |
| Modell `smo`, Firmware `sfi`, Kanalanzahl `smc` | ja, bestehende Formate | gesperrt | Emulator und bestehende Implementierung; keine neue reale Freigabe |
| Kanalnamen/-arten `smn` | ja, bis `ende_smn` plus folgendem `start_sti` | gesperrt | wie oben |
| Positionen `sop`, Klima/Sensoren `skd` | ja, bestehende Formate | gesperrt | wie oben |
| Getrennte Laufzeiten öffnen/schließen | Geräteformat nicht belegt, manuelle Entwurfsfelder | gesperrt | fehlt |
| Kanaltyp ändern, Name ändern | Ist-Typ aus SMN; Entwurfsfelder vorhanden | gesperrt | Schreibformat fehlt |
| Schaltzeiten, Wochenprogramme, Szenarien, Automatikparameter | außerhalb des vorgesehenen Funktionsumfangs | wird nicht implementiert | keine HEYcontrol-Nachbildung |

Die Oberfläche beschränkt sich auf eingerichtete Einzelkanäle: Name, Rollo
(SMN-Typ 1) oder Lampe/Schaltgerät (SMN-Typ 2) und bei Rollläden zwei Laufzeiten.
Der HTS-Import wertet nur Motor-Namen aus. Alle übrigen Originaldaten bleiben
bytegenau archiviert, ohne generisches Eingabeformular oder Bearbeitungs-API.
`Dauer` in Schaltzeit- und Automatikabschnitten ist kein belegter Ersatz für
getrennte Motorlaufzeiten. Aus dem bereitgestellten Text ergeben sich zehn
eingerichtete Elemente; Typ und Laufzeiten sind aus dieser Datei nicht ableitbar.

Auch ein vollständiger Durchlauf der sechs unterstützten Leseblöcke bleibt ein
Teilstand: `completeBackup: false`. Originalbytes und Prüfsummen bleiben erhalten.
UTF-8 wird strikt geprüft, sonst wird Windows-1252 zur Anzeige verwendet. Das ist
eine Erkennungshilfe, keine bestätigte Geräte-Kodierungsfreigabe.

## Home-Assistant-Zugriffsnachweis

Geprüfte offizielle Quellen:

- [Ingress-Dokumentation](https://contributors.home-assistant.io/apps/guides/ingress/)
- [Supervisor 2026.12.0: Ingress](https://github.com/home-assistant/supervisor/blob/2026.12.0/supervisor/api/ingress.py)
- [Supervisor 2026.12.0: Konstanten](https://github.com/home-assistant/supervisor/blob/2026.12.0/supervisor/const.py)

Der Ingress-Handler prüft bei `panel_admin` die Admin-Eigenschaft auch für direkte
Anfragen. Er entfernt eingehende `X-Remote-User-*`-Header und setzt sie aus dem
authentisierten Benutzer; die effektiven Gruppen enthalten `system-admin` für
Admins einschließlich Eigentümer. Das Backend akzeptiert diese Header nur von
der tatsächlichen Supervisor-Adresse. Unbekannte oder ältere Header-Stände
bleiben geschlossen. Die Mindestversion wird auch in der Dokumentation genannt;
das Add-on-Feld `homeassistant` setzt keine separate Supervisor-Mindestversion.

## Ausgeführte Tests

Unter Windows mit echtem Node.js 22.24.0 und den installierten Node-Abhängigkeiten:

- `npm test`: 39 bestehende Regressionstests und 11 neue Tests.
- Echter Node-Anwendungsstart gegen lokale TCP-Controller- und MQTT-Broker-
  Simulatoren; bestehende Discovery und MQTT-Fahrbefehl bis zu unveränderten
  `rhi`/`rhb`/Kanal/`down`/`rhe`-Bytes geprüft.
- Fragmentierte und zusammenhängende Antworten, Windows-1252-Originalbytes,
  Timeouts, unvollständiges SMN, ungültige Antworten, Übergröße, Abbruch und
  Verbindungsverlust. Partielle Teilstände und Freigabe der Gerätesperre geprüft.
- Konkurrierende Gerätezugriffe, verworfene Bedienung während exklusivem Lesen,
  pausierter Refresh, unveränderter Socket und anschließend normale Bedienung.
- Native HTTP-Aufrufe mit simuliertem Supervisor-Absender: Admin erlaubt,
  Nicht-Admin/fehlende Identität/CSRF-Abweichung abgewiesen; direkter localhost-
  Zugriff auch mit gefälschten Admin-Headern abgewiesen. Relative Assets,
  Weiterleitungen, XSS-Escaping und Downloads geprüft.
- Ausschließlich konstruierte Datei-Testdaten: Originalbyte-Erhalt einschließlich
  unbekannter Felder und Binärdaten, Offline-Änderungslisten, doppelte Kanalnamen,
  veraltete/gleichzeitige Revisionen und Pfadmanipulationen. Ein vollständiges
  konstruiertes Wochenprogramm mit 7 Tagen × 32 Kanälen × 8 Schaltzeiten prüft
  den Ausschluss aller Schaltzeiten aus Anzeige und Bearbeitungs-API.
  Weitere Prüfungen decken Typ 1/2, Ausschluss von Gruppen/Szenen/Leerkanälen,
  Laufzeitbereiche und Ablehnung von Laufzeiten für Lampen ab.
- Vor der fachlichen Reduktion: Python-Referenz und generischer Node-Import
  lieferten dieselben 12971 Abschnitt-/Schlüssel-/Wert-Tupel in derselben
  Reihenfolge, verteilt auf 2198 Abschnitte. Der Text enthält 1792 Schaltzeitblöcke,
  32 Motor- und 5 Szenarionamen, je 32 Blöcke der enthaltenen Automatiken,
  Gruppen-/Szenarienparameter und 15 Feiertage. Einlesen, persistentes erneutes
  Laden und Originalbyte-Erhalt des Anhangs wurden geprüft. Der aktuelle Import
  extrahiert nur noch die Motor-Namen. Es wurde keine private Gerätekonfiguration als Testfixture ins Repo
  übernommen. Alle Zeichen im Anhang sind ASCII; dies belegt keine Umlautkodierung.
- `/apply` bleibt unabhängig von Modellangaben und gefälschten Freigabeflags
  gesperrt. Es gibt noch keinen freigegebenen Schreib-/Rücklesepfad; ein echter
  Rücklesevergleich nach Geräteprogrammierung wurde deshalb nicht getestet.

Der Simulator meldet beispielhaft `RS874M`, `8.027o` und zwei Kanäle. Das ist
**keine reale Verifikation dieser Modell-/Firmwarekombination**. Docker-Daemon,
laufender HA-Supervisor und echte Steuerung standen nicht für Integrationstests
zur Verfügung. Kein Container-Build, keine echte Ingress-Sitzung und kein realer
Geräte-Schreib-/Rücklesetest wurden behauptet. Der bereitgestellte Text wurde
getestet, die ursprüngliche HEYcontrol-Datei und das Laden veränderter Dateien
in HEYcontrol dagegen nicht.

## Offene Nachweise, nummeriert

1. **Laufzeiten lesen:** Für das tatsächliche Modell und die Firmware muss belegt
   werden, wo getrennte Öffnungs-/Schließlaufzeiten liegen und in welchen Einheiten
   sie übertragen werden. Der HTS-Text liefert dafür bisher keinen Nachweis.
2. **Kanäle schreiben:** Modell-/firmwarespezifische Befehle zum Ändern von Name,
   Typ und Laufzeiten einschließlich Quittungen und Rücklesen fehlen. Eine
   Komplettübertragung mit Initialisierung des Schaltzeitenspeichers wird nicht
   als Ersatz implementiert. Schaltzeiten und Automatikprogramme bleiben außerhalb
   des Funktionsumfangs. Ein unbekannter Firmwarestand erhält keine Schreibfreigabe.
3. **Live-Abnahme:** Container-Build und Ingress mit Admin/Nicht-Admin im echten
   HA-/Supervisor-Stand sowie Lesetest an „shadow“. Geräte-Schreibtests erst nach
   ausdrücklicher Freigabe und mit vorheriger vollständiger Sicherung.
