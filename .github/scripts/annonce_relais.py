"""Notes d'une release GitHub du relais → payload d'embed Discord.

Usage : python3 annonce_relais.py release.json > payload.json
(appelé par .github/workflows/annonce-relais.yml)
"""

import json
import re
import sys

SITE = "https://better-rivals-fh6.org"
ROSE = 0xEC4899          # même rose que les annonces de nouveau nº1
LIMITE = 3800            # description d'embed : 4096 caractères max


def construire(release: dict) -> dict:
    corps = (release.get("body") or "").replace("\r", "")
    # Section « Installation » retirée : le lien de téléchargement est en bas.
    corps = re.split(r"\n#{1,3} Installation\b", corps)[0]
    # Titre principal (« ## Relais vX — … ») retiré : il devient le titre de l'embed.
    corps = re.sub(r"^## [^\n]*\n+", "", corps.lstrip())
    # Sous-titres Markdown → gras (rendu sûr dans un embed).
    corps = re.sub(r"(?m)^#{1,3} (.+)$", r"**\1**", corps).strip()
    if len(corps) > LIMITE:
        corps = corps[:LIMITE].rstrip() + "…"
    titre = release.get("name") or f"Nouvelle version du Relais : {release.get('tag_name', '')}"
    return {
        # Chaque nouvelle version notifie tout le serveur. Seul @everyone est
        # autorisé : les notes (écrites par nous) ne peuvent pinger personne d'autre.
        "content": "@everyone",
        "allowed_mentions": {"parse": ["everyone"]},
        "embeds": [{
            "title": f"🚀 {titre}"[:256],
            "url": f"{SITE}/telecharger",
            "description": f"{corps}\n\n**[⬇️ Télécharger le Relais]({SITE}/telecharger)**",
            "color": ROSE,
            "footer": {"text": "Better Rivals"},
        }],
    }


if __name__ == "__main__":
    with open(sys.argv[1], encoding="utf-8") as f:
        print(json.dumps(construire(json.load(f))))
