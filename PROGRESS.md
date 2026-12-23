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

## Second chantier (18 au 23/12/2026) : toutes les améliorations sauf l'appli hors ligne

Terminé le 23/12/2026. En ligne dès que `origin/main` contient ce lot (`git fetch`, puis `git status -sb` sur `main`) ; copie sur la branche `integration/ameliorations`.

- Débit : panneaux partagés entre zones, découpe guillotine, stock de chutes, veinage continu, déplacements manuels liés au plan sur lequel ils ont été faits.
- Atelier : choix de l'assemblage (tourillons, excentriques, vis confirmat), temps de montage, portes coulissantes, sous-pente, livret de gabarits, DXF et G-code tirés d'une seule source (`cheekMachining`, `cheekSide`).
- Commandes : commande groupée de plusieurs projets, pièces prises sur chutes tenues à part, découpe à la cote.
- Projets : synchronisation entre onglets et appareils, « Annuler » qui rend le meuble avec son projet et sa pièce, état de l'onglet gardé au rechargement (`src/lib/tabState.ts`).
- Trois relectures du code par plusieurs agents, défauts confirmés corrigés. Tests : 167 unitaires, 21 dans un vrai navigateur (`npm run test:e2e`), les deux dans la CI.

➜ REPRENDRE ICI : si `origin/main` est en retard, pousser `main` (déploie sur Render), puis vérifier la CI (« Types, tests et build » et « Tests dans le navigateur », ce dernier jamais encore lancé sur GitHub) et la prod. Ensuite plus rien en cours. Reste au propriétaire, s'il le souhaite : créer le site statique Render et `CORS_ORIGINS` (README, « Site statique (ouverture immédiate) »).

Jamais vérifié : sortie sur une vraie machine CNC, réalité augmentée sur téléphone, montage réel. Prix des ferrures (rails, excentriques, confirmat) et durées de montage indicatifs.

Sauvegarde locale : `npm run autosave` (instantané toutes les 2 min sur `refs/autosave/latest`).
