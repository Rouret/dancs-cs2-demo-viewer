# Demo export format

DanCS can export a parsed CS2 demo to a folder of JSON and binary files, so you can use the data from any language without parsing the demo yourself. This page describes version 1 of the format.

## Export a demo

You need a [source checkout](../README.md#run-from-source) and Rust. From `app/src-tauri/`:

```powershell
cargo run --release --no-default-features --bin probe -- <demo.dem> --export <folder>
```

The export reads `.dem` files. Extract `.zip` files first.

| File | Contents |
| --- | --- |
| `info.json` | Match, players, rounds and events |
| `round_<n>.bin` | Position and state of every player during a round |
| `vision_<n>.bin` | How far each player can see during a round |

`<n>` is the index of the round in `info.json`, starting at 0. Vision files are only written when the [map geometry](../THIRD_PARTY_NOTICES.md#counter-strike-2-content) is installed.

Use a new folder for each demo. Exporting over an older export does not delete files left from a longer match.

## Conventions

- **Time** is in ticks from the start of the demo. Divide by `tickrate` to get seconds.
- **Players** are referred to by their index in `players`. The index is the same for the whole match.
- **Rounds** are referred to by their index in `rounds`, starting at 0. `Round.num` is the number to display, starting at 1.
- **Positions** are in CS2 world units. Player positions are at the feet.
- **Angles** are in degrees, counterclockwise from the positive X axis.
- **Binary files** contain only little-endian 32-bit floats, including for whole numbers.

## Versions

`formatVersion` changes when a field or file is removed, moved or changes meaning. New JSON fields can be added without changing it, so ignore the fields you do not know. Exports without `formatVersion` predate this page.

## `info.json`

| Field | Type | Description |
| --- | --- | --- |
| `formatVersion` | number | `1` |
| `id`, `fileName` | string | File name of the demo |
| `map` | string | Map name, such as `de_mirage` |
| `tickrate` | number | Ticks per second, `64` |
| `frameStep` | number | Ticks between two frames in round files, `2` |
| `playerFields` | number | Values per player and per frame in round files, `17` |
| `invSlots` | number | Inventory values among them, `8` |
| `server` | string | Server name, or an empty string |
| `players` | array | `{ steamid, name }`, with the SteamID64 as a string |
| `items` | string array | Item names used by round files. Index 0 is an empty string and means no item |
| `rounds`, `kills`, `damages`, `nades`, `bomb` | arrays | See below |
| `sounds`, `smokeShots`, `blinds` | number arrays | See [Flat arrays](#flat-arrays) |

Use `frameStep`, `playerFields` and `invSlots` from the file rather than fixed values.

### `rounds`

Warmup and rounds cancelled by a restart are left out.

| Field | Description |
| --- | --- |
| `num` | Round number, starting at 1 |
| `startTick` | Start of freeze time |
| `freezeEndTick` | End of freeze time |
| `endTick` | The round is decided |
| `officialEndTick` | End of the data for this round |
| `winner` | `CT` or `T` |
| `reason` | Reason given by the game, such as `bomb_exploded` or `ct_killed` |
| `ctTeam`, `tTeam` | Team names, or `CT` and `T` if unknown |
| `scoreCt`, `scoreT` | Score after the round, for the teams playing CT and T in this round |
| `equipCt`, `equipT` | Equipment value of each side, 5 s after freeze time |

### `kills`

| Field | Description |
| --- | --- |
| `tick`, `round` | When the kill happened |
| `attacker`, `victim`, `assister` | Player index, or `null` |
| `weapon` | Internal weapon name, such as `ak47`. These names differ from those in `items` |
| `headshot`, `wallbang`, `throughSmoke`, `noscope` | How the kill was made |
| `attackerBlind` | The attacker was flashed |
| `flashAssist` | The assist came from a flashbang |
| `attackerPos`, `victimPos` | `[x, y, z]`, or `null` |

### `damages`

| Field | Description |
| --- | --- |
| `tick` | When the damage happened |
| `attacker`, `victim` | Player index, or `null` |
| `dmg` | Health lost |
| `weapon` | Internal weapon name |
| `team` | The victim was a teammate of the attacker |

This array has no `round` field and can include damage from outside the listed rounds. Compare `tick` with `startTick` and `officialEndTick`.

### `nades`

| Field | Description |
| --- | --- |
| `kind` | `smoke`, `flash`, `he`, `molotov` (also used for incendiary grenades) or `decoy` |
| `thrower` | Player index, or `null` |
| `round` | Round of the throw |
| `throwTick` | Start of the flight |
| `detonateTick` | Detonation, or `null` if the grenade never went off |
| `endTick` | End of the effect, or `null` if unknown. Same as `detonateTick` for flashbangs and HE grenades |
| `x`, `y`, `z` | Detonation point, or last known position |
| `path` | Flight path, as repeated groups of `tick, x, y, z` |

### `bomb`

| Field | Description |
| --- | --- |
| `kind` | `plant_begin`, `plant`, `defuse_begin`, `defuse` or `explode` |
| `tick` | When the event happened |
| `player` | Player index, or `null` |
| `x`, `y`, `z` | Position of the player. For `defuse` and `explode`, position of the last plant |
| `site` | Bomb site where the player was, `A` or `B`, or an empty string |

Like `damages`, this array has no `round` field and can include events from outside the listed rounds.

### Flat arrays

These arrays hold repeated groups of four numbers.

| Array | Values in each group |
| --- | --- |
| `sounds` | Tick, player, audible radius in world units, `1` for a footstep or `0` for another sound |
| `smokeShots` | Tick, player, index of the smoke in `nades`, yaw of the shot. One group per bullet crossing an active smoke |
| `blinds` | Tick, blinded player, thrower or `-1` if unknown, duration in seconds |

## `round_<n>.bin`

The file starts with two values: the tick of the first frame and the number of frames. The frames follow, each containing every player in the order of `players`, with `playerFields` values per player.

```text
value index = 2 + (frame * playerCount + player) * playerFields + field
tick        = firstTick + frame * frameStep
```

| Field | Description |
| --- | --- |
| 0, 1, 2 | X, Y, Z |
| 3 | Yaw |
| 4 | Health |
| 5 | Armor |
| 6 | Money |
| 7 | Flags |
| 8 | Weapon in hand, as an index in `items` |
| 9 and up | Inventory, `invSlots` indexes in `items`. `0` is an empty slot |

Flags are added together:

| Value | Meaning |
| --- | --- |
| 1 | Alive |
| 2 | Has a helmet |
| 4 | Has a defuse kit |
| 8 | Is defusing |
| 16 | CT side |
| 32 | T side |
| 64 | Crouching |

When flags are 0, the player has no data for that frame: ignore the other values.

## `vision_<n>.bin`

The file starts with five values: the tick of the first frame, the number of frames, the ticks between two frames, the number of rays per player and the field of view in degrees. The frames follow, each containing every player in the order of `players`, with one distance per ray.

```text
value index = 5 + (frame * playerCount + player) * rays + ray
tick        = firstTick + frame * step
angle       = yaw - fov / 2 + ray * fov / (rays - 1)
```

Each distance is how far the player can see in that direction, in world units on the horizontal plane. It stops at walls and smokes, and at 2,500 units. All distances are 0 for a player who is dead or absent. Yaw comes from the round file at the same tick.

Vision is an approximation computed by DanCS, not data recorded in the demo.

## Example

This Python script needs no package. It prints each player's position, health and weapon at the end of the first freeze time.

```python
import json
import struct
import sys
from pathlib import Path

folder = Path(sys.argv[1])
info = json.loads((folder / "info.json").read_text(encoding="utf-8"))
if info.get("formatVersion") != 1:
    sys.exit("Unsupported export version")

data = (folder / "round_0.bin").read_bytes()
values = struct.unpack(f"<{len(data) // 4}f", data)
first_tick, frame_count = int(values[0]), int(values[1])

tick = info["rounds"][0]["freezeEndTick"]
frame = min((tick - first_tick) // info["frameStep"], frame_count - 1)

for index, player in enumerate(info["players"]):
    start = 2 + (frame * len(info["players"]) + index) * info["playerFields"]
    x, y, z, yaw, health, armor, money, flags, weapon = values[start : start + 9]
    if int(flags) & 1:
        side = "CT" if int(flags) & 16 else "T"
        print(side, player["name"], round(x), round(y), round(z), int(health), info["items"][int(weapon)])
```
