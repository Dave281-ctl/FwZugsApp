# FwZugsApp – Projektplan

Stand: 15.12.2026 · Status: Entwurf zur Freigabe

Eine installierbare WebApp (PWA) für einen einzelnen Feuerwehrzug: Termine, Chat, Dokumente und Präsenz an einem Ort. Ziel ist, den WhatsApp-Zugschat und -Kaderchat abzulösen und den Feuerwehrleuten einen echten Mehrwert gegenüber «noch einer App» zu bieten.

Leitsätze:

1. **Einfach auf dem Handy.** Jede Ansicht muss mit einer Hand und ohne Erklärung bedienbar sein. Was nicht gebraucht wird, wird ausgeblendet.
2. **Sicher auf dem NAS.** Es ist nur ein einziger Port offen, und den erreicht nur der Synology Reverse Proxy. Alles andere bleibt intern.
3. **Vertraut wie WhatsApp.** Chat-Bedienung, Symbole und Gesten orientieren sich an dem, was alle schon kennen.

---

## 1. Rahmenbedingungen

| Thema | Festlegung |
|---|---|
| Zielgruppe | 10–20 Personen, ein Zug, 4–6 Kader |
| Hardware | Synology DS918+ (Intel Celeron J3455, amd64), DSM 7.2 / Container Manager |
| Betrieb | Docker Compose: `app`, `db` (Postgres 16), `updater`, `socket-proxy` |
| Zugang | HTTPS über den Synology Reverse Proxy. Domain und Zertifikat richtet jeder Betreiber selbst ein. |
| Mail | SMTP eines bestehenden Postfachs, Zugangsdaten in `.env` |
| Sprache | Nur Deutsch (Schweiz) |
| Code | Öffentlich auf `github.com/Dave281-ctl/FwZugsApp`, Image auf `ghcr.io/dave281-ctl/fwzugsapp` |

## 2. Technik

| Schicht | Wahl | Begründung |
|---|---|---|
| Frontend | Svelte 5 + Vite als SPA, als PWA mit Service Worker | Kleine Bundles und schnell auf älteren Handys |
| Backend | Node.js 22 + TypeScript + Fastify | Ein Prozess für REST, WebSocket (Live-Chat) und Hintergrundjobs |
| Datenbank | PostgreSQL 16 | Volltextsuche (deutsch, `unaccent`, `pg_trgm`) direkt in der DB, ohne Elasticsearch, was den J3455 schont |
| Migrationen/ORM | Drizzle ORM + SQL-Migrationen | Migrationen laufen beim Start automatisch |
| Jobs | eigene Warteschlange in Postgres (Tabelle `notifications`) | Erinnerungen und verzögerte Pushs; sie ist zugleich das Protokoll fürs Push-Monitoring. Kein pg-boss und kein Redis nötig |
| Push | Web Push (VAPID), Schlüssel werden beim ersten Start erzeugt | Funktioniert auf Android und auf iOS ab 16.4 (nur als installierte WebApp) |
| Mail | Nodemailer (SMTP) | |
| Bilder | sharp | Erzeugt Vorschaubilder. Das Original bleibt byte-genau inkl. EXIF/GPS erhalten. |
| Dokumente | pdf.js (Text aus PDF), eigener kleiner Leser (Text aus DOCX) | Für die Volltextsuche im Dokumentinhalt. Läuft getrennt vom Server mit Zeit- und Speicherlimit. |

Alles läuft in **einem** App-Image. Das Frontend wird vom Backend ausgeliefert.

## 3. Rollen, Gruppen und Rechte

### 3.1 Begriffe

- **Dienstgrade** werden vom Admin definiert (Name, Kürzel, Reihenfolge, Standard-Gruppe). Vorbelegt sind die gängigen Dienstgrade der Schweizer Feuerwehr:

  | Dienstgrad | Kürzel | Standard-Gruppe |
  |---|---|---|
  | Rekrut | Rekr | Mannschaft |
  | Soldat | Sdt | Mannschaft |
  | Gefreiter | Gfr | Mannschaft |
  | Korporal | Kpl | Kader |
  | Wachtmeister | Wm | Kader |
  | Fourier | Four | Kader |
  | Feldweibel | Fw | Kader |
  | Adjutant Unteroffizier | Adj Uof | Kader |
  | Leutnant | Lt | Kader |
  | Oberleutnant | Oblt | Kader |
  | Hauptmann | Hptm | Kader |
  | Major | Maj | Kader |
  | Oberstleutnant | Oberstlt | Kader |

  Funktionen wie Zugführer, Zugführer Stv oder Gruppenführer sind kein Dienstgrad. Sie lassen sich bei Bedarf als Zusatzfeld «Funktion» erfassen (siehe 10.1).
- **Gruppe** ist entweder *Kader* oder *Mannschaft* und wird **pro Person** gespeichert. Sie bestimmt, was die Person sieht, inkl. Kader-Chat.
  - Beim Erfassen einer Person und bei jedem Wechsel des Dienstgrads wird automatisch die Standard-Gruppe des Dienstgrads gesetzt.
  - Der Admin kann die Gruppe danach pro Person frei ändern, z.B. einen Gefreiten als angehendes Kader ins Kader nehmen.
- **Termin-Kader:** Eine Person aus der Mannschaft gilt nur für **einen Termin** als Kader. Sie sieht dort die Kader-Bereiche und den Kader-Thread, aber nicht den Kader-Chat. Die Kader-Notizen kann sie lesen, aber nicht bearbeiten.
- **Admin** ist ein zusätzliches Recht, das an beliebige Personen vergeben werden kann (mehrere Admins sind möglich). Nur Admins verwalten Rechte, Rollen, Dienstgrade, Kategorien, Module und Branding.
- **Reihenfolge der Personen:** Der Admin legt eine feste Reihenfolge fest. Sie gilt überall, z.B. bei den Avataren in der Terminliste.

### 3.2 Rechte-Matrix (Standard, vom Admin anpassbar)

| Recht | Mannschaft | Kader | Admin |
|---|:-:|:-:|:-:|
| Eigene Termine sehen, sich an- und abmelden | ✔ | ✔ | ✔ |
| Kalender mit allen sichtbaren Terminen | ✔ | ✔ | ✔ |
| Persönliche Termine erstellen, andere einladen (siehe 20.4) | ✔ | ✔ | ✔ |
| Zugstermine erstellen/bearbeiten | – (Admin kann freigeben, siehe unten) | ✔ | ✔ |
| Kader-Bereiche in Terminen sehen | – (ausser Termin-Kader) | ✔ | ✔ |
| Eigene ToDos erstellen | ✔ | ✔ | ✔ |
| Kader-ToDos sehen, erstellen und bearbeiten | – | ✔ | ✔ |
| ToDos anderen zuweisen | – (Admin kann freigeben) | ✔ | ✔ |
| Eigene zugewiesene ToDos sehen/abhaken | ✔ | ✔ | ✔ |
| Präsenzliste führen | – | ✔ | ✔ |
| Kader-Chat | – | ✔ | ✔ |
| Eigene Gruppenchats erstellen | ✔ | ✔ | ✔ |
| Benutzer einladen | konfigurierbar: «nur Kader» oder «nur Admin» | ✔ / – | ✔ |
| Personendaten der Mannschaft bearbeiten (siehe 10.1) | – (nur eigene) | ✔ | ✔ |
| Kader-Bemerkungen zu Personen | – (unsichtbar) | ✔ | ✔ |
| Benutzer, Rollen, Geräte, Module, Branding verwalten | – | – | ✔ |

**Termine erstellen:** Standard ist «nur Kader». Der Admin kann das Recht zusätzlich der ganzen Mannschaft oder einzelnen Personen geben, z.B. jemandem, der den Zugsabend organisiert. Personen aus der Mannschaft bearbeiten und löschen nur ihre eigenen Termine.

**Wer welche Termine sieht:**

- Das Kader sieht alle Zugstermine.
- **Persönliche Termine** sehen nur, wer sie erstellt hat, und die Eingeladenen. Weder das Kader noch Admins sehen sie sonst.
- Die Mannschaft sieht Termine, zu denen sie selbst oder die ganze Mannschaft eingeladen ist, und selbst erstellte. Reine Kadertermine sind für sie unsichtbar, auch über einen direkten Link.

### 3.3 Kader-Bemerkungen (Datenschutz)

- Das Feld ist nur für das Kader sichtbar. Für alle anderen gibt es **keinen Hinweis**, dass das Feld existiert, auch nicht in der API-Antwort.
- Jede Änderung wird protokolliert (wer, wann, alter und neuer Wert).
- Verlangt eine Person nach DSG Auskunft, kann der Admin im Protokoll einen Auszug für diese Person erzeugen.

## 4. Login, Sitzungen, Geräte

### 4.1 Erstinstallation

- In `.env` steht `INITIAL_ADMIN_EMAIL`.
- Ist die Datenbank leer, darf sich genau diese Adresse anmelden und wird Admin. Danach wird der Wert ignoriert.

### 4.2 Einladung

1. Kader oder Admin erfasst eine E-Mail-Adresse und den Dienstgrad, dazu optional den Namen. Der Dienstgrad ist Pflicht, weil er die Gruppe bestimmt. Könnte ihn die eingeladene Person selbst wählen, könnte sie sich selbst ins Kader setzen.
   - Einen Kader-Dienstgrad vergeben nur Kader und Admin, auch wenn eine Person aus der Mannschaft das Recht zum Einladen hat.
   - Der Link lässt sich nach dem Einladen auch kopieren und auf anderem Weg schicken.
2. Die eingeladene Person erhält eine Mail mit Link. Der Link ist 7 Tage gültig und nur einmal verwendbar.
3. Beim Öffnen des Links ergänzt die Person ihr Profil und durchläuft das Onboarding.

### 4.3 Login

1. Die Person gibt ihre E-Mail-Adresse ein.
2. Sie erhält einen 6-stelligen Code per Mail. Der Code ist 10 Minuten gültig, nach 5 Fehlversuchen gesperrt und wird gehasht gespeichert.
3. Sie gibt den Code in der App ein und ist eingeloggt.
4. Zur Sicherheit:
   - Für unbekannte Adressen kommt dieselbe Antwort wie für bekannte. So lässt sich nicht herausfinden, wer registriert ist.
   - Anfragen sind pro Adresse und pro IP begrenzt (Rate-Limit).

### 4.4 Sitzung

- Ein zufälliges 256-Bit-Token wird in einem `HttpOnly`-, `Secure`-, `SameSite=Lax`-Cookie gespeichert. In der DB liegt nur der Hash.
- **Gleitende 90 Tage:** Jede Nutzung verlängert die Sitzung. Nach 90 Tagen ohne Nutzung **auf diesem Gerät** ist das Gerät ausgeloggt.
- Auf iOS sind installierte WebApps von der 7-Tage-Löschregel von Safari ausgenommen. Das ist ein weiterer Grund für die Installation.

### 4.5 Geräte

- Jede Sitzung ist ein Gerät, angezeigt z.B. als «iPhone · Safari-WebApp», mit letzter Nutzung und Push-Status.
- Benutzer sehen ihre eigenen Geräte und können sie abmelden.
- Der Admin sieht alle Geräte und kann:
  - ein Gerät **abmelden**: Die Sitzung endet, das Gerät bleibt in der Liste;
  - ein Gerät **löschen**: Sitzung und Push-Abo werden entfernt.

## 5. Navigation und Ansichten

### 5.1 Hauptmenü (Tab-Leiste unten, 5 Punkte)

| Tab | Inhalt |
|---|---|
| **Start** | Startansicht: Als Nächstes, Zu erledigen, Neu, Danach (siehe 20.5) |
| **Termine** | «Meine Liste» oder «Monat» mit allen sichtbaren Terminen |
| **ToDos** | Übersicht aller eigenen und gemeinsamen ToDos (siehe 8.1) |
| **Chats** | Zug-Chat, Kader-Chat, Gruppen- und Einzelchats |
| **Personen** | Verzeichnis mit 📞-Knopf (Anruf mit einem Tipp), Dienstgrad, Fahrberechtigung, Spezialisierung |

- Das **Profilbild oben rechts** führt zu «Ich»: Profil, Einstellungen, Geräte und, nur für Admins, der Admin-Bereich.
- **«＋»** auf Start, Termine und ToDos erstellt einen Termin oder ein ToDo.
- Die **Suche** (🔍) ist oben rechts in Start, Termine und Chats erreichbar und durchsucht alles, was die Person sehen darf.

### 5.2 Terminliste («Termine»)

- Es erscheinen nur die eigenen Termine, also solche, zu denen man eingeladen oder eingeplant ist, dazu die eigenen ToDos mit Fälligkeitsdatum.
- Die Liste beginnt oben mit heute und geht nach unten in die Zukunft. Vergangenes ist über «Frühere anzeigen» erreichbar.
- Jeder Termin ist ein breiter Block:
  - **Zeile 1:** Kategorie-Piktogramm und Titel. Die Schrift ist so gross wie möglich, ohne Umbruch, mit fester Mindest- und Maximalgrösse. Sehr lange Titel werden mit «…» gekürzt.
  - **Zeile 2:** Datum und Zeit, oder «noch kein Datum». Rechts davon die Kader-Avatare (4–6) in der Admin-Reihenfolge:
    - abgemeldet: stark abgeschwächt;
    - nicht eingeplant: erscheint nicht.
    - Die Mannschaft sieht keine Kader-Avatare. Fürs Kader zeigt die Fläche dahinter die Farbe des Planungsstatus (siehe 20.1).
  - **Zeile 3:** Untertitel (optional).
- **Reihenfolge oben in der Liste:**
  1. **Termine von heute** stehen immer zuoberst. So sieht man am Durchführungstag die aktuelle Übung als Erstes.
  2. **Heute fällige ToDos** folgen direkt unter den Terminen von heute.
  3. **Termine ohne Datum**, deren «relevant ab» erreicht ist, folgen direkt darunter. Sie sind eine Erinnerung ans Kader, dass diese Termine noch geplant werden müssen. Wer am nächsten am «relevant bis» ist, steht zuerst.
  4. Danach folgen die kommenden Termine und ToDos mit Datum, chronologisch.
- **Termine ohne Datum** erscheinen ab ihrem «relevant ab» und bis zu ihrem «relevant bis». Je näher das «relevant bis» rückt, desto auffälliger werden sie (Farben siehe Kapitel 11):
  - ab 7 Tage vorher: **Wichtig** (❗ Orange);
  - ab 3 Tage vorher: **Dringend** (⚠ Rot).
- Termine mit Datum bekommen keine Hervorhebung als Wichtig oder Dringend.
- Wichtig und Dringend sieht nur, wer den Kader-Bereich sieht. Es ist eine Aufforderung zum Planen.
- **Kategorien** unterscheiden sich nur dezent: Piktogramm und eine schmale farbige Kante links. Offizielle Termine haben eine geschlossene Kante, inoffizielle eine gestrichelte.
- **Selbst wählbar** unter «Ich → Darstellung Terminliste»: Avatare, Untertitel, Ort, meine ToDos, ungelesene Thread-Nachrichten, Teilnahme-Status. Standardwerte setzt der Admin.
- **Schnell abmelden:** Wischen nach links ergibt «Kann nicht». Bei inoffiziellen Terminen gibt es zusätzlich «Bin dabei».

### 5.3 Termin-Detailansicht (eigene Seite)

- **Kopfbereich** (für alle): Titel, Kategorie, Datum, optional Ort mit Kartenlink, Teilnahmeknöpfe.
- **Teilnahme:** eine Zeile mit den Zahlen. Sie öffnet «Teilnahme & Präsenz» (siehe 8.2) mit allen Personen, zuerst Kader, dann Mannschaft, je mit Status. Die Mannschaft sieht nur die Mannschaft, ohne Kader und Verantwortliche (siehe 20.1).
- **Mannschafts-PDF** (für alle): «Übungsablauf». Es wird nicht versioniert, ein neues PDF ersetzt das alte.
- **Kader-Bereich**: dezent anders hinterlegt, mit 🔒-Symbol und der Beschriftung «Nur Kader sichtbar». Darin liegen:
  - je nach Einstellung des Admins (siehe 7.1) das Kader-Dokument (DOCX/PDF) mit Versionsliste **oder** der Planungsstatus;
  - die Kader-Notizen.
- **ToDos:** alle zum Termin, welche die Person sehen darf (siehe 8.1).
- **Diskussion:** Knöpfe «Im ganzen Zug» und «Im Kader». Ein Thread existiert erst, wenn ihn jemand eröffnet.

### 5.4 Kalender

- Monatsansicht mit Punkten in den Kategoriefarben und darunter die Liste des gewählten Tages. Termine ohne Datum stehen in einem eigenen Abschnitt.
- Ein «＋»-Knopf führt durch das Erstellen. Persönliche Termine brauchen nur Titel, Datum/Zeit, optional Ort und «Wer kommt mit?». Für Zugstermine:
  1. Kategorie
  2. Titel und Untertitel
  3. Datum, oder «noch kein Datum» mit relevant ab/bis
  4. Teilnehmende: «Ganzes Kader» / «Ganze Mannschaft» als Gruppe, einzelne Personen dazu oder weg, Termin-Kader markieren
  5. optional Ort
- **Eingeladene Gruppen sind dynamisch:** Wer später zum Zug kommt, ist bei künftigen Terminen der Gruppe automatisch dabei, bei vergangenen nicht.
- Wird ein Termin bearbeitet, bleiben die Antworten erhalten. Nach dem Termin lässt sich die eigene Antwort nicht mehr ändern.
- **Kalender-Abo (iCal):** Jede Person kann unter Einstellungen einen persönlichen, geheimen Abo-Link erzeugen und jederzeit neu erzeugen, um den alten ungültig zu machen.
  - **Was synchronisiert wird,** wählt jede Person selbst:
    - Termine: keine / nur inoffizielle / alle;
    - eigene ToDos mit Fälligkeitsdatum: ja/nein.
  - **Standard:** nur inoffizielle Termine und die ToDos.
  - Im Abo erscheinen nur Termine, zu denen die Person eingeladen oder eingeplant ist. Termine ohne Datum und abgemeldete Termine erscheinen nicht. Vergangene bleiben 90 Tage im Abo. Ohne Endzeit wird eine Dauer von 2 Stunden angenommen.
  - ToDos werden als ganztägige Einträge am Fälligkeitstag geliefert. Aufgaben im iCal-Format (VTODO) werden von vielen Kalender-Apps, z.B. Google Kalender, nicht angezeigt.

## 6. Chat

### 6.1 Chat-Arten

| Chat | Sichtbar für | Hinweis |
|---|---|---|
| Zug-Chat | alle | fest, nicht löschbar |
| Kader-Chat | Kader | fest; für die Mannschaft unsichtbar |
| Gruppen | Mitglieder | von allen erstellbar |
| Einzelchats | 2 Personen | privat |
| Threads | Kader-Thread: Kader und Termin-Kader; Zug-Thread: alle, die den Termin sehen | pro Termin, erst wenn eröffnet |

**Regeln für Gruppen und Einzelchats:**

- Wer später zu einer Gruppe kommt, sieht immer auch die alten Nachrichten, ebenso in Suche und Galerie. Sie zählen aber nicht als ungelesen.
- Jedes Mitglied darf die Gruppe umbenennen und Personen hinzufügen. Entfernen darf nur, wer die Gruppe erstellt hat. Verlässt diese Person die Gruppe, übernimmt das langjährigste Mitglied. Eine leere Gruppe wird gelöscht.
- In einem Einzelchat mit einer deaktivierten Person kann man lesen, aber nicht mehr schreiben.

### 6.2 Threads ohne Doppelspurigkeit

- Jede Nachricht existiert genau **einmal**. Ein Termin-Thread hängt an seinem «Eltern-Chat», also am Kader- oder am Zug-Chat.
- Im Eltern-Chat erscheint eine **Thread-Karte**, z.B. «💬 Übung Atemschutz 12.3. · 3 neue Antworten». Bei neuer Aktivität rutscht sie nach unten, wie eine neue Nachricht.
- Im Termin sieht man denselben Thread.
- **Navigation:**
  - Der Thread ist ein eigener Bildschirm. Unter dem Titel stehen zwei Chips: «📅 Zum Termin» und «💬 Kader-Chat» bzw. «Zug-Chat».
  - Der Zurück-Pfeil führt immer dorthin, wo man herkam.
  - Öffnet man den Thread über eine Push-Mitteilung, führt der Zurück-Pfeil in den Eltern-Chat. Das entspricht der WhatsApp-Gewohnheit: Man landet im Chat.
- **Terminlinks:** Über «📎 → Termin» lässt sich in jedem Chat eine Termin-Karte einfügen. Wer sie antippt, öffnet den Termin. Die Mannschaft sieht nur die Mannschafts-Infos.
- Termine nur für das Kader verrät die App der Mannschaft nirgends, auch nicht über Threads, Termin-Karten oder die Suche.
- Das Termin-Kader findet den Kader-Thread im Termin und in der eigenen Chatliste, sieht aber den Kader-Chat nicht.

### 6.3 Funktionen (MVP)

- Text, Fotos, Dateien, Emoji-Reaktionen, Antworten/Zitieren, Bearbeiten, Löschen («Nachricht gelöscht»), «Gelesen von», @Erwähnungen, Umfragen, Terminlinks
- **Emoji-Reaktionen wie bei WhatsApp:**
  - Unter der Nachricht steht eine kleine Leiste mit den vergebenen Emojis und der Gesamtzahl, z.B. «👍❤️😂 5».
  - Ein Tipp auf die Leiste öffnet von unten ein Fenster. Oben stehen «Alle 5 · 👍 3 · ❤️ 1 · 😂 1»; darunter die Liste, wer welches Emoji gegeben hat.
  - Ein Tipp auf ein Emoji in diesem Fenster setzt es als eigene Reaktion. Die eigene Reaktion ist markiert und lässt sich dort mit einem Tipp wieder entfernen.
  - Wie bei WhatsApp hat jede Person pro Nachricht eine Reaktion. Eine neue ersetzt die alte.
  - Neue Reaktionen setzt man wie gewohnt durch langes Drücken auf die Nachricht.
- **Bearbeiten und Löschen:** Eigene Nachrichten lassen sich ohne Zeitlimit bearbeiten und löschen, Umfragen nur löschen oder beenden. Der Admin darf fremde Nachrichten löschen, aber nur in Chats, die er sieht.
- **Umfragen** zeigen, wer wie gestimmt hat.
- Neue Personen beginnen ohne ungelesene alte Nachrichten.
- Mediengalerie pro Chat und pro Termin. Fotos mit GPS haben einen Link zu Google Maps. Eine eingebettete Karte gibt es nicht, weil sie schon beim Ansehen Daten an Dritte senden würde.
- **Live:** Neue Nachrichten erscheinen sofort (WebSocket). Ohne WebSocket fragt die App alle 20 Sekunden nach.
- Später vielleicht: Sprachnachrichten, Videos

### 6.4 Fotos und Dateien

- Das Original wird unverändert gespeichert. EXIF, GPS und Aufnahmezeit bleiben erhalten.
- Im Chat wird nur eine Vorschau angezeigt. Das Original lädt man mit einem Tipp.
- **«In Fotos sichern»** öffnet das Teilen-Menü (iOS) bzw. lädt das Foto herunter (Android). Automatisches Speichern in die Galerie erlauben die Betriebssysteme bei WebApps **nicht**.
- Auf iOS muss beim Hochladen in der Fotoauswahl unter «Optionen → Standort» der Standort aktiviert sein, sonst entfernt iOS die GPS-Daten. Die App zeigt dazu beim ersten Foto-Upload einen kurzen Hinweis. Das Verhalten muss noch auf einem echten iPhone getestet werden.
- Das Upload-Limit ist hoch angesetzt, standardmässig 200 MB pro Datei. Es lässt sich mit `MAX_UPLOAD_MB` in der `.env` ändern.
- Programme, Skripte, HTML und SVG werden abgelehnt.
- Fotos, die der Server nicht lesen kann (z.B. manche HEIC-Dateien), erscheinen als Datei ohne Vorschau.
- Hochgeladene, aber nie gesendete Dateien werden nach 24 Stunden gelöscht.
- Fotos und Dateien werden wie alle Inhalte nach 2 Jahren gelöscht (siehe 7.2).

### 6.5 Privatsphäre

- Gruppen und Einzelchats, in denen der Admin nicht Mitglied ist, sind für ihn in der App unsichtbar. Er sieht nur deren Anzahl.
- Es gibt **keine** Ende-zu-Ende-Verschlüsselung. Wer direkten Zugriff auf das NAS oder die Datenbank hat, kann technisch alles lesen. Das wird so im Kleingedruckten erwähnt.

## 7. Dokumente, Planungsstatus und Suche

- **Kader-Dokument (DOCX/PDF):** Jedes Hochladen erzeugt eine neue Version. Alle Versionen bleiben erhalten und sind mit Datum und Person aufgelistet. Jede Version ist herunterladbar und durchsuchbar.
  - Hochladen darf das Kader. Das Termin-Kader kann alle Versionen lesen, aber keine neue hochladen.
  - Möglich sind DOCX und PDF. Das alte Word-Format (.doc) und Dateien mit Makros (.docm) werden abgelehnt.
- **Mannschafts-PDF:** nur eine Datei. Beim Ersetzen wird die alte gelöscht. Hochladen darf das Kader und wer den Termin bearbeiten darf. Bei inoffiziellen Terminen heisst der Bereich «Programm» statt «Übungsablauf».
- Eingescannte PDFs enthalten keinen Text. Die Suche findet dort nur den Dateinamen; die App weist beim Hochladen darauf hin.
- **Globale Suche** über Termine, Chatnachrichten, Dokumentinhalte (alle Versionen, mit Hinweis «gefunden in Version 3»), Personen und ToDos.
  - Die Suche toleriert Umlaute und Tippfehler, z.B. findet «uebung» auch «Übung».
  - Ergebnisse werden nach Bereichen gruppiert.
  - Es erscheint **nur, was die Person sehen darf.** Das wird serverseitig geprüft.

### 7.1 Planungsstatus statt Kader-Dokument

Nicht jeder Zug arbeitet mit einem detaillierten Übungsprogramm als Dokument. Der Admin legt deshalb fest, was im Kader-Bereich eines Termins erscheint:

- **Kader-Dokument** (Standard): wie oben beschrieben, mit Versionen;
- **Planungsstatus:** Das Kader setzt nur den Stand der Übungsplanung.

Für den Planungsstatus gilt:

- Der Status ist wie das Kader-Dokument nur für das Kader sichtbar (inkl. Termin-Kader).
- Jedes Kader kann ihn mit einem Tipp ändern, das Termin-Kader kann ihn nur lesen. Unter dem Status steht, wer ihn wann zuletzt geändert hat.
- Welche Status es gibt, definiert der Admin selbst: Name, Farbe, Reihenfolge und ob der Status «abgeschlossen» bedeutet. Vorbelegt sind:

  | Status | Bedeutung |
  |---|---|
  | Offen | Noch niemand hat mit der Planung begonnen. Gilt für jeden neuen Termin. |
  | In Planung | Jemand arbeitet am Übungsprogramm. |
  | Zur Prüfung | Das Programm steht und wird im Kader abgestimmt. |
  | Bereit | Die Übung ist fertig geplant (abgeschlossen). |

- Neue Termine beginnen mit dem obersten wählbaren Status. Mindestens ein Status bleibt immer wählbar.
- Ein Status lässt sich nur löschen, wenn kein Termin ihn verwendet. Sonst kann der Admin ihn deaktivieren: Er bleibt bei bestehenden Terminen sichtbar, ist aber nicht mehr wählbar.
- Wechselt der Admin zwischen Dokument und Status, bleiben die Daten der anderen Variante erhalten. Sie sind ausgeblendet, auch in der Suche, und erscheinen wieder, wenn zurückgewechselt wird.

### 7.2 Automatische Löschung nach 2 Jahren

Alle Inhalte werden nach 2 Jahren automatisch gelöscht, nur die Personen bleiben.

| Inhalt | Gelöscht 2 Jahre nach … |
|---|---|
| Chatnachrichten inkl. Fotos, Dateien, Reaktionen und Umfragen | dem Senden |
| Termine inkl. Kader-Dokument (alle Versionen), Mannschafts-PDF, ToDos, Kader-Notizen und Threads | dem Termindatum, bei Terminen ohne Datum dem «relevant bis» |
| Benachrichtigungen und Push-Protokoll | dem Versand |

- **Bleibt erhalten:** Personen mit Profil, Zusatzfeldern und Kader-Bemerkungen (inkl. Protokoll), dazu Einstellungen, Kategorien, Dienstgrade und die festen Chats (Zug-Chat, Kader-Chat) als leere Hülle. Gruppen- und Einzelchats bleiben ebenfalls bestehen, auch wenn alle Nachrichten gelöscht sind.
- Der Aufräumjob läuft jede Nacht. Aus den DB-Backups verschwinden die gelöschten Inhalte nach Ablauf der Backup-Aufbewahrung (Standard 30 Tage).
- Der Hinweis auf die 2-Jahres-Löschung steht im Kleingedruckten unter Einstellungen.

## 8. ToDos und Präsenzliste

### 8.1 ToDos

- Alle können ToDos erstellen, in einer Schnell-Eingabezeile wie bei einer Notiz-App oder mit allen Angaben unter «Details». Ein Termin ist nicht nötig und lässt sich später verknüpfen oder lösen.
- Ein ToDo kann ein Fälligkeitsdatum haben. Anderen zuweisen darf nur, wer das Recht «ToDos anderen Personen zuweisen» hat (Standard: Kader).
- **Wer es sieht** steht bei jedem ToDo im Klartext, z.B. «Sichtbar für: dich und Anna Huber»:
  - **Privat:** wer es erstellt hat und die zugewiesene Person. Auch Admins sehen es nicht.
  - **Ganzes Kader:** dazu das Kader und das Termin-Kader des verknüpften Termins. Erstellen darf es, wer das Recht «Kader-ToDos» hat.
  - Ändern kann das nur, wer das ToDo erstellt hat. Verknüpfen allein zeigt es niemandem sonst, ausser bei Kader-ToDos dem Termin-Kader; das Formular sagt es vor dem Speichern.
- **Übersicht** im Tab «ToDos»: «Für mich», «Von mir» und fürs Kader «Kader», sortiert nach überfällig, bald fällig (7 Tage), später und ohne Datum. Erledigte bleiben dort 14 Tage sichtbar.
- Abhaken dürfen die zugewiesene Person, wer es erstellt hat und bei Kader-ToDos das Kader. Das Termin-Kader hakt nur die eigenen ab.
- Zuweisen kann man nur Personen, die den verknüpften Termin sehen. Verliert jemand die Sicht auf den Termin, verschwinden auch die ToDos bei dieser Person.
- Ein ToDo mit Fälligkeitsdatum erscheint in der Terminliste der zugewiesenen Person. Überfällige bleiben dort unter «Heute», bis sie erledigt sind.
- Wird ein Termin gelöscht, bleiben offene ToDos ohne Termin erhalten. ToDos ohne Termin werden 2 Jahre nach dem Erledigen gelöscht, offene 2 Jahre nach der letzten Änderung, frühestens nach der Fälligkeit.
- Wer ein ToDo bekommt, wird nach 1 Minute benachrichtigt (siehe 9.1). Mehrere zum gleichen Termin werden zusammengefasst. Wer sich selbst eines zuweist, bekommt nichts.

### 8.2 Präsenzliste

- Grosse Zeilen zum Abhaken.
- Oben stehen Zähler: «Mannschaft 9/11 · Kader 4/5 · Gäste 2 · Total 15».
- Ein Umschalter wechselt zwischen **Anmeldung** (wer kommt; Berechtigte setzen den Status anderer), **Start** und **Ende**. Start und Ende haben je eigene Häkchen. Am Termintag öffnet sich direkt «Start».
- Wer keine Präsenzliste führt, sieht nur die Anmeldung.
- «＋ Gast» fügt eine Zeile mit nur einem Namen hinzu.
- Mehrere Kader können gleichzeitig abhaken. Die Liste aktualisiert sich live.
- Die Liste gibt es nur bei Terminen mit Datum.
- Abgemeldete stehen abgeschwächt auf der Liste und zählen nicht als erwartet. Kommen sie trotzdem, lassen sie sich abhaken und zählen mit.
- «Ende» enthält nur Personen und Gäste, die am Start abgehakt wurden. Nachzügler kommen mit «＋ Später gekommen» dazu.
- Die Liste wird nicht ausgewertet und 30 Tage nach dem Termin automatisch gelöscht.

## 9. Benachrichtigungen

### 9.1 Kanäle

- Push und/oder Mail, pro Ereignistyp einstellbar: neue Einladung, Termin geändert, Chatnachricht (alle / nur Erwähnungen / aus), ToDo zugewiesen, Erinnerung.
- **Standard:** Push ist für alles eingeschaltet. Mails kommen bei neuen, geänderten und abgesagten Terminen, nicht bei Erinnerungen und Nachrichten. Für neue ToDos ist die Mail aus.
- **Nachrichten:** Der Push geht nach wenigen Sekunden raus, aber nur wenn die Nachricht noch ungelesen ist. Mehrere Nachrichten im gleichen Chat werden zu einer Mitteilung. Mails kommen erst nach 10 Minuten ungelesen und enthalten den Text der Nachricht nicht. «Nur Erwähnungen» umfasst auch Einzelchats.
- **Termine:** Mitteilungen gehen nach 1 Minute raus, damit schnelle Korrekturen zusammengefasst werden. Als «geändert» zählen nur Datum, Zeit und Ort. Ändern Datum oder Zeit, erfahren es auch Abgemeldete; bei einem neuen Ort oder einer Absage nur die anderen. Zu vergangenen Terminen kommt nichts.
- Push gehört zum angemeldeten Gerät. Wer sich abmeldet, bekommt dort keinen Push mehr.

### 9.2 Erinnerungen

- Die Person wählt «am Vortag um [Zeit]», «[X] Stunden vorher» oder beides. Standard ist am Vortag um 19:00.
- An offizielle Termine werden alle erinnert, die nicht abgemeldet sind, an inoffizielle nur, wer zugesagt hat.
- Wurde der Termin erst nach dem Erinnerungszeitpunkt erstellt, entfällt die Erinnerung. Das gilt auch, wenn die App zu diesem Zeitpunkt mehr als 3 Stunden nicht lief.

### 9.3 Nachtruhe

- Nachrichten sind sofort in der App sichtbar. Die Push-Mitteilung wird bis zum Ende der Nachtruhe zurückgehalten, Mails ebenso.
- Standard ist 22:00 bis 06:00.
- Wurde die Nachricht bis dahin schon gelesen, entfällt der Push.

### 9.4 Ferien

- Während der Ferien gibt es keine Pushs und keine Mails.
- Nach den Ferien kommt **eine** Zusammenfassung mit dem, was wichtig und noch offen ist:
  - offene Teilnahmeentscheide;
  - eigene offene ToDos;
  - ungelesene @Erwähnungen.
- Sie kommt am Tag nach den Ferien um 08:00, nur wenn etwas offen ist: als Push, ohne Push-Gerät als Mail.
- Termine bleiben offen und werden nicht automatisch abgesagt.

### 9.5 Hinweis an den Absender

- Ist ein Empfänger in der Nachtruhe oder in den Ferien, öffnet sich von unten ein Hinweisfenster, z.B. «🌙 Max erhält die Mitteilung um 06:30 · 🏖 Lisa ist bis 3.4. abwesend».
- Das Fenster schliesst sich nach ein paar Sekunden von selbst und lässt sich wegwischen. Es erscheint pro Chat höchstens alle 30 Minuten.
- Wer gar keine Mitteilung bekäme (kein Push-Gerät, Mail aus), steht bei der Nachtruhe nicht im Hinweis.

### 9.6 Push-Monitoring (Admin)

- Pro Mitteilung ist ein Status sichtbar:
  - **gesendet:** Der Push-Dienst hat die Mitteilung angenommen.
  - **zugestellt:** Der Service Worker auf dem Gerät hat die Anzeige bestätigt.
  - **fehlgeschlagen**, mit Fehlergrund.
- Der Admin sieht eine Liste, wer Push auf welchen Geräten aktiv hat, und kann einer Person einen Test-Push senden.
- Abgelaufene Push-Abos werden automatisch entfernt.
- Inhalte von Mitteilungen sind im Monitoring nicht sichtbar, nur Person, Art, Gerät und Status.

### 9.7 Push-Erinnerung

- Wer keinen Push aktiv hat, bekommt etwa einmal im Monat ein freundliches Slide-up mit einer Anleitung zum Aktivieren. In der installierten App erscheint es zusätzlich beim ersten Start.

## 10. Benutzer und Einstellungen

### 10.1 Personenfelder

- **Pflicht:** Dienstgrad, Vorname, Nachname, E-Mail.
- **Optional:** Natelnummer, Fahrberechtigung (Freitext), Spezialisierung (Freitext, z.B. «Atemschutz, Maschinist»), Profilbild. Ohne Bild werden die Initialen angezeigt.
- **Wer bearbeiten darf:**
  - Jede Person bearbeitet ihre eigenen Daten, ausser Dienstgrad und E-Mail-Adresse.
  - Das Kader darf die Personendaten der Mannschaft bearbeiten, inkl. Dienstgrad und Zusatzfeldern, deren Sichtbarkeit «alle» oder «Kader» ist.
  - Folgendes bleibt dem Admin vorbehalten:
    - die E-Mail-Adresse anderer Personen, weil sie zugleich der Login ist. Sonst könnte jemand den Login auf die eigene Adresse umleiten.
    - die Gruppe, das Admin-Recht und das Deaktivieren.
  - Ändert das Kader den Dienstgrad, setzt die App automatisch die Standard-Gruppe des neuen Dienstgrads (siehe 3.1).
  - Änderungen durch andere werden im `audit_log` protokolliert (wer, wann, alter und neuer Wert).
- **Zusatzfelder:** Der Admin kann eigene Felder definieren (Text, Zahl, Datum, Ja/Nein, Auswahl). Für jedes Feld legt er fest, wer es sieht: alle, Kader oder Admin. Der Feldtyp lässt sich nachträglich nicht ändern.

### 10.2 Benutzer-Einstellungen

- Hell/Dunkel (Standard: dunkel)
- Nachtruhe (von/bis)
- Ferien (von/bis, mehrere Einträge möglich)
- Benachrichtigungen (Push und Mail je Ereignis)
- Erinnerungen
- Darstellung der Terminliste
- Kalender-Abo
- Geräte

### 10.3 Admin-Bereich

- **Benutzer:** Gruppe (Kader/Mannschaft), Admin-Recht, einzelne Rechte wie «Termine erstellen», deaktivieren
- **Personen-Reihenfolge**
- **Dienstgrade** mit Standard-Gruppe
- **Rollen und Rechte**
- **Termin-Kategorien:** Name, offiziell ja/nein, Farbe, Piktogramm. Piktogramme stammen aus einer eingebauten Symbol-Bibliothek oder sind eigene SVG/PNG-Dateien.
- **Zusatzfelder**
- **Standardeinstellungen für neue Benutzer**
- **Kader-Bereich:** Kader-Dokument oder Planungsstatus; Liste der Planungsstatus
- **Module ein/aus:** Chat, Dokumente in Terminen, Präsenzliste, ToDos. Ein deaktiviertes Modul verschwindet komplett aus der Oberfläche. Die Daten bleiben erhalten.
- **Buttons bei den Kontaktinfos:** Anrufen, SMS, Direktnachricht, «Im Zug-Chat» (öffnet den Zug-Chat mit `@Name`); einzeln ein/aus, gilt für alle
- **Branding:** App-Name, 2 Primärfarben, Logo. Daraus werden das App-Icon und das Manifest automatisch erzeugt.
- **Einladungen:** wer einladen darf
- **Geräte:** abmelden/löschen
- **Push-Monitoring**
- **Kader-Bemerkungs-Protokoll**
- **Updates:** installierte Version, Regel (aus / nur 0.0.X / 0.X.X / alle), Verlauf
- **Backups:** Liste, Aufbewahrung
- **Speicherverbrauch**

## 11. Gestaltung

- **Stil:** modern und aufgeräumt, viel Weissraum bzw. Schwarzraum, abgerundete Karten, systemnahe Schrift (Inter). Die Bedienung ist auf Daumen-Reichweite ausgelegt.
- **Knöpfe:** gefüllte Fläche für die Hauptaktion, umrandet für Nebenaktionen, Textlinks nur für Unwichtiges. Mindestgrösse 44×44 px.
- **Farbkonzept** (immer zusammen mit Symbol und Wort, nie nur über die Farbe):
  - **Dringend:** Rot mit ⚠
  - **Wichtig:** Orange mit ❗
  - **Normal:** neutral, je nach Modus Schwarz oder Weiss
- **Vorbelegtes Branding:**
  - Primär ein gedecktes Feuerwehrrot `#B3261E`, nur für Akzente wie den aktiven Tab und das Logo;
  - Sekundär Anthrazit `#2B2F36`;
  - Logo: ein eigenes, schlichtes Helm-Flammen-Symbol.
  - ⚠ Weil Rot auch «dringend» bedeutet, wird die Primärfarbe bewusst sparsam eingesetzt. Wer im Branding eine rote Primärfarbe wählt, bekommt einen Hinweis.
  - Das Schweizer Wappen und Logos der Feuerwehrverbände werden nicht verwendet, weil sie geschützt sind.

## 12. Onboarding

1. **Willkommen:** Alles für den Zug an einem Ort.
2. **Start:** Was steht an, was muss ich tun, was ist neu?
3. **Antworten:** «Dabei» oder «Kann nicht» mit einem Tipp.
4. **Planen** (nur Kader): Planung, Notizen und Kader-ToDos im Termin.
5. **Eigenes eintragen:** persönliche Termine und ToDos, und wer sie sieht.
6. **Chats, Personen und Einstellungen** in je einem Satz.
7. **Installieren:** Die Anleitung passt sich dem erkannten Gerät an:
   - iOS: Safari → Teilen → «Zum Home-Bildschirm»
   - Android: Menü → «App installieren»
8. **Push aktivieren:** auf dem Natel nur in der installierten App, am Computer auch im Browser. Auf dem iPhone muss man sich in der installierten App nochmals anmelden.

Durchblättern lässt sich das Onboarding mit Wischen oder Tippen. Unter «Ich → Hilfe» kann man es jederzeit wiederholen.

## 13. Sicherheit (NAS-Schutz)

### Netzwerk

- Die App lauscht nur auf `127.0.0.1:<APP_PORT>` des NAS. Erreichbar ist sie **ausschliesslich** über den Synology Reverse Proxy, auch nicht direkt im LAN.
- Postgres und der Socket-Proxy liegen in **internen** Docker-Netzen ohne Internetzugang und ohne Port nach aussen.

### HTTP

- Es werden nur die Header des Reverse Proxy vertraut (Trust Proxy).
- Sicherheits-Header: HSTS, strenge CSP, `X-Content-Type-Options`, `Referrer-Policy`, Permissions-Policy.
- Eigene Formular-Endpunkte sind gegen CSRF geschützt (SameSite-Cookie, eigener Request-Header und Prüfung der Herkunft).

### Login

- Rate-Limits auf Code-Anfrage und -Prüfung, gestaffelte Sperren und ein Protokoll fehlgeschlagener Versuche.
  - Nach 10 falschen Codes in einer Stunde oder 20 an einem Tag gibt es für diese Adresse keinen neuen Code. Die Antwort ist dieselbe wie sonst.
  - Protokoll und IP-Adressen werden nach 90 Tagen gelöscht.
- Es gibt keine Passwörter, die gestohlen werden könnten.

### Uploads

- Grössenlimit und Prüfung des Dateityps über den Inhalt (Magic Bytes), nicht über die Endung.
- Dateien werden unter zufälligen Namen gespeichert und mit `Content-Disposition` und `nosniff` ausgeliefert.
- SVG-Piktogramme werden bereinigt (Sanitizing).

### Container

- Die App läuft als Nicht-root-Benutzer, mit read-only Dateisystem, `no-new-privileges` und `cap_drop: ALL`.
- Speicherlimits schützen das NAS.

### Updater

- Der Updater spricht **nicht** direkt mit dem Docker-Socket, sondern über `docker-socket-proxy`. Der Proxy erlaubt nur die nötigen API-Aufrufe (Container, Images, Netzwerke).
- ⚠ Wer Container erstellen darf, hat faktisch Root-Rechte auf dem NAS, auch über den Proxy. Darum liegt er in einem Netz, in dem nur der Updater ist, und der Updater ist standardmässig aus.
- Updater und App weisen sich mit `UPDATER_TOKEN` aus. Über den Reverse Proxy ist diese Schnittstelle nicht erreichbar.

### Geheimnisse

- Geheimnisse stehen nur in `.env`, das nie im Git landet. Im Repo liegt nur `.env.example`.
- VAPID-Schlüssel werden beim ersten Start erzeugt und in der DB gespeichert.

### Lieferkette

- Dependabot, CodeQL und ein Image-Scan (Trivy) laufen in GitHub Actions.
- Basis-Images werden auf Versionen fixiert.

### Empfehlungen für DSM (ausführlich in [BETRIEB.md](BETRIEB.md))

- Firewall: nur 443 offen
- Automatische Sperre aktiv
- 2FA für DSM-Konten
- DSM nicht vom Internet erreichbar
- Let's-Encrypt-Zertifikat

## 14. Releases, Image-Build, Auto-Update

### 14.1 Versionierung

- **Start mit 0.0.1.** Fixes und kleine Änderungen erhöhen die letzte Stelle (0.0.**X**), neue Funktionen die mittlere (0.**X**.0). Die erste Stelle wird nur auf deine Anweisung erhöht.
- Ein Release wird **nur auf deine Anweisung** erstellt:
  1. Tag `vX.Y.Z` auf main;
  2. GitHub Release mit Changelog.

### 14.2 GitHub Actions

| Workflow | Auslöser | Was passiert |
|---|---|---|
| `ci.yml` | Push und PR | Lint, Typprüfung, Tests, Test-Build |
| `release.yml` | Release veröffentlicht | Image für `linux/amd64` bauen, Push nach `ghcr.io/dave281-ctl/fwzugsapp` mit den Tags `X.Y.Z` und `X.Y`; zusätzlich `fwzugsapp-updater` mit `X.Y.Z` und `latest` |

### 14.3 Auto-Update (jede Nacht 03:00, Zeitzone Europe/Zurich)

1. Der Updater holt sich die Regel aus der App. Mögliche Werte: aus, nur Patch (Standard), Patch und Minor, alle. Der Admin kann eine Version auch sofort installieren.
2. Er liest die verfügbaren Versionen von GHCR und wählt die höchste erlaubte.
3. Gibt es eine neuere Version:
   1. Der Updater lädt das Image, die App erstellt ein DB-Backup.
   2. Er ersetzt den Container der App durch einen gleichen mit der neuen Version. Dafür spricht er direkt mit der Docker Engine API: Das geht auch mit dem älteren Docker von DSM.
   3. Er wartet auf den Healthcheck und setzt dann `APP_VERSION` in `.env`.
4. Schlägt der Healthcheck fehl, wird das Backup zurückgespielt und die alte Version wieder gestartet. Eine misslungene Version wird nachts nicht nochmals versucht.
5. Wird ein Update unterbrochen, z.B. durch einen Stromausfall, bringt der Updater es beim nächsten Start zu Ende oder nimmt es zurück.
6. Das Ergebnis erscheint im Admin-Bereich. Der Admin erhält eine Mail, wenn ein Update fehlschlägt.

Weil die installierte Version immer sichtbar in `.env` steht, ist auch ein manuelles Zurücksetzen einfach.

### 14.4 Backups

- Täglich um 02:30 erstellt die App einen DB-Dump in `./backups`. Er wird 30 Tage aufbewahrt; das ist einstellbar.
  - Die drei neusten bleiben immer. Ein verpasstes Backup wird beim Start nachgeholt, ein misslungenes stündlich wiederholt; der Admin erhält eine Mail.
  - Die Liste ist der Ordner selbst, eine Tabelle gibt es dafür nicht.
  - Wiederherstellen: `node dist/restore.js <Datei>` bei gestoppter App, alles oder nichts.
- Nach dem Backup räumt die App auf (2-Jahres-Löschung und kurzlebige Daten).
- Uploads liegen unter `./data/uploads`.
- Den ganzen Ordner sichert Hyper Backup.

## 15. Datenmodell (Übersicht)

| Bereich | Tabellen |
|---|---|
| Benutzer | `users` (inkl. Gruppe), `ranks` (inkl. Standard-Gruppe), `roles`, `role_permissions`, `user_permissions` (Rechte für einzelne Personen), `user_custom_fields`, `custom_field_values`, `kader_notes`, `kader_notes_log` |
| Zugang | `sessions` (Geräte), `login_codes`, `invitations`, `push_subscriptions` |
| Einstellungen | `settings` (global, Branding, Module, Standards), `user_settings`, `absences` |
| Termine | `event_categories`, `events`, `event_participants` (Status, Termin-Kader), `document_versions` (Kader-Dokument, inkl. extrahiertem Text), `planning_statuses`, `events.planning_status_id` (inkl. geändert von/am), `team_pdfs`, `todos`, `attendance_entries` (Person oder Gast, Start/Ende) |
| Chat | `chats` (Typ: zug/kader/gruppe/direkt/thread; `parent_chat_id`; `event_id`), `chat_members`, `messages`, `message_reactions`, `chat_reads` (bis wohin gelesen), `attachments`, `polls`, `poll_votes` |
| Betrieb | `notifications`, `notification_deliveries` (gesendet/zugestellt/fehlgeschlagen), `audit_log`, `update_history` |

## 16. Repo-Struktur

```
FwZugsApp/
├─ apps/
│  ├─ server/     Fastify-Backend, Jobs, Migrationen
│  └─ web/        Svelte-PWA
├─ updater/       Auto-Update-Dienst
├─ deploy/        docker-compose.yml, .env.example, Synology-Anleitung
├─ docs/          Plan, Architektur, Betriebsanleitung
└─ .github/       Workflows, Dependabot
```

**Git-Ablauf:** Jede Änderung beginnt auf einem eigenen Branch (`feature/…`, `bug/…`, `docs/…`, `chore/…`). Nach Abschluss folgt ein Pull Request auf main. Commit-Nachrichten folgen den Conventional Commits.

## 17. Meilensteine

| # | Inhalt | Ergebnis |
|---|---|---|
| M0 | Grundgerüst: Monorepo, CI, Dockerfile, Compose, Healthcheck, Migrationen, Erst-Admin | Läuft leer auf dem NAS |
| M1 | Login per Code, Einladungen, Profile, Dienstgrade, Rollen/Rechte, Geräte, Personenliste mit Anruf, Branding, Module, Hell/Dunkel | Erstes Release 0.0.1 |
| M2 | Kategorien, Termine (mit/ohne Datum), Teilnahme, Terminliste, Kalender, Detailansicht, iCal-Abo, Zusatzfelder, Kader-Bemerkungen mit Protokoll | |
| M3 | Chat: Zug/Kader/Gruppen/Direkt, Threads, Reaktionen, Umfragen, Medien/Galerie, Suche | |
| M4 | Kader-Dokument mit Versionen oder Planungsstatus, Mannschafts-PDF, Volltextsuche im Dokumentinhalt | |
| M5 | Push und Mail, Nachtruhe, Ferien, Erinnerungen, Absender-Hinweis, Push-Monitoring, Onboarding | |
| M6 | ToDos, Präsenzliste | |
| M7 | Updater, Backups, Aufräumjobs (2-Jahres-Löschung), Härtung, Betriebsanleitung | |
| M8 | Übersichtlichkeit: Startseite, persönliche Termine, ToDo-Bereich, Teilnahme & Präsenz (siehe Kapitel 20) | Release 0.1.0 |

## 18. Hinweise zur Bedienbarkeit (Handy)

- **Termin-Detailseite:** Hier droht am ehesten Überfüllung. Deshalb gilt: Leeres wird ausgeblendet, der Kader-Bereich ist einklappbar, Diskussion und Präsenz sind nur Knöpfe.
- **Erstellen-Formular:** Es muss in einen Bildschirm passen. Alles Optionale (Ort, Untertitel, Termin-Kader) liegt hinter «Mehr Optionen».
- **Rechte-Matrix im Admin-Bereich:** Sie ist auf dem Handy schwer bedienbar. Sie wird dort als Liste pro Rolle dargestellt; komfortabler geht es am Desktop.
- **Threads:** Sie sind für WhatsApp-Gewohnte neu. Die Thread-Karte im Chat muss sich selbst erklären. Das wird mit 2–3 Personen getestet.

## 19. Entscheide

1. **Termine erstellen:** Standard ist nur Kader. Der Admin kann das Recht der ganzen Mannschaft oder einzelnen Personen geben (siehe 3.2).
2. **2-Jahres-Löschung:** Sie betrifft alle Inhalte (Nachrichten, Fotos, Dateien, Termine), nur die Personen bleiben (siehe 7.2).
3. **Lizenz:** MIT.
4. **Dienstgrad durch Kader:** Das Kader darf den Dienstgrad von Personen der Mannschaft ändern. Die Gruppe folgt automatisch dem neuen Dienstgrad, eine Beförderung zum Kader ist so bewusst möglich (siehe 10.1).

## 20. Übersichtlichkeit (Ziel für v0.1.0)

Die App beantwortet beim Öffnen drei Fragen: Was steht als Nächstes an? Was muss ich tun? Was ist neu? Dieses Kapitel beschreibt das Ziel. Jeder Schritt passt bei der Umsetzung auch die betroffenen Kapitel oben an; bis dahin gilt bei Widersprüchen dieses Kapitel.

### 20.1 Kader-Teilnahme und Planungsfarbe (Schritt 1)

- Bei Zugsterminen sieht die Mannschaft weder Bilder, Namen und Anzahl des Kaders noch die Verantwortlichen. Gegenüber der Mannschaft ist der Zugführer für alle Termine verantwortlich. Der Server liefert diese Angaben gar nicht aus.
- Ausnahmen: Das Termin-Kader und wer den Termin bearbeiten darf, sehen alle.
- Wer den Kader-Bereich sieht, erkennt in der Terminliste den Planungsstatus an der Farbe hinter den Kader-Bildern, ohne Bilder an einem farbigen Punkt. Das gilt nur, wenn der Admin «Planungsstatus» gewählt hat (siehe 7.1). Der Status steht im Termin auch als Text.

### 20.2 Teilnahme & Präsenz (Schritt 2)

- Im Termin steht statt der Personenlisten eine Zeile mit den Zahlen. Sie öffnet die Seite «Teilnahme & Präsenz»:
  - **Anmeldung:** wer kommt; Berechtigte setzen hier den Status anderer.
  - **Start:** wer da ist; am Termintag direkt geöffnet.
  - **Ende:** nur Personen und Gäste, die am Start abgehakt wurden. «＋ Später gekommen» ergänzt Nachzügler. Wurde am Start niemand abgehakt, erklärt das ein Hinweis.
- Ohne Recht für die Präsenzliste, ohne Datum oder ohne das Modul gibt es nur «Anmeldung».
- Reihenfolge im Termin: Kopf, eigene Antwort, Ablauf/PDF, ToDos, Teilnahme, Diskussion, Kader-Bereich (einklappbar).

### 20.3 ToDos (Schritt 3)

- Alle können ToDos erstellen, auch ohne Termin. Sie lassen sich später mit einem Termin verknüpfen und wieder lösen.
- **Anderen zuweisen** ist ein eigenes Recht, das der Admin pro Gruppe oder Person vergibt. Standard: Kader ja, Mannschaft nein.
- Übersicht: «Für mich», «Von mir», fürs Kader zusätzlich «Kader»; sortiert nach überfällig, bald fällig, ohne Datum.
- Zwei Sichtbarkeiten:
  - **Privat:** Ersteller und zugewiesene Person;
  - **Kader:** ganzes Kader, zugewiesene Person und Termin-Kader des verknüpften Termins.
- Jedes ToDo zeigt im Klartext, wer es sieht. Verknüpfen ändert die Sichtbarkeit nie ohne Hinweis. Sieht die zugewiesene Person den Termin nicht, wird das Verknüpfen abgelehnt.
- Bestehende ToDos werden zu «Kader». Wird ein Termin gelöscht, bleiben offene ToDos ohne Termin erhalten.

### 20.4 Persönliche Termine (Schritt 4)

- Alle dürfen sie ohne Zusatzrecht erstellen: Titel, Datum/Zeit, Ort, «Wer kommt mit?». Standard ist «Nur ich»; eingeladen werden einzelne Personen oder die ganze Mannschaft.
- Wer Zugstermine erstellen darf, wählt zuerst zwischen Zugstermin und persönlichem Termin.
- Nur Ersteller und Eingeladene sehen sie, auch in Suche und Chat. Kader und Admins ohne Einladung sehen sie nicht. Das Protokoll enthält keine Titel.
- Alle Eingeladenen sehen einander. Kader-Bereich, Präsenzliste und Zug-Diskussion gibt es nicht.

### 20.5 Startseite, Navigation, Einführung (Schritt 5)

- Tabs: Start, Termine (Liste | Monat), ToDos, Chats, Personen. «Ich» ist das Profilbild oben rechts. «＋» auf Start, Termine und ToDos erstellt Termin oder ToDo.
- Startseite: Als Nächstes (mit Antwortknöpfen), Zu erledigen, Neu, Danach.
- Die Einführung erklärt den Nutzen, je nach Kader oder Mannschaft. Die Karte «Erste Schritte» verschwindet, sobald alles erledigt ist. Leere Seiten erklären, was hier erscheint. Fachwörter werden durch Alltagswörter ersetzt.
