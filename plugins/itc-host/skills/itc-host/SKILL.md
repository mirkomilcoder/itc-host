---
name: itc-host
description: Work with services hosted on an ITC-HOST server through the itc-host MCP tools. Use when the user asks why their app, site or bot on ITC-HOST is down or failing to deploy, wants its logs, wants to deploy, restart, stop, roll back, or change a service's settings or environment variables.
---

# Working with ITC-HOST services

ITC-HOST is a self-hosted hosting panel. Each **service** is an app, site, bot or database built from a GitHub
repository branch and run in its own container. The `itc-host` MCP server exposes the services the signed-in
person created or was added to, never anyone else's.

## Find the service first

Call `list_services` and use the exact `service` name it returns. If the user names a project or a URL, match it
against the `project` and `url` fields instead of guessing.

## Why is it down, or why did the deploy fail?

1. `service_status`: look at `current.state` and the newest entries of `deploys` (state, commit, error).
2. If the newest deploy failed, read it with `deploy_log` and that deploy's `id`. The error is near the end:
   a failed build step, a missing dependency, or a health check that got no answer.
3. If the service runs but misbehaves, read `service_logs` (start with 200 lines).
4. Explain the cause in plain words and propose one fix. Common causes:
   - the app does not listen on `0.0.0.0:$PORT`;
   - an environment variable is missing (compare `variables` in `service_status` with what the code reads);
   - the health path does not answer 2xx/3xx;
   - the container ran out of memory.

## Changing things

`deploy`, `cancel_deploy`, `control`, `rollback`, `write_file`, `set_variables` and `update_settings` change a
live service, and Claude asks the user before each call. Before calling one:

- say which service it touches and what will happen (for example "stop takes the site offline");
- for `rollback`, name the deploy you will go back to (its commit and date from `service_status`);
- after `deploy`, follow it with `service_status` and `deploy_log` until it is `success` or `failed`.

`write_file` works only while auto-deploy from GitHub is off; release the edit with `deploy` and `local=true`.
Settings and variables take effect on the next deploy.

## Secrets

Variable values are write-only: no tool returns them, and logs show them as `••••••`. Files such as `.env`,
`.key`, `.pem`, SSH keys and credential files cannot be read or written. Never ask the user to paste a secret into the chat to work around
this; they can set it in the panel or give it to `set_variables` themselves.
