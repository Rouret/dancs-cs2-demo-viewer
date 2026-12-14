# Analysis scripts

Python scripts that extract data from CS2 demos, look for patterns and render images. They are independent of the desktop app. Their comments and command-line help are in French.

## Set up

Install the environment as described in [Run from source](../README.md#run-from-source), then run every command from the repository root. Rendering images from HTML templates also needs a browser:

```powershell
playwright install chromium
```

## Prepare the data

Put `.dem` files in `data/demos/<match>/`, or put `.rar` archives in `demos/` and extract them (requires 7-Zip):

```powershell
python scripts/extract_archives.py
python scripts/parse_demos.py
```

Parsed data goes to `data/parsed/`. Both scripts skip work already done.

Most scripts analyze one team, set by `TEAM` in `scripts/common.py`. Results go to `output/`.

## Analyze a team on a map

These scripts take a map name, for example `python scripts/duels.py dust2 --side CT`.

| Script | Result |
| --- | --- |
| `heatmap.py` | Kill and death positions |
| `weak_spots.py` | Areas and moments where the team loses its duels |
| `duels.py` | Similar lost duels, grouped and ranked by cost |
| `patterns.py` | Recurring round patterns, found without map knowledge |
| `throws.py` | Rounds lost from a winning position |
| `anatomy.py` | Causes of deaths in those rounds |

`wp_model.py` trains the round win probability model that some of these scripts rely on.

## Render images

Select demos with `--match <part of the name>`, `--map <map>` or `--demos <folders>`. `--label` names the output folder.

```powershell
python scripts/smokes.py --map dust2 --label dust2
```

| Script | Result |
| --- | --- |
| `entries.py` | First duel of each round |
| `paths.py` | Player paths by phase of the round |
| `smokes.py` | Smoke positions and how often each spot is used |
| `player_card.py` | Player profile, compared with other players in the demos |
| `awards.py` | Match awards |
| `awards_styles.py` | Other visual styles for the awards |
| `tweet_ruche.py` | Awards images and text for a social media post |

## Maintain the app's assets

| Script | Result |
| --- | --- |
| `download_geometry.py` | Map collision meshes, in `app/geometry/` |
| `extract_icons.py` | Game icons, from a local CS2 installation |
| `extract_radars.py` | Radar images, from a local CS2 installation, in `app/public/radars/` |

See [Counter-Strike 2 content](../THIRD_PARTY_NOTICES.md#counter-strike-2-content) if CS2 is not in the default Steam folder.

## Classify strategies

See [Strategy labelling](../docs/strat-labelling.md).

## Limits

- `heatmap.py` overlays the two floors of Nuke and Vertigo.
- Results based on fewer than about eight duels are mostly noise.
