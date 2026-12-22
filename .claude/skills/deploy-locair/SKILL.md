# deploy-locair

Workflow git complet pour le projet Loc'Air : commit, push, PR, merge sur main. Branche de travail fixe : `claude/html-prototype-review-bkhhb0`. Main est la branche de production (Vercel).

## Déclencheurs

- "déploie", "pousse sur main", "merge sur main", "créer une PR"
- "deploy", "push"
- `/deploy-locair`
- Après avoir terminé une série de modifications

---

## Règles absolues

1. **Ne jamais pusher directement sur `main`.**
2. **Ne jamais utiliser `git add -A` ou `git add .`** — stager fichier par fichier pour éviter d'inclure des secrets ou des fichiers non voulus.
3. **Ne jamais skipper les hooks** (`--no-verify` interdit).
4. **Toujours vérifier `git status` avant de stager** pour détecter des fichiers inattendus.
5. Per CLAUDE.md : merger la PR directement sans demander confirmation au propriétaire — c'est le mode validé.

---

## Étape 1 — Vérifier l'état du dépôt

```bash
git status
git diff --stat
```

Si des fichiers non liés à la tâche apparaissent (ex. `.env`, fichiers de credentials, `node_modules`) : ne pas les stager, signaler au propriétaire.

---

## Étape 2 — Vérifier la branche

```bash
git branch --show-current
```

Si on n'est pas sur `claude/html-prototype-review-bkhhb0` :
```bash
git checkout claude/html-prototype-review-bkhhb0
```

Si la branche n'existe pas localement :
```bash
git fetch origin claude/html-prototype-review-bkhhb0
git checkout claude/html-prototype-review-bkhhb0
```

---

## Étape 3 — Stager les fichiers modifiés

Stager un par un les fichiers liés à la tâche :
```bash
git add [fichier1] [fichier2] ...
```

Vérifier après :
```bash
git status
```

---

## Étape 4 — Committer

Format du message de commit :
- Première ligne : action courte en français (< 72 caractères), commençant par un verbe à l'infinitif
- Exemples : "Ajouter page /location-rafraichisseur", "Optimiser SEO pages villes Cannes Antibes", "Corriger bug formulaire réservation"
- Toujours finir avec les lignes d'attribution (obligatoire) :

```bash
git commit -m "$(cat <<'EOF'
[Message de commit]

Co-Authored-By: Claude Sonnet 4.6 <noreply@anthropic.com>
Claude-Session: https://claude.ai/code/session_01R2oDpYr9cPe31jgqp6HtCe
EOF
)"
```

---

## Étape 5 — Pusher

```bash
git push -u origin claude/html-prototype-review-bkhhb0
```

Si le push est rejeté (remote has commits) :
```bash
git fetch origin claude/html-prototype-review-bkhhb0
git merge --no-edit FETCH_HEAD
git push
```

Ne jamais faire `git push --force` sauf si le propriétaire le demande explicitement.

---

## Étape 6 — Créer la PR

```bash
gh pr create \
  --title "[Titre court, < 70 caractères]" \
  --body "$(cat <<'EOF'
## Résumé
- [Point 1]
- [Point 2]

## Pages modifiées
- [liste des fichiers]

🤖 Generated with [Claude Code](https://claude.com/claude-code)

https://claude.ai/code/session_01R2oDpYr9cPe31jgqp6HtCe
EOF
)" \
  --base main \
  --head claude/html-prototype-review-bkhhb0
```

---

## Étape 7 — Merger la PR

Per CLAUDE.md : merger directement sans demander confirmation.

```bash
# Récupérer le numéro de PR depuis la sortie de gh pr create
gh pr merge [NUMÉRO] --merge --delete-branch=false
```

Si `gh pr merge` échoue, essayer via l'API :
```bash
gh api repos/locair/locair-julie/pulls/[NUMÉRO]/merges -X PUT -f merge_method=merge
```

---

## Étape 8 — Confirmer le déploiement

Vercel déclenche automatiquement un déploiement sur `main`. Le site locair.fr est mis à jour dans 1 à 2 minutes.

Dire au propriétaire : "Déployé sur main. Visible sur locair.fr dans ~1 minute."
