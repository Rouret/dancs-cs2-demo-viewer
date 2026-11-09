# DanCS

Application desktop Windows : on importe une démo CS2 (.dem) et on la rejoue en 2D.

## Lancer

```
dev.cmd
```

Ce script ouvre la fenêtre de l'app ; le front se recharge à chaud quand on le modifie.
Il faut Rust, Node.js et les MSVC Build Tools.

Pour produire l'installeur Windows : `npm run tauri build`.

## Raccourcis du viewer

| Touche | Action |
| --- | --- |
| Espace | lecture / pause |
| ← / → | -5 s / +5 s (Maj : 1 s) |
| , / . | image par image |
| ↑ / ↓ | vitesse |
| [ / ] | round précédent / suivant |
| molette, + / - | zoom (centré sur le curseur) |
| glisser | déplacer la carte |
| 0, double-clic | carte entière |
| clic sur un joueur | sélection ; F pour le suivre |
| N | afficher / masquer les noms |
| W | afficher / masquer l'arme en main |
| S | afficher / masquer la portée des sons |

Les icônes viennent du jeu : `python scripts/extract_icons.py` (depuis la racine du dépôt) les régénère dans `public/icons`.

## Architecture

- `src-tauri/` : le moteur, en Rust.
  - `demo.rs` lance trois passes du parseur en parallèle : événements, état des joueurs à chaque tick, grenades en vol.
  - `model.rs` décrit ce qui est envoyé à l'interface. Les infos légères (rounds, kills, grenades, bombe) partent en JSON.
  - Les positions partent round par round, en binaire (Float32Array), à 32 images/s, interpolées côté interface.
- `vendor/demoparser/` : le parseur CS2 de demoparser2, embarqué (voir son README).
- `src/` : l'interface, en React + TypeScript.
  - `viewer/render.ts` dessine la carte en Canvas 2D, dans sa propre boucle et sans re-rendu React.
  - `viewer/MapCanvas.tsx` gère le zoom, le déplacement et la sélection.
  - `lib/store.ts` contient l'état (round, tick, lecture) et la boucle de lecture.

## Développement sans la fenêtre Tauri

Ce mode sert à tester l'interface dans un navigateur.

```
cd src-tauri
cargo run --release --bin probe -- <demo.dem> --export ../public/dev-demo
cd ..
npm run dev
```

Ouvre ensuite http://localhost:1420. L'app y charge la démo exportée.

Pour la bibliothèque et le rapport de scouting dans le navigateur :

```
cargo run --release --bin scout_export -- ../public/dev-demo <a.dem> <b.dem> ...
```

Tests du calcul du scouting : `node --test app/tests/` depuis la racine du dépôt.
