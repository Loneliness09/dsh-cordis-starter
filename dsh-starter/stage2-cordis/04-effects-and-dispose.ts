/**
 * 阶段 2-04：effect 与销毁 —— Cordis 的资源管理
 *
 * 运行：npm run s2:04
 *
 * 上一节我们看到：插件的插件体可能被执行多次（依赖来了又走）。
 * 于是产生一个硬性要求：
 *
 *   凡是在插件体里创建的东西，都必须能**成对地撤销**。
 *
 * Cordis 的答案就是 `ctx.effect()`：传入一个函数，它的返回值是"清理函数"。
 * 清理函数会在两件事之一发生时被调用：
 *   - 你手动调用 ctx.effect() 返回的那个 disposer
 *   - 拥有这个 ctx 的 fiber 被 dispose
 *
 * 而且 Cordis 内部的一切注册都是 effect：
 *   ctx.on(...)       → fiber.effect(...)
 *   ctx.provide(...)  → fiber.effect(...)
 *   ctx.plugin(...)   → fiber.effect(...)
 * 所以理解 effect 就等于理解了 Cordis 的资源模型。
 *
 * ⚠️ 本节每一小节都用**独立的 Context**，避免上一节的残留资源干扰观察。
 */

import { Context } from '@deepseek-ai/cordis'

// ---------------------------------------------------------------------------
// 1. 最小用法
// ---------------------------------------------------------------------------
//
// 签名（cordis/src/fiber.ts:415）：
//     effect(execute: () => Effect, label?: string): Disposable<Promise<void>>
//
// `execute` **立即同步执行**，它返回的东西被当作清理函数收起来。
// 能返回的形状有五种（见 fiber.ts:83 的 Effect 类型）：
//     () => void               单个清理函数
//     Promise<() => void>      异步产生的清理函数
//     Iterable<() => void>     一组清理函数（数组或同步生成器）
//     AsyncIterable<...>       异步产出的一组清理函数
//     undefined / null         不清理任何东西

console.log('[1] 最小用法')

const ctx1 = new Context()
const disposer = ctx1.effect(() => {
  console.log('    effect 体执行 —— 相当于"打开了一个资源"')
  return () => {
    console.log('    清理函数执行 —— 相当于"关闭那个资源"')
  }
}, '示例资源')

// ⚠️ 坑：`await ctx.effect(...)` **不会**触发清理！
//    effect() 返回的是一个**函数**，不是 Promise。
//    await 一个函数只会立刻返回它本身（函数不是 thenable），什么都不会发生。
await disposer // ← 这行等于什么都没做
console.log('    上面那行 await 没有触发清理 —— 因为 disposer 是函数，不是 Promise')

// 必须**调用**它：
await disposer()
console.log('    调用 disposer() 之后才真正清理')

// 清理是"只跑一次"的：重复调用是 no-op（fiber.ts:427 的 disposing 标志）
await disposer()
console.log('    第二次调用 disposer()：没有任何输出')

// ---------------------------------------------------------------------------
// 2. 一个 effect 里注册多个清理函数 —— **逆序**执行
// ---------------------------------------------------------------------------
//
// 通过 `yield`（同步生成器）或直接返回数组，一个 effect 可以注册多个清理函数。
// 它们按**注册顺序的逆序**执行 —— 像栈一样，后进先出。
// 实现在 fiber.ts:431：
//
//     for (const disposable of disposables.splice(0).reverse()) { ... }

console.log('\n[2] 一个 effect 内多个清理函数：逆序执行')

const ctx2 = new Context()
const multi = ctx2.effect(function* () {
  console.log('    注册资源 A')
  yield () => console.log('    清理 A')
  console.log('    注册资源 B')
  yield () => console.log('    清理 B')
  console.log('    注册资源 C')
  yield () => console.log('    清理 C')
}, 'A/B/C')

console.log('    --- 显式调用 disposer ---')
await multi()
console.log('    ↑ 注册顺序 A→B→C，清理顺序 C→B→A。这是"嵌套资源"的正确顺序。')
await ctx2.fiber.dispose()

// ---------------------------------------------------------------------------
// 3. 嵌套 effect：是个陷阱，取决于你有没有"交回"内层的 disposer
// ---------------------------------------------------------------------------
//
// 这里有个容易被误解的机制。看 effect() 内部的 collect（fiber.ts:448）：
//
//     collect: (dispose) => {
//       disposables.push(dispose)          // 放进**这个 effect 自己的**局部列表
//       this._disposables.delete(dispose)  // 同时从 **fiber 级**列表里摘掉
//     }
//
// 而 fiber 级的 `_disposables` 是每个 effect wrapper 创建时都会进去的地方。
// 于是：
//
//   (a) 在 effect 里嵌套创建 effect，但**不返回**内层的 disposer
//       → 内层留在 fiber 级列表里，和外层是**兄弟**关系
//       → 外层被单独清理时，内层**不会**跟着清理
//
//   (b) 把内层的 disposer **当成 effect 体的返回值交出去**
//       → 触发 collect，内层从 fiber 级挪进外层的局部列表
//       → 外层清理时内层跟着清理（这就是"被外层接管"）

console.log('\n[3a] 嵌套但不交回 disposer：两者是兄弟')

const ctx3a = new Context()
const outerA = ctx3a.effect(() => {
  console.log('    外层 effect 体')
  // 注意：内层是被"创建"了，但它的 disposer 没有被 return 出去
  ctx3a.effect(() => {
    console.log('        内层 effect 体')
    return () => console.log('        内层清理')
  }, 'inner')
  return () => console.log('    外层清理')
}, 'outer')

console.log('    --- 只清理外层，看内层会不会跟着走 ---')
await outerA()
console.log('    ↑ 内层没有清理 —— 它是 fiber 级的兄弟，不归外层管')

console.log('    --- 现在销毁整个 fiber ---')
await ctx3a.fiber.dispose()
console.log('    ↑ 内层这才被清理')

console.log('\n[3b] 把内层 disposer 交回外层：内层被接管')

const ctx3b = new Context()
const outerB = ctx3b.effect(() => {
  console.log('    外层 effect 体')
  // 关键区别：整个箭头函数体就是一个表达式，
  // 它的值（内层的 disposer）成了外层 effect 的返回值 → 触发 collect → 被接管
  return ctx3b.effect(() => {
    console.log('        内层 effect 体')
    return () => console.log('        内层清理（随外层一起）')
  }, 'inner')
}, 'outer')

console.log('    --- 只清理外层 ---')
await outerB()
console.log('    ↑ 这次内层跟着清理了')
await ctx3b.fiber.dispose()

// ---------------------------------------------------------------------------
// 4. ⚠️ 跨 effect 的清理顺序：是**并发**的，不要依赖顺序
// ---------------------------------------------------------------------------
//
// 这一点非常反直觉，只能靠读源码确认（fiber.ts:675）：
//
//     private async _unload() {
//       await Promise.all(this._disposables.clear().map(async (dispose) => { ... }))
//     }
//
// `Promise.all` —— 不同 effect 之间的清理是**同时发起**的，没有先后保证。
// 只有"单个 effect 内部的多个清理函数"才有逆序保证。
//
// 实践结论：
//   ✅ 可以依赖：同一个 effect 内 yield 出的清理函数逆序执行
//   ❌ 不要依赖：effect A 一定比 effect B 先清理
// 如果 A 的清理必须早于 B，就把它们放进**同一个** effect 里。

console.log('\n[4] 跨 effect 清理是并发的')

const ctx4 = new Context()
const trace: string[] = []
const makeEffect = (name: string, delayMs: number) =>
  ctx4.effect(() => {
    trace.push(`创建 ${name}`)
    return async () => {
      await new Promise((resolve) => setTimeout(resolve, delayMs))
      trace.push(`清理 ${name}`)
    }
  }, name)

makeEffect('第一个（清理耗时 30ms）', 30)
makeEffect('第二个（清理耗时 5ms）', 5)
makeEffect('第三个（清理耗时 15ms）', 15)

await ctx4.fiber.dispose()
for (const line of trace) console.log('      ', line)
console.log('    ↑ 创建按注册顺序；清理按耗时完成 —— 因为并发发起，谁也不等谁')

// ---------------------------------------------------------------------------
// 5. 诊断：fiber.getEffects()
// ---------------------------------------------------------------------------
//
// `getEffects()` 返回当前在册的 effect 元数据树（EffectMeta），
// 每个节点有 label 和 children。DSH 的运行时检查工具靠它展示插件状态。
//
// 注意两点：
//   ① 要对**还活着**的 fiber 调用
//   ② `ctx.fiber` 在任何 context 上都能拿到，所以插件里直接 `ctx.fiber.getEffects()`

console.log('\n[5] getEffects() 诊断')

const ctx5 = new Context()
let childEffects: string[] = []

await ctx5.plugin((ctx: Context) => {
  ctx.effect(() => () => {}, '内层资源 1')
  ctx.effect(() => () => {}, '内层资源 2')
  ctx.on('internal/plugin', () => {}, { global: true }) // 监听器本身也是一个 effect
  // 在插件体内部，ctx.fiber 就是这个插件自己的 fiber
  childEffects = ctx.fiber.getEffects().map((meta) => meta.label)
})

console.log('    子插件 fiber 上的 effect 标签：')
for (const label of childEffects) console.log('      -', label)
console.log('    ↑ 两个 ctx.effect 加上一个 ctx.on —— 监听器也是 effect，这就是证据')

await ctx5.fiber.dispose()

// ---------------------------------------------------------------------------
// 6. 硬性限制：不能往已经销毁的 fiber 上挂 effect
// ---------------------------------------------------------------------------

console.log('\n[6] 已销毁的 context 上创建 effect')

const ctx6 = new Context()
const doomed = await ctx6.plugin((ctx: Context) => {
  ctx.effect(() => () => {}, '存活期间的资源')
})
await doomed.dispose()
try {
  doomed.ctx.effect(() => () => {}, '太晚了')
  console.log('    ⚠️ 没有报错？不符合预期')
} catch (error) {
  if (error instanceof Error) console.log('    被拒绝：', error.message)
}

// ---------------------------------------------------------------------------
// 7. DSH 里那个"双重归属"的坑
// ---------------------------------------------------------------------------
//
// DSH 官方实践文档里的规则：
//
//   「在 agent.ctx 上做的注册有两个归属：插件和那个 agent。
//     即使插件卸载时 agent.ctx 还活着，你的插件也必须自己清理它。」
//
// 原因：`agent.ctx` 是一个**独立的 fiber**，不属于你的插件 fiber。
// 你在它上面注册的 effect 不会因为插件卸载而自动撤销。
//
// 官方推荐的写法：
//
//     ctx.effect(() => {
//       const disposer = agent.ctx.effect(() => () => { ... }, '我的注册')
//       return () => disposer()   // ← 收进自己的 effect，两边任一方销毁都能清干净
//     })
//
// 阶段 3 的插件里会实际用到这个模式。

// ---------------------------------------------------------------------------
// 8. 速查表
// ---------------------------------------------------------------------------
//
//   我要做的事                      写法
//   打开连接 / 定时器 / 订阅         ctx.effect(() => { ...; return () => {...} })
//   监听事件                        ctx.on(...)          （自动就是 effect）
//   提供服务                        super(ctx, 'name')   （自动就是 effect）
//   挂子插件                        ctx.plugin(...)      （自动就是 effect）
//   提前释放某个资源                 **调用** ctx.effect() 返回的 disposer
//   释放这个插件的全部资源          await fiber.dispose()
//   看当前有哪些资源                fiber.getEffects()

console.log('\n阶段 2-04 结束。下一步：npm run s2:05')
