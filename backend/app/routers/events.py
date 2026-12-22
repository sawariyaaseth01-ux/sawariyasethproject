"""Server-Sent Events stream that tells a browser the moment data changes.

Replaces a 5-second full-bootstrap poll per open tab. The payload here is only a
version number; the browser re-fetches the data it already knows how to fetch.
"""

import asyncio
import json

from fastapi import APIRouter, Depends, Request
from fastapi.responses import StreamingResponse

from app import events
from app.auth import get_current_user

router = APIRouter(prefix="/api/events", tags=["Realtime"])

# How often the stream checks the counter. This is an in-process integer
# comparison, not a database call, so a short tick is cheap and makes an update
# feel instant.
TICK_SECONDS = 0.4

# A comment line is sent after this long without a change, so that proxies and
# load balancers do not close an idle connection.
HEARTBEAT_SECONDS = 20.0


@router.get("/stream")
async def stream_changes(request: Request, _user: dict = Depends(get_current_user)):
    async def event_generator():
        last = events.current()
        # Tell the browser where the counter stands right now, which also
        # confirms to it that the stream is open.
        yield f"data: {json.dumps({'v': last, 'hello': True})}\n\n"

        idle = 0.0
        while True:
            if await request.is_disconnected():
                break
            await asyncio.sleep(TICK_SECONDS)
            now = events.current()
            if now != last:
                last = now
                idle = 0.0
                yield f"data: {json.dumps({'v': now})}\n\n"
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
