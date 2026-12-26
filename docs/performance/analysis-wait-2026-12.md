# The wait after *Analyze & Suggest* (December 2026)

**Status:** in the app; needs `expert_op4grid_recommender` 0.3.8.post3.
**Scope:** what the operator waits for between the click on *Analyze & Suggest* and
the last card, on the online Space first: a player there has two processors, and
none of the [processes that share the simulations](parallel-action-simulation.md).
**Rule:** the analysis runs for real at each click. None is calculated ahead, nor
kept from one player to the next: its time is part of the tool being assessed, and
its model and settings are meant to change.

## TL;DR

- **The suggestions are named as soon as they are found**, before they are
  simulated: 0.2 to 1.6 s after the click, with two processors of a laptop. The
  button *Show prioritized actions* opens then.
- **Their cards take their places one after the other**, and the analysis ends up to
  1.8 times sooner than before.
- **Same results** for every action, but one: the card of the lines the overflow
  graph cut is now simulated with the others, and moves as little as they do
  (0.006 point of loading at most).

## 1. What the operator sees, and when

Seconds after the click, in the browser; the server in a Linux container of two
processors, on a laptop. The Space takes two to three times longer. Medians of two to
three studies, the operator asking for the suggestions as soon as the button shows.

| Game set | | Graph | Suggestions named | First card | End |
|---|---|---|---|---|---|
| Medium (pan-European) | one by one | 1.1 | – | 2.4 | 10.0 |
| | in one run | 1.1 | – | 4.1 | 4.8 |
| | **now** | 0.9 | **1.3** | 2.9 | **3.4** |
| High (French 225/400 kV) | one by one | 0.16 | – | 0.40 | 0.90 |
| | in one run | 0.17 | – | 0.66 | 0.70 |
| | **now** | 0.15 | **0.17** | 0.45 | **0.56** |
| France 2025 (French 225/400 kV) | one by one | 0.32 | – | 0.55 | 2.1 |
| | in one run | 0.29 | – | 0.96 | 1.1 |
| | **now** | 0.24 | **0.28** | 0.66 | **0.89** |
| France THT (RTE 7000) | one by one | 0.40 | – | 0.70 | 3.1 |
| | in one run | 0.39 | – | 1.6 | 1.7 |
| | **now** | 0.38 | **0.47** | 1.2 | **1.5** |
| MATPOWER RTE | one by one | 1.1 | – | 4.4 | 13.4 |
| | in one run | 1.2 | – | 7.4 | 8.7 |
| | **now** | 1.0 | **1.6** | 4.3 | **4.7** |

*One by one* is the Space before
[the common run](parallel-action-simulation.md#5-in-one-run-for-the-online-space),
*in one run* with it alone. The first card waits for the run: up to half a second more
than one by one, but its name is there a second before, and the whole analysis ends
two to three times sooner.

What each event brings on screen:

1. **The overflow graph**, on its tab: `pdf` event.
2. **The suggestions**, by the title their card will have: `suggestions` event. The
   feed lists as many as it would list cards (*Suggestions shown at first*), each
   marked *simulating…*, and counts the others. The rule of the *first guess*
   stays: nothing is named before the operator may ask for it.
3. **The cards**, each in the place of its name: `action` events.
4. **The pairs, the scores**, and the analysis is over: `result` event.

The title is made of what the action acts on, which is known before its simulation:
on 30 studies of four grids, 389 titles of 390 are the ones of the cards.

## 2. Where the time went

The server alone on the laptop, actions in one run, best of several analyses. Seconds
after the click, before → now.

| Grid (actions) | Overloads detected | Graph | Suggestions named | First card | Last card | End |
|---|---|---|---|---|---|---|
| Europe 220–400 kV (8) | 0.30 → 0.10 | 0.79 → 0.62 | 0.81 | 2.43 → 1.75 | 2.45 → 1.86 | 2.50 → 1.91 |
| Europe 220–400 kV (15) | 0.28 → 0.12 | 0.82 → 0.66 | 0.87 | 2.99 → 2.32 | 3.03 → 2.57 | 3.69 → 2.71 |
| MATPOWER RTE (15) | 0.21 → 0.08 | 0.81 → 0.64 | 0.89 | 3.43 → 2.45 | 3.46 → 2.66 | 3.55 → 2.75 |
| France THT (15) | 0.06 → 0.03 | 0.30 → 0.28 | 0.35 | 1.14 → 0.86 | 1.16 → 1.00 | 1.36 → 1.06 |
| France 225/400 kV (15) | 0.06 → 0.03 | 0.24 → 0.20 | 0.26 | 0.88 → 0.63 | 0.90 → 0.76 | 1.02 → 0.82 |

What changed, in the order of the wait:

- **Detecting the overloads** (library): the tables of the state were read again for
  each branch looked at. They are read once.
- **The graph** (library): the components of the grid left without the overloads
  come from scipy instead of a graph built line by line.
- **Searching for the actions** (library): the rules look at the nodes of a
  substation only when a rule needs them, once per substation; the scores of the
  node splittings and mergings read their columns once.
- **The common run** (library): each state is handed over as soon as it is built, and
  the nodes are read again in the voltage levels an action changes only. The first
  card no longer waits for the last state. pypowsybl's own calculation is three
  quarters of what is left, and cannot be shortened from outside.
- **The lines the graph cut** (app): their card is one more action of the common run,
  8 to 29 ms instead of a simulation of its own after the others, 64 to 424 ms.
- **Each card** (app): its values are read in the state itself, no longer in tables
  asked of the network for each action.

## 3. Same results

Old code against new, in the common run, on 51 contingencies of five grids (Europe,
French 225/400 kV, France THT, two MATPOWER RTE) and their 632 actions:

- **The states after each action** (19,073 tables): the same, within 1.4e-8 A and
  4.4e-11 of loading, where one more action in the run moves the last digits.
- **The answers** — overloads, cards, scores, 3,833 estimated pairs: the same
  suggestions in the same order, the same values within 1.2e-10. Of the 252 pairs
  refused as unreliable, four are so with other digits.
- **The card of the lines the graph cut** moves by 5.9e-5 of loading at most, as the
  other cards did when they joined
  [the common run](parallel-action-simulation.md#5-in-one-run-for-the-online-space).
  It is still simulated on its own when the cut islands a part of the grid, or when
  three actions or fewer were suggested.

One action at a time, as on a desktop, nine studies were played whole — diagrams, both
steps, cards, tables, actions by hand, pairs —, each on a network of its own: 11.8
million values, no difference. With
[processes beside the server](parallel-action-simulation.md), four of them again: the
same, but for the last digits of one refused pair on France THT, as before.

## 4. What is left

- **On Europe**, of the 3.4 s: 0.9 up to the graph, 0.4 to search for the actions,
  1.6 of common run before the first card, 0.5 for the cards, the pairs and the
  scores.
- **The first card on its own, then the others in one run**: estimated from the times
  above, it would come a second sooner on Europe, and the last one half a second
  later. Not built: its name is already there.
- **Two processors for one run**: pypowsybl can share a security analysis between two
  threads, each with the network to load. Slower: 0.98 s instead of 0.73 on Europe, on
  the laptop.
- **Reusing the load flow of one action for the next**: its flows were wrong after
  some openings.

## 5. Where it is in the code

| | |
|---|---|
| Library | `pipeline.iter_analysis_step2_discovery(context, announce=True)` yields a `FoundActions` before the first simulation; `pypowsybl_backend/grouped_simulation.py` |
| Server | `services/analysis/step2_actions.py` (`suggestions` and `action` events), `services/analysis/action_cards.py` (`action_label`: what names an action), `services/analysis/overflow_cut.py` |
| Page | `hooks/useAnalysis.ts` (`AssessmentProgress.pending`), `components/AnalysisStatusSlot.tsx` (the stage under way), `components/PendingSuggestions.tsx` (the rows), `utils/actionLabels.ts` (`pendingTitle`) |
