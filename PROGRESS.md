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

➜ REPRENDRE ICI (22/12/2026) : chantier « toutes les améliorations sauf l'appli hors ligne ». Les 5 lots sont fusionnés dans main EN LOCAL et sur la branche GitHub `integration/ameliorations`, PAS sur main distant, donc pas en prod.

Fait le 22/12 : interface fusionnée vérifiée dans le navigateur (niche, coulissantes en 3D, assemblage, temps de montage, notice, gabarits, calepinage, chutes en stock, veinage, glisser-déposer, commande groupée, lien partagé introuvable, mobile). Aperçu 3D fixe à l'écran pendant les réglages (il s'étirait avec le panneau), vue Perspective cadrée sur les meubles hauts, three.js et React dans des fichiers à part (code 3D propre à l'appli : 53 Ko au lieu de 662 Ko à retélécharger à chaque version) et préchargés.

À FAIRE :
1. Défauts vus à l'écran, à corriger :
   - portes et vantaux hauts comptés « en travers du fil » (`lengthMm` = largeur) alors que la 3D montre un fil vertical : pièce hors panneau et alerte « dépassement » au calepinage ; mettre le fil dans la hauteur ;
   - calepinage : au premier glisser, la barre de la pièce apparaît et décale les panneaux sous le curseur (la pièce tombe à côté) ;
   - calepinage : un panneau vidé à la main reste compté et facturé ;
   - gabarits : l'onglet « Charnière » s'ouvre même sans charnière, et le texte parle de « niche ou bloc tiroirs » pour des coulissantes ;
   - la légende des calques DXF et la colle parlent de tourillons quel que soit l'assemblage choisi ;
   - commande groupée : double parenthèse « (v1 (copie)) » ; mobile : barre de commandes par-dessus le bas du meuble, titre du site rogné.
2. Relecture du code fusionné par angles (calepinage/coût, moteur atelier, client/serveur, interactions entre lots) : lancée le 22/12 puis arrêtée avant tout résultat, à refaire.
3. Pas encore vérifié : contenu du ZIP et impression PDF depuis le navigateur, export GLB/AR, bandeau « Réveil du serveur… » avec un serveur endormi, thème sombre des nouveaux panneaux.
4. Tests navigateur Playwright dans la CI.
5. Pousser main, vérifier CI et prod, puis donner au propriétaire les étapes Render du site statique et `CORS_ORIGINS`.

Worktrees des lots : dossier meuble-wt/<lot> à côté du dépôt (branches feat/<lot> déjà fusionnées, supprimables).

Sauvegarde locale : `npm run autosave` (instantané toutes les 2 min sur `refs/autosave/latest`).
