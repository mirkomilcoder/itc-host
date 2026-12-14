# ITC-HOST: gunicorn settings for generated Django images.
# With DEBUG=False Django's default logging prints nothing for a 500, so the service's logs show only
# "500" in the access log and never why. After each worker has loaded the app (Django's logging is set up
# by then) this adds one stderr handler for django.request errors, unless the project already logs them
# to the console itself. A gunicorn.conf.py in the project still applies (and its own hook still runs).
import logging
import os
import sys

if os.path.isfile("gunicorn.conf.py"):
    with open("gunicorn.conf.py", encoding="utf-8") as _f:
        exec(compile(_f.read(), "gunicorn.conf.py", "exec"))

_their_hook = globals().get("post_worker_init")


def _logs_to_console(logger):
    try:
        from django.utils.log import RequireDebugTrue
    except Exception:  # not Django after all
        return True
    node = logger
    while node is not None:
        for h in node.handlers:
            if type(h) is logging.StreamHandler and not any(isinstance(f, RequireDebugTrue) for f in h.filters):
                return True
        if not node.propagate:
            break
        node = node.parent
    return False


def post_worker_init(worker):
    if callable(_their_hook):
        _their_hook(worker)
    logger = logging.getLogger("django.request")
    if _logs_to_console(logger):
        return
    h = logging.StreamHandler(sys.stderr)
    h.setLevel(logging.ERROR)
    h.setFormatter(logging.Formatter("[django] %(levelname)s %(message)s"))
    logger.addHandler(h)
