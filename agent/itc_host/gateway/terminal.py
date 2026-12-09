"""Web terminal: a login shell in a pty — the gateway's own (non-root) user for the owner,
the developer's own Linux user (through itc-devenv, inside its CPU/RAM slice) for developers.

Protocol over the WebSocket:
  client → server  text JSON {"t":"i","d":"<input>"} | {"t":"r","c":cols,"r":rows}
  server → client  binary   raw terminal output
sudo works as usual and asks for the Linux password inside the terminal.
"""

from __future__ import annotations

import asyncio
import fcntl
import json
import logging
import os
import pwd
import signal
import struct
import subprocess
import termios

log = logging.getLogger("itc.gateway.terminal")

MAX_SESSIONS = 4
IDLE_LIMIT = 30 * 60
_active = 0


def _set_size(fd: int, cols: int, rows: int) -> None:
    cols = max(10, min(int(cols), 500))
    rows = max(5, min(int(rows), 200))
    fcntl.ioctl(fd, termios.TIOCSWINSZ, struct.pack("HHHH", rows, cols, 0, 0))


async def run_terminal(ws, who: str, argv: list[str] | None = None) -> None:
    """Bridge one aiohttp WebSocketResponse to a fresh shell. Returns when either side closes."""
    global _active
    if _active >= MAX_SESSIONS:
        await ws.close(code=4429, message=b"too many terminals")
        return
    _active += 1
    pw = pwd.getpwuid(os.getuid())
    master, slave = os.openpty()
    _set_size(master, 120, 32)
    env = {
        "HOME": pw.pw_dir, "USER": pw.pw_name, "LOGNAME": pw.pw_name, "SHELL": pw.pw_shell or "/bin/bash",
        "TERM": "xterm-256color", "COLORTERM": "truecolor", "LANG": os.environ.get("LANG", "C.UTF-8"),
        "PATH": "/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin",
    }
    proc = subprocess.Popen(
        argv or [pw.pw_shell or "/bin/bash", "-l"], stdin=slave, stdout=slave, stderr=slave,
        cwd=pw.pw_dir, env=env, start_new_session=True, close_fds=True,
    )
    os.close(slave)
    os.set_blocking(master, False)
    log.info("terminal opened by %s (pid %s)", who, proc.pid)
    loop = asyncio.get_running_loop()
    out_q: asyncio.Queue[bytes | None] = asyncio.Queue(maxsize=256)

    def on_readable() -> None:
        try:
            data = os.read(master, 65536)
        except BlockingIOError:
            return
        except OSError:
            data = b""
        if not data:
            loop.remove_reader(master)
            out_q.put_nowait(None)
            return
        if not out_q.full():
            out_q.put_nowait(data)

    loop.add_reader(master, on_readable)

    async def pump_out() -> None:
        while (chunk := await out_q.get()) is not None:
            await ws.send_bytes(chunk)
        await ws.close()

    pump = asyncio.create_task(pump_out())
    try:
        while True:
            try:
                msg = await asyncio.wait_for(ws.receive(), timeout=IDLE_LIMIT)
            except asyncio.TimeoutError:
                break
            if msg.type != 1:  # aiohttp.WSMsgType.TEXT
                break
            if len(msg.data) > 65536:
                continue
            try:
                m = json.loads(msg.data)
            except ValueError:
                continue
            if m.get("t") == "i" and isinstance(m.get("d"), str):
                os.write(master, m["d"].encode())
            elif m.get("t") == "r":
                _set_size(master, m.get("c", 120), m.get("r", 32))
    finally:
        _active -= 1
        pump.cancel()
        try:
            loop.remove_reader(master)
        except Exception:  # noqa: BLE001
            pass
        try:
            os.killpg(proc.pid, signal.SIGHUP)
        except ProcessLookupError:
            pass
        try:
            await asyncio.wait_for(asyncio.to_thread(proc.wait), 3)
        except asyncio.TimeoutError:
            try:
                os.killpg(proc.pid, signal.SIGKILL)
            except ProcessLookupError:
                pass
        os.close(master)
        log.info("terminal closed by %s", who)
