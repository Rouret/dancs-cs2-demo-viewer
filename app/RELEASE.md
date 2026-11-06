# Release Windows

DanCS ne vise que Windows 10/11 (x64). La forme de distribution est un **.exe portable** : rien à installer, on le lance où il est.

## Versionnage

- Source unique : `version` dans `package.json`. `tauri.conf.json` la lit (`"version": "../package.json"`) et elle part dans les propriétés du .exe.
- Changer de version : `npm version patch|minor|major` (ou `npm version 1.2.0`). Le hook `version` recopie la version dans `Cargo.toml` et l'ajoute à l'index git. Vérifier ensuite avec `git status` ; commiter et taguer `v1.2.0` si npm ne l'a pas fait (il ne le fait pas toujours quand `package.json` n'est pas à la racine du dépôt).
- Semver : `major` casse quelque chose pour l'utilisateur (format des données, fonction retirée), `minor` ajoute une fonction, `patch` corrige.

## Construire

```
npm run release
```

Produit `release/<version>/DanCS-<version>-portable.exe` et son `.sha256`, à la racine du dépôt. Le dossier `release/` garde l'historique de toutes les versions (hors git, ce sont des binaires). Le script refuse de construire si `package.json` et `Cargo.toml` ne sont pas sur la même version, ou si cette version existe déjà dans `release/`.

Le .exe est autonome : les maillages des maps (vue 3D et vision) sont embarqués dedans. Il faut donc `app/geometry/` au moment du build (`scripts/download_geometry.py`).

Pré-requis côté utilisateur : le runtime WebView2, déjà présent sur Windows 11 et sur Windows 10 à jour. Les réglages (localStorage) sont rangés dans `%LOCALAPPDATA%\app.dancs\`, pas à côté du .exe.

## Sécurité en place

- **CSP stricte** (`tauri.conf.json`) : uniquement les fichiers de l'app, aucun script ou réseau externe, pas d'iframe ni de formulaire.
- **Permissions minimales** (`capabilities/default.json`) : `core:default` + boîte de dialogue d'ouverture de fichier. Pas d'accès shell, ni fichiers arbitraires côté JS.
- **Release** : devtools absents, symboles retirés (`strip`), `panic = "abort"`, les outils de dev (`dev-tools`) ne sont pas compilés.
- Le backend vérifie l'extension `.dem` avant de lire un fichier.

## Signature de code (pas encore faite)

Sans signature, Windows SmartScreen affiche « Windows a protégé votre ordinateur » et « Éditeur : inconnu » : l'utilisateur doit cliquer sur « Informations complémentaires » puis « Exécuter quand même ». C'est le seul point bloquant pour une diffusion publique.

Options, à comparer au moment de publier (prix et conditions évoluent) :

| Option | Pour | Contre |
|---|---|---|
| Azure Trusted Signing | Bon marché (abonnement mensuel), pas de clé matérielle, s'intègre via `bundle.windows.signCommand` | Vérifier l'éligibilité d'un particulier en France |
| Certificat OV classique (Sectigo, Certum…) | Standard | Clé obligatoirement sur token matériel ou HSM cloud, plus cher |
| Certum Open Source | Peu cher | Réservé aux projets open source |

À savoir : même signé, un nouvel éditeur part sans réputation SmartScreen ; l'avertissement disparaît au fil des téléchargements. Un certificat EV ne le supprime plus d'emblée.

Une fois le certificat choisi : signer `release/DanCS-<version>-portable.exe` dans `scripts/release.mjs` (signtool ou la commande du service), avec horodatage.

## Checklist avant de publier une version

1. `npm version <x.y.z>`
2. `npm run release`
3. Lancer le .exe sur un Windows propre : ouverture d'une démo, lecture, aucune erreur.
4. Signer, puis publier le .exe avec son `.sha256`.
