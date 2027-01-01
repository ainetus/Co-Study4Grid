# Replaying a session from its interaction log

The app logs everything the operator does and everything that reaches their
screen ([`interaction-logging.md`](../../docs/features/interaction-logging.md)).
From that log alone, these scripts redo the session step by step in a real
browser, against a real backend, and show the screen as it was at any moment.

## Film a session

```bash
python scripts/log_replay/replay.py <log> --out <folder>
```

`<log>` is a saved session's folder, its `interaction_log.json`, the
interaction log downloaded from a game's results, or a game's record on the
server (`<data root>/game_sessions/<player>/…`). The folder gets:

- `session.mp4` — the operator's desktop over the whole session, at its real
  pace: every window of the app where it was, the pointer, and what was on
  screen. A picture every 250 ms (`--every`), kept in `frames/`; without
  `ffmpeg`, `frames.ffconcat` says how long each one stays.
- `replayed_log.json` — the log the app made of the replay.

At the end, every entry that is not the same in the two logs is listed, and
the exit code is then 1. `--no-film` replays and compares only.

A log made on another machine names its files there. Say where they are here:

```bash
python scripts/log_replay/replay.py <log> --out <folder> --relocate /home/operator/grids=/data/grids
```

It may also write with another font: the page is then laid out otherwise, a
button a few pixels away. `replay.py` says so when it happens; `--font` names a
font of this machine to draw the app in.

## Check that replays are faithful

```bash
python scripts/log_replay/check_replay.py            # the thirteen reference sessions, a few minutes
python scripts/log_replay/check_replay.py maps game  # some of them
python scripts/log_replay/check_replay.py --again    # replay the last recordings, without making them again
python scripts/log_replay/check_replay.py --film     # and film each replay
```

Each reference session (`reference_sessions.py`) is first made in the app with
a real mouse and keyboard, and its screens are kept. It is then replayed from
its log, in a new browser and on another backend. The replay must leave the
same log and show the same screens at the same times, to the pixel. The
recordings, the replay's screens and the differences are in `--folder`, one
folder per session.

| Session | What it goes through |
|---|---|
| `maps` | Context tab, network (N), its tables, on the France 225 / 400 kV grid; the browser zoomed in |
| `analysis` | A contingency, Analyze & Suggest, the overflow graph, the action cards, Compare |
| `combinations` | Several actions together: refused, estimated, simulated, set to another MW, a maneuver made on top |
| `windows` | Tabs, tables and single-line diagrams in windows of their own: moved, resized, taken to a denser screen |
| `sessions` | The page refreshed, settings, a session saved, then loaded again |
| `controls` | Every kind of field: sliders, lists, numbers, boxes — in a French browser |
| `views` | The graph, an action and the manual selection in windows of their own; a consumption changed on the single-line diagram |
| `pins` | The actions pinned on the graph, its lines and its nodes, in both its views |
| `retouches` | Values changed; maneuvers and actions taken back; a click that slips, a press the diagram changes under |
| `changes` | Choices gone back on: a contingency, a file, some settings |
| `failures` | What the server refuses, or never answers |
| `game` | A three-study game against the clock, with another player's levers; scroll bars that lie over the page |
| `game_left` | A game with a study that does not load at first, given up |

Run it after a change to the interface or to the log. **A new view or a new
kind of gesture belongs in one of these sessions**: nothing else says that a
replay still shows it.

## What it needs

- Python 3.10 or later with [Playwright](https://playwright.dev/python/)
  (`playwright install chromium`) and Pillow; `ffmpeg` for the film.
- Node, to build the app. `--dist` takes a build already made with
  `VITE_API_BASE_URL="" VITE_EXPOSE_LOGGER=1`.
- A Python with the backend's dependencies: `--python`, when it is not the one
  that runs the script.
- The same version of the app and of the libraries as the session.
  `config_loaded.versions` names those the server calculated with;
  `replay.py` says when they are not the same.
- The operator's files: network, actions, layout, monitored lines.

Neither script touches the operator's own files: the settings come from the
log, the picked paths too, and the sessions saved during a replay go to a
temporary folder.

## How it works

| File | Role |
|---|---|
| `interaction_log.py` | Reads a log: its parts (one per opening of the app), what to do at each entry and when |
| `player.py` | Does it, with the browser's own mouse and keyboard |
| `clock.js` | The page's clock: it stands still, and goes to the time of each entry. Timers, animations and dates follow it |
| `hands.js` | What is read or set in a page besides the mouse and keyboard |
| `gate.py` | The server the page talks to. It asks the backend for real, and hands each answer over at the time the log says it came — or the same failure |
| `backend.py`, `app_server.py` | A backend of its own; the app, built and served |
| `machine.py` | The operator's machine: the language of its browser, its font, its scroll bars, the density of each screen |
| `compare.py` | Whether two logs, and two screens, are the same |
| `film.py` | The desktop, picture after picture |
| `operator_at_work.py`, `reference_sessions.py` | The operator of the reference sessions, and what they do |

- **A gesture is redone where it was made** (`gesture` of its entry): the same
  press, at the same place, in the same window. If the control is no longer
  there, it is found by its name and the replay says so.
- **The pointer goes its way** (`way`): through the same places at the same
  times, and it stops where it stopped. What it passes over shows, then goes, as
  it did.
- **A gesture goes on as it did**: a click lasts as long, and an answer that came
  between the press and the release comes there again. A drag goes through the
  same places (`along`), the wheel turns by the same amounts, a text comes
  letter after letter (`typed`) — ten steps a second.
- **What moves by itself is where it was**: a film shows a glow, a blink, a
  panel sliding in at the age the clock gives them. The screens that
  `check_replay.py` compares are still: an animation is at its end there.
- **The screen changes when the operator's did**: a large diagram takes the page
  time to draw, and the screen from before stays until then (`drawn_ms`).
- **Each window is drawn as its screen showed it**: the size of its page, its
  zoom, its density, the room of its scroll bars, in the language of the
  operator's browser. The film puts it back at its true size on the desktop.
- **Nothing is taken from the log that can be calculated**: the diagrams, the
  analysis and the simulations run again, for real. The log gives the *time*
  of each answer, not its content — apart from what the backend cannot say
  again: the time the analysis took, what other players had done, the paths
  picked, the title of the graph's file (it holds the date).
- **A view is set to the last digit** (`cs4g:set-view`) with the last turn of the
  wheel, or the last move of the drag: made again, the same gesture would land up
  to half a pixel off.

## What no log tells

- What goes by in less than a tenth of a second: the log has the pointer, a
  drag, a zoom or a text every 0.1 s.
- When the wheel or a drag moves a network that has just changed (0.6 s): whether
  the picture that follows the gesture has its flow arrows and its labels yet.
  The browser draws it when it finds the time.
- Where an arrow key took the caret, and its blink: a film shows none.
- How thick an underline is, and how the letters of a zoomed single-line diagram
  are smoothed: Chromium settles both by what it drew before. A replay always
  draws them alike.
- Text selected otherwise than by a drag, and the browser's own windows: the
  bubble of a `title`, the list of a `<select>`, a file picker, a menu, the
  search in the page, the bounce of a page scrolled past its end.
- A window while it is moved or resized: only where it is, and how large, once it
  is.
- What a scroll bar looks like: its room is right, its drawing is the replay's.
- The start screen of a game: its log starts at *Start session*.
- What was done after the last save, before another study or session was opened.
- On the multi-player Space, the reload of a study whose seat had ended.
- The operator's font itself: the log says how wide it writes, not which it is.
  macOS also spaces the letters of its own font by what the page has drawn
  before, so two replays may differ by a pixel there; `check_replay.py` draws
  the app in a font that stays put.

A log made before the gestures were logged says which buttons were used, not
where or on which screen: it cannot be replayed this way.
