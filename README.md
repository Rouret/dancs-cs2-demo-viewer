# Analyse des démos Vitality (CS2)

## 1. À installer (une seule fois)

Dans un terminal PowerShell :

```powershell
winget install Python.Python.3.12
winget install 7zip.7zip
```

Puis **ferme et rouvre le terminal**, va dans ce dossier et crée l'environnement Python :

```powershell
cd $HOME\Documents\cs
py install 3.13          # demoparser2 n'existe pas encore pour Python 3.15
py -V:3.13 -m venv .venv
.venv\Scripts\Activate.ps1
pip install -r requirements.txt
```

Si `Activate.ps1` est refusé : `Set-ExecutionPolicy -Scope CurrentUser RemoteSigned` (une seule fois).

Déjà présents sur le PC : Git, VS Code (ajoute l'extension « Python » de Microsoft).

## 2. Préparer les données

Les archives HLTV (`.rar`) vont dans `demos/`. Puis, environnement activé :

```powershell
python scripts/extract_archives.py   # demos/*.rar  -> data/demos/<match>/*.dem
python scripts/parse_demos.py        # *.dem        -> data/parsed/<match>__<map>/*.parquet
```

Les deux scripts sautent ce qui est déjà fait : relance-les après chaque nouveau téléchargement.

## 3. Analyses

| Script | Exemple | Ce que ça donne |
|---|---|---|
| `heatmap.py` | `python scripts/heatmap.py dust2 --side CT` | Où Vitality tue / meurt, sur le radar |
| `patterns.py` | `python scripts/patterns.py dust2 --side T` | Patterns de rounds découverts sans connaissance de la map (voir l'en-tête du script) |
| `weak_spots.py` | `python scripts/weak_spots.py dust2 --side CT` | Zones × moments du round où Vitality perd ses duels, et duels d'ouverture |

Résultats dans `output/`. Les zones sont les callouts du jeu (`LongA`, `BombsiteB`, `TSpawn`…).

**Fonds de radar** : `python scripts/extract_radars.py` les extrait de ton installation CS2
(Steam) vers `assets/radars/`. À relancer si Valve modifie une map.

**Changer d'équipe** : `TEAM` dans `scripts/common.py`.

## Limites connues

- Pas de distinction eco / full buy pour l'instant : les rounds d'eco se mélangent aux strats.
- Nuke et Vertigo ont deux étages : la heatmap les superpose.
- Moins de ~8 duels dans une case = du hasard, pas une tendance.

## Images à partager (sur un match, une map ou une liste de démos)

Sélection commune : `--match <morceau du nom>`, `--map dust2`, `--demos <dossiers>` ; `--label` = dossier de sortie dans `output/`.

```
python scripts/entries.py --match pro-league-season-24-vitality-vs-mouz --label finale_epl_mouz
python scripts/paths.py   --match pro-league-season-24-vitality-vs-mouz --label finale_epl_mouz   # --phases 0 15 35 115
python scripts/smokes.py  --match pro-league-season-24-vitality-vs-mouz --label finale_epl_mouz
```

- `entries.py` : premier duel de chaque round, par côté (image + liste `entries.csv` / `entries.txt`)
- `paths.py` : chemins des joueurs par phase du round, une couleur par joueur
- `smokes.py` : heatmap des smokes (point d'éclatement), par côté (+ `smokes.csv`)
- `player_card.py` : fiche d'identité d'un joueur (8 axes en percentiles + stats + où il joue) ; `--player ZywOo --vs woxic` pour comparer
- `awards.py` : les awards fun d'une game (marathonien, kangourou, hit & run, artificier, recharge compulsive, wallbangs, clutchs...), une image par map
- `tweet_ruche.py` : le kit tweet d'awards en DA « la ruche », en anglais, un par match (stats cumulées sur tout le BO), dans `tweet_<match>/` : `1_ruche.png` (le tweet, 6 awards), `2_ruche_complete.png` (la réponse, les 12 mêmes awards avec les 2es) et `tweet.txt` (texte sobre). Comptes X des équipes : `HANDLES` dans le script
- `awards_styles.py` : autres styles des awards à tester (`--styles poster affiche trio une etiquette riso ruche ruche_complete`)
- `render.py` + `templates/` : rendu des visuels en HTML/CSS capturé en PNG 3200x1800 (Playwright)
