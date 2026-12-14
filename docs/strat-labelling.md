# Strategy labelling

This experimental pipeline describes the T-side strategy of each round, to measure how varied a team is and help prepare against it. It only covers Mirage, the one map with zones and settings in the current taxonomy.

The exact thresholds are in the latest file in [`data/taxonomy/`](../data/taxonomy/), currently `v3.json`. That file takes precedence over this document.

## 1. Dimensions

A round is described along several independent dimensions.

- **Computed** dimensions follow a fixed rule and are never labelled by hand: `finalSite`, `mapControl`, `buy`, `roundAltered`.
- **Judged** dimensions need a human decision: `tempo`, `executeType`, `split`, `fake`, `lurk`, `rotate`, `confidence`, `skip`. The rules only propose a value.

Labelling a computed dimension by hand would only copy the rule, so models are trained on judged dimensions only.

## 2. Labelling guide

Times are in seconds from the end of freeze time.

**Engagement** is the reference point for the other dimensions. It is the first moment when at least two living T players, and more than half of those alive, are in the area of one site, with at least one on the site itself. A bomb plant also counts. The first engagement is the reference even if the round ends on the other site.

| Dimension | Values and guidance |
| --- | --- |
| `tempo` | `rush`: engagement before 25 s. `fast`: before 45 s. `default`: before 80 s. `slow`: later. |
| `executeType` | `fullExec`: prepared entry with smokes thrown beforehand. `contact`: entry against a set defense without prior smokes. `mapTake`: site won through map control, with at most one CT left to defend it. `none`: no engagement. |
| `split` | At least two accesses with at least two T players each, entering within 8 s. Independent of `executeType`. |
| `fake` | In the 30 s before engagement, at least two pieces of utility or two T players on the other site. `utilityHeavy` means three or more pieces of utility. |
| `lurk` | One T player alone for at least 15 s on the approach to the other site. |
| `rotate` | After 40 s, at least three T players move from one site's approach to the other's. |
| `finalSite` | Site of the plant, otherwise site of the engagement. |
| `mapControl` | Control zones held for at least 5 s in total, up to 5 s before engagement. |
| `roundAltered` | First event that changed the round before engagement: `earlyPickT`, `earlyPickCT`, `ctPush` or `manAdvantage`. |
| `confidence` | `unsure` after hesitating for more than 5 s on any dimension. |
| `skip` | The round cannot be labelled. |

Label what was played, not what was probably intended. If an early kill stops a strategy, label the round as it unfolded.

| Situation | Label |
| --- | --- |
| A rush dies at a single entry without utility | `tempo=rush`, `executeType=contact` |
| An A execute fails and the survivors plant on B | `finalSite=B`, `rotate=true`, no `fake` |
| Utility on A, then a B plant 40 s later | No `fake`: the delay is over 30 s |
| Full save without engagement | `executeType=none`, or `skip` if nothing is readable |

## 3. Pipeline

Build the binary that reads round boundaries the same way as the app. From `app/src-tauri/`:

```powershell
cargo build --release --features dev-tools --bin round_keys
```

Then, from the repository root:

| Step | Command | Result |
| --- | --- | --- |
| Ingest | `python scripts/ingest_strats.py --src <folder> --map mirage` | Rounds and T positions at 4 Hz, with their zone |
| Propose | `python scripts/autolabel.py` | Rule-based proposals in `data/labels.db` |
| Select | `python scripts/select_batch.py` | A batch of rounds to label |
| Migrate | `python scripts/migrate_labels.py --to <version>` | Human labels converted to a newer taxonomy |
| Evaluate | `python scripts/train_strats.py` | A model compared with the rules |

The header of `ingest_strats.py` describes the expected demo folders. Map zones are in `data/zones/` and can be drawn in the app with F3. `check_zones.py` reports gaps and overlaps.

The repository does not currently include an interface for entering human labels.

## 4. Storage and migrations

A round is identified by the SHA-256 of its demo and the tick at which freeze time ends. Round numbers are for display only, because warmups and restarts can shift them.

Labels live in the SQLite database `data/labels.db`, one row per round and dimension. Human labels are append-only: the current label is the latest `human` or `migrated` row for that taxonomy version. `data/labels/human.jsonl` is a versioned export of human labels; no script imports it.

To change the taxonomy, add a new version with a `migration` block instead of editing an existing one. Values that cannot be converted are dropped, so those rounds need to be labelled again.

## 5. Batches and evaluation

`select_batch.py` draws a random sample stratified by T team and buy type. By default, a batch has 150 rounds, at most 15 per match, including 15 blind rounds. Blind rounds are meant to be labelled without seeing the proposal, to measure how much proposals influence the labels.

`train_strats.py` trains one gradient boosting classifier per judged dimension. It cross-validates by match, so that rounds from the same match never appear in both training and test data, and prints the score of the rules next to that of the model. It saves no model.
