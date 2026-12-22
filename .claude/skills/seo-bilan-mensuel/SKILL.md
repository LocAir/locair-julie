# seo-bilan-mensuel

Bilan SEO mensuel de locair.fr : positions des mots-clés cibles, trafic organique, backlinks. Lance automatiquement les rapports Semrush dans l'ordre et formate les résultats pour le journal de l'espace ops.

## Déclencheurs

- "bilan SEO", "bilan du mois", "où on en est en SEO"
- "check les positions", "rapport Semrush"
- `/seo-bilan`
- Le 1er de chaque mois

---

## Étape 1 — Domain Overview

Lancer la découverte des rapports disponibles, puis le rapport domain_overview sur locair.fr :

```
Semrush discovery : domain_overview
→ get_report_schema("domain_overview")  
→ execute_report("domain_overview", {target: "locair.fr", database: "fr"})
```

**Chiffres à noter :**
- Organic Keywords (total)
- Organic Traffic (estimation mensuelle)
- Authority Score
- Paid Keywords (si > 0 : quelqu'un fait des Ads sur nos mots-clés)

---

## Étape 2 — Positions des 8 mots-clés cibles

```
Semrush discovery : organic_research
→ get_report_schema("organic_positions")
→ execute_report("organic_positions", {target: "locair.fr", database: "fr", display_limit: 50})
```

Chercher dans les résultats ces 8 mots-clés et noter leur position :

| Mot-clé | Position ce mois | Position mois dernier | Évolution |
|---|---|---|---|
| rafraîchisseur d air | | | |
| rafraichisseur d air | | | |
| location climatiseur mobile | | | |
| climatiseur mobile pas cher | | | |
| location clim | | | |
| climatisation split mobile | | | |
| aircon paris | | | |
| location rafraîchisseur d'air | | | |

Si un mot-clé n'apparaît pas dans les 50 premiers résultats : noter "non classé".

---

## Étape 3 — Backlinks

```
Semrush discovery : backlinks_research
→ get_report_schema("backlinks_overview")
→ execute_report("backlinks_overview", {target: "locair.fr", target_type: "root_domain"})
```

**Chiffres à noter :**
- Referring Domains (domaines uniques)
- Total Backlinks
- New Backlinks ce mois (si disponible)
- Lost Backlinks ce mois (si disponible)

---

## Étape 4 — Nouveaux mots-clés gagnés

```
execute_report("organic_positions", {
  target: "locair.fr", 
  database: "fr",
  display_limit: 100,
  display_sort: "po_asc"
})
```

Regarder les positions 1 à 20 : y a-t-il des nouveaux mots-clés qui n'étaient pas là le mois dernier ? Les noter.

---

## Étape 5 — Formater le rapport

Produire un résumé structuré de ce format :

```
BILAN SEO — [Mois YYYY]
========================
Keywords total : [X] (était [Y] le mois dernier, +/- [Z])
Trafic organique estimé : [X] visites/mois
Referring Domains : [X]

MOTS-CLÉS CIBLES :
✓ rafraîchisseur d air : pos [X]
✓ location climatiseur mobile : pos [X]
✓ location clim : pos [X]
... (les 8)

NOUVEAUX DANS LE TOP 20 : [liste ou "aucun"]

BACKLINKS : [X] domaines (+[Y] ce mois)

ACTION DU MOIS : [1 ligne : qu'est-ce qu'on fait suite à ce bilan]
```

---

## Étape 6 — Mettre à jour le journal de l'espace ops

Ouvrir le doc Loc'Air Ops SEO (https://claude.ai/artifact/7nhBw4n8ZuQLfvN3n8uEst) et ajouter une ligne dans la table du Journal (section 8) :

```
| [Date] | Bilan SEO [mois] | [résumé 1 ligne] | [chiffres clés] |
```

---

## Étape 7 — Recommandation d'action

Selon les résultats, identifier l'action prioritaire du mois suivant :

- **Si un mot-clé cible est passé top 10** : féliciter, surveiller la position 1-3
- **Si aucun mot-clé cible ne bouge depuis 2 mois** : vérifier que la page est bien indexée (`site:locair.fr/[url]` sur Google)
- **Si backlinks stagnent** : relancer les soumissions annuaires (plan backlinks, section 4 du doc ops)
- **Si trafic monte mais leads ne montent pas** : optimiser les CTA sur les pages qui rankent
- **Si trafic monte** : vérifier le remplissage stock admin pour anticiper la demande
