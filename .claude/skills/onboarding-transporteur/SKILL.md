# onboarding-transporteur

Checklist d'intégration d'un nouveau livreur Loc'Air. L'ordre est important : un livreur qui commence sans documents valides crée un risque légal.

## Déclencheurs

- "nouveau livreur", "nouveau transporteur", "embauche livreur"
- "intégrer [prénom] dans l'équipe"
- "ajouter un livreur"
- `/onboarding-transporteur`

---

## Informations nécessaires avant de commencer

Recueillir auprès du propriétaire :
- **Prénom et nom** du livreur
- **Email** (pour l'email de bienvenue)
- **Téléphone** (pour les missions)
- **Zone de livraison** (Nice, Cannes, Antibes...)
- **Retenu après entretien ?** — ne jamais créer la fiche sans confirmation du propriétaire

---

## Étape 1 — Entretien d'abord

L'entretien (téléphone ou en personne) se passe AVANT la création de la fiche. Ne pas créer la fiche tant que le propriétaire n'a pas dit "retenu".

**Ordre complet (défini dans CLAUDE.md) :**
1. Présentation envoyée au candidat (diaporama "Livrer cet été avec Loc'Air")
2. **Entretien**
3. → Si retenu : créer la fiche → email de bienvenue automatique
4. Première connexion : documents obligatoires avant toute mission
5. Guide disponible : locair.fr/guide-transporteur

---

## Étape 2 — Créer la fiche dans l'admin

Aller dans **Admin → Équipe → + Nouveau livreur** :
- Prénom, nom, email, téléphone
- Zone d'intervention
- Laisser le statut "actif" (l'email de bienvenue part automatiquement)

L'email de bienvenue contient automatiquement :
- Son code personnel de connexion
- Le lien locair.fr/transporteur
- Le rappel de télécharger l'app **Shurgard** (ouvre le box des climatiseurs)
- Le rappel de déposer ses 2 documents obligatoires

---

## Étape 3 — Vérifier que l'email de bienvenue est parti

Dans Admin → Équipe → fiche du livreur : vérifier qu'un email a été envoyé (timestamp visible).

Si l'email n'est pas parti : le renvoyer manuellement depuis l'admin.

**Ce que l'email contient** (template `tplBienvenueTransporteur` dans `api/_lib/emailTemplates.js`) :
- Code personnel
- Lien de connexion
- Rappel Shurgard
- Rappel des 2 documents à déposer : **Kbis** + **attestation de vigilance URSSAF**

---

## Étape 4 — Vérifier le dépôt des documents (dans les 48h)

Le livreur est bloqué à l'écran "documents-screen" de `transporteur/index.html` tant qu'il n'a pas déposé ses 2 documents. Vérifier dans :

**Admin → Équipe → fiche du livreur → Documents** :
- [ ] Kbis déposé (photo ou PDF)
- [ ] Attestation de vigilance déposée

Si au bout de 48h les documents ne sont pas là : relancer le livreur par SMS ou téléphone. Ne pas débloquer manuellement sans les documents.

---

## Étape 5 — Première mission test

Avant d'assigner une vraie mission, faire tester le parcours :

1. Depuis Admin → accueil → bouton **"🧪 Tester le parcours"**
2. Donner le code du livreur test au nouveau livreur
3. Lui faire ouvrir `locair.fr/transporteur` avec ce code
4. Faire le parcours complet : Je pars → Scanner → Signature

Si tout se passe bien : le livreur est prêt.

---

## Étape 6 — Lui envoyer le guide

Lien à lui transmettre : `locair.fr/guide-transporteur`

Ce guide contient :
- Les 5 étapes pour démarrer
- Le rappel de Shurgard
- Les 3 états possibles d'un appareil (Parfait / À nettoyer / Problème)
- Le processus en cas de QR illisible (photo de l'étiquette d'abord)

---

## Checklist finale

- [ ] Entretien fait et décision "retenu" confirmée par le propriétaire
- [ ] Fiche créée dans Admin → Équipe
- [ ] Email de bienvenue envoyé (vérifier le timestamp)
- [ ] Kbis déposé par le livreur
- [ ] Attestation de vigilance déposée
- [ ] Mission test faite avec succès
- [ ] Guide-transporteur transmis

---

## Points d'attention

- **Shurgard** : sans cette app, le livreur ne peut pas ouvrir le box. Le rappeler explicitement lors de l'entretien ET dans le suivi.
- **Documents obligatoires** : s'applique à TOUTE l'équipe, pas seulement les nouveaux (décidé dans CLAUDE.md). Si un livreur existant n'a pas ses documents à jour, lui demander de les redéposer.
- **Code de connexion** : chaque livreur a un code unique. Ne jamais partager les codes entre livreurs.
