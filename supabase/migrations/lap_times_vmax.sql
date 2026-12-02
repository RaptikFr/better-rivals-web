-- ============================================================
-- LAP_TIMES.VMAX_KMH — vitesse maximale du tour record (km/h)
--
-- Appliquée le 2 déc. 2026 via l'API de management Supabase (PAT).
--
-- Le relais (≥ v1.3.0) suit la vitesse (speed_ms @256) sur CHAQUE paquet UDP
-- du tour et envoie le pic avec le chrono (`vmax_kmh` dans POST /api/times).
-- La valeur décrit le TOUR RECORD affiché : un nouveau record la remplace (ou
-- la remet à NULL si le relais ne l'envoie pas), un tour plus lent n'y touche
-- pas. La vitesse MOYENNE n'est pas stockée : longueur / temps, calculée à
-- l'affichage.
--
-- Rattrapage : les records déjà en base qui ont une trace (lap_traces) prennent
-- le max du tableau `v` (un point tous les ~12 m → valeur approchée, à ~1 km/h
-- près). On ne prend la trace que si elle est bien celle du record actuel : son
-- dernier point doit tomber dans la dernière seconde et demie du temps (une
-- trace restée d'un ancien record plus lent finit APRÈS le temps actuel).
-- POST /api/traces fait de même pour les relais plus anciens (vmax_kmh NULL).
-- ============================================================

ALTER TABLE lap_times ADD COLUMN IF NOT EXISTS vmax_kmh real;

ALTER TABLE lap_times DROP CONSTRAINT IF EXISTS lap_times_vmax_kmh_check;
ALTER TABLE lap_times ADD CONSTRAINT lap_times_vmax_kmh_check
  CHECK (vmax_kmh IS NULL OR (vmax_kmh > 0 AND vmax_kmh <= 600));

UPDATE lap_times lt
SET vmax_kmh = sub.vmax
FROM (
  SELECT tr.lap_time_id,
         (SELECT max(x::real) FROM jsonb_array_elements_text(tr.samples->'v') AS x) AS vmax,
         (tr.samples->'t'->>(jsonb_array_length(tr.samples->'t') - 1))::real AS t_fin
  FROM lap_traces tr
) sub
WHERE sub.lap_time_id = lt.id
  AND lt.vmax_kmh IS NULL
  AND sub.vmax > 0 AND sub.vmax <= 600
  AND sub.t_fin <= lt.time_ms / 1000.0 + 0.05
  AND sub.t_fin >= lt.time_ms / 1000.0 - 1.5;
