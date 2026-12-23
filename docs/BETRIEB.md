# Betriebsanleitung

Für ein Synology NAS mit DSM 7.2 und dem Container Manager. Mit Docker Compose läuft die App auch anderswo, die Befehle sind dieselben.

In den Beispielen liegt die App unter `/volume1/docker/fwzugsapp`. Befehle gibst du per SSH ein (Systemsteuerung → Terminal & SNMP). Schalte SSH danach wieder aus.

- [Installation](#installation)
- [Updates](#updates)
- [Backups](#backups)
- [Wiederherstellen](#wiederherstellen)
- [Sicherheit des NAS](#sicherheit-des-nas)
- [Wenn etwas nicht geht](#wenn-etwas-nicht-geht)

## Installation

1. Ordner `/volume1/docker/fwzugsapp` anlegen und `docker-compose.yml` und `.env.example` aus [`deploy/`](../deploy/) hineinkopieren.
2. Die Datenordner **vor dem ersten Start** anlegen. Fehlen sie, bricht der Container Manager mit «Bind mount failed» ab. Welche IDs du brauchst, zeigt `id <benutzer>`.

   ```sh
   cd /volume1/docker/fwzugsapp
   mkdir -p data/postgres data/uploads backups
   sudo chown -R 1026:100 data/uploads backups
   ```

3. `.env.example` nach `.env` kopieren und ausfüllen. Diese Datei enthält Passwörter: nie weitergeben.

   | Wert | Bedeutung |
   |---|---|
   | `PUBLIC_URL` | Adresse, unter der die App erreichbar ist, mit `https://` |
   | `APP_VERSION` | Version, die installiert wird ([Liste](https://github.com/Dave281-ctl/FwZugsApp/releases)) |
   | `PUID`, `PGID` | die IDs aus Schritt 2 |
   | `INITIAL_ADMIN_EMAIL` | Diese Adresse wird beim ersten Start zum Admin |
   | `POSTGRES_PASSWORD`, `APP_SECRET`, `UPDATER_TOKEN` | je ein eigener Wert aus `openssl rand -hex 32` |
   | `SMTP_…` | Postfach, über das die App Mails verschickt. Ohne Mail kann sich niemand anmelden. |

4. Im Container Manager ein Projekt mit dieser `docker-compose.yml` erstellen und starten.
5. Reverse Proxy einrichten: Systemsteuerung → Anmeldeportal → Erweitert → Reverse Proxy.
   - Quelle: `https`, deine Domain, Port 443
   - Ziel: `http`, `localhost`, Port aus `APP_PORT` (8480)
   - Benutzerdefinierter Header → Erstellen → **WebSocket**. Ohne ihn erscheinen neue Nachrichten erst beim Neuladen.
   - Dazu gehört ein gültiges Zertifikat, z.B. von Let's Encrypt (Sicherheit → Zertifikat).
6. Die Adresse öffnen und sich mit `INITIAL_ADMIN_EMAIL` anmelden.

Für Push-Mitteilungen muss das NAS ins Internet kommen (Dienste von Google, Apple, Mozilla und Microsoft).

## Updates

Die App fragt selbst bei GitHub nach neuen Versionen: kurz nach dem Start, danach alle 6 Stunden und mit **Admin → System → Nach Updates suchen**. Eine neue Version steht dann dort, auch ohne Updater. Installieren kann die App sich aber nicht selbst: Dafür braucht es den Updater (unten) oder ein Update von Hand. Wer die Abfrage nicht will, setzt in der `.env` `UPDATE_CHECK=false`.

### Automatisch

Der Updater installiert neue Versionen nachts um 03:00. Einmalig einschalten:

1. In der `.env` einen echten `UPDATER_TOKEN` setzen (`openssl rand -hex 32`).
2. In der `.env` das `#` vor `COMPOSE_PROFILES=updater` entfernen. Die Uhrzeit steht in `UPDATE_TIME`; lass nach 02:30 etwas Abstand, dann läuft das tägliche Backup.
3. Das Projekt im Container Manager neu erstellen. Es kommen zwei Container dazu: `fwzugsapp-updater` und `fwzugsapp-socket-proxy`.

Unter **Admin → System** siehst du nach etwa einer Minute, dass der Updater läuft. Dort wählst du die Regel: keine, nur kleine (Standard), auch neue Funktionen oder alle. Dort lässt sich eine Version auch sofort installieren.

Was bei einem Update geschieht:

1. Die neue Version wird geladen. Solange läuft die App weiter.
2. Die App sichert die Datenbank.
3. Die App wird ersetzt und ist dabei kurz nicht erreichbar.
4. Meldet sich die neue Version nicht innert 5 Minuten, kommt die alte zurück, samt Datenbank aus Schritt 2. Der Admin erhält eine Mail. Diese Version wird nachts nicht mehr versucht, die nächste schon.

Der Updater schreibt die Version in die `.env`. Er ersetzt nur die App, nicht die Datenbank und nicht sich selbst. Bringt ein Release eine neue `docker-compose.yml` oder einen neuen Updater, steht es in den Release-Notizen. Den Updater aktualisierst du so:

```sh
cd /volume1/docker/fwzugsapp
sudo docker compose pull updater
sudo docker compose up -d updater
```

**Gut zu wissen:** Wer Container ersetzen darf, hat auf dem NAS faktisch Administratorrechte. Der Updater bekommt diesen Zugriff nur über einen Filter (`socket-proxy`) in einem eigenen Netz. Das verkleinert das Risiko, beseitigt es aber nicht. Wer das nicht will, lässt den Updater ausgeschaltet und aktualisiert von Hand.

### Von Hand

1. Unter **Admin → System** ein Backup erstellen.
2. In der `.env` `APP_VERSION` ändern.
3. Das Projekt im Container Manager neu erstellen, oder per SSH `sudo docker compose up -d app`.

### Eine Version zurück

Eine neuere Version kann die Datenbank verändert haben. Darum gehört zum Zurückgehen das Backup von vorher:

```sh
cd /volume1/docker/fwzugsapp
sudo docker compose stop app
# APP_VERSION in der .env auf die alte Version setzen, dann:
sudo docker compose run --rm app node dist/restore.js                # zeigt die Backups
sudo docker compose run --rm app node dist/restore.js <Datei>        # «vor einem Update»
sudo docker compose up -d app
```

Was nach dem Backup geschrieben wurde, geht verloren. Stelle die Regel auf «Keine», sonst kommt die neue Version in der nächsten Nacht wieder. Das Wiederherstellen gibt es ab Version 0.0.7.

## Backups

- Täglich um 02:30 sichert die App die Datenbank nach `backups/`. War das NAS aus, holt sie es beim nächsten Start nach.
- Vor jedem automatischen Update und vor jeder Wiederherstellung entsteht ein weiteres Backup.
- Nach 30 Tagen werden sie gelöscht (einstellbar). Die drei neusten bleiben immer.
- Misslingt ein Backup, erhält der Admin eine Mail.

**Das allein reicht nicht:** Fotos und Dateien sind nicht in diesen Backups, und alles liegt auf demselben NAS. Sichere darum mit **Hyper Backup** täglich auf ein anderes Gerät oder in eine Cloud, verschlüsselt und nach 02:30:

- `data/uploads`
- `backups`
- `.env` und `docker-compose.yml`

`data/postgres` lässt du weg: Im laufenden Betrieb kopiert, ist dieser Ordner unbrauchbar.

Die Backups enthalten alles, auch private Chats. Behandle sie entsprechend.

## Wiederherstellen

```sh
cd /volume1/docker/fwzugsapp
sudo docker compose stop app
sudo docker compose run --rm app node dist/restore.js            # zeigt die Backups
sudo docker compose run --rm app node dist/restore.js <Datei>
sudo docker compose up -d app
```

Der aktuelle Stand wird zuerst gesichert. Ist das Backup beschädigt, ändert sich nichts.

**Auf einem neuen NAS:** die Ordner aus Hyper Backup zurückholen, `data/postgres` leer anlegen, das Projekt einmal starten und dann wie oben wiederherstellen. Die `.env` muss dieselbe sein: Mit einem anderen `APP_SECRET` müssen sich alle neu anmelden und ihr Kalender-Abo neu einrichten.

Probier das Wiederherstellen einmal aus, bevor du es brauchst.

## Sicherheit des NAS

- **Firewall:** vom Internet her nur Port 443 offen, am Router wie auf dem NAS
- **DSM nicht ins Internet stellen**, auch nicht über QuickConnect
- **Automatische Blockierung** einschalten (Sicherheit → Schutz)
- **2-Faktor-Anmeldung** für alle DSM-Konten mit Administratorrechten
- DSM-Updates automatisch installieren
- Das Standardkonto `admin` deaktivieren

Die App selbst ist nur auf dem NAS erreichbar (`127.0.0.1`), die Datenbank nur für die App.

## Wenn etwas nicht geht

Der erste Blick gilt dem Protokoll des Containers `fwzugsapp-app` im Container Manager.

### «Die Datenbank lehnt die Anmeldung ab» (28P01)

Postgres übernimmt Benutzer, Passwort und Datenbankname nur beim allerersten Start, solange `data/postgres` leer ist. Wer sie später in der `.env` ändert, ändert nur die App.

- **Neue Installation ohne Daten:** Projekt stoppen, den **Inhalt** von `data/postgres` löschen, Projekt neu erstellen. Dabei gehen alle Daten der App verloren.
- **Daten behalten:** das Passwort in der Datenbank auf den Wert aus der `.env` setzen:

  ```sh
  sudo docker exec -it fwzugsapp-db psql -U fwzugsapp -d fwzugsapp -c "ALTER USER fwzugsapp PASSWORD 'passwort-aus-der-env'"
  ```

### «Die Datenbank ist nicht erreichbar»

Prüfen, ob `fwzugsapp-db` läuft, und dessen Protokoll ansehen.

### Neue Nachrichten erscheinen erst beim Neuladen

Im Reverse Proxy fehlen die WebSocket-Header (Installation, Schritt 5).

### Es kommen keine Anmeldecodes

Die Angaben unter `SMTP_…` prüfen. Port 587 gehört zu `SMTP_SECURE=false`, Port 465 zu `true`. Viele Anbieter verlangen, dass `SMTP_FROM` zum Postfach passt.
Wer zehnmal einen falschen Code eingibt, erhält eine Stunde lang keinen neuen.

### Backup misslungen: «Der Ordner ist nicht beschreibbar»

`backups` gehört nicht dem Benutzer aus `PUID`/`PGID`. Siehe Installation, Schritt 2.

### Der Updater meldet sich nicht

Das Protokoll von `fwzugsapp-updater` nennt den Grund:

- **«UPDATER_TOKEN fehlt»:** In der `.env` steht noch `CHANGE_ME…`.
- **«Die App kennt den Updater nicht»:** App und Updater haben nicht denselben `UPDATER_TOKEN`. Das Projekt neu erstellen, damit beide die `.env` neu lesen.
- **Den Container gibt es nicht:** Vor `COMPOSE_PROFILES=updater` steht noch ein `#`.

### Ein Update wurde durch einen Stromausfall unterbrochen

Der Updater bringt es beim nächsten Start zu Ende oder nimmt es zurück. Solange steht ein Container `fwzugsapp-app-old` in der Liste: bitte nicht löschen.
