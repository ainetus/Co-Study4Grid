# Copyright (c) 2025-2026, RTE (https://www.rte-france.com)
# This Source Code Form is subject to the terms of the Mozilla Public License, version 2.0.
# If a copy of the Mozilla Public License, version 2.0 was not distributed with this file,
# you can obtain one at http://mozilla.org/MPL/2.0/.
# SPDX-License-Identifier: MPL-2.0

"""Memory / CPU cost of one Game Mode player, and of K players in parallel.

Backs ``docs/architecture/multi-player-space-design.md``. Each simulated player owns
one backend process (the "one worker per player" shape): the script starts
K uvicorn backends, optionally pinned with ``taskset`` to the same CPUs to
mimic the HuggingFace free tier (2 vCPU), and drives each one through the
requests the Game Mode frontend sends for a study:

  config        POST /api/config                    (network load + env + NAD prefetch)
  base          GET  branches / voltage-levels / nominal-voltages /
                     network-diagram?format=text / voltage-level-substations
                     / context-map                     (fired together, as App does)
  n1            POST /api/contingency-diagram-patch
  step1         POST /api/run-analysis-step1
  step2         POST /api/run-analysis-step2        (NDJSON stream, drained)
  action        POST /api/action-variant-diagram-patch   (top suggested action)
  manual        POST /api/simulate-manual-action    (two more suggested actions)
  sld           POST /api/n-sld                     (a voltage level of the contingency)

then loads a second study (the game reloads the network at every study) to
see whether the footprint keeps growing.

Per phase and per player it records wall time, CPU seconds (the backend's
own utime+stime, threads included) and, from ``/proc/<pid>/smaps_rollup``,
RSS and PSS at the end of the phase plus the peak RSS seen while it ran.
PSS splits shared pages (the native libraries every worker maps) between
the processes, so the PSS sum is what a memory cgroup charges for K workers.

Run it from a COPY of the app, never against the operator's own backend:
POST /api/config replaces the study of whoever is using that backend. ::

    APP=$(mktemp -d)/app && mkdir -p $APP
    rsync -a --exclude __pycache__ --exclude tests expert_backend config.default.json $APP/
    ln -s "$PWD/data" $APP/data
    python benchmarks/bench_multi_player.py --app-root $APP --python <venv>/bin/python \\
        --players 1 --cpus 0,2 --out single.json
    python benchmarks/bench_multi_player.py --app-root $APP --python <venv>/bin/python \\
        --players 3 --cpus 0,2 --stagger 0 --out three.json

Linux only (``/proc``); stdlib only, so it runs under any interpreter.
"""
from __future__ import annotations

import argparse
import json
import os
import signal
import subprocess
import sys
import threading
import time
import urllib.error
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

GRIDS = {
    # Contingencies are the Game Mode "High" presets (frontend/src/game/presets.ts).
    "fr225_400": {
        "network_path": "data/pypsa_eur_fr225_400/network.xiidm",
        "action_file_path": "data/pypsa_eur_fr225_400/actions.json",
        "layout_path": "data/pypsa_eur_fr225_400/grid_layout.json",
        "studies": ["relation_8417719_a-225", "merged_way_1458387157-225_1",
                    "relation_7013974-225", "way_1463717755-225"],
    },
    # The "Medium" (default) tier: the pan-European grid. Needs the
    # decompressed network.xiidm next to its zip (the Dockerfile extracts it).
    "eur": {
        "network_path": "data/pypsa_eur_eur220_225_380_400/network.xiidm",
        "action_file_path": "data/pypsa_eur_eur220_225_380_400/actions.json",
        "layout_path": "data/pypsa_eur_eur220_225_380_400/grid_layout.json",
        "studies": ["relation_8423570-225", "relation_13164355-380", "way_170479605-400"],
    },
}

CLK_TCK = os.sysconf("SC_CLK_TCK")
PAGE_KB = os.sysconf("SC_PAGE_SIZE") // 1024


# ----------------------------------------------------------------------------
# /proc sampling
# ----------------------------------------------------------------------------

def _tree(pid: int) -> list[int]:
    """pid and every descendant (graphviz `dot`, reassessment workers, …)."""
    out, todo = [], [pid]
    while todo:
        p = todo.pop()
        out.append(p)
        try:
            with open(f"/proc/{p}/task/{p}/children") as f:
                todo.extend(int(c) for c in f.read().split())
        except OSError:
            pass
    return out


def _cpu_s(pid: int) -> float:
    """utime+stime of pid and its live descendants, plus reaped children."""
    total = 0.0
    for p in _tree(pid):
        try:
            with open(f"/proc/{p}/stat") as f:
                fields = f.read().rsplit(")", 1)[1].split()
        except OSError:
            continue
        # fields[0] is state (field 3); utime/stime are fields 14/15,
        # cutime/cstime 16/17 → indices 11..14 here.
        total += sum(int(x) for x in fields[11:15]) / CLK_TCK
    return total


def _mem_mb(pid: int) -> tuple[float, float]:
    """(RSS, PSS) in MB summed over the process tree."""
    rss = pss = 0
    for p in _tree(pid):
        try:
            with open(f"/proc/{p}/smaps_rollup") as f:
                for line in f:
                    if line.startswith("Rss:"):
                        rss += int(line.split()[1])
                    elif line.startswith("Pss:"):
                        pss += int(line.split()[1])
        except OSError:
            continue
    return rss / 1024, pss / 1024


class Sampler(threading.Thread):
    """Tracks the peak RSS of one backend between two `mark()` calls."""

    def __init__(self, pid: int, period: float = 0.25):
        super().__init__(daemon=True)
        self.pid, self.period = pid, period
        self.peak = 0.0
        self._stop = threading.Event()
        self._lock = threading.Lock()

    def run(self) -> None:
        while not self._stop.is_set():
            rss, _ = _mem_mb(self.pid)
            with self._lock:
                self.peak = max(self.peak, rss)
            self._stop.wait(self.period)

    def take_peak(self) -> float:
        with self._lock:
            peak, self.peak = self.peak, 0.0
        return peak

    def stop(self) -> None:
        self._stop.set()


# ----------------------------------------------------------------------------
# HTTP helpers (stdlib only)
# ----------------------------------------------------------------------------

def _req(base: str, method: str, path: str, body: dict | None = None,
         timeout: float = 900, stream: bool = False):
    data = json.dumps(body).encode() if body is not None else None
    req = urllib.request.Request(base + path, data=data, method=method,
                                 headers={"Content-Type": "application/json",
                                          "Accept-Encoding": "identity"})
    with urllib.request.urlopen(req, timeout=timeout) as r:
        if stream:
            events = []
            for line in r:
                line = line.strip()
                if line:
                    events.append(json.loads(line))
            return events
        raw = r.read()
    try:
        return json.loads(raw)
    except ValueError:
        return {"_bytes": len(raw)}


def _wait_up(base: str, proc: subprocess.Popen, timeout: float = 300) -> None:
    t0 = time.time()
    while time.time() - t0 < timeout:
        if proc.poll() is not None:
            raise RuntimeError(f"backend {base} exited with {proc.returncode}")
        try:
            _req(base, "GET", "/api/models", timeout=5)
            return
        except (urllib.error.URLError, ConnectionError, OSError):
            time.sleep(0.5)
    raise TimeoutError(f"backend {base} not up after {timeout}s")


# ----------------------------------------------------------------------------
# One player
# ----------------------------------------------------------------------------

class Player:
    def __init__(self, idx: int, base: str, proc: subprocess.Popen, grid: dict, config: dict):
        self.idx, self.base, self.proc, self.grid = idx, base, proc, grid
        self.config = config  # the /api/config body, minus the grid paths
        self.sampler = Sampler(proc.pid)
        self.phases: list[dict] = []

    def _phase(self, name: str, fn):
        cpu0, t0 = _cpu_s(self.proc.pid), time.perf_counter()
        self.sampler.take_peak()
        err = None
        try:
            ret = fn()
        except Exception as e:  # recorded, the run goes on
            ret, err = None, f"{type(e).__name__}: {e}"
        wall = time.perf_counter() - t0
        cpu = _cpu_s(self.proc.pid) - cpu0
        rss, pss = _mem_mb(self.proc.pid)
        self.phases.append({
            "phase": name, "wall_s": round(wall, 2), "cpu_s": round(cpu, 2),
            "rss_mb": round(rss), "pss_mb": round(pss),
            "peak_rss_mb": round(max(self.sampler.take_peak(), rss)),
            **({"error": err} if err else {}),
        })
        print(f"  p{self.idx} {name:<8} wall {wall:6.1f}s cpu {cpu:6.1f}s "
              f"rss {rss:6.0f} pss {pss:6.0f} MB{'  ERR ' + err if err else ''}",
              flush=True)
        return ret

    def play(self, studies: list[str], n_manual: int = 2) -> None:
        base, g = self.base, self.grid
        cfg = self.config
        rss, pss = _mem_mb(self.proc.pid)
        self.phases.append({"phase": "idle", "wall_s": 0, "cpu_s": round(_cpu_s(self.proc.pid), 2),
                            "rss_mb": round(rss), "pss_mb": round(pss), "peak_rss_mb": round(rss)})
        print(f"  p{self.idx} idle     rss {rss:6.0f} pss {pss:6.0f} MB", flush=True)
        for k, contingency in enumerate(studies):
            sfx = f"#{k + 1}"
            body = {**cfg, "network_path": g["network_path"],
                    "action_file_path": g["action_file_path"],
                    "layout_path": g["layout_path"]}
            self._phase("config" + sfx, lambda: _req(base, "POST", "/api/config", body))

            def _base():
                paths = ["/api/branches", "/api/voltage-levels", "/api/nominal-voltages",
                         "/api/network-diagram?format=text", "/api/voltage-level-substations",
                         "/api/context-map"]
                with ThreadPoolExecutor(len(paths)) as ex:
                    return list(ex.map(lambda p: _req(base, "GET", p), paths))
            self._phase("base" + sfx, _base)

            ce = [contingency]
            self._phase("n1" + sfx, lambda: _req(base, "POST", "/api/contingency-diagram-patch",
                                                 {"disconnected_elements": ce}))
            s1 = self._phase("step1" + sfx, lambda: _req(base, "POST", "/api/run-analysis-step1",
                                                         {"disconnected_elements": ce})) or {}
            overloads = s1.get("lines_overloaded", [])
            events = self._phase("step2" + sfx, lambda: _req(
                base, "POST", "/api/run-analysis-step2",
                {"selected_overloads": overloads, "all_overloads": overloads},
                stream=True)) or []
            result = next((e for e in events if e.get("type") == "result"), {})
            action_ids = list((result.get("actions") or {}).keys())
            if action_ids:
                self._phase("action" + sfx, lambda: _req(
                    base, "POST", "/api/action-variant-diagram-patch",
                    {"action_id": action_ids[0]}))
                for a in action_ids[1:1 + n_manual]:
                    self._phase("manual" + sfx, lambda a=a: _req(
                        base, "POST", "/api/simulate-manual-action",
                        {"action_id": a, "disconnected_elements": ce,
                         "lines_overloaded": overloads}))
            vls = _req(base, "GET", f"/api/element-voltage-levels?element_id={contingency}")
            vl_ids = vls.get("voltage_level_ids") or []
            if vl_ids:
                self._phase("sld" + sfx, lambda: _req(base, "POST", "/api/n-sld",
                                                      {"voltage_level_id": vl_ids[0]}))


# ----------------------------------------------------------------------------
# Driver
# ----------------------------------------------------------------------------

def _start_backend(args, port: int) -> subprocess.Popen:
    cmd = [args.python, "-m", "uvicorn", "expert_backend.main:app",
           "--host", "127.0.0.1", "--port", str(port), "--log-level", "warning"]
    if args.cpus:
        cmd = ["taskset", "-c", args.cpus] + cmd
    env = {**os.environ, "EXPERT_OP4GRID_REASSESSMENT_PARALLEL": "0",
           "COSTUDY4GRID_LOCKDOWN": "1", "PYTHONUNBUFFERED": "1"}
    log = open(Path(args.log_dir) / f"backend_{port}.log", "w")
    return subprocess.Popen(cmd, cwd=args.app_root, env=env, stdout=log,
                            stderr=subprocess.STDOUT, start_new_session=True)


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    ap.add_argument("--app-root", required=True, help="copy of the app (expert_backend/, data/, config.default.json)")
    ap.add_argument("--python", default=sys.executable)
    ap.add_argument("--players", type=int, default=1)
    ap.add_argument("--grid", choices=sorted(GRIDS), default="fr225_400")
    ap.add_argument("--studies", type=int, default=2, help="studies played in a row by each player")
    ap.add_argument("--cpus", default="", help="taskset CPU list shared by every backend, e.g. 0,2")
    ap.add_argument("--stagger", type=float, default=0.0, help="seconds between two players' starts")
    ap.add_argument("--port", type=int, default=8711)
    ap.add_argument("--set", default="{}",
                    help='JSON merged into the /api/config body, e.g. \'{"compute_overflow_graph": false}\'')
    ap.add_argument("--log-dir", default=".")
    ap.add_argument("--out", default="")
    args = ap.parse_args()

    grid = GRIDS[args.grid]
    # The bundled first-run settings, as the Space's GET /api/user-config serves them.
    config = {**json.loads((Path(args.app_root) / "config.default.json").read_text()),
              **json.loads(args.set)}
    procs = [_start_backend(args, args.port + i) for i in range(args.players)]
    players: list[Player] = []
    try:
        for i, p in enumerate(procs):
            base = f"http://127.0.0.1:{args.port + i}"
            t0 = time.perf_counter()
            _wait_up(base, p)
            print(f"backend {base} up in {time.perf_counter() - t0:.1f}s", flush=True)
            pl = Player(i, base, p, grid, config)
            pl.sampler.start()
            players.append(pl)
        studies = (grid["studies"] * 2)[:args.studies]

        def _run(pl: Player):
            time.sleep(pl.idx * args.stagger)
            # Each player starts on a different study, as a lobby would hand them out.
            pl.play(studies[pl.idx % len(studies):] + studies[:pl.idx % len(studies)])
        with ThreadPoolExecutor(len(players)) as ex:
            list(ex.map(_run, players))

        report = {"players": args.players, "grid": args.grid, "cpus": args.cpus,
                  "stagger_s": args.stagger,
                  "per_player": [{"player": pl.idx, "phases": pl.phases} for pl in players],
                  "total_pss_mb_end": round(sum(_mem_mb(p.pid)[1] for p in procs))}
        if args.out:
            Path(args.out).write_text(json.dumps(report, indent=2))
        print(f"total PSS at end: {report['total_pss_mb_end']} MB")
    finally:
        for pl in players:
            pl.sampler.stop()
        for p in procs:
            try:
                os.killpg(p.pid, signal.SIGTERM)
            except ProcessLookupError:
                pass
        for p in procs:
            try:
                p.wait(timeout=20)
            except subprocess.TimeoutExpired:
                os.killpg(p.pid, signal.SIGKILL)
    return 0


if __name__ == "__main__":
    sys.exit(main())
