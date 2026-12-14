import pytest

from itc_host.paas.detect import DetectError, detect


def make(tmp_path, files: dict[str, str]):
    for name, body in files.items():
        p = tmp_path / name
        p.parent.mkdir(parents=True, exist_ok=True)
        p.write_text(body)
    return tmp_path


def test_own_dockerfile_wins(tmp_path):
    d = detect(make(tmp_path, {"Dockerfile": "FROM scratch", "manage.py": "", "requirements.txt": "django"}))
    assert d.type == "dockerfile" and d.web


def test_django_finds_wsgi_module(tmp_path):
    d = detect(make(tmp_path, {"manage.py": "", "requirements.txt": "Django==5.1\n", "shop/wsgi.py": "application = 1"}))
    assert (d.type, d.vars["WSGI"], d.vars["INSTALL"]) == ("django", "shop.wsgi", "pip install -r requirements.txt")


def test_fastapi_finds_app_object(tmp_path):
    d = detect(make(tmp_path, {"requirements.txt": "fastapi\nuvicorn", "app/main.py": "from fastapi import FastAPI\napi = FastAPI()\n"}))
    assert (d.type, d.vars["ASGI"]) == ("fastapi", "app.main:api")


def test_flask(tmp_path):
    d = detect(make(tmp_path, {"requirements.txt": "flask", "app.py": "from flask import Flask\napp = Flask(__name__)\n"}))
    assert (d.type, d.vars["WSGI_APP"]) == ("flask", "app:app")


def test_aiogram_bot_is_a_worker(tmp_path):
    d = detect(make(tmp_path, {"requirements.txt": "aiogram==3.15", "bot.py": "print(1)"}))
    assert d.type == "bot" and d.web is False and d.vars["ENTRY"] == "bot.py"


def test_node_requires_start_script(tmp_path):
    make(tmp_path, {"package.json": '{"scripts": {"build": "vite build"}}'})
    with pytest.raises(DetectError, match="start"):
        detect(tmp_path)


def test_static_site_in_public_dir(tmp_path):
    d = detect(make(tmp_path, {"public/index.html": "<h1>hi</h1>"}))
    assert (d.type, d.vars["STATIC_DIR"]) == ("static", "public")


def test_compose_is_refused_for_now(tmp_path):
    make(tmp_path, {"docker-compose.yml": "services: {}"})
    with pytest.raises(DetectError, match="docker-compose"):
        detect(tmp_path)


def test_unknown_repo_explains_what_to_do(tmp_path):
    make(tmp_path, {"README.md": "hello"})
    with pytest.raises(DetectError, match="Dockerfile"):
        detect(tmp_path)


def test_forced_type_is_still_validated(tmp_path):
    make(tmp_path, {"requirements.txt": "requests", "main.py": "print(1)"})
    assert detect(tmp_path, forced="bot").vars["ENTRY"] == "main.py"
    with pytest.raises(DetectError):
        detect(tmp_path, forced="django")
    with pytest.raises(DetectError):
        detect(tmp_path, forced="evil")


def test_module_names_cannot_inject_into_templates(tmp_path):
    # a malicious folder name must not end up in the generated CMD
    make(tmp_path, {"manage.py": "", "requirements.txt": "django", "a;rm -rf/wsgi.py": "x"})
    with pytest.raises(DetectError):
        detect(tmp_path)


def test_site_policy_web_frameworks_always_public_bots_opt_in():
    from itc_host.paas.detect import is_public, site_mode
    for kind in ("django", "fastapi", "flask", "static"):
        assert site_mode(kind) == "required"
        assert is_public(kind, False) is True  # can't be switched off
    assert site_mode("bot") == "optional"
    assert is_public("bot", None) is False  # aiogram etc.: private unless asked (webhook)
    assert is_public("bot", True) is True
    assert is_public("node", None) is True and is_public("node", False) is False
    assert is_public("dockerfile", False) is False
    assert site_mode(None) == "auto"


def test_spec_public_flag_is_normalised():
    from itc_host.paas.engine import validate_spec
    base = {"app": "kino-bot", "repo": "https://github.com/a/b", "deploy_id": "20261127-101010-abcd"}
    assert validate_spec(base)["public"] is None
    assert validate_spec({**base, "public": 1})["public"] is True
    assert validate_spec({**base, "public": 0})["public"] is False


def test_node_version_follows_the_project(tmp_path):
    from itc_host.paas.detect import _majors_ok, node_version
    assert _majors_ok("24.x") == [24] and _majors_ok(">=18 <21") == [18, 20] and _majors_ok("^20 || ^22") == [20, 22]
    assert _majors_ok("v20.11.1") == [20] and _majors_ok("lts/*") == [18, 20, 22, 24]
    make(tmp_path, {"package.json": '{"engines": {"node": "24.x"}, "scripts": {"start": "node index.js"}}'})
    assert node_version(tmp_path) == ("24", "package.json engines.node: «24.x»")
    assert node_version(tmp_path, "20")[0] == "20"  # the setting wins
    (tmp_path / ".nvmrc").write_text("18\n")
    assert node_version(tmp_path)[0] == "18"
    d = detect(tmp_path)
    assert d.type == "node" and d.vars["NODE"] == "18"


def test_a_stale_lock_file_falls_back_instead_of_failing(tmp_path):
    make(tmp_path, {"package.json": '{"scripts": {"start": "node i.js", "build": "tsc"}}', "package-lock.json": "{}"})
    d = detect(tmp_path)
    assert d.vars["INSTALL"].startswith("npm ci") and "npm install" in d.vars["INSTALL"]
    assert d.vars["BUILD"] == "npm run build" and d.vars["PRUNE"].startswith("npm prune")
    (tmp_path / "pnpm-lock.yaml").write_text("")
    assert "pnpm install --frozen-lockfile" in detect(tmp_path).vars["INSTALL"]


def test_dev_tool_in_start_keeps_dev_dependencies(tmp_path):
    make(tmp_path, {"package.json": '{"scripts": {"start": "ts-node src/index.ts"}, "devDependencies": {"ts-node": "1"}}'})
    assert detect(tmp_path).vars["PRUNE"] == "true"


def test_vite_frontend_is_built_into_a_site(tmp_path):
    make(tmp_path, {"package.json": '{"scripts": {"dev": "vite", "build": "vite build"}, "devDependencies": {"vite": "6"}}'})
    d = detect(tmp_path)
    assert d.type == "spa" and d.web and d.site and d.vars["BUILD"] == "npm run build"
    with pytest.raises(DetectError, match="SPA"):
        detect(tmp_path, forced="node")


def test_render_blueprint_picks_folder_build_and_start(tmp_path):
    from itc_host.paas.detect import find_root
    make(tmp_path, {
        "render.yaml": "services:\n  - type: web\n    name: api\n    rootDir: backend\n"
                       "    buildCommand: npm install --include=dev && npm run build\n    startCommand: npm run start:prod\n"
                       "    envVars:\n      - key: NODE_VERSION\n        value: \"24\"   # match engines\n",
        "backend/package.json": '{"scripts": {"start": "ts-node src/index.ts", "build": "tsc", "start:prod": "node dist/index.js"}}',
        "frontend/package.json": '{"scripts": {"build": "vite build"}, "devDependencies": {"vite": "6"}}',
    })
    assert find_root(tmp_path) == ("backend", "render.yaml: rootDir «backend/»")
    d = detect(tmp_path / "backend", repo_root=tmp_path)
    assert d.vars["NODE"] == "24" and d.vars["BUILD"].startswith("npm install --include=dev")
    assert d.commands == {"web": "npm run start:prod"}
    f = detect(tmp_path / "frontend", repo_root=tmp_path)  # render.yaml describes backend only
    assert f.type == "spa" and f.vars["NODE"] == "22"


def test_monorepo_without_blueprint_names_its_folders(tmp_path):
    from itc_host.paas.detect import find_root
    make(tmp_path, {"api/package.json": '{"scripts": {"start": "node i.js"}}',
                    "web/package.json": '{"scripts": {"build": "vite build"}, "devDependencies": {"vite": "6"}}'})
    with pytest.raises(DetectError, match="api/, web/"):
        find_root(tmp_path)


def test_node_installs_from_the_lock_file_first(tmp_path):
    """Redeploys reuse node_modules from the build cache: only the manifests come in before the install."""
    import json as _json
    from itc_host.paas.detect import node_deps_copy

    def mk(name, pkg, files=(), dirs=()):
        r = tmp_path / name
        r.mkdir()
        (r / "package.json").write_text(_json.dumps(pkg))
        for f in files:
            (r / f).write_text("x")
        for d in dirs:
            (r / d).mkdir()
        return r
    assert node_deps_copy(mk("a", {}, ["package-lock.json", ".npmrc"])) == "COPY --chown=node:node package.json package-lock.json .npmrc ./"
    assert node_deps_copy(mk("b", {"scripts": {"postinstall": "prisma generate"}}, ["yarn.lock"], ["prisma"])).endswith("COPY --chown=node:node prisma ./prisma")
    assert node_deps_copy(mk("c", {"scripts": {"prepare": "husky"}}, ["pnpm-lock.yaml"])).startswith("COPY --chown=node:node package.json pnpm-lock.yaml")
    # install scripts that run project files, workspaces, a schema elsewhere: the whole project as before
    assert node_deps_copy(mk("d", {"scripts": {"postinstall": "node setup.js"}})) == "COPY --chown=node:node . ."
    assert node_deps_copy(mk("e", {"workspaces": ["packages/*"]})) == "COPY --chown=node:node . ."
    assert node_deps_copy(mk("f", {"prisma": {"schema": "db/schema.prisma"}})) == "COPY --chown=node:node . ."


def test_django_template_ships_the_gunicorn_settings_that_log_500s(monkeypatch):
    """The Django image logs a 500's traceback even with DEBUG=False: the settings file travels as base64."""
    import base64
    import re
    from pathlib import Path

    root = Path(__file__).resolve().parents[2] / "paas" / "templates"
    if not root.is_dir():  # an older updater copies only agent/ and tests/ to run the tests
        pytest.skip("paas/templates is not next to the tests here")
    tmpl = (root / "django.Dockerfile").read_text()
    conf = (root / "gunicorn_conf.py").read_bytes()
    assert "{{GUNICORN_CONF}}" in tmpl and "gunicorn -c /etc/itc/gunicorn.py" in tmpl
    blob = base64.b64encode(conf).decode()
    assert re.fullmatch(r"[A-Za-z0-9+/=]+", blob)  # safe inside echo "…"
    assert base64.b64decode(blob) == conf
    monkeypatch.delenv("FORWARDED_ALLOW_IPS", raising=False)
    monkeypatch.chdir(root)  # no project gunicorn.conf.py here
    ns: dict = {}
    exec(compile(conf, "gunicorn_conf.py", "exec"), ns)
    assert callable(ns["post_worker_init"])
    assert ns["forwarded_allow_ips"] == "*"  # only ITC-HOST's router reaches the app: an https visit counts as secure
    monkeypatch.setenv("FORWARDED_ALLOW_IPS", "10.0.0.1")
    exec(compile(conf, "gunicorn_conf.py", "exec"), ns)
    assert ns["forwarded_allow_ips"] == "10.0.0.1"
