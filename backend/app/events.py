"""A tiny in-process change log, so open browsers can be pushed an update
instead of re-fetching the whole bootstrap on a timer.

Every successful write to the API records a change here. The SSE endpoint in
``app.routers.events`` watches the log and tells each connected browser what
moved, so the browser can re-fetch only the part that did.

Why this is not just a counter
------------------------------
It used to be one global integer. Any write by anyone moved it, and every
connected browser answered by re-fetching its entire bootstrap -- about a
dozen database queries each. With twelve clients and the admin online, one
chat message meant roughly a hundred and fifty simultaneous queries, almost
all of them for data nobody had changed. Measured against production, that
pushed a response from two seconds when idle to between seven and seventeen
under a burst, which is why the portal felt quick when quiet and slow exactly
when it was busiest.

So each change now carries two things:

``topic``
    What kind of data moved -- ``chat``, ``orders``, or ``everything`` when it
    is something less common and not worth a narrow path of its own. A browser
    told ``chat`` re-fetches chat alone.

``client_id``
    Whose data moved, or ``None`` when it is everyone's (rates, flyers,
    products, working hours). A client is only woken for their own.

Both default to the widest value, so an endpoint that says nothing behaves
exactly as everything did before: a full refresh for everybody. Narrowing is
opt-in, which means a new endpoint can never be made stale by forgetting to
declare itself -- the worst it can do is be as wasteful as the old code.

The log is a plain deque behind a threading lock rather than an asyncio
primitive on purpose: most endpoints in this app are ordinary ``def``
functions, which FastAPI runs in a worker thread, so they cannot safely touch
asyncio objects belonging to the event loop.

This is per-process state. With more than one worker, a write served by worker
A does not reach worker B's log, so a browser attached to B would miss the
push. The frontend therefore keeps a slow background poll as a safety net, and
the deployment runs a single worker.
"""

import threading
from collections import deque

# Said of a change when there is no narrower topic for it. A browser that
# receives this re-fetches its whole bootstrap, which is what every change
# used to cost.
TOPIC_EVERYTHING = "everything"

# The topics a browser knows how to fetch on their own. Anything outside this
# set is widened to TOPIC_EVERYTHING before it is sent, so the server can never
# name a slice the browser has no way to refresh.
NARROW_TOPICS = frozenset({"chat", "orders"})

# How many recent changes to remember. A browser compares against the version
# it last saw; if that is older than everything still here, we can no longer
# say what it missed and tell it to re-fetch the lot. At well under a hundred
# writes a minute in practice, this is minutes of history.
HISTORY_LIMIT = 512

_lock = threading.Lock()
_version = 0
_history: deque = deque(maxlen=HISTORY_LIMIT)


def bump(topic: str = TOPIC_EVERYTHING, client_id: str | None = None) -> int:
    """Record that something changed. Returns the new version.

    ``topic`` is widened to ``everything`` if it is not one a browser can
    fetch by itself, so a typo costs a full refresh rather than a screen that
    never updates.
    """
    if topic not in NARROW_TOPICS:
        topic = TOPIC_EVERYTHING
    global _version
    with _lock:
        _version += 1
        _history.append((_version, topic, client_id or None))
        return _version


def current() -> int:
    """The version a browser should compare against."""
    with _lock:
        return _version


def changes_since(version: int) -> tuple[int, list[tuple[str, str | None]], bool]:
    """What has changed since ``version``.

    Returns the current version, the changes after ``version`` as
    ``(topic, client_id)`` pairs, and whether the history still reached far
    enough back to answer honestly. When it does not -- a browser that was
    away a long time, or a burst longer than the log -- the caller should
    treat it as everything having changed rather than trust a partial answer.
    """
    with _lock:
        now = _version
        if version >= now:
            return now, [], True
        if not _history:
            # Nothing remembered but the version has moved: the only safe
            # answer is that we do not know what it was.
            return now, [], False
        oldest_recorded = _history[0][0]
        # The log holds every version after oldest_recorded - 1, so a browser
        # at or after that point can be told exactly what it missed.
        complete = version >= oldest_recorded - 1
        missed = [(topic, cid) for (v, topic, cid) in _history if v > version]
    return now, missed, complete


def reset_for_tests() -> None:
    """Forget everything. Only for tests, which must not see each other's
    changes."""
    global _version
    with _lock:
        _version = 0
        _history.clear()
