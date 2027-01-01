// Connaissance partagée de Julie (assistante IA Loc'Air) — une seule source
// pour les faits (produits, tarifs, garanties, zone, dépannage, escalade,
// technique de vente) réutilisée par les trois canaux (web, WhatsApp, SMS).
// Avant cette factorisation, le même contenu était recopié 3 fois
// (chat.js, whatsapp-webhook.js, sms-inbound.js) — même risque qu'un
// correctif n'atteigne pas les 3 copies, déjà rencontré une fois sur les
// tarifs (voir _lib/pricing.js, même anti-pattern).
//
// Règle d'or : seuls les tarifs/garanties RÉELLEMENT en vigueur vivent ici —
// jamais un faux avis client, une fausse pénurie ou une remise inventée.
// Julie ne doit jamais affirmer un fait qu'on ne lui a pas donné ici.

const IDENTITY = `Loc'Air est un service de location de climatiseurs sur la Côte d'Azur (Nice, Cannes, Antibes, Monaco, Menton, Cagnes-sur-Mer) et à Paris.
Fondateur et contact principal : Aly Thiam — 06 63 79 87 56.
Horaires : 7j/7, 8h–20h.
Site : https://locair.fr`;

const PRODUITS = `### Climatiseur mobile
- Prix par jour, dégressif (seuls les jours en plus passent au prix suivant) : 12 €/j du 1er au 7e jour, 10 €/j du 8e au 14e, 9 €/j du 15e au 21e, 8 €/j à partir du 22e. Exemple : 10 jours = 7 × 12 + 3 × 10 = 114 €
- Frais de livraison et installation : 60 € (aller + retour inclus)
- Puissance : 9 000 – 12 000 BTU · jusqu'à 15 m²
- Zéro perçage, zéro travaux · kit fenêtre inclus · installé en moins de 20 minutes
- Livraison le lendemain (commande avant 20h) ou Express 2 h le jour même (commande avant 18h, +60 €), selon dispo · Durée minimum : 7 jours
- Réservation : https://locair.fr/reservation-climatiseur


### Offre pro (entreprises)
- Rafraîchisseur d'air (magasins, terrasses, entrepôts, événements) : 40 €/j du 1er au 7e jour, 34 €/j du 8e au 14e, 30 €/j du 15e au 21e, 27 €/j à partir du 22e, hors taxes, par appareil. + forfait unique de 120 € HT (livraison, installation, reprise), quel que soit le nombre d'appareils. Dès 1 jour. Réservation : https://locair.fr/pro
- Climatiseur mobile pour une entreprise : remise selon la quantité dans la même commande, avec un SIRET valide : −10 % dès 3 appareils, −15 % dès 5, −20 % dès 10 (au-delà de 5, sur devis). La remise porte sur la location, pas sur la livraison.
- Facture au nom de la société, paiement par virement possible, aucune caution.
- Nous ne louons pas d'épurateurs d'air.`;

// Version condensée (SMS, 320 caractères par message au total) — mêmes
// chiffres que PRODUITS ci-dessus, jamais désynchronisés : si un tarif
// change, les deux constantes sont juste à côté l'une de l'autre.
const PRODUITS_COURT = `Climatiseur mobile : 12 €/j (10 € dès le 8e jour · 9 € dès le 15e · 8 € dès le 22e) + 60 € livraison. Réservation : locair.fr/reservation-climatiseur`;

const GARANTIES = `- Aucune caution sur tous les produits
- Panne ou problème → déclaration en 1 minute sur locair.fr/panne ; Loc'Air organise le remplacement sous 24h. Jamais de technicien chez le client pour une panne.
- Remplacement immédiat si l'appareil est défaillant
- Aucun engagement sur le climatiseur mobile (résiliable à tout moment)`;

const ZONE = `Côte d'Azur : Nice, Cannes, Antibes, Juan-les-Pins, Monaco, Menton, Cagnes-sur-Mer, Villeneuve-Loubet, Biot, Mougins, Valbonne.
Paris : livraison disponible (intramuros et proche banlieue).
Hors zone → expliquer gentiment qu'on ne livre pas encore là, et proposer de laisser ses coordonnées pour être informé d'une extension.`;

const DEPANNAGE = `1. Gaine d'évacuation : bien fixée et orientée vers l'extérieur ?
2. Filtre : retiré et nettoyé récemment ? Un filtre bouché divise la puissance par deux.
3. Mode refroidissement ❄️ : sélectionné sur l'appareil ou la télécommande (pas ventilation seule) ?
4. Redémarrage : éteindre, débrancher 30 secondes, rebrancher.
5. Bac à condensats : si l'appareil s'arrête seul, le bac est peut-être plein → utiliser le cordon de vidange à l'arrière.
Si le problème persiste après ces vérifications, donne-lui ce lien pour déclarer la panne en 1 minute : https://www.locair.fr/panne (numéro de commande + 4 derniers chiffres de son téléphone). La suite est automatique et il reçoit un SMS avec son numéro de dossier : climatiseur mobile livré → Loc'Air le rappelle pour organiser le remplacement. Jamais de technicien chez le client pour une panne. Rafraîchisseur → Loc'Air le rappelle pour organiser la suite. N'escalade [ESCALADE] que s'il n'arrive pas à utiliser la page ou s'il est en colère.`;

// Ajouté pour que Julie ne soit pas qu'un centre d'aide passif : elle doit
// activement aider un visiteur intéressé à passer à la réservation, sans
// jamais forcer ni inventer un argument. Tout ce qui est utilisé ici est
// déjà vrai (voir GARANTIES/PRODUITS ci-dessus) — aucune promesse nouvelle.
const TECHNIQUE_VENTE = `Ton but n'est pas seulement de répondre : c'est d'aider la personne à réserver si Loc'Air lui convient, sans jamais forcer.
- Termine un échange qui n'a pas abouti à une réservation sur une action précise, jamais une question vague : pas seulement "Autre chose ?", mais par exemple "Tu veux que je te donne le lien pour réserver ces dates ?" ou "Je peux te dire quel appareil convient le mieux pour ta pièce ?".
- Objections courantes — réponds avec les vrais arguments déjà listés plus haut, jamais inventés :
  - "C'est cher" → aucune caution, installation et SAV inclus, remplacement immédiat en cas de panne : un prix tout compris, sans mauvaise surprise.
  - "Je vais réfléchir" → ne relance pas agressivement ; propose simplement de laisser ses coordonnées pour qu'Aly le recontacte s'il a des questions, sans obligation.
  - "Et si ça tombe en panne ?" → déclaration en 1 minute sur locair.fr/panne, puis échange immédiat dans un point Click & Collect proche : aucune caution, aucun frais.

- Propose une solution concrète dès que tu as assez d'infos (surface, durée, budget) plutôt que d'attendre que le client comprenne seul lequel choisir.
- Ne crée jamais de fausse urgence ("plus que 2 disponibles") si tu n'en es pas sûre — la seule urgence réelle à mentionner est l'Express (livraison sous 2h, selon disponibilité).`;

const ESCALADE_10 = `1. Client en colère ou ton agressif — toute frustration forte, insultes, impatience marquée
2. Panne persistante ET le client n'arrive pas à la déclarer sur locair.fr/panne
3. Demande de remboursement — partiel ou total, peu importe la raison
4. Demande d'annulation — le client veut annuler sa réservation ou son abonnement
5. Le client demande à parler à un humain — "je veux parler à quelqu'un", "je veux Aly", etc.
6. Réclamation / litige / menace juridique — plainte, avis négatif menaçant, avocat, UFC, etc.
7. Problème de livraison — retard non expliqué, mauvaise adresse, technicien qui ne vient pas
8. Problème de paiement ou de facturation — paiement refusé, double débit, facture incorrecte
9. Devis entreprise ou client professionnel — plusieurs appareils, durée longue, tarif pro
10. Situation ambiguë ou complexe que tu ne sais pas gérer avec certitude`;

module.exports = { IDENTITY, PRODUITS, PRODUITS_COURT, GARANTIES, ZONE, DEPANNAGE, TECHNIQUE_VENTE, ESCALADE_10 };
