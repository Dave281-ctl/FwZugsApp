# FwZugsApp

Installierbare WebApp (PWA) für einen Feuerwehrzug: Termine, Chat, Dokumente und Präsenz an einem Ort. Läuft selbst gehostet mit Docker, z.B. auf einem Synology NAS.

> Status: in Planung. Siehe [docs/PLAN.md](docs/PLAN.md).

## Installation (Kurzfassung)

1. Den Ordner [`deploy/`](deploy/) auf das NAS kopieren.
2. `.env.example` nach `.env` kopieren und ausfüllen.
3. Im Container Manager ein Projekt mit `docker-compose.yml` erstellen.
4. Im Synology Reverse Proxy `https://<deine-domain>` auf `http://localhost:<APP_PORT>` weiterleiten und WebSocket aktivieren.
5. Mit der Adresse aus `INITIAL_ADMIN_EMAIL` anmelden.

Eine ausführliche Anleitung folgt.

## Lizenz

MIT
