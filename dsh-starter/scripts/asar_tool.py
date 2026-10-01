"""读取 Electron 的 app.asar 归档。

DSH 的源码是打包在 `app.asar` 里的，Node 和 shell 都打不开它
（`ls` / `cat` / `node` / ripgrep 全部失败）。这个脚本就是把它解出来的工具，
是本项目 `reference/dsh-packages/` 的来源。

asar 的文件格式（很容易看错，这里有坑）：

    offset 0   uint32  = 4                      外层 Pickle 的载荷长度
    offset 4   uint32  = headerPickleSize       头 Pickle 的总大小
    offset 8   uint32  = headerPickleSize - 4   内层 Pickle 的载荷长度
    offset 12  uint32  = jsonByteLength         JSON 目录字符串的长度
    offset 16  bytes   = JSON 目录（UTF-8，按 4 字节对齐补齐）
    offset 8 + headerPickleSize                 所有文件内容拼接的起点

注意那个「长度前缀写了两遍」的双层 Pickle —— 少算 4 字节就会从错的
位置开始读，然后得到一个莫名其妙的 UnicodeDecodeError。

目录里没有 `files` 键的条目就是文件，带 `offset`（相对内容起点）和 `size`。
`unpacked: true` 的条目实际存放在旁边的 `app.asar.unpacked/` 目录里。

用法：
    python asar_tool.py list    <asar> [子路径] [--limit N] [--dirs-only]
    python asar_tool.py tree    <asar> [子路径] [--depth N] [--skip a,b]
    python asar_tool.py sizes   <asar> [子路径]
    python asar_tool.py extract <asar> <子路径> <目标目录> [--exclude a,b]
"""

from __future__ import annotations

import argparse
import json
import os
import struct
import sys
from typing import Any, Iterator


class Asar:
    def __init__(self, path: str) -> None:
        self.path = path
        self._fh = open(path, "rb")
        head = self._fh.read(16)
        if len(head) < 16:
            raise ValueError("文件太小，不像是一个 asar 归档")
        _, self.header_pickle_size, _, json_len = struct.unpack("<IIII", head)
        self.header = json.loads(self._fh.read(json_len).decode("utf-8"))
        # 目录里的 offset 是相对这个绝对位置的
        self.content_base = 8 + self.header_pickle_size

    def close(self) -> None:
        self._fh.close()

    def __enter__(self) -> "Asar":
        return self

    def __exit__(self, *exc: object) -> None:
        self.close()

    def _walk(self, node: dict[str, Any], prefix: str) -> Iterator[tuple[str, dict[str, Any]]]:
        for name, child in node.get("files", {}).items():
            full = f"{prefix}/{name}" if prefix else name
            yield full, child
            if "files" in child:
                yield from self._walk(child, full)

    def entries(self) -> Iterator[tuple[str, dict[str, Any]]]:
        yield from self._walk(self.header, "")

    def files(self, subpath: str = "") -> list[tuple[str, dict[str, Any]]]:
        want = subpath.strip("/")
        out = []
        for full, node in self.entries():
            if "files" in node:
                continue
            if want and not (full == want or full.startswith(want + "/")):
                continue
            out.append((full, node))
        return out

    def read(self, path: str) -> bytes:
        node: Any = self.header
        for part in path.strip("/").split("/"):
            node = node["files"][part]
        if "files" in node:
            raise IsADirectoryError(path)
        self._fh.seek(self.content_base + int(node["offset"]))
        return self._fh.read(int(node["size"]))

    def unpacked_path(self, path: str) -> str | None:
        """Electron 会把一部分文件放在归档旁边的 app.asar.unpacked/ 里。"""
        base = self.path + ".unpacked"
        candidate = os.path.join(base, *path.strip("/").split("/"))
        return candidate if os.path.exists(candidate) else None


# ---------------------------------------------------------------------------
# 子命令
# ---------------------------------------------------------------------------

def cmd_list(args: argparse.Namespace) -> int:
    with Asar(args.asar) as a:
        items = a.files(args.subpath)
        shown = 0
        for full, node in items:
            if args.dirs_only and "files" not in node:
                continue
            if args.limit and shown >= args.limit:
                print(f"... （还有 {len(items) - shown} 条，用 --limit 放大）")
                break
            if "files" in node:
                print(f"  [dir] {full}/")
            else:
                unpacked = " (unpacked)" if node.get("unpacked") else ""
                print(f"{int(node['size']):>11,}  {full}{unpacked}")
            shown += 1
        print(f"\n'{args.subpath or '/'}' 下的条目总数：{len(items)}")
    return 0


def cmd_tree(args: argparse.Namespace) -> int:
    skip = {s for s in args.skip.split(",") if s}

    def show(node: dict[str, Any], depth: int) -> None:
        for name, child in sorted(node.get("files", {}).items()):
            if name in skip and "files" in child:
                print("  " * depth + f"{name}/  (已跳过，{len(child['files'])} 个条目)")
                continue
            if "files" in child:
                print("  " * depth + f"{name}/  ({len(child['files'])} 个条目)")
                if depth + 1 < args.depth:
                    show(child, depth + 1)
            else:
                print("  " * depth + f"{name}  {int(child['size']):,}")

    with Asar(args.asar) as a:
        node = a.header
        for part in [p for p in args.subpath.strip("/").split("/") if p]:
            node = node["files"][part]
        print(f"== {args.subpath or '/'} ==")
        show(node, 0)
    return 0


def cmd_sizes(args: argparse.Namespace) -> int:
    with Asar(args.asar) as a:
        items = a.files(args.subpath)
        total = sum(int(n["size"]) for _, n in items)
        print(f"文件数：{len(items)}   字节：{total:,}   MiB：{total / 1048576:.1f}")
    return 0


def cmd_extract(args: argparse.Namespace) -> int:
    with Asar(args.asar) as a:
        items = a.files(args.subpath)
        if not items:
            print(f"没有匹配 '{args.subpath}' 的内容", file=sys.stderr)
            return 1

        excludes = [e.strip("/") for e in args.exclude.split(",") if e.strip()]
        if excludes:
            before = len(items)
            items = [
                (full, node) for full, node in items
                if not any(full == ex or f"/{ex}/" in f"/{full}/" for ex in excludes)
            ]
            print(f"已排除 {before - len(items)} 个文件（{', '.join(excludes)}）")

        written = 0
        failed = 0
        for full, node in items:
            rel = os.path.relpath(full, args.subpath.strip("/") or ".")
            dest = os.path.join(args.destdir, rel)
            os.makedirs(os.path.dirname(dest) or ".", exist_ok=True)

            data = None
            if node.get("unpacked"):
                unpacked = a.unpacked_path(full)
                if unpacked:
                    with open(unpacked, "rb") as fh:
                        data = fh.read()
            if data is None:
                try:
                    data = a.read(full)
                except Exception as exc:  # 单个文件失败不要中断整批
                    print(f"  ! 失败 {full}: {exc}", file=sys.stderr)
                    failed += 1
                    continue

            with open(dest, "wb") as fh:
                fh.write(data)
            written += 1

        print(f"已解出 {written} 个文件到 {args.destdir}" + (f"（{failed} 个失败）" if failed else ""))
    return 0


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description="读取 Electron 的 app.asar 归档。")
    sub = ap.add_subparsers(dest="cmd", required=True)

    p = sub.add_parser("list", help="列出条目")
    p.add_argument("asar")
    p.add_argument("subpath", nargs="?", default="")
    p.add_argument("--limit", type=int, default=400)
    p.add_argument("--dirs-only", action="store_true")
    p.set_defaults(func=cmd_list)

    p = sub.add_parser("tree", help="按目录树展示")
    p.add_argument("asar")
    p.add_argument("subpath", nargs="?", default="")
    p.add_argument("--depth", type=int, default=3)
    p.add_argument("--skip", default="node_modules")
    p.set_defaults(func=cmd_tree)

    p = sub.add_parser("sizes", help="统计子树大小")
    p.add_argument("asar")
    p.add_argument("subpath", nargs="?", default="")
    p.set_defaults(func=cmd_sizes)

    p = sub.add_parser("extract", help="解出子树")
    p.add_argument("asar")
    p.add_argument("subpath")
    p.add_argument("destdir")
    p.add_argument("--exclude", default="", help="要跳过的路径片段，逗号分隔")
    p.set_defaults(func=cmd_extract)

    args = ap.parse_args(argv)
    return int(args.func(args))


if __name__ == "__main__":
    raise SystemExit(main())
