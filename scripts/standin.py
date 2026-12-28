"""A stand-in `claude` for the tests: a small Python program that starts like the real one.

On Windows that means a .cmd that calls it, the same shape npm installs, because a script
with a #! line does not start there."""
import os
import stat
import sys
from pathlib import Path


def install(path: Path, source: str) -> Path:
    """Write `source` as a program at `path`; what CLAUDE_BIN should be set to."""
    if os.name == "nt":
        script = path.with_suffix(".py")
        script.write_text(source, "utf-8")
        path = path.with_suffix(".cmd")
        path.write_text(f'@"{sys.executable}" -X utf8 "%~dp0{script.name}" %*\r\n', "utf-8")
        return path
    path.write_text(f"#!{sys.executable}\n{source}", "utf-8")
    path.chmod(path.stat().st_mode | stat.S_IXUSR)
    return path
