---
title: Co-Study4Grid Game
emoji: ⚡
colorFrom: blue
colorTo: indigo
sdk: docker
app_port: 7860
pinned: false
license: mpl-2.0
---

# Co-Study4Grid — Game Mode

> **▶ Play in a tab of its own: <https://amarot-co-study4grid.hf.space>**
> (on a duplicate of this Space: `https://<owner>-<space-name>.hf.space`).
> This page embeds the game in a frame from another site, where the browser
> forbids detaching the diagram tabs into windows of their own; in its own tab
> they detach normally.

A timed, scored power-grid contingency game built on
[Co-Study4Grid](https://github.com/marota/Co-Study4Grid). Each **study** is a
grid state with an N-1 line outage that pushes a line past 100 % loading. Your
job: bring every monitored line back under 100 % with **at most 3 remedial
actions** before the per-study timer runs out, then move to the next study.

This Space boots straight into the game (the `VITE_GAME_MODE=1` build flag), so
there is nothing to configure — pick or tweak the study list and play.

## How to play

1. **Configure** — name the session, set the per-study timer and the action cap
   (≤ 3), and review the ordered study list. It is pre-filled with a warm-up
   tour of the bundled PyPSA-EUR France 225/400 kV grid; add more presets or
   custom studies as you like.
2. **Play** — a HUD shows the current study, a live countdown, your action
   counter (`X/3`) and the best resulting line loading. Explore the network,
   simulate actions, and **star** the ones you commit to. Click **Next study →**
   (or let the timer expire) to advance.
3. **Results** — a per-study table plus your final score, with **⬇ JSON
   (Codabench)** and **⬇ CSV** exports. Submit the JSON to the matching
   [Codabench](https://www.codabench.org/) competition to be ranked.

## Scoring

Per study (0–100): `60·R + 25·R·A + 15·R·T` — **R** rewards remediation (worst
line back under 100 %), **A** rewards using fewer actions, **T** rewards speed.
Session score is the mean across studies. The in-browser scorer is a twin of the
Codabench Python scorer, locked by unit tests on both sides.

## Several players at once

Each player gets their own backend process, started fresh for every study, so
players never see or disturb each other's grid, settings or analysis, even on
different studies or difficulty sets. How many can play at the same time
depends on the grid: up to **8** on the French studies (High, France 2025) and
**2** on the pan-European grid (Medium) on the free CPU tier (2 vCPU / 16 GB).
The start screen shows the seats left for the set you picked. When every seat is
taken, the game says so: retry a minute later, or use **Duplicate this Space**
for a private instance. A seat is released when you close the tab, or after a
few minutes without activity (a tab left in the background for more than 15
minutes counts as inactive). If your seat ends while you play, the game reloads
the study with the time you had left, and says so. For a bigger event,
switch the Space to *CPU Upgrade* (8 vCPU / 32 GB), which about doubles the
seats.

## Resources

Heavy scientific stack (pypowsybl + a JVM-free native lib, grid2op, pandapower,
lightsim2grid). The free CPU tier (2 vCPU / 16 GB) handles the bundled small and
fr225_400 grids; first load after a cold start is slow while the container
boots. Storage is ephemeral — game results are downloaded client-side, so
nothing important lives on the Space disk.

One exception worth persisting: the **shared solution base** (every retained
proposition, signed with the player name, that feeds the novelty bonus and the
usage-frequency feedback). Attach a read-write volume — either a **Bucket**
(`hf://buckets/<ns>/<name>`, mounted read-write) or **persistent storage** —
at `/data` and set the `COSTUDY4GRID_DATA_DIR=/data` variable so it survives
restarts; without it the base still works but resets on every reboot. See
`deploy/huggingface/SETUP.md`.
