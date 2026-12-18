# Chantier qualité — suivi de reprise

Audit du 15/12/2026, corrections du plus au moins critique. Un commit poussé par étape.

| # | Étape | État |
|---|-------|------|
| 1 | Installation et déploiement : lockfile npm, dépendances, restes AI Studio | ✅ |
| 2 | API sécurisée et sauvegarde fiable (fin de la perte de projets, profils sans email) | ✅ |
| 3 | Moteur : fonds HDF, tiroirs, plinthe, pièces hors panneau, flèche des étagères, chants, charnières | ✅ |
| 4 | Robustesse : validation des configurations, écran d'erreur, liens de partage compacts, en-tête 1024 px | ✅ |
| 5 | Tarifs honnêtes (fin du faux « live » et des stocks inventés, prix perso CSV, découpe en ligne au m²) + nettoyage | ✅ |
| 6 | Tests de non-régression, CI GitHub, en-têtes HTTP, cache, vérification en prod | ✅ |

➜ REPRENDRE ICI (18/12/2026) : chantier « toutes les améliorations sauf l'appli hors ligne ». Les 5 lots sont fusionnés dans main EN LOCAL et sur la branche GitHub `integration/ameliorations` (PAS encore sur main distant, donc pas en prod) : calepinage guillotine mutualisé + chutes réutilisables + stock de chutes + veinage continu ; assemblage tourillons / excentriques / confirmat + temps de montage et difficulté ; « Remplir une niche » + portes coulissantes + 3 préréglages ; commande groupée depuis « Mes projets » ; site statique Render (VITE_API_URL, CORS_ORIGINS, render.yaml, section README). Vérifié : tsc, 128 tests, build. À FAIRE : (1) vérifier l'interface fusionnée dans le navigateur (onglet Calepinage et stock de chutes, glisser-déposer, sélecteur d'assemblage et gabarits, carte temps de montage, panneau niche, coulissantes en 3D, commande groupée, bandeaux de réveil du serveur) ; (2) alléger la 3D (FurnitureScene 662 Ko, parties rares en différé) ; (3) tests navigateur Playwright dans la CI ; (4) pousser main, vérifier CI et prod, puis donner au propriétaire les étapes Render du site statique et CORS_ORIGINS. Worktrees des lots : dossier meuble-wt/<lot> à côté du dépôt (branches feat/<lot> déjà fusionnées, supprimables).

Sauvegarde locale : `npm run autosave` (instantané toutes les 2 min sur `refs/autosave/latest`).
