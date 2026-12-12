-- Historique des records de référence : chaque record remplacé (ou supprimé)
-- est archivé automatiquement, quel que soit le chemin de la modification
-- (page admin, SQL, script). Permet de suivre l'évolution d'une saison à l'autre.

CREATE TABLE IF NOT EXISTS public.world_records_history (
  id           bigserial PRIMARY KEY,
  track_id     integer,                       -- comme world_records (nullable)
  car_class    text        NOT NULL,
  time_ms      integer     NOT NULL,          -- ancien temps
  valid_from   timestamptz,                   -- date où l'ancien temps avait été posé
  replaced_at  timestamptz NOT NULL DEFAULT now(),
  new_time_ms  integer                        -- temps qui l'a remplacé (NULL = supprimé)
);

CREATE INDEX IF NOT EXISTS world_records_history_track_class
  ON public.world_records_history (track_id, car_class, replaced_at);

-- Fermée : lecture et écriture par le service role (API admin) et le trigger.
ALTER TABLE public.world_records_history ENABLE ROW LEVEL SECURITY;

CREATE OR REPLACE FUNCTION public.archiver_world_record()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    INSERT INTO world_records_history (track_id, car_class, time_ms, valid_from, new_time_ms)
    VALUES (OLD.track_id, OLD.car_class, OLD.time_ms, COALESCE(OLD.updated_at, OLD.created_at), NULL);
    RETURN OLD;
  END IF;
  IF OLD.time_ms IS DISTINCT FROM NEW.time_ms THEN
    INSERT INTO world_records_history (track_id, car_class, time_ms, valid_from, new_time_ms)
    VALUES (OLD.track_id, OLD.car_class, OLD.time_ms, COALESCE(OLD.updated_at, OLD.created_at), NEW.time_ms);
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS world_records_archive ON public.world_records;
CREATE TRIGGER world_records_archive
  AFTER UPDATE OR DELETE ON public.world_records
  FOR EACH ROW EXECUTE FUNCTION public.archiver_world_record();
