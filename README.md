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
npm run test:e2e   # parcours dans un vrai navigateur (après npm run build)
```

## Organisation du code

| Dossier | Contenu |
|---|---|
| `src/core/` | Moteur sans dépendance au navigateur : débit (`engine.ts`), calepinage (`nesting.ts`), perçage, prix, validation des données (`sanitize.ts`), exports |
| `src/lib/` | Stockage navigateur, liens de partage, fusion des projets, historique annuler / rétablir |
| `src/hooks/` | État React : bibliothèque de projets, historique, prix personnels |
| `src/components/`, `src/three/` | Interface et scène 3D (chargées à la demande) |
| `src/server/` | API Express (`app.ts`), stockage, espaces anonymes |

Les tests (`*.test.ts`, lancés par `node --test`) couvrent le moteur, les exports, la validation, le partage et l'API HTTP ; l'intégration continue GitHub les exécute à chaque push sur `main` avec la vérification des types et le build.

`e2e/` contient les parcours Playwright, joués sur la version de production : vue 3D, calepinage à la souris, dossier ZIP, impression, export 3D, liens de partage, projets et deux onglets, thèmes, téléphone. En local, ils utilisent le Chrome installé (`PW_CHANNEL=msedge` pour Edge) ; en CI, le Chromium de Playwright.

## Déploiement sur Render (via GitHub)

Service web (API + application), créé depuis le tableau de bord :

- **Build Command** : `npm ci --include=dev && npm run build`
- **Start Command** : `npm start`
- **Health Check Path** : `/api/health`
- **Variable** `CORS_ORIGINS` : adresse du site statique ci-dessous (voir étape 3).

Sur l'offre gratuite, ce service s'endort après 15 minutes sans visite : la première ouverture attend alors 30 à 50 s. Il continue de servir l'application (les anciens liens restent valides), mais l'adresse à diffuser est celle du site statique.

### Site statique (ouverture immédiate)

Le site statique est servi par le CDN de Render : il ne s'endort jamais et l'application s'ouvre tout de suite. Seules la sauvegarde serveur des projets et les liens courts `?s=` passent par l'API du service web ; pendant son réveil, la bibliothèque affiche « Connexion au serveur… » et un lien `?s=` affiche « Réveil du serveur… » (jusqu'à environ une minute), sans bloquer l'application.

1. **Créer le site** : tableau de bord Render → **New** → **Static Site** → choisir le même dépôt GitHub que le service web, branche `main`.
   - **Name** : par exemple `atelier-modul-3d-statique` (l'adresse sera `https://<name>.onrender.com`, parfois avec un suffixe ajouté par Render).
   - **Root Directory** : vide.
   - **Build Command** : `npm ci --include=dev && npm run build`
   - **Publish Directory** : `dist`
   - **Environment Variables** : `VITE_API_URL` = `https://meuble-3ii0.onrender.com` (adresse du service web, sans barre finale) et `NODE_VERSION` = `24`.
   - **Deploy Static Site**.
2. **En-têtes** (menu du site → **Headers** → **Add Header**), mêmes protections que le serveur Express (`src/server/http.ts`) :

   | Path | Name | Value |
   |---|---|---|
   | `/*` | `Content-Security-Policy` | `default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' data: https://fonts.gstatic.com; img-src 'self' data: blob:; media-src 'self' blob:; connect-src 'self' https://meuble-3ii0.onrender.com; worker-src 'self' blob:; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'` |
   | `/*` | `X-Content-Type-Options` | `nosniff` |
   | `/*` | `Referrer-Policy` | `strict-origin-when-cross-origin` |
   | `/*` | `X-Frame-Options` | `DENY` |
   | `/*` | `Permissions-Policy` | `camera=(), microphone=(), geolocation=()` |
   | `/assets/*` | `Cache-Control` | `public, max-age=31536000, immutable` |
   | `/` | `Cache-Control` | `no-cache` |
   | `/index.html` | `Cache-Control` | `no-cache` |

3. **Autoriser le site statique sur l'API** : service web `meuble-3ii0` → **Environment** → **Add Environment Variable** : `CORS_ORIGINS` = adresse exacte du site statique, par exemple `https://atelier-modul-3d-statique.onrender.com` (avec `https://`, sans barre finale ; plusieurs adresses séparées par des virgules) → **Save, rebuild, and deploy**.
4. **Vérifier** : ouvrir l'adresse du site statique, puis **Mes projets** : « Connexion au serveur… » puis « Sauvegardés sur le serveur ». Un lien de partage créé depuis le site statique commence par son adresse.

À savoir :

- Aucune règle de réécriture (**Redirects/Rewrites**) n'est nécessaire : l'application n'a qu'une page. Une règle `/*` → `/index.html` ferait garder la page d'accueil en cache à la place d'un fichier disparu.
- `VITE_API_URL` est lue au moment du build : après l'avoir modifiée, relancer un déploiement du site statique (**Manual Deploy** → **Deploy latest commit**). Elle ne doit pas être définie sur le service web, qui appelle sa propre API.
- Si la CSP de `src/server/http.ts` change, reporter la même modification dans les en-têtes du site statique (le test `render.yaml` de `src/server/app.test.ts` vérifie la copie du fichier).
- Les projets enregistrés dans le navigateur sont propres à chaque adresse : pour les retrouver sur le site statique, recopier le **code de synchronisation** de la bibliothèque (sauvegarde serveur active) ou passer par **Exporter** / **Importer** (`.json`).
- `render.yaml` décrit les deux services (Blueprint). Les services actuels ayant été créés depuis le tableau de bord, ne pas l'appliquer en l'état via **New** → **Blueprint** : Render créerait un second service web.
