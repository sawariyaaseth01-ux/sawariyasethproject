"""A tiny in-process change counter, so open browsers can be pushed an update
instead of re-fetching the whole bootstrap on a timer.

Every successful write to the API bumps ``_version``. The SSE endpoint in
``app.routers.events`` watches that number and tells each connected browser the
moment it moves; the browser then re-fetches once, immediately, instead of
waiting out a polling tick.

The counter is a plain integer behind a threading lock rather than an asyncio
primitive on purpose: most endpoints in this app are ordinary ``def`` functions,
which FastAPI runs in a worker thread, so they cannot safely touch asyncio
objects belonging to the event loop.

This is per-process state. With more than one worker, a write served by worker A
does not bump worker B's counter, so a browser attached to B would miss the
push. The frontend therefore keeps a slow background poll as a safety net, and
the deployment runs a single worker.
"""

import threading

_lock = threading.Lock()
_version = 0


def bump() -> int:
    """Record that something changed. Returns the new version."""
    global _version
    with _lock:
        _version += 1
        return _version


def current() -> int:
    """The version a browser should compare against."""
    with _lock:
        return _version
