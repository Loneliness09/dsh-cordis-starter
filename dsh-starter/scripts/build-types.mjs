/**
 * 从 Cordis / cosmokit 的 TypeScript 源码生成纯类型声明（.d.ts）。
 *
 * 为什么需要这一步？
 *   Cordis 的源码是为了「跑起来」写的，不是为了「被严格检查」写的：
 *   它用了 `const enum`、`namespace`、构造函数参数属性（这些都是不可擦除语法），
 *   也没有开 strict。
 *
 *   而我们希望你的代码跑在**完整严格模式**下，包括 `erasableSyntaxOnly`
 *   ——毕竟我们要用 `node --experimental-strip-types` 直接跑它。
 *
 *   所以我们把框架的类型"抽"成 .d.ts：抽取时用宽松配置（--noCheck 直接跳过检查），
 *   之后你的代码就只对着这些 .d.ts 做检查，框架内部的写法不再影响你。
 *
 * 这也解释了一个常见困惑："为什么我的项目里 @deepseek-ai/cordis 指向 .types 而不是 node_modules？"
 *   —— 因为 node_modules 里那份是**运行时**用的编译产物（lib/index.js，没有 .d.ts），
 *      而 .types 里这份是**类型检查**用的。运行时和类型走两条路，各司其职。
 *
 * 用法：npm run types:framework
 */
import { execFileSync } from 'node:child_process'
import { existsSync, rmSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const projectRoot = resolve(here, '..')

const tsc = join(projectRoot, 'toolchain', 'node_modules', 'typescript', 'bin', 'tsc')
const outDir = join(projectRoot, '.types')

if (!existsSync(tsc)) {
  console.error(`找不到 TypeScript：${tsc}`)
  console.error('请先在 toolchain/ 目录下执行 npm install。')
  process.exit(1)
}

// 每次全量重建，避免旧的声明文件残留在 .types 里造成误导。
rmSync(outDir, { recursive: true, force: true })

console.log('正在从框架源码生成类型声明…')
execFileSync(
  process.execPath,
  [tsc, '-p', join(here, 'tsconfig.framework-types.json'), '--outDir', outDir],
  { stdio: 'inherit', cwd: projectRoot },
)

console.log(`完成：${outDir}`)
console.log('现在可以运行 npm run check 了。')
