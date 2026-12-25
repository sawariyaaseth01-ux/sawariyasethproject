"""Server-Sent Events stream that tells a browser the moment its data changes.

Replaces a 5-second full-bootstrap poll per open tab. The payload names what
moved; the browser re-fetches that part with a call it already knows how to
make, and falls back to the full bootstrap when the change is not one of the
narrow topics.

Each connection is filtered for its own viewer. The admin panel shows every
client, so the admin is told about everything. A client is told only about
their own data and about what is genuinely everyone's -- rates, products,
flyers, working hours. That is what stops one client's chat message from
waking eleven other phones, each of which used to answer by re-fetching its
whole bootstrap.
"""

import asyncio
import json

from fastapi import APIRouter, Depends, Request
from fastapi.responses import StreamingResponse

from app import events
from app.auth import get_current_user

router = APIRouter(prefix="/api/events", tags=["Realtime"])

# How often the stream checks the log. This is an in-process comparison, not a
# database call, so a short tick is cheap and makes an update feel instant.
TICK_SECONDS = 0.4

# A comment line is sent after this long without a change, so that proxies and
# load balancers do not close an idle connection.
HEARTBEAT_SECONDS = 20.0


def topics_for_viewer(
    missed: list[tuple[str, str | None]],
    complete: bool,
    role: str,
    client_id: str | None,
) -> list[str]:
    """Which topics this viewer needs to re-fetch, narrowest first.

    An empty list means nothing that moved concerns them, and no event is sent
    at all -- the saving this whole module exists for.
    """
    if not complete:
        # We cannot say what was missed, so the only honest answer is all of
        # it. This is the old behaviour, kept as the fallback.
        return [events.TOPIC_EVERYTHING]

    topics: set[str] = set()
    for topic, changed_for in missed:
        if role != "admin" and changed_for is not None and changed_for != client_id:
            # Another client's data. Nothing on this screen shows it.
            continue
        topics.add(topic)

    if not topics:
        return []
    if events.TOPIC_EVERYTHING in topics:
        # A full re-fetch already covers every narrow topic, so sending both
        # would only make the browser fetch the same rows twice.
        return [events.TOPIC_EVERYTHING]
    return sorted(topics)


@router.get("/stream")
async def stream_changes(request: Request, _user: dict = Depends(get_current_user)):
    role = _user.get("role") or ""
    client_id = _user.get("sub") if role == "client" else None

    async def event_generator():
        last = events.current()
        # Tell the browser where the log stands right now, which also confirms
        # to it that the stream is open.
        yield f"data: {json.dumps({'v': last, 'hello': True})}\n\n"

        idle = 0.0
        while True:
            if await request.is_disconnected():
                break
            await asyncio.sleep(TICK_SECONDS)

            now, missed, complete = events.changes_since(last)
            if now != last:
                # Move the pointer whether or not this viewer is told, so the
                # same changes are not weighed again on the next tick.
                last = now
                topics = topics_for_viewer(missed, complete, role, client_id)
                if topics:
                    idle = 0.0
                    yield f"data: {json.dumps({'v': now, 'topics': topics})}\n\n"
                    continue

            idle += TICK_SECONDS
            if idle >= HEARTBEAT_SECONDS:
                idle = 0.0
                yield ": keep-alive\n\n"

    return StreamingResponse(
        event_generator(),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache, no-transform",
            # GZipMiddleware streams through a gzip buffer that is only
            # flushed when it closes, which would hold every push back until
            # the stream ended. Starlette skips a response that already
            # declares an encoding, so this keeps the stream unbuffered.
            "Content-Encoding": "identity",
            "Connection": "keep-alive",
            # Render and most nginx front ends buffer responses by default,
            # which would hold each push back until the buffer filled.
            "X-Accel-Buffering": "no",
        },
    )
