"""Web terminal bridge: no lost output under load, bad client messages are ignored, failures don't leak slots."""

import asyncio
import json
from types import SimpleNamespace

from itc_host.gateway import terminal


class FakeWS:
    def __init__(self, inbox, done_marker=b"END-OF-TEST"):
        self.inbox, self.got, self.closed, self.marker = list(inbox), bytearray(), False, done_marker
        self.done = asyncio.Event()

    async def receive(self):
        if self.inbox:
            return SimpleNamespace(type=1, data=self.inbox.pop(0))
        await self.done.wait()
        return SimpleNamespace(type=8, data=None)  # CLOSE

    async def send_bytes(self, b):
        await asyncio.sleep(0)  # a slow browser
        self.got += b
        if self.marker in self.got:
            self.done.set()

    async def close(self, code=1000, message=b""):
        self.closed = True
        self.done.set()


def test_big_output_arrives_whole_and_bad_messages_are_ignored():
    n = 2_000_000
    inbox = [json.dumps([1]), json.dumps("x"), json.dumps({"t": "r", "c": "wide", "r": None}),
             json.dumps({"t": "r", "c": 100, "r": 30})]
    ws = FakeWS(inbox)
    argv = ["sh", "-c", f"head -c {n} /dev/zero | tr '\\0' a; printf END-OF-TEST"]
    asyncio.run(asyncio.wait_for(terminal.run_terminal(ws, "t", argv), 30))
    assert bytes(ws.got).count(b"a") == n
    assert terminal._active == 0


def test_input_reaches_the_shell():
    ws = FakeWS([json.dumps({"t": "i", "d": "x" * 200 + "\n"})], b"GOT 200")
    argv = ["sh", "-c", 'read l; printf "GOT %s" "${#l}"']
    asyncio.run(asyncio.wait_for(terminal.run_terminal(ws, "t", argv), 15))
    assert b"GOT 200" in ws.got


def test_a_shell_that_cannot_start_frees_its_slot():
    ws = FakeWS([])
    asyncio.run(terminal.run_terminal(ws, "t", ["/nonexistent/shell"]))
    assert ws.closed and terminal._active == 0
