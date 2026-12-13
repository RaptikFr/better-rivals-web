# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

@AGENTS.md

## Autorisations Git

Tu es autorisé à créer des commits Git sur ce projet avec un message décrivant les modifications. Regroupe les changements d'une même session en un seul commit cohérent, sauf si les modifications sont clairement indépendantes.

Tu es également autorisé à pousser vers GitHub (git push) après chaque commit, sans demander confirmation.

---

## Commandes

```bash
npm run dev        # serveur de développement (Next.js)
npm run build      # build de production
npm run lint       # ESLint (cible : 0 warning — règle react-hooks/set-state-in-effect = disable ciblé justifié)
npm run typecheck  # tsc --noEmit
npm run test       # vitest run (tests unitaires dans lib/)
```

---

## Architecture

### Vue d'ensemble

**Better Rivals FH6** est une plateforme de classements alternatifs pour Forza Horizon 6 (égalité à voiture identique). Stack : Next.js 16.2 App Router · React 19 · TypeScript · Tailwind CSS v4 · Supabase (Postgres + auth + RLS) · Vitest · Vercel.

Régions : Supabase en **eu-west-1** (Irlande), fonctions Vercel en **dub1** (`vercel.json` → `regions`) pour que chaque requête base reste locale — ne pas retirer. Un nouveau chrono invalide les caches (`lib/cacheTags.ts` : tag `chronos` sur les `unstable_cache` dépendant de `lap_times` + `revalidatePath` des pages ISR). Les routes appelées par le relais renvoient un en-tête `Server-Timing` (`lib/serverTiming.ts`).

Le flux central est : **Relais Python (UDP Forza → HTTP)** → `/api/times` → `lap_times` → triggers notifs + classements. Le relais poste aussi les traces (télémétrie) et les diagnostics de réglage.

### Structure des pages (`app/`)

Pattern systématique : **page.tsx async server component** (metadata, prefetch) + **un Client component** (`*Client.tsx`) pour l'interactivité. Les pages publiques (classements, voitures, circuits) sont rendues côté serveur avec `supabaseAdmin` ; les pages personnelles (profil, duels, objectifs) chargent côté client via les API routes.

Pages notables : `/profil` (onglets : Récents, Tous, Suivi, Classements, Rivaux, Garage, Stats, Coach, Copilote, Moteur — les trois derniers requièrent opt-in `coachReport`), `/classements`, `/joueurs/[pseudo]`, `/voitures/[slug]`, `/circuits/[slug]` (carte + bloc 📈 progression des records ; `?config=<clé>&rival=<player_id>#carte` présélectionne la config et le rival du replay — lien 🎬 Replay de la page joueur), `/notifications` (historique complet, la cloche n'en montre que 30).

### Base de données Supabase

**Tables centrales :**

| Table | Rôle |
|---|---|
| `lap_times` | Cœur : un chrono par (player, track, car_ordinal, car_class, drivetrain). Contient `sectors_ms[]` et `vmax_kmh` (vitesse max du tour record, envoyée par le relais ≥ v1.3.0 ; repli depuis la trace). La vitesse moyenne n'est pas stockée : longueur / temps (`lib/vitesse.ts`). |
| `lap_traces` | Trace sparse d'un tour (JSON : d/t/v/thr/brk/str/temps pneus optionnels). Relation 1:1 avec lap_times. |
| `best_sectors` | Meilleur secteur par index pour une config (tous joueurs) — construit le « tour optimal ». |
| `coach_reglage_reports` | Diagnostics compacts de réglage postés par le relais (survirage, amortisseurs…). |
| `torque_curves` | Courbe couple/puissance/régime d'un build (`points` JSONB, ~1 pt/100 tr/min), une par (player, car_ordinal, share_code). Capturée en jeu par le relais (Banc moteur, ≥ v3.8.2 : pull roll-on uniquement) → onglet 📈 Moteur. Upsert : dernière capture gagne. |
| `players` | Compte utilisateur + préférences JSON cross-device. |
| `duels` | Défi challenger vs opponent sur une config, avec deadline. |
| `objectifs` | Objectif personnel : battre le PB d'un autre joueur sur une config. |

**RLS :** `lap_times`, `players` = lecture publique. `lap_traces`, `duels`, `objectifs`, `coach_reglage_reports`, `torque_curves` = fermés (service role only via API routes avec vérif JWT Bearer).

### API routes (`app/api/`)

Points d'entrée du relais Python et du frontend :

- **`/api/times`** — POST nouveau chrono (validation, notifs, insertion ; `vmax_kmh` facultatif, jamais bloquant) ; GET meilleurs temps d'un circuit (RPC).
- **`/api/traces`** — POST trace d'un tour (recalcule `sectors_ms` + alimente `best_sectors`) ; GET trace de référence (delta live).
- **`/api/coach`** — GET rapport coach pilotage par secteur + clé `virages` (vue par virage vs le meilleur tour tracé d'un autre pilote sur la config ; null sans tracé) (Bearer JWT requis).
- **`/api/virages`** — GET public : virages d'une épreuve en fractions du tour (+ zone freinage → sortie), lus par le coach par virage du relais.
- **`/api/coach-reports`** — POST/GET/DELETE diagnostics de réglage du relais.
- **`/api/torque-curves`** — POST courbe moteur d'un build (upsert sur `player_id,car_ordinal,share_code`, points validés + pics recalculés) ; GET courbes du joueur + libellé voiture. Bearer JWT.
- **`/api/duels`**, **`/api/objectifs`** — CRUD social.
- **`/api/cron/weekly-recap`** — Job hebdomadaire (cron Vercel, `CRON_SECRET`).

### Libs métier (`lib/`)

- **`lap-validation.ts`** — Logique pure de validation (temps plausibles vs longueur circuit, validation trace JSON, reconstruction des secteurs depuis la trace). **Couvert par tests.**
- **`coachPilotage.ts`** — Analyse post-tour : `analyserPilotage(trace, sectorsMs, bestMs)` découpe la trace en secteurs égaux en distance, calcule apex/freinage/roue libre/réaccélération et produit des conseils. `analyseThermique(trace)` pour l'équilibre AV/AR. **Couvert par tests.**
- **`coachVirages.ts`** — Coach par virage : `viragesDuTour` (virages du tracé → fractions du tour, zones sans chevauchement : ≤ 200 m d'approche, ≤ 100 m après la sortie) et `analyserVirages` (temps dans la zone, vitesses entrée/corde/sortie, freinage et plein gaz en mètres géométriques, conseils vs une trace de référence). Fractions obligatoires : le `d` de la télémétrie sous-compte ~15 %. Port Python à l'identique dans le relais (`virages.py`). **Couvert par tests.**
- **`*Rankings.ts`** (`carRankings`, `circuitRankings`, `playerRankings`) — Calculs de classements avec `unstable_cache` Next.js pour les pages serveur.
- **`best-sectors.ts`** — Enregistrement du meilleur secteur par index/config après chaque trace.
- **`notifRecords.ts`** — Décision « cible réellement dépassée » des notifications de `/api/times` (records battus, rivaux suivis). **Couvert par tests.**
- **`leaders.ts`** — Rejeu chronologique des records (`computeLeaderChanges`, `progressionRecords`). **Couvert par tests.**
- **`siteStats.ts`** — Chiffres clés du site (RPC `stats_globales`, repli JS) pour `/stats` et l'accueil.
- **`recordsMondiaux.ts`** + **`recordsCapture.ts`** — Records de référence (`world_records`, anti-triche de `/api/times` : rejet à −1,5 %). Onglet 🏆 de `/admin` : captures de l'écran « Changer de rival » lues dans le navigateur (Tesseract ; tableau repéré par ses bandes jaunes, colonnes en fractions de largeur, ABS/TCS/ESP lus aux pixels), top 11 analysé (IP max par classe D 400…R 998 à 5 points près — sauf en course de drag, où seule la classe compte —, trois aides et boîte A écartées ; alertes : temps détaché à voiture identique, voiture seule de son modèle), upsert via `/api/admin/world-records`. Tout record remplacé ou supprimé est archivé par trigger dans `world_records_history` (fermée, service role). Bouton ⬇ Exporter en Excel (sauvegarde : tableau épreuve × classe, détail en ms, historique) via `lib/xlsx.ts` (xlsx minimal sans dépendance, zip stocké). **Couverts par tests.** Tesseract est servi par le site (`public/tesseract/`, copié par `scripts/copier-tesseract.mjs` en predev/prebuild, gitignoré) via `lib/tesseractWorker.ts` — la CSP interdit le worker blob: et le CDN par défaut.
- **`recordsJeu.ts`** — Records mondiaux du jeu affichés au public (repère « top mondial », toutes voitures) : bloc 🌍 et écart par config sur `/circuits/[slug]`, clé `world_records` (`{classe: ms}`) de GET `/api/times` lue par l'overlay du relais (≥ v1.3.2). Ces temps sont publics en jeu : les afficher ne fragilise pas l'anti-triche.
- **`html.ts`** — `echapperHtml` : obligatoire pour toute valeur joueur (pseudo, nom de voiture, circuit) insérée dans un e-mail.
- **`preferences.ts`** — Type `Preferences` (skins, densité, format temps/date, contraste, coachReport…) synchronisé entre localStorage et `players.preferences`.

### Hooks (`hooks/`)

- **`useAuth`** — Session Supabase. Optimisé : `onAuthStateChange` ne met à jour l'état que si `user.id` change réellement (sinon Supabase ré-émet à chaque retour de focus d'onglet, ce qui relancerait tous les effets dépendants).
- **`usePlayer`** — Profil du joueur courant (compose `useAuth` + fetch DB).
- **`usePreferences`** — Contexte React des préférences. Applique des classes CSS sur `<html>` (`skin-*`, `density-*`, `accent-*`, etc.). Source de vérité pour l'affichage des temps (`formatTime`).

### Télémétrie

Le relais Python capture l'UDP Forza et poste :
1. Le chrono (`/api/times`) — déclenche classements + notifs + détection objectifs atteints.
2. La trace du tour (`/api/traces`) — débloque coach pilotage, delta live, tour optimal.
3. Les diagnostics de réglage (`/api/coach-reports`) — agrégés par config dans l'onglet Copilote.
4. La courbe moteur (`/api/torque-curves`) — capture optionnelle via le **Banc moteur** (`BancMoteurWindow`, bouton dans l'écran de sélection, aucun circuit requis ; rapport visé en keyring). Méthode = pull *roll-on* : ralentir à ~40 km/h dans un rapport long (4e+), puis plein gaz sans changer jusqu'au rupteur — rapport long = pas de patinage + régime qui part du bas. `TorqueCurveRecorder` échantillonne `engine_rpm@16`/`torque_nm@264`/`power_w@260` pendant la bosse à rapport constant (fin dès qu'une condition tombe), sous-échantillonne à ~100 tr/min, et **rejette les captures partielles** (pic de couple dans les 2 premières tranches + bas du balayage > 45 % du rupteur → on n'a jamais vu le pic). `CourbePopup` demande le code de partage Forza. Affichée dans l'onglet 📈 Moteur (opt-in `coachReport`). La capture « pendant la session » a été retirée en v3.8.2 (en course le régime ne redescend jamais → seul le haut de la courbe était balayé). Offsets moteur validés hors-ligne via `debug_moteur.py` (OneDrive/Relais).

Les secteurs sont des **tranches égales en distance** (N = max(5, min(20, round(km/1.5)))), pas les checkpoints Forza. Chaque `SectorCoaching` expose `startM`/`endM` en mètres depuis le départ pour localiser les conseils.

### Machine et dossier du relais

Le projet est édité depuis une seule machine (`PC-DE-RAPTIK`, `gh` disponible, tests en jeu possibles).

Le relais Python vit dans `D:\Better Rivals Relais` (hors OneDrive depuis déc. 2026 ; dépôt git privé `RaptikFr/better-rivals-relais`), déclaré en `additionalDirectories` dans `.claude/settings.local.json`. Point d'entrée `relais_gui_vXYZ.py` (renommé à chaque version : jamais de doublon, l'ancien `.exe` est supprimé), découpé en modules : `chrono.py` (temps de fin aligné sur le jeu), `recorders.py`, `secteurs.py`, `circuit_match.py` (auto-détection du circuit, élagage exact testé), `verif_epreuve.py` (contrôle de l'épreuve avant envoi : tracé reconnu / longueur → popup et bascule), `rival.py` (≥ v1.1.3 : trois rivaux de l'overlay — choisi / meilleur de la config / meilleur classe+transmission —, calculés depuis GET `/api/times?track_id`), `options.py` + `gui_options_window.py` (≥ v1.2.0 : bouton ⚙ de l'overlay — transparence, disposition verticale/horizontale avec bascule à chaud, largeur, premier plan ; `%APPDATA%\BetterRivals\options.json`, où vit aussi la file `chronos_en_attente.json`), `placement.py` (fenêtres sur le bon écran, multi-écran), `apercu_overlay.py` (overlay avec fausses données, sans Forza ni réseau — outil de dev, hors exe), `api_client.py`, `gui_*.py`… **Le projet = site + relais** : pour toute question ou modification touchant un contrat entre les deux (`/api/times`, `/api/traces`, `/api/coach-reports`, `/api/torque-curves`, format des traces, auth Bearer), regarder et maintenir les deux côtés.

Python du relais : venv `C:\Users\night\.venvs\relais` (Python 3.12, `requirements.txt`) — `…\Scripts\python -m pytest -q tests`, build `…\Scripts\pyinstaller BetterRivals.spec`. Python n'est pas dans le PATH : toujours passer par ce venv. Analyse des captures `.bin` (format `<u16 len><paquet 324 o>`) : Node ou le venv.

Chrono de fin (relais ≥ v1.1.0) : FH6 arrête le chrono à l'image du franchissement, sans interpolation, et l'écran de résultats **tronque** les ms. Temps = dernier paquet vivant + durée réelle de l'image (la cadence UDP = FPS du jeu, pas 60 Hz) + biais d'arrivée 0,4 ms (l'image de fin est un peu plus longue ; plafond 0,44 ms imposé par les tests à 60 i/s), le tout dans `chrono.py` (sprint et tour final circuit). Ne jamais réintroduire de constante 16 ms ni d'arrondi. Toute retouche se valide contre `tests/test_chrono.py` (vrais temps relevés en jeu).

**Versions du relais** : chaque version = une release GitHub de `better-rivals-web` (exe attaché, `--latest`) + lien de `app/telecharger/page.tsx`. **Tag de release préfixé `relais-`** (`gh release create relais-v1.4.0 … --title "Relais v1.4.0 — …"`, à partir de la v1.3.2) : les tags `v1.0.0`…`v3.8.5` de l'ancienne numérotation existent encore dans ce dépôt ; réutiliser l'un d'eux rattache la release à un vieux commit sans le workflow d'annonce (GitHub lit le workflow dans le commit du tag), voire échoue si l'ancienne release existe encore. Les liens de téléchargement (`releases/latest/download/<exe>`) et l'annonce Discord (titre de la release) ne dépendent pas du nom du tag. Une release publiée est annoncée sur Discord par `.github/workflows/annonce-relais.yml` (notes de release → embed, script `.github/scripts/annonce_relais.py`, secret `DISCORD_WEBHOOK_URL_RELAIS` ; absent = no-op). L'utilisateur valide chaque version avant mise en ligne.

### Conventions notables

- **Format temps** : contrôlé par `usePreferences().formatTime(ms)` — ne jamais formater directement avec `formatTime` de `components/formatTime.ts` dans un client component qui utilise les préférences.
- **Accès Supabase** : `supabase` (anon, client) dans les composants client ; `supabaseAdmin` (service role) uniquement dans `app/api/` et les server components.
- **Lint zéro warning** : les `eslint-disable` sont autorisés uniquement sous forme ciblée et justifiée (pattern `// eslint-disable-next-line react-hooks/set-state-in-effect -- raison`).