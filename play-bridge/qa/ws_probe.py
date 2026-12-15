"""QA: one WebSocket connection to the bridge; prints the messages and the close code as JSON.
Node's built-in WebSocket (undici) loses a refusal message when the server closes at once, so refusals
are probed with the Python websockets library. Usage: python3 ws_probe.py <ws url> [seconds]"""
import asyncio
import json
import sys

import websockets


async def main(url, seconds):
    out = {"messages": [], "close": None}
    try:
        async with websockets.connect(url) as ws:
            try:
                while True:
                    m = await asyncio.wait_for(ws.recv(), seconds)
                    out["messages"].append(json.loads(m))
            except websockets.ConnectionClosed as e:
                out["close"] = [e.rcvd.code, e.rcvd.reason] if e.rcvd else ["no close frame"]
            except asyncio.TimeoutError:
                out["close"] = ["still open after %ss" % seconds]
    except Exception as e:
        out["close"] = ["connect failed: " + repr(e)]
    print(json.dumps(out))


asyncio.run(main(sys.argv[1], float(sys.argv[2]) if len(sys.argv) > 2 else 4))
