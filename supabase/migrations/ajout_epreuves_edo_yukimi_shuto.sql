-- Ajout de trois épreuves officielles (Forza Horizon 6) :
--   96 Circuit d'Edo      — Course sur route, circuit à tours, 3,9 km
--   97 Circuit de Yukimi  — Course sur route, circuit à tours, 1,7 km
--   98 Charge de Shuto    — Course de rue, sprint, 8,4 km
-- Appliqué le 12 déc. 2026 via l'API de management Supabase (PAT SUPABASE_ACCESS_TOKEN).
--
-- Anti-triche : pas encore de ligne world_records -> ces configs ne sont pas
-- jugées par app/api/times/route.ts tant que les records D->R ne sont pas saisis.

INSERT INTO public.tracks (id, name, type, length_km, is_official, is_sprint, status, event_lab_code, submitted_by)
VALUES
  (96, 'Circuit d''Edo',     'Course sur route', 3.9, true, false, 'approved', NULL, NULL),
  (97, 'Circuit de Yukimi',  'Course sur route', 1.7, true, false, 'approved', NULL, NULL),
  (98, 'Charge de Shuto',    'Course de rue',    8.4, true, true,  'approved', NULL, NULL)
ON CONFLICT (id) DO NOTHING;

SELECT setval(pg_get_serial_sequence('public.tracks', 'id'), (SELECT MAX(id) FROM public.tracks));
