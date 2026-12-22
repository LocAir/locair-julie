# maj-prix

Mettre à jour un prix Loc'Air dans tous les fichiers concernés en une seule passe. La source de vérité est `api/_lib/pricing.js` — tout le reste doit correspondre exactement.

## Déclencheurs

- "le prix de [produit] passe à [X] €"
- "changer le prix", "mettre à jour le tarif"
- "modifier le barème"
- `/maj-prix`

---

## Règle absolue

**Ne jamais inventer un prix.** Si un prix n'est pas écrit dans `api/_lib/pricing.js` ou dans CLAUDE.md, il ne va nulle part. Un prix faux en ligne = client trompé = litige.

---

## Étape 1 — Lire la source de vérité

```bash
cat api/_lib/pricing.js
```

Identifier exactement quel chiffre change, dans quelle variable/fonction. Noter la valeur ancienne et la valeur nouvelle.

---

## Étape 2 — Chercher toutes les occurrences de ce prix dans le dépôt

```bash
grep -rn "[ANCIEN_PRIX]" --include="*.html" --include="*.js" .
```

Lister chaque fichier et ligne qui contient ce chiffre. Ne rien oublier : un prix oublié dans une page = incohérence visible par le client.

---

## Étape 3 — Modifier dans l'ordre

### A. Source de vérité (toujours en premier)
- `api/_lib/pricing.js`

### B. Julie et connaissance métier
- `api/_lib/julieKnowledge.js` (si le produit est mentionné)

### C. Pages produit et landing pages
- `index.html` (tuiles de la page d'accueil)
- `reserver.html` (tunnel de réservation)
- `click-and-collect.html`
- `portasplit.html`
- `location-rafraichisseur.html`
- `location-deshumidificateur.html`
- `nettoyage-climatiseur.html`

### D. Pages villes (si le prix est mentionné)
- `location-climatiseur-nice.html`
- `location-climatiseur-cannes.html`
- `location-climatiseur-antibes.html`
- `location-climatiseur-paris.html`

### E. Admin (commandes par téléphone)
- `admin/index.html` (fonction `nrCalcTotal` et affichages)

### F. Emails clients
- `api/_lib/emailTemplates.js`

---

## Étape 4 — Vérification finale

Après toutes les modifications, relancer la recherche pour confirmer qu'il ne reste aucune occurrence de l'ancien prix :

```bash
grep -rn "[ANCIEN_PRIX]" --include="*.html" --include="*.js" .
```

Si des résultats apparaissent : les traiter avant de passer à la suite.

---

## Étape 5 — Mettre à jour l'espace ops

Si le prix modifié est dans le tableau de l'offre B2B ou dans les exemples du doc "Loc'Air — Ops SEO & Référencement 2027" (https://claude.ai/artifact/7nhBw4n8ZuQLfvN3n8uEst), le corriger.

---

## Étape 6 — Commit et déploiement

Utiliser le skill `deploy-locair`.

Message de commit : `Mettre à jour le prix [produit] : [ancienne valeur] → [nouvelle valeur] €`

---

## Tableau de référence — où vit chaque prix

| Produit | Pages HTML | Logique serveur |
|---|---|---|
| Climatiseur mobile (livraison) | index, reserver, location-climatiseur-*, admin | pricing.js → `prixJour` |
| Click & Collect | click-and-collect, index | pricing.js → `tarifDynamique.js` |
| Rafraîchisseur pro | location-rafraichisseur, index | pricing.js → rafraîchisseur |
| PortaSplit | portasplit, index | pricing.js → PortaSplit |
| Nettoyage climatiseur | nettoyage-climatiseur | nettoyage.js → `prix` |
| Déshumidificateur | location-deshumidificateur | deshumidificateur.js |
| Livraison express (+60 €) | reserver, julieKnowledge | pricing.js |
| Commission commerçant (20 %) | CLAUDE.md, admin, emails | pointsRetrait.js |
