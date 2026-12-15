# FwZugsApp

Installierbare WebApp (PWA) für einen Feuerwehrzug: Termine, Chat, Dokumente und Präsenz an einem Ort. Läuft selbst gehostet mit Docker, z.B. auf einem Synology NAS.

> Status: in Entwicklung. Siehe [docs/PLAN.md](docs/PLAN.md).

## Installation und Betrieb

Die [Betriebsanleitung](docs/BETRIEB.md) beschreibt Installation, Updates, Backups und die Hilfe bei Störungen auf einem Synology NAS.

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
- `updater` – Auto-Update-Dienst mit eigenem Image, ohne Abhängigkeiten und ohne Build
- `deploy` – Compose-Datei und `.env.example` für das NAS
- `docs` – Betriebsanleitung und Projektplan

## Lizenz

MIT
