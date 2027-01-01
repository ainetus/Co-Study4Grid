# Combined Actions

Several remedial actions applied together on one contingency, any number of
them. Their effect is known in two ways:

- the **estimate**, from the superposition theorem: what each action does on its
  own is enough to tell what they do together. A few tens of milliseconds, and
  no gesture to ask for it.
- the **simulation**, a load flow with all the actions applied: one click, and
  the combination joins the *Selected Actions* as a card.

Both are in the *Combine Actions* window (**++ Combine**, above the action
feed), which opens beside the app or floats over the diagrams
([`table-windows.md`](table-windows.md)).

---

## In the interface

### Computed Combinations

The pairs of the actions an analysis suggests, estimated with its results, the
lowest max loading first, then the other combinations simulated since. A row
names its actions as their cards do (id on hover, copy button), one per line with
its coefficient beside it, and gives the estimated max loading and its line, the
loading left on the overload being solved when another line is the most loaded,
and the simulation once it is made. *Simulate* runs it.

- One of the actions is simulated again at another MW or tap: the pair's
  estimate is dimmed and asked again, by itself (`useOutdatedCombinations`).
- A combination the operator made is not estimated again by itself. Once one of
  its actions has changed, its row reads *N/A* and *Not simulated*.

### Explore Combinations

The actions the analysis scored, by type. A click on a row selects its action,
another click takes it out; the header counts the *Selected Actions*. There is
no limit to their number, and one combination is estimated: the one made of all
of them.

The card under the table has two sides:

| *Estimated Effect (n actions)* | *Simulation Result* |
|---|---|
| Comes by itself as soon as two actions are selected, and follows the selection. | *Simulate Combined*, the only gesture left; then the loading it found. |

| What the operator does | What happens |
|---|---|
| Selects a second action, a third one… | The selected actions are estimated together once the selection rests (`SELECTION_REST_MS`, 250 ms). Each chip shows its action's coefficient β. |
| Selects an action never simulated | The server simulates it alone first. It is not added to the feed. |
| Types an MW for a selected action | The action is simulated alone at that MW once the typing rests (`TYPING_REST_MS`, 800 ms) — its card in the feed follows —, then the selection is estimated again. |
| Types an MW for another row | Nothing until *Simulate* / *Re-run*, or until the row is selected. |
| Goes back to an earlier selection | Its estimate is still there, as long as its actions did not change. |

Only the actions the analysis scored are listed. A manoeuvre made in the SLD is
not, though the server knows how to estimate it.

---

## A combination applies its actions as they are

Each action keeps the MW or the tap its own card shows, and the combination is
made of that. So an MW or a tap is set on **one action**, never on a
combination: otherwise the same action would mean two things in two places, and
an estimate would be made of one and the simulation of the other.

- **The interface sends what its cards show.** Every estimate and every
  simulation carries `action_content`, the topology of each action
  (`topologiesOf`): the server may have the action at another MW (a new
  analysis) or not at all (a reloaded session).
- **The server applies it.** `simulate_manual_action` gives each action the MW
  and taps received (`apply_setpoints`) and answers 400 to a `target_mw` /
  `target_tap` on a combination. `compute_superposition` simulates again, alone,
  an action it has at another MW (`has_setpoints`).
- **The card of a combination** has an MW or a tap field when one of its actions
  sets what it shows (`setpointOwner`). *Re-simulate* there simulates that action
  alone with the new value, then the combination. When several actions set one,
  the card says *set on each action's own card*.
- **Two actions on one element**: the last one is applied, in the order of the
  ids. A load shed, then set to another MW in the SLD, is at the MW of the SLD
  and counts once on the card.
- An action simulated again as it was changes nothing: nothing is asked again.

### What each action did

The topology of a simulated combination holds `actions`: what each of its
actions did in that simulation. It serves two purposes.

- A manoeuvre made in the SLD on top of other actions (`user_topo_…`) has no
  card of its own; this is what tells it.
- After a reload the diagram of a combination is drawn with its actions as they
  were simulated together. A new simulation uses their cards, as they are now.

### The id

The ids of the actions, sorted, joined with `+`: `disco_a+load_shedding_b+reco_c`
(`combinedId` in the interface, `canonicalize_action_id` on the server). The same
actions have one id whatever the order they were selected in. `id.includes('+')`
tells a combination.

---

## How the estimate is made

`expert_backend/services/superposition.py`, the calculation behind every
estimate the interface shows, the pairs of an analysis included.

From the state the actions start from (after the contingency) and the state
after each one alone, the active flows with the N actions together are

```
p = (1 − Σβ)·p_start + Σ βᵢ·pᵢ
```

**The coefficients.** An action that only moves power (load shedding,
curtailment, redispatch, the tap of a phase shifter) has β = 1. An action that
opens or closes something, a line or the tie between two nodes of a substation,
is known by the flow `c` this thing carries: the flow it interrupts, or the flow
the angle difference would drive through it. With all the actions together none
is left, which gives one equation per thing switched:

```
Σᵢ (c(start) − c(i))·βᵢ = c(start)        with c = 0 after its own action
```

This is the superposition theorem for topological changes, and its
generalisation to injections. It is exact in DC, whatever the number of actions.

**The loadings.** A loading is the size of a current. Added up with the
coefficients, loadings are wrong as soon as one action turns the flow of the
line round. So the current itself is combined, at each end of each line, then
set against the limit of that end; the loading of the line is the higher of the
two. What the voltage angles drive follows the coefficients, as the active flow
does. What the voltage magnitudes drive takes the change of each action once.

**What an action did** is read from the states before and after it
(`read_action`), never from its id: a manoeuvre made in the SLD is estimated like
a suggestion of the recommender.

**What it is judged by** is what a simulation is judged by (`Monitoring`): the
monitored lines, less the overloads the network already had in N that the
combination does not move by more than 2 %
(`PRE_EXISTING_OVERLOAD_WORSENING_THRESHOLD`). `max_rho` is the highest loading,
`target_max_rho` the highest one among the overloads being solved.

### When there is no estimate

The card then says why, the actions read by name. They can still be simulated.

| *Not estimated.* … | Why |
|---|---|
| … *act on the same element: their effects do not add up.* | The second one replaces the first. |
| … *does not converge on its own: nothing to estimate from.* | |
| *These actions depend too much on one another to be estimated* … | A coefficient above 10 (`BETA_MAX`), or no single solution: together they may cut a part of the network off. |
| … *switches several things at once* … | One coefficient cannot stand for all of them: more than 5 MW (`LEFT_MAX`) would be left on something open. |
| … *moves lines from one node of a substation to another* … | The flow it interrupts is not that of one tie. |
| … *puts back a line of the substation that* … *splits* … | The node it would join is not known. |
| … *switches something and moves power at once* … | Its two effects cannot be told apart. |
| … *changes nothing on its own* …, … *switches something that carries nothing* … | There is no effect to scale. |

### How far it is from the simulation

In AC the theorem is an approximation. `scripts/superposition_accuracy.py` draws
combinations of 2 to 4 actions among the suggestions of an analysis and breakers
opened in the substations nearby, estimates and simulates each one. On the French
225 / 400 kV grid, 4 contingencies, 587 combinations: 509 estimated, 75 refused as
above, 3 the simulation could not solve. The error, in points of loading:

| | Combinations | Max loading: median / 90 % / worst | Overload to solve | Any monitored line |
|---|---|---|---|---|
| One thing switched per action | 339 | 0.0 / 0.1 / 4.3 | 0.0 / 0.1 / 1.3 | 0.0 / 1.2 / 6.5 |
| — 2 actions | 141 | 0.0 / 0.1 / 4.3 | 0.0 / 0.0 / 1.1 | 0.0 / 0.2 / 4.6 |
| — 3 actions | 119 | 0.0 / 0.2 / 4.3 | 0.0 / 0.1 / 1.2 | 0.1 / 1.7 / 6.5 |
| — 4 actions | 79 | 0.0 / 0.2 / 1.0 | 0.0 / 0.1 / 1.3 | 0.1 / 1.9 / 4.1 |
| An action switching several things | 170 | 0.0 / 0.3 / 1.8 | 0.0 / 0.1 / 1.1 | 0.2 / 2.2 / 11.5 |

The number of actions matters little; the size of the coefficients does. Between
0 and 1.5 the worst error on the max loading is 0.6 point, between 3 and 10 it is
4.3. A β above 3 on a chip says that the actions depend much on one another: this
is when a simulation is worth its click.

```bash
python scripts/superposition_accuracy.py data/pypsa_eur_fr225_400 \
    way_121500507-225 merged_way_100497456-400_1 relation_8384686_g-225 relation_9259308_b-225
```

It takes about 40 s and works on a copy of the action file. In DC,
`expert_backend/tests/test_superposition.py` checks the calculation against a
small network solved exactly (`expert_backend/tests/dc_grid.py`).

### Why not the library's own pairs

`expert_op4grid_recommender` estimates the pairs of its suggestions, two actions
at a time. It takes a tap change for a line switched, adds loadings up, and
leaves out the coefficients outside [−2, 3]. Both were measured on that same grid,
over 1 071 combinations. Adding the loadings up is wrong by 10 points in one case
out of ten and by 92 at worst. Taking a tap change for a line switched is wrong by
9 points or more in half of the pairs that hold one. A pair would also have read
differently in the two tabs. So step 2 leaves the library's pairs aside for
`services/analysis/combined_pairs.py`.

The legacy single-step route (`POST /api/run-analysis`), which the interface does
not call, still returns those of the library.

### What it costs

French 225 / 400 kV grid: 105 pairs with the results of an analysis, 0.06 to
0.08 s; a combination of 2 to 5 actions already simulated, 15 to 32 ms. European
grid: 45 pairs, 0.09 to 0.23 s; 33 to 61 ms. An action never simulated adds its
own load flow.

---

## API

`POST /api/compute-superposition`

```jsonc
{
  "action_ids": ["disco_a", "load_shedding_b", "reco_c"],   // two or more; a combined id counts for its actions
  "disconnected_elements": ["…"],                           // the contingency
  "action_content": { "load_shedding_b": { "loads_p": { "…": 40.0 } } }   // optional: what each action is
}
```

It returns `action_ids` (sorted, each once), `betas` in the same order,
`max_rho` / `max_rho_line`, `target_max_rho` / `target_max_rho_line`,
`is_rho_reduction`, `rho_before` / `rho_after` on the overloads to solve and
`is_estimated: true`; or `action_ids` and `error`, why the actions cannot be
estimated together. Fewer than two different actions, or an unknown one: 400.

`POST /api/simulate-manual-action` with `action_id: "a+b+c"` simulates them
together, each with its topology in `action_content`. The result holds
`action_topology.actions`, and one row per element set in `load_shedding_details`,
`curtailment_details`, `redispatch_details` and `pst_details`.

The step-2 `result` event carries the pairs in `combined_actions`, by id, in the
same shape as an estimate. The combinations themselves are never among its
`actions`; only the card of the lines the overflow graph cut may have a `+` in its
id ([`interactive-overflow-analysis.md`](interactive-overflow-analysis.md) § 6.8b).

---

## Around it

- **Pins.** A simulated combination is a `+` pin, linked to the pin of each of its
  actions in both overflow layouts
  ([`action-overview-diagram.md`](action-overview-diagram.md)).
- **Card.** Its title names what its actions act on
  ([`action-card.md`](action-card.md)).
- **Session.** Estimates and simulations are saved and read back
  ([`save-results.md`](save-results.md)).
- **Interaction log.** The events keep the name they had when a combination was a
  pair — `combine_pair_toggled`, `combine_pair_estimated`,
  `combine_pair_simulated` — with `action_ids`, whatever their number
  ([`interaction-logging.md`](interaction-logging.md)).
- **Game Mode.** A combination counts as one action, as a pair did.

## Where it lives

| File | Role |
|------|------|
| `expert_backend/services/superposition.py` | The method: what an action did, the coefficients, the loadings, the refusals |
| `expert_backend/services/analysis/combined_pairs.py` | The pairs of an analysis |
| `expert_backend/services/simulation_mixin.py` | `compute_superposition`, `simulate_manual_action` |
| `expert_backend/services/simulation_helpers.py` | Ids, setpoints (`apply_setpoints`, `has_setpoints`), monitored lines |
| `frontend/src/components/CombinedActionsModal.tsx` | The window: selection, simulations, filters |
| `frontend/src/components/ComputedPairsTable.tsx`, `ExplorePairsTab.tsx`, `CombinationCard.tsx` | Its two tables, and the card of the selected actions |
| `frontend/src/hooks/useCombinationEstimate.ts` | The estimate of the selected actions, asked as they are selected |
| `frontend/src/hooks/useOutdatedCombinations.ts` | The pairs asked again once one of their actions changed |
| `frontend/src/hooks/useTypedMw.ts` | The MW typed for a selected action, simulated once the typing rests |
| `frontend/src/utils/combinations.ts` | Ids, topologies to send, who sets the MW, what still holds |
| `frontend/src/components/ActionFeed.tsx` | An MW or a tap set from the card of a combination |

## Changing it

- Every estimate goes through `estimate_combination`. Do not add a second
  formula beside it: the same actions must read the same everywhere.
- A new type of action needs nothing in `superposition.py` if its effect is a line
  or a node switched, or an MW or a tap set: `read_action` sees it in the states.
  If its topology has a new field for a setpoint, add it to `SETPOINT_KEYS`
  (`simulation_helpers.py`) and to `SETPOINTS` (`combinations.ts`).
- Raise `BETA_MAX` or `LEFT_MAX` only after `scripts/superposition_accuracy.py`
  (`--beta-max`, `--left-max`) has told what the combinations they refuse are
  worth.
- Tests: `test_superposition.py` (the method), `test_superposition_service.py`
  and `test_configurable_mw.py` (the service), `combinations.test.ts`,
  `useCombinationEstimate.test.ts`, `useOutdatedCombinations.test.ts`,
  `useTypedMw.test.ts`, `CombinedActionsModal.test.tsx`, `ActionFeed.test.tsx`.
