# seo-nouvelle-page

Créer ou optimiser une page du site locair.fr avec tous les éléments SEO en place. Utiliser ce skill dès qu'on crée une page ville, produit, blog ou landing page.

## Déclencheurs

- "crée une page pour [ville/sujet]"
- "nouvelle page [keyword]"
- "page landing pour [produit]"
- "optimise cette page pour [keyword]"
- `/seo-nouvelle-page`

---

## Étape 0 — Choisir le mot-clé cible

Avant d'écrire une ligne, confirmer :
- **Mot-clé principal** (ex. "location climatiseur Lyon") — volume et KD via Semrush si disponible
- **URL** : `/location-[produit]-[ville]` ou `/blog/[sujet]`
- **Intention** : informationnelle (blog) ou transactionnelle (location)

Si le volume ou KD sont inconnus, lancer Semrush keyword_research sur le mot-clé avant de commencer.

---

## Étape 1 — Structure HTML obligatoire

Toutes les pages Loc'Air suivent le style défini dans `cc-theme.css`. Lire `locair.css` avant de créer une nouvelle page ville ou produit (ne jamais réécrire un CSS existant).

**En-tête de chaque fichier HTML :**
```html
<title>[Mot-clé principal] — [sous-titre court] | Loc'Air</title>
<meta name="description" content="[155 caractères max. Mot-clé dans les 20 premiers mots. Verbe d'action + bénéfice + localisation.]">
<link rel="canonical" href="https://www.locair.fr/[url-de-la-page]">
<meta property="og:title" content="[même que title, sans | Loc'Air]">
<meta property="og:description" content="[même que meta description]">
<meta property="og:url" content="https://www.locair.fr/[url-de-la-page]">
<meta name="twitter:title" content="[même que og:title]">
<meta name="twitter:description" content="[même que og:description]">
```

Règles title :
- 50 à 60 caractères max
- Mot-clé principal en premier
- Format : `[Mot-clé] — [différenciateur] | Loc'Air`

Règles meta description :
- 140 à 155 caractères
- Mot-clé dans les 20 premiers mots
- Verbe d'action : "Louez", "Réservez", "Découvrez"
- Prix si possible : "dès 12 €/jour"

---

## Étape 2 — Schema.org (obligatoire sur toutes les pages)

**Toujours ajouter en bas du `<body>` :**

```html
<script type="application/ld+json">
{
  "@context": "https://schema.org",
  "@type": "Service",
  "name": "[Nom du service, inclure le mot-clé]",
  "provider": {
    "@type": "LocalBusiness",
    "name": "Loc'Air",
    "url": "https://www.locair.fr",
    "telephone": "+33663798756",
    "areaServed": "[Ville ou région]"
  },
  "serviceType": "[Type : Location de climatiseur / Rafraîchisseur d'air / etc.]",
  "areaServed": "[Ville]",
  "url": "https://www.locair.fr/[url]"
}
</script>
```

**Ajouter BreadcrumbList si c'est une page ville ou produit :**
```html
{
  "@type": "BreadcrumbList",
  "itemListElement": [
    {"@type": "ListItem", "position": 1, "name": "Accueil", "item": "https://www.locair.fr"},
    {"@type": "ListItem", "position": 2, "name": "[Nom de la page]", "item": "https://www.locair.fr/[url]"}
  ]
}
```

**Ajouter FAQPage si la page a une section de questions :**
```html
{
  "@type": "FAQPage",
  "mainEntity": [
    {
      "@type": "Question",
      "name": "[Question exactement comme dans le H3 de la page]",
      "acceptedAnswer": {"@type": "Answer", "text": "[Réponse courte, 2-3 phrases]"}
    }
  ]
}
```

---

## Étape 3 — H1, H2, H3

- **H1** : contient le mot-clé principal, une seule fois par page
- **H2** : sous-thèmes, contiennent des variantes du mot-clé (ex. "louer un climatiseur à Lyon")
- **H3** : questions FAQ, contiennent des longue-traîne (ex. "Quel prix pour louer un clim à Lyon ?")

Pas de keyword stuffing. Si ça sonne bizarre à l'oral, le retirer.

---

## Étape 4 — Liens internes (obligatoire)

Après avoir créé la page, ajouter des liens DEPUIS les pages existantes :

| Depuis | Vers | Texte du lien |
|---|---|---|
| `/index.html` | Nouvelle page | Ajouter dans les grandes tuiles si produit principal |
| Pages villes sœurs | Nouvelle page | "Voir aussi : [ville]" dans section villes |
| Blog article lié | Nouvelle page | Ajouter dans "À lire ensuite" |
| `/location-rafraichisseur.html` | Si page ville rafraîchisseur | Section "Zones de livraison" |

Minimum : 2 liens internes pointant vers la nouvelle page depuis des pages existantes.

---

## Étape 5 — Mettre à jour sitemap.xml

Ouvrir `/home/user/locair-julie/sitemap.xml` et ajouter :
```xml
<url>
  <loc>https://www.locair.fr/[url-de-la-page]</loc>
  <lastmod>[YYYY-MM-DD]</lastmod>
  <changefreq>monthly</changefreq>
  <priority>[0.9 pour page produit/ville principale, 0.7 pour blog]</priority>
</url>
```

---

## Étape 6 — Vérification finale avant commit

- [ ] Title entre 50 et 60 caractères (compter avec `echo -n "..." | wc -c`)
- [ ] Meta description entre 140 et 155 caractères
- [ ] Canonical URL correcte (https://www.locair.fr/...)
- [ ] OG title + OG description + OG url présents
- [ ] Twitter title + Twitter description présents
- [ ] H1 contient le mot-clé principal
- [ ] Schema.org Service présent
- [ ] Schema.org BreadcrumbList présent
- [ ] Schema.org FAQPage présent si section FAQ
- [ ] Au moins 2 liens internes entrants depuis pages existantes
- [ ] sitemap.xml mis à jour
- [ ] Prix sur la page = prix dans `api/_lib/pricing.js` (ne jamais inventer un prix)

---

## Étape 7 — Commit et déploiement

Utiliser le skill `deploy-locair` pour committer et merger sur main.
