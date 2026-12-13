#!/usr/bin/env python3
"""非交互读取 Antigravity (agy) 的 5 小时 / 周额度。

不打开桌面端或 IDE，只调用 CLI：

    agy usage --json          # 首选：结构化输出，含 remaining_fraction 与 reset_time
    agy -p "/usage"           # 兜底：制表符文本，需要清洗 ANSI 颜色码后解析

用法：
    ./scripts/agy-usage.sh                 # 人类可读表格
    ./scripts/agy-usage.sh --json          # 结构化 JSON
    ./scripts/agy-usage.sh --json --pretty # 带缩进的 JSON
    ./scripts/agy-usage.sh --mode text     # 强制走 agy -p "/usage" 文本解析
    ./scripts/agy-usage.sh --from-json out.json    # 离线复算已保存的输出
    ./scripts/agy-usage.sh --from-text out.txt     # 离线复算已保存的文本输出

退出码：
    0  成功
    2  参数错误 / 缺少 python3
    3  找不到 agy
    4  调用 agy 超时
    5  未登录或令牌失效
    6  输出格式无法识别（上游格式变了）
    7  agy 以非零状态退出
    8  调用成功但没有可用额度数据
"""

from __future__ import annotations

import argparse
import json
import os
import re
import shutil
import signal
import subprocess
import sys
import time
import unicodedata
from datetime import datetime, timezone

EXIT_OK = 0
EXIT_ARGS = 2
EXIT_NO_AGY = 3
EXIT_TIMEOUT = 4
EXIT_AUTH = 5
EXIT_FORMAT = 6
EXIT_AGY_FAILED = 7
EXIT_EMPTY = 8

# CSI / OSC / 两字符转义序列；agy 在非 TTY 下通常不带颜色，但升级后可能会带。
ANSI_RE = re.compile(
    r"""
    \x1B
    (?:
        \[[0-9;?]*[ -/]*[@-~]          # CSI：\x1b[31m、\x1b[0m、\x1b[?25l
      | \][^\x07\x1B]*(?:\x07|\x1B\\)  # OSC：\x1b]8;;url\x1b\\
      | [@-_]                          # 两字符序列
    )
    """,
    re.VERBOSE,
)

PCT_RE = re.compile(r"(\d{1,3}(?:\.\d+)?)\s*%")
ISO_RE = re.compile(r"^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}(?:\.\d+)?Z?(?:[+-]\d{2}:?\d{2})?$")

# 兜底解析：即使列之间只剩单空格也能拆出 "模型组 + 档位 + 百分比 + 重置时间"。
LINE_RE = re.compile(
    r"^(?P<group>.+?)\s+"
    r"(?P<label>weekly\s+limit\s+remaining|five\s*hour\s+limit\s+remaining|\S+\s*limit\s+remaining)\s+"
    r"(?P<pct>\d{1,3}(?:\.\d+)?)\s*%"
    r"(?:\s+(?P<reset>\d{4}-\d{2}-\d{2}[T ]\S+))?\s*$",
    re.IGNORECASE,
)

AUTH_PATTERNS = re.compile(
    r"not\s+logged\s+in|not\s+signed\s+in|please\s+(?:log|sign)\s+in|"
    r"login\s+required|sign\s+in\s+required|unauthenticated|unauthorized|"
    r"invalid_grant|invalid\s+token|token\s+(?:has\s+)?expired|expired\s+(?:access\s+)?token|"
    r"\b401\b|\b403\b|credentials?\s+(?:missing|not\s+found|expired)",
    re.IGNORECASE,
)

LABELS = {"weekly": "周额度", "fiveHour": "5 小时额度"}
WINDOWS = ("fiveHour", "weekly")


class UsageError(Exception):
    def __init__(self, code: int, message: str, detail: str = ""):
        super().__init__(message)
        self.code = code
        self.message = message
        self.detail = detail


def strip_ansi(text: str) -> str:
    """去掉 ANSI 颜色/光标控制符和退格残留。"""
    cleaned = ANSI_RE.sub("", text)
    return cleaned.replace("\r\n", "\n").replace("\r", "").replace("\x08", "")


def round1(value: float) -> float:
    return round(float(value) * 10) / 10


def iso_local(value) -> str | None:
    """把 reset_time 归一成本机时区的 ISO8601（便于直接读）。"""
    if value in (None, ""):
        return None
    raw = str(value).strip()
    if raw.endswith("Z"):
        raw = raw[:-1] + "+00:00"
    try:
        parsed = datetime.fromisoformat(raw)
    except ValueError:
        return None
    if parsed.tzinfo is None:
        parsed = parsed.replace(tzinfo=timezone.utc)
    return parsed.astimezone().isoformat(timespec="seconds")


def display_width(text: str) -> int:
    return sum(2 if unicodedata.east_asian_width(ch) in "WF" else 1 for ch in text)


def pad(text: str, width: int) -> str:
    return text + " " * max(0, width - display_width(text))


def bucket_kind(label: str, window: str = "") -> str | None:
    """把上游的档位标识归一成 fiveHour / weekly。"""
    text = f"{window} {label}".lower()
    if re.search(r"five[\s-]*hour|5[\s-]*h(?:our)?\b", text):
        return "fiveHour"
    if re.search(r"weekly|per[\s-]*week|7[\s-]*day", text):
        return "weekly"
    return None


def parse_bucket(raw: dict) -> dict | None:
    kind = bucket_kind(str(raw.get("name", "")), str(raw.get("window", "")))
    if kind is None:
        return None
    fraction = raw.get("remaining_fraction", raw.get("remainingFraction"))
    try:
        fraction = float(fraction)
    except (TypeError, ValueError):
        return None
    if not 0.0 <= fraction <= 1.0:
        fraction = min(1.0, max(0.0, fraction))
    reset_raw = raw.get("reset_time") or raw.get("resetTime") or None
    return {
        "kind": kind,
        "label": raw.get("name") or LABELS[kind],
        "remainingPct": round1(fraction * 100),
        "usedPct": round1((1 - fraction) * 100),
        "resetAt": iso_local(reset_raw),
        "resetAtUtc": str(reset_raw) if reset_raw else None,
        "note": raw.get("description") or None,
    }


def build_result(groups: list[dict], source: str, fetched_at: str) -> dict:
    """groups 是 [{'name','description','buckets':{kind: bucket}}]，输出含最紧档位汇总。"""
    normalized = []
    summary: dict[str, dict] = {}
    for group in groups:
        entry = {
            "name": group.get("name") or "Antigravity",
            "description": group.get("description") or None,
            "fiveHour": group.get("buckets", {}).get("fiveHour"),
            "weekly": group.get("buckets", {}).get("weekly"),
        }
        for kind in WINDOWS:
            bucket = entry.get(kind)
            if not bucket:
                continue
            current = summary.get(kind)
            if current is None or bucket["remainingPct"] < current["remainingPct"]:
                summary[kind] = {
                    "group": entry["name"],
                    "remainingPct": bucket["remainingPct"],
                    "usedPct": bucket["usedPct"],
                    "resetAt": bucket["resetAt"],
                }
        normalized.append(entry)
    return {
        "ok": True,
        "source": source,
        "fetchedAt": fetched_at,
        "groups": normalized,
        "summary": summary,
    }


def parse_json_payload(payload: dict) -> list[dict]:
    if not isinstance(payload, dict):
        raise UsageError(EXIT_FORMAT, "agy usage --json 返回的不是 JSON 对象")
    status = str(payload.get("status") or "").upper()
    if status and status != "SUCCESS":
        message = payload.get("error") or payload.get("message") or f"agy 返回状态 {status}"
        code = EXIT_AUTH if AUTH_PATTERNS.search(str(message)) else EXIT_FORMAT
        raise UsageError(code, str(message))
    data = payload.get("command", {}).get("data") if isinstance(payload.get("command"), dict) else None
    groups_raw = data.get("groups") if isinstance(data, dict) else None
    if groups_raw is None and isinstance(payload.get("groups"), list):
        groups_raw = payload["groups"]
    if not isinstance(groups_raw, list) or not groups_raw:
        raise UsageError(EXIT_FORMAT, "JSON 里没有 command.data.groups（上游格式可能变了）")
    groups = []
    for raw_group in groups_raw:
        if not isinstance(raw_group, dict):
            continue
        buckets = {}
        for raw_bucket in raw_group.get("buckets") or []:
            if not isinstance(raw_bucket, dict):
                continue
            bucket = parse_bucket(raw_bucket)
            if bucket and bucket["kind"] not in buckets:
                buckets[bucket["kind"]] = bucket
        if buckets:
            groups.append(
                {
                    "name": raw_group.get("name"),
                    "description": raw_group.get("description"),
                    "buckets": buckets,
                }
            )
    if not groups:
        raise UsageError(EXIT_FORMAT, "JSON 里没有可识别的 5 小时 / 周额度档位")
    return groups


def parse_text_output(text: str) -> list[dict]:
    cleaned = strip_ansi(text)
    groups: dict[str, dict] = {}
    matched = 0
    for raw_line in cleaned.splitlines():
        line = raw_line.strip()
        if not line:
            continue
        columns = [part.strip() for part in line.split("\t")] if "\t" in line else []
        columns = [part for part in columns if part] or re.split(r"\s{2,}", line)
        label = ""
        pct = None
        reset_raw = None
        group_name = "Antigravity"
        if len(columns) >= 2:
            group_name = columns[0]
            label = columns[1]
            for part in columns[2:]:
                if pct is None:
                    found = PCT_RE.search(part)
                    if found:
                        pct = float(found.group(1))
                        continue
                if reset_raw is None and ISO_RE.match(part):
                    reset_raw = part
        if pct is None or bucket_kind(label) is None:
            # 单空格或格式变动时退回整行正则。
            line_match = LINE_RE.match(line)
            if not line_match:
                continue
            group_name = line_match.group("group").strip()
            label = line_match.group("label").strip()
            pct = float(line_match.group("pct"))
            reset_raw = line_match.group("reset")
        kind = bucket_kind(label)
        if kind is None:
            continue
        matched += 1
        fraction = max(0.0, min(1.0, (100.0 - pct) / 100.0))
        bucket = {
            "kind": kind,
            "label": label,
            "remainingPct": round1(pct),
            "usedPct": round1(100.0 - pct),
            "resetAt": iso_local(reset_raw),
            "resetAtUtc": reset_raw,
            "note": None,
            "_fraction": fraction,
        }
        group = groups.setdefault(group_name, {"name": group_name, "description": None, "buckets": {}})
        group["buckets"].setdefault(kind, bucket)
    if not matched:
        raise UsageError(
            EXIT_FORMAT,
            "无法解析 agy -p \"/usage\" 的输出（上游格式可能变了）",
            detail=cleaned[:800],
        )
    result = []
    for group in groups.values():
        for bucket in group["buckets"].values():
            bucket.pop("_fraction", None)
        result.append(group)
    return result


def resolve_agy(explicit: str | None) -> str:
    # 显式指定（--agy 或 AGY_BIN）时以它为准，找不到就报错，避免悄悄用另一个 agy。
    for explicit_path in (explicit, os.environ.get("AGY_BIN")):
        if explicit_path:
            path = os.path.expanduser(explicit_path)
            if os.path.isfile(path) and os.access(path, os.X_OK):
                return path
            raise UsageError(EXIT_NO_AGY, f"指定的 agy 不可执行：{path}")
    for candidate in (
        os.path.expanduser("~/.local/bin/agy"),
        shutil.which("agy") or "",
        "/opt/homebrew/bin/agy",
        "/usr/local/bin/agy",
    ):
        path = os.path.expanduser(candidate)
        if path and os.path.isfile(path) and os.access(path, os.X_OK):
            return path
    raise UsageError(
        EXIT_NO_AGY,
        "找不到 agy（Antigravity CLI）。请安装后确认 `agy --version` 可用，或用 --agy 指定路径。",
    )


def run_agy(argv: list[str], timeout: float) -> tuple[int, str, str]:
    """跑一条 agy 命令；超时杀整个进程组，避免留下孤儿子进程。"""
    try:
        proc = subprocess.Popen(
            argv,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            stdin=subprocess.DEVNULL,
            text=True,
            env={**os.environ, "NO_COLOR": "1", "TERM": "dumb"},
            start_new_session=True,
        )
    except OSError as error:
        raise UsageError(EXIT_NO_AGY, f"无法执行 agy：{error}") from error

    try:
        stdout, stderr = proc.communicate(timeout=timeout)
    except subprocess.TimeoutExpired as error:
        try:
            os.killpg(proc.pid, signal.SIGKILL)
        except ProcessLookupError:
            pass
        proc.communicate()
        raise UsageError(EXIT_TIMEOUT, f"agy 在 {timeout:g} 秒内没有返回", detail=str(error)) from error
    return proc.returncode, stdout or "", stderr or ""


def fetch_via_json(agy: str, timeout: float) -> tuple[list[dict], str]:
    code, stdout, stderr = run_agy([agy, "usage", "--json"], timeout)
    if code != 0:
        message = (stderr or stdout).strip() or f"agy usage --json 退出码 {code}"
        error_code = EXIT_AUTH if AUTH_PATTERNS.search(message) else EXIT_AGY_FAILED
        raise UsageError(error_code, message.splitlines()[0][:300], detail=message[:800])
    try:
        payload = json.loads(stdout)
    except json.JSONDecodeError as error:
        raise UsageError(
            EXIT_FORMAT,
            "agy usage --json 的输出不是合法 JSON",
            detail=f"{error}；开头：{stdout[:200]!r}",
        ) from error
    return parse_json_payload(payload), 'agy usage --json'


def fetch_via_text(agy: str, timeout: float) -> tuple[list[dict], str]:
    code, stdout, stderr = run_agy([agy, "-p", "/usage"], timeout)
    if code != 0:
        message = (stderr or stdout).strip() or f'agy -p "/usage" 退出码 {code}'
        error_code = EXIT_AUTH if AUTH_PATTERNS.search(message) else EXIT_AGY_FAILED
        raise UsageError(error_code, message.splitlines()[0][:300], detail=message[:800])
    if AUTH_PATTERNS.search(stdout) and PCT_RE.search(stdout) is None:
        raise UsageError(EXIT_AUTH, strip_ansi(stdout).strip().splitlines()[0][:300])
    return parse_text_output(stdout), 'agy -p "/usage"'


def collect(args: argparse.Namespace) -> dict:
    fetched_at = datetime.now().astimezone().isoformat(timespec="seconds")
    if args.from_json:
        with open(os.path.expanduser(args.from_json), encoding="utf-8") as handle:
            payload = json.load(handle)
        groups = parse_json_payload(payload)
        return build_result(groups, f"file:{args.from_json}", fetched_at)
    if args.from_text:
        with open(os.path.expanduser(args.from_text), encoding="utf-8") as handle:
            groups = parse_text_output(handle.read())
        return build_result(groups, f"file:{args.from_text}", fetched_at)

    agy = resolve_agy(args.agy)
    if args.mode == "text":
        primary, fallback = fetch_via_text, None
    else:
        primary, fallback = fetch_via_json, fetch_via_text
    try:
        groups, source = primary(agy, args.timeout)
    except UsageError as error:
        if fallback is None or error.code in (EXIT_AUTH, EXIT_TIMEOUT, EXIT_NO_AGY):
            raise
        # JSON 通道不可用时退回文本解析，但保留原始错误便于排查。
        print(f"提示：{error.message}，改用文本模式", file=sys.stderr)
        groups, source = fallback(agy, args.timeout)
    return build_result(groups, source, fetched_at)


def format_text(result: dict) -> str:
    lines = []
    stamp = result["fetchedAt"]
    lines.append(f"Antigravity 额度 · {result['source']} · {stamp}")
    lines.append("─" * 58)
    for group in result["groups"]:
        lines.append(group["name"])
        for kind in WINDOWS:
            bucket = group.get(kind)
            if not bucket:
                lines.append(f"  {pad(LABELS[kind], 14)}{pad('—', 9)}（无此档位）")
                continue
            reset = bucket["resetAt"] or "无重置时间"
            remaining = f"{bucket['remainingPct']:.1f}%"
            used = f"{bucket['usedPct']:.1f}%"
            lines.append(f"  {pad(LABELS[kind], 14)}{pad(remaining, 9)}已用 {used}   ↻ {reset}")
        if group.get("description"):
            lines.append(f"  {group['description']}")
        lines.append("")
    summary = result.get("summary") or {}
    if summary:
        parts = []
        for kind in WINDOWS:
            item = summary.get(kind)
            if item:
                parts.append(f"{LABELS[kind]} {item['remainingPct']:.1f}%（{item['group']}）")
        lines.append("最紧的一档：" + " / ".join(parts))
    return "\n".join(lines).rstrip() + "\n"


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        prog="agy-usage",
        description="非交互读取 Antigravity 的 5 小时 / 周额度（不打开桌面端）",
        formatter_class=argparse.RawDescriptionHelpFormatter,
        epilog=__doc__,
    )
    parser.add_argument("--json", action="store_true", help="输出 JSON（等价于 --output json）")
    parser.add_argument("--output", choices=["text", "json"], default="text", help="输出格式，默认 text")
    parser.add_argument("--pretty", action="store_true", help="JSON 带缩进")
    parser.add_argument("--agy", help="agy 可执行文件路径（默认自动查找，也支持 AGY_BIN）")
    parser.add_argument("--timeout", type=float, default=60.0, help="单次调用超时秒数，默认 60")
    parser.add_argument("--mode", choices=["auto", "json", "text"], default="auto", help="auto=先 JSON 后文本；text=只用 agy -p \"/usage\"")
    parser.add_argument("--from-json", help="不调用 agy，直接解析已保存的 agy usage --json 输出")
    parser.add_argument("--from-text", help="不调用 agy，直接解析已保存的 agy -p \"/usage\" 输出")
    return parser


def main(argv: list[str]) -> int:
    parser = build_parser()
    args = parser.parse_args(argv)
    want_json = args.json or args.output == "json"
    started = time.monotonic()
    try:
        result = collect(args)
    except UsageError as error:
        payload = {
            "ok": False,
            "error": {"code": error.code, "message": error.message},
            "source": "agy",
            "fetchedAt": datetime.now().astimezone().isoformat(timespec="seconds"),
        }
        if want_json:
            print(json.dumps(payload, ensure_ascii=False, indent=2 if args.pretty else None))
        else:
            print(f"错误：{error.message}", file=sys.stderr)
            if error.detail:
                print(error.detail, file=sys.stderr)
        return error.code
    except (OSError, json.JSONDecodeError) as error:
        if want_json:
            payload = {
                "ok": False,
                "error": {"code": EXIT_FORMAT, "message": str(error)},
                "source": "agy",
                "fetchedAt": datetime.now().astimezone().isoformat(timespec="seconds"),
            }
            print(json.dumps(payload, ensure_ascii=False, indent=2 if args.pretty else None))
        else:
            print(f"错误：{error}", file=sys.stderr)
        return EXIT_FORMAT

    if want_json:
        print(json.dumps(result, ensure_ascii=False, indent=2 if args.pretty else None))
    else:
        sys.stdout.write(format_text(result))
        print(f"耗时 {time.monotonic() - started:.1f}s", file=sys.stderr)
    return EXIT_OK


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
