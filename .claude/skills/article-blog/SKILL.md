# article-blog

Créer un article de blog locair.fr, bien optimisé SEO dès le départ. Un article mal structuré est difficile à corriger après indexation Google.

## Déclencheurs

- "écris un article sur [sujet]"
- "nouvel article de blog"
- "rédige un post blog"
- `/article-blog`

---

## Étape 0 — Choisir le mot-clé cible avant d'écrire

Ne jamais écrire un article sans mot-clé cible validé. Utiliser Semrush si disponible :

```
Semrush keyword_research → "sujet" → database "fr"
```

Choisir le mot-clé avec le meilleur rapport volume / KD (Keyword Difficulty) :
- **KD < 30 et volume > 500/mois** : priorité haute, article autonome
- **KD 30–50** : faisable si le contenu est vraiment utile
- **KD > 50** : éviter sans autorité de domaine établie

Confirmer : un seul mot-clé principal par article. Les variations (singulier/pluriel, avec accent/sans) sont incluses naturellement dans le texte.

---

## Étape 1 — Choisir l'URL

Format : `/blog/[mot-cle-en-tirets].html`

Exemples :
- `/blog/location-climatiseur-mobile-nice.html`
- `/blog/rafraichisseur-air-bureau.html`
- `/blog/quand-louer-climatiseur.html`

L'URL ne change jamais après publication (Google l'indexe). La choisir définitivement avant d'écrire.

---

## Étape 2 — Structure de la page HTML

Lire un article existant pour suivre le même style (ex. `blog/location-rafraichisseur-air-nice.html`). La structure obligatoire :

```html
<title>[Mot-clé principal] — [angle/promesse] | Loc'Air</title>
<meta name="description" content="[155 car. max. Mot-clé dans les 20 premiers mots.]">
<link rel="canonical" href="https://www.locair.fr/blog/[url]">
<meta property="og:title" content="[Titre sans | Loc'Air]">
<meta property="og:description" content="[même que meta description]">
<meta property="og:url" content="https://www.locair.fr/blog/[url]">
```

---

## Étape 3 — Plan de l'article (faire ça avant d'écrire)

Structure recommandée pour un article de 800 à 1 200 mots :

```
H1 : [Mot-clé principal] — [promesse ou angle]
  Introduction (3-4 phrases) : problème du lecteur + ce qu'il va apprendre
  
H2 : [Sous-thème 1 — variante du mot-clé]
  Contenu utile, concret, sans blabla
  
H2 : [Sous-thème 2]
  ...

H2 : [Sous-thème 3 — souvent "comment choisir" ou "combien ça coûte"]
  Prix réels de Loc'Air (api/_lib/pricing.js, ne jamais inventer)

H2 : Questions fréquentes (FAQ — 3 à 5 questions)
  H3 : [Question exacte que les gens cherchent sur Google]
  Réponse courte (2-3 phrases)
  
CTA final : lien vers /reserver ou /click-and-collect ou /location-rafraichisseur
```

---

## Étape 4 — Règles de rédaction

- **Ton** : simple, direct, comme expliqué à quelqu'un qui ne connaît rien. Phrases courtes.
- **Mot-clé** : dans le H1, dans les 100 premiers mots du texte, dans au moins un H2, dans la meta description.
- **Variantes** : utiliser les variantes naturellement (ex. "louer un climatiseur", "location de clim", "climatiseur mobile en location") — jamais de keyword stuffing.
- **Prix** : toujours tirés de `api/_lib/pricing.js`. Ne jamais inventer un chiffre.
- **Honnêteté** : dire les limites du produit (ex. rafraîchisseur = moins efficace si air humide). Ce qui est dans CLAUDE.md "Ce qu'on dit toujours honnêtement" s'applique.

---

## Étape 5 — Schema.org (obligatoire)

Ajouter en bas du `<body>` :

**Article** (toujours) :
```json
{
  "@context": "https://schema.org",
  "@type": "Article",
  "headline": "[H1 de l'article]",
  "author": {"@type": "Organization", "name": "Loc'Air"},
  "publisher": {"@type": "Organization", "name": "Loc'Air", "url": "https://www.locair.fr"},
  "datePublished": "[YYYY-MM-DD]",
  "url": "https://www.locair.fr/blog/[url]"
}
```

**BreadcrumbList** (toujours) :
```json
{
  "@type": "BreadcrumbList",
  "itemListElement": [
    {"@type": "ListItem", "position": 1, "name": "Accueil", "item": "https://www.locair.fr"},
    {"@type": "ListItem", "position": 2, "name": "Blog", "item": "https://www.locair.fr/blog"},
    {"@type": "ListItem", "position": 3, "name": "[Titre court]", "item": "https://www.locair.fr/blog/[url]"}
  ]
}
```

**FAQPage** (si section FAQ) :
```json
{
  "@type": "FAQPage",
  "mainEntity": [
    {
      "@type": "Question",
      "name": "[Question exactement comme dans le H3]",
      "acceptedAnswer": {"@type": "Answer", "text": "[Réponse courte]"}
    }
  ]
}
```

---

## Étape 6 — Liens internes (minimum 3)

### Depuis l'article vers les pages produit :
- CTA final → `/reserver` ou `/location-rafraichisseur` ou `/click-and-collect`
- Section "À lire ensuite" en bas : 2 liens vers des pages ou articles liés

### Depuis les pages existantes vers le nouvel article :
Après avoir créé l'article, ouvrir les pages suivantes et ajouter un lien vers l'article dans une section pertinente :
- Page produit liée (ex. `/location-rafraichisseur.html` pour un article sur les rafraîchisseurs)
- Un autre article de blog si le sujet est connexe

---

## Étape 7 — Mettre à jour sitemap.xml

```xml
<url>
  <loc>https://www.locair.fr/blog/[url]</loc>
  <lastmod>[YYYY-MM-DD]</lastmod>
  <changefreq>monthly</changefreq>
  <priority>0.7</priority>
</url>
```

---

## Étape 8 — Vérification avant commit

- [ ] Title 50-60 caractères, mot-clé en premier
- [ ] Meta description 140-155 caractères
- [ ] Canonical correct
- [ ] OG tags complets (title, description, url)
- [ ] H1 contient le mot-clé
- [ ] Mot-clé dans les 100 premiers mots du texte
- [ ] Prix cohérents avec pricing.js (vérifier avec `grep`)
- [ ] Schema.org Article + BreadcrumbList + FAQPage si FAQ
- [ ] Au moins 1 lien vers une page produit locair.fr
- [ ] Section "À lire ensuite" avec 2 liens internes
- [ ] Lien ajouté depuis au moins 1 page existante vers cet article
- [ ] sitemap.xml mis à jour

---

## Étape 9 — Commit et déploiement

Utiliser le skill `deploy-locair`.

Message de commit : `Ajouter article blog : [titre court]`

---

## Articles planifiés (plan 2027)

| Mois | Sujet | Mot-clé cible | URL |
|---|---|---|---|
| Janvier | Rafraîchisseur vs climatiseur | rafraîchisseur d air | /blog/rafraichisseur-vs-climatiseur |
| Février | Louer un clim pour un événement | location climatiseur événement | /blog/location-climatiseur-evenement |
| Mars | Préparer son logement Airbnb pour l'été | climatiseur airbnb nice | /blog/climatiseur-airbnb-cote-azur |
| Avril | Clim mobile en attente de chantier | climatiseur mobile location | /blog/climatiseur-attente-installation |
| Mai | Nettoyage clim : pourquoi et quand | nettoyage climatiseur | /blog/pourquoi-nettoyer-climatiseur |
