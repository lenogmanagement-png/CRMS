#!/usr/bin/env python3
"""Save the existing Codex home while its original process is still running.

Future launches use the persistent CODEX_HOME directly. A lock and takeover
marker prevent the temporary saver from overwriting that new live home.
"""

import argparse
from contextlib import closing
import fcntl
import json
import os
from pathlib import Path
import re
import shutil
import sqlite3
import time


WORKSPACE = Path(__file__).resolve().parents[1]
SOURCE = Path.home() / ".codex"
DESTINATION = WORKSPACE / ".local/state/codex"
TAKEOVER = DESTINATION / ".using-persistent-home"
OWNER = DESTINATION / ".original-process.json"


def process_identity(pid):
    try:
        fields = (Path("/proc") / str(pid) / "stat").read_text().rsplit(")", 1)[1].split()
        return {"pid": pid, "start_time": fields[19],
                "boot_id": Path("/proc/sys/kernel/random/boot_id").read_text().strip()}
    except FileNotFoundError:
        return None


def alive(identity):
    return identity is not None and process_identity(identity["pid"]) == identity


def copy_file(source, destination):
    destination.parent.mkdir(parents=True, exist_ok=True)
    if destination.exists():
        old, new = destination.stat(), source.stat()
        if (old.st_size, old.st_mtime_ns) == (new.st_size, new.st_mtime_ns):
            return
    temporary = destination.with_name(destination.name + ".saving")
    shutil.copy2(source, temporary)
    temporary.chmod(0o600)
    temporary.replace(destination)


def copy_tree(source, destination):
    if source.is_dir():
        for entry in source.rglob("*"):
            if entry.is_file():
                copy_file(entry, destination / entry.relative_to(source))


def snapshot(initial=False):
    for name in ("auth.json", "history.jsonl", "session_index.jsonl", "installation_id"):
        source = SOURCE / name
        if source.is_file():
            copy_file(source, DESTINATION / name)

    source_config = SOURCE / "config.toml"
    if source_config.is_file():
        config = source_config.read_text()
        # File credentials remain available when this Replit VM is recreated.
        if re.search(r"(?m)^cli_auth_credentials_store\s*=", config):
            config = re.sub(r'(?m)^cli_auth_credentials_store\s*=.*$',
                            'cli_auth_credentials_store = "file"', config)
        else:
            config = 'cli_auth_credentials_store = "file"\n' + config
        temporary = DESTINATION / "config.toml.saving"
        temporary.write_text(config)
        temporary.chmod(0o600)
        temporary.replace(DESTINATION / "config.toml")

    copy_tree(SOURCE / "sessions", DESTINATION / "sessions")
    # Back up live SQLite databases through SQLite, including committed WAL data.
    for source in SOURCE.glob("*.sqlite"):
        if not source.name.startswith(("state_", "thread_history_", "memories_")):
            continue
        temporary = DESTINATION / (source.name + ".saving")
        with closing(sqlite3.connect(source.as_uri() + "?mode=ro", uri=True)) as original:
            with closing(sqlite3.connect(temporary)) as saved:
                original.backup(saved, pages=256)
                # The original absolute transcript paths will disappear on reboot.
                if source.name.startswith("state_"):
                    prefix = str(SOURCE) + "/"
                    replacement = str(DESTINATION) + "/"
                    for table in ("threads", "rollout_migration_skipped_rollouts"):
                        if saved.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?",
                                         (table,)).fetchone():
                            saved.execute(
                                f'UPDATE "{table}" SET rollout_path = ? || substr(rollout_path, ?) '
                                'WHERE substr(rollout_path, 1, ?) = ?',
                                (replacement, len(prefix) + 1, len(prefix), prefix))
                    saved.commit()
        temporary.chmod(0o600)
        temporary.replace(DESTINATION / source.name)

    if initial:
        for name in ("skills", "plugins"):
            source = SOURCE / name
            if source.is_dir():
                shutil.copytree(source, DESTINATION / name, dirs_exist_ok=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--watch", type=int, metavar="ORIGINAL_PID")
    parser.add_argument("--takeover", action="store_true")
    options = parser.parse_args()
    owner = process_identity(options.watch) if options.watch else None
    os.umask(0o077)
    DESTINATION.mkdir(parents=True, exist_ok=True, mode=0o700)
    DESTINATION.chmod(0o700)

    with (DESTINATION / ".migration.lock").open("a") as lock:
        while True:
            fcntl.flock(lock, fcntl.LOCK_EX)
            try:
                if TAKEOVER.exists():
                    return
                if options.takeover:
                    if OWNER.exists() and alive(json.loads(OWNER.read_text())):
                        snapshot()
                    TAKEOVER.touch(mode=0o600)
                    return
                if options.watch:
                    OWNER.write_text(json.dumps(owner))
                snapshot(initial=not options.watch)
            finally:
                fcntl.flock(lock, fcntl.LOCK_UN)
            if not options.watch or not alive(owner):
                return
            time.sleep(5)


if __name__ == "__main__":
    main()
