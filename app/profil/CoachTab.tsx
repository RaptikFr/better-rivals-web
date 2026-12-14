"use client";

import { useCallback, useEffect, useMemo, useState } from 'react';
import { supabase } from '@/lib/supabase';
import type { PilotageReport, SectorCoaching, ThermalReport } from '@/lib/coachPilotage';
import { NOMS_ROUE } from '@/lib/coachPilotage';
import { cibleDefi, type DefiView } from '@/lib/defisCoach';
import type { MesuresVirage, RapportVirages, VirageCoaching } from '@/lib/coachVirages';
import { EmptyState, type ProfileLap } from './profilShared';
import { SelecteurConfig } from './SelecteurConfig';
import { filtreDe, filtrerConfigsCascade, type FiltreConfig } from '@/lib/filtreConfigs';

interface Config {
  key: string;
  trackId: number;
  carOrdinal: number;
  carClass: string;
  drivetrain: string;
  trackName: string;
  carLabel: string;
  label: string;
  bestMs: number;
  /** Date du chrono le plus récent sur la config (config présélectionnée). */
  dernierAt: string;
}

interface CoachResponse {
  time_ms: number;
  sectorsMs: number[];
  heldByYou: boolean[];
  report: PilotageReport;
  thermal: ThermalReport;
  /** Vue par virage (null si le tracé de l'épreuve n'est pas capturé). */
  virages?: {
    reference: { pseudo: string | null; time_ms: number } | null;
    rapport: RapportVirages;
    longueurM: number;
  } | null;
}

type Vue = 'secteurs' | 'virages';

const fC = (f: number) => Math.round((f - 32) * 5 / 9); // °F (télémétrie) → °C lisible

type Status = 'idle' | 'loading' | 'ready' | 'empty' | 'error';

const fmtSec = (ms: number) => (ms / 1000).toFixed(3).replace('.', ',') + ' s';
const fmtDelta = (ms: number) =>
  (ms >= 0 ? '+' : '−') + (Math.abs(ms) / 1000).toFixed(2).replace('.', ',') + ' s';

/** Onglet « Coach de pilotage » : analyse post-tour de ta trace, par secteur. */
export function CoachTab({ laps }: { laps: ProfileLap[] }) {
  // Une config = circuit + voiture + classe + transmission. On garde le meilleur
  // temps par config pour l'étiquette ; ce sont les configs où une trace peut exister.
  const configs = useMemo<Config[]>(() => {
    const m = new Map<string, Config>();
    for (const lap of laps) {
      const key = `${lap.track_id}|${lap.car_ordinal}|${lap.car_class}|${lap.drivetrain}`;
      const car = `${lap.cars?.year ?? ''} ${lap.cars?.manufacturer ?? ''} ${lap.cars?.name ?? ''}`.trim();
      const label = `${lap.tracks?.name ?? 'Circuit'} · ${car || 'Voiture'} · ${lap.car_class}/${lap.drivetrain}`;
      const prev = m.get(key);
      if (!prev) {
        m.set(key, { key, trackId: lap.track_id, carOrdinal: lap.car_ordinal,
          carClass: lap.car_class, drivetrain: lap.drivetrain, trackName: lap.tracks?.name ?? 'Circuit',
          carLabel: car || 'Voiture', label, bestMs: lap.time_ms, dernierAt: lap.created_at });
      } else {
        prev.bestMs = Math.min(prev.bestMs, lap.time_ms);
        if (lap.created_at > prev.dernierAt) prev.dernierAt = lap.created_at;
      }
    }
    return [...m.values()].sort((a, b) => a.label.localeCompare(b.label));
  }, [laps]);

  // Filtres circuit > classe > transmission > voiture. Tant que le joueur n'a
  // rien touché : la config de son chrono le plus récent.
  const [filtreChoisi, setFiltre] = useState<FiltreConfig | null>(null);
  const filtre = useMemo<FiltreConfig | null>(() => {
    if (filtreChoisi) return filtreChoisi;
    const recente = configs.reduce<Config | null>((a, c) => (!a || c.dernierAt > a.dernierAt ? c : a), null);
    return recente ? filtreDe(recente) : null;
  }, [filtreChoisi, configs]);
  const correspondantes = useMemo(() => (filtre ? filtrerConfigsCascade(configs, filtre) : []), [configs, filtre]);
  // L'analyse porte sur UNE config : il faut que les filtres n'en laissent qu'une.
  const selected = correspondantes.length === 1 ? correspondantes[0] : null;
  const selectedKey = selected?.key ?? '';

  const [status, setStatus] = useState<Status>('idle');
  const [data, setData] = useState<CoachResponse | null>(null);
  // Remise à zéro : `version` relance le chargement de l'analyse une fois effacée.
  const [version, setVersion] = useState(0);
  const [effacement, setEffacement] = useState(false);

  // ── Défis coach : « passe le secteur 4 sous 25,5 s », validés automatiquement
  // par le serveur à chaque tour posté par le relais. Liste de TOUS mes défis
  // (toutes configs) ; la création se fait depuis la carte d'un secteur.
  const [defis, setDefis] = useState<DefiView[]>([]);
  const [defiBusy, setDefiBusy] = useState(false);

  const chargerDefis = useCallback(async () => {
    const { data: { session } } = await supabase.auth.getSession();
    if (!session?.access_token) return;
    try {
      const res = await fetch('/api/defis', {
        headers: { Authorization: `Bearer ${session.access_token}` },
      });
      if (res.ok) setDefis((await res.json()).defis ?? []);
    } catch { /* best-effort : le coach reste utilisable sans les défis */ }
  }, []);

  // eslint-disable-next-line react-hooks/set-state-in-effect -- chargement initial : les setState n'arrivent qu'après le fetch asynchrone
  useEffect(() => { chargerDefis(); }, [chargerDefis]);

  const creerDefi = useCallback(async (cfg: Config, sectorIndex1: number) => {
    setDefiBusy(true);
    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session?.access_token) return;
      await fetch('/api/defis', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session.access_token}` },
        body: JSON.stringify({
          track_id:     cfg.trackId,
          car_ordinal:  cfg.carOrdinal,
          car_class:    cfg.carClass,
          drivetrain:   cfg.drivetrain,
          sector_index: sectorIndex1,
        }),
      });
      await chargerDefis();
    } catch { /* silencieux */ } finally {
      setDefiBusy(false);
    }
  }, [chargerDefis]);

  const supprimerDefi = useCallback(async (id: string) => {
    setDefiBusy(true);
    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session?.access_token) return;
      await fetch(`/api/defis?id=${encodeURIComponent(id)}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${session.access_token}` },
      });
      await chargerDefis();
    } catch { /* silencieux */ } finally {
      setDefiBusy(false);
    }
  }, [chargerDefis]);

  useEffect(() => {
    if (!selected) {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- plus de config unique choisie : on vide l'analyse affichée
      setStatus('idle'); setData(null);
      return;
    }
    let annule = false;
    (async () => {
      setStatus('loading');
      setData(null);
      const { data: { session } } = await supabase.auth.getSession();
      if (!session?.access_token) { if (!annule) setStatus('error'); return; }
      const qs = new URLSearchParams({
        track_id:    String(selected.trackId),
        car_ordinal: String(selected.carOrdinal),
        car_class:   selected.carClass,
        drivetrain:  selected.drivetrain,
      });
      try {
        const res = await fetch(`/api/coach?${qs}`, {
          headers: { Authorization: `Bearer ${session.access_token}` },
        });
        if (annule) return;
        if (res.status === 204) { setStatus('empty'); return; }
        if (!res.ok) { setStatus('error'); return; }
        setData(await res.json());
        setStatus('ready');
      } catch {
        if (!annule) setStatus('error');
      }
    })();
    return () => { annule = true; };
  }, [selectedKey, selected, version]);

  /** Remise à zéro du coach : traces, meilleurs secteurs et défis (après confirmation). */
  const toutEffacer = useCallback(async () => {
    if (!window.confirm(
      'Effacer toutes les données de ton coach ?\n\n'
      + '• les traces de tes tours (analyse, replay 🎬, delta live du relais)\n'
      + '• tes meilleurs secteurs (tour optimal)\n'
      + '• tes défis coach\n\n'
      + 'Tes chronos et tes classements ne changent pas. Le coach se remplira à nouveau '
      + 'à chaque record battu avec le relais. Cette action est définitive.',
    )) return;
    const { data: { session } } = await supabase.auth.getSession();
    if (!session?.access_token) return;
    setEffacement(true);
    try {
      const res = await fetch('/api/coach', {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${session.access_token}` },
      });
      if (!res.ok) throw new Error();
      setDefis([]);
      setVersion(v => v + 1);
    } catch {
      window.alert('La suppression a échoué. Réessaie plus tard.');
    } finally {
      setEffacement(false);
    }
  }, []);

  /** Efface le coach d'UNE config : ses traces, tes meilleurs secteurs et tes défis dessus. */
  const effacerConfig = useCallback(async (cfg: Config) => {
    if (!window.confirm(
      `Effacer le coach de cette config ?\n\n${cfg.label}\n\n`
      + '• les traces de tes tours sur cette config (analyse, replay 🎬, delta live du relais)\n'
      + '• tes meilleurs secteurs sur cette config\n'
      + '• tes défis coach sur cette config\n\n'
      + 'Tes chronos et tes classements ne changent pas. Cette action est définitive.',
    )) return;
    const { data: { session } } = await supabase.auth.getSession();
    if (!session?.access_token) return;
    setEffacement(true);
    try {
      const qs = new URLSearchParams({
        track_id:    String(cfg.trackId),
        car_ordinal: String(cfg.carOrdinal),
        car_class:   cfg.carClass,
        drivetrain:  cfg.drivetrain,
      });
      const res = await fetch(`/api/coach?${qs}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${session.access_token}` },
      });
      if (!res.ok) throw new Error();
      await chargerDefis();
      setVersion(v => v + 1);
    } catch {
      window.alert('La suppression a échoué. Réessaie plus tard.');
    } finally {
      setEffacement(false);
    }
  }, [chargerDefis]);

  if (configs.length === 0) {
    return <EmptyState message="Aucun chrono enregistré : lance le relais et roule pour débloquer ton coach." />;
  }

  return (
    <div className="flex flex-col gap-5">
      <div className="rounded-xl border border-neutral-200 dark:border-neutral-800 bg-neutral-100 dark:bg-neutral-900 p-4">
        {filtre && <SelecteurConfig configs={configs} filtre={filtre} onChange={setFiltre} />}
        <p className="text-xs text-neutral-500 mt-4">
          Analyse de ton meilleur tour tracé, découpé en tronçons <strong>égaux en distance</strong>
          {' '}(pas les secteurs du jeu : Forza n&apos;expose pas de checkpoint). Les conseils portent
          {' '}sur la <strong>conduite</strong> uniquement. La vue <strong>🌀 Par virage</strong> suit les virages du tracé quand il est connu.
        </p>
        <div className="flex flex-wrap justify-end gap-2 mt-2">
          {selected && (
            <button
              onClick={() => effacerConfig(selected)}
              disabled={effacement}
              title="Supprimer tes traces, meilleurs secteurs et défis coach sur cette config uniquement"
              className="text-xs font-semibold text-neutral-500 hover:text-red-500 border border-neutral-300 dark:border-neutral-700 hover:border-red-500 rounded-lg px-2.5 py-1.5 transition-colors disabled:opacity-50"
            >
              {effacement ? 'Suppression…' : '🗑 Effacer cette config'}
            </button>
          )}
          <button
            onClick={toutEffacer}
            disabled={effacement}
            title="Supprimer tes traces, meilleurs secteurs et défis coach pour repartir de zéro"
            className="text-xs font-semibold text-neutral-500 hover:text-red-500 border border-neutral-300 dark:border-neutral-700 hover:border-red-500 rounded-lg px-2.5 py-1.5 transition-colors disabled:opacity-50"
          >
            {effacement ? 'Suppression…' : '🗑 Tout effacer'}
          </button>
        </div>
      </div>

      {correspondantes.length > 1 && (
        <ChoixConfig configs={correspondantes} onChoisir={c => setFiltre(filtreDe(c))} />
      )}

      {defis.length > 0 && (
        <DefisBlock defis={defis} busy={defiBusy} onSupprimer={supprimerDefi} />
      )}

      {status === 'loading' && <p className="text-neutral-500 animate-pulse px-1">Analyse de ta trace…</p>}
      {status === 'error'   && <p className="text-red-400 px-1">Impossible de charger l&apos;analyse. Réessaie plus tard.</p>}
      {status === 'empty'   && (
        <EmptyState message="Pas encore de trace sur cette config. Bats ton temps avec le relais pour enregistrer une trace et débloquer l'analyse." />
      )}
      {status === 'ready' && data && selected && (
        <CoachReport data={data} config={selected} defis={defis} busy={defiBusy} onCreerDefi={creerDefi} />
      )}
    </div>
  );
}

/** Plusieurs configs passent les filtres : liste pour en choisir une. */
function ChoixConfig({ configs, onChoisir }: { configs: Config[]; onChoisir: (c: Config) => void }) {
  const MAX = 40;
  return (
    <div className="rounded-xl border border-neutral-200 dark:border-neutral-800 bg-neutral-100 dark:bg-neutral-900 p-4">
      <p className="text-sm font-bold text-neutral-900 dark:text-white mb-2">
        {configs.length} configs correspondent : choisis celle à analyser
      </p>
      <ul className="flex flex-col gap-1">
        {configs.slice(0, MAX).map(c => (
          <li key={c.key}>
            <button
              onClick={() => onChoisir(c)}
              className="w-full text-left px-3 py-2 rounded-lg text-sm text-neutral-700 dark:text-neutral-300 hover:bg-pink-500/10 hover:text-pink-500 transition-colors flex flex-wrap items-baseline gap-x-3"
            >
              <span className="font-semibold">{c.label}</span>
              <span className="font-mono text-xs text-neutral-500">{fmtSec(c.bestMs)}</span>
            </button>
          </li>
        ))}
      </ul>
      {configs.length > MAX && (
        <p className="mt-2 text-xs text-neutral-500">… et {configs.length - MAX} autres : affine les filtres.</p>
      )}
    </div>
  );
}

/** Bloc « Mes défis » : suivi de tous les défis coach (actifs puis réussis). */
function DefisBlock({ defis, busy, onSupprimer }: {
  defis: DefiView[];
  busy: boolean;
  onSupprimer: (id: string) => void;
}) {
  const actifs  = defis.filter(d => !d.achieved_at);
  const reussis = defis.filter(d => d.achieved_at).slice(0, 5);
  return (
    <div className="rounded-xl border border-neutral-200 dark:border-neutral-800 bg-neutral-100 dark:bg-neutral-900 p-4">
      <p className="text-sm font-bold text-neutral-900 dark:text-white mb-2">🎯 Mes défis coach</p>
      {actifs.length === 0 && (
        <p className="text-xs text-neutral-500 mb-1">
          Aucun défi en cours — lance-t&apos;en un depuis un secteur de l&apos;analyse ci-dessous.
        </p>
      )}
      <ul className="flex flex-col gap-2">
        {actifs.map(d => {
          const reste = d.current_ms !== null ? d.current_ms - d.target_ms : null;
          return (
            <li key={d.id} className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5 text-sm">
              <span className="text-neutral-700 dark:text-neutral-300">
                <strong>Secteur {d.sector_index}</strong>{' '}sous{' '}<span className="font-mono font-bold">{fmtSec(d.target_ms)}</span>
              </span>
              <span className="text-xs text-neutral-500 truncate">
                {d.track_name} · {d.car_label} · {d.car_class}/{d.drivetrain}
              </span>
              {reste !== null && reste > 0 && (
                <span className="text-xs font-bold text-amber-500">reste {fmtDelta(reste).slice(1)}</span>
              )}
              <button
                onClick={() => onSupprimer(d.id)}
                disabled={busy}
                title="Abandonner ce défi"
                className="text-xs text-neutral-400 hover:text-red-400 transition-colors disabled:opacity-50"
              >
                ✕ abandonner
              </button>
            </li>
          );
        })}
        {reussis.map(d => (
          <li key={d.id} className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5 text-sm opacity-80">
            <span className="text-emerald-500 font-bold">✅</span>
            <span className="text-neutral-700 dark:text-neutral-300">
              Secteur {d.sector_index} en <span className="font-mono font-bold">{d.achieved_ms !== null ? fmtSec(d.achieved_ms) : '—'}</span>
              {' '}<span className="text-neutral-500">(objectif {fmtSec(d.target_ms)})</span>
            </span>
            <span className="text-xs text-neutral-500 truncate">
              {d.track_name} · {d.car_label} · {d.car_class}/{d.drivetrain}
            </span>
            <button
              onClick={() => onSupprimer(d.id)}
              disabled={busy}
              title="Retirer de l'historique"
              className="text-xs text-neutral-400 hover:text-red-400 transition-colors disabled:opacity-50"
            >
              ✕
            </button>
          </li>
        ))}
      </ul>
      <p className="mt-2 text-[11px] text-neutral-400 leading-snug">
        Validation automatique : chaque tour complet posté par le relais est comparé à la cible — réussite notifiée 🔔.
      </p>
    </div>
  );
}

function CoachReport({ data, config, defis, busy, onCreerDefi }: {
  data: CoachResponse;
  config: Config;
  defis: DefiView[];
  busy: boolean;
  onCreerDefi: (cfg: Config, sectorIndex1: number) => void;
}) {
  const { report, heldByYou } = data;
  const [vue, setVue] = useState<Vue>('secteurs');
  const virages = data.virages && data.virages.rapport.virages.length > 0 ? data.virages : null;
  const gain = report.totalLossMs;
  const worst = report.worstIndex;

  /** Défi actif de la config affichée pour un secteur (index 0-based). */
  const defiDuSecteur = (index0: number): DefiView | null =>
    defis.find(d =>
      !d.achieved_at &&
      d.track_id     === config.trackId &&
      d.car_ordinal  === config.carOrdinal &&
      d.car_class    === config.carClass &&
      d.drivetrain   === config.drivetrain &&
      d.sector_index === index0 + 1
    ) ?? null;

  return (
    <div className="flex flex-col gap-4">
      {/* Synthèse */}
      <div className="rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-950 p-4 flex flex-wrap gap-x-8 gap-y-2">
        <div>
          <p className="text-xs text-neutral-500 font-medium">Ton meilleur tour</p>
          <p className="text-lg font-extrabold text-neutral-900 dark:text-white">{fmtSec(data.time_ms)}</p>
        </div>
        {gain !== null && gain > 0 && (
          <div>
            <p className="text-xs text-neutral-500 font-medium">Gain potentiel (somme des secteurs)</p>
            <p className="text-lg font-extrabold text-transparent bg-clip-text bg-gradient-to-r from-pink-500 to-violet-600">
              {fmtDelta(-gain)}
            </p>
          </div>
        )}
        {worst !== null && (
          <div>
            <p className="text-xs text-neutral-500 font-medium">Secteur à travailler en priorité</p>
            <p className="text-lg font-extrabold text-neutral-900 dark:text-white">Secteur {worst + 1}</p>
          </div>
        )}
      </div>

      {/* Équilibre thermique des pneus */}
      {data.thermal?.available && <ThermalCard t={data.thermal} />}

      {virages && (
        <div className="flex gap-1 self-start rounded-lg border border-neutral-200 dark:border-neutral-800 p-1 bg-neutral-100 dark:bg-neutral-900" role="tablist">
          {(['secteurs', 'virages'] as const).map(v => (
            <button
              key={v}
              role="tab"
              aria-selected={vue === v}
              onClick={() => setVue(v)}
              className={`px-3 py-1 rounded-md text-sm font-bold transition-colors ${
                vue === v ? 'bg-pink-500 text-white' : 'text-neutral-600 dark:text-neutral-400 hover:text-pink-400'
              }`}
            >
              {v === 'secteurs' ? 'Par secteur' : '🌀 Par virage'}
            </button>
          ))}
        </div>
      )}

      {vue === 'virages' && virages && <VueParVirage v={virages} />}

      {/* Secteurs */}
      {vue === 'secteurs' && <div className="flex flex-col gap-2">
        {report.sectors.map(s => (
          <SectorCard
            key={s.index}
            s={s}
            held={heldByYou[s.index]}
            isWorst={s.index === worst}
            total={report.sectors.length}
            defi={defiDuSecteur(s.index)}
            busy={busy}
            onCreerDefi={() => onCreerDefi(config, s.index + 1)}
          />
        ))}
      </div>}
    </div>
  );
}

function ThermalCard({ t }: { t: ThermalReport }) {
  const tendances: Record<ThermalReport['tendency'], { txt: string; cls: string }> = {
    survirage:     { txt: "L'arrière chauffe plus → tendance survirage", cls: 'text-amber-500' },
    'sous-virage': { txt: "L'avant chauffe plus → tendance sous-virage", cls: 'text-amber-500' },
    neutre:        { txt: 'Avant / arrière équilibrés', cls: 'text-emerald-500' },
  };
  const tend = tendances[t.tendency];
  return (
    <div className="rounded-xl border border-neutral-200 dark:border-neutral-800 bg-neutral-100 dark:bg-neutral-900 p-4">
      <p className="text-sm font-bold text-neutral-900 dark:text-white mb-1">🌡️ Équilibre thermique des pneus</p>
      <div className="flex flex-wrap gap-x-6 gap-y-1 text-xs text-neutral-500">
        <span>Avant : <strong className="text-neutral-700 dark:text-neutral-300">{fC(t.avgAv)} °C</strong></span>
        <span>Arrière : <strong className="text-neutral-700 dark:text-neutral-300">{fC(t.avgAr)} °C</strong></span>
        <span className={tend.cls}>{tend.txt}</span>
      </div>
      {t.overheat && (
        <p className="mt-2 text-sm text-amber-600 dark:text-amber-400 flex gap-2">
          <span aria-hidden="true">⚠️</span>
          <span>Pneu <strong>{NOMS_ROUE[t.hottest]}</strong> en surchauffe ({fC(t.med[t.hottest])} °C) : il glisse/travaille le plus →
            vise une pression à chaud plus basse de ce côté, ou vérifie le carrossage.</span>
        </p>
      )}
      <p className="mt-2 text-[11px] text-neutral-400 leading-snug">
        Indicatif : la tendance AV/AR dépend aussi du réglage de freins. Le copilote complet (sous/survirage, amortisseurs…) est dans le relais en jeu.
      </p>
    </div>
  );
}

function SectorCard({ s, held, isWorst, total, defi, busy, onCreerDefi }: {
  s: SectorCoaching;
  held: boolean;
  isWorst: boolean;
  total: number;
  defi: DefiView | null;
  busy: boolean;
  onCreerDefi: () => void;
}) {
  const losing = s.deltaMs !== null && s.deltaMs > 0;
  // Proposition de défi : uniquement si je perds sur ce secteur et qu'aucun
  // défi n'y est déjà actif. La cible affichée est indicative — le serveur
  // recalcule la sienne depuis best_sectors à la création.
  const proposition = !defi && losing ? cibleDefi(s.yourMs, s.yourMs - s.deltaMs!) : null;
  return (
    <div className={`rounded-xl border p-4 ${
      isWorst
        ? 'border-pink-500/60 bg-pink-500/5'
        : 'border-neutral-200 dark:border-neutral-800 bg-neutral-100 dark:bg-neutral-900'
    }`}>
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <span className="font-bold text-neutral-900 dark:text-white">Secteur {s.index + 1}/{total}</span>
        <span className="text-xs text-neutral-400 font-mono">
          km {(s.startM / 1000).toFixed(2).replace('.', ',')} → {(s.endM / 1000).toFixed(2).replace('.', ',')}
        </span>
        <span className="font-mono text-sm text-neutral-700 dark:text-neutral-300">{fmtSec(s.yourMs)}</span>
        {s.deltaMs !== null && (
          <span className={`text-sm font-bold ${losing ? 'text-amber-500' : 'text-emerald-500'}`}>
            {losing
              ? fmtDelta(s.deltaMs) + (held ? ' vs ton record de secteur' : ' vs optimal')
              : 'au niveau de l’optimal'}
          </span>
        )}
        {/* Le record du secteur peut venir d'un autre de tes tours que celui
            analysé (ton meilleur tour) : on le dit, sinon « +0,15 s » et
            « ton meilleur secteur » côte à côte semblent se contredire. */}
        {held && (
          <span
            className="text-xs font-bold text-amber-400"
            title="Le meilleur temps de ce secteur, tous pilotes confondus, est à toi"
          >
            {losing ? '🏅 record du secteur à toi, sur un autre de tes tours' : '🏅 record du secteur à toi, sur ce tour'}
          </span>
        )}
        {isWorst && <span className="ml-auto text-xs font-bold text-pink-400">à travailler</span>}
      </div>

      <div className="flex flex-wrap gap-x-6 gap-y-1 mt-2 text-xs text-neutral-500">
        <span>Passage : <strong className="text-neutral-700 dark:text-neutral-300">{Math.round(s.apexKmh)} km/h</strong></span>
        {s.brakeStartPct !== null && (
          <span>Freinage dès <strong className="text-neutral-700 dark:text-neutral-300">{Math.round(s.brakeStartPct)} %</strong> du secteur</span>
        )}
        {s.coastPct > 5 && (
          <span>Roue libre : <strong className="text-neutral-700 dark:text-neutral-300">{Math.round(s.coastPct)} %</strong></span>
        )}
        {s.fullThrottlePct !== null && (
          <span>Plein gaz à <strong className="text-neutral-700 dark:text-neutral-300">{Math.round(s.fullThrottlePct)} %</strong></span>
        )}
      </div>

      {s.tips.length > 0 && (
        <ul className="mt-3 flex flex-col gap-1.5">
          {s.tips.map((tip, i) => (
            <li key={i} className="text-sm text-neutral-700 dark:text-neutral-300 flex gap-2">
              <span aria-hidden="true">💡</span><span>{tip}</span>
            </li>
          ))}
        </ul>
      )}

      {defi && (
        <p className="mt-3 text-sm font-bold text-pink-400">
          🎯 Défi en cours : passer sous <span className="font-mono">{fmtSec(defi.target_ms)}</span>
        </p>
      )}
      {proposition && (
        <button
          onClick={onCreerDefi}
          disabled={busy}
          title="Le coach te lance un défi sur ce secteur — validé automatiquement dès qu'un de tes tours passe sous la cible"
          className="mt-3 px-3 py-1.5 rounded-lg border border-pink-400/60 text-pink-500 text-sm font-bold hover:bg-pink-500/10 transition-colors disabled:opacity-50"
        >
          🎯 Défi : gagne {fmtDelta(proposition.gainMs).slice(1)} (passe sous {fmtSec(proposition.targetMs)})
        </button>
      )}
    </div>
  );
}

/** Vue « par virage » : chaque virage du tracé, comparé au record de la config. */
function VueParVirage({ v }: { v: NonNullable<CoachResponse['virages']> }) {
  const { rapport, reference } = v;
  const pire = rapport.pireNumero;
  return (
    <div className="flex flex-col gap-2">
      <div className="rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-950 p-4 flex flex-wrap gap-x-8 gap-y-2">
        <div>
          <p className="text-xs text-neutral-500 font-medium">Comparé à</p>
          <p className="text-sm font-bold text-neutral-900 dark:text-white">
            {reference
              ? <>{reference.pseudo ?? 'Pilote'} · <span className="font-mono">{fmtSec(reference.time_ms)}</span></>
              : 'Personne d’autre n’a de tour tracé sur cette config'}
          </p>
        </div>
        {rapport.perteTotaleMs !== null && rapport.perteTotaleMs > 0 && (
          <div>
            <p className="text-xs text-neutral-500 font-medium">Perdu dans les virages</p>
            <p className="text-lg font-extrabold text-amber-500">{fmtDelta(rapport.perteTotaleMs)}</p>
          </div>
        )}
        {pire !== null && (
          <div>
            <p className="text-xs text-neutral-500 font-medium">Virage à travailler en priorité</p>
            <p className="text-lg font-extrabold text-neutral-900 dark:text-white">Virage {pire}</p>
          </div>
        )}
      </div>
      {rapport.virages.map(vc => (
        <VirageCard key={vc.virage.numero} vc={vc} isWorst={vc.virage.numero === pire} />
      ))}
      <p className="text-[11px] text-neutral-400 leading-snug px-1">
        Virages détectés sur le tracé de l&apos;épreuve (mêmes numéros que la carte de la page circuit). Une chicane compte
        pour deux virages. La zone d&apos;un virage va du freinage à un peu après la sortie : les temps s&apos;additionnent
        sans compter deux fois les lignes droites.
      </p>
    </div>
  );
}

function VirageCard({ vc, isWorst }: { vc: VirageCoaching; isWorst: boolean }) {
  const { virage, toi, ref, deltaMs } = vc;
  const losing = deltaMs !== null && deltaMs > 0;
  const lignes: { label: string; cle: keyof MesuresVirage; unite: string; fmt?: (x: number) => string }[] = [
    { label: 'Entrée',      cle: 'entreeKmh', unite: 'km/h' },
    { label: 'Corde',       cle: 'apexKmh',   unite: 'km/h' },
    { label: 'Sortie',      cle: 'sortieKmh', unite: 'km/h' },
    { label: 'Freinage',    cle: 'freinageM', unite: 'm',
      fmt: x => x >= 0 ? `${x} m avant` : `${-x} m dans le virage` },
    { label: 'Plein gaz',   cle: 'pleinGazM', unite: 'm',
      fmt: x => x >= 0 ? `${x} m après la corde` : `${-x} m avant la corde` },
  ];
  const val = (m: MesuresVirage, l: typeof lignes[number]) => {
    const x = m[l.cle];
    if (x === null) return l.cle === 'freinageM' ? 'sans frein' : '—';
    return l.fmt ? l.fmt(x) : `${x} ${l.unite}`;
  };
  return (
    <div className={`rounded-xl border p-4 ${
      isWorst
        ? 'border-pink-500/60 bg-pink-500/5'
        : 'border-neutral-200 dark:border-neutral-800 bg-neutral-100 dark:bg-neutral-900'
    }`}>
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <span className="font-bold text-neutral-900 dark:text-white">Virage {virage.numero}</span>
        <span className="text-xs text-neutral-500">{virage.type} à {virage.direction} · {virage.angleDeg}°</span>
        <span className="text-xs text-neutral-400 font-mono">km {(vc.debutM / 1000).toFixed(2).replace('.', ',')}</span>
        <span className="font-mono text-sm text-neutral-700 dark:text-neutral-300">{fmtSec(toi.tempsMs)}</span>
        {deltaMs !== null && (
          <span className={`text-sm font-bold ${losing ? 'text-amber-500' : 'text-emerald-500'}`}>
            {fmtDelta(deltaMs)}
          </span>
        )}
        {isWorst && <span className="ml-auto text-xs font-bold text-pink-400">à travailler</span>}
      </div>

      <div className="mt-2 overflow-x-auto">
        <table className="text-xs">
          <thead>
            <tr className="text-neutral-400">
              <th className="text-left font-medium pr-4" />
              {lignes.map(l => <th key={l.cle} className="text-left font-medium pr-4">{l.label}</th>)}
            </tr>
          </thead>
          <tbody>
            <tr>
              <td className="pr-4 text-neutral-500">Toi</td>
              {lignes.map(l => <td key={l.cle} className="pr-4 font-bold text-neutral-700 dark:text-neutral-300 whitespace-nowrap">{val(toi, l)}</td>)}
            </tr>
            {ref && (
              <tr>
                <td className="pr-4 text-neutral-500">Réf.</td>
                {lignes.map(l => <td key={l.cle} className="pr-4 text-neutral-500 whitespace-nowrap">{val(ref, l)}</td>)}
              </tr>
            )}
          </tbody>
        </table>
      </div>

      {vc.tips.length > 0 && (
        <ul className="mt-3 flex flex-col gap-1.5">
          {vc.tips.map((tip, i) => (
            <li key={i} className="text-sm text-neutral-700 dark:text-neutral-300 flex gap-2">
              <span aria-hidden="true">💡</span><span>{tip}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
