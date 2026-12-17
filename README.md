# Wochenbild

Jede Woche eine neue Foto-Challenge für eine kleine Runde. Montag bis Sonntag 23:59 Uhr (deutsche Zeit) Zeit für ein bewusstes Foto.

- 200 Aufgaben, alle in der eigenen Wohnung lösbar
- Mitmachen mit Gruppencode, Wunschname und 4-stelliger PIN
- Foto aufnehmen oder aus der Galerie, alle sehen alles, Sterne, Album
- Serien und Abzeichen bis 100 Wochen

## Einrichten

1. Eigenes Supabase-Projekt anlegen und `supabase/setup.sql` im SQL-Editor ausführen.
2. Gruppencode setzen: `select wb.set_group_code('…');`
3. Projekt-URL und öffentlichen (publishable/anon) Schlüssel in `config.js` eintragen.

## Lokal ausprobieren

`python3 tools/dev_server.py` und `http://localhost:8765` öffnen (Gruppencode `testcode`).
Der Testserver bildet die Datenbank nur nach.

## Eigene Aufgaben (17.12.2026)
`supabase/2026-12-17-eigene-aufgaben.sql` einmal im SQL-Editor des Projekts Wochenbild ausführen. Erst danach gibt es die Abstimmung. Bis dahin teilt die App einen Vorschlag als Text.
