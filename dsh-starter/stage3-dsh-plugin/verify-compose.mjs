/**
 * 端到端验证：用**真实的 dsh 二进制**把我们的补丁合成一遍，确认那一行真的落到了树上。
 *
 * 用法：node verify-compose.mjs
 *
 * 为什么需要这个脚本？
 *   `dsh --profile desktop --dump-config` 是不行的 —— desktop profile 由 Electron
 *   独占管理，CLI 会直接拒绝（"profile desktop is managed exclusively by the
 *   Electron application"）。而且我们也不想动你正在用的 profile。
 *
 *   所以这里改用一个隔离的 DSH_HOME：
 *     ① 把 desktop profile **原样复制**到隔离目录，只改 profile 名字
 *     ② 在副本里用 install.mjs 装上我们的 bundle
 *     ③ 跑 `dsh --profile <新名字> --dump-config`
 *     ④ 断言 @local/dsh-starter-lab 出现在合成出来的插件树里
 *
 *   --dump-config 调用的是和真正启动时**同一个** applyEntryPatches()，
 *   所以这份 dump 不会和实际启动结果不一致。这是我们能在不重启应用的前提下，
 *   对"Loader 接线是否正确"做的最强的验证。
 */

import { execFileSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))

// ---------------------------------------------------------------------------
// 定位 dsh 可执行文件
// ---------------------------------------------------------------------------

function findDshBinary() {
  if (process.env.DSH_BIN) return process.env.DSH_BIN
  const candidates = [
    process.env.LOCALAPPDATA && join(process.env.LOCALAPPDATA, 'Programs', 'DeepSeek Harness', 'resources', 'runtime', 'cli', 'bin', 'dsh.cmd'),
    process.env.ProgramFiles && join(process.env.ProgramFiles, 'DeepSeek Harness', 'resources', 'runtime', 'cli', 'bin', 'dsh.cmd'),
  ].filter(Boolean)
  for (const candidate of candidates) {
    if (existsSync(candidate)) return candidate
  }
  return undefined
}

const dshBin = findDshBinary()
if (!dshBin) {
  console.error('找不到 dsh 可执行文件。请用 DSH_BIN 环境变量指定完整路径。')
  process.exit(1)
}

// ---------------------------------------------------------------------------
// 准备隔离环境
// ---------------------------------------------------------------------------

const dshHome = process.env.DSH_HOME || join(homedir(), '.dsh')
const sourceProfile = join(dshHome, 'profiles', 'desktop')
if (!existsSync(sourceProfile)) {
  console.error(`找不到源 profile：${sourceProfile}`)
  process.exit(1)
}

const verifyRoot = join(here, '.verify')
const verifyHome = join(verifyRoot, 'home')
const verifyProfileName = 'starter-verify'
const verifyProfileDir = join(verifyHome, 'profiles', verifyProfileName)

console.log('正在准备隔离环境…')
rmSync(verifyRoot, { recursive: true, force: true })
mkdirSync(verifyProfileDir, { recursive: true })

// ⚠️ 只复制**配置文件**，不要递归复制整个 profile 目录。
//
// 原来这里用的是 `cpSync(sourceProfile, verifyProfileDir, { recursive: true })`，
// 一旦源 profile 里装了插件（`<profile>/node_modules/@local/...` 是目录 junction），
// cpSync 就会在目标端重建 reparse point，而创建它需要
// SeCreateSymbolicLinkPrivilege —— 报 `errno 1314 / ERROR_PRIVILEGE_NOT_HELD`。
//
// 而且复制 node_modules 本来就是多余的：bundle 从 dsh 安装目录解析，
// 或者由下面的 install.mjs 在副本里自己建 junction。
const PROFILE_FILES = ['package.json', 'cordis.yml', 'cordis.patch.yml', 'pnpm-workspace.yaml']
for (const name of PROFILE_FILES) {
  const source = join(sourceProfile, name)
  if (existsSync(source)) copyFileSync(source, join(verifyProfileDir, name))
}
console.log(`  已复制 ${PROFILE_FILES.filter((n) => existsSync(join(sourceProfile, n))).join('、')}`)

// 改 profile 名字：desktop 这个名字被 CLI 硬性拒绝，必须换一个
const manifestPath = join(verifyProfileDir, 'package.json')
const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'))
manifest.name = `dsh-profile-${verifyProfileName}`
writeFileSync(manifestPath, JSON.stringify(manifest, undefined, 2) + '\n', 'utf8')
console.log(`  副本 profile：${verifyProfileDir}`)

// 用真正的安装脚本装进副本 —— 这样连安装逻辑本身也一起验证了
console.log('正在把 bundle 装进副本 profile…')
execFileSync(process.execPath, [join(here, 'install.mjs'), '--profile-dir', verifyProfileDir], {
  stdio: 'inherit',
  env: { ...process.env, DSH_HOME: verifyHome },
})

// ---------------------------------------------------------------------------
// 跑 --dump-config
// ---------------------------------------------------------------------------

const dumpPath = join(verifyRoot, 'dump-config.yml')
console.log(`\n正在运行：dsh --profile ${verifyProfileName} --dump-config`)
console.log('（这一步会真正执行 DSH 的组合逻辑，稍微慢一点）\n')

// ⚠️ 这里刻意**不用管道**捕获子进程输出，而是把 stdout 重定向到一个文件再读回来。
//
// 原因：在 DSH 的沙箱里，程序无法打开命名管道，所以 Node 的
// child_process 用默认的 stdio:'pipe' 捕获另一个程序输出会直接失败
// （表现为 stdout/stderr 都是空的）。把 fd 交给子进程走文件重定向就绕开了这一点，
// 而且顺带让这个脚本在沙箱外也一样能用。
let dump
try {
  const { openSync, closeSync } = await import('node:fs')
  const outFd = openSync(dumpPath, 'w')
  try {
    // 注意两点，都是 Windows 上的坑：
    //   ① Windows 的用户名里常带空格（C:\Users\Some Name\...），所以可执行文件
    //      必须自己加引号，而 shell:true + 参数数组的组合**不会**替你加引号
    //      （会得到 "'C:\Users\Some' is not recognized as an internal or external command"）。
    //      所以这里拼成一整条命令行字符串再交给 shell。
    //   ② dsh 是个 .cmd 批处理文件，必须经由 cmd.exe 执行。
    const command = `"${dshBin}" --profile ${verifyProfileName} --dump-config`
    execFileSync(command, {
      shell: true,
      stdio: ['ignore', outFd, 'inherit'],
      env: { ...process.env, DSH_HOME: verifyHome },
    })
  } finally {
    closeSync(outFd)
  }
  dump = readFileSync(dumpPath, 'utf8')
} catch (error) {
  console.error('--dump-config 执行失败：', error.message)
  if (existsSync(dumpPath)) {
    const partial = readFileSync(dumpPath, 'utf8')
    if (partial) console.error('已写出的部分内容（前 2000 字符）：\n', partial.slice(0, 2000))
  }
  process.exit(1)
}

if (!dump.trim()) {
  console.error('--dump-config 没有产生任何输出。')
  process.exit(1)
}

// ---------------------------------------------------------------------------
// 断言
// ---------------------------------------------------------------------------

const lines = dump.split(/\r?\n/)
// 精确定位那一行本身（`- id: starter-lab` 且顶格），不要匹配到分层的注释行
// （`# == @local/dsh-starter-lab` 也是顶格的，会误判）。
const rowIndex = lines.findIndex((line) => /^- id: starter-lab\s*$/.test(line))
const anyMention = lines.findIndex((line) => line.includes('@local/dsh-starter-lab'))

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

console.log('=== 验证结果 ===')
check('合成树里出现了 @local/dsh-starter-lab', anyMention >= 0)
check('找到顶格的 `- id: starter-lab` 行', rowIndex >= 0, rowIndex >= 0 ? `第 ${rowIndex + 1} 行` : '')

if (rowIndex >= 0) {
  // 往前多留几行，好看到分层来源注释 `# == @local/dsh-starter-lab`
  const from = Math.max(0, rowIndex - 5)
  const to = Math.min(lines.length, rowIndex + 8)
  console.log('    ── 它在树里的实际样子 ──')
  for (let i = from; i < to; i++) console.log(`    │ ${i + 1}: ${lines[i]}`)
  console.log('    ──────────────────────')

  const block = lines.slice(from, to).join('\n')
  check('行 id 正确', block.includes('id: starter-lab'))
  check('name 指向我们的包', block.includes("name: '@local/dsh-starter-lab'"))
  check('config 被写进了合成树（maxRows: 10）', block.includes('maxRows: 10'))
  check('分层来源标注是 @local/dsh-starter-lab（说明是我们这一层加进去的）',
    block.includes('# == @local/dsh-starter-lab'))
}

// 顺带确认我们依赖的 tools 服务确实在 profile 层
const toolsRow = lines.findIndex((line) => line.includes("@deepseek-ai/dsh-tools'"))
check("profile 层确实挂着 '@deepseek-ai/dsh-tools'（所以 inject ['tools'] 能满足）", toolsRow >= 0,
  toolsRow >= 0 ? `第 ${toolsRow + 1} 行` : '')

const presetRows = lines.filter((line) => /^\s*- id: preset-/.test(line) || /^- id: preset-/.test(line))
check(`出厂 preset 仍在（找到 ${presetRows.length} 个 preset- 行）`, presetRows.length >= 3)

console.log(`\n共 ${lines.length} 行合成配置，完整内容已存到：${dumpPath}`)
console.log(`结果：${passed} 通过，${failed} 失败\n`)

if (failed > 0) process.exitCode = 1
