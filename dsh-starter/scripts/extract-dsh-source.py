"""一键把 DSH 的源码从 app.asar 解包到 reference/ 下，供阅读使用。

用法：python scripts/extract-dsh-source.py [--force]

解包约 2700 个文件 / 26 MiB（排除了几个又快又大的无关包）。
"""
from __future__ import annotations

import argparse
import os
import subprocess
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
PROJECT_ROOT = os.path.dirname(HERE)
REPO_ROOT = os.path.dirname(PROJECT_ROOT)

ASAR = os.path.join(
    os.environ.get("LOCALAPPDATA", r"C:\Users\Default\AppData\Local"),
    "Programs", "DeepSeek Harness", "resources", "app.asar",
)
DEST = os.path.join(REPO_ROOT, "reference", "dsh-packages")

# 这几个包要么巨大要么和学习插件开发无关；排掉能把 236 MiB 压到 26 MiB。
EXCLUDE = ",".join([
    "libreoffice-kit-win32-x64",   # 182 MiB 的 LibreOffice 运行时
    "libreoffice-kit",
    "dsh-client-ui-sidebar-documentpreview",
    "dsh-web-frontend",
    "dsh-client-ui-settings-account",
    "dsh-desktop-host",
])


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--asar", default=ASAR, help="app.asar 的完整路径")
    ap.add_argument("--dest", default=DEST, help="解包目标目录")
    ap.add_argument("--force", action="store_true", help="目标目录已有内容时也重新解包")
    args = ap.parse_args()

    if not os.path.exists(args.asar):
        print(f"找不到 app.asar：{args.asar}", file=sys.stderr)
        print("用 --asar 指定它的完整路径。", file=sys.stderr)
        return 1

    if os.path.exists(args.dest) and os.listdir(args.dest) and not args.force:
        print(f"目标目录已经非空：{args.dest}")
        print("想重新解包请加 --force。")
        return 0

    cmd = [
        sys.executable, os.path.join(HERE, "asar_tool.py"),
        "extract", args.asar, "dsh/node_modules/@deepseek-ai", args.dest,
        "--exclude", EXCLUDE,
    ]
    print("正在解包：", " ".join(f'"{c}"' if " " in c else c for c in cmd))
    return subprocess.call(cmd)


if __name__ == "__main__":
    raise SystemExit(main())
