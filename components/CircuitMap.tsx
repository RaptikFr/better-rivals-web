"use client";

// Carte SVG du circuit + « où je perds du temps » : le tracé (track_geometries,
// capturé par le relais) est découpé en N tranches égales en distance — le même
// découpage que les secteurs du relais — et chaque tranche est colorée par
// l'écart entre MON meilleur secteur et le meilleur secteur de la config
// (best_sectors, lisible en anon). Violet = je détiens le meilleur secteur
// (idiome F1), rampe rose = perte croissante, neutre = pas de donnée.

import { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import { supabase } from '@/lib/supabase';
import { fetchAllRows } from '@/lib/fetchAllRows';
import { usePlayer } from '@/hooks/usePlayer';
import { usePreferences } from '@/hooks/usePreferences';
import {
  decouperSecteurs,
  pointADistance,
  typeVirage,
  interpoler,
  type CarteCircuit,
  type Virage,
} from '@/lib/circuitGeometry';
import CircuitReplay from '@/components/CircuitReplay';
import { comparerTraces, binDivergent, type SegmentComparaison } from '@/lib/traceComparison';
import { ecartsParSecteur, secteursDisputes, type EcartSecteur } from '@/lib/secteursDisputes';

import { NEUTRE_STROKE, VIOLET_STROKE, BIN_STROKES, CMP_PERTE_STROKES, CMP_GAIN_STROKES, cheminSvg } from '@/components/circuitMap/palette';
import { LegendeComparaison, LegendeHeat, LegendeSecteurs } from '@/components/circuitMap/Legendes';
import TablePerteVirages from '@/components/circuitMap/TablePerteVirages';
import TableSecteurs from '@/components/circuitMap/TableSecteurs';
import ComboRecherche from '@/components/ComboRecherche';
import { configParDefaut, filtrerConfigs, libelleConfig } from '@/lib/choixConfigCarte';
import type { ConfigCarte, BestSectorRow, SecteurInfo, ReplayLap, RivalDisponible, PerteVirage } from '@/components/circuitMap/types';

export type { ConfigCarte } from '@/components/circuitMap/types';

export default function CircuitMap({
  trackId,
  carte,
  configs,
  virages = [],
  voiture = null,
}: {
  trackId:   number;
  carte:     CarteCircuit;
  configs:   ConfigCarte[];
  virages?:  Virage[];
  /** Voiture choisie dans les filtres de la page (libellé) : présélectionnée. */
  voiture?:  string | null;
}) {
  const { player } = usePlayer();
  const { formatTime, prefs } = usePreferences();
  const decSep = prefs.decimalSep === 'comma' ? ',' : '.';
  /** Écart en secondes, court : « +0,42 s ». */
  const fmtDelta = useCallback(
    (ms: number) => `+${(ms / 1000).toFixed(2).replace('.', decSep)} s`,
    [decSep],
  );

  const [rows, setRows]           = useState<BestSectorRow[]>([]);
  const [loading, setLoading]     = useState(true);
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [rechercheConfig, setRechercheConfig] = useState('');
  // Nouvelle voiture choisie dans les filtres de la page : elle reprend la main
  // sur le choix fait dans la carte (ajustement d'état pendant le rendu).
  const [voiturePrec, setVoiturePrec] = useState(voiture);
  if (voiture !== voiturePrec) {
    setVoiturePrec(voiture);
    setSelectedKey(null);
  }
  const [survol, setSurvol]       = useState<{ idx: number; x: number; y: number } | null>(null);
  // Slot DOM sous la carte où le replay téléporte sa barre de contrôle
  // (en state : le portal doit se re-rendre quand le nœud est monté).
  const [replaySlot, setReplaySlot] = useState<HTMLDivElement | null>(null);
  const conteneurRef = useRef<HTMLDivElement>(null);
  // Lien profond « comparer avec ce pilote » (page joueur) :
  // /circuits/<slug>?config=<clé>&rival=<player_id>#carte. Lu au montage via
  // window.location (pas useSearchParams : la page est statique/ISR et n'a pas
  // de Suspense). Le rival demandé est appliqué une fois la config active.
  const rivalDemande = useRef<{ key: string; rival: string } | null>(null);
  useEffect(() => {
    const sp = new URLSearchParams(window.location.search);
    const key = sp.get('config');
    if (!key) return;
    const rival = sp.get('rival');
    if (rival) rivalDemande.current = { key, rival };
    // eslint-disable-next-line react-hooks/set-state-in-effect -- lecture unique des paramètres d'URL au montage
    setSelectedKey(key);
  }, []);

  useEffect(() => {
    let annule = false;
    (async () => {
      const { data } = await fetchAllRows<BestSectorRow>((from, to) =>
        supabase
          .from('best_sectors')
          .select('player_id, car_ordinal, car_class, drivetrain, sector_index, best_ms, players ( pseudo )')
          .eq('track_id', trackId)
          .order('player_id')
          .order('sector_index')
          .range(from, to)
      );
      if (!annule) { setRows(data); setLoading(false); }
    })();
    return () => { annule = true; };
  }, [trackId]);

  const rowsParConfig = useMemo(() => {
    const map = new Map<string, BestSectorRow[]>();
    for (const r of rows) {
      const key = `${r.car_class}|${r.drivetrain}|${r.car_ordinal}`;
      if (!map.has(key)) map.set(key, []);
      map.get(key)!.push(r);
    }
    return map;
  }, [rows]);

  // Configs de la page ayant des secteurs enregistrés, dans l'ordre de la page.
  const configsDispo = useMemo(
    () => configs.filter(c => rowsParConfig.has(c.key)),
    [configs, rowsParConfig],
  );

  // Config affichée : le choix fait dans la carte, sinon la voiture des
  // filtres de la page, sinon une config où IL a des secteurs, sinon la première.
  const configActive = useMemo(() => configParDefaut(configsDispo, {
    choix:   selectedKey,
    voiture,
    mienne:  c => !!player && rowsParConfig.get(c.key)!.some(r => r.player_id === player.id),
  }), [selectedKey, voiture, configsDispo, player, rowsParConfig]);
  // Le champ montre la config quand elle a été choisie (carte ou filtres) ;
  // sinon il reste un champ de recherche, la config affichée en indication.
  const configChoisie = !!configActive && rechercheConfig === ''
    && (configActive.key === selectedKey || configActive.carLabel === voiture);

  // Traces (moi + rival) de la config affichée, pour chronométrer les virages —
  // best-effort : réservé aux connectés (lap_traces fermée par RLS), silencieux sinon.
  const [traces, setTraces]               = useState<{ moi: ReplayLap | null; rival: ReplayLap | null; rivalsDisponibles?: RivalDisponible[] } | null>(null);
  const [tracesLoading, setTracesLoading] = useState(false);
  const [tracesAuth, setTracesAuth]       = useState(true);
  // Rival choisi explicitement dans le sélecteur : soit l'id d'un joueur, soit
  // un fantôme virtuel encodé `ghost:<clé>` (ex. `ghost:optimal_config`). Sinon
  // (null) : meilleur autre, comportement par défaut de l'API. Remis à zéro à
  // chaque changement de config — la liste de candidats tracés change avec elle.
  const [selectedRivalId, setSelectedRivalId] = useState<string | null>(null);

  useEffect(() => {
    // Rival du lien profond s'il vise cette config (consommé une seule fois).
    const demande = rivalDemande.current;
    const rival = demande && demande.key === configActive?.key ? demande.rival : null;
    if (rival) rivalDemande.current = null;
    // Sinon reset : les candidats tracés changent avec la config.
    setSelectedRivalId(rival);
  }, [configActive?.key]);

  useEffect(() => {
    if (!configActive) {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- reset synchrone quand aucune config n'est active (pas de fetch à lancer)
      setTraces(null);
      return;
    }
    let annule = false;
    (async () => {
      setTracesLoading(true);
      try {
        const { data: { session } } = await supabase.auth.getSession();
        const token = session?.access_token;
        if (!token) {
          if (!annule) { setTraces(null); setTracesAuth(false); setTracesLoading(false); }
          return;
        }
        if (!annule) setTracesAuth(true);
        const qs = new URLSearchParams({
          track_id:    String(trackId),
          car_ordinal: String(configActive.carOrdinal),
          car_class:   configActive.carClass,
          drivetrain:  configActive.drivetrain,
        });
        if (selectedRivalId?.startsWith('ghost:')) qs.set('ghost', selectedRivalId.slice('ghost:'.length));
        else if (selectedRivalId) qs.set('rival_player_id', selectedRivalId);
        const res = await fetch(`/api/replay?${qs}`, { headers: { Authorization: `Bearer ${token}` } });
        if (res.status === 204 || !res.ok) { if (!annule) setTraces(null); return; }
        const json = await res.json();
        if (!annule) setTraces(json);
      } catch {
        if (!annule) setTraces(null);
      } finally {
        if (!annule) setTracesLoading(false);
      }
    })();
    return () => { annule = true; };
  }, [configActive, trackId, selectedRivalId]);

  const rivalsDisponibles = traces?.rivalsDisponibles ?? [];

  // ── Mode « trace vs trace » : coloration CONTINUE du tracé par le temps
  // réellement perdu/gagné tranche par tranche entre MON tour et celui du
  // rival choisi (traces déjà chargées) — au grain fin (~60 m), contrairement
  // aux secteurs qui agrègent des records de tours différents.
  const [modeCmp, setModeCmp] = useState(false);
  const cmpDisponible = Boolean(traces?.moi && traces?.rival);

  // ── Mode « secteurs disputés » : heatmap COMMUNAUTAIRE — chaque secteur est
  // coloré par l'écart entre les pilotes de la config (best_sectors : plus
  // l'écart entre le meilleur et le plus lent est grand, plus il y a à gagner
  // là). Aucune donnée personnelle requise : visible même déconnecté.
  const [modeHeat, setModeHeat] = useState(false);

  const ecarts = useMemo<EcartSecteur[]>(() => {
    if (!configActive) return [];
    return ecartsParSecteur(rowsParConfig.get(configActive.key)!);
  }, [configActive, rowsParConfig]);

  const heatDisponible = useMemo(() => ecarts.some(e => e.nbPilotes >= 2), [ecarts]);
  const piresEcarts    = useMemo(() => secteursDisputes(ecarts), [ecarts]);
  const maxEcart       = piresEcarts[0]?.ecartMs ?? 0;

  /** Classe de trait d'un secteur en mode heatmap : rampe rose par écart, neutre sinon. */
  const classeHeat = useCallback((e: EcartSecteur | undefined): string => {
    if (!e || e.nbPilotes < 2 || e.ecartMs <= 0 || maxEcart <= 0) return NEUTRE_STROKE;
    const bin = Math.min(3, Math.floor((e.ecartMs / maxEcart) * 4));
    return BIN_STROKES[bin];
  }, [maxEcart]);

  const segmentsCmp = useMemo((): SegmentComparaison[] | null => {
    if (!modeCmp || !traces?.moi || !traces?.rival) return null;
    const nbPas = Math.max(30, Math.min(100, Math.round(carte.longueurM / 60)));
    return comparerTraces(traces.moi, traces.rival, nbPas);
  }, [modeCmp, traces, carte.longueurM]);

  const segmentsCmpGeo = useMemo(
    () => (segmentsCmp ? decouperSecteurs(carte, segmentsCmp.length) : []),
    [carte, segmentsCmp],
  );

  const maxAbsCmp = useMemo(
    () => (segmentsCmp ?? []).reduce((m, s) => Math.max(m, Math.abs(s.deltaS)), 0),
    [segmentsCmp],
  );

  /** Classe de trait d'une tranche comparée : rampe rose (perte) / violette (gain) / neutre. */
  const classeCmp = useCallback((s: SegmentComparaison): string => {
    const bin = binDivergent(s.deltaS, maxAbsCmp, 3);
    if (bin === 0) return NEUTRE_STROKE;
    return bin > 0 ? CMP_PERTE_STROKES[bin - 1] : CMP_GAIN_STROKES[-bin - 1];
  }, [maxAbsCmp]);

  // Tranches où je perds le plus (pour le résumé sous la carte).
  const piresTranchesCmp = useMemo(
    () => (segmentsCmp ?? [])
      .map((s, i) => ({ i, s }))
      .filter(p => p.s.deltaS > 0)
      .sort((a, b) => b.s.deltaS - a.s.deltaS),
    [segmentsCmp],
  );

  // Durée dans chaque virage (fenêtre distDebutM→distFinM interpolée sur la
  // trace, indépendante du découpage en secteurs) — nécessite les deux traces.
  const perVirage = useMemo((): PerteVirage[] | null => {
    if (!traces?.moi || !traces?.rival || virages.length === 0 || !(carte.longueurM > 0)) return null;
    const prep = (lap: ReplayLap) => {
      if (lap.d.length < 2 || lap.t.length !== lap.d.length) return null;
      const dTotal = lap.d[lap.d.length - 1];
      if (!(dTotal > 0)) return null;
      return { dNorm: lap.d.map(x => x / dTotal), t: lap.t };
    };
    const moi = prep(traces.moi), rival = prep(traces.rival);
    if (!moi || !rival) return null;
    return virages.map(v => {
      const f0 = v.distDebutM / carte.longueurM;
      const f1 = v.distFinM   / carte.longueurM;
      const moiS   = interpoler(moi.dNorm,   moi.t,   f1) - interpoler(moi.dNorm,   moi.t,   f0);
      const rivalS = interpoler(rival.dNorm, rival.t, f1) - interpoler(rival.dNorm, rival.t, f0);
      return { virage: v, moiS, rivalS, rivalPseudo: traces.rival!.pseudo, deltaS: moiS - rivalS };
    });
  }, [traces, virages, carte.longueurM]);

  const piresVirages = useMemo(
    () => (perVirage ?? []).filter(p => p.deltaS > 0).sort((a, b) => b.deltaS - a.deltaS),
    [perVirage],
  );

  // Un SecteurInfo par secteur : meilleur de la config (+ détenteur) et mon
  // temps. ⚠️ `sector_index` est 1-BASED en base (RPC enregistrer_meilleurs_
  // secteurs, tableaux Postgres) — même piège que l'off-by-one corrigé dans
  // /api/coach : le secteur k du tour est à l'indice k-1 ici.
  const secteurs = useMemo<SecteurInfo[]>(() => {
    if (!configActive) return [];
    const lignes = rowsParConfig.get(configActive.key)!;
    const n = Math.max(...lignes.map(r => r.sector_index));
    const infos: SecteurInfo[] = Array.from({ length: n }, () => ({
      bestMs: null, bestPseudo: null, mienMs: null, deltaMs: null,
    }));
    for (const r of lignes) {
      const s = infos[r.sector_index - 1];
      if (!s) continue;
      if (s.bestMs === null || r.best_ms < s.bestMs) {
        s.bestMs = r.best_ms;
        s.bestPseudo = r.players?.pseudo ?? null;
      }
      if (player && r.player_id === player.id) s.mienMs = r.best_ms;
    }
    for (const s of infos) {
      if (s.mienMs !== null && s.bestMs !== null) s.deltaMs = s.mienMs - s.bestMs;
    }
    return infos;
  }, [configActive, rowsParConfig, player]);

  const segments = useMemo(
    () => decouperSecteurs(carte, secteurs.length || 1),
    [carte, secteurs.length],
  );

  const maxDelta = useMemo(
    () => secteurs.reduce((m, s) => (s.deltaMs !== null && s.deltaMs > m ? s.deltaMs : m), 0),
    [secteurs],
  );
  const aMesDonnees = secteurs.some(s => s.mienMs !== null);

  /** Classe de trait d'un secteur : violet (je détiens), rampe (perte), neutre. */
  function classeSecteur(s: SecteurInfo | undefined): string {
    if (!s || s.deltaMs === null) return NEUTRE_STROKE;
    if (s.deltaMs <= 0) return VIOLET_STROKE;
    if (maxDelta <= 0) return VIOLET_STROKE;
    const bin = Math.min(3, Math.floor((s.deltaMs / maxDelta) * 4));
    return BIN_STROKES[bin];
  }

  // Pires secteurs (perte décroissante) pour le résumé et l'étiquette sur la carte.
  const pires = useMemo(
    () => secteurs
      .map((s, i) => ({ i, delta: s.deltaMs ?? 0 }))
      .filter(p => p.delta > 0)
      .sort((a, b) => b.delta - a.delta),
    [secteurs],
  );
  const nbViolets = aMesDonnees ? secteurs.filter(s => s.deltaMs !== null && s.deltaMs <= 0).length : 0;

  const vb = carte.viewBox;
  /** Coordonnées monde → position % dans le conteneur (pour les étiquettes HTML). */
  const enPourcent = useCallback((p: { x: number; z: number }) => ({
    left: `${(((p.x - vb.minX) / vb.largeur) * 100).toFixed(2)}%`,
    top:  `${(((p.z - vb.minZ) / vb.hauteur) * 100).toFixed(2)}%`,
  }), [vb]);

  const surSurvol = useCallback((idx: number, e: React.MouseEvent) => {
    const rect = conteneurRef.current?.getBoundingClientRect();
    if (!rect) return;
    setSurvol({ idx, x: e.clientX - rect.left, y: e.clientY - rect.top });
  }, []);

  /** Virages dont l'apex tombe dans le secteur i, ou [] (ligne droite). */
  const viragesDuSecteur = useCallback((i: number): Virage[] => {
    if (secteurs.length === 0) return [];
    const d0 = (i * carte.longueurM) / secteurs.length;
    const d1 = ((i + 1) * carte.longueurM) / secteurs.length;
    return virages.filter(v => v.distApexM >= d0 && v.distApexM < d1);
  }, [virages, secteurs.length, carte.longueurM]);

  /** « virage 3 » / « virages 3–5 » / « ligne droite ». */
  const libelleVirages = useCallback((i: number): string => {
    const vs = viragesDuSecteur(i);
    if (vs.length === 0) return 'ligne droite';
    if (vs.length === 1) return `virage ${vs[0].numero}`;
    return `virages ${vs[0].numero}–${vs[vs.length - 1].numero}`;
  }, [viragesDuSecteur]);

  /** Même libellé pour une plage de distances [d0, d1) en mètres (mode trace vs trace). */
  const libelleViragesEntre = useCallback((d0: number, d1: number): string => {
    const vs = virages.filter(v => v.distApexM >= d0 && v.distApexM < d1);
    if (vs.length === 0) return 'ligne droite';
    if (vs.length === 1) return `virage ${vs[0].numero}`;
    return `virages ${vs[0].numero}–${vs[vs.length - 1].numero}`;
  }, [virages]);

  /** Écart signé en secondes : « +0,42 s » / « −0,08 s » / « ±0,00 s ». */
  const fmtSigne = useCallback((s: number) =>
    `${s > 0 ? '+' : s < 0 ? '−' : '±'}${Math.abs(s).toFixed(2).replace('.', decSep)} s`, [decSep]);

  const depart = carte.points[0];
  const pire = pires[0];
  const pireMilieu = pire !== undefined && secteurs.length > 0
    ? pointADistance(carte.points, ((pire.i + 0.5) * carte.longueurM) / secteurs.length)
    : null;
  const seuil = maxDelta / 4;

  return (
    <section id="carte" className="scroll-mt-20 bg-neutral-100 dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded-xl p-4 sm:p-6 mb-8">
      <div className="flex flex-col sm:flex-row sm:items-center gap-3 mb-4">
        <h2 className="text-lg font-bold text-neutral-900 dark:text-white flex-1">
          🗺️ Carte du circuit <span className="text-neutral-500 font-normal text-sm">— où perds-tu du temps ?</span>
        </h2>
        {configsDispo.length > 1 && configActive && (
          <ComboRecherche
            label=""
            ariaLabel="Configuration comparée : rechercher une voiture"
            placeholder={`🔍 Rechercher une voiture (affichée : ${libelleConfig(configActive)})`}
            selection={configChoisie ? { cle: configActive.key, libelle: libelleConfig(configActive) } : null}
            recherche={rechercheConfig}
            onRecherche={t => { setRechercheConfig(t); setSelectedKey(null); }}
            options={filtrerConfigs(configsDispo, rechercheConfig).map(c => ({ cle: c.key, libelle: libelleConfig(c) }))}
            onChoisir={k => { setSelectedKey(k); setRechercheConfig(''); }}
            onEffacer={() => { setSelectedKey(null); setRechercheConfig(''); }}
            libelleEffacer="Effacer le choix de voiture"
            className="w-full sm:w-[26rem]"
          />
        )}
        {(rivalsDisponibles.length >= 1 || traces?.moi) && (
          <select
            value={selectedRivalId ?? ''}
            onChange={e => setSelectedRivalId(e.target.value || null)}
            aria-label="Rival affiché sur le replay et les écarts par virage"
            title="Choisis qui comparer : un pilote tracé, ou un fantôme recollé (meilleurs secteurs enchaînés)"
            className="px-3 py-1.5 bg-white dark:bg-neutral-800 border border-neutral-300 dark:border-neutral-700 rounded-lg text-sm text-neutral-900 dark:text-white max-w-full"
          >
            <option value="">🏆 Meilleur autre (auto)</option>
            {rivalsDisponibles.length >= 1 && (
              <option value="ghost:optimal_config">🧮 Fantôme optimal — tous pilotes</option>
            )}
            {traces?.moi && (
              <option value="ghost:optimal_player" title="Recolle tes PB successifs sur cette config — s'enrichit à chaque nouveau record">
                🧮 Fantôme optimal — mes tours
              </option>
            )}
            {rivalsDisponibles.length >= 1 && (
              <optgroup label="Pilotes tracés">
                {rivalsDisponibles.map(r => (
                  <option key={r.player_id} value={r.player_id}>
                    {r.pseudo ?? 'Inconnu'} · {formatTime(r.time_ms)}
                  </option>
                ))}
              </optgroup>
            )}
          </select>
        )}
        {cmpDisponible && (
          <button
            onClick={() => { setModeCmp(m => !m); setModeHeat(false); setSurvol(null); }}
            title="Colore le tracé par le temps que TON tour tracé perd ou gagne réellement, mètre par mètre, face au tour du rival choisi"
            aria-pressed={modeCmp}
            className={`px-3 py-1.5 rounded-lg border text-sm font-bold transition-colors whitespace-nowrap ${
              modeCmp
                ? 'bg-pink-500/10 border-pink-400 text-pink-500'
                : 'bg-white dark:bg-neutral-800 border-neutral-300 dark:border-neutral-700 text-neutral-900 dark:text-white hover:border-pink-400 hover:text-pink-500'
            }`}
          >
            {modeCmp ? '🗺️ Secteurs' : '🆚 Trace vs trace'}
          </button>
        )}
        {heatDisponible && (
          <button
            onClick={() => { setModeHeat(m => !m); setModeCmp(false); setSurvol(null); }}
            title="Heatmap communautaire : colore chaque secteur par l'écart entre les pilotes de la config — là où c'est le plus rose, c'est là que tout se joue"
            aria-pressed={modeHeat}
            className={`px-3 py-1.5 rounded-lg border text-sm font-bold transition-colors whitespace-nowrap ${
              modeHeat
                ? 'bg-pink-500/10 border-pink-400 text-pink-500'
                : 'bg-white dark:bg-neutral-800 border-neutral-300 dark:border-neutral-700 text-neutral-900 dark:text-white hover:border-pink-400 hover:text-pink-500'
            }`}
          >
            {modeHeat ? '🗺️ Secteurs' : '🔥 Secteurs disputés'}
          </button>
        )}
      </div>

      <div
        ref={conteneurRef}
        className="relative w-full max-w-2xl mx-auto"
        style={{ aspectRatio: `${vb.largeur} / ${vb.hauteur}` }}
        onMouseLeave={() => setSurvol(null)}
      >
        <svg
          viewBox={`${vb.minX} ${vb.minZ} ${vb.largeur} ${vb.hauteur}`}
          className="absolute inset-0 w-full h-full"
          role="img"
          aria-label="Tracé du circuit coloré par temps perdu par secteur"
        >
          {/* Tracé complet en fond (visible sous les tranches sans donnée). */}
          <path
            d={cheminSvg(carte.points)}
            fill="none"
            strokeWidth={7}
            vectorEffect="non-scaling-stroke"
            strokeLinecap="round"
            strokeLinejoin="round"
            className={NEUTRE_STROKE}
          />
          {modeCmp && segmentsCmp ? segmentsCmpGeo.map((seg, i) => {
            // Mode trace vs trace : chaque tranche fine porte le delta RÉEL
            // (mon tour vs celui du rival) — rose je perds, violet je gagne.
            const s = segmentsCmp[i];
            const surligne = survol?.idx === i;
            return (
              <g key={i}>
                <path
                  d={cheminSvg(seg)}
                  fill="none"
                  strokeWidth={surligne ? 9 : 5}
                  vectorEffect="non-scaling-stroke"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  className={classeCmp(s)}
                />
                <path
                  d={cheminSvg(seg)}
                  fill="none"
                  strokeWidth={18}
                  vectorEffect="non-scaling-stroke"
                  stroke="transparent"
                  strokeLinecap="round"
                  className="cursor-pointer"
                  onMouseMove={e => surSurvol(i, e)}
                />
              </g>
            );
          }) : segments.map((seg, i) => {
            const s = secteurs[i];
            const surligne = survol?.idx === i;
            const colore = modeHeat
              ? (ecarts[i]?.ecartMs ?? 0) > 0
              : s?.deltaMs !== null;
            return (
              <g key={i}>
                {(colore || surligne) && (
                  <path
                    d={cheminSvg(seg)}
                    fill="none"
                    strokeWidth={surligne ? 9 : 5}
                    vectorEffect="non-scaling-stroke"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    className={modeHeat ? classeHeat(ecarts[i]) : classeSecteur(s)}
                  />
                )}
                {/* Zone de survol large (la tranche fine serait pénible à viser). */}
                <path
                  d={cheminSvg(seg)}
                  fill="none"
                  strokeWidth={18}
                  vectorEffect="non-scaling-stroke"
                  stroke="transparent"
                  strokeLinecap="round"
                  className="cursor-pointer"
                  onMouseMove={e => surSurvol(i, e)}
                />
              </g>
            );
          })}
        </svg>

        {/* Pastilles numérotées à l'apex de chaque virage, décalées vers
            l'extérieur du virage pour ne pas couvrir le tracé. */}
        {virages.map(v => (
          <span
            key={v.numero}
            title={`Virage ${v.numero} — ${v.direction} (${typeVirage(v)}), ≈${Math.round(v.angleDeg)}°, r ≈ ${Math.round(v.rayonMinM)} m`}
            className="absolute w-[18px] h-[18px] rounded-full bg-white dark:bg-neutral-800 border border-neutral-400 dark:border-neutral-500 text-[10px] font-bold text-neutral-700 dark:text-neutral-200 flex items-center justify-center shadow-sm select-none cursor-help"
            style={{
              ...enPourcent(v.apex),
              transform: `translate(calc(-50% + ${(v.normale.x * 16).toFixed(1)}px), calc(-50% + ${(v.normale.z * 16).toFixed(1)}px))`,
            }}
          >
            {v.numero}
          </span>
        ))}

        {/* Drapeau départ/arrivée. */}
        <span
          className="absolute -translate-x-1/2 -translate-y-1/2 text-base select-none pointer-events-none"
          style={enPourcent(depart)}
          aria-hidden="true"
        >
          🏁
        </span>

        {/* Étiquette de la pire tranche comparée (label direct sélectif). */}
        {modeCmp && segmentsCmp && piresTranchesCmp.length > 0 && !survol && (
          <span
            className="absolute -translate-x-1/2 -translate-y-[130%] px-1.5 py-0.5 rounded-md text-[11px] font-bold bg-white dark:bg-neutral-800 text-neutral-900 dark:text-white border border-neutral-300 dark:border-neutral-600 shadow pointer-events-none whitespace-nowrap"
            style={enPourcent(pointADistance(
              carte.points,
              ((piresTranchesCmp[0].s.f0 + piresTranchesCmp[0].s.f1) / 2) * carte.longueurM,
            ))}
          >
            {fmtSigne(piresTranchesCmp[0].s.deltaS)}
          </span>
        )}

        {/* Étiquette du secteur le plus disputé (mode heatmap). */}
        {modeHeat && piresEcarts.length > 0 && secteurs.length > 0 && !survol && (
          <span
            className="absolute -translate-x-1/2 -translate-y-[130%] px-1.5 py-0.5 rounded-md text-[11px] font-bold bg-white dark:bg-neutral-800 text-neutral-900 dark:text-white border border-neutral-300 dark:border-neutral-600 shadow pointer-events-none whitespace-nowrap"
            style={enPourcent(pointADistance(
              carte.points,
              ((piresEcarts[0].index + 0.5) * carte.longueurM) / secteurs.length,
            ))}
          >
            🔥 S{piresEcarts[0].index + 1} · {fmtDelta(piresEcarts[0].ecartMs).slice(1)} d&apos;écart
          </span>
        )}

        {/* Étiquette du pire secteur (label direct sélectif : uniquement le max). */}
        {!modeCmp && !modeHeat && pire !== undefined && pireMilieu && !survol && (
          <span
            className="absolute -translate-x-1/2 -translate-y-[130%] px-1.5 py-0.5 rounded-md text-[11px] font-bold bg-white dark:bg-neutral-800 text-neutral-900 dark:text-white border border-neutral-300 dark:border-neutral-600 shadow pointer-events-none whitespace-nowrap"
            style={enPourcent(pireMilieu)}
          >
            S{pire.i + 1} · {fmtDelta(pire.delta)}
          </span>
        )}

        {/* Infobulle du mode trace vs trace : delta local, cumul, vitesses. */}
        {modeCmp && survol && segmentsCmp?.[survol.idx] && (() => {
          const s = segmentsCmp[survol.idx];
          const d0 = Math.round(s.f0 * carte.longueurM);
          const d1 = Math.round(s.f1 * carte.longueurM);
          return (
            <div
              className="absolute z-10 -translate-x-1/2 -translate-y-[115%] px-3 py-2 rounded-lg bg-white dark:bg-neutral-800 border border-neutral-300 dark:border-neutral-600 shadow-lg text-xs pointer-events-none whitespace-nowrap"
              style={{ left: survol.x, top: survol.y }}
            >
              <p className="font-bold text-neutral-900 dark:text-white mb-0.5">
                {d0}–{d1} m
                {virages.length > 0 && (
                  <span className="font-normal text-neutral-500"> · {libelleViragesEntre(d0, d1)}</span>
                )}
              </p>
              <p className="text-neutral-600 dark:text-neutral-400">
                Ici :{' '}
                <span className={`font-mono font-bold ${s.deltaS > 0 ? 'text-pink-500' : s.deltaS < 0 ? 'text-violet-500' : ''}`}>
                  {fmtSigne(s.deltaS)}
                </span>
                <span className="text-neutral-500"> · cumul </span>
                <span className={`font-mono font-bold ${s.cumulS > 0 ? 'text-pink-500' : s.cumulS < 0 ? 'text-violet-500' : ''}`}>
                  {fmtSigne(s.cumulS)}
                </span>
              </p>
              {s.vMoi !== null && s.vRival !== null && (
                <p className="text-neutral-600 dark:text-neutral-400">
                  Vitesse : toi <span className="font-mono font-bold text-neutral-900 dark:text-white">{Math.round(s.vMoi)}</span>
                  {' '}· {traces?.rival?.pseudo ?? 'rival'}{' '}
                  <span className="font-mono font-bold text-neutral-900 dark:text-white">{Math.round(s.vRival)}</span> km/h
                </p>
              )}
            </div>
          );
        })()}

        {/* Infobulle du mode heatmap : écart communautaire du secteur. */}
        {modeHeat && survol && ecarts[survol.idx] && (() => {
          const e = ecarts[survol.idx];
          const s = secteurs[survol.idx];
          return (
            <div
              className="absolute z-10 -translate-x-1/2 -translate-y-[115%] px-3 py-2 rounded-lg bg-white dark:bg-neutral-800 border border-neutral-300 dark:border-neutral-600 shadow-lg text-xs pointer-events-none whitespace-nowrap"
              style={{ left: survol.x, top: survol.y }}
            >
              <p className="font-bold text-neutral-900 dark:text-white mb-0.5">
                Secteur {survol.idx + 1}
                {virages.length > 0 && (
                  <span className="font-normal text-neutral-500"> · {libelleVirages(survol.idx)}</span>
                )}
              </p>
              {e.nbPilotes >= 2 ? (
                <>
                  <p className="text-neutral-600 dark:text-neutral-400">
                    Écart entre pilotes :{' '}
                    <span className="font-mono font-bold text-pink-500">{fmtDelta(e.ecartMs).slice(1)}</span>
                    <span className="text-neutral-500"> · {e.nbPilotes} pilotes</span>
                  </p>
                  <p className="text-neutral-600 dark:text-neutral-400">
                    Meilleur : <span className="font-mono font-bold text-neutral-900 dark:text-white">{formatTime(e.bestMs!)}</span>
                    {s?.bestPseudo ? ` (${s.bestPseudo})` : ''}
                  </p>
                </>
              ) : (
                <p className="text-neutral-500">
                  {e.nbPilotes === 1 ? 'Un seul pilote chronométré ici.' : 'Aucune donnée sur ce secteur.'}
                </p>
              )}
            </div>
          );
        })()}

        {/* Infobulle secteur. */}
        {!modeCmp && !modeHeat && survol && secteurs[survol.idx] && (
          <div
            className="absolute z-10 -translate-x-1/2 -translate-y-[115%] px-3 py-2 rounded-lg bg-white dark:bg-neutral-800 border border-neutral-300 dark:border-neutral-600 shadow-lg text-xs pointer-events-none whitespace-nowrap"
            style={{ left: survol.x, top: survol.y }}
          >
            <p className="font-bold text-neutral-900 dark:text-white mb-0.5">
              Secteur {survol.idx + 1}
              {virages.length > 0 && (
                <span className="font-normal text-neutral-500"> · {libelleVirages(survol.idx)}</span>
              )}
            </p>
            {secteurs[survol.idx].bestMs !== null && (
              <p className="text-neutral-600 dark:text-neutral-400">
                Meilleur : <span className="font-mono font-bold text-neutral-900 dark:text-white">{formatTime(secteurs[survol.idx].bestMs!)}</span>
                {secteurs[survol.idx].bestPseudo ? ` (${secteurs[survol.idx].bestPseudo})` : ''}
              </p>
            )}
            {secteurs[survol.idx].mienMs !== null && (
              <p className="text-neutral-600 dark:text-neutral-400">
                Toi : <span className="font-mono font-bold text-neutral-900 dark:text-white">{formatTime(secteurs[survol.idx].mienMs!)}</span>
                {secteurs[survol.idx].deltaMs! > 0
                  ? <span className="font-bold text-pink-500"> {fmtDelta(secteurs[survol.idx].deltaMs!)}</span>
                  : <span className="font-bold text-violet-500"> · meilleur secteur 💜</span>}
              </p>
            )}
            {secteurs[survol.idx].bestMs === null && (
              <p className="text-neutral-500">Aucune donnée sur ce secteur.</p>
            )}
          </div>
        )}

        {/* Replay 2D toi vs rival — remonté à chaque changement de config ou de
            rival choisi (repart proprement de « ▶ Replay », comme un changement
            de config : évite de threader un refetch dans un composant déjà en lecture). */}
        <CircuitReplay
          key={`${configActive?.key ?? 'aucune'}|${selectedRivalId ?? 'auto'}`}
          trackId={trackId}
          carte={carte}
          config={configActive}
          barreSlot={replaySlot}
          rivalPlayerId={selectedRivalId}
        />
      </div>

      {/* Slot de la barre de contrôle du replay : sous la carte, dans le flux,
          pour ne jamais chevaucher le tracé. Vide (masqué) hors lecture. */}
      <div ref={setReplaySlot} className="mt-3 flex justify-center empty:hidden" />

      {/* Résumé + légende + repli. */}
      {loading ? (
        <p className="text-sm text-neutral-500 animate-pulse mt-4">Chargement des secteurs…</p>
      ) : !configActive ? (
        <p className="text-sm text-neutral-500 mt-4">
          Pas encore de temps par secteur sur ce circuit — roule avec le relais pour alimenter la carte.
        </p>
      ) : (
        <div className="mt-4 space-y-3">
          {/* Résumé + légende du mode trace vs trace (remplace ceux des secteurs). */}
          {modeCmp && segmentsCmp && traces?.moi && traces?.rival && (
            <>
              <p className="text-sm text-neutral-700 dark:text-neutral-300">
                🆚 Ton tour (<span className="font-mono">{formatTime(traces.moi.time_ms)}</span>) face à{' '}
                <strong>{traces.rival.pseudo ?? 'Rival'}</strong>{' '}
                (<span className="font-mono">{formatTime(traces.rival.time_ms)}</span>) — écart final{' '}
                <span className={`font-mono font-bold ${traces.moi.time_ms > traces.rival.time_ms ? 'text-pink-500' : 'text-violet-500'}`}>
                  {fmtSigne((traces.moi.time_ms - traces.rival.time_ms) / 1000)}
                </span>.
                {piresTranchesCmp.length > 0 && (
                  <>
                    {' '}🔻 Tu perds surtout au{' '}
                    {piresTranchesCmp.slice(0, 3).map((p, j) => (
                      <span key={p.i}>
                        {j > 0 && (j === Math.min(piresTranchesCmp.length, 3) - 1 ? ' puis au ' : ', ')}
                        <strong>{libelleViragesEntre(p.s.f0 * carte.longueurM, p.s.f1 * carte.longueurM)}</strong>
                        {' ('}{fmtSigne(p.s.deltaS)})
                      </span>
                    ))}
                    .
                  </>
                )}
              </p>
              {maxAbsCmp > 0 && <LegendeComparaison />}
            </>
          )}

          {/* Résumé + légende du mode heatmap communautaire. */}
          {modeHeat && (
            <>
              <p className="text-sm text-neutral-700 dark:text-neutral-300">
                {piresEcarts.length > 0 ? (
                  <>
                    🔥 C&apos;est au{' '}
                    {piresEcarts.slice(0, 3).map((e, j) => (
                      <span key={e.index}>
                        {j > 0 && (j === Math.min(piresEcarts.length, 3) - 1 ? ' puis au ' : ', ')}
                        <strong>secteur {e.index + 1}</strong>
                        {' ('}
                        {virages.length > 0 && <>{libelleVirages(e.index)} · </>}
                        {fmtDelta(e.ecartMs).slice(1)} entre {e.nbPilotes} pilotes)
                      </span>
                    ))}
                    {' '}que les pilotes de cette config se départagent le plus.
                  </>
                ) : (
                  <>Pas encore assez de pilotes chronométrés sur cette config pour comparer les secteurs.</>
                )}
              </p>
              {maxEcart > 0 && <LegendeHeat />}
            </>
          )}

          {!modeCmp && !modeHeat && (aMesDonnees ? (
            <p className="text-sm text-neutral-700 dark:text-neutral-300">
              {pires.length > 0 ? (
                <>
                  🔻 Tu perds le plus au{' '}
                  {pires.slice(0, 3).map((p, j) => (
                    <span key={p.i}>
                      {j > 0 && (j === Math.min(pires.length, 3) - 1 ? ' puis au ' : ', ')}
                      <strong>secteur {p.i + 1}</strong>
                      {' ('}
                      {virages.length > 0 && <>{libelleVirages(p.i)} · </>}
                      {fmtDelta(p.delta)})
                    </span>
                  ))}
                  .
                </>
              ) : (
                <>👑 Tu détiens tous les meilleurs secteurs de cette config — le tour optimal, c&apos;est toi.</>
              )}
              {nbViolets > 0 && pires.length > 0 && (
                <span className="text-neutral-500"> 💜 {nbViolets} secteur{nbViolets > 1 ? 's' : ''} violet{nbViolets > 1 ? 's' : ''} à ton nom.</span>
              )}
            </p>
          ) : (
            <p className="text-sm text-neutral-500">
              {player
                ? 'Pose un temps sur cette config avec le relais pour voir où tu perds du temps.'
                : 'Connecte-toi et pose un temps avec le relais pour voir où tu perds du temps.'}
              {' '}Survole les secteurs pour découvrir les temps de référence.
            </p>
          ))}

          {!modeCmp && !modeHeat && aMesDonnees && maxDelta > 0 && (
            <LegendeSecteurs seuil={seuil} fmtDelta={fmtDelta} />
          )}

          {virages.length > 0 && (
            <TablePerteVirages
              tracesAuth={tracesAuth}
              tracesLoading={tracesLoading}
              uneTraceAuMoins={Boolean(traces?.moi || traces?.rival)}
              perVirage={perVirage}
              piresVirages={piresVirages}
              fmtDelta={fmtDelta}
              decSep={decSep}
            />
          )}

          <TableSecteurs
            secteurs={secteurs}
            avecVirages={virages.length > 0}
            viragesDuSecteur={viragesDuSecteur}
            aMesDonnees={aMesDonnees}
            formatTime={formatTime}
            fmtDelta={fmtDelta}
          />
        </div>
      )}
    </section>
  );
}
