/**
 * 定位 `reference/` 目录（存放两份参考源码的地方）。
 *
 * 为什么需要这个模块？
 *   项目一（仓库根）和 `reference/` 的相对位置会随**部署方式**变化：
 *
 *     layout A（单仓库 clone）                 layout B（本机工作区）
 *     ~/code/dsh-cordis-starter/               O:\DSH\Test\
 *     ├── dsh-starter/                         ├── dsh-cordis-starter\
 *     ├── research\                            │   └── dsh-starter\
 *     └── reference\        ← 仓库内部          ├── agent-lab\
 *                                              └── reference\   ← 仓库外面（兄弟）
 *
 *   A 里是 `repoRoot/reference`，B 里是 `repoRoot/../reference`。
 *   硬编码任一种都会在另一种下失效 —— 所以向上找。
 *
 * 查找规则（按顺序）：
 *   1. `repoRoot/reference`            （layout A，或用户自己放进仓库）
 *   2. `repoRoot/../reference`         （layout B：工作区根下共享）
 *   3. `repoRoot/../../reference`      （再退一层，给嵌套方案留余地）
 *
 *   都不存在时（比如刚 clone 下来还没跑过 fetch-source），
 *   返回第 2 个候选 —— 也就是"仓库的兄弟目录"，这是本项目的默认布局。
 *   调用方负责创建它。
 */
import { existsSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'

/**
 * 从 `scripts/` 目录推出**仓库根**。
 *
 * `scripts/` → 退一层是 `dsh-starter/`（子项目根）→ 再退一层才是仓库根。
 * 仓库根里才有 `.git`、`README.md`、`research/`。
 *
 * @param {string} scriptsDir — `scripts/` 的绝对路径（通常是 `dirname(fileURLToPath(import.meta.url))`）
 * @returns {string} 仓库根（`dsh-starter/` 的父目录）
 */
export function repoRootFrom(scriptsDir) {
  return resolve(scriptsDir, '..', '..')
}

/**
 * @param {string} repoRoot — 仓库根
 * @returns {string} `reference/` 的绝对路径（可能尚不存在）
 */
export function resolveReferenceDir(repoRoot) {
  const candidates = [
    join(repoRoot, 'reference'),
    join(dirname(repoRoot), 'reference'),
    join(dirname(dirname(repoRoot)), 'reference'),
  ]

  for (const candidate of candidates) {
    if (existsSync(candidate)) return candidate
  }

  // 都不存在 → 用默认布局（仓库的兄弟目录），调用方会创建
  return candidates[1]
}

/** 两份源码在 `reference/` 下的固定名字。 */
export const CLONE_NAME = 'deepseek-harness'
export const ASAR_NAME = 'dsh-packages'
