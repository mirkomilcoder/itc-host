"""Editing a project's code in the panel: stays inside src, text only, no symlinks or .git."""
import os

import pytest

from itc_host.paas import engine, files


@pytest.fixture
def src(tmp_path, monkeypatch):
    monkeypatch.setattr(engine, "APPS", tmp_path)
    s = tmp_path / "shop" / "src"
    (s / ".git").mkdir(parents=True)
    (s / ".git" / "config").write_text("[core]")
    (s / "app").mkdir()
    (s / "app" / "main.py").write_text("print('hi')\n")
    (s / "logo.png").write_bytes(b"\x89PNG\0\0")
    return s


def test_list_hides_git_and_sorts_dirs_first(src):
    res = files.list_dir("shop", "")
    assert [i["name"] for i in res["items"]] == ["app", "logo.png"]
    assert files.list_dir("shop", "app")["items"][0]["name"] == "main.py"


def test_read_and_write_text(src):
    assert files.read_file("shop", "app/main.py")["content"] == "print('hi')\n"
    assert not files.has_local_edits("shop")
    files.write_file("shop", "app/main.py", "print('salom')\n")
    files.write_file("shop", "app/new.txt", "yangi")  # new file in an existing folder
    assert (src / "app" / "main.py").read_text() == "print('salom')\n" and (src / "app" / "new.txt").read_text() == "yangi"
    assert files.has_local_edits("shop")


@pytest.mark.parametrize("bad", ["../env", "app/../../env", ".git/config", "a/.git", "app/x\\y", "app/$(id)"])
def test_paths_outside_or_odd_are_refused(src, bad):
    with pytest.raises(files.FileError):
        files.write_file("shop", bad, "x")


def test_symlinks_binary_and_size(src, tmp_path):
    os.symlink(tmp_path / "secret", src / "link")
    (tmp_path / "secret").write_text("root only")
    with pytest.raises(files.FileError):
        files.read_file("shop", "link")
    with pytest.raises(files.FileError):
        files.write_file("shop", "link", "x")
    with pytest.raises(files.FileError):
        files.read_file("shop", "logo.png")
    with pytest.raises(files.FileError):
        files.write_file("shop", "big.txt", "x" * (files.MAX_FILE + 1))
    with pytest.raises(files.FileError):
        files.write_file("shop", "nope/new.txt", "x")  # folder must exist


def test_not_deployed_yet(tmp_path, monkeypatch):
    monkeypatch.setattr(engine, "APPS", tmp_path)
    with pytest.raises(files.FileError, match="deploy"):
        files.list_dir("empty", "")


def test_spec_carries_local_flag():
    base = {"app": "shop", "repo": "https://github.com/a/b", "deploy_id": engine.new_deploy_id()}
    assert engine.validate_spec({**base, "local": True})["local"] is True
    assert engine.validate_spec(base)["local"] is False


def test_written_files_stay_readable_under_the_helpers_strict_umask(src):
    """itc-helper runs with UMask=0077: an edited index.html came out 0600 and the static site's Caddy
    (uid 10001) answered 404 after deploy(local=true)."""
    (src / "app" / "main.py").chmod(0o600)  # as an older version left it: repaired on the next write
    (src / "run.sh").write_text("#!/bin/sh\n")
    (src / "run.sh").chmod(0o755)
    old = os.umask(0o077)
    try:
        files.write_file("shop", "app/main.py", "print('salom')\n")
        files.write_file("shop", "app/new.html", "<h1>yangi</h1>")
        files.write_file("shop", "run.sh", "#!/bin/sh\necho hi\n")
    finally:
        os.umask(old)
    assert (src / "app" / "main.py").stat().st_mode & 0o777 == 0o644
    assert (src / "app" / "new.html").stat().st_mode & 0o777 == 0o644
    assert (src / "run.sh").stat().st_mode & 0o777 == 0o755
