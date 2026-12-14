"use client";

import { useState } from 'react';
import ComboRecherche from '@/components/ComboRecherche';
import { DRIVETRAIN_FILTER_COLORS } from '@/components/DrivetrainBadge';
import {
  ajusterFiltre, optionsFiltre, rechercherLibelles,
  type ConfigFiltrable, type FiltreConfig,
} from '@/lib/filtreConfigs';

const PASTILLE_INACTIVE = 'bg-white dark:bg-neutral-950 border-neutral-300 dark:border-neutral-700 text-neutral-600 dark:text-neutral-400 hover:border-neutral-500';

/**
 * Sélecteur de config des onglets Coach et Copilote, sur le modèle des filtres
 * de /classements : circuit > classe > transmission > voiture. Chaque niveau ne
 * propose que ce qui existe dans tes configs sous les niveaux au-dessus.
 */
export function SelecteurConfig({ configs, filtre, onChange }: {
  configs:  ConfigFiltrable[];
  filtre:   FiltreConfig;
  onChange: (f: FiltreConfig) => void;
}) {
  const [rechCircuit, setRechCircuit] = useState('');
  const [rechVoiture, setRechVoiture] = useState('');
  const options = optionsFiltre(configs, filtre);
  const changer = (partiel: Partial<FiltreConfig>) => onChange(ajusterFiltre(configs, { ...filtre, ...partiel }));

  const circuitChoisi = options.circuits.find(c => c.id === filtre.trackId) ?? null;
  const voitureChoisie = options.voitures.find(v => v.ordinal === filtre.carOrdinal) ?? null;

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col md:flex-row gap-4">
        <ComboRecherche
          label="Circuit :"
          placeholder="Tous les circuits"
          className="flex-1"
          selection={circuitChoisi ? { cle: circuitChoisi.id, libelle: circuitChoisi.nom } : null}
          recherche={rechCircuit}
          onRecherche={t => { setRechCircuit(t); if (filtre.trackId !== null) changer({ trackId: null }); }}
          options={rechercherLibelles(options.circuits, c => c.nom, rechCircuit).map(c => ({ cle: c.id, libelle: c.nom }))}
          onChoisir={id => { changer({ trackId: id }); setRechCircuit(''); }}
          onEffacer={() => { changer({ trackId: null }); setRechCircuit(''); }}
          libelleEffacer="Effacer le filtre circuit"
        />

        <div className="flex flex-col">
          <label className="text-sm text-neutral-600 dark:text-neutral-400 font-bold mb-1">Classe :</label>
          <select
            className="bg-white dark:bg-neutral-950 border border-neutral-300 dark:border-neutral-700 text-neutral-900 dark:text-white p-2 rounded-lg focus:outline-none focus:border-pink-500 text-sm"
            value={filtre.carClass ?? ''}
            onChange={e => changer({ carClass: e.target.value || null })}
          >
            <option value="">Toutes</option>
            {options.classes.map(c => <option key={c} value={c}>{c}</option>)}
          </select>
        </div>
      </div>

      <div className="flex flex-col">
        <label className="text-sm text-neutral-600 dark:text-neutral-400 font-bold mb-2">Transmission :</label>
        <div className="flex flex-wrap gap-2">
          {[null, ...options.transmissions].map(dt => {
            const actif = filtre.drivetrain === dt;
            const cle = (dt ?? 'Tous') as keyof typeof DRIVETRAIN_FILTER_COLORS;
            return (
              <button
                key={cle}
                onClick={() => changer({ drivetrain: dt })}
                className={`px-4 py-1.5 rounded-full border text-sm font-bold transition-all ${
                  actif ? (DRIVETRAIN_FILTER_COLORS[cle] ?? DRIVETRAIN_FILTER_COLORS.Tous) : PASTILLE_INACTIVE
                }`}
              >
                {dt ?? 'Tous'}
              </button>
            );
          })}
        </div>
      </div>

      <ComboRecherche
        label="Voiture :"
        placeholder="Toutes les voitures (tape pour chercher ou ouvre la liste)"
        selection={voitureChoisie ? { cle: voitureChoisie.ordinal, libelle: voitureChoisie.nom } : null}
        recherche={rechVoiture}
        onRecherche={t => { setRechVoiture(t); if (filtre.carOrdinal !== null) changer({ carOrdinal: null }); }}
        options={rechercherLibelles(options.voitures, v => v.nom, rechVoiture).map(v => ({ cle: v.ordinal, libelle: v.nom }))}
        onChoisir={o => { changer({ carOrdinal: o }); setRechVoiture(''); }}
        onEffacer={() => { changer({ carOrdinal: null }); setRechVoiture(''); }}
        libelleEffacer="Effacer le filtre voiture"
      />
    </div>
  );
}
