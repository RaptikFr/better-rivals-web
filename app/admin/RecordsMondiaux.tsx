"use client";

import { Fragment, useEffect, useMemo, useRef, useState } from 'react';
import {
  CLASSES_RIVAUX, PI_MAX, TYPE_DRAG, alerteAncienRecord, analyserClassement, feuillesRecords, formatTempsJeu,
  incoherencesClasses, parseTempsJeu, suggererEpreuves,
  type AnalyseClassement, type ClasseRival, type HistoriqueExport, type LigneClassement, type SuggestionEpreuve,
} from '@/lib/recordsMondiaux';
import type { LigneOcr, Rgba } from '@/lib/recordsCapture';
import { creerXlsx } from '@/lib/xlsx';
import ChoixEpreuve from './ChoixEpreuve';

/*
 * Onglet « Records mondiaux » de l'admin : relevé des records de référence
 * (anti-triche de /api/times) depuis des captures de l'écran « Changer de
 * rival ». Les captures sont lues dans le navigateur (Tesseract.js) : rien
 * n'est envoyé au serveur hormis les temps validés.
 */

interface Circuit { id: number; name: string; type: string; is_official: boolean }
interface RecordActuel { track_id: number; car_class: string; time_ms: number; updated_at: string | null }

interface Capture {
  id: string;
  nom: string;
  url: string;
  date: number;
  etat: 'attente' | 'lecture' | 'ok' | 'erreur';
  erreur?: string;
  lignes: LigneClassement[];
  classeForcee: ClasseRival | null;
  /** Ligne retenue par l'admin (null = proposition automatique). */
  choix: number | null;
  /** Inclure dans l'enregistrement (null = automatique). */
  inclure: boolean | null;
  /** Début de groupe forcé (true/false) ou automatique (null). */
  debutGroupe: boolean | null;
}

// ─── OCR (Tesseract.js, worker unique, chargé au premier usage) ─────────────

let workerPromise: Promise<import('tesseract.js').Worker> | null = null;
function worker() {
  if (!workerPromise) {
    workerPromise = import('@/lib/tesseractWorker').then(({ creerWorkerTesseract }) => creerWorkerTesseract('eng'));
  }
  return workerPromise;
}

async function ocrTesseract(img: Rgba, caracteres: string): Promise<LigneOcr[]> {
  const w = await worker();
  await w.setParameters({
    tessedit_char_whitelist: caracteres,
    tessedit_pageseg_mode: '6' as import('tesseract.js').PSM,
  });
  const canvas = document.createElement('canvas');
  canvas.width = img.width;
  canvas.height = img.height;
  canvas.getContext('2d')!.putImageData(new ImageData(new Uint8ClampedArray(img.data), img.width, img.height), 0, 0);
  const { data } = await w.recognize(canvas, {}, { blocks: true });
  const lignes: LigneOcr[] = [];
  for (const b of data.blocks ?? []) for (const p of b.paragraphs) for (const l of p.lines) {
    lignes.push({ text: l.text, y0: l.bbox.y0, y1: l.bbox.y1 });
  }
  return lignes;
}

async function lireFichier(fichier: File): Promise<LigneClassement[] | null> {
  const { lireCapture } = await import('@/lib/recordsCapture');
  const bitmap = await createImageBitmap(fichier);
  const canvas = document.createElement('canvas');
  canvas.width = bitmap.width;
  canvas.height = bitmap.height;
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  ctx.drawImage(bitmap, 0, 0);
  const { data } = ctx.getImageData(0, 0, bitmap.width, bitmap.height);
  const res = await lireCapture({ width: bitmap.width, height: bitmap.height, data }, ocrTesseract, parseTempsJeu);
  return res?.lignes ?? null;
}

// ─── Utilitaires d'affichage ────────────────────────────────────────────────

function ecart(ms: number): string {
  const s = (Math.abs(ms) / 1000).toFixed(3).replace('.', ',');
  return `${ms < 0 ? '−' : '+'}${s} s`;
}

const BOUTON = 'px-3 py-1.5 text-xs font-bold rounded-lg border transition-colors';
const BOUTON_NEUTRE = `${BOUTON} bg-neutral-200 dark:bg-neutral-800 border-neutral-300 dark:border-neutral-700 text-neutral-700 dark:text-neutral-300 hover:bg-neutral-300 dark:hover:bg-neutral-700`;

function retenue(c: Capture, a: AnalyseClassement): number | null {
  return c.choix ?? a.proposition;
}

export default function RecordsMondiaux({
  authHeaders, notify,
}: {
  authHeaders: () => Promise<Record<string, string> | null>;
  notify: (text: string, ok: boolean) => void;
}) {
  const [circuits, setCircuits] = useState<Circuit[]>([]);
  const [records, setRecords] = useState<RecordActuel[]>([]);
  const [historique, setHistorique] = useState<HistoriqueExport[]>([]);
  const [captures, setCaptures] = useState<Capture[]>([]);
  const [epreuves, setEpreuves] = useState<Record<string, number>>({});
  const [detail, setDetail] = useState<string | null>(null);
  const [enregistrement, setEnregistrement] = useState(false);
  const [survol, setSurvol] = useState(false);
  const fichiers = useRef(new Map<string, File>());
  const enCours = useRef(false);

  async function chargerRecords() {
    const headers = await authHeaders();
    if (!headers) return;
    const res = await fetch('/api/admin/world-records', { headers });
    if (res.ok) {
      const json = await res.json();
      setRecords(json.records ?? []);
      setHistorique(json.historique ?? []);
    }
  }

  useEffect(() => {
    fetch('/api/circuits').then((r) => r.json()).then((j) => setCircuits(j.circuits ?? [])).catch(() => notify('Liste des épreuves indisponible.', false));
    // eslint-disable-next-line react-hooks/set-state-in-effect -- chargement initial des records actuels
    chargerRecords();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Lecture séquentielle des captures en attente (un seul worker Tesseract).
  useEffect(() => {
    if (enCours.current) return;
    const suivante = captures.find((c) => c.etat === 'attente');
    if (!suivante) return;
    enCours.current = true;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- marque la capture en cours avant la lecture asynchrone
    setCaptures((cs) => cs.map((c) => (c.id === suivante.id ? { ...c, etat: 'lecture' } : c)));
    lireFichier(fichiers.current.get(suivante.id)!)
      .then((lignes) => setCaptures((cs) => cs.map((c) => (c.id !== suivante.id ? c
        : lignes ? { ...c, etat: 'ok', lignes }
        : { ...c, etat: 'erreur', erreur: 'Tableau « Changer de rival » introuvable sur cette image.' }))))
      .catch((e: unknown) => setCaptures((cs) => cs.map((c) => (c.id === suivante.id
        ? { ...c, etat: 'erreur', erreur: e instanceof Error ? e.message : 'Lecture impossible.' } : c))))
      .finally(() => { enCours.current = false; setCaptures((cs) => [...cs]); });
  }, [captures]);

  function ajouter(liste: FileList | File[]) {
    const nouvelles: Capture[] = [];
    for (const f of Array.from(liste)) {
      // Seuls les formats lisibles par le navigateur : la Game Bar en HDR produit aussi
      // un .jxr (ignoré, son .png jumeau suffit), et son dossier contient les vidéos.
      if (!/\.(png|jpe?g|webp|bmp)$/i.test(f.name)) continue;
      const id = `${f.name}-${f.lastModified}-${f.size}`;
      if (captures.some((c) => c.id === id) || nouvelles.some((c) => c.id === id)) continue;
      fichiers.current.set(id, f);
      nouvelles.push({
        id, nom: f.name, url: URL.createObjectURL(f), date: f.lastModified, etat: 'attente',
        lignes: [], classeForcee: null, choix: null, inclure: null, debutGroupe: null,
      });
    }
    setCaptures((cs) => [...cs, ...nouvelles].sort((a, b) => a.date - b.date || a.nom.localeCompare(b.nom)));
  }

  function modifier(id: string, champs: Partial<Capture>) {
    setCaptures((cs) => cs.map((c) => (c.id === id ? { ...c, ...champs } : c)));
  }

  function retirer(id: string) {
    const c = captures.find((x) => x.id === id);
    if (c) URL.revokeObjectURL(c.url);
    fichiers.current.delete(id);
    setCaptures((cs) => cs.filter((x) => x.id !== id));
  }

  // Analyse de base (IP max exigé) : sert à regrouper et à deviner l'épreuve,
  // l'épreuve n'étant connue qu'ensuite (voir `analyses` pour le drag).
  const analysesBase = useMemo(() => new Map(captures.map((c) => [
    c.id, analyserClassement(c.lignes, { classe: c.classeForcee }),
  ])), [captures]);

  // Groupes : une épreuve = une suite de captures ; nouveau groupe quand une classe
  // revient, après 15 min sans capture, ou à la demande.
  const groupes = useMemo(() => {
    const res: Capture[][] = [];
    let classes = new Set<string>();
    captures.forEach((c, i) => {
      const classe = analysesBase.get(c.id)?.classe ?? null;
      const precedente = captures[i - 1];
      const auto = i === 0 || (classe != null && classes.has(classe))
        || (precedente != null && c.date - precedente.date > 15 * 60_000);
      if (i === 0 || (c.debutGroupe ?? auto)) { res.push([]); classes = new Set(); }
      res[res.length - 1].push(c);
      if (classe) classes.add(classe);
    });
    return res;
  }, [captures, analysesBase]);

  const recordsParCle = useMemo(
    () => new Map(records.map((r) => [`${r.track_id}-${r.car_class}`, r])), [records]);

  /** Temps retenu par classe dans un groupe de captures. */
  function tempsDuGroupe(g: Capture[], source: Map<string, AnalyseClassement> = analyses): Partial<Record<ClasseRival, number>> {
    const temps: Partial<Record<ClasseRival, number>> = {};
    for (const c of g) {
      const a = source.get(c.id)!;
      const i = retenue(c, a);
      if (c.etat === 'ok' && a.classe && i != null && a.lignes[i].tempsMs != null) temps[a.classe] = a.lignes[i].tempsMs as number;
    }
    return temps;
  }

  // Épreuve devinée d'après les records existants (l'écran n'affiche pas son nom).
  const suggestions = useMemo(() => new Map<string, SuggestionEpreuve[]>(
    groupes.map((g) => [g[0].id, suggererEpreuves(tempsDuGroupe(g, analysesBase), records).slice(0, 3)])),
  // eslint-disable-next-line react-hooks/exhaustive-deps -- tempsDuGroupe ne dépend que de sa source
  [groupes, analysesBase, records]);

  /** Épreuve du groupe : choix de l'admin, sinon proposition sûre. */
  function epreuveDuGroupe(g: Capture[]): number | undefined {
    const choisie = epreuves[g[0].id];
    if (choisie) return choisie;
    const s = suggestions.get(g[0].id)?.[0];
    return s?.sure ? s.trackId : undefined;
  }

  // Analyse finale : en course de drag, l'IP maximum n'est pas exigé (des voitures
  // sous le plafond de la classe y dominent) ; ailleurs, l'analyse de base.
  const analyses = useMemo<Map<string, AnalyseClassement>>(() => {
    const res = new Map(analysesBase);
    for (const g of groupes) {
      const trackId = epreuveDuGroupe(g);
      if (circuits.find((ci) => ci.id === trackId)?.type !== TYPE_DRAG) continue;
      for (const c of g) res.set(c.id, analyserClassement(c.lignes, { classe: c.classeForcee, piLibre: true }));
    }
    return res;
  // eslint-disable-next-line react-hooks/exhaustive-deps -- epreuveDuGroupe ne dépend que de epreuves et suggestions
  }, [analysesBase, groupes, epreuves, suggestions, circuits]);

  /** Lignes à enregistrer, avec les infos d'affichage. */
  function selection() {
    const out: { capture: Capture; trackId: number; classe: ClasseRival; tempsMs: number }[] = [];
    for (const g of groupes) {
      const trackId = epreuveDuGroupe(g);
      for (const c of g) {
        const a = analyses.get(c.id)!;
        const i = retenue(c, a);
        if (c.etat !== 'ok' || !trackId || !a.classe || i == null) continue;
        const t = a.lignes[i].tempsMs;
        if (t == null) continue;
        const ancien = recordsParCle.get(`${trackId}-${a.classe}`)?.time_ms;
        const inclure = c.inclure ?? (ancien == null || ancien !== t);
        if (inclure) out.push({ capture: c, trackId, classe: a.classe, tempsMs: t });
      }
    }
    return out;
  }

  async function enregistrer() {
    const sel = selection();
    if (sel.length === 0) return;
    const headers = await authHeaders();
    if (!headers) return;
    setEnregistrement(true);
    const res = await fetch('/api/admin/world-records', {
      method: 'POST', headers,
      body: JSON.stringify({ records: sel.map((s) => ({ track_id: s.trackId, car_class: s.classe, time_ms: s.tempsMs })) }),
    });
    setEnregistrement(false);
    const json = await res.json().catch(() => ({}));
    if (!res.ok) { notify(`Erreur : ${json.error ?? res.status}`, false); return; }
    notify(`✅ ${json.count} record(s) enregistré(s).`, true);
    const faits = new Set(sel.map((s) => s.capture.id));
    captures.filter((c) => faits.has(c.id)).forEach((c) => URL.revokeObjectURL(c.url));
    setCaptures((cs) => cs.filter((c) => !faits.has(c.id)));
    chargerRecords();
  }

  function exporterExcel() {
    const octets = creerXlsx(feuillesRecords(circuits, records, historique));
    const url = URL.createObjectURL(new Blob([octets as BlobPart], {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    }));
    const a = document.createElement('a');
    a.href = url;
    a.download = `records-mondiaux-${new Date().toISOString().slice(0, 10)}.xlsx`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
  }

  // ─── Couverture actuelle ───────────────────────────────────────────────────
  const officiels = circuits.filter((c) => c.is_official);
  const incompletes = officiels.filter((c) => CLASSES_RIVAUX.some((k) => !recordsParCle.has(`${c.id}-${k}`)));
  const dates = records.map((r) => r.updated_at).filter((d): d is string => !!d).sort();

  const nbSelection = selection().length;
  const lectureEnCours = captures.some((c) => c.etat === 'attente' || c.etat === 'lecture');

  return (
    <div className="space-y-6">
      {/* État des records */}
      <div className="bg-neutral-100 dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded-xl p-5 text-sm space-y-2">
        <p className="text-neutral-700 dark:text-neutral-300">
          <strong>{records.length}</strong> records sur {officiels.length * CLASSES_RIVAUX.length} attendus
          ({officiels.length} épreuves officielles × {CLASSES_RIVAUX.length} classes).
          {dates.length > 0 && <> Plus ancien : {new Date(dates[0]).toLocaleDateString('fr-FR')}, plus récent : {new Date(dates[dates.length - 1]).toLocaleDateString('fr-FR')}.</>}
          {' '}Historique : {historique.length} record{historique.length > 1 ? 's' : ''} remplacé{historique.length > 1 ? 's' : ''} (onglet « Historique » de l’export Excel).
        </p>
        <button
          type="button"
          onClick={exporterExcel}
          disabled={records.length === 0}
          className="px-3 py-1.5 rounded-lg text-xs font-semibold bg-emerald-600 hover:bg-emerald-500 text-white disabled:opacity-40"
        >
          ⬇ Exporter en Excel
        </button>
        {incompletes.length > 0 && (
          <p className="text-amber-600 dark:text-amber-400">
            Incomplètes : {incompletes.map((c) => `${c.name} (${CLASSES_RIVAUX.filter((k) => !recordsParCle.has(`${c.id}-${k}`)).join(', ')})`).join(' · ')}
          </p>
        )}
      </div>

      {/* Dépôt */}
      <label
        onDragOver={(e) => { e.preventDefault(); setSurvol(true); }}
        onDragLeave={() => setSurvol(false)}
        onDrop={(e) => { e.preventDefault(); setSurvol(false); ajouter(e.dataTransfer.files); }}
        className={`block border-2 border-dashed rounded-xl p-8 text-center cursor-pointer transition-colors ${
          survol ? 'border-pink-500 bg-pink-500/10' : 'border-neutral-300 dark:border-neutral-700 hover:border-pink-500/60'
        }`}
      >
        <input type="file" accept=".png,.jpg,.jpeg,.webp,.bmp" multiple className="hidden" onChange={(e) => { if (e.target.files) ajouter(e.target.files); e.target.value = ''; }} />
        <p className="font-semibold text-neutral-800 dark:text-neutral-200">Déposer les captures « Changer de rival » (une par classe)</p>
        <p className="text-xs text-neutral-500 mt-1">
          Lues dans le navigateur, triées par heure de capture et regroupées par épreuve (nouvelle épreuve quand une classe revient). L’épreuve de chaque groupe est reconnue d’après les records existants ; sinon, choisis-la dans la liste du groupe.
        </p>
      </label>

      {groupes.map((g, gi) => {
        const trackId = epreuveDuGroupe(g);
        const devinees = suggestions.get(g[0].id) ?? [];
        const auto = !epreuves[g[0].id] && trackId != null;
        const lectureGroupe = g.some((c) => c.etat === 'attente' || c.etat === 'lecture');
        const temps = tempsDuGroupe(g);
        const classesVues = new Map<string, number>();
        for (const c of g) {
          const a = analyses.get(c.id)!;
          if (a.classe) classesVues.set(a.classe, (classesVues.get(a.classe) ?? 0) + 1);
        }
        const incoherentes = incoherencesClasses(temps);

        return (
          <div key={g[0].id} className="bg-neutral-100 dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded-xl p-5 space-y-3">
            <div className="flex flex-wrap items-center gap-3">
              <span className="text-xs font-bold text-neutral-500">Groupe {gi + 1}</span>
              <ChoixEpreuve
                epreuves={circuits}
                valeur={trackId}
                onChange={(id) => setEpreuves((ep) => ({ ...ep, [g[0].id]: id }))}
                aChoisir={!trackId}
              />
              {auto && (
                <span className="text-xs text-emerald-600 dark:text-emerald-400">
                  🎯 Reconnue d’après les records (écart moyen {(devinees[0].ecartMoyen * 100).toFixed(1).replace('.', ',')} % sur {devinees[0].classes} classe{devinees[0].classes > 1 ? 's' : ''}) — à vérifier
                </span>
              )}
              {!trackId && devinees.length > 0 && (
                <span className="flex flex-wrap items-center gap-1 text-xs text-neutral-500">
                  Peut-être :
                  {devinees.map((d) => (
                    <button
                      key={d.trackId}
                      type="button"
                      onClick={() => setEpreuves((ep) => ({ ...ep, [g[0].id]: d.trackId }))}
                      className="px-2 py-0.5 rounded-full border border-neutral-300 dark:border-neutral-700 hover:border-pink-500"
                    >
                      {circuits.find((c) => c.id === d.trackId)?.name ?? `#${d.trackId}`} ({(d.ecartMoyen * 100).toFixed(1).replace('.', ',')} %)
                    </button>
                  ))}
                </span>
              )}
              {!trackId && devinees.length === 0 && !lectureGroupe && (
                <span className="text-xs text-amber-600 dark:text-amber-400">
                  Épreuve non reconnue (aucun record proche, ou épreuve sans record) : choisis-la dans la liste.
                </span>
              )}
              {incoherentes.length > 0 && (
                <span className="text-xs text-red-500 font-semibold">⚠ Ordre des classes incohérent : {incoherentes.join(', ')}</span>
              )}
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="text-xs text-neutral-500 text-left">
                  <tr>
                    <th className="py-1 pr-2">Capture</th><th className="pr-2">Classe</th><th className="pr-2">Retenu</th>
                    <th className="pr-2">Pilote</th><th className="pr-2">Actuel</th><th className="pr-2">Écart</th>
                    <th className="pr-2">Alertes</th><th className="pr-2">Enreg.</th><th></th>
                  </tr>
                </thead>
                <tbody>
                  {g.map((c, ci) => {
                    const a = analyses.get(c.id)!;
                    const i = retenue(c, a);
                    const ligne = i != null ? a.lignes[i] : null;
                    const ancien = trackId && a.classe ? recordsParCle.get(`${trackId}-${a.classe}`)?.time_ms : undefined;
                    const t = ligne?.tempsMs ?? null;
                    const alertes = c.etat !== 'ok' ? [] : [
                      ...a.alertes,
                      ...(ligne?.signalements.map((s) => s.message) ?? []),
                      ...(t != null ? [alerteAncienRecord(t, ancien)].filter((x): x is string => !!x) : []),
                      ...(a.classe && (classesVues.get(a.classe) ?? 0) > 1 ? ['Classe en double dans le groupe.'] : []),
                      ...(a.classe && incoherentes.includes(a.classe) ? ['Incohérent avec les autres classes.'] : []),
                      ...(c.etat === 'ok' && i == null ? ['Aucun temps retenable : tous écartés.'] : []),
                    ];
                    const nbEcartees = a.lignes.filter((l, k) => l.exclue && (i == null || k < i)).length;
                    const inclureAuto = t != null && (ancien == null || ancien !== t);
                    return (
                      <Fragment key={c.id}>
                        <tr className="border-t border-neutral-200 dark:border-neutral-800 align-top">
                          <td className="py-2 pr-2">
                            <a href={c.url} target="_blank" rel="noreferrer" className="block w-24">
                              {/* eslint-disable-next-line @next/next/no-img-element -- aperçu local (blob:) d'une capture déposée */}
                              <img src={c.url} alt={c.nom} className="w-24 rounded border border-neutral-300 dark:border-neutral-700" />
                            </a>
                          </td>
                          <td className="pr-2">
                            {c.etat === 'ok' ? (
                              <select
                                value={c.classeForcee ?? a.classe ?? ''}
                                onChange={(e) => modifier(c.id, { classeForcee: (e.target.value || null) as ClasseRival | null, choix: null })}
                                className="px-2 py-1 rounded bg-white dark:bg-neutral-950 border border-neutral-300 dark:border-neutral-700 font-bold"
                              >
                                <option value="">?</option>
                                {CLASSES_RIVAUX.map((k) => <option key={k} value={k}>{k} ({PI_MAX[k]})</option>)}
                              </select>
                            ) : <span className="text-neutral-500 text-xs">{c.etat === 'erreur' ? '—' : 'lecture…'}</span>}
                          </td>
                          <td className="pr-2 font-mono font-bold whitespace-nowrap">{t != null ? formatTempsJeu(t) : '—'}</td>
                          <td className="pr-2 text-xs">
                            {ligne ? <>{ligne.rang}. {ligne.pilote}<br /><span className="text-neutral-500">{ligne.voiture}</span></> : '—'}
                            {nbEcartees > 0 && <span className="block text-amber-600 dark:text-amber-400">{nbEcartees} devant écarté(s)</span>}
                          </td>
                          <td className="pr-2 font-mono text-neutral-500 whitespace-nowrap">{ancien ? formatTempsJeu(ancien) : '—'}</td>
                          <td className={`pr-2 font-mono whitespace-nowrap ${t != null && ancien && t < ancien ? 'text-green-500' : 'text-neutral-500'}`}>
                            {t != null && ancien ? ecart(t - ancien) : '—'}
                          </td>
                          <td className="pr-2 text-xs max-w-xs">
                            {c.erreur && <span className="text-red-500">{c.erreur}</span>}
                            {alertes.map((m, k) => <span key={k} className="block text-amber-600 dark:text-amber-400">⚠ {m}</span>)}
                          </td>
                          <td className="pr-2 text-center">
                            <input
                              type="checkbox"
                              disabled={t == null || !trackId}
                              checked={(c.inclure ?? inclureAuto) && t != null && !!trackId}
                              onChange={(e) => modifier(c.id, { inclure: e.target.checked })}
                            />
                          </td>
                          <td className="text-right whitespace-nowrap space-x-1">
                            {c.etat === 'ok' && (
                              <button className={BOUTON_NEUTRE} onClick={() => setDetail(detail === c.id ? null : c.id)}>
                                {detail === c.id ? 'Masquer' : 'Top 11'}
                              </button>
                            )}
                            {ci > 0 && (
                              <button className={BOUTON_NEUTRE} title="Commencer une nouvelle épreuve à partir de cette capture" onClick={() => modifier(c.id, { debutGroupe: true })}>
                                ✂ Nouvelle épreuve
                              </button>
                            )}
                            {ci === 0 && gi > 0 && (
                              <button className={BOUTON_NEUTRE} title="Rattacher à l’épreuve précédente" onClick={() => modifier(c.id, { debutGroupe: false })}>
                                ↑ Fusionner
                              </button>
                            )}
                            <button className={`${BOUTON} bg-red-500/10 border-red-500/30 text-red-400 hover:bg-red-500/20`} onClick={() => retirer(c.id)}>✕</button>
                          </td>
                        </tr>
                        {detail === c.id && (
                          <tr>
                            <td colSpan={9} className="pb-3">
                              <table className="w-full text-xs bg-white dark:bg-neutral-950 rounded-lg">
                                <thead className="text-neutral-500 text-left">
                                  <tr><th className="p-1.5">#</th><th>Pilote</th><th>Voiture</th><th>IP</th><th>Temps</th><th>ABS</th><th>TCS</th><th>ESP</th><th>Boîte</th><th>Signalements</th><th></th></tr>
                                </thead>
                                <tbody>
                                  {a.lignes.map((l, k) => (
                                    <tr key={k} className={`border-t border-neutral-200 dark:border-neutral-800 ${k === i ? 'bg-green-500/10' : l.exclue ? 'opacity-60' : ''}`}>
                                      <td className="p-1.5">{l.rang}</td>
                                      <td>{l.pilote}</td>
                                      <td>{l.voiture}</td>
                                      <td>{l.pi ?? '?'}</td>
                                      <td className="font-mono">{l.tempsMs != null ? formatTempsJeu(l.tempsMs) : '?'}</td>
                                      {[l.abs, l.tcs, l.esp].map((v, j) => <td key={j}>{v == null ? '?' : v ? '◉' : '○'}</td>)}
                                      <td>{l.boite ?? '?'}</td>
                                      <td>{l.signalements.map((s) => (
                                        <span key={s.code} className={`block ${s.gravite === 'exclu' ? 'text-red-500' : 'text-amber-600 dark:text-amber-400'}`}>
                                          {s.gravite === 'exclu' ? '✕' : '⚠'} {s.message}
                                        </span>
                                      ))}</td>
                                      <td className="text-right pr-1.5">
                                        {k !== i && l.tempsMs != null && (
                                          <button className={BOUTON_NEUTRE} onClick={() => modifier(c.id, { choix: k, inclure: null })}>Retenir</button>
                                        )}
                                      </td>
                                    </tr>
                                  ))}
                                </tbody>
                              </table>
                            </td>
                          </tr>
                        )}
                      </Fragment>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        );
      })}

      {captures.length > 0 && (
        <div className="flex items-center justify-end gap-3 sticky bottom-4">
          {lectureEnCours && <span className="text-sm text-neutral-500 animate-pulse">Lecture des captures…</span>}
          <button
            disabled={nbSelection === 0 || enregistrement || lectureEnCours}
            onClick={enregistrer}
            className="px-5 py-2.5 bg-gradient-to-r from-pink-500 to-violet-600 text-white font-bold rounded-xl disabled:opacity-40 shadow-lg"
          >
            {enregistrement ? 'Enregistrement…' : `Enregistrer ${nbSelection} record(s)`}
          </button>
        </div>
      )}
    </div>
  );
}

