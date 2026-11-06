import argparse
import re
from pathlib import Path

from huggingface_hub import HfApi, hf_hub_download

REPO_ID = "cs2povarchive/cs2-demos"
DEFAULT_EVENT = "iem_cologne_major_2026"
DEFAULT_OUT = Path(__file__).resolve().parent.parent / "demos" / "hf"
DUPLICATE_SUFFIX = re.compile(r"\(\d+\)\.dem$")


def list_demos(api: HfApi, revision: str, event: str, maps: list[str]) -> list[tuple[str, int]]:
    files = api.list_repo_tree(REPO_ID, repo_type="dataset", revision=revision, path_in_repo=event, recursive=True)
    demos = []
    for entry in files:
        path = getattr(entry, "path", "")
        if not path.endswith(".dem") or DUPLICATE_SUFFIX.search(path):
            continue
        name = path.rsplit("/", 1)[-1]
        if maps and not any(f"-{m}" in name for m in maps):
            continue
        demos.append((path, getattr(entry, "size", 0) or 0))
    return sorted(demos)


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--event", default=DEFAULT_EVENT)
    parser.add_argument("--maps", nargs="*", default=[], help="ex: mirage inferno (vide = toutes)")
    parser.add_argument("--out", type=Path, default=DEFAULT_OUT)
    parser.add_argument("--dry-run", action="store_true")
    args = parser.parse_args()

    api = HfApi()
    revision = api.dataset_info(REPO_ID).sha
    demos = list_demos(api, revision, args.event, args.maps)
    total_gb = sum(size for _, size in demos) / 1e9
    print(f"revision {revision}")
    print(f"{len(demos)} demos, {total_gb:.1f} Go")

    if args.dry_run:
        for path, size in demos:
            print(f"  {size / 1e6:8.0f} Mo  {path}")
        return

    args.out.mkdir(parents=True, exist_ok=True)
    (args.out / "REVISION").write_text(f"{REPO_ID}@{revision}\n")
    for index, (path, _) in enumerate(demos, start=1):
        print(f"[{index}/{len(demos)}] {path}")
        hf_hub_download(REPO_ID, path, repo_type="dataset", revision=revision, local_dir=args.out)


if __name__ == "__main__":
    main()
