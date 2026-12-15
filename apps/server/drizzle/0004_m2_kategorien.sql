-- Vorbelegung M2: Termin-Kategorien (Plan 10.3). Der Admin kann alles danach ändern.
INSERT INTO "event_categories" ("name", "official", "color", "icon", "sort_order") VALUES
  ('Zugsübung', true, '#4C8DD6', 'helmet', 10),
  ('Atemschutz', true, '#3AA5A0', 'mask', 20),
  ('Fahrschule', true, '#8A7BD1', 'truck', 30),
  ('Kaderübung', true, '#6C7A89', 'ladder', 40),
  ('Kurs', true, '#5FA35B', 'book', 50),
  ('Sitzung', true, '#8D8F94', 'meeting', 60),
  ('Zugsanlass', false, '#D1A23C', 'party', 70);
