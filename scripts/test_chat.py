"""Checks for app/chat.py and its routes. Run: python3 scripts/test_chat.py

No real `claude` is ever started: CLAUDE_BIN points at a stand-in script that
prints a canned stream and records how it was called. The failure stream below
was captured from the real program; the success stream follows its
documentation (see chat.StreamParser).
"""
import http.client
import json
import os
import shutil
import stat
import sys
import tempfile
import threading
import time
from http.server import ThreadingHTTPServer
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "app"))

tmp = Path(tempfile.mkdtemp(prefix="chat-test-"))
data = tmp / "data"
shutil.copytree(ROOT / "demo", data)
os.environ["PORTFOLIO_DATA_DIR"] = str(data)
os.environ["PORTFOLIO_LOCAL_DIR"] = str(data)
os.environ["PORTFOLIO_NO_SNAPSHOT"] = "1"
os.environ.pop("PORTFOLIO_VAULT_DIR", None)
os.environ["ANTHROPIC_API_KEY"] = "not-a-real-key-for-tests"       # must never reach the child
os.environ["ANTHROPIC_AUTH_TOKEN"] = "not-a-real-token-for-tests"
os.environ["CLAUDE_CODE_SIMPLE"] = "1"

import chat
import server

LOG = tmp / "calls.jsonl"
FAKE = tmp / "fake-claude"
FAKE.write_text(f'''#!{sys.executable}
import json, os, sys, time
mode = os.environ.get("FAKE_MODE", "ok")
if sys.argv[1:3] == ["auth", "status"]:
    logged = os.environ.get("FAKE_AUTH", "oauth_token")
    print(json.dumps({{"loggedIn": logged != "none", "authMethod": logged}}))
    sys.exit(0 if logged != "none" else 1)
stdin = sys.stdin.read()
with open({str(LOG)!r}, "a") as f:
    f.write(json.dumps({{"argv": sys.argv[1:], "env": sorted(os.environ), "stdin": stdin, "cwd": os.getcwd()}}) + "\\n")
def out(o):
    print(json.dumps(o), flush=True)
sid = "11111111-2222-3333-4444-555555555555"
def delta(t):
    return {{"type": "stream_event", "event": {{"type": "content_block_delta", "index": 0,
             "delta": {{"type": "text_delta", "text": t}}}}, "session_id": sid, "parent_tool_use_id": None}}
if mode == "auth":
    out({{"type": "system", "subtype": "init", "session_id": sid, "apiKeySource": "none"}})
    out({{"type": "assistant", "message": {{"model": "<synthetic>", "role": "assistant", "content": [{{"type": "text",
         "text": "Failed to authenticate: this login reached its time limit and cannot be renewed. Run `claude auth login` to sign in again"}}]}},
         "error": "authentication_failed", "parent_tool_use_id": None}})
    out({{"type": "result", "subtype": "success", "is_error": True, "session_id": sid,
         "result": "Failed to authenticate: this login reached its time limit"}})
elif mode == "keysource":
    out({{"type": "system", "subtype": "init", "session_id": sid, "apiKeySource": "ANTHROPIC_API_KEY"}})
    time.sleep(30)
elif mode == "sleep":
    out({{"type": "system", "subtype": "init", "session_id": sid, "apiKeySource": "none"}})
    out(delta("start "))
    time.sleep(30)
elif mode == "crash":
    sys.stderr.write("boom: something broke\\n")
    sys.exit(2)
else:
    out({{"type": "system", "subtype": "init", "session_id": sid, "apiKeySource": "none"}})
    out({{"type": "stream_event", "event": {{"type": "message_start"}}, "parent_tool_use_id": None}})
    if mode == "ok":
        out({{"type": "stream_event", "event": {{"type": "content_block_start", "index": 0, "content_block": {{"type": "text", "text": ""}}}}, "parent_tool_use_id": None}})
        out(delta("Hel")); out(delta("lo"))
        out({{"type": "stream_event", "event": {{"type": "content_block_start", "index": 1, "content_block": {{"type": "tool_use", "name": "WebSearch"}}}}, "parent_tool_use_id": None}})
        out({{"type": "assistant", "message": {{"model": "m", "content": [{{"type": "text", "text": "Hello"}},
             {{"type": "tool_use", "name": "WebSearch", "input": {{"query": "micron guidance"}}}}]}}, "parent_tool_use_id": None}})
        out({{"type": "stream_event", "event": {{"type": "content_block_start", "index": 0, "content_block": {{"type": "text", "text": ""}}}}, "parent_tool_use_id": None}})
        out(delta("World"))
        out({{"type": "assistant", "message": {{"model": "m", "content": [{{"type": "text", "text": "World"}}]}}, "parent_tool_use_id": None}})
    else:   # "nopartials": only the finished message
        out({{"type": "assistant", "message": {{"model": "m", "content": [{{"type": "text", "text": "Whole answer"}}]}}, "parent_tool_use_id": None}})
    out({{"type": "result", "subtype": "success", "is_error": False, "session_id": sid, "result": "x"}})
''')
FAKE.chmod(FAKE.stat().st_mode | stat.S_IXUSR)
os.environ["CLAUDE_BIN"] = str(FAKE)


def calls():
    return [json.loads(l) for l in LOG.read_text().splitlines()] if LOG.exists() else []


def run(message="hi", session=None, mode="ok"):
    os.environ["FAKE_MODE"] = mode
    r = chat.start(message, session, {"active_name": "T", "holdings": []})
    try:
        return list(r.events())
    finally:
        r.close()


# ---- the environment: no key, no token, no gateway, no host plumbing ----
env = chat.child_env({"ANTHROPIC_API_KEY": "a", "ANTHROPIC_AUTH_TOKEN": "b", "ANTHROPIC_BASE_URL": "c",
                      "CLAUDE_CODE_SIMPLE": "1", "CLAUDE_CODE_USE_BEDROCK": "1", "CLAUDECODE": "1",
                      "CLAUDE_CODE_OAUTH_TOKEN": "keep", "CLAUDE_CONFIG_DIR": "/x", "PATH": "/bin", "HOME": "/h"})
assert env == {"CLAUDE_CODE_OAUTH_TOKEN": "keep", "CLAUDE_CONFIG_DIR": "/x", "PATH": "/bin", "HOME": "/h"}, env
assert "ANTHROPIC_API_KEY" not in chat.child_env()          # os.environ has one in this test

# ---- the command ----
cmd = chat.build_command("/bin/claude", "SYS", "11111111-2222-3333-4444-555555555555", ["/notes"])
assert cmd[:2] == ["/bin/claude", "-p"] and "stream-json" in cmd and "--include-partial-messages" in cmd
assert cmd[cmd.index("--tools") + 1] == "Read,Glob,Grep,WebSearch,WebFetch"
assert cmd[cmd.index("--allowedTools") + 1] == "Read,Glob,Grep,WebSearch,WebFetch"
assert "Bash" in cmd[cmd.index("--disallowedTools") + 1] and "mcp__*" in cmd[cmd.index("--disallowedTools") + 1]
assert cmd[cmd.index("--permission-mode") + 1] == "dontAsk" and "--strict-mcp-config" in cmd
assert cmd[cmd.index("--resume") + 1] == "11111111-2222-3333-4444-555555555555"
assert cmd[-2:] == ["--add-dir", "/notes"]
assert "--resume" not in chat.build_command("/bin/claude", "SYS") and "--add-dir" not in chat.build_command("/bin/claude", "SYS")
assert "hi" not in cmd                                       # the message goes in on stdin
assert "--model" not in cmd                                  # no picker choice: Claude Code's own default
assert chat.build_command("/bin/claude", "SYS", None, None, "sonnet")[-2:] == ["--model", "sonnet"]
assert "--effort" not in cmd
assert chat.build_command("/bin/claude", "SYS", effort="high")[-2:] == ["--effort", "high"]
try:
    chat.start("hi", None, {}, effort="ultra --x")
    raise AssertionError("an unknown effort was accepted")
except ValueError:
    pass
for bad_model in ("gpt-4", "opus --dangerously-skip-permissions", "../x"):
    try:
        chat.start("hi", None, {}, bad_model)
        raise AssertionError("an unknown model was accepted")
    except ValueError:
        pass
ue = chat.usage_event({"usage": {"input_tokens": 5, "output_tokens": 7},
                       "modelUsage": {"claude-sonnet-x": {"outputTokens": 7, "contextWindow": 200000},
                                      "claude-haiku-y": {"outputTokens": 1, "contextWindow": 200000}}}, None)
assert ue["model"] == "claude-sonnet-x" and ue["window"] == 200000

# ---- context from the app's own state ----
state = server.state_payload()
text = chat.build_context(state, None)
assert "Demo Portfolio" in text and "AVGO" in text and "DEMO" in text and "nie jest skonfigurowany" in text
assert "not-a-real" not in chat.system_prompt(state, Path("/notes"))
assert "Folder z analizami: /notes" in chat.system_prompt(state, Path("/notes"))
priced = dict(state, holdings=[dict(h, price=100.0, value=100.0 * h["shares"]) for h in state["holdings"]])
assert "%" in chat.build_context(priced, None)

# ---- the parser ----
p = chat.StreamParser()
assert p.feed("not json") == [] and p.feed(json.dumps({"type": "assistant", "parent_tool_use_id": "t", "message": {}})) == []
assert p.feed(json.dumps({"type": "system", "subtype": "init", "apiKeySource": "ANTHROPIC_API_KEY"}))[0]["code"] == "billing" and p.abort
for text_, code in [("Failed to authenticate: x", "auth"), ("Invalid API key · Fix external API key", "auth"),
                    ("No conversation found with session ID: x", "session"), ("Claude usage limit reached", "limit"),
                    ("weird", "other")]:
    assert chat.friendly_error(None, text_)["code"] == code, text_
assert "sk-ant-abc" not in chat.friendly_error(None, "key sk-ant-abc123 bad")["message"]

# usage and limit readings
p = chat.StreamParser()
p.feed(json.dumps({"type": "assistant", "message": {"usage": {"input_tokens": 5, "cache_read_input_tokens": 1000,
                                                              "cache_creation_input_tokens": 200, "output_tokens": 95}, "content": []}}))
evs = p.feed(json.dumps({"type": "result", "is_error": False, "session_id": "s", "usage": {"input_tokens": 9, "cache_read_input_tokens": 2000,
                         "cache_creation_input_tokens": 300, "output_tokens": 150}, "modelUsage": {"m": {"contextWindow": 200000}}}))
assert evs[0] == {"type": "usage", "context": 1300, "window": 200000, "input": 2309, "output": 150, "model": "m"} and evs[1]["type"] == "done", evs
(r,) = chat.StreamParser().feed(json.dumps({"type": "rate_limit_event", "rate_limit_info": {
    "status": "allowed_warning", "rateLimitType": "five_hour", "utilization": 0.82, "resetsAt": 1800000000}}))
assert r == {"type": "rate", "kind": "five_hour", "status": "allowed_warning", "utilization": 0.82, "resets_at": 1800000000, "overage": False}, r
assert chat.rate_event({"status": "rejected", "rateLimitType": "five_hour"})["utilization"] == 1.0
assert chat.rate_event({"utilization": 82})["utilization"] == 0.82 and chat.rate_event("x") is None
assert chat.StreamParser().feed(json.dumps({"type": "result", "is_error": False, "session_id": "s"}))[0]["type"] == "done"

# ---- a full run through the stand-in ----
LOG.unlink(missing_ok=True)
events = run("what about Micron?")
text_ = "".join(e["text"] for e in events if e["type"] == "delta")
assert text_ == "Hello\n\nWorld", text_                      # partials used once, a gap between text blocks
assert [e for e in events if e["type"] == "tool"][-1] == {"type": "tool", "name": "WebSearch", "detail": "micron guidance"}
assert events[-1] == {"type": "done", "session_id": "11111111-2222-3333-4444-555555555555"}
(call,) = calls()
assert call["stdin"] == "what about Micron?"
assert "ANTHROPIC_API_KEY" not in call["env"] and "ANTHROPIC_AUTH_TOKEN" not in call["env"] and "CLAUDE_CODE_SIMPLE" not in call["env"], call["env"]
assert "PATH" in call["env"]
assert Path(call["cwd"]).resolve() == (data / "analyst").resolve()
assert "--resume" not in call["argv"] and "--safe-mode" in call["argv"]

events = run("again", "11111111-2222-3333-4444-555555555555")
assert calls()[-1]["argv"][calls()[-1]["argv"].index("--resume") + 1] == "11111111-2222-3333-4444-555555555555"

events = run(mode="nopartials")                              # no partials: the finished message is shown
assert "".join(e["text"] for e in events if e["type"] == "delta") == "Whole answer"

events = run(mode="auth")                                    # the real failure shape, one clear error
errors = [e for e in events if e["type"] == "error"]
assert len(errors) == 1 and errors[0]["code"] == "auth" and "claude auth login" in errors[0]["message"]
assert not any(e["type"] == "done" for e in events)

events = run(mode="crash")
assert events[-1]["type"] == "error" and "boom" in events[-1]["message"]

t0 = time.monotonic()
events = run(mode="keysource")                               # a key in use: stopped at once, not after 30 s
assert events[-1]["code"] == "billing" and time.monotonic() - t0 < 10

# ---- refusals before anything starts ----
for bad in [("", None), ("x" * (chat.MAX_MESSAGE + 1), None), ("hi", "--model=evil"), ("hi", "../../x")]:
    try:
        chat.start(bad[0], bad[1], {})
        raise AssertionError(bad)
    except ValueError:
        pass
assert chat._ACTIVE is None

# ---- one at a time, stop, timeout ----
os.environ["FAKE_MODE"] = "sleep"
first = chat.start("a", None, {})
try:
    chat.start("b", None, {})
    raise AssertionError("second run allowed")
except chat.Busy:
    pass
box = []
th = threading.Thread(target=lambda: box.extend(first.events()))
th.start()
time.sleep(1)
assert chat.cancel() is True
th.join(10)
assert not th.is_alive() and box[-1] == {"type": "cancelled"} and box[0]["type"] == "delta"
assert chat._ACTIVE is None and first.proc.poll() is not None and chat.cancel() is False

chat.TIMEOUT_SECONDS = 1
events = run(mode="sleep")
assert events[-1]["code"] == "timeout" and chat._ACTIVE is None
chat.TIMEOUT_SECONDS = 300

# ---- status ----
os.environ["FAKE_AUTH"] = "oauth_token"
s = chat.status()
assert s["ready"] and s["installed"]
os.environ["FAKE_AUTH"] = "none"
s = chat.status()
assert not s["ready"] and "claude auth login" in s["message"]
os.environ["FAKE_AUTH"] = "api_key"
s = chat.status()
assert not s["ready"] and "API key" in s["message"]
os.environ["CLAUDE_BIN"] = str(tmp / "missing")
s = chat.status()
assert s == {"installed": False, "ready": False, "message": chat.NOT_INSTALLED}
try:
    chat.start("hi", None, {})
    raise AssertionError
except chat.Unavailable:
    pass
os.environ["CLAUDE_BIN"] = str(FAKE)
os.environ["FAKE_AUTH"] = "oauth_token"

# ---- over HTTP: the same protection as every other POST ----
httpd = ThreadingHTTPServer(("127.0.0.1", 0), server.Handler)
port = httpd.server_address[1]
server.PORT = port
threading.Thread(target=httpd.serve_forever, daemon=True).start()


def call(method, path, body=None, headers=None):
    h = {"Content-Type": "application/json", "Host": f"127.0.0.1:{port}"} | (headers or {})
    c = http.client.HTTPConnection("127.0.0.1", port, timeout=20)
    c.putrequest(method, path, skip_host=True)
    for k, v in h.items():
        c.putheader(k, v)
    raw = json.dumps(body or {}).encode()
    if method == "POST":
        c.putheader("Content-Length", str(len(raw)))
    c.endheaders(raw if method == "POST" else None)
    r = c.getresponse()
    return r.status, r.read().decode()


code, body = call("GET", "/api/chat/status")
assert code == 200 and json.loads(body)["ready"] is True
for path in ("/chat.js", "/chat.css"):
    assert call("GET", path)[0] == 200
assert call("POST", "/api/chat", {"message": "hi"}, {"Origin": "http://evil.example"})[0] == 403
assert call("POST", "/api/chat", {"message": "hi"}, {"Content-Type": "text/plain"})[0] == 403
assert call("POST", "/api/chat", {"message": "hi"}, {"Host": "evil.example:80"})[0] == 403
assert call("POST", "/api/chat/cancel", {}, {"Origin": "http://evil.example"})[0] == 403
assert call("POST", "/api/chat", {"message": ""})[0] == 400
assert call("POST", "/api/chat", {"message": "hi", "session_id": "nope"})[0] == 400
LOG.unlink(missing_ok=True)
assert not calls()                                           # none of the refusals started a process
os.environ["FAKE_MODE"] = "ok"
code, body = call("POST", "/api/chat", {"message": "hi"}, {"Origin": f"http://127.0.0.1:{port}"})
lines = [json.loads(l) for l in body.splitlines()]
assert code == 200 and lines[-1]["type"] == "done" and "".join(e.get("text", "") for e in lines) == "Hello\n\nWorld"
assert len(calls()) == 1 and "ANTHROPIC_API_KEY" not in calls()[0]["env"]
code, body = call("POST", "/api/chat/cancel", {})
assert code == 200 and json.loads(body) == {"cancelled": False}

# ---- PDFs and pictures: one JSON message on stdin; anything else is refused before a process starts ----
LOG.unlink(missing_ok=True)
for bad in [{"media_type": "text/html", "data": "QQ=="}, {"media_type": "image/png", "data": "not base64!"}, "x"]:
    assert call("POST", "/api/chat", {"message": "hi", "attachments": [bad]})[0] == 400
assert not calls()
code, body = call("POST", "/api/chat", {"message": "hi", "attachments": [
    {"name": "r.pdf", "media_type": "application/pdf", "data": "JVBERg=="},
    {"name": "c.png", "media_type": "image/png", "data": "iVBORw=="}]})
assert code == 200
argv, sent = calls()[0]["argv"], json.loads(calls()[0]["stdin"])
assert argv[argv.index("--input-format") + 1] == "stream-json"
assert [b["type"] for b in sent["message"]["content"]] == ["text", "text", "document", "text", "image"]
assert sent["message"]["content"][0]["text"] == "hi" and "r.pdf" in sent["message"]["content"][1]["text"]

httpd.shutdown()
shutil.rmtree(tmp, ignore_errors=True)
print("test_chat.py: ok")
