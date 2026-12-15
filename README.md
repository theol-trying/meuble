# Atelier Modul’3D — Configurateur de Meubles Sur Mesure

Configurateur paramétrique de meubles modulaires au millimètre près avec rendu 3D isométrique photoréaliste (Three.js PBR), calcul mécanique de flèche (Euler-Bernoulli), optimisation de débit 2D et comparaison tarifaire connectée aux enseignes françaises (Leroy Merlin, Castorama, Brico Dépôt, Dispano).

## Fonctionnalités

- **Paramétrage au millimètre près (mm)** : longueur globale, hauteur, profondeur, jeu de façade, piétement (patins, plinthe, pieds bois, épingle acier, suspendu), fond arrière et chants.
- **Contraintes & calcul mécanique** : limites dimensionnelles par compartiment, charge cible (30 / 80 / 150 kg) et calcul temps réel de flèche maximale (`L/300`).
- **Rendu 3D isométrique & perspective PBR** : textures procédurales bois/laque/OSB/contreplaqué, animation d'ouverture des portes/tiroirs/coffres, vue éclatée et cotations 3D.
- **Styles extérieurs & aménagements intérieurs** : Lisse, Gorge J, Shaker, Tasseaux flûtés, Verrière ; étagères, séparateurs verticaux, tiroirs intérieurs, rubans LED 2700K et amortisseurs soft-close.
- **Tarifs marchands tiers & calepinage** : API Express `/api/suppliers/prices` et `/api/estimate`, optimisation de coupe avec trait de scie, export CSV, sauvegarde JSON et notice PDF imprimable.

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
