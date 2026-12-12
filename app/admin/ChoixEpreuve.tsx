"use client";

import { useMemo, useRef, useState } from 'react';
import { filtrerEpreuves, type EpreuveChoix } from '@/lib/rechercheEpreuve';

/*
 * Choix d'une épreuve par saisie : on tape une partie du nom (accents, casse
 * et apostrophes ignorés, mots dans n'importe quel ordre), flèches + Entrée
 * ou clic pour choisir. Remplace un <select> de ~100 épreuves.
 */

export default function ChoixEpreuve({
  epreuves, valeur, onChange, aChoisir,
}: {
  epreuves: EpreuveChoix[];
  valeur: number | undefined;
  onChange: (id: number) => void;
  /** Bordure d'avertissement (aucune épreuve choisie). */
  aChoisir?: boolean;
}) {
  const [ouvert, setOuvert] = useState(false);
  const [recherche, setRecherche] = useState('');
  const [actif, setActif] = useState(0);
  const liste = useRef<HTMLUListElement>(null);
  const choisie = epreuves.find((e) => e.id === valeur);

  const resultats = useMemo(() => {
    const triees = [...epreuves].sort((a, b) =>
      a.type.localeCompare(b.type, 'fr') || Number(b.is_official) - Number(a.is_official) || a.name.localeCompare(b.name, 'fr'));
    return filtrerEpreuves(triees, recherche);
  }, [epreuves, recherche]);

  function choisir(e: EpreuveChoix) {
    onChange(e.id);
    setOuvert(false);
    setRecherche('');
  }

  function deplacer(delta: number) {
    const n = Math.max(0, Math.min(resultats.length - 1, actif + delta));
    setActif(n);
    liste.current?.children[n]?.scrollIntoView({ block: 'nearest' });
  }

  return (
    <div className="relative w-80 max-w-full">
      <input
        type="text"
        value={ouvert ? recherche : (choisie?.name ?? '')}
        placeholder={choisie?.name ?? 'Taper le nom de l’épreuve…'}
        onFocus={(e) => { setOuvert(true); setRecherche(''); setActif(0); e.target.select(); }}
        onBlur={() => setOuvert(false)}
        onChange={(e) => { setRecherche(e.target.value); setActif(0); setOuvert(true); }}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown') { e.preventDefault(); deplacer(1); }
          else if (e.key === 'ArrowUp') { e.preventDefault(); deplacer(-1); }
          else if (e.key === 'Enter' && resultats[actif]) { e.preventDefault(); choisir(resultats[actif]); e.currentTarget.blur(); }
          else if (e.key === 'Escape') { e.currentTarget.blur(); }
        }}
        className={`w-full px-3 py-2 rounded-lg text-sm bg-white dark:bg-neutral-950 border ${
          aChoisir ? 'border-amber-500' : 'border-neutral-300 dark:border-neutral-700'} focus:outline-none focus:border-pink-500`}
      />
      {ouvert && (
        <ul
          ref={liste}
          className="absolute z-20 mt-1 w-full max-h-80 overflow-y-auto rounded-lg border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-neutral-950 shadow-lg text-sm"
        >
          {resultats.length === 0 && <li className="px-3 py-2 text-neutral-500">Aucune épreuve ne correspond.</li>}
          {resultats.map((e, k) => (
            <li
              key={e.id}
              // mousedown (pas click) : passe avant le blur du champ, qui fermerait la liste.
              onMouseDown={(ev) => { ev.preventDefault(); choisir(e); (document.activeElement as HTMLElement | null)?.blur(); }}
              onMouseEnter={() => setActif(k)}
              className={`px-3 py-1.5 cursor-pointer flex justify-between gap-2 ${k === actif ? 'bg-pink-500/15' : ''} ${e.id === valeur ? 'font-semibold' : ''}`}
            >
              <span>{e.name}{e.is_official ? '' : ' (communauté)'}</span>
              <span className="text-xs text-neutral-500 shrink-0">{e.type}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
