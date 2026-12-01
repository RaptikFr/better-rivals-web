// Annonces vers les salons Discord via webhooks (pack social, #10). Chaque
// salon a son webhook, configuré par variable d'environnement (URL collée
// depuis Discord → Paramètres du salon → Intégrations → Webhooks) :
//   - DISCORD_WEBHOOK_URL               → #nouveau-n°1   (nouveau nº1 d'une config)
//   - DISCORD_WEBHOOK_URL_NOUVEAU_TEMPS → #nouveau-temps (1er chrono d'une config)
// Variable absente → envoi no-op silencieux : le site et le relais fonctionnent
// sans Discord configuré.
//
// Déclenché depuis POST /api/times (en tâche après-réponse `after`, jamais dans
// le chemin critique du relais). Un échec d'envoi ne doit jamais faire rater le
// chrono.

import { formatTime } from '@/lib/lap-validation';
import { siteUrl } from '@/lib/site';

// Couleurs de la barre latérale des embeds.
const BR_PINK = 0xec4899; // nouveau nº1
const BR_CYAN = 0x06b6d4; // nouvelle config

export interface ChronoDiscord {
  pseudo:     string;
  trackName:  string;
  carLabel:   string;
  carClass:   string;
  drivetrain: string;
  timeMs:     number;
  /** Chemin relatif vers le classement de la config (commence par « / »). */
  link:       string;
}

// Neutralise le markdown Discord dans une valeur saisie par un joueur (pseudo)
// ou issue du jeu, pour qu'elle ne casse pas la mise en forme de l'embed.
function echapperMarkdown(s: string): string {
  return s.replace(/([\\*_~`|>\[\]()])/g, '\\$1');
}

/**
 * Poste un embed sur le webhook donné. Ne lève jamais : toute erreur (réseau,
 * webhook supprimé, 429…) est avalée.
 */
async function posterEmbed(
  webhookUrl: string | undefined,
  o: ChronoDiscord,
  titre: string,
  description: string,
  color: number,
): Promise<void> {
  if (!webhookUrl) return; // salon non configuré → no-op silencieux

  const payload = {
    // username/avatar laissés à la config du webhook côté Discord.
    // Aucune mention ne doit pinger (un pseudo « @everyone » resterait inerte).
    allowed_mentions: { parse: [] },
    embeds: [{
      title:       titre,
      description,
      url:         `${siteUrl}${o.link}`,
      color,
      fields: [
        { name: 'Voiture',         value: echapperMarkdown(o.carLabel),       inline: false },
        { name: 'Classe / Trans.', value: `${o.carClass} / ${o.drivetrain}`, inline: true  },
        { name: 'Temps',           value: formatTime(o.timeMs),              inline: true  },
      ],
      footer: { text: 'Better Rivals' },
      timestamp: new Date().toISOString(),
    }],
  };

  try {
    await fetch(webhookUrl, {
      method:  'POST',
      headers: { 'Content-Type': 'application/json' },
      body:    JSON.stringify(payload),
    });
  } catch {
    // L'échec d'envoi Discord ne doit pas remonter : best-effort uniquement.
  }
}

/** Annonce un nouveau nº1 sur une config exacte (salon #nouveau-n°1). */
export async function annoncerNouveauLeaderDiscord(o: ChronoDiscord): Promise<void> {
  await posterEmbed(
    process.env.DISCORD_WEBHOOK_URL,
    o,
    '🏆 Nouveau record !',
    `**${echapperMarkdown(o.pseudo)}** prend la tête sur **${echapperMarkdown(o.trackName)}**`,
    BR_PINK,
  );
}

/**
 * Annonce le tout premier chrono d'une config (circuit + voiture + classe +
 * transmission) jamais enregistrée sur le site (salon #nouveau-temps). Les
 * chronos suivants sur cette config passent par `annoncerNouveauLeaderDiscord`
 * quand ils prennent la tête.
 */
export async function annoncerNouvelleConfigDiscord(o: ChronoDiscord): Promise<void> {
  await posterEmbed(
    process.env.DISCORD_WEBHOOK_URL_NOUVEAU_TEMPS,
    o,
    '🆕 Nouvelle config !',
    `**${echapperMarkdown(o.pseudo)}** ouvre une nouvelle config sur **${echapperMarkdown(o.trackName)}**`,
    BR_CYAN,
  );
}
