#!/usr/bin/env python3
"""What differs on Windows, tried on any system: how claude is started and ended, the
launcher file, saving over a file that is being read, and that nothing has to be installed."""
import ast
import json
import os
import sys
import tempfile
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "app"))
tmp = Path(tempfile.mkdtemp())
os.environ["PORTFOLIO_LOCAL_DIR"] = str(tmp / "local")
os.environ["PORTFOLIO_DATA_DIR"] = str(tmp / "data")

import chat
import launcher
import news
import standin
import store

# ---- nothing to install: every import is Python's own, or the optional one ----
known = getattr(sys, "stdlib_module_names", None)            # Python 3.10+
if known:
    own = {p.stem for p in (ROOT / "app").glob("*.py")}
    for path in (ROOT / "app").glob("*.py"):
        for node in ast.walk(ast.parse(path.read_text("utf-8"))):
            names = [a.name for a in node.names] if isinstance(node, ast.Import) else \
                [node.module] if isinstance(node, ast.ImportFrom) and not node.level else []
            for name in names:
                top = name.split(".")[0]
                assert top in known or top in own or top == "curl_cffi", f"{path.name} needs {top}"

# ---- claude gets its prompt from a file, whole, and the file goes away ----
fake = standin.install(tmp / "claude", '''import json, os, sys, time
a = sys.argv
if os.environ.get("FAKE_MODE") == "sleep": time.sleep(30)
prompt = open(a[a.index("--system-prompt-file") + 1], encoding="utf-8").read()
print(json.dumps({"result": json.dumps({"prompt": prompt, "args": a[1:], "said": sys.stdin.read()})}))
''')
os.environ["CLAUDE_BIN"] = str(fake)
real_system, chat.WINDOWS = chat.WINDOWS, True
try:
    got = json.loads(news.run_claude("pytanie: ż"))
    assert got["prompt"] == news.CLASSIFY_PROMPT and "\n" in got["prompt"]
    assert "--system-prompt" not in got["args"] and not any("\n" in a for a in got["args"])
    assert got["args"][got["args"].index("--tools") + 1] == "" and got["said"] == "pytanie: ż"
    assert not Path(got["args"][got["args"].index("--system-prompt-file") + 1]).exists()

    os.environ["FAKE_MODE"] = "sleep"
    proc = chat.spawn(chat.build_command(str(fake), "x" * 40000))    # longer than a Windows command line
    assert Path(proc.prompt_file).stat().st_size == 40000
    t = time.time()
    chat._kill(proc)
    assert proc.poll() is not None and time.time() - t < 10 and not Path(proc.prompt_file).exists()
    for stream in (proc.stdin, proc.stdout, proc.stderr):
        stream.close()
    try:
        chat.spawn([str(tmp / "missing"), "--system-prompt", "x"])
        raise AssertionError("a missing program was started")
    except OSError:
        pass
finally:
    chat.WINDOWS = real_system
    os.environ.pop("FAKE_MODE", None)

# ---- the launcher: readable by cmd.exe, a folder with Polish letters, no made-up Desktop ----
home = tmp / "home"
(home / "OneDrive" / "Desktop").mkdir(parents=True)
saved = launcher.REPO, launcher.PYTHON, launcher.Path.home, {k: os.environ.get(k) for k in ("APPDATA", "LOCALAPPDATA", "OneDrive")}
launcher.REPO, launcher.PYTHON = "C:\\Users\\Łukasz\\portfolio", "C:\\Python\\python.exe"
launcher.Path.home = staticmethod(lambda: home)
os.environ.update(APPDATA=str(home / "Roaming"), LOCALAPPDATA=str(home / "Local"), OneDrive=str(home / "OneDrive"))
try:
    launcher._ensure_windows()
    start = home / "Roaming" / "Microsoft" / "Windows" / "Start Menu" / "Programs" / "Portfolio.bat"
    body = start.read_bytes()
    assert (home / "OneDrive" / "Desktop" / "Portfolio.bat").read_bytes() == body and not (home / "Desktop").exists()
    lines = body.decode("utf-8").split("\r\n")
    assert lines.index("chcp 65001 >nul") < next(i for i, l in enumerate(lines) if "Łukasz" in l)
    assert not any("\n" in l for l in lines) and all(l.isascii() for l in lines[:3])
    start.write_bytes(b"old")
    launcher._ensure_windows()
    assert start.read_bytes() == body
finally:
    launcher.REPO, launcher.PYTHON, launcher.Path.home = saved[:3]
    for key, value in saved[3].items():
        os.environ.pop(key, None) if value is None else os.environ.__setitem__(key, value)

# ---- saving while another thread reads the file: Windows refuses for a moment ----
target = tmp / "x.json"
real, tries = os.replace, []


def busy(a, b):
    tries.append(1)
    if len(tries) < 3:
        raise PermissionError("in use")
    return real(a, b)


(tmp / "new").write_text("1")
store.os.replace, name = busy, os.name
store.os.name = "nt"
try:
    store.replace(str(tmp / "new"), str(target))
finally:
    store.os.replace, store.os.name = real, name
assert target.read_text() == "1" and len(tries) == 3

print("ok")
