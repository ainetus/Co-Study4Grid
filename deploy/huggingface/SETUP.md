# Deploying the Co-Study4Grid game to a HuggingFace Docker Space

This scaffolds a **single-container** deployment: the multi-player gateway
serves the built React frontend and the API (same origin) on port **7860**, with
the sample grids bundled so Game Mode works out of the box.

**Several players can play at once**, each in their own backend process: up to
8 on the French grids, 2 on the pan-European one, on the free tier. See
"Several players per instance" at the bottom. For a private instance, a player
clicks **Duplicate this Space**.

## What was wired up

| File | Role |
|---|---|
| `Dockerfile` (repo root) | Multi-stage build: Vite SPA → Python runtime serving API + SPA + grids on `:7860`. |
| `.dockerignore` (repo root) | Trims the build context (no `node_modules`, `.git`, `Overflow_Graph`, …). |
| `deploy/huggingface/README.md` | The **Space README** (YAML frontmatter `sdk: docker`, `app_port: 7860`) + landing page. |
| `frontend/src/api.ts` | API base URL is now `VITE_API_BASE_URL ?? http://127.0.0.1:8000` → empty in the image = same-origin. |
| `frontend/src/game/gameBridge.ts` | `isGameMode()` also honors `VITE_GAME_MODE=1`, so the Space boots straight into the game. |
| `expert_backend/main.py` | Serves the built SPA at `/` when `COSTUDY4GRID_FRONTEND_DIST` exists; honors `$PORT`. |
| `.gitattributes` (repo root) | Tracks `*.zip` / `*.png` / `*.jpg` via Git LFS so binaries can be pushed to the HF Space (its git endpoint rejects non-LFS binaries). |
| `config.default.json` (repo root) | Seeded into the image; the backend copies it to `config.json` on first boot (recommender defaults). |

The Dockerfile sets `VITE_API_BASE_URL=""` and `VITE_GAME_MODE="1"` for the
frontend build. Local dev (`npm run dev`) and the Vitest suite are unaffected
(both variables are unset there, so the old `:8000` + `?game=1` behavior holds).

## Large binaries: Git LFS / Xet

HuggingFace's git endpoint rejects files **> 10 MiB** *and* non-LFS **binary**
files. The European grid (`pypsa_eur_eur220_225_380_400/network.xiidm`, ~22 MB)
therefore travels as a Git-LFS **`.zip`** (~2 MB), and the doc images travel as
LFS too — so do its real-hour rebuilds (`situations/*/network.xiidm.zip`, 2.7 MB —
~29 MB raw — each; their `n1_overload_contingencies.json` / `situation.json` are text).
`.gitattributes` (repo root) declares this. The Dockerfile decompresses every
`.zip` back to `network.xiidm` at build time.

One-time, on your machine:

```bash
git lfs install
```

If your existing binaries were committed before `.gitattributes` existed,
migrate them once so they become LFS objects:

```bash
git add --renormalize . && git commit -m "migrate binaries to LFS"
```

## Deploy steps

1. **Create the Space** — on huggingface.co: *New → Space → Docker → Blank*.

2. **Push a single orphan snapshot to the Space.** The branch *history* still
   contains the > 10 MiB raw `.xiidm` from older commits, which HF would reject,
   so push **one squashed commit** of the current tree (binaries ride along via
   LFS — no need to delete them anymore):

   ```bash
   git lfs install                                                    # once
   git remote add space https://huggingface.co/spaces/<user>/<space>  # once

   git checkout --orphan hf-deploy
   cp deploy/huggingface/README.md README.md   # HF needs the frontmatter at root
   git add -A
   git commit -m "Deploy Co-Study4Grid game"
   git log --oneline hf-deploy                  # MUST be a single commit
   git -c protocol.version=0 push -f space hf-deploy:main
   git checkout -f claude/cool-bell-783agy
   git branch -D hf-deploy
   ```

   (`protocol.version=0` works around a `fatal: expected 'acknowledgments'`
   negotiation error some networks hit against HF.) HuggingFace reads the root
   `Dockerfile` + the README frontmatter and builds; the first build is long
   (heavy scientific wheels), later builds reuse layers.

3. **Play** — open the Space. It boots straight into the game shell (the
   `VITE_GAME_MODE=1` build flag); the default session is the four European
   real-hour studies (Medium difficulty). Build without that flag for the bare
   workspace.

## Persistent storage — the shared solution base survives restarts

Game Mode **capitalises every retained proposition** (signed with the player
name) into a shared solution base — `POST /api/game/log-solution` →
`expert_backend/services/game_solutions.py` — which powers the novelty bonus
and the end-of-session usage-frequency feedback. The mechanism mirrors the
manoeuvre IHM scenario base of `expert_op4grid_recommender`:

| Variable | Default | Role |
|---|---|---|
| `COSTUDY4GRID_DATA_DIR` | *(unset)* | Persistent **data root**. Set it to `/data` on a Space with persistent storage; the base lands in `/data/game_solutions`. |
| `COSTUDY4GRID_GAME_SOLUTIONS_DIR` | `$COSTUDY4GRID_DATA_DIR/game_solutions`, else repo-local `game_solutions/` | Explicit override of the base directory. |
| `COSTUDY4GRID_GAME_SESSIONS_DIR` | `$COSTUDY4GRID_DATA_DIR/game_sessions`, else repo-local `game_sessions/` | Explicit override of the session records' directory (below). |

The same root also holds the **session records** — one JSON per *recorded*
game (the **📼 Record this session** option, off by default, imposed by
France 2025) under
`game_sessions/<player>/<session_name>__<session_id>.json`, holding the game's
interaction log and Codabench session log, rewritten at each **Next study →**
/ timer out and final once the results screen opens (`POST
/api/game/session-record` → `expert_backend/services/game_sessions.py`; see
`docs/features/game-mode-codabench.md` § Session records).

The store is a plain directory of small JSON files (one per unique
proposition), so **any read-write volume mounted into the container** persists
it. Pick one of the two options below and point `COSTUDY4GRID_DATA_DIR` at the
mount — the store writes there with no code change.

### Option A — HuggingFace Bucket (recommended: shareable, decoupled from the Space)

A [Bucket](https://huggingface.co/docs/hub/storage-buckets) is S3-like object
storage under your namespace (e.g. `hf://buckets/amarot/Co-Study4Grid-storage`).
HuggingFace mounts an attached bucket into the Space container **read-write by
default** — the same idea as `hf-mount`, managed for you — so the solution base
lands straight in the bucket and survives restarts *and* Space rebuilds.

1. Create the bucket (once): Hub → **Buckets → New** (or `hf buckets create
   amarot/Co-Study4Grid-storage`).
2. Attach it to the Space as a volume mounted at **`/data`**: Space →
   **Settings → Variables and secrets → Volumes** (or when creating the
   Space) → add the bucket with mount path `/data`, **read-write**.
3. Space → **Settings → Variables** → **`COSTUDY4GRID_DATA_DIR` = `/data`**
   (the base then lands in `/data/game_solutions` and the session records in
   `/data/game_sessions`, i.e. under the bucket).

### Option B — HuggingFace persistent storage volume

1. Space → **Settings → Persistent storage** → choose a volume (paid HF
   feature). It is mounted at **`/data`**.
2. Space → **Settings → Variables** → **`COSTUDY4GRID_DATA_DIR` = `/data`**.

Either way, if the mount is missing or not yet ready when a retention arrives,
the store logs a warning and **falls back to a container-local directory**
(`_effective_base_dir` in `services/game_solutions.py`) instead of failing the
request — solution logging is best-effort and never breaks the game. Without a
persistent mount the base still works within the life of the container but
**resets on every restart**.

## Automated redeploy on merge to `main` (GitHub Action)

`.github/workflows/deploy-huggingface.yml` runs the orphan-snapshot push
automatically. It is **test-gated (D7)**: it fires on `workflow_run` when the
**Tests** workflow completes *successfully* on `main` (not merely on a merge),
checks out that exact tested commit with LFS, squashes it to one history-free
commit, and force-pushes it to the Space's `main`. A manual `workflow_dispatch`
always runs (the rollback path — see below).

Opt in by setting, in the GitHub repo **Settings → Secrets and variables →
Actions**:

| Kind | Name | Value |
|---|---|---|
| Secret | `HF_TOKEN` | a HuggingFace **write** access token with access to the Space |
| Variable | `HF_SPACE` | the Space path, e.g. `your-user/co-study4grid-game` |
| Variable | `HF_USERNAME` | *(optional)* the token owner's HF username — only when the Space is under an **org** and so differs from the owner part of `HF_SPACE` |

The job is inert (it logs a notice and exits cleanly) until both `HF_TOKEN` and
`HF_SPACE` are set, so merging the workflow doesn't break anything before you
opt in. The push reuses LFS objects already on the Space, so repeat deploys only
upload what changed.

### Rolling back a bad deploy

The Space push is force-pushed and history-free, so the Space's own git log is
not a rollback trail. Instead, every successful deploy tags the exact commit it
shipped on **origin** as `space-deploy-<UTC-timestamp>-<shortsha>`. To roll back:

1. Find the last good tag: `git tag --list 'space-deploy-*' | sort | tail`.
2. Re-deploy that commit: **Actions → Deploy to HuggingFace Space → Run
   workflow**, and pick the good tag (or its commit) as the ref. The manual
   `workflow_dispatch` path is not test-gated, so it redeploys immediately.

### Reproducible Python closure (tracked follow-up)

The image still resolves the Python dependency tree at build time (floors in
`pyproject.toml` + the recommender floor), so a rebuild can pick up newer
transitive releases. To make the build reproducible, generate a lockfile **on
Python 3.10** (matching the image base) and have both the `Dockerfile` and the
**Tests** workflow install from it:

```bash
# on Python 3.10:
pip install pip-tools
pip-compile --output-file requirements.lock pyproject.toml
```

Commit `requirements.lock` and `pip install -r requirements.lock` in both places
so "the Docker image mirrors CI" becomes literally true. (Not generated in-repo
yet: a lockfile must be resolved on the deployment's 3.10 interpreter, not a
dev 3.11, or it pins the wrong wheels.)

## Lockdown profile (hosted deployments)

The Docker image sets `COSTUDY4GRID_LOCKDOWN=1` (see the `Dockerfile`). On the
public Space the desktop-era filesystem RPCs — custom config-file path, session
save / list / load, and the native file picker — are **disabled** with a
`403 {code: "LOCKED_DOWN"}`, because they assume "the client is the operator on
their own machine" and would otherwise give an anonymous visitor read/write
access to the container filesystem. The read-only app config (`GET
/api/user-config`, `GET /api/config-file-path`) stays available so the SPA
boots. Local/dev installs leave the variable unset and behave exactly as before.
See [`docs/architecture/deployment-trust.md`](../../docs/architecture/deployment-trust.md).

## Test the image locally first (recommended)

```bash
docker build -t costudy4grid-game .
docker run --rm -p 7860:7860 costudy4grid-game
# → open http://localhost:7860
```

The build has been validated end to end: the frontend bundle, the full
scientific stack (`pypowsybl`, `ExpertOp4Grid`, `grid2op`, `pandapower`,
`lightsim2grid`), backend import (42 routes), uvicorn on `:7860`, same-origin
SPA + `/api/models`, and the bundled fr225_400 grid loading via pypowsybl all
work. Image is ~370 MB.

Notes if you reproduce the build:

- The recommender is installed with `--no-deps` on purpose — its own dependency
  tree is self-conflicting (`numpy>=2` vs its transitive `pypowsybl2grid`'s
  `numpy==1.26.4`). The working runtime deps come from `pip install .` +
  `overrides.txt`. This mirrors CI.
- If `docker pull` of the base images hits Docker Hub's anonymous rate limit,
  either `docker login` or point the daemon at a pull-through mirror
  (`/etc/docker/daemon.json`: `{"registry-mirrors": ["https://mirror.gcr.io"]}`)
  and restart it.
- If a dependency lacks a prebuilt wheel on the build host, add `build-essential`
  to the `apt-get install` line in the runtime stage and rebuild.

## Several players per instance

The backend holds one study in module-level singletons, so the image does not
run it directly: `CMD` starts the **multi-player gateway**
(`python -m expert_backend.gateway`, see `expert_backend/gateway/`). The gateway
serves the SPA on `$PORT` and gives each browser tab its own backend process
(`expert_backend.main` on a Unix socket). The tab sends its requests under
`/s/<session id>/` (the frontend is built with `VITE_MULTI_SESSION=1`). Every
study load gets a fresh process, so a player's memory never builds up over a
long game, and an out-of-memory kill ends one player's study, not the Space.

A player is admitted while their grid's reservation fits in the container's
memory: about 1.8 GB for the French grids and 5.8 GB for the pan-European one,
which gives up to 8 French or 2 European players on the free tier. The Game
Mode start screen shows the seats left for the selected set
(`GET /s/<sid>/gw/seats`). When nothing fits, the study load answers
`503 SERVER_FULL`, and the game shows it with a Retry button. A seat that ends
mid-study (idle, restart, out of memory) answers `410 SESSION_EXPIRED`; the game
then reloads the study with the time that was left and tells the player.
Reference (routes, errors, every setting, logs): `docs/features/multi-player-space.md`. Measurements and design: `docs/architecture/multi-player-space-design.md`.

Space variables to tune it (all optional):

| Variable | Default | Effect |
|---|---|---|
| `COSTUDY4GRID_MAX_PLAYERS` | `0` (memory decides) | hard cap on concurrent players |
| `COSTUDY4GRID_WARM_WORKERS` | `1` | backend processes started ahead (~0.4 GB each), so a study load does not wait for one to start |
| `COSTUDY4GRID_IDLE_TIMEOUT_S` | `300` | a seat with no request or heartbeat for this long is freed |
| `COSTUDY4GRID_MEMORY_BUDGET_MB` | the container's limit | memory the players share |
| `COSTUDY4GRID_MEMORY_HEADROOM_MB` | `1536` | kept free for the system and the variance between studies |
| `COSTUDY4GRID_PLAYER_RESERVATION_MB` | from the network file size | one fixed reservation for every player |

`GET /gw/status` reports the players, the reserved and available memory.

The N diagram of a grid is drawn once for all the players, in
`/home/user/app/kept_diagrams` (`COSTUDY4GRID_KEPT_DIAGRAMS_DIR`). The last step of
the image draws those of the game, under a minute of build; its log names each grid
(`… not drawn` for one that failed, drawn for its first player). Nothing else is
calculated ahead.

To serve a single player the old way, run `uvicorn expert_backend.main:app`
instead and build the frontend without `VITE_MULTI_SESSION`.
