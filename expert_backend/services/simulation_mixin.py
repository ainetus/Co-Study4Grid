# Copyright (c) 2025-2026, RTE (https://www.rte-france.com)
# This Source Code Form is subject to the terms of the Mozilla Public License, version 2.0.
# If a copy of the Mozilla Public License, version 2.0 was not distributed with this file,
# you can obtain one at http://mozilla.org/MPL/2.0/.
# SPDX-License-Identifier: MPL-2.0
# This file is part of Co-Study4Grid a Power Grid Study tool Assistant Interface to help solve contigencies for a grid state under study.

"""Simulation mixin for RecommenderService.

Contains manual action simulation, superposition computation,
and action dictionary management methods.
"""

import logging
from functools import reduce
from operator import add
from typing import TYPE_CHECKING, Any

from expert_op4grid_recommender import config

from expert_backend.services.analysis.action_enrichment import compute_lines_overloaded_after_rho
from expert_backend.services.analysis.step2_actions import simulated_on
from expert_backend.services.antenna_aggregates import (
    antenna_aggregate_descriptions,
    antenna_aggregate_entry,
    antenna_aggregate_params,
)
from expert_backend.services.sanitize import sanitize_for_json
from expert_backend.services.service_lock import with_network_lock
from expert_backend.services.simulation_helpers import (
    SETPOINT_KEYS,
    apply_setpoints,
    build_combined_description,
    canonicalize_action_id,
    classify_action_content,
    clamp_tap,
    compute_action_metrics,
    compute_reduction_setpoint,
    compute_redispatch_setpoint,
    describe_manual_action,
    elementary_action_ids,
    extract_action_topology,
    half_open_overload_notes,
    has_setpoints,
    is_switch_only_content,
    manoeuvre_voltage_level,
    normalise_non_convergence,
    parse_pst_tap_id,
    resolve_lines_overloaded,
    serialize_action_result,
    simulate_from,
    split_target_mw,
)
from expert_backend.services.superposition import (
    Monitoring,
    SimulatedState,
    estimate_combination,
    read_action,
)

logger = logging.getLogger(__name__)


if TYPE_CHECKING:
    from expert_backend.services._recommender_state import RecommenderState

    _Base = RecommenderState
else:
    _Base = object


class SimulationMixin(_Base):
    """Mixin providing action simulation and superposition methods."""

    def get_all_action_ids(self):
        """Return a list of {id, description, type} for every action in the loaded dictionary."""
        if not self._dict_action:
            raise ValueError("No action dictionary loaded. Load a config first.")
        
        from expert_op4grid_recommender.action_evaluation.classifier import ActionClassifier
        classifier = ActionClassifier()
        
        result = []
        for action_id, action_desc in self._dict_action.items():
            result.append({
                "id": action_id,
                "description": action_desc.get("description_unitaire",
                                               action_desc.get("description", "")),
                "type": classifier.identify_action_type(action_desc)
            })
        return result

    @staticmethod
    def _canonicalize_id(action_id: str) -> str:
        return canonicalize_action_id(action_id)

    @staticmethod
    def _build_action_entry_from_topology(topo):
        """Build an action dict entry from saved topology fields.

        Converts action_topology (lines_ex_bus, lines_or_bus, gens_bus,
        loads_bus, substations) back into a content dict that
        env.action_space(content) can parse. The entry has no description: it is
        the caller's to give, when it knows one.
        """
        entry = {}
        content = {}

        # Build set_bus from element-level topology (dict format, matching raw action files)
        set_bus = {}
        topo_to_content = {
            "lines_ex_bus": "lines_ex_id",
            "lines_or_bus": "lines_or_id",
            "gens_bus": "generators_id",
            "loads_bus": "loads_id",
        }
        for topo_field, content_field in topo_to_content.items():
            vals = topo.get(topo_field)
            if vals and isinstance(vals, dict):
                set_bus[content_field] = {name: int(bus) for name, bus in vals.items()}

        # Include substations (critical for node_merging_* actions)
        subs = topo.get("substations") or {}
        if subs:
            set_bus["substations_id"] = [
                (int(sub_id), [int(b) for b in bus_array])
                for sub_id, bus_array in subs.items()
            ]

        if set_bus:
            content["set_bus"] = set_bus

        # Include switches if present
        switches = topo.get("switches") or {}
        if switches:
            content["switches"] = switches

        # Include PST tap if present
        pst_tap = topo.get("pst_tap") or {}
        if pst_tap:
            content["pst_tap"] = pst_tap

        # Power reduction actions: set_load_p / set_gen_p (new format)
        loads_p = topo.get("loads_p") or {}
        if loads_p and isinstance(loads_p, dict):
            content["set_load_p"] = {name: float(p) for name, p in loads_p.items()}

        gens_p = topo.get("gens_p") or {}
        if gens_p and isinstance(gens_p, dict):
            content["set_gen_p"] = {name: float(p) for name, p in gens_p.items()}

        entry["content"] = content if content else {}
        return entry

    @with_network_lock
    def simulate_manual_action(
        self,
        raw_action_id: str,
        disconnected_elements,
        action_content=None,
        lines_overloaded=None,
        target_mw=None,
        target_tap=None,
        voltage_level_id=None,
        simulated=None,
    ):
        """Simulate a single or combined action and return its impact.

        Orchestrator — delegates each phase to a private helper so the
        flow stays readable. See module docstring + `simulation_helpers`
        for per-step detail.

        raw_action_id may combine multiple IDs with `+` (e.g. "act1+act2").
        action_content is an optional topology dict (for a combination, a
        per-action map): the whole action for one not in the dictionary, its
        MW and taps for one that is — both after a session reload.
        target_mw / target_tap reduce a load shedding / curtailment /
        PST action to a specific setpoint instead of full reduction. The
        action keeps it: every combination with it is made of the new one.
        simulated is the ``(observation, info)`` of a simulation already
        done, from the N-1 state of the analysis.
        """
        if not self._dict_action:
            raise ValueError("No action dictionary loaded. Load a config first.")

        norm_contingency = self._normalize_contingency_elements(disconnected_elements)
        # Variant-state guard — drains the NAD prefetch and pins the
        # working variant on the contingency variant before reading obs.
        # See docs/performance/history/grid2op-shared-network.md.
        self._ensure_contingency_state_ready(norm_contingency)

        action_id = self._canonicalize_id(raw_action_id.strip())
        if lines_overloaded is None:
            lines_overloaded = []
        action_ids = action_id.split("+")
        if len(action_ids) > 1 and (target_mw is not None or target_tap is not None):
            raise ValueError("A combination applies its actions as they are: the MW or the tap is set on one of them.")
        recent_actions = (
            self._last_result.get("prioritized_actions", {}) if self._last_result else {}
        )

        self._inject_action_content_entries(
            action_ids, action_content, recent_actions, voltage_level_id=voltage_level_id
        )

        env = self._get_simulation_env()
        nm = env.network_manager
        n = nm.network
        original_variant = n.get_working_variant_id()

        # Prefer the (obs, obs_simu_defaut) pair captured by step1 and
        # stored on ``_analysis_context``. The grid2op ↔ pypowsybl env
        # bridge does not re-sync ``env.get_obs()`` to
        # ``n.set_working_variant(...)``, so a fresh fetch here can
        # return an N-state observation even after pinning the N-1
        # variant — the downstream ``obs.simulate(..., keep_variant=True)``
        # would then run against the wrong baseline and the backend's
        # max_rho drifts from the library's own simulation. Reusing the
        # step1 obs keeps this path numerically aligned with step2 and
        # with ``compute_superposition`` (which uses the same pattern
        # via ``_obs_n1_from_context``).
        ctx = self._analysis_context or {}
        ctx_obs_n1 = self._obs_n1_from_context()
        ctx_obs_n = ctx.get("obs")
        used_context_obs = ctx_obs_n1 is not None and ctx_obs_n is not None
        if used_context_obs:
            obs, obs_simu_defaut = ctx_obs_n, ctx_obs_n1
            # NOTE: do NOT overwrite ``obs_simu_defaut._variant_id``. The
            # library stamped it at step1 with its own kept variant id,
            # and ``pypowsybl_backend.observation.simulate`` clones from
            # ``self._variant_id`` at simulate time — rewriting it to a
            # backend-scoped variant that doesn't exist in the library's
            # ``NetworkManager`` would raise ``Variant ... not found``.
        else:
            # Fallback: no step1 context (direct simulate without prior
            # step1, or session reload — ``restore_analysis_context``
            # doesn't serialize obs objects). The stale-obs desync still
            # applies on this path; tracked as a follow-up.
            obs, obs_simu_defaut = self._fetch_n_and_contingency_observations(env, n, norm_contingency)
        obs_n1 = obs_simu_defaut

        self._create_dynamic_actions_if_needed(
            action_ids, recent_actions, obs_n1, nm, target_mw
        )

        for aid in action_ids:
            if aid not in self._dict_action and aid not in recent_actions:
                raise ValueError(
                    f"Action '{aid}' not found in the loaded action dictionary or recent analysis."
                )

        self._last_disconnected_elements = list(norm_contingency)

        lines_we_care_about, branches_with_limits = self._get_monitoring_parameters(obs_simu_defaut)
        monitoring_factor = getattr(config, "MONITORING_FACTOR_THERMAL_LIMITS", 0.95)
        worsening_threshold = getattr(config, "PRE_EXISTING_OVERLOAD_WORSENING_THRESHOLD", 0.02)

        # Step1 stores the resolved friendly names under
        # ``lines_overloaded_names``; session reload writes them
        # under ``lines_overloaded`` (see
        # ``RecommenderService.restore_analysis_context``). Check both
        # so manual simulations triggered after step1 reuse the same
        # pypowsybl-style identifiers the rest of the UI is wired
        # against — the previous single-key read silently fell through
        # to the vectorised obs-based path and re-emitted grid2op's
        # synthetic ``line_<i>`` names, which the frontend's
        # ``displayName`` resolver has no mapping for. Same lookup
        # order as ``_estimate_monitoring``. ``ctx`` is the same dict
        # captured earlier in the function for ``ctx_obs_n1`` /
        # ``ctx_obs_n``.
        ctx_overloaded = ctx.get("lines_overloaded_names") or ctx.get("lines_overloaded")
        lines_overloaded_ids, lines_overloaded_names = resolve_lines_overloaded(
            obs_simu_defaut,
            obs,
            ctx_overloaded,
            lines_overloaded,
            lines_we_care_about,
            branches_with_limits,
            monitoring_factor,
            worsening_threshold,
        )

        self._promote_recent_actions_to_dict(action_ids, recent_actions)
        for aid, topology in classify_action_content(action_content, action_ids).items():
            apply_setpoints((self._dict_action.get(aid) or {}).get("content"), topology)
        self._apply_target_mw_updates(action_ids, target_mw, obs_n1)
        self._apply_target_tap_updates(action_ids, target_tap, nm)
        self._describe_manoeuvres(action_ids)

        each_action = [self._build_combined_action_object([aid], env, recent_actions) for aid in action_ids]
        action = reduce(add, each_action)

        # Re-pin the working variant to the backend's N-1 only on the
        # fallback path. `_fetch_n_and_n1_observations` can return a
        # cached obs whose associated working variant has drifted (its
        # cache-hit branches don't touch the variant), so an
        # ``obs.simulate(..., keep_variant=True)`` on that obs can run
        # against the wrong variant. The context path is already safe:
        # the library stamped ``obs_simu_defaut._variant_id`` to its own
        # kept N-1 variant, which ``pypowsybl_backend.observation.simulate``
        # clones from directly (independent of the working variant).
        if not used_context_obs:
            n.set_working_variant(self._get_contingency_variant(norm_contingency))

        obs_simu_action, info_action = simulated or simulate_from(
            obs_simu_defaut, action, getattr(config, "PYPOWSYBL_FAST_MODE", True))
        n.set_working_variant(original_variant)

        description_unitaire = build_combined_description(
            action_ids, self._dict_action, recent_actions
        )

        metrics = compute_action_metrics(
            obs,
            obs_simu_defaut,
            obs_simu_action,
            info_action,
            lines_overloaded_ids,
            lines_we_care_about,
            branches_with_limits,
            monitoring_factor,
            worsening_threshold,
            constraint_names=ctx.get("lines_overloaded_names_all") or lines_overloaded_names,
        )
        non_convergence = normalise_non_convergence(info_action.get("exception"))

        # When the action leaves a still-"overloaded" line open at ONE end, its
        # loading is real but is pure capacitive CHARGING current (the line is
        # energised from the live end only) — the SLD / NAD show p = 0 while the
        # card shows e.g. 33 %. Capture the live-end reactive power for any such
        # line whose loading stays above ~1 % so the UI can annotate the value
        # instead of it reading as a residual overload.
        half_open_overloads = half_open_overload_notes(
            obs_simu_action, lines_overloaded_names, metrics.get("rho_after") or []
        )

        topo = extract_action_topology(action, action_id, self._dict_action)
        if len(action_ids) > 1:
            # What each of them does: a manoeuvre made on the others in the SLD
            # has no card of its own to tell it.
            topo["actions"] = {
                aid: extract_action_topology(own, aid, self._dict_action) for aid, own in zip(action_ids, each_action)}
        description, content = self._resolve_action_description_and_content(
            action_id, description_unitaire, topo
        )

        action_data = {
            "content": content,
            "observation": obs_simu_action,
            "description": description or description_unitaire or "",
            "description_unitaire": description_unitaire or "",
            "action": action,
            "action_topology": topo,
            "rho_before": metrics["rho_before"],
            "rho_after": metrics["rho_after"],
            "max_rho": metrics["max_rho"],
            "max_rho_line": metrics["max_rho_line"],
            "is_rho_reduction": metrics["is_rho_reduction"],
            "is_islanded": metrics["is_islanded"],
            "disconnected_mw": metrics["disconnected_mw"],
            "n_components": metrics["n_components_after"],
            "non_convergence": non_convergence,
            "lines_overloaded_after": sanitize_for_json(metrics["lines_overloaded_after"]),
            "lines_overloaded_after_rho": sanitize_for_json(compute_lines_overloaded_after_rho(
                metrics["lines_overloaded_after"], obs_simu_action, monitoring_factor)),
            "persistent_n_overloads": sanitize_for_json(metrics.get("persistent_n_overloads", [])),
            "half_open_overloads": sanitize_for_json(half_open_overloads),
            "loading_evolution": metrics.get("loading_evolution"),
            "switched_branches": metrics.get("switched_branches", []),
            "is_estimated": False,
            "contingency": list(norm_contingency),
        }

        action_data.update(self._setpoint_details(action_id, action_data, obs_n1))

        self._register_action_result(action_id, action_data, info_action, obs_simu_action)

        return serialize_action_result(action_id, action_data)

    # ------------------------------------------------------------------
    # Private helpers — each owns one phase of simulate_manual_action.
    # Keeping them on the class (not the helpers module) because they
    # read/mutate self state (caches, `_dict_action`, `_last_result`).
    # ------------------------------------------------------------------

    def _inject_action_content_entries(
        self, action_ids, action_content, recent_actions, voltage_level_id=None
    ) -> None:
        """Inject caller-provided topology dicts into `_dict_action`.

        Used on session reload AND on user-built SLD topology edits:
        actions whose ID was minted at the call site (e.g.
        ``user_topo_<vl>_<ts>``) aren't in the action dictionary, and
        their content has to be available before
        ``env.action_space(content)`` is called.

        When the action is a user-built SLD edit (a ``user_topo_*`` id) or a
        switch-only content, it gets a human-readable description so the
        resulting card in the frontend feed reads "Manoeuvre manuelle sur
        <vl>: …" instead of the synthetic id. The description covers both
        breaker / disconnector toggles AND load / generator active-power
        retunes staged from the same diagram, named as the operator sees them
        (see ``describe_manual_action``).
        """
        if not action_content:
            return
        per_action = classify_action_content(action_content, action_ids)
        action_scores = self._last_result.get("action_scores") if self._last_result else None
        for aid in action_ids:
            if aid in self._dict_action or aid in recent_actions:
                continue
            topo = per_action.get(aid)
            if not topo:
                continue
            entry = self._build_action_entry_from_topology(topo)
            entry.update(antenna_aggregate_descriptions(action_scores, aid))
            content = entry.get("content") or {}
            if aid.startswith("user_topo_") or is_switch_only_content(content):
                desc = describe_manual_action(content, voltage_level_id or manoeuvre_voltage_level(aid))
                entry["description_unitaire"] = desc
                entry["description"] = desc
            self._dict_action[aid] = entry
            logger.info(
                "[simulate_manual_action] Injected restored action '%s' into dict", aid
            )

    def _fetch_n_and_contingency_observations(self, env, n, disconnected_elements) -> tuple:
        """Return ``(obs_n, obs_contingency)`` for the current simulation.

        Maintains the CALL ORDER (N first, then contingency) that legacy
        tests assert on ``env.get_obs.call_count == 2``. Also tags
        ``obs_contingency._variant_id`` explicitly so downstream diagram
        code knows which state to compare against.
        """
        # Call 1: N state
        n_variant_id = self._get_n_variant()
        if self._cached_obs_n is not None and self._cached_obs_n_id == n_variant_id:
            obs = self._cached_obs_n
        else:
            n.set_working_variant(n_variant_id)
            obs = env.get_obs()
            self._cached_obs_n = obs
            self._cached_obs_n_id = n_variant_id

        # Call 2: contingency state (N-1, N-2, ..., N-K)
        cont_variant_id = self._get_contingency_variant(disconnected_elements)
        if self._cached_obs_n1 is not None and self._cached_obs_n1_id == cont_variant_id:
            obs_simu_defaut = self._cached_obs_n1
        else:
            n.set_working_variant(cont_variant_id)
            obs_simu_defaut = env.get_obs()
            self._cached_obs_n1 = obs_simu_defaut
            self._cached_obs_n1_id = cont_variant_id

        # Explicitly tag the variant so the action-variant diagram code
        # knows what to compare against downstream.
        obs_simu_defaut._variant_id = cont_variant_id
        return obs, obs_simu_defaut

    def _create_dynamic_actions_if_needed(
        self, action_ids, recent_actions, obs_n1, nm, target_mw
    ) -> None:
        """Auto-create heuristic actions for redispatch_ / curtail_ / load_shedding_ / pst_tap_ / reco_ prefixes.

        An evacuation-antenna aggregate names its antenna, not a generator:
        it is rebuilt from the last analysis' score params instead."""
        action_scores = self._last_result.get("action_scores") if self._last_result else None
        for aid in action_ids:
            if aid in self._dict_action or aid in recent_actions:
                continue
            aggregate = antenna_aggregate_params(action_scores, aid)
            if aggregate is not None:
                self._dict_action[aid] = antenna_aggregate_entry(aid, aggregate)
            elif aid.startswith("redispatch_"):
                self._create_dynamic_redispatch(aid, target_mw, obs_n1)
            elif aid.startswith("curtail_"):
                self._create_dynamic_curtailment(aid, target_mw, obs_n1)
            elif aid.startswith("load_shedding_"):
                self._create_dynamic_load_shedding(aid, target_mw, obs_n1)
            elif aid.startswith("pst_tap_") or aid.startswith("pst_"):
                self._create_dynamic_pst(aid, nm)
            elif aid.startswith("reco_"):
                self._create_dynamic_reconnection(aid)

    def _create_dynamic_redispatch(self, aid, target_mw, obs_n1) -> None:
        gen_name = aid[len("redispatch_"):]
        default_delta = getattr(config, "REDISPATCH_DEFAULT_DELTA_MW", 10.0)
        # For redispatch, ``target_mw`` is the SIGNED delta (raise > 0 / lower
        # < 0); the resulting absolute setpoint is current production + delta.
        setpoint = compute_redispatch_setpoint(gen_name, target_mw, obs_n1, default_delta)
        topo = {"gens_p": {gen_name: setpoint}}
        entry = self._build_action_entry_from_topology(topo)

        vl_id = None
        try:
            from expert_backend.services.network_service import network_service as ns
            vl_id = ns.get_generator_voltage_level(gen_name)
        except Exception as e:
            logger.debug("Suppressed exception: %s", e)
        delta = float(target_mw) if target_mw is not None else float(default_delta)
        verb = "hausse" if delta >= 0 else "baisse"
        if vl_id:
            entry["description"] = (
                f"Redispatch on generator '{gen_name}' at voltage level '{vl_id}'"
            )
            entry["description_unitaire"] = f"Redispatch {verb} '{gen_name}' ('{vl_id}')"
        else:
            entry["description"] = f"Redispatch on generator '{gen_name}'"
            entry["description_unitaire"] = f"Redispatch {verb} '{gen_name}'"

        self._dict_action[aid] = entry
        logger.info(
            "[simulate_manual_action] Created dynamic redispatch action '%s' (setpoint=%s MW)",
            aid, setpoint,
        )

    def _create_dynamic_curtailment(self, aid, target_mw, obs_n1) -> None:
        gen_name = aid[len("curtail_"):]
        setpoint = compute_reduction_setpoint(gen_name, "gen", target_mw, obs_n1)
        topo = {"gens_p": {gen_name: setpoint}}
        entry = self._build_action_entry_from_topology(topo)

        vl_id = None
        try:
            from expert_backend.services.network_service import network_service as ns
            vl_id = ns.get_generator_voltage_level(gen_name)
        except Exception as e:
            logger.debug("Suppressed exception: %s", e)
        if vl_id:
            entry["description"] = (
                f"Renewable curtailment on generator '{gen_name}' at voltage level '{vl_id}'"
            )
            entry["description_unitaire"] = f"Effacement '{gen_name}' ('{vl_id}')"
        else:
            entry["description"] = f"Renewable curtailment on generator '{gen_name}'"
            entry["description_unitaire"] = f"Effacement '{gen_name}'"

        self._dict_action[aid] = entry
        logger.info(
            "[simulate_manual_action] Created dynamic curtailment action '%s' (setpoint=%s MW)",
            aid, setpoint,
        )

    def _create_dynamic_load_shedding(self, aid, target_mw, obs_n1) -> None:
        load_name = aid[len("load_shedding_"):]
        setpoint = compute_reduction_setpoint(load_name, "load", target_mw, obs_n1)
        topo = {"loads_p": {load_name: setpoint}}
        entry = self._build_action_entry_from_topology(topo)

        vl_id = None
        try:
            from expert_backend.services.network_service import network_service as ns
            vl_id = ns.get_load_voltage_level(load_name)
        except Exception as e:
            logger.debug("Suppressed exception: %s", e)
        if vl_id:
            entry["description"] = f"Load shedding on '{load_name}' at voltage level '{vl_id}'"
            entry["description_unitaire"] = f"Effacement '{load_name}' ('{vl_id}')"
        else:
            entry["description"] = f"Load shedding on '{load_name}'"
            entry["description_unitaire"] = f"Effacement '{load_name}'"

        self._dict_action[aid] = entry
        logger.info(
            "[simulate_manual_action] Created dynamic load shedding action '%s' (setpoint=%s MW)",
            aid, setpoint,
        )

    def _create_dynamic_pst(self, aid, nm) -> None:
        parsed = parse_pst_tap_id(aid)
        if not parsed:
            return
        pst_id, variation = parsed
        pst_info = nm.get_pst_tap_info(pst_id)
        if not pst_info:
            return

        current_tap = pst_info["tap"]
        new_tap = clamp_tap(current_tap + variation, pst_info)
        topo = {"pst_tap": {pst_id: new_tap}}
        entry = self._build_action_entry_from_topology(topo)
        entry["description"] = f"PST tap change for {pst_id} (tap: {current_tap} -> {new_tap})"
        entry["description_unitaire"] = f"Variation PST {pst_id}"
        self._dict_action[aid] = entry
        logger.info("[simulate_manual_action] Created dynamic PST action '%s'", aid)

    def _create_dynamic_reconnection(self, aid) -> None:
        line_name = aid[len("reco_"):]
        # Reconnect both ends of the line to bus 1.
        topo = {
            "lines_or_bus": {line_name: 1},
            "lines_ex_bus": {line_name: 1},
        }
        entry = self._build_action_entry_from_topology(topo)
        entry["description"] = f"Line reconnection: '{line_name}'"
        entry["description_unitaire"] = f"Reconnexion '{line_name}'"
        self._dict_action[aid] = entry
        logger.info("[simulate_manual_action] Created dynamic reconnection action '%s'", aid)

    def _promote_recent_actions_to_dict(self, action_ids, recent_actions) -> None:
        """Promote heuristic actions found on `_last_result.prioritized_actions`
        into `_dict_action` so that target_mw updates can mutate their content.
        """
        action_scores = self._last_result.get("action_scores") if self._last_result else None
        for aid in action_ids:
            if aid in self._dict_action or aid not in recent_actions:
                continue
            a_obj = recent_actions[aid]["action"]
            topo = {}
            for field in (
                "lines_ex_bus",
                "lines_or_bus",
                "gens_bus",
                "loads_bus",
                "pst_tap",
                "substations",
                "switches",
                "loads_p",
                "gens_p",
            ):
                val = getattr(a_obj, field, None)
                if val:
                    topo[field] = val  # _build_action_entry_from_topology sanitises
            entry = self._build_action_entry_from_topology(topo)
            entry.update(antenna_aggregate_descriptions(action_scores, aid))
            for key in ("description_unitaire", "description"):
                if recent_actions[aid].get(key):
                    entry[key] = recent_actions[aid][key]
            self._dict_action[aid] = entry
            logger.info(
                "[simulate_manual_action] Promoted heuristic action '%s' to registry for target_mw update",
                aid,
            )

    def _apply_target_mw_updates(self, action_ids, target_mw, obs_n1) -> None:
        if target_mw is None:
            return
        for aid in action_ids:
            entry = self._dict_action.get(aid)
            if not entry:
                continue
            content = entry.get("content", {})
            is_redispatch = aid.startswith("redispatch_")
            # target_mw is the action's total, spread pro rata when it acts
            # on several loads / generators (antenna aggregates).
            if "set_load_p" in content:
                for load_name, share in split_target_mw(content["set_load_p"], "load", target_mw, obs_n1).items():
                    sp = compute_reduction_setpoint(load_name, "load", share, obs_n1)
                    content["set_load_p"][load_name] = sp
                    logger.info(
                        "[simulate_manual_action] Updated set_load_p[%s] = %s MW",
                        load_name, sp,
                    )
            if "set_gen_p" in content:
                raising = is_redispatch and float(target_mw) > 0
                for gen_name, share in split_target_mw(content["set_gen_p"], "gen", target_mw, obs_n1, raising).items():
                    if is_redispatch:
                        # target_mw is the signed delta; setpoint = current + delta.
                        default_delta = getattr(config, "REDISPATCH_DEFAULT_DELTA_MW", 10.0)
                        sp = compute_redispatch_setpoint(gen_name, share, obs_n1, default_delta)
                    else:
                        sp = compute_reduction_setpoint(gen_name, "gen", share, obs_n1)
                    content["set_gen_p"][gen_name] = sp
                    logger.info(
                        "[simulate_manual_action] Updated set_gen_p[%s] = %s MW",
                        gen_name, sp,
                    )

    def _apply_target_tap_updates(self, action_ids, target_tap, nm) -> None:
        if target_tap is None:
            return
        for aid in action_ids:
            entry = self._dict_action.get(aid)
            if not entry:
                continue
            content = entry.get("content", {})
            if "pst_tap" not in content:
                continue
            for pst_id in content["pst_tap"]:
                pst_info = nm.get_pst_tap_info(pst_id)
                clamped = clamp_tap(target_tap, pst_info)
                content["pst_tap"][pst_id] = clamped
                if pst_info:
                    logger.info(
                        "[simulate_manual_action] Updated pst_tap[%s] = %s",
                        pst_id, clamped,
                    )
                else:
                    logger.info(
                        "[simulate_manual_action] Updated pst_tap[%s] = %s (no bounds info)",
                        pst_id, target_tap,
                    )

    def _describe_manoeuvres(self, action_ids) -> None:
        """A manoeuvre made in the SLD reads by the MW it sets: those it was just given."""
        for aid in action_ids:
            voltage_level, entry = manoeuvre_voltage_level(aid), self._dict_action.get(aid) or {}
            content = entry.get("content") or {}
            if voltage_level and any(key in content for key in SETPOINT_KEYS.values()):
                entry["description"] = entry["description_unitaire"] = describe_manual_action(content, voltage_level)

    def _build_combined_action_object(self, action_ids, env, recent_actions):
        """Concatenate Grid2Op action objects for each ID into one combined action."""
        try:
            action = None
            for aid in action_ids:
                if aid in self._dict_action:
                    a_obj = env.action_space(self._dict_action[aid]["content"])
                else:
                    a_obj = recent_actions[aid]["action"]
                action = a_obj if action is None else action + a_obj
            return action
        except Exception as e:
            raise ValueError(f"Could not create action from description: {e}")

    def _setpoint_details(self, action_id, action_data, obs_n1) -> dict[str, list[dict] | None]:
        """The MW and the taps an action sets, as its card tells them.

        Of several actions that set one element, the last is applied: they are
        read added up. The id of each says whether the generators it sets are
        redispatched or curtailed.
        """
        topo = action_data["action_topology"]
        redispatched = {
            gen for aid, own in (topo.get("actions") or {action_id: topo}).items() if aid.startswith("redispatch_")
            for gen in own.get("gens_p") or {}
        }
        curtailment = self._compute_curtailment_details(action_data, obs_n1=obs_n1) or []
        redispatch = (self._compute_redispatch_details(action_data, obs_n1=obs_n1) or []) if redispatched else []
        return {
            "load_shedding_details": self._compute_load_shedding_details(action_data, obs_n1=obs_n1),
            "curtailment_details": [d for d in curtailment if d["gen_name"] not in redispatched] or None,
            "redispatch_details": [d for d in redispatch if d["gen_name"] in redispatched] or None,
            "pst_details": self._compute_pst_details(action_data),
        }

    def _resolve_action_description_and_content(self, action_id, description_unitaire, topo) -> tuple:
        """Pull description + content from `_dict_action`, reconstructing from
        topology as a fallback. Guarantees `content` is never None — the
        library's rule validator crashes on `content.get("set_bus", {})`.
        """
        description = description_unitaire
        content = None
        if self._dict_action:
            entry = self._dict_action.get(action_id)
            if entry:
                if "description" in entry:
                    description = entry["description"]
                if "content" in entry:
                    content = entry["content"]

        if content is None and topo:
            try:
                restored = self._build_action_entry_from_topology(topo)
                content = restored.get("content")
            except Exception as e:
                logger.debug("Suppressed exception: %s", e)

        if content is None:
            content = {}
        return description, content

    def _register_action_result(self, action_id, action_data, info_action, obs_simu_action) -> None:
        """Persist the simulated action to `_last_result` and merge into `_dict_action`.

        Uses merge (not replace) on `_dict_action`: the entry of the
        dictionary keeps what the simulation does not know of it.
        """
        if not info_action.get("exception") and obs_simu_action is not None:
            if self._last_result is None:
                self._last_result = {"prioritized_actions": {}}
            if "prioritized_actions" not in self._last_result:
                self._last_result["prioritized_actions"] = {}
            self._last_result["prioritized_actions"][action_id] = action_data

        if self._dict_action is None:
            self._dict_action = {}
        if action_id in self._dict_action:
            existing = self._dict_action[action_id]
            logger.info(
                "[simulate_manual_action] Merging into existing _dict_action['%s']", action_id
            )
            existing["observation"] = action_data.get("observation")
            existing["action"] = action_data.get("action")
            existing["action_topology"] = action_data.get("action_topology")
            # Always update content — even empty {} is valid and must replace
            # a stale None to prevent content.get() crashes.
            if action_data.get("content") is not None:
                existing["content"] = action_data["content"]
        else:
            logger.info(
                "[simulate_manual_action] NEW _dict_action['%s'] (no existing entry)", action_id
            )
            self._dict_action[action_id] = action_data

    @with_network_lock
    def compute_superposition(
        self, action_ids: list[str], disconnected_elements: Any, action_content: dict | None = None
    ) -> dict:
        """The effect of ``action_ids`` together, whatever their number, estimated
        from each of them simulated alone (``services/superposition.py``).

        A combined id counts for the actions it joins. ``action_content``, the
        topology of each action the caller has a card of, says what the action
        is: one not simulated so on this contingency is simulated first.
        ``betas`` come in the order of the ``action_ids`` returned; a
        combination that cannot be estimated returns the ``error`` that says why.
        """
        parts = elementary_action_ids(action_ids)
        if len(parts) < 2:
            raise ValueError("A combination takes at least two different actions.")
        contingency = self._normalize_contingency_elements(disconnected_elements)
        self._ensure_contingency_state_ready(contingency)
        simulated = self._simulated_alone(parts, contingency, action_content or {})

        # The states the simulations started from, for the estimate to be theirs
        context = self._analysis_context or {}
        obs_n, obs_start = context.get("obs"), self._obs_n1_from_context()
        if obs_n is None or obs_start is None:
            env = self._get_simulation_env()
            network = env.network_manager.network
            working_variant = network.get_working_variant_id()
            obs_n, obs_start = self._fetch_n_and_contingency_observations(env, network, contingency)
            network.set_working_variant(working_variant)

        return sanitize_for_json(estimate_combination(
            SimulatedState(obs_start),
            [read_action(obs_start, action_id, simulated[action_id]) for action_id in parts],
            self._estimate_monitoring(obs_n, obs_start, context),
        ))

    def _simulated_alone(self, action_ids: list[str], contingency: list[str], topologies: dict) -> dict[str, dict]:
        """The simulation of each action alone on ``contingency``, at the MW and
        the taps of its topology, done now for those that lack it; empty when it
        does not converge."""
        def known(action_id: str) -> dict:
            entry = ((self._last_result or {}).get("prioritized_actions") or {}).get(action_id) or {}
            stands = simulated_on(entry, contingency) and has_setpoints(entry.get("action"), topologies.get(action_id))
            return entry if stands else {}

        for action_id in action_ids:
            if not known(action_id):
                self.simulate_manual_action(action_id, contingency, action_content=topologies.get(action_id))
        return {action_id: known(action_id) for action_id in action_ids}

    def _estimate_monitoring(self, obs_n: Any, obs_start: Any, context: Any) -> Monitoring:
        """The lines and the overloads an estimate is judged by: those of a
        simulation (see :meth:`simulate_manual_action`)."""
        lines_we_care_about, branches_with_limits = self._get_monitoring_parameters(obs_start)
        monitoring_factor = getattr(config, "MONITORING_FACTOR_THERMAL_LIMITS", 0.95)
        worsening_threshold = getattr(config, "PRE_EXISTING_OVERLOAD_WORSENING_THRESHOLD", 0.02)
        overloaded_ids, _ = resolve_lines_overloaded(
            obs_start, obs_n, context.get("lines_overloaded_names") or context.get("lines_overloaded"),
            None, lines_we_care_about, branches_with_limits, monitoring_factor, worsening_threshold)
        return Monitoring(obs_start.name_line, lines_we_care_about, branches_with_limits,
                          obs_n.rho, overloaded_ids, monitoring_factor, worsening_threshold)
