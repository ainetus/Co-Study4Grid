#!/usr/bin/env bash
# Replays the whole guide scenario against the isolated instance (:8011 / Chrome :9361).
set -euo pipefail
cd "$(dirname "$0")"
# Node >= 22 (global WebSocket); NODE_BIN may point at another install.
[ -n "${NODE_BIN:-}" ] && export PATH="$NODE_BIN:$PATH"
node -e 'process.exit(+process.versions.node.split(".")[0] >= 22 ? 0 : 1)' || { echo "Node >= 22 needed"; exit 1; }
G='[data-testid="overflow-geo-view"]'
step() { echo "=== $*"; timeout 900 node run.mjs "$@" 2>&1 | grep -v '^\s*$' | tail -6; }
step steps/n00_boot.mjs
step steps/n01_context.mjs
step steps/n02_network.mjs
step steps/n03_contingency.mjs
step steps/n04_n1.mjs
step steps/n04b_tips.mjs
step steps/n05_firstguess.mjs
step steps/n06a_open_sld.mjs
step steps/n06b_sld_edit.mjs
step steps/n06c_export.mjs 950
step steps/n07_eval.mjs
step steps/n08a_analyze.mjs
step steps/x_frame.mjs "$G" 52000 -597000 230000
step steps/n08b_overflow.mjs 782 268
step steps/n09a_show.mjs 782 268
step steps/n09b_feed.mjs
step steps/x_frame.mjs "$G" 8300 -678300 72000
step steps/n09c_pins.mjs
step steps/n10_scores.mjs 300
step steps/n10b_volume.mjs 1550
step steps/x_probe.mjs click '[data-testid="manual-selection-close"]' 1 1000
step steps/n11_combine.mjs
step steps/n11b_simulate.mjs
step steps/n12_retain.mjs
step steps/n12b_selected.mjs
step steps/n13_save.mjs
step steps/n13b_reload.mjs
step steps/n14_overview.mjs
echo "=== ALL DONE"
