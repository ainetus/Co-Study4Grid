# Copyright (c) 2025-2026, RTE (https://www.rte-france.com)
# This Source Code Form is subject to the terms of the Mozilla Public License, version 2.0.
# If a copy of the Mozilla Public License, version 2.0 was not distributed with this file,
# you can obtain one at http://mozilla.org/MPL/2.0/.
# SPDX-License-Identifier: MPL-2.0
# This file is part of Co-Study4Grid a Power Grid Study tool Assistant Interface.
"""An interaction log as a replay reads it: its entries by element id, cut
where the app was opened again, and what each part starts from.

Pure: no browser, no server. docs/features/interaction-logging.md is the
contract of every entry.
"""
from __future__ import annotations

import json
import re
from bisect import bisect_left
from dataclasses import dataclass, field
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

Entry = dict[str, Any]

# What a study's log opens with, before the view it starts in.
STUDY_LOADS = ("study_load_requested", "settings_applied", "game_study_started")

# How long the pointer rests before a hover text counts as read
# (frontend/src/utils/screenLog.ts, overflow_gestures.py).
REST_MS = 600


def ms(timestamp: str) -> int:
    """An entry's timestamp, in ms since the epoch."""
    moment = datetime.fromisoformat(timestamp.replace("Z", "+00:00"))
    return round(moment.timestamp() * 1000)


def iso(at: int) -> str:
    """The other way round, as ``Date.toISOString`` writes it."""
    moment = datetime.fromtimestamp(at / 1000, tz=timezone.utc)
    return f"{moment:%Y-%m-%dT%H:%M:%S}.{at % 1000:03d}Z"


def _by_id(value: Any, ids: dict[str, str]) -> Any:
    """``value`` with the elements it names back to their ids."""
    if isinstance(value, str):
        if value in ids:
            return ids[value]
        parts = [part.strip() for part in value.split("+")]
        if len(parts) > 1 and any(part in ids for part in parts):
            return "+".join(ids.get(part, part) for part in parts)
        return value
    if isinstance(value, list):
        return [_by_id(item, ids) for item in value]
    if isinstance(value, dict):
        return {_by_id(key, ids): _by_id(item, ids) for key, item in value.items()}
    return value


def with_element_ids(entry: Entry) -> Entry:
    """The entry with its elements read by id again (``withElementIds``)."""
    ids = entry.get("ids")
    if not ids:
        return entry
    rest = {key: value for key, value in entry.items() if key != "ids"}
    return {**rest, "details": _by_id(entry["details"], ids)}


def read_log(path: str | Path) -> list[Entry]:
    """The entries of a saved log, by element id: a session folder or its
    ``interaction_log.json`` / ``session.json``, a game's exported log or its
    record on the server."""
    source = Path(path)
    if source.is_dir():
        source = source / "interaction_log.json"
    content = json.loads(source.read_text(encoding="utf-8"))
    entries = content if isinstance(content, list) else content.get("interaction_log")
    if not entries:
        raise ValueError(f"{source}: no interaction log")
    return [with_element_ids(entry) for entry in entries]


@dataclass
class Segment:
    """The part of a log made in one opening of the app.

    ``load`` a study from the header, ``apply`` the settings, a ``game``, or
    ``session``: a saved session loaded again, whose log goes on.
    """
    kind: str
    entries: list[Entry]
    # The settings the page starts with, as ``/api/user-config`` gives them,
    # and the file they were read from.
    settings: dict[str, Any] = field(default_factory=dict)
    config_path: str = "config.json"
    view: dict[str, Any] = field(default_factory=dict)

    @property
    def start(self) -> int:
        return ms(self.entries[0]["timestamp"])

    @property
    def end(self) -> int:
        return ms(self.entries[-1]["timestamp"])


def _is_reload(entries: list[Entry], index: int) -> bool:
    """Whether the view at ``index`` is the one a saved session is loaded in."""
    if entries[index]["type"] != "view_state":
        return False
    answers = (e["details"]["request"] for e in entries[index:] if e["type"] == "server_answered")
    return next(answers, None) == "load-session"


# Settings of the study under the name the user's configuration gives them.
_VIEW_SETTINGS = {
    "contingency_pins": "contingency_pins_on_arrival",
    "sld_in_detached_window": "sld_in_detached_window",
    "tables_beside_app": "tables_beside_app",
}


def settings_of(config: dict[str, Any]) -> dict[str, Any]:
    """The operator's settings in an entry that carries them all."""
    return {key: value for key, value in config.items() if key not in ("versions", "config_file_path")}


def _segment(entries: list[Entry], before: Segment | None) -> Segment:
    kind = {
        "game_session_started": "game", "settings_applied": "apply", "study_load_requested": "load",
    }.get(entries[0]["type"], "session")
    view = next((e["details"] for e in entries if e["type"] == "view_state"), {})
    config = next((e["details"] for e in entries if e["type"] in (*STUDY_LOADS[:2], "config_loaded")), {})
    segment = Segment(kind, entries, settings_of(config), config.get("config_file_path") or "config.json", view)
    if kind == "session" and before is not None:
        # What the page had when it loaded the session: its folder above all.
        reloaded = next((e["details"] for e in entries if e["type"] == "session_reloaded"), {})
        folder = reloaded.get("output_folder") or before.settings.get("output_folder_path", "")
        segment.settings = {**before.settings, "output_folder_path": folder}
        segment.config_path = before.config_path
    segment.settings.update({name: view[key] for key, name in _VIEW_SETTINGS.items() if key in view})
    return segment


def segments(entries: list[Entry]) -> list[Segment]:
    """The log, cut where the app was opened again (Load Session)."""
    cuts = [0]
    if entries[0]["type"] != "game_session_started":
        cuts += [i for i in range(1, len(entries)) if _is_reload(entries, i)]
    out: list[Segment] = []
    for start, end in zip(cuts, [*cuts[1:], len(entries)]):
        out.append(_segment(entries[start:end], out[-1] if out else None))
    return out


# ----- The server's answers


def _answers(entries: list[Entry]) -> list[dict[str, Any]]:
    return [e["details"] for e in entries if e["type"] == "server_answered"]


def failures(entries: list[Entry]) -> dict[tuple[str, int], dict[str, Any]]:
    """The requests that failed, by name and rank."""
    return {(a["request"], a["n"]): a for a in _answers(entries) if not a["ok"]}


def last_parts(entries: list[Entry]) -> dict[tuple[str, int], int]:
    """How many parts of each stream came before its last one."""
    out: dict[tuple[str, int], int] = {}
    for answer in _answers(entries):
        if "part" in answer:
            key = (answer["request"], answer["n"])
            out[key] = out.get(key, -1) + 1
    return out


def analyses(entries: list[Entry]) -> dict[int, dict[str, Any]]:
    """What each second step of an analysis gave, by its rank: its seed, its
    times. Nothing of one the operator cancelled."""
    ranks = {}
    out = {}
    for entry in entries:
        if entry["type"] == "analysis_step2_started":
            ranks[entry["correlation_id"]] = len(ranks) + 1
        elif entry["type"] == "analysis_step2_completed":
            out[ranks[entry["correlation_id"]]] = entry["details"]
    return out


def told_answer(entries: list[Entry], index: int) -> dict[str, Any] | None:
    """What the answer at ``index`` read, when the log itself knows it — a
    path picked in a dialog, the settings of another file; None: the backend's."""
    request = entries[index]["details"]["request"]
    if request == "pick-path":
        after = entries[index + 1] if index + 1 < len(entries) else None
        return {"path": after["details"]["path"] if after and after["type"] == "path_picked" else ""}
    if request == "config-file-path":
        changed = [e["details"]["path"] for e in entries[:index] if e["type"] == "config_file_path_changed"]
        loaded = next((e["details"] for e in entries[index:] if e["type"] == "config_loaded"), None)
        return {
            "status": "success", "config_file_path": changed[-1] if changed else "",
            "config": settings_of(loaded) if loaded else None,
        }
    return None


# What a game showed of the solutions all the players share: the entry that
# tells it, the request it answers.
SHARED_BASE = {"game_hints_shown": "game/lever-stats", "game_solution_logged": "game/log-solution"}


def shared_base_answer(entry: Entry) -> dict[str, Any]:
    """The answer behind an entry of ``SHARED_BASE``."""
    details = entry["details"]
    if entry["type"] == "game_hints_shown":
        return {"context_key": "", "total_retentions": details["total_retentions"], "levers": details["shown"]}
    return {
        "stored": True, "duplicate": not details["new_proposition"], "context_key": "", "signature": "",
        "novelty": {
            "new_proposition": details["new_proposition"], "new_levers": details["new_levers"],
            "effective": details["effective"], "bonus_points": details["bonus_points"],
        },
        "frequencies": details["frequencies"],
        "context_stats": {"distinct_propositions": 0, "total_retentions": 0},
    }


def game_config(started: dict[str, Any]) -> dict[str, Any]:
    """The game of ``game_session_started``, as the app starts one
    (``GameSessionConfig``)."""
    return {
        "sessionName": started["session_name"], "player": started["player"],
        "timerSeconds": started["timer_seconds"], "maxActions": started["max_actions"],
        "assistance": started["assistance"], "recordSession": started["record_session"],
        "requireFirstGuess": started.get("require_first_guess", False),
        "studies": [{
            "id": study["study_id"], "label": study["label"], "networkPath": study["network_path"],
            "actionFilePath": study["action_file_path"], "contingencyElementId": study["contingency"],
            "contingencyLabel": study["contingency_label"],
            **{name: study[key] for name, key in (("layoutPath", "layout_path"), ("linesMonitoringPath", "lines_monitoring_path"))
               if study.get(key) is not None},
        } for study in started["studies"]],
    }


# ----- The machine it was made on

# The settings, and the studies of a game, that are files of the operator's machine.
_FILES = ("network_path", "action_file_path", "layout_path", "lines_monitoring_path")


def files_of(entries: list[Entry]) -> list[str]:
    """The files a session was made on, as its log names them."""
    told = [entry["details"] for entry in entries]
    told += [study for details in told for study in details.get("studies") or [] if isinstance(study, dict)]
    return sorted({details[name] for details in told for name in _FILES if details.get(name)})


def relocated(path: str, moves: dict[str, str]) -> str:
    """Where a file of the operator's machine is on this one."""
    for there, here in moves.items():
        if path.startswith(there):
            return here + path.removeprefix(there)
    return path


def versions_of(entries: list[Entry]) -> dict[str, str]:
    """What the server of a session calculated with."""
    return next((entry["details"]["versions"] for entry in entries if entry["details"].get("versions")), {})


def language_of(entries: list[Entry]) -> str:
    """The language of the operator's browser."""
    return next((entry["details"]["machine"]["language"] for entry in entries if entry["details"].get("machine")), "en-US")


def other_letters(entries: list[Entry], replayed: list[Entry]) -> bool:
    """Whether the replay was drawn in another font than the session: its
    machine did not write the same line as wide, to 0.5 %."""
    then, now = (next((entry["details"]["machine"]["letters"] for entry in log if entry["details"].get("machine")), 0)
                 for log in (entries, replayed))
    return bool(then) and abs(now - then) > then / 200


# By how much a browser may enlarge a page; how dense screens are.
_ZOOMS = (5, 4, 3, 2.5, 2, 1.75, 1.5, 1.25, 1.1, 1, 0.9, 0.8, 0.75, 2 / 3, 0.5, 1 / 3, 0.25)
_DENSITIES = (1, 1.25, 1.5, 1.75, 2, 2.25, 2.5, 3, 3.5, 4)


def zoom_of(place: dict[str, Any]) -> float:
    """By how much the browser enlarged the page of a window, which it does not
    tell: the most that fits in the window, on a screen as dense as some are."""
    fits = 1.01 * min((place[side] + place[f"frame_{side}"]) / place[side] for side in ("width", "height"))
    return next((zoom for zoom in _ZOOMS if zoom <= fits and any(
        abs(place["pixel_ratio"] / zoom - density) < 0.01 for density in _DENSITIES)), 1)


# ----- The steps of a replay

# What a step does besides an entry: take the pointer through a place on its
# way, the wheel turning there or not; bring it to the text that the entry says
# it read; to what the entry presses; press it; carry it through a place of its
# drag; release it. Write what the entry's field read before. Scroll by one of
# the turns that led where the entry says; show the view it says as soon as the
# wheel, or the drag, led there.
PASS, POINT, COME, PRESS, CARRY, RELEASE = "pass", "point", "come", "press", "carry", "release"
WRITE, SCROLL, SHOW = "write", "scroll", "show"

# A window, and where in it.
Place = tuple[str, float, float]


@dataclass(frozen=True)
class Passage:
    """A place the pointer went through, when, and the wheel's turns there:
    each of them down the page, and sideways in all (px)."""
    at: int
    place: Place
    turns: tuple[float, ...] = ()
    aside: float = 0


@dataclass
class Step:
    """What a replay does at one moment of the log: the entry at ``index``, or
    what leads to it."""
    at: int
    # Its place among those of the same ms.
    rank: float
    index: int
    entry: Entry
    does: str = ""
    # Where the pointer goes, the wheel turns.
    passage: Passage | None = None
    # What the field reads.
    text: str = ""


def _passages(told: str, window: str, since: int = 0) -> list[Passage]:
    """A way as the log has it (frontend/src/utils/pointerWay.ts), the places
    of ``window`` unnamed, the first one timed from ``since`` or by itself."""
    words, at, out = told.split(), since, []
    for when, where in zip(words[::2], words[1::2]):
        at = at + int(when) if when.startswith("+") else ms(when)
        there, turned, turns = where.partition("~")
        name, _, point = there.rpartition(":")
        x, y = map(float, point.split(","))
        down, _, aside = turns.partition("/")
        out.append(Passage(at, (name or window, x, y), tuple(map(float, down.split(","))) if turned else (), float(aside or 0)))
    return out


def way_to(gesture: dict[str, Any]) -> list[Passage]:
    """Where the pointer went since the gesture before."""
    return _passages(gesture.get("way", ""), gesture.get("window", "main"))


def way_of(drag: dict[str, Any]) -> list[Passage]:
    """Where a drag went, until the button was up."""
    if "along" not in drag:
        return []
    window, down = drag.get("window", "main"), ms(drag["pressed"])
    out = _passages(drag["along"], window, down)
    # The release is a place too, were the move to it not told apart.
    end = (window, *map(float, drag["to"]))
    return out if out[-1].place == end else [*out, Passage(down + drag.get("held", out[-1].at - down), end)]


# What the app does at a time of its own, whatever has just come.
_ON_TIME = ("game_study_committed", "inspect_query_changed")
# How long the page may work on an answer (the network of a whole continent).
_WORKS_WITHIN_MS = 5000


def worked_until(entries: list[Entry], index: int) -> int:
    """When the page was done with the answer at ``index``: at the first entry
    it then made by itself, else at once."""
    at = ms(entries[index]["timestamp"])
    if index + 1 == len(entries):
        return at
    after = entries[index + 1]
    by_itself = "gesture" not in after and after["type"] not in ("server_answered", *_ON_TIME)
    then = ms(after["timestamp"])
    return then if by_itself and then - at <= _WORKS_WITHIN_MS else at


def drawn_at(entries: list[Entry], index: int) -> int:
    """When what the entry at ``index`` changed was on the operator's screen:
    the page had worked on it until then, the one before still shown."""
    entry = entries[index]
    drawn = ms(entry["timestamp"]) + entry.get("drawn_ms", 0)
    return max(drawn, worked_until(entries, index)) if entry["type"] == "server_answered" else drawn


# An action the app names by its clock (`user_topo_<voltage level>_<ms>`).
_NAMED_AT = re.compile(r"_(\d{13})$")


def _made_at(entry: Entry) -> int:
    """When it happened: the entry of an action named by the clock may be a ms late."""
    at = ms(entry["timestamp"])
    named = _NAMED_AT.search(str(entry["details"].get("action_id") or ""))
    return int(named[1]) if named and 0 < at - int(named[1]) < 5 else at


def _firsts(entries: list[Entry]) -> dict[int, int]:
    """The first entry each gesture left, by the gesture's rank."""
    firsts: dict[int, int] = {}
    for i, entry in enumerate(entries):
        if "gesture" in entry:
            firsts.setdefault(entry["gesture"]["n"], i)
    return firsts


def changed_under(entries: list[Entry]) -> dict[int, list[int]]:
    """The presses that changed a field before they ended — a slider dragged,
    the arrows of a number —, by the index of their entry: those of the
    changes, logged before it."""
    firsts = _firsts(entries)
    out: dict[int, list[int]] = {}
    press: int | None = None
    for n in sorted(firsts):
        gesture = entries[firsts[n]]["gesture"]
        if gesture["kind"] in ("click", "drag"):
            press = firsts[n]
        elif gesture["kind"] != "input" or press is None or any(
                gesture.get(name) != entries[press]["gesture"].get(name) for name in ("on", "window")):
            press = None
        elif firsts[n] < press:
            out.setdefault(press, []).append(firsts[n])
    return out


@dataclass
class Press:
    """When the button went down, then up — before the entry at ``then``."""
    down: int
    up: int
    then: int


def presses(entries: list[Entry]) -> dict[int, Press]:
    """The presses, by the index of the first entry of each — but for the one
    the log starts with, over by then. They last as they did: an answer may come
    in between, and take what is pressed away."""
    times = [_made_at(entry) for entry in entries]
    began = entries[0].get("gesture", {}).get("n")
    out: dict[int, Press] = {}
    for n, index in _firsts(entries).items():
        gesture = entries[index]["gesture"]
        if n == began or "pressed" not in gesture:
            continue
        down = ms(gesture["pressed"])
        # Still down as the log was saved.
        up, then = down + gesture.get("held", times[-1] - down), index
        while then and times[then - 1] >= up:
            then -= 1
        while then < len(entries) and times[then] < up:
            then += 1
        # The page took some time to note it: released then, if nothing came before.
        if then < len(entries) and entries[then].get("gesture", {}).get("n") == n:
            up = times[then]
        out[index] = Press(down, up, then)
    return out


# How far from its corner a floating window is resized by.
_CORNER_PX = 20


def frame_before(place: dict[str, Any], drag: dict[str, Any]) -> dict[str, Any]:
    """Where a floating window was before a drag left it at ``place``: by its
    bottom-right corner it is resized, by its title bar moved."""
    by = [there - here for here, there in zip(drag["at"], drag["to"])]
    corner = (place["x"] + place["width"], place["y"] + place["height"])
    if all(abs(edge - there) <= _CORNER_PX for edge, there in zip(corner, drag["to"])):
        return {**place, "width": round(place["width"] - by[0]), "height": round(place["height"] - by[1])}
    return {**place, "x": round(place["x"] - by[0]), "y": round(place["y"] - by[1])}


# How long before a press the pointer is there, at the least.
_COMES_MS = 100

# The entries that say where the wheel or a drag left a view.
VIEWS = ("diagram_view_settled", "overview_view_settled", "sld_view_settled", "overflow_graph_view_settled")


def leaves_view(entry: Entry) -> bool:
    """Whether the wheel or a drag left a view where ``entry`` says."""
    return entry["type"] in VIEWS or (entry["type"] == "context_view_changed" and entry["details"]["gesture"] in ("wheel", "drag"))


def steps(segment: Segment) -> list[Step]:
    """The entries of ``segment``, each at its time, and what leads to them:
    the pointer goes its way, the wheel turns; it rests on a hover text before
    it is read; it comes to what it presses; the button goes down, carries
    what it drags, goes up; a text is typed letter after letter."""
    entries = segment.entries
    times = [_made_at(entry) for entry in entries]
    pressed = presses(entries)
    passes = _passes(entries, pressed)
    held = {entries[index]["gesture"]["n"]: _held(entries, index, press, times) for index, press in pressed.items()}
    out = [Step(at, i, i, entry) for i, (at, entry) in enumerate(zip(times, entries))]
    out += [*passes, *(step for hold in held.values() for step in hold)]
    for i, entry in enumerate(entries):
        gesture = entry.get("gesture", {})
        if entry["type"] == "pointer_rested" and "at" in gesture:
            out.append(Step(_free(times[i] - REST_MS, pressed), i, i, entry, POINT))
        for before, text in gesture.get("typed", ()):
            at = times[i] - before
            out.append(Step(at, bisect_left(times, at) - 0.3, i, entry, WRITE, text=text))
        led = held.get(gesture.get("n"), ()) if "pressed" in gesture else _turns_to(entries, i, passes)
        led = [step for step in led if step.passage and step.at <= times[i]]
        if led and leaves_view(entry):
            out.append(Step(led[-1].at, led[-1].rank + 0.01, i, entry, SHOW))
        elif led and entry["type"] == "scroll_settled" and gesture["kind"] == "scroll":
            # The last one leads where the entry says, at its time.
            out += [Step(step.at, step.rank + 0.01, i, entry, SCROLL, step.passage) for step in led[:-1]]
    return _with_comes(out)


def _free(at: int, pressed: dict[int, Press]) -> int:
    """``at``, unless the button is down: once it is up, at the earliest."""
    return max([at, *(press.up for press in pressed.values() if press.down <= at)])


def _passes(entries: list[Entry], pressed: dict[int, Press]) -> list[Step]:
    """The pointer on its way from each gesture to the next."""
    # What came before the log starts was on another study's screen.
    return [Step(_free(passage.at, pressed), i - 0.7, i, entries[i], PASS, passage)
            for i in sorted(_firsts(entries).values()) if i for passage in way_to(entries[i]["gesture"])]


def _held(entries: list[Entry], index: int, press: Press, times: list[int]) -> list[Step]:
    """A press, from the button down to the button up, and where it goes meanwhile."""
    entry = entries[index]
    out = [Step(press.down, index - 0.5, index, entry, PRESS)]
    for passage in way_of(entry["gesture"]):
        at = min(passage.at, press.up)
        out.append(Step(at, (index if at == press.down else bisect_left(times, at)) - 0.45, index, entry, CARRY, passage))
    return [*out, Step(press.up, press.then - 0.4, index, entry, RELEASE)]


def _turns_to(entries: list[Entry], index: int, passes: list[Step]) -> list[Step]:
    """The turns of the wheel that led where the entry at ``index`` says: from
    the first of its gesture — the last place of its way —, or since an entry
    before it, of the same gesture."""
    gesture = entries[index].get("gesture", {})
    way = way_to(gesture) if gesture.get("kind") == "scroll" else []
    if not way:
        return []
    before = [ms(entry["timestamp"]) for entry in entries[:index] if entry.get("gesture", {}).get("n") == gesture["n"]]
    since, window = max([way[-1].at, *(at + 1 for at in before)]), way[-1].place[0]
    return [step for step in passes
            if step.passage and step.passage.turns and step.passage.place[0] == window and step.at >= since]


def _with_comes(out: list[Step]) -> list[Step]:
    """The steps in their order. A hand comes, then presses: by then the
    pointer has left where it was. (The wheel turns on its way.)"""
    comes: list[Step] = []
    last, made = float("-inf"), set()
    for step in sorted(out, key=lambda step: (step.at, step.rank)):
        gesture = step.entry.get("gesture", {})
        if gesture.get("kind") not in ("click", "drag", "hover", "scroll"):
            continue
        if step.does in ("", PRESS) and gesture["n"] not in made and "at" in gesture and gesture["kind"] != "scroll" and step.index:
            comes.append(Step(max(last, step.at - _COMES_MS), step.rank - 0.1, step.index, step.entry, COME))
        if step.does != PASS:
            made.add(gesture["n"])
        last = step.at
    return sorted(out + comes, key=lambda step: (step.at, step.rank))
