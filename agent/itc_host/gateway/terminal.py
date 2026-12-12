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
import select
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


def _write_all(fd: int, data: bytes) -> None:
    """Write everything (a big paste) to the non-blocking pty; wait briefly when the shell is not reading."""
    view = memoryview(data)
    while view:
        try:
            view = view[os.write(fd, view):]
        except BlockingIOError:
            select.select([], [fd], [], 1)


async def run_terminal(ws, who: str, argv: list[str] | None = None) -> None:
    """Bridge one aiohttp WebSocketResponse to a fresh shell. Returns when either side closes."""
    global _active
    if _active >= MAX_SESSIONS:
        await ws.close(code=4429, message=b"too many terminals")
        return
    pw = pwd.getpwuid(os.getuid())
    env = {
        "HOME": pw.pw_dir, "USER": pw.pw_name, "LOGNAME": pw.pw_name, "SHELL": pw.pw_shell or "/bin/bash",
        "TERM": "xterm-256color", "COLORTERM": "truecolor", "LANG": os.environ.get("LANG", "C.UTF-8"),
        "PATH": "/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin",
    }
    master, slave = os.openpty()
    try:
        _set_size(master, 120, 32)
        proc = subprocess.Popen(
            argv or [pw.pw_shell or "/bin/bash", "-l"], stdin=slave, stdout=slave, stderr=slave,
            cwd=pw.pw_dir, env=env, start_new_session=True, close_fds=True,
        )
    except OSError:
        os.close(master)
        log.exception("terminal for %s could not start", who)
        await ws.close(code=1011, message=b"shell failed to start")
        return
    finally:
        os.close(slave)
    _active += 1
    os.set_blocking(master, False)
    log.info("terminal opened by %s (pid %s)", who, proc.pid)
    loop = asyncio.get_running_loop()
    # bounded: when the browser is slower than the shell, stop reading the pty (the shell then waits)
    # instead of dropping output — dropped bytes break escape sequences and garble the screen
    out_q: asyncio.Queue[bytes | None] = asyncio.Queue(maxsize=64)
    reading = True

    def on_readable() -> None:
        nonlocal reading
        try:
            data = os.read(master, 65536)
        except BlockingIOError:
            return
        except OSError:
            data = b""
        if not data:
            loop.remove_reader(master)
            reading = False
            out_q.put_nowait(None)
            return
        out_q.put_nowait(data)
        if out_q.full():
            loop.remove_reader(master)
            reading = False

    loop.add_reader(master, on_readable)

    async def pump_out() -> None:
        nonlocal reading
        while (chunk := await out_q.get()) is not None:
            await ws.send_bytes(chunk)
            if not reading and out_q.qsize() < out_q.maxsize // 2:
                reading = True
                loop.add_reader(master, on_readable)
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
            if not isinstance(m, dict):
                continue
            if m.get("t") == "i" and isinstance(m.get("d"), str):
                try:
                    await loop.run_in_executor(None, _write_all, master, m["d"].encode())
                except OSError:  # the shell has exited
                    break
            elif m.get("t") == "r":
                try:
                    _set_size(master, m.get("c", 120), m.get("r", 32))
                except (TypeError, ValueError, OSError):
                    continue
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
            await asyncio.to_thread(proc.wait)  # reap it: no zombie per closed terminal
        os.close(master)
        log.info("terminal closed by %s", who)
