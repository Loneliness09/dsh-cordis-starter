/**
 * 最强的一步验证：**让真实的 DSH 进程把我们的插件加载起来**。
 *
 * 用法：node verify-boot.mjs
 *
 * ────────────────────────────────────────────────────────────────────────
 * 前面两个脚本证明了什么、还没证明什么
 * ────────────────────────────────────────────────────────────────────────
 *
 *   s3:smoke   → 插件逻辑对（真 Cordis + 真 dsh-tools 注册表，30 项断言）
 *   s3:verify  → 补丁接线对（真 dsh 二进制合成出正确的插件树，8 项断言）
 *
 *   但两者都还**没有**证明：真实的 DSH 启动流程会不会真的把它装载起来。
 *
 * 这个脚本就是补上这一段。做法：
 *
 *   ① 在一个隔离的 DSH_HOME 里**从零搭一个最小 headless profile**
 *      （只有 dsh-base + dsh-headless，两个文件，几行 JSON）
 *   ② 装两个组合包：
 *        @local/dsh-starter-lab   ← 我们要验证的插件
 *        @local/dsh-boot-probe    ← 探针
 *   ③ 真的启动一次 DSH（headless 模式：不开端口、不留后台进程）
 *   ④ 探针声明了 `inject: ['lab']`，而 `lab` 是我们的插件提供的服务 ——
 *      所以探针能跑起来，就**证明了我们的插件已经装载完成**
 *   ⑤ 探针再去真实注册表里查 `lab_report` 在不在，把结论写进 JSON 文件
 *   ⑥ 探针写完之后 `process.exit(0)`，进程立即结束
 *
 * 整个过程**不调用任何模型 API** —— 探针在 agent 开始干活之前就退出了（实测 76ms）。
 *
 * 为什么不复制 desktop profile？
 *   因为它的 bundles 是 `dsh-base + dsh-web-app`，那是个 **web** 应用：
 *   不接受位置参数（会报 "too many arguments"），而且启动时会开一个 HTTP 端口。
 *   我们既不需要 Web 界面，也不该在这里开端口。
 */

import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))

// ---------------------------------------------------------------------------
// 定位 dsh
// ---------------------------------------------------------------------------

function findDshBinary() {
  if (process.env.DSH_BIN) return process.env.DSH_BIN
  const candidates = [
    process.env.LOCALAPPDATA && join(process.env.LOCALAPPDATA, 'Programs', 'DeepSeek Harness', 'resources', 'runtime', 'cli', 'bin', 'dsh.cmd'),
    process.env.ProgramFiles && join(process.env.ProgramFiles, 'DeepSeek Harness', 'resources', 'runtime', 'cli', 'bin', 'dsh.cmd'),
  ].filter(Boolean)
  return candidates.find((candidate) => existsSync(candidate))
}

const dshBin = findDshBinary()
if (!dshBin) {
  console.error('找不到 dsh 可执行文件。请用 DSH_BIN 环境变量指定完整路径。')
  process.exit(1)
}

// ---------------------------------------------------------------------------
// 准备隔离环境：从零搭一个**最小 headless profile**
// ---------------------------------------------------------------------------
//
// 为什么不直接复制 desktop profile？
//   因为 desktop 的 bundles 是 `dsh-base + dsh-web-app` —— 那是个 **web** 应用，
//   它不接受位置参数（会报 "too many arguments"），而且启动时会开一个 HTTP 端口。
//   我们既不需要 Web 界面，也不该在这里开端口。
//
// `@deepseek-ai/dsh-headless` 正好合适，官方描述是
// "one-shot task mode directly over dsh-base"：不开端口、不留后台进程、
// 接受一个位置参数当任务。这正是我们要的。
//
// 这也顺便演示了一件有用的事：**一个 profile 可以小到什么程度** ——
// 两个出厂组合包 + 你自己的，就是全部。

const verifyRoot = join(here, '.verify-boot')
const verifyHome = join(verifyRoot, 'home')
const verifyProfileName = 'starter-boot'
const verifyProfileDir = join(verifyHome, 'profiles', verifyProfileName)
const reportPath = join(verifyRoot, 'boot-report.json')
const logPath = join(verifyRoot, 'dsh-output.log')

console.log('=== 准备隔离环境（最小 headless profile）===')
rmSync(verifyRoot, { recursive: true, force: true })
mkdirSync(verifyProfileDir, { recursive: true })

writeFileSync(
  join(verifyProfileDir, 'package.json'),
  JSON.stringify(
    {
      name: `dsh-profile-${verifyProfileName}`,
      private: true,
      dependencies: {},
      dsh: { profile: { bundles: ['@deepseek-ai/dsh-base', '@deepseek-ai/dsh-headless'] } },
    },
    undefined,
    2,
  ) + '\n',
  'utf8',
)

// 插件树的根。desktop profile 里这个文件是 `[]`（启动器每次都会重写它）。
writeFileSync(join(verifyProfileDir, 'cordis.yml'), '# dsh profile root — 空的入口列表。改 cordis.patch.yml，不要改这里。\n[]\n', 'utf8')

// 用户覆盖层。这里留空 —— 我们要验证的是组合包自己带的补丁。
writeFileSync(join(verifyProfileDir, 'cordis.patch.yml'), '# starter-boot 的覆盖层（本验证里故意留空）\n[]\n', 'utf8')

console.log(`  副本 profile：${verifyProfileDir}`)
console.log('  bundles（安装前）：dsh-base → dsh-headless')

// ---------------------------------------------------------------------------
// 安装两个组合包（复用真正的安装脚本，顺带也验证了它）
// ---------------------------------------------------------------------------

console.log('\n=== 安装组合包 ===')
const installScript = join(here, 'install.mjs')
const quiet = { stdio: ['ignore', 'ignore', 'inherit'] }

execFileSync(process.execPath, [installScript, '--profile-dir', verifyProfileDir], quiet)
console.log('  ✓ @local/dsh-starter-lab')

execFileSync(
  process.execPath,
  [installScript, '--profile-dir', verifyProfileDir, '--bundle-dir', join(here, 'test', 'boot-probe')],
  quiet,
)
console.log('  ✓ @local/dsh-boot-probe（探针）')

const afterInstall = JSON.parse(readFileSync(join(verifyProfileDir, 'package.json'), 'utf8'))
console.log(`  bundles 现在是：${afterInstall.dsh.profile.bundles.join(' → ')}`)

// ---------------------------------------------------------------------------
// 真的启动一次 DSH
// ---------------------------------------------------------------------------

console.log('\n=== 启动 DSH（headless 模式）===')
console.log('  探针会在装载阶段写报告并立即退出，所以不会调用模型 API。\n')

const { openSync, closeSync } = await import('node:fs')
const logFd = openSync(logPath, 'w')

let exitCode = 0
let spawnError
try {
  // 同 verify-compose.mjs：路径里有空格，shell:true + 参数数组不会加引号，
  // 所以拼成一整条命令行字符串。
  // 任务参数是必需的（headless 用它当提示词），但探针会先退出，用不到它。
  const command = `"${dshBin}" --profile ${verifyProfileName} "boot probe"`
  // ⚠️ 要从子进程环境里**删掉** DSH_PROFILE / DSH_PROFILE_DIR。
  //    因为本脚本自己就跑在一个 profile 启动的 Harness 里，
  //    这两个变量会从我们的 shell 泄漏给子进程，让断言变成假的。
  const childEnv = { ...process.env, DSH_HOME: verifyHome, DSH_STARTER_PROBE_OUTPUT: reportPath }
  delete childEnv.DSH_PROFILE
  delete childEnv.DSH_PROFILE_DIR

  execFileSync(command, {
    shell: true,
    stdio: ['ignore', logFd, logFd],
    env: childEnv,
    timeout: 120000,
  })
} catch (error) {
  exitCode = typeof error.status === 'number' ? error.status : -1
  spawnError = error
} finally {
  closeSync(logFd)
}

const log = existsSync(logPath) ? readFileSync(logPath, 'utf8') : ''

// ---------------------------------------------------------------------------
// 读探针报告
// ---------------------------------------------------------------------------

let passed = 0
let failed = 0
function check(label, ok, detail = '') {
  if (ok) {
    passed++
    console.log(`  ✓ ${label}${detail ? `  ${detail}` : ''}`)
  } else {
    failed++
    console.log(`  ✗ ${label}${detail ? `  ${detail}` : ''}`)
  }
}

console.log('\n=== 验证结果 ===')

const hasReport = existsSync(reportPath)
check('探针写出了报告文件（说明它的插件体真的被执行了）', hasReport, hasReport ? reportPath : '')

if (!hasReport) {
  console.error('\n没有报告文件，说明探针没能装载。DSH 的输出：\n')
  console.error(log.slice(-6000) || '(空)')
  if (spawnError) console.error('\n进程错误：', spawnError.message)
  process.exit(1)
}

const report = JSON.parse(readFileSync(reportPath, 'utf8'))
console.log('\n  ── 探针报告原文 ──')
for (const line of readFileSync(reportPath, 'utf8').trim().split('\n')) console.log(`  │ ${line}`)
console.log('  ──────────────────\n')

// ---- 核心结论 ----
check(
  'ctx.lab 存在 —— 即我们的插件已经装载并注册了服务',
  report.hasLabService === true,
  `服务类名 ${report.labServiceClass}`,
)
check(
  'ctx.lab 是可用的（能调用它的方法）',
  report.labCanAnswer !== null,
  `total() = ${report.labCanAnswer}`,
)
check(
  'lab_report 出现在真实的工具注册表里',
  report.toolRegistered === true,
  `可见工具 ${report.visibleToolCount} 个`,
)
check('lab_report 在可见工具名单里', Array.isArray(report.visibleTools) && report.visibleTools.includes('lab_report'))

// ---- 环境事实（证明这确实是一次真实的 DSH 启动） ----
//
// 最硬的一条：探针模块的 URL 必须落在隔离 profile 的 node_modules 里。
// 这条不受环境变量影响，伪造不了。
const probeModulePath = report.probeModuleUrl ? decodeURIComponent(new URL(report.probeModuleUrl).pathname) : ''
check(
  '探针模块是从隔离 profile 的 node_modules 里加载的',
  probeModulePath.replaceAll('/', '\\').toLowerCase().includes(verifyProfileDir.toLowerCase().replaceAll('/', '\\')),
  probeModulePath ? probeModulePath.replace(/^[/\\]/, '') : '(没有这个字段)',
)
check('DSH_HOME 指向隔离目录', typeof report.dshHome === 'string' && resolve(report.dshHome) === resolve(verifyHome), `= ${report.dshHome}`)
check(
  'DSH_PROFILE 没有残留 desktop（环境变量没有泄漏进来）',
  report.dshProfile === null || report.dshProfile === verifyProfileName,
  `= ${report.dshProfile}`,
)
check('探针拿到了自己的 fiber uid', typeof report.probeFiberUid === 'number' && report.probeFiberUid > 0, `uid=${report.probeFiberUid}`)

// ---- 过程事实 ----
// 不强制 exitCode === 0：谁先退出进程谁说了算，真正重要的是报告文件的内容。
console.log(`    进程退出码 ${exitCode}；探针等待工具出现用了 ${report.waitedMs} ms；Node ${report.nodeVersion}`)
if (report.note) console.log(`    探针备注：${report.note}`)

// 顺带看一眼日志里有没有插件加载失败的迹象
const suspicious = log.split('\n').filter((line) => /skipping profile bundle|disabling profile plugin|ERR_MODULE_NOT_FOUND|Cannot find package/i.test(line))
check('DSH 输出里没有插件加载失败或跳过组合包的迹象', suspicious.length === 0,
  suspicious.length ? `\n      ${suspicious.slice(0, 5).join('\n      ')}` : '')

// ---------------------------------------------------------------------------
// 附加：确认可见工具名单里确实有 DSH 自带工具
//
// 这一条能排除"工具注册表是空的/假的"这种可能 —— 如果连出厂工具都看不到，
// 那 lab_report 在里面也不能说明问题。
// ---------------------------------------------------------------------------

const shippedTools = ['bash', 'read_file', 'write', 'edit', 'bash_output', 'pwsh', 'glob', 'grep']
const foundShipped = report.visibleTools.filter((name) => shippedTools.includes(name))
check(
  '注册表里也能看到 DSH 出厂的工具（排除"注册表是空的"这种可能）',
  foundShipped.length > 0,
  `例如 ${foundShipped.slice(0, 4).join(', ')}`,
)

console.log(`\n共 ${report.visibleToolCount} 个可见工具：${report.visibleTools.join(', ')}`)
console.log(`\nDSH 的完整输出已存到：${logPath}`)
console.log(`结果：${passed} 通过，${failed} 失败\n`)

if (failed > 0) process.exitCode = 1
