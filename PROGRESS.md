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

➜ REPRENDRE ICI : toutes les étapes de l'audit du 15/12/2026 sont faites et vérifiées en prod (CI verte). Reste côté propriétaire : ajouter UPSTASH_REDIS_REST_URL + UPSTASH_REDIS_REST_TOKEN (ou DATABASE_URL) dans Render pour activer la sauvegarde serveur et les liens courts.

Sauvegarde locale : `npm run autosave` (instantané toutes les 2 min sur `refs/autosave/latest`).
