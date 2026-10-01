/**
 * 阶段 1-05：模块、`import type` 与声明合并
 *
 * 运行：npm run s1:05
 *
 * 这一节是"读懂 Cordis 源码"的钥匙。
 * Cordis 把 `ctx.myService` 和自定义事件"注入"到框架类型里，
 * 用的就是本节最后讲的**声明合并（declaration merging）**。
 */

// ---------------------------------------------------------------------------
// 1. ESM 模块：import / export
// ---------------------------------------------------------------------------
//
// JS 现在有两套模块系统：
//   CommonJS (CJS) —— require() / module.exports，Node 的老方案
//   ES Modules (ESM) —— import / export，浏览器和现代 Node 的方案
//
// Cordis 是 ESM-first（package.json 里有 "type": "module"），
// 所以你的插件也必须写 ESM。本项目的 package.json 也设了 "type": "module"。

import { TinyContext, type Context, type Events } from './_toy-context.ts'

//      ↑ 注意三点：
//      ① 相对导入**必须写扩展名**，而且在这个项目里写 `.ts`。
//         Python 的 import 和 Java 的 import 都不需要扩展名，这一点最反直觉。
//         Node 的 ESM 规范要求完整路径；`--experimental-strip-types` 允许 .ts。
//      ② `type` 关键字前缀表示"这一项只用于类型，运行时不要生成导入"。
//         这是 `verbatimModuleSyntax: true` 下的强制要求。
//      ③ 命名导入用花括号，和 Python 的 `from x import a, b` 很像。

// 只导入类型时，用整条 `import type` 更清晰：
import type { Context as Ctx } from './_toy-context.ts'

// 默认导出 vs 命名导出：
//   export default X        → 一个模块最多一个，导入时名字随便起（不推荐，不利于重构）
//   export const/function   → 可以有多个，导入必须名字一致（推荐）
// Cordis 插件两种都支持：`export function apply()` 或 `export default class X`。

// ---------------------------------------------------------------------------
// 2. 为什么必须区分"类型导入"和"值导入"
// ---------------------------------------------------------------------------
//
// 因为 Node 运行 .ts 时只是**把类型擦掉**，它不做类型分析。
// 如果写 `import { Context } from './x.ts'` 而 Context 只是个接口，
// 那么擦除类型后这一行会变成 `import { Context } from './x.ts'`——
// 运行时 x.ts 里根本没有 Context 这个值，于是报错。
//
// `import type` 让这行在输出里被**整行删除**，问题就没了。
//
// 记忆法：
//   接口 / 类型别名 / 只当类型用的类  → import type
//   函数 / 常量 / 真的会 new 的类      → 普通 import

const tiny = new TinyContext()

// ---------------------------------------------------------------------------
// 3. 声明合并：给已经存在的类型"追加字段"
// ---------------------------------------------------------------------------
//
// 这里是本节的重点。
//
// 问题：Cordis 的 `Context` 接口是在框架包里定义的。你写插件时想让
// `ctx.myService` 有类型，可是你**不能改框架源码**，怎么办？
//
// 答案：TypeScript 的 interface 支持"同名自动合并"。
// 你在自己的文件里再写一次 `interface Context { ... }`，
// 只要它在"同一个声明空间"里，两个声明就会合起来。
//
// 在 Cordis 里，标准写法是：
//
//     declare module '@deepseek-ai/cordis' {
//       interface Context {
//         myService: MyService
//       }
//       interface Events {
//         'my-plugin/ready'(name: string): void
//       }
//     }
//
// `declare module 'X'` 的意思是："接下来我写的这些声明，属于模块 X"。
// 于是你在本地"追加"的内容，就和框架里原本的 interface 合并成了一个。
//
// 下面用本地迷你框架演示完全一样的机制：
//
//   1) 先给自己模块里的 Context 加一个字段
//   2) 再给 Events 加一个新事件
//
// 注意：这两段必须先 import 那个模块（见文件顶部的 import），
// 否则 TS 会以为你在**新建**一个模块声明，而不是扩展现有的。

declare module './_toy-context.ts' {
  interface Context {
    /** 由本模块"注入"的新字段。框架本身完全不知道它存在。 */
    injected: number
  }

  interface Events {
    /** 由本模块"注入"的新事件。 */
    'demo/pong'(payload: { round: number }): void
  }
}

// 现在，任何拿到 Context 类型的地方都能看到 injected 字段了。
function readBase(ctx: Context): string {
  // ctx.injected 能通过类型检查，正是声明合并的功劳。
  return `${ctx.base}#${ctx.injected}`
}

// 同理，emit 新事件也通过了类型检查（你能想到的事件名会被自动补全）。
function firePong(ctx: TinyContext, round: number): void {
  ctx.emit('demo/pong', { round })
}

const typedCtx: Ctx = { base: 'tiny', injected: 7 }
console.log('[3] 声明合并后的 Context：', readBase(typedCtx))

const lifetime = new TinyContext()
const off = lifetime.on('demo/ping', ({ at }) => {
  console.log('[3] 收到 demo/ping，时间戳 =', at)
})
lifetime.on('demo/pong', ({ round }) => {
  console.log('[3] 收到 demo/pong，round =', round)
})
lifetime.emit('demo/ping', { at: Date.now() })
firePong(lifetime, 1)
off() // 取消订阅：调用 on 返回的那个函数即可
lifetime.emit('demo/ping', { at: Date.now() }) // 已经没有监听器了，不会有输出
console.log('[3] 取消订阅后再次 emit，没有输出 → 证明 off() 生效')

// 对照真实 Cordis 源码，同样的手法出现在：
//   O:\DSH\Test\reference\dsh-packages\cordis\src\registry.ts
//     declare module './context.ts' { export interface Context { plugin(...); inject(...) } }
//   O:\DSH\Test\reference\dsh-packages\cordis\src\events.ts
//     declare module './context.ts' { export interface Context { on(...); emit(...) } }
// 读这两处，你会看到一模一样的模式——只是它们扩的是框架自己的 Context。

// ---------------------------------------------------------------------------
// 4. `declare global`：扩展全局对象
// ---------------------------------------------------------------------------
//
// 有时你要往全局命名空间里加东西（比如给 globalThis 加一个临时字段）。
// 语法是 `declare global { ... }`，且必须写在模块文件里（有 import/export 的文件）。

declare global {
  // 注意：这里必须用 `var`，不能用 `interface GlobalThis`。
  // 在 `declare global` 里声明 `var` 才是往全局对象上"加一个属性"的标准写法，
  // 这样 `globalThis.__dshStarterLoadedAt` 才有类型。
  // （`var` 在这里只是类型声明，运行时不会产生任何代码。）
  var __dshStarterLoadedAt: number | undefined
}

globalThis.__dshStarterLoadedAt = Date.now()
console.log('[4] 全局扩展：', globalThis.__dshStarterLoadedAt)

// ---------------------------------------------------------------------------
// 5. 不可擦除语法清单（本项目必须避开）
// ---------------------------------------------------------------------------
//
// 我们靠 `node --experimental-strip-types` 直接运行 .ts。
// 它只做"文本擦除"，不做代码生成，所以下列语法**不能用**：
//
//   ❌ enum Direction { Up, Down }
//        要枚举就用对象 + 字面量联合：
//        const Direction = { Up: 'up', Down: 'down' } as const
//        type Direction = (typeof Direction)[keyof typeof Direction]
//
//   ❌ namespace Foo { export const x = 1 }   （带运行时值的 namespace）
//
//   ❌ class A { constructor(private x: number) {} }   （参数属性）
//
//   ❌ import x = require('y')
//
//   ✅ 可以放心用：interface、type、泛型、类型标注、类型断言 as、
//      satisfies、抽象类、访问修饰符、declare、函数重载签名。
//
// tsconfig.json 里的 `"erasableSyntaxOnly": true` 会让 tsc 主动报错拦住这些，
// 所以跑 `npm run check` 就能提前发现问题，不用等到运行时报语法错误。

console.log('\n阶段 1-05 结束 —— 阶段 1（TypeScript）全部完成。')
console.log('接下来进入阶段 2（Cordis 框架）：npm run s2:01')
