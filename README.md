# Atelier Modul’3D — Configurateur de Meubles Sur Mesure

Configurateur paramétrique de meubles modulaires au millimètre près avec rendu 3D isométrique photoréaliste (Three.js PBR), calcul mécanique de flèche (Euler-Bernoulli), optimisation de débit 2D et comparaison tarifaire connectée aux enseignes françaises (Leroy Merlin, Castorama, Brico Dépôt, Dispano).

## Fonctionnalités

- **Paramétrage au millimètre près (mm)** : longueur globale, hauteur, profondeur, jeu de façade, piétement (patins, plinthe, pieds bois, épingle acier, suspendu), fond arrière et chants.
- **Contraintes & calcul mécanique** : limites dimensionnelles par compartiment, charge cible (30 / 80 / 150 kg) et calcul temps réel de flèche maximale (`L/300`).
- **Rendu 3D isométrique & perspective PBR** : textures procédurales bois/laque/OSB/contreplaqué, animation d'ouverture des portes/tiroirs/coffres, vue éclatée et cotations 3D.
- **Styles extérieurs & aménagements intérieurs** : Lisse, Gorge J, Shaker, Tasseaux flûtés, Verrière ; étagères, séparateurs verticaux, tiroirs intérieurs, rubans LED 2700K et amortisseurs soft-close.
- **Tarifs fournisseurs & calepinage** : prix catalogue indicatifs (à vérifier chez le marchand), remplaçables par vos propres prix (saisie ou collage d'un tableau, gardés dans votre navigateur), optimisation de coupe avec trait de scie, export CSV et notice PDF imprimable.
- **Projets & partage** : projets enregistrés dans le navigateur (export / import `.json`), sauvegarde serveur facultative par espace anonyme protégé par clé, liens de partage en lecture seule.

## Données et confidentialité

- Les projets vivent d'abord dans le navigateur (`localStorage`). Aucun compte, aucun email.
- Si le serveur dispose d'un stockage **durable**, chaque navigateur reçoit un espace anonyme (identifiant + clé secrète) et ses projets y sont copiés ; le serveur ne garde que l'empreinte SHA-256 de la clé. Le « code de synchronisation » affiché dans la bibliothèque permet de retrouver ses projets sur un autre appareil.
- La photo du mur (mode « Pièce ») ne quitte jamais le navigateur : elle est retirée des partages et des sauvegardes.
- Liens de partage : `?s=<id>` si le stockage est durable, sinon `#p=<données compressées>` (la partie après `#` n'est jamais envoyée au serveur).

## API

| Méthode | Route | Rôle |
|---|---|---|
| GET | `/api/health` | État du service et du stockage (`storage`, `durable`) |
| GET | `/api/workspaces/:id/projects` | Projets d'un espace (en-tête `X-Workspace-Key`) |
| PUT | `/api/workspaces/:id/projects/:projectId` | Enregistre un projet (`{ project }`), la version la plus récente gagne |
| DELETE | `/api/workspaces/:id/projects/:projectId` | Supprime un projet |
| POST | `/api/shares` | Crée un partage en lecture seule (503 si le stockage n'est pas durable) |
| GET | `/api/shares/:shareId` | Relit un partage |

Toutes les données reçues sont validées et bornées ; débit limité par adresse IP.

## Stockage serveur

Choisi automatiquement selon les variables d'environnement :

1. `UPSTASH_REDIS_REST_URL` + `UPSTASH_REDIS_REST_TOKEN` → Upstash Redis (durable, offre gratuite) ;
2. `DATABASE_URL` → PostgreSQL (table `atelier_kv`, durable) ;
3. sinon fichier JSON local `data/atelier-kv.json` (`DATA_FILE` pour le changer) : **non durable** sur Render gratuit (disque effacé à chaque redémarrage), la sauvegarde serveur et les liens courts sont alors désactivés. `DATA_FILE_DURABLE=1` le déclare durable (disque persistant).

## Lancement local

Node 22.18 ou plus récent (le serveur exécute directement le TypeScript).

```bash
npm install
npm run dev        # http://localhost:3000
npm run check      # types + tests + build
```

## Déploiement sur Render (via GitHub)

- **Build Command** : `npm ci --include=dev && npm run build`
- **Start Command** : `npm start`
- **Health Check Path** : `/api/health`
