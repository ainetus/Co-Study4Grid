# Copyright (c) 2025-2026, RTE (https://www.rte-france.com)
# This Source Code Form is subject to the terms of the Mozilla Public License, version 2.0.
# If a copy of the Mozilla Public License, version 2.0 was not distributed with this file,
# you can obtain one at http://mozilla.org/MPL/2.0/.
# SPDX-License-Identifier: MPL-2.0
"""Seats: which worker serves which player, and when workers start and stop.

- A player takes a seat at their first study load (``POST /api/config``) and
  gets a **fresh worker at every study load**. That request wipes all study
  state anyway, and a worker's memory only grows from study to study and is
  only returned when the process ends (``docs/architecture/multi-player-space-design.md``
  §2). The previous worker stops once its in-flight requests are done.
- ``warm`` workers are kept started ahead, so a study load does not wait for
  the ~3 s a worker takes to import the scientific stack.
- A seat is admitted only while its reservation fits (:mod:`.capacity`);
  otherwise :class:`ServerFull`.
- Seats with no request (heartbeats included) for ``idle_timeout_s`` are
  freed. So are workers that died, and workers using more than
  ``rss_limit_factor`` × their reservation.
"""
from __future__ import annotations

import asyncio
import logging
import time
from collections import OrderedDict
from collections.abc import Callable
from dataclasses import dataclass

from expert_backend.gateway.capacity import Capacity
from expert_backend.gateway.workers import Worker, WorkerStartError

logger = logging.getLogger(__name__)

DRAIN_TIMEOUT_S = 120.0
# Seats that ended (idle, released, dead worker) are remembered, so a request
# from that tab is told its session ended instead of being taken for a new one.
MAX_REMEMBERED_ENDED = 5000


class ServerFull(Exception):
    """No room for one more player."""


@dataclass
class Seat:
    worker: Worker
    reservation_mb: int
    last_seen: float


class WorkerPool:
    def __init__(
        self,
        factory: Callable[[], Worker],
        capacity: Capacity,
        *,
        warm: int = 1,
        idle_timeout_s: float = 300.0,
        max_players: int = 0,
        ready_timeout_s: float = 180.0,
        rss_limit_factor: float = 1.5,
        clock: Callable[[], float] = time.monotonic,
    ) -> None:
        self._factory = factory
        self.capacity = capacity
        self.warm = warm
        self.idle_timeout_s = idle_timeout_s
        self.max_players = max_players
        self.ready_timeout_s = ready_timeout_s
        self.rss_limit_factor = rss_limit_factor
        self._clock = clock
        self._seats: dict[str, Seat] = {}
        self._spares: list[Worker] = []
        self._ended: OrderedDict[str, None] = OrderedDict()
        self._lock = asyncio.Lock()
        self._background: set[asyncio.Task[None]] = set()

    # -- lifecycle -----------------------------------------------------------

    async def start(self) -> None:
        async with self._lock:
            self._refill_spares()

    async def stop_all(self) -> None:
        async with self._lock:
            workers = [s.worker for s in self._seats.values()] + self._spares
            self._seats.clear()
            self._spares = []
        await asyncio.gather(*(w.stop() for w in workers), return_exceptions=True)
        for task in list(self._background):
            task.cancel()

    def _refill_spares(self) -> None:
        while len(self._spares) < self.warm:
            self._spares.append(self._factory())

    def _retire(self, worker: Worker) -> None:
        task = asyncio.ensure_future(self._drain_and_stop(worker))
        self._background.add(task)
        task.add_done_callback(self._background.discard)

    @staticmethod
    async def _drain_and_stop(worker: Worker) -> None:
        loop = asyncio.get_running_loop()
        deadline = loop.time() + DRAIN_TIMEOUT_S
        while worker.inflight > 0 and loop.time() < deadline:
            await asyncio.sleep(0.1)
        await worker.stop()

    # -- seats ---------------------------------------------------------------

    def reserved_mb(self, excluding: str | None = None) -> int:
        return sum(s.reservation_mb for sid, s in self._seats.items() if sid != excluding)

    async def bind(self, sid: str, network_path: str) -> Worker:
        """Give ``sid`` a fresh worker for a new study on ``network_path``."""
        reservation = self.capacity.reservation_mb(network_path)
        async with self._lock:
            previous = self._seats.get(sid)
            if previous is None and self.max_players and len(self._seats) >= self.max_players:
                raise ServerFull(f"all {self.max_players} seats are taken")
            if not self.capacity.admits(self.reserved_mb(excluding=sid), reservation, self.warm):
                raise ServerFull(f"not enough memory left for this grid ({reservation} MB needed)")
            worker = self._spares.pop(0) if self._spares else self._factory()
            self._seats[sid] = Seat(worker, reservation, self._clock())
            self._ended.pop(sid, None)
            self._refill_spares()
        if previous is not None:
            self._retire(previous.worker)
        try:
            await worker.wait_ready(self.ready_timeout_s)
        except Exception:
            async with self._lock:
                if self._seats.get(sid) and self._seats[sid].worker is worker:
                    del self._seats[sid]
            self._retire(worker)
            raise
        logger.info("seat %s… → worker %s (%d MB reserved, %d players)",
                    sid[:8], worker.id, reservation, len(self._seats))
        return worker

    async def worker_for(self, sid: str) -> Worker | None:
        """The live worker of ``sid`` (ready), or None when it has no seat."""
        seat = self._seats.get(sid)
        if seat is None:
            return None
        seat.last_seen = self._clock()
        try:
            await seat.worker.wait_ready(self.ready_timeout_s)
        except WorkerStartError:
            await self.release(sid)
            return None
        if not seat.worker.alive():
            await self.release(sid)
            return None
        return seat.worker

    async def spare(self) -> Worker:
        """A started worker with no study, for stateless reads (``/api/models``)."""
        async with self._lock:
            self._refill_spares()
            worker = self._spares[0]
        await worker.wait_ready(self.ready_timeout_s)
        return worker

    def touch(self, sid: str) -> bool:
        seat = self._seats.get(sid)
        if seat is None:
            return False
        seat.last_seen = self._clock()
        return True

    def is_seated(self, sid: str) -> bool:
        return sid in self._seats

    def seats_left(self, sid: str, network_path: str) -> int:
        """How many players studying ``network_path`` could still sit down.

        ``sid``'s own seat counts as free: its next study load replaces it.
        """
        reservation = self.capacity.reservation_mb(network_path)
        room = self.capacity.available_mb(self.reserved_mb(excluding=sid), self.warm)
        seats = max(0, room // reservation)
        if self.max_players:
            others = sum(1 for k in self._seats if k != sid)
            seats = min(seats, max(0, self.max_players - others))
        return seats

    def has_ended(self, sid: str) -> bool:
        """``sid`` had a seat that is gone (as opposed to a tab yet to load a study)."""
        return sid in self._ended

    async def release(self, sid: str) -> bool:
        async with self._lock:
            seat = self._seats.pop(sid, None)
            if seat is not None:
                self._ended[sid] = None
                while len(self._ended) > MAX_REMEMBERED_ENDED:
                    self._ended.popitem(last=False)
        if seat is None:
            return False
        self._retire(seat.worker)
        logger.info("seat %s… released (worker %s)", sid[:8], seat.worker.id)
        return True

    # -- housekeeping ----------------------------------------------------------

    async def sweep(self) -> list[str]:
        """Free idle seats, dead workers and workers over their memory limit."""
        now = self._clock()
        freed = []
        for sid, seat in list(self._seats.items()):
            worker = seat.worker
            reason = None
            if not worker.alive():
                reason = "worker died"
            elif worker.inflight == 0 and now - seat.last_seen > self.idle_timeout_s:
                reason = "idle"
            else:
                rss = worker.rss_mb()
                if rss is not None and rss > self.rss_limit_factor * seat.reservation_mb:
                    reason = f"{rss:.0f} MB used, over {self.rss_limit_factor}× its reservation"
            if reason and await self.release(sid):
                logger.warning("seat %s… freed: %s", sid[:8], reason)
                freed.append(sid)
        async with self._lock:
            dead = [w for w in self._spares if not w.alive()]
            self._spares = [w for w in self._spares if w.alive()]
            self._refill_spares()
        for worker in dead:
            self._retire(worker)
        return freed

    async def run_housekeeping(self, interval_s: float = 30.0) -> None:
        while True:
            await asyncio.sleep(interval_s)
            try:
                await self.sweep()
            except Exception:
                logger.exception("gateway housekeeping failed")

    def status(self) -> dict:
        reserved = self.reserved_mb()
        return {
            "players": len(self._seats),
            "max_players": self.max_players or None,
            "warm_workers": len(self._spares),
            "memory_budget_mb": self.capacity.budget_mb,
            "memory_reserved_mb": reserved,
            "memory_available_mb": max(0, self.capacity.available_mb(reserved, self.warm)),
        }
