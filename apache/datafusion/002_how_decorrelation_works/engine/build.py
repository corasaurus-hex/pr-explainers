#!/usr/bin/env -S uv run --script
#
# /// script
# requires-python = ">=3.14"
# dependencies = []
# ///

"""Build the two browser engines from committed DataFusion source."""

import argparse
import gzip
import hashlib
import json
import os
import shutil
import subprocess
import tarfile
import tempfile
import tomllib
from pathlib import Path

HERE = Path(__file__).resolve().parent
MANIFEST = HERE / "builds.json"
TARGET = "wasm32-unknown-unknown"


def notices(src, metadata):
    # Many crates ship byte-for-byte identical license files.
    groups = {}
    inventory = []
    for package in metadata["packages"]:
        if not package["source"]:
            continue
        label = f"{package['name']} {package['version']}"
        inventory.append(f"{label} — {package['license'] or package['license_file']}")
        root = Path(package["manifest_path"]).parent
        for file in sorted(root.iterdir()):
            if file.is_file() and file.name.upper().startswith(
                ("LICENSE", "NOTICE", "COPYING")
            ):
                note = file.read_text(errors="replace").strip()
                groups.setdefault(note, []).append(label)
    parts = [(src / name).read_text().strip() for name in ("NOTICE.txt", "LICENSE.txt")]
    parts.append("Dependencies of the browser build\n\n" + "\n".join(inventory))
    for text, labels in groups.items():
        parts.append(", ".join(labels) + "\n\n" + text)
    return "\n".join(line.rstrip() for line in "\n\n".join(parts).splitlines()) + "\n"


def build(repo, name, revision, work):
    src = work / name
    src.mkdir()
    commit = subprocess.check_output(
        ["git", "-C", repo, "rev-parse", "--verify", revision + "^{commit}"], text=True
    ).strip()
    with (
        subprocess.Popen(
            ["git", "-C", repo, "archive", "--format=tar", commit],
            stdout=subprocess.PIPE,
        ) as process,
        tarfile.open(fileobj=process.stdout, mode="r|") as archive,
    ):
        archive.extractall(src, filter="data")
    if process.returncode:
        raise RuntimeError(f"Could not export {commit}")

    crate = src / "browser"
    crate.mkdir()
    for file in ("Cargo.toml", "engine.rs"):
        shutil.copy(HERE / file, crate)
    # The formatter is local to the reader. Neither DataFusion revision depends on it.
    pins = (
        (src / "Cargo.lock").read_text() + "\n" + (HERE / "formatter.lock").read_text()
    )
    (crate / "Cargo.lock").write_text(pins)
    (crate / "revision.txt").write_text(commit)
    examples = (HERE.parent / "examples.sql").read_text()
    setup = examples[examples.index("CREATE TABLE students") : examples.index("-- 1. ")]
    (crate / "tables.sql").write_text(setup)

    env = os.environ.copy()
    env.setdefault("CARGO_TARGET_DIR", str(work / "target"))
    env.setdefault("AR_wasm32_unknown_unknown", "llvm-ar")
    # Keep local checkout and Cargo registry paths out of the public modules.
    flags = [
        "--cfg",
        'getrandom_backend="wasm_js"',
        "-C",
        "link-arg=--max-memory=536870912",
        "-C",
        "link-arg=-zstack-size=8388608",
        f"--remap-path-prefix={Path.home()}=/home/build",
        f"--remap-path-prefix={Path(os.environ.get('CARGO_HOME', Path.home() / '.cargo'))}=/cargo",
        f"--remap-path-prefix={work}=/src",
        f"--remap-path-prefix={env['CARGO_TARGET_DIR']}=/target",
    ]
    env["CARGO_ENCODED_RUSTFLAGS"] = "\x1f".join(flags)
    args = {"cwd": crate, "env": env}
    metadata = json.loads(
        subprocess.check_output(
            ["cargo", "metadata", "--format-version", "1", "--filter-platform", TARGET],
            **args,
        )
    )
    locked = {(p["name"], p["version"]) for p in tomllib.loads(pins)["package"]}
    for p in metadata["packages"]:
        if p["source"] and (p["name"], p["version"]) not in locked:
            raise ValueError(f"Unpinned dependency {p['name']} {p['version']}")
    command = ["cargo", "build", "--locked", "--release", "--target", TARGET]
    if name == "draft":
        command.extend(["--features", "explicit-joins"])
    subprocess.run(command, check=True, **args)
    wasm = Path(env["CARGO_TARGET_DIR"]) / TARGET / "release/datafusion_reader.wasm"
    subprocess.run(
        [
            "wasm-bindgen",
            "--target",
            "web",
            "--no-typescript",
            "--remove-name-section",
            "--remove-producers-section",
            "--out-dir",
            crate,
            "--out-name",
            "reader",
            wasm,
        ],
        check=True,
        **args,
    )
    binary = (crate / "reader_bg.wasm").read_bytes()
    for path in (Path.home(), work, Path(env["CARGO_TARGET_DIR"])):
        if str(path).encode() in binary:
            raise ValueError("Local path in browser module")
    payload = gzip.compress(binary, compresslevel=9, mtime=0)
    dest = HERE / name
    dest.mkdir(exist_ok=True)
    shutil.copy(crate / "reader.js", dest)
    (dest / "reader.wasm.gz").write_bytes(payload)
    print(name, commit, len(payload), "compressed bytes")
    return {
        "revision": commit,
        "bytes": len(payload),
        "sha256": hashlib.sha256(binary).hexdigest(),
    }, notices(src, metadata)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "repo", type=Path, help="DataFusion clone containing both commits"
    )
    parser.add_argument("--base", help="replace the pinned upstream revision")
    parser.add_argument("--draft", help="replace the pinned draft revision")
    args = parser.parse_args()
    builds = json.loads(MANIFEST.read_text())
    all_notices = {}
    with tempfile.TemporaryDirectory() as temp:
        for name in ("base", "draft"):
            revision = getattr(args, name) or builds[name]["revision"]
            builds[name], note = build(
                args.repo.resolve(), name, revision, Path(temp).resolve()
            )
            all_notices.setdefault(note, []).append(name)
    (HERE / "notices.txt").write_text(
        "\n".join(
            f"Builds included — {', '.join(names)}\n\n{note}"
            for note, names in all_notices.items()
        )
    )
    MANIFEST.write_text(json.dumps(builds, indent=2) + "\n")


if __name__ == "__main__":
    main()
