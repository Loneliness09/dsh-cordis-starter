/**
 * 准备两份参考源码。
 *
 * 为什么需要这个脚本？
 *   项目的文档大量引用 `reference/` 下的源码（阅读地图、速查表、各阶段注释），
 *   但 `reference/` **不入库**（26 + 158 MB，而且可以再生）。
 *   所以任何人 clone 这个仓库之后，文档里提到的源码路径全都指向不存在的位置 ——
 *   直到他跑过这个脚本。
 *
 * 它准备两份，用途不同：
 *
 *   ┌ reference/deepseek-harness/   GitHub 克隆：真 TS 源码 + 4207 篇设计文档
 *   │                              【读】用。阅读地图、注释、流程图都基于这一份
 *   └ reference/dsh-packages/       本机 app.asar 解出：编译后 JS
 *                                  【跑】用。node_modules 的 junction 指向它
 *
 * 用法：
 *   node scripts/fetch-source.mjs               # 缺什么补什么
 *   node scripts/fetch-source.mjs --update      # 强制刷新克隆
 *   node scripts/fetch-source.mjs --proxy http://127.0.0.1:7897
 *   node scripts/fetch-source.mjs --skip-clone  # 只要 asar 那份（离线场景）
 *   node scripts/fetch-source.mjs --skip-asar   # 只要克隆
 *
 * 代理：也可以用环境变量 HTTPS_PROXY / HTTP_PROXY。
 * GitHub 在国内经常直连不通，这个脚本会在失败时明确提示你加 --proxy。
 */

import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { ASAR_NAME, CLONE_NAME, repoRootFrom, resolveReferenceDir } from './lib/reference-dir.mjs'

const here = dirname(fileURLToPath(import.meta.url))
const projectRoot = resolve(here, '..')
const repoRoot = repoRootFrom(here)
// reference/ 可能在仓库内，也可能是仓库的兄弟目录（本机工作区布局），所以向上找。
const referenceDir = resolveReferenceDir(repoRoot)

const REPO_URL = 'https://github.com/deepseek-ai/deepseek-harness.git'
const CLONE_DIR = join(referenceDir, CLONE_NAME)
const ASAR_DIR = join(referenceDir, ASAR_NAME)

// ---------------------------------------------------------------------------
// 参数
// ---------------------------------------------------------------------------

const argv = process.argv.slice(2)
const has = (flag) => argv.includes(flag)
const value = (flag) => {
  const i = argv.indexOf(flag)
  return i >= 0 ? argv[i + 1] : undefined
}

const update = has('--update')
const skipClone = has('--skip-clone')
const skipAsar = has('--skip-asar')
const proxy = value('--proxy') ?? process.env.HTTPS_PROXY ?? process.env.HTTP_PROXY

// ---------------------------------------------------------------------------
// 工具
// ---------------------------------------------------------------------------

/**
 * 跑一个子进程，**输出直接流到控制台**（stdio: 'inherit'）。
 *
 * ⚠️ 这里不要用管道捕获输出。在受限环境（比如 DSH 的沙箱）里，
 * 程序无法打开命名管道，Git for Windows 的 MSYS 程序（sh.exe / bash.exe）
 * 会直接报 "couldn't create signal pipe, Win32 error 5" 而无法启动。
 * 用 inherit 就绕开了这个问题。
 */
function run(command, args, options = {}) {
  execFileSync(command, args, { stdio: 'inherit', cwd: repoRoot, ...options })
}

function report(ok, message) {
  console.log(`  ${ok ? '✓' : '✗'} ${message}`)
}

// ---------------------------------------------------------------------------
// 第一步：克隆上游仓库（读用）
// ---------------------------------------------------------------------------

function fetchClone() {
  console.log('\n[1/2] 上流仓库（真 TS 源码 + 设计文档，读用）')

  if (existsSync(CLONE_DIR) && !update) {
    report(true, `已存在，跳过：${CLONE_DIR}`)
    console.log('     想更新用 --update')
    return true
  }

  const gitArgs = []
  if (proxy) gitArgs.push('-c', `http.proxy=${proxy}`)

  try {
    if (existsSync(CLONE_DIR)) {
      report(true, `刷新中（--update）：${CLONE_DIR}`)
      run('git', [...gitArgs, '-C', CLONE_DIR, 'fetch', '--depth', '1', 'origin', 'master'])
      run('git', [...gitArgs, '-C', CLONE_DIR, 'reset', '--hard', 'FETCH_HEAD'])
    } else {
      report(true, `克隆中：${REPO_URL}`)
      if (proxy) console.log(`     走代理：${proxy}`)
      console.log('     （约 49 MiB，通常一两分钟）')
      run('git', [...gitArgs, 'clone', '--depth', '1', '--single-branch', '--no-tags', REPO_URL, CLONE_DIR])
    }
    report(true, '完成')
    return true
  } catch (error) {
    report(false, '克隆失败')
    console.log('')
    console.log('  常见原因：GitHub 直连不通。加代理重试：')
    console.log('')
    console.log('    node scripts/fetch-source.mjs --proxy http://127.0.0.1:7897')
    console.log('')
    console.log('  （端口换成你自己代理的；Clash Verge 默认是 7897，Clash 是 7890，')
    console.log('    v2rayN 常用 10809。查系统代理：设置 → 网络 → 代理）')
    console.log('')
    console.log('  也可以只准备 asar 那一份：node scripts/fetch-source.mjs --skip-clone')
    return false
  }
}

// ---------------------------------------------------------------------------
// 第二步：从 app.asar 解出运行时那份
// ---------------------------------------------------------------------------

function fetchAsar() {
  console.log('\n[2/2] 本机 app.asar（编译后 JS，跑用）')

  if (existsSync(ASAR_DIR) && !update) {
    report(true, `已存在，跳过：${ASAR_DIR}`)
    return true
  }

  const script = join(here, 'extract-dsh-source.py')
  if (!existsSync(script)) {
    report(false, `找不到解包脚本：${script}`)
    return false
  }

  const python = process.env.PYTHON ?? 'python'
  try {
    run(python, [script, ...(update ? ['--force'] : [])])
    report(true, '完成')
    return true
  } catch {
    report(false, '解包失败')
    console.log('')
    console.log('  需要本机装有 DeepSeek Harness（要用它的 app.asar），以及 Python 3。')
    console.log('  如果你的 app.asar 不在默认位置，直接指定：')
    console.log('')
    console.log('    python scripts/extract-dsh-source.py --asar "<完整路径>\\app.asar"')
    return false
  }
}

// ---------------------------------------------------------------------------
// 主流程
// ---------------------------------------------------------------------------

console.log('=== 准备参考源码 ===')
console.log(`仓库根：${repoRoot}`)

const results = []
if (!skipClone) results.push(['上游克隆（读）', fetchClone()])
if (!skipAsar) results.push(['asar 解包（跑）', fetchAsar()])

console.log('\n=== 结果 ===')
for (const [label, ok] of results) report(ok, label)

// ─────────────────────────────────────────────────────────────────────────
// 退出码只看"跑"需要的那些步骤。
//
// 实测结论（把克隆藏起来跑过一遍）：
//   · 隐藏克隆 → check / s1:* / s2:* / s3:* 全部 11 项照常通过
//   · 隐藏整个 reference/ → 只有阶段 1 能跑，阶段 2/3 因为要 import
//     `@deepseek-ai/cordis` 而失败
//
// 所以：**asar 那份是"跑"的必需品**（阶段 2 起），克隆只是"读文档"要用的。
// 克隆失败不该让 `npm run fetch-source && npm run setup` 这条链断掉。
// ─────────────────────────────────────────────────────────────────────────

const asarOk = !skipAsar ? results.find(([label]) => label.startsWith('asar'))?.[1] ?? false : true
const cloneOk = !skipClone ? results.find(([label]) => label.startsWith('上游克隆'))?.[1] ?? false : true

if (asarOk) {
  console.log('')
  if (cloneOk) {
    console.log('两份都就绪：可以跑，文档里提到的源码路径现在全部有效。')
  } else {
    console.log('⚠️  可以跑（阶段 2/3 需要的 asar 那份已就绪），但**读**的那份没拿到：')
    console.log('    阅读地图、速查表里提到的 reference/deepseek-harness/ 文件暂时不存在。')
    console.log('    补上它（需要网络 + 代理）：')
    console.log('      node scripts/fetch-source.mjs --skip-asar --proxy http://127.0.0.1:7897')
  }
  console.log('')
  console.log('接下来：')
  console.log('  npm run setup    # 建依赖链接 + 生成类型声明')
  console.log('  npm run s1:01    # 开始学')
} else {
  console.log('')
  console.log('asar 那份没拿到 —— 它是**跑**的必需品（阶段 2 起要 import @deepseek-ai/cordis）。')
  console.log('需要本机装有 DeepSeek Harness，见上面的提示。')
  process.exitCode = 1
}
