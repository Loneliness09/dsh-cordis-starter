/**
 * 把本插件装进一个 DSH profile。
 *
 * 用法：
 *   node install.mjs                    # 装进 $DSH_HOME/profiles/desktop
 *   node install.mjs --profile dev       # 装进另一个 profile
 *   node install.mjs --profile-dir <路径> # 直接指定 profile 目录（verify-compose.mjs 用）
 *   node install.mjs --uninstall        # 撤销安装
 *
 * 它做三件事（这也是 dsh-plugin-manager 的 install_bundle 对"无依赖的本地组合包"
 * 所做的最小等价操作）：
 *   1. 在 <profile>/node_modules/@local/ 下建一个**目录联接**指向本插件目录
 *   2. 在 <profile>/package.json 的 dependencies 里记一条 file: 依赖
 *   3. 把包名追加到 dsh.profile.bundles 的**末尾**
 *
 * 为什么是"追加到末尾"？因为补丁分层是后者覆盖前者（按行 id）。
 * 追加在末尾，我们这层才能覆盖前面 bundle 定下的东西。
 *
 * ⚠️ 关于 desktop profile：
 *   - 它由 Electron 应用独占管理。`dsh --profile desktop ...` 会被拒绝
 *     （"profile desktop is managed exclusively by the Electron application"）。
 *   - 应用运行期间它持有 <profile>/package.json 的写锁，所以**必须先完全退出
 *     DeepSeek Harness**（托盘退出，不是关窗口）再运行本脚本。
 *   - 装完要重启应用才生效。而重启会终止你正在用的那个会话 —— 心里有数再动手。
 */
import {
  copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync, lstatSync, readlinkSync,
} from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))

// ---------------------------------------------------------------------------
// 参数
// ---------------------------------------------------------------------------

function argValue(flag) {
  const index = process.argv.indexOf(flag)
  return index >= 0 ? process.argv[index + 1] : undefined
}

const uninstall = process.argv.includes('--uninstall')
const profileName = argValue('--profile') ?? 'desktop'
const explicitProfileDir = argValue('--profile-dir')

// 默认装自己；也可以用 --bundle-dir 装别的组合包
// （verify-boot.mjs 就用这个能力装启动探针）。
const bundleDir = argValue('--bundle-dir') ? resolve(argValue('--bundle-dir')) : here

/** 包名和入口都从 bundle 自己的 package.json 里读，不写死。 */
function readBundleManifest() {
  const path = join(bundleDir, 'package.json')
  if (!existsSync(path)) {
    console.error(`找不到组合包清单：${path}`)
    process.exit(1)
  }
  const manifest = JSON.parse(readFileSync(path, 'utf8'))
  if (!manifest.name) {
    console.error(`${path} 里没有 name 字段`)
    process.exit(1)
  }
  if (!manifest?.dsh?.bundle?.patch) {
    console.error(`${path} 没有 dsh.bundle.patch 字段 —— 它不是一个可安装的组合包。`)
    process.exit(1)
  }
  return manifest
}

const bundleManifest = readBundleManifest()
const bundleName = bundleManifest.name

const dshHome = process.env.DSH_HOME || join(homedir(), '.dsh')
const profileDir = explicitProfileDir ? resolve(explicitProfileDir) : join(dshHome, 'profiles', profileName)

// ---------------------------------------------------------------------------
// 检查
// ---------------------------------------------------------------------------

if (!existsSync(profileDir)) {
  console.error(`找不到 profile 目录：${profileDir}`)
  console.error('用 --profile <名字> 或 --profile-dir <路径> 指定一个存在的 profile。')
  process.exit(1)
}

const manifestPath = join(profileDir, 'package.json')
if (!existsSync(manifestPath)) {
  console.error(`profile 里没有 package.json：${manifestPath}`)
  process.exit(1)
}

const linkPath = join(profileDir, 'node_modules', ...bundleName.split('/'))
const backupPath = manifestPath + '.dsh-starter-backup'

// ---------------------------------------------------------------------------
// 加载 profile 清单
// ---------------------------------------------------------------------------

const rawManifest = readFileSync(manifestPath, 'utf8')
let manifest
try {
  manifest = JSON.parse(rawManifest)
} catch (error) {
  console.error(`profile 的 package.json 不是合法 JSON：${error.message}`)
  process.exit(1)
}

// ---------------------------------------------------------------------------
// 卸载
// ---------------------------------------------------------------------------

if (uninstall) {
  const bundles = manifest?.dsh?.profile?.bundles
  let changed = false

  if (Array.isArray(bundles)) {
    const next = bundles.filter((item) => item !== bundleName)
    changed ||= next.length !== bundles.length
    manifest.dsh.profile.bundles = next
  }
  if (manifest.dependencies && bundleName in manifest.dependencies) {
    delete manifest.dependencies[bundleName]
    changed = true
  }

  if (existsSync(linkPath)) {
    rmSync(linkPath, { recursive: true, force: true })
    console.log(`已删除联接：${linkPath}`)
  }

  if (changed) {
    writeFileSync(manifestPath, JSON.stringify(manifest, undefined, 2) + '\n', 'utf8')
    console.log(`已从 ${manifestPath} 移除 ${bundleName}`)
  } else {
    console.log(`${bundleName} 本来就不在这个 profile 里，清单未改动。`)
  }

  console.log('\n卸载完成。重启 DeepSeek Harness 后插件才会真正消失。')
  process.exit(0)
}

// ---------------------------------------------------------------------------
// 安装
// ---------------------------------------------------------------------------

// 0) 先确认入口文件存在 —— 不然装上去也只会得到一个加载失败
//
// 入口从组合包自己的 `exports["."]` 里读，不写死。
// 我们的插件指向编译产物 dist/index.js；探针是手写 JS，直接是 index.js。
const entryRelative = typeof bundleManifest.exports?.['.'] === 'string'
  ? bundleManifest.exports['.']
  : undefined
if (entryRelative) {
  const entry = join(bundleDir, entryRelative)
  if (!existsSync(entry)) {
    console.error(`缺少入口文件：${entry}`)
    console.error(`（来自 ${bundleName} 的 package.json exports["."]）`)
    if (entryRelative.startsWith('./dist/')) {
      console.error('请先在 dsh-starter 根目录运行：npm run s3:build')
    }
    process.exit(1)
  }
}

// 1) 备份 profile 清单（只在第一次备份时保留原始版本）
if (!existsSync(backupPath)) {
  copyFileSync(manifestPath, backupPath)
  console.log(`已备份 profile 清单 → ${backupPath}`)
}

// 2) 建目录联接
mkdirSync(dirname(linkPath), { recursive: true })
if (existsSync(linkPath)) {
  const stat = lstatSync(linkPath)
  if (stat.isSymbolicLink() && resolve(dirname(linkPath), readlinkSync(linkPath)) === bundleDir) {
    console.log(`联接已存在且指向正确，跳过：${linkPath}`)
  } else {
    console.log(`联接已存在但指向别处，先删除再重建：${linkPath}`)
    rmSync(linkPath, { recursive: true, force: true })
    symlinkSync(bundleDir, linkPath, 'junction')
  }
} else {
  symlinkSync(bundleDir, linkPath, 'junction')
  console.log(`已建立联接：${linkPath}  →  ${bundleDir}`)
}

// 3) 改清单：dependencies + dsh.profile.bundles
manifest.dependencies ??= {}
manifest.dependencies[bundleName] = `file:${bundleDir.replaceAll('\\', '/')}`

manifest.dsh ??= {}
manifest.dsh.profile ??= {}
manifest.dsh.profile.bundles ??= []
if (!manifest.dsh.profile.bundles.includes(bundleName)) {
  // 追加到末尾：补丁分层是后者胜出，放最后我们这层才有话语权
  manifest.dsh.profile.bundles.push(bundleName)
  console.log(`已把 ${bundleName} 追加到 dsh.profile.bundles 末尾`)
} else {
  console.log(`${bundleName} 已经在 dsh.profile.bundles 里`)
}

try {
  writeFileSync(manifestPath, JSON.stringify(manifest, undefined, 2) + '\n', 'utf8')
  console.log(`已更新 profile 清单：${manifestPath}`)
} catch (error) {
  // 最常见的原因就是应用正在运行、持有写锁
  console.error(`写入 profile 清单失败：${error.message}`)
  console.error('')
  console.error('如果是 EPERM/EBUSY，说明 DeepSeek Harness 正在运行并持有这个文件的写锁。')
  console.error('请从**托盘**完全退出 DeepSeek Harness（关窗口不算），再重新运行本脚本。')
  process.exit(1)
}

console.log(`
安装完成：${bundleName}

接下来：
  1. 重启 DeepSeek Harness（托盘退出后重新打开）。
     ⚠️ 重启会终止你当前正在对话的那个会话。
  2. 新开一个会话，让模型调用 lab_report 工具；或者直接问它
     "你这一轮用了哪些工具、各调用了几次"。
  3. 在 设置 → 插件 里应该能看到 ${bundleName} 这一行。

想撤销安装：
  node install.mjs --uninstall${explicitProfileDir ? ` --profile-dir "${profileDir}"` : ` --profile ${profileName}`}${
    bundleDir === here ? '' : ` --bundle-dir "${bundleDir}"`
  }
  或者直接用原始备份覆盖回去：
  copy "${backupPath}" "${manifestPath}"
  再删除联接：rmdir /s /q "${linkPath}"
`)
