"""ITC-HOST gateway: the web panel's only entry point.

Serves the panel (static files) over HTTPS and guards everything behind
GitHub sign-in. Runs as the server's admin Linux user, so the Guardian API
(SO_PEERCRED) and the web terminal act with that user's rights — never root.

Login is GitHub OAuth only, restricted to an allowlist of numeric GitHub user
ids (a login name can be renamed and re-registered by someone else; an id
cannot). The GitHub access token is used once to read the profile and then
dropped.
"""
