/**
 * 让 `import { Context } from '@deepseek-ai/cordis'` 这类写法能真正解析到磁盘上的包。
 *
 * 背景：DSH 的官方包并不在磁盘上，它们打包在
 *   resources/app.asar/dsh/node_modules/@deepseek-ai/
 * 里（asar 是 Electron 的归档格式，Node 直接 import 不了）。
 * 我们已经在 `reference/dsh-packages/` 里把它们解出来了，这里用 Windows
 * 目录联接（junction，等价于一个不需要管理员权限的目录符号链接）挂进 node_modules。
 *
 * junction 不复制文件：它只是让两个路径指向同一份数据，所以几乎不占空间。
 *
 * ────────────────────────────────────────────────────────────────────────────
 * ⚠️ 为什么要挂**两个地方**（这一条很容易踩，解释一下）
 * ────────────────────────────────────────────────────────────────────────────
 *
 * Node 在解析一个模块的依赖时，会先把该模块解析成**真实路径**（realpath），
 * 然后从真实路径所在目录开始向上逐级查找 node_modules。junction 也是链接，
 * 所以也会被解析成真实路径。
 *
 * 于是就有了这个问题：
 *
 *   我们的代码             dsh-starter/stage2-cordis/01-*.ts
 *     import '@deepseek-ai/cordis'
 *       → 从 dsh-starter/stage2-cordis/ 向上找
 *       → 命中 dsh-starter/node_modules/@deepseek-ai/cordis     ✓
 *       → 但它是个 junction，真实路径是
 *         reference/dsh-packages/cordis/lib/index.js
 *
 *   cordis 自己的代码      reference/dsh-packages/cordis/lib/index.js
 *     import '@deepseek-ai/cosmokit'      ← 注意这里！
 *       → 从**真实路径** reference/dsh-packages/cordis/lib/ 向上找
 *       → reference/dsh-packages/cordis/lib/node_modules       ✗
 *         reference/dsh-packages/cordis/node_modules           ✗
 *         reference/dsh-packages/node_modules                  ✗（除非我们建了它）
 *         reference/node_modules                               ✗
 *         O:\DSH\Test\node_modules                             ✗
 *       → 报 ERR_MODULE_NOT_FOUND: Cannot find package
 *         '@deepseek-ai/cosmokit' imported from .../cordis/lib/index.js
 *
 * 这个报错很有迷惑性：明明 cosmokit 就在旁边，为什么说找不到？
 * 因为它不是从"你看见的那个路径"开始找的，而是从**链接解开之后的真实路径**开始找的。
 *
 * 两种解法：
 *   a) 运行时加 `--preserve-symlinks`（让 Node 不去解链接）
 *   b) **在参考树里也挂一套 junction**，让真实路径的向上查找也能命中
 *
 * 我们选 (b)：这样 `node stage2-cordis/01-xxx.ts` 直接跑就行，
 * 不需要用户记任何特殊参数。（这也是 npm 安装时的自然状态 ——
 * npm 把包装成**真实目录**，所以同级依赖互相 import 天然能找到。）
 *
 * 附带一个 Node 的坑：**它的两套 API 对 Windows junction 的判定是互相矛盾的**。
 *
 *   lstatSync(junction)                      → isSymbolicLink()=false, isDirectory()=true
 *   readdirSync(dir, { withFileTypes: true }) → Dirent.isSymbolicLink()=true,  isDirectory()=false
 *   readlinkSync(junction)                   → 抛 EINVAL
 *
 * 同一个东西，一个说它是"普通目录"，另一个说它是"符号链接"。所以任何
 * "用 isSymbolicLink() 判断这是不是一个链接"的写法，都会在其中一套 API 下失效。
 *
 * 因此本脚本**不依赖任何一种判定**：
 *   - 判断"链接是否已经正确"用语义判据（解开后能读到同名包）
 *   - 删除时只用 `rmdirSync`（Windows 的 RemoveDirectory 作用于链接本身），
 *     避免 `rmSync(recursive)` 万一跟进 junction 把源包删掉
 * 详见下面的注释。
 *
 * 用法：npm run link
 */
import {
  existsSync, mkdirSync, readFileSync, readdirSync, rmdirSync, rmSync, symlinkSync,
} from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { ASAR_NAME, repoRootFrom, resolveReferenceDir } from './lib/reference-dir.mjs'

const here = dirname(fileURLToPath(import.meta.url))
const projectRoot = resolve(here, '..')
const repoRoot = repoRootFrom(here)

/** 解包出来的 DSH/Cordis 包所在目录（reference/ 可能在仓库内或作为兄弟目录）。 */
const referenceDir = join(resolveReferenceDir(repoRoot), ASAR_NAME)

/**
 * 要挂的包 = reference 里的全部 @deepseek-ai 包。
 *
 * 为什么全挂而不是只挂 cordis/cosmokit/schemastery？
 *   - 你可以随手 import 任何一个 DSH 包来做实验（比如 `dsh-tools`、`dsh-scope`）
 *   - 这些包之间互相 import，少挂一个就会在运行时报 ERR_MODULE_NOT_FOUND
 *   junction 不占空间，全挂最省心。
 */
function discoverPackages() {
  return readdirSync(referenceDir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .filter((name) => existsSync(join(referenceDir, name, 'package.json')))
    .sort()
}

/** 读一个目录里 package.json 的 name 字段。 */
function packageNameAt(dir) {
  try {
    return JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')).name
  } catch {
    return undefined
  }
}

/**
 * 判断这个链接是不是已经指向我们要的包。
 *
 * ⚠️ 为什么不能简单用 `lstatSync(link).isSymbolicLink()`？
 *    因为 **Node 的两套 API 对 Windows junction 的判定是矛盾的**（实测）：
 *      lstatSync(junction).isSymbolicLink()      → false（它说这是个目录）
 *      readdirSync(...).isSymbolicLink()          → true （它说这是个链接）
 *      readlinkSync(junction)                     → 抛 EINVAL
 *    所以"用 isSymbolicLink 判断这是不是链接"一定会在一套 API 下失效。
 *
 *    改用**语义判断**：解开之后能读到同名包，就认为链接是对的。
 *    这个判据无论它是 junction、符号链接还是真实目录都成立，
 *    而且比路径字符串比较更抗折腾。
 */
function linkIsCorrect(link, name) {
  if (!existsSync(link)) return false
  return packageNameAt(link) === `@deepseek-ai/${name}`
}

/**
 * 删掉一个链接 —— **只删链接本身，绝不递归进目标**。
 *
 * ⚠️ 这是个真实的安全问题：因为 Node 把 junction 看成普通目录，
 *    如果直接 `rmSync(link, { recursive: true })`，一旦递归跟进了 junction，
 *    就会把 `reference/dsh-packages/` 里的**源包**删掉。
 *
 *    安全做法是先试 `rmdirSync`：Windows 的 RemoveDirectory 对 junction
 *    作用于链接本身，不会跟进目标（我们实测确认过）。
 *    只有它因为"目录非空"失败时，才说明这里是个真实目录（比如 npm 装的），
 *    那时候递归删除才是对的。
 */
function removeLink(link) {
  try {
    rmdirSync(link)
    return
  } catch (error) {
    if (error.code !== 'ENOTEMPTY' && error.code !== 'EEXIST' && error.code !== 'EPERM') throw error
  }
  // 走到这里说明是个真实的非空目录
  rmSync(link, { recursive: true, force: true })
}

/**
 * 在 `scopeDir` 下为每个包建一个 junction（已存在且指向正确就跳过）。
 *
 * @returns {{ created: number, kept: number }}
 */
function linkInto(scopeDir, packages) {
  mkdirSync(scopeDir, { recursive: true })
  let created = 0
  let kept = 0

  for (const name of packages) {
    const target = join(referenceDir, name)
    const link = join(scopeDir, name)

    if (linkIsCorrect(link, name)) {
      kept++
      continue
    }
    if (existsSync(link)) removeLink(link)

    // 'junction' 在 Windows 上不需要管理员权限，且只能指向目录 —— 正合适
    symlinkSync(target, link, 'junction')
    created++
  }

  return { created, kept }
}

function main() {
  if (!existsSync(referenceDir)) {
    console.error(`找不到解包目录：${referenceDir}`)
    console.error('请先运行：npm run extract-source')
    process.exitCode = 1
    return
  }

  const packages = discoverPackages()
  if (packages.length === 0) {
    console.error(`${referenceDir} 里没有找到任何包。`)
    console.error('请先运行：npm run extract-source')
    process.exitCode = 1
    return
  }

  console.log(`发现 ${packages.length} 个包，开始建链接…\n`)

  // ① 我们自己代码的 import 用这一套
  const own = linkInto(join(projectRoot, 'node_modules', '@deepseek-ai'), packages)
  console.log(`① ${join(projectRoot, 'node_modules', '@deepseek-ai')}`)
  console.log(`   新建 ${own.created} 个，已存在 ${own.kept} 个`)

  // ② 包与包之间互相 import 用这一套（原因见文件顶部注释）
  const theirs = linkInto(join(referenceDir, 'node_modules', '@deepseek-ai'), packages)
  console.log(`\n② ${join(referenceDir, 'node_modules', '@deepseek-ai')}`)
  console.log(`   新建 ${theirs.created} 个，已存在 ${theirs.kept} 个`)
  console.log('   （这一套是为了让链接解开后的真实路径也能找到同级依赖）')

  console.log('\n完成。可以开始跑了：npm run s1:01')
}

main()
