"""Server-password check for the owner's web terminal, and the one-time tickets it hands out.

The gateway runs as the administrator's own Linux user (never root), so PAM checks *that* user's
password through pam_unix's setuid helper (unix_chkpwd), which only answers for the calling user.
The password is never stored, logged or kept in memory longer than the PAM conversation.
"""
from __future__ import annotations

import ctypes
import ctypes.util
import hmac
import os
import pwd
import secrets
import time

SERVICE = "itc-terminal"  # /etc/pam.d/itc-terminal (installed by configs/itc/update.sh); PAM falls back to "other"
MAX_LEN = 512

PAM_PROMPT_ECHO_OFF, PAM_PROMPT_ECHO_ON = 1, 2
PAM_SUCCESS = 0


class _Message(ctypes.Structure):
    _fields_ = [("msg_style", ctypes.c_int), ("msg", ctypes.c_char_p)]


class _Response(ctypes.Structure):
    _fields_ = [("resp", ctypes.c_char_p), ("resp_retcode", ctypes.c_int)]


_CONV_FUNC = ctypes.CFUNCTYPE(ctypes.c_int, ctypes.c_int, ctypes.POINTER(ctypes.POINTER(_Message)),
                              ctypes.POINTER(ctypes.POINTER(_Response)), ctypes.c_void_p)


class _Conv(ctypes.Structure):
    _fields_ = [("conv", _CONV_FUNC), ("appdata_ptr", ctypes.c_void_p)]


_pam = None


def _lib():
    global _pam
    if _pam is None:
        name = ctypes.util.find_library("pam") or "libpam.so.0"
        lib = ctypes.CDLL(name)
        libc = ctypes.CDLL(ctypes.util.find_library("c") or "libc.so.6")
        lib.pam_start.argtypes = [ctypes.c_char_p, ctypes.c_char_p, ctypes.POINTER(_Conv), ctypes.POINTER(ctypes.c_void_p)]
        lib.pam_authenticate.argtypes = [ctypes.c_void_p, ctypes.c_int]
        lib.pam_acct_mgmt.argtypes = [ctypes.c_void_p, ctypes.c_int]
        lib.pam_end.argtypes = [ctypes.c_void_p, ctypes.c_int]
        libc.calloc.restype = ctypes.c_void_p
        libc.calloc.argtypes = [ctypes.c_size_t, ctypes.c_size_t]
        libc.strdup.restype = ctypes.c_void_p
        libc.strdup.argtypes = [ctypes.c_char_p]
        _pam = (lib, libc)
    return _pam


def current_user() -> str:
    return pwd.getpwuid(os.getuid()).pw_name


def check_password(password: str, user: str | None = None) -> bool:
    """True when `password` is the Linux password of `user` (default: the gateway's own user). Blocking:
    run it in a thread. pam_unix sleeps ~2 s after a wrong password, which also slows guessing."""
    if not password or len(password) > MAX_LEN or "\x00" in password:
        return False
    try:
        lib, libc = _lib()
    except OSError:
        return False
    secret = password.encode()

    @_CONV_FUNC
    def conv(n, msgs, resp, _data):  # PAM frees what we allocate here, so allocate with libc
        arr = libc.calloc(n, ctypes.sizeof(_Response))
        if not arr:
            return 5  # PAM_BUF_ERR
        out = ctypes.cast(arr, ctypes.POINTER(_Response))
        for i in range(n):
            if msgs[i].contents.msg_style in (PAM_PROMPT_ECHO_OFF, PAM_PROMPT_ECHO_ON):
                out[i].resp = ctypes.cast(libc.strdup(secret), ctypes.c_char_p)
        resp[0] = out
        return PAM_SUCCESS

    handle = ctypes.c_void_p()
    c = _Conv(conv, None)
    if lib.pam_start(SERVICE.encode(), (user or current_user()).encode(), ctypes.byref(c), ctypes.byref(handle)) != PAM_SUCCESS:
        return False
    try:
        rc = lib.pam_authenticate(handle, 0)
        if rc == PAM_SUCCESS:
            rc = lib.pam_acct_mgmt(handle, 0)
        return rc == PAM_SUCCESS
    finally:
        lib.pam_end(handle, 0)


class TermTickets:
    """One-time tickets: unlock with the password, then open the terminal WebSocket within `ttl` seconds.
    A ticket is bound to the browser session that asked for it and works once."""

    def __init__(self, ttl: float = 60, now=time.monotonic):
        self.ttl, self.now = ttl, now
        self.items: dict[str, tuple[str, float]] = {}

    def issue(self, session_key: str) -> str:
        t = self.now()
        self.items = {k: v for k, v in self.items.items() if v[1] > t}
        tok = secrets.token_urlsafe(32)
        self.items[tok] = (session_key, t + self.ttl)
        return tok

    def take(self, tok: str, session_key: str) -> bool:
        item = self.items.pop(tok or "", None)
        return bool(item) and item[1] > self.now() and hmac.compare_digest(item[0], session_key)
