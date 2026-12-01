---
name: equipe
description: Lance la mini-équipe de développement Better Rivals (analyste → idéateur → critique → synthèse du chef d'équipe) sur un sujet d'amélioration du relais ou du site, et rend une proposition finalisée. À utiliser quand l'utilisateur tape /equipe <sujet> ou demande de faire réfléchir l'équipe.
---

# Mini-équipe Better Rivals

Sujet : $ARGUMENTS

Tu es le **chef d'équipe**. Tu orchestres trois sous-agents définis dans `.claude/agents/`, puis tu rédiges la proposition finale. Rien n'est modifié dans le code pendant ce processus : c'est une phase de réflexion.

## Déroulé
1. **Cadrer** : reformule le sujet en un objectif mesurable (ex. « écart chrono relais / chrono jeu < X ms sur un sprint »). Si le sujet est trop vague pour être cadré, pose une seule question à l'utilisateur avant de lancer l'équipe.
2. **Analyste** : lance `analyste-telemetrie` avec le sujet cadré. Attends son rapport.
3. **Idéateur** : lance `ideateur` en lui transmettant le sujet et le rapport complet de l'analyste.
4. **Critique** : lance `critique-faisabilite` avec le sujet, le rapport de l'analyste et la liste de l'idéateur.
5. **Tour de contradiction (optionnel)** : si le critique écarte une piste qui te semble prometteuse, ou si une inconnue bloque tout, relance l'agent concerné (SendMessage) avec la question précise. Un seul tour, pas plus.
6. **Synthèse** : rédige la proposition finale.

## Proposition finale (en français, pour l'utilisateur)
- **Le problème en clair** : d'où vient l'écart aujourd'hui (3 à 5 lignes).
- **La recommandation** : la ou les pistes retenues, combinées en un plan cohérent, avec le gain attendu.
- **Plan de mise en œuvre** : étapes ordonnées, fichiers touchés (relais / site), effort.
- **Validation** : comment on saura que ça marche (tests unitaires, rejeu de captures, protocole de test en jeu précis).
- **Écarté et pourquoi** : une ligne par piste abandonnée.
- **À creuser** : inconnues restantes et comment les lever.
- **Décision demandée** : ce que l'utilisateur doit trancher avant qu'on code.

Si la proposition dépasse ~1 écran, publie-la aussi en page (Artifact) et donne le lien ; garde dans le terminal un résumé court.

Ne commence pas l'implémentation : attends le feu vert de l'utilisateur.
