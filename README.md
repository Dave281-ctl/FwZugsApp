# FwZugsApp

Installierbare WebApp (PWA) für einen Feuerwehrzug: Termine, Chat, Dokumente und Präsenz an einem Ort. Läuft selbst gehostet mit Docker, z.B. auf einem Synology NAS.

> Status: in Entwicklung. Siehe [docs/PLAN.md](docs/PLAN.md).

## Installation (Kurzfassung)

1. Auf dem NAS einen Ordner anlegen, z.B. `/volume1/docker/fwzugsapp`, und die zwei Dateien aus [`deploy/`](deploy/) hineinkopieren.
2. Darin die Datenordner **vor dem ersten Start** anlegen. Fehlen sie, bricht der Container Manager mit «Bind mount failed» ab.

   ```
   fwzugsapp/
   ├─ docker-compose.yml
   ├─ .env
   ├─ backups/
   └─ data/
      ├─ postgres/
      └─ uploads/
   ```

3. `.env.example` nach `.env` kopieren und ausfüllen. `PUID` und `PGID` zeigt per SSH der Befehl `id <benutzer>`.
4. `data/uploads` und `backups` müssen diesem Benutzer gehören, sonst kann die App keine Bilder speichern. Per SSH (IDs anpassen):

   ```sh
   cd /volume1/docker/fwzugsapp
   mkdir -p data/postgres data/uploads backups
   sudo chown -R 1026:100 data/uploads backups
   ```

5. Im Container Manager ein Projekt mit `docker-compose.yml` erstellen.
6. Im Synology Reverse Proxy `https://<deine-domain>` auf `http://localhost:<APP_PORT>` weiterleiten und WebSocket aktivieren.
   Push-Mitteilungen brauchen diese https-Adresse als `PUBLIC_URL` und vom NAS aus Zugriff ins Internet (Push-Dienste von Google, Apple, Mozilla und Microsoft).
7. Mit der Adresse aus `INITIAL_ADMIN_EMAIL` anmelden.

Eine ausführliche Anleitung folgt.

### Wenn die App nicht startet

Das Protokoll des Containers `fwzugsapp-app` nennt den Grund.

**«Die Datenbank lehnt die Anmeldung ab» (28P01):** Postgres übernimmt Benutzer, Passwort und Datenbankname nur beim allerersten Start, solange `data/postgres` leer ist. Wer sie später in der `.env` ändert, ändert nur die App. Es gibt zwei Wege:

- **Neue Installation ohne Daten:** Projekt stoppen, den **Inhalt** von `data/postgres` löschen und das Projekt neu erstellen. Dabei gehen alle Daten der App verloren.
- **Daten behalten:** das Passwort in der Datenbank auf den Wert aus der `.env` setzen. Per SSH (Benutzer, Datenbank und Passwort anpassen):

  ```sh
  sudo docker exec -it fwzugsapp-db psql -U fwzugsapp -d fwzugsapp -c "ALTER USER fwzugsapp PASSWORD 'passwort-aus-der-env'"
  ```

**«Die Datenbank ist nicht erreichbar»:** Im Container Manager prüfen, ob `fwzugsapp-db` läuft, und dessen Protokoll ansehen.

Der Auto-Updater (`updater`, `socket-proxy`) kommt mit Meilenstein M7. Bis dahin ist er über das Compose-Profil `updater` abgeschaltet.

## Entwicklung

Voraussetzungen: Node.js 22, npm sowie Docker oder Podman für die Datenbank.

```sh
npm install
podman compose -f compose.dev.yml up -d   # Postgres 16 und Mailpit (oder docker compose …)
npm run dev                               # Server :3000 + Web-App mit Live-Reload :5173
```

Danach http://localhost:5173 öffnen und mit `admin@example.ch` anmelden. Den Anmeldecode zeigt Mailpit unter http://localhost:8025. Die Entwicklungswerte stehen in `apps/server/dev.env`.

| Befehl                        | Zweck                                                                                                    |
| ----------------------------- | -------------------------------------------------------------------------------------------------------- |
| `npm run lint`                | ESLint und Prettier prüfen (`npm run format` korrigiert)                                                 |
| `npm run typecheck`           | TypeScript und Svelte prüfen                                                                             |
| `npm test`                    | Tests; mit `TEST_DATABASE_URL=postgres://fwzug:fwzug@127.0.0.1:5432/fwzug_test` laufen auch die DB-Tests |
| `npm run build`               | Web-App und Server bauen                                                                                 |
| `npm run db:generate`         | Nach Schemaänderungen in `apps/server/src/db/schema.ts` eine Migration erzeugen                          |
| `podman build -t fwzugsapp .` | Image lokal bauen                                                                                        |

Migrationen laufen beim Start der App automatisch.

### Aufbau

- `apps/server` – Fastify-Backend (TypeScript), Drizzle ORM, Migrationen in `drizzle/`
- `apps/web` – Svelte-5-Web-App (Vite); der Build landet in `apps/server/public` und wird vom Server ausgeliefert
- `deploy` – Compose-Datei und `.env.example` für das NAS
- `docs` – Projektplan

## Lizenz

MIT
