# Atelier Modul’3D — Configurateur de Meubles Sur Mesure

[![Vérifications](https://github.com/theol-trying/meuble/actions/workflows/ci.yml/badge.svg)](https://github.com/theol-trying/meuble/actions/workflows/ci.yml)

Configurateur paramétrique de meubles modulaires au millimètre près : rendu 3D (Three.js PBR), liste de débit réelle, calepinage par matériau et épaisseur, contrôle de flèche des tablettes, notice et gabarits de perçage 1:1, et estimation de prix comparée entre enseignes françaises et services de découpe en ligne.

En ligne : <https://meuble-3ii0.onrender.com>

## Fonctionnalités

- **Paramétrage au millimètre près (mm)** : longueur globale, hauteur, profondeur, jeu de façade, piétement (patins, plinthe, pieds bois, épingle acier, suspendu), fond arrière et chants.
- **Contraintes & calcul mécanique** : limites dimensionnelles par compartiment, pièces plus grandes que le panneau signalées, profondeur utile des tiroirs vérifiée ; flèche des plateaux et tablettes (poutre sur deux appuis, charge répartie par travée, assise concentrée, fluage `k_def` des panneaux sous charge permanente, limite `L/300`).
- **Liste de débit fidèle** : fonds HDF 3 mm sur leur propre panneau, caissons de tiroir complets calés sur une coulisse standard, plinthe par aile, chants au mètre réel, charnières 2 à 5 selon la hauteur (même nombre au devis, dans la liste d'achats et au perçage).
- **Rendu 3D isométrique & perspective PBR** : textures procédurales bois/laque/OSB/contreplaqué, animation d'ouverture des portes/tiroirs/coffres, vue éclatée et cotations 3D.
- **Styles extérieurs & aménagements intérieurs** : Lisse, Gorge J, Shaker, Tasseaux flûtés, Verrière ; étagères, séparateurs verticaux, tiroirs intérieurs, rubans LED 2700K et amortisseurs soft-close.
- **Tarifs fournisseurs & calepinage** : prix catalogue indicatifs datés (à vérifier chez le marchand), remplaçables par vos propres prix (saisie ou collage d'un tableau, gardés dans votre navigateur). Enseignes : panneaux entiers + prix par coupe ; services en ligne (Tosize, Ilicut, La Boutique du Bois) : découpe à la cote au m² + façonnage par pièce. Calepinage interactif avec trait de scie et sens du fil, exports SVG / DXF / G-code, CSV et dossier ZIP complet.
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

**Base partagée avec d'autres sites.** Toutes les clés commencent par `meuble:` (variable `KV_PREFIX` pour en changer) et le serveur n'exécute que `GET`, `SET`, `DEL`, `INCRBY` et `EXPIRE` sur ses propres clés : jamais de commande globale. Une même base Upstash peut donc servir à plusieurs applications. La place prise par ce site est bornée, même en cas d'abus :

| Limite | Valeur |
|---|---|
| Projet | 64 Ko (un projet réel pèse 2 à 3 Ko) |
| Espace (tous ses projets) | 1 Mo, 300 projets |
| Tous les espaces réunis | 20 Mo (au-delà : HTTP 507, les projets restent dans le navigateur) |
| Liens courts | 100 Ko de nouveaux partages par jour (au-delà : lien autonome `#p=`), effacés après 180 jours |

Laissez l'option *Eviction* désactivée sur la base Upstash : sinon Redis effacerait des données pour faire de la place.

## Lancement local

Node 22.18 ou plus récent (le serveur exécute directement le TypeScript).

```bash
npm install
npm run dev        # http://localhost:3000
npm run check      # types + tests + build
```

## Organisation du code

| Dossier | Contenu |
|---|---|
| `src/core/` | Moteur sans dépendance au navigateur : débit (`engine.ts`), calepinage (`nesting.ts`), perçage, prix, validation des données (`sanitize.ts`), exports |
| `src/lib/` | Stockage navigateur, liens de partage, fusion des projets, historique annuler / rétablir |
| `src/hooks/` | État React : bibliothèque de projets, historique, prix personnels |
| `src/components/`, `src/three/` | Interface et scène 3D (chargées à la demande) |
| `src/server/` | API Express (`app.ts`), stockage, espaces anonymes |

Les tests (`*.test.ts`, lancés par `node --test`) couvrent le moteur, les exports, la validation, le partage et l'API HTTP ; l'intégration continue GitHub les exécute à chaque push avec la vérification des types et le build.

## Déploiement sur Render (via GitHub)

- **Build Command** : `npm ci --include=dev && npm run build`
- **Start Command** : `npm start`
- **Health Check Path** : `/api/health`
