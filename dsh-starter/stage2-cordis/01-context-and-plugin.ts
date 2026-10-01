/**
 * 阶段 2-01：Context 与 plugin —— Cordis 的最小模型
 *
 * 运行：npm run s2:01
 *
 * 本文件跑的是**真正的 Cordis 框架**（@deepseek-ai/cordis 4.0.4）编译产物。
 * 你看到的每一行输出都来自框架本身，不是模拟实现。
 *
 * 【一句话理解 Cordis】
 * "依赖注入容器 + 事件总线 + 生命周期管理器"三合一：
 *   - Context 既是容器（ctx.get / ctx.provide），也是事件总线（ctx.on / ctx.emit）
 *   - plugin 是被容器管理的代码单元
 *   - Fiber 是一次"插件实例"的生命周期句柄，管着这次实例创建的所有资源
 *
 * 【和 Java / Spring 的对照】
 *   Context       ≈ ApplicationContext
 *   Service       ≈ @Service 标注的 Bean（但注册是显式 `super(ctx, 'name')`）
 *   inject        ≈ @Autowired，但语义不同：不是"启动时注入"，而是
 *                   "依赖没就绪就根本不启动；依赖消失就卸载；依赖回来就重新启动"
 *   Fiber         ≈ Bean 的作用域 + DisposableBean，负责回收这个 Bean 建的一切
 *   ctx.on/emit   ≈ ApplicationEventPublisher
 *
 * 最关键的区别：Cordis 的依赖关系是**动态**的，插件体会被反复执行和撤销。
 * 这就是为什么 Cordis 插件的铁律是"凡是创建的东西都要注册成 effect"。
 */

import { Context } from '@deepseek-ai/cordis'

// ---------------------------------------------------------------------------
// 1. 创建根 Context
// ---------------------------------------------------------------------------
//
// `new Context()` 会装好四个内置服务：
//   ctx.reflect  —— 属性解析（Context 是个 Proxy，背后就是它）
//   ctx.registry —— 插件注册表，ctx.plugin() 就是它的方法
//   ctx.events   —— 事件总线，ctx.on / ctx.emit 是它的方法
//   ctx.logger   —— 日志服务
// 并且会给自己建一个 fiber（`ctx.fiber`）作为"根插件"的生命周期句柄。

const root = new Context()
console.log('[1] 根 Context 已创建')
console.log('    根 fiber：uid =', root.fiber.uid, '，name =', root.fiber.name, '，state =', root.fiber.state)

// FiberState 的数值定义（见 cordis/src/fiber.ts:147）：
//   0 PENDING   等待依赖就绪
//   1 LOADING   插件体正在执行
//   2 ACTIVE    已装载
//   3 FAILED    插件体或配置抛错了
//   4 DISPOSED  已彻底销毁，不可重启
//   5 UNLOADING 正在执行清理

// ---------------------------------------------------------------------------
// 2. 最简单的插件：一个函数
// ---------------------------------------------------------------------------
//
// 插件可以是三种形态之一，**不要混用**：
//   a) 函数            function (ctx, config) { ... }
//   b) 类              class { constructor(ctx, config) { ... } }
//   c) 带 apply 的对象  { apply(ctx, config) { ... }, inject: [...] }
//
// 无论哪种，插件体都会拿到一个**属于它自己的子 Context**，
// 而不是你传进去的那个 ctx。

let pluginCtx: Context | undefined

function helloPlugin(ctx: Context, config: { greeting: string }) {
  pluginCtx = ctx
  console.log(`[2] helloPlugin 插件体执行，greeting = ${config.greeting}`)
  console.log('    插件收到的 ctx 和 root 是同一个对象吗？', (ctx as unknown) === (root as unknown))
  console.log('    插件自己的 fiber：uid =', ctx.fiber.uid, '，name =', ctx.fiber.name, '，state =', ctx.fiber.state)
}

// ---------------------------------------------------------------------------
// 3. ⚠️ 关键机制：插件体不是同步执行的
// ---------------------------------------------------------------------------
//
// 看下面的输出顺序：`ctx.plugin(...)` 这一行**返回之后**，插件体才被执行。
//
// 为什么？读 cordis/src/fiber.ts:646 的 `_reload()`：
//
//     private async _reload() {
//       this.store = { ...this._store }
//       const oldEpoch = this._runner.epoch
//       await Promise.resolve()          // ← 让出到微任务队列
//       if (this._runner.epoch === oldEpoch) {
//         this.config = this._resolveConfig(this._config)
//         await this._execute(this._runner)   // ← 插件体在这里才真正跑
//       }
//       ...
//     }
//
// 那个 `await Promise.resolve()` 让框架有机会在插件体执行**之前**
// 插入"依赖检查""配置校验"等步骤，也让 `_setEpoch` 可以处理
// "插件还 PENDING 的时候就被要求卸载"这种情况。
//
// 实践结论：**永远 await 你的 ctx.plugin()**。
// 它返回的对象同时是 Fiber 和 PromiseLike，await 它 = 等装载完成。

console.log('[3] 调用 ctx.plugin() —— 注意接下来这一行会先于插件体打印')
const fiber = root.plugin(helloPlugin, { greeting: '你好' })

// 此刻插件体还没跑，fiber 处于 PENDING（0）或 LOADING（1）
console.log('[3] ctx.plugin() 已返回。fiber.state =', fiber.state, '（1=LOADING，插件体尚未执行完）')

// await 之后，插件体一定已经跑完，状态是 ACTIVE（2）
await fiber
console.log('[3] await 之后。fiber.state =', fiber.state, '（2=ACTIVE）')
console.log('[3] 插件体确实拿到了自己的子 context：', pluginCtx !== undefined)

// ---------------------------------------------------------------------------
// 4. 同一个插件可以装载多次，每次是独立的 Fiber
// ---------------------------------------------------------------------------
//
// Cordis 内部用插件的**入口函数**作为 key 找共享的 runtime 记录，
// 但每次 ctx.plugin() 都产生一个新的 Fiber，各自独立的生命周期。

const fiberA = await root.plugin(helloPlugin, { greeting: 'A' })
const fiberB = await root.plugin(helloPlugin, { greeting: 'B' })
console.log('[4] 同一插件挂了两份，uid 分别是', fiberA.uid, '和', fiberB.uid)

// 挂载多次也意味着：如果你在插件体里 print，会看到它被调用多次。
// 这不是 bug —— Cordis 的插件是"模板"，Fiber 才是"实例"。

// ---------------------------------------------------------------------------
// 5. 卸载：fiber.dispose()
// ---------------------------------------------------------------------------
//
// dispose 做三件事：
//   ① 把 uid 置为 null，标记为 DISPOSED（不可再重启）
//   ② 执行该 fiber 上注册的所有 effect 清理函数
//   ③ 从 registry 里摘掉这个插件（最后一个实例消失时）
//
// 注意 state 的流转：ACTIVE(2) → UNLOADING(5) → DISPOSED(4)。

console.log('[5] 卸载第一个实例。卸载前 state =', fiber.state)
await fiber.dispose()
console.log('[5] 卸载完成。state =', fiber.state, '（4=DISPOSED），uid =', fiber.uid)

// ---------------------------------------------------------------------------
// 6. 已销毁的 Context 会拒绝新的注册
// ---------------------------------------------------------------------------
//
// 框架在 registry.plugin() 的第一行就检查 `this.ctx.fiber.assertActive()`
// （见 cordis/src/registry.ts:320）。uid 为 null 就抛 CordisError。
//
// 这条检查是为了防止"僵尸插件"：一个已经死掉的 fiber 如果还能创建资源，
// 那些资源就永远没有归口，会泄漏。

try {
  // 注意：要在**已销毁的那个 fiber 自己的 ctx** 上注册才会被拒，
  // 在 root 上注册是合法的（root 还活着）。
  fiber.ctx.plugin(helloPlugin, { greeting: '太晚了' })
  console.log('[6] ⚠️ 没有报错？不符合预期')
} catch (error) {
  if (error instanceof Error) {
    console.log('[6] 在已销毁的 context 上注册插件被拒绝：', error.constructor.name, '-', error.message)
  }
}

// ---------------------------------------------------------------------------
// 7. 反直觉的一点：根 fiber 其实"销毁不掉"
// ---------------------------------------------------------------------------
//
// 读 cordis/src/fiber.ts:331：
//
//     } else {
//       this.uid = 0
//       this.state = FiberState.ACTIVE
//       ...
//       this.dispose = () => this.restart()   // ← 根 fiber 的 dispose 是 restart！
//     }
//
// 根 fiber 的 `dispose` 被实现成了 `restart()`：它把 epoch 重置再刷新，
// 但 uid 永远是 0，所以 `assertActive()` 永远通过。
// 换句话说，**根 Context 是永生的**，你没法把它关掉。
//
// 这在真实程序里无所谓（进程退出就没了），但你要知道：
// "让 DSH 重新加载配置"从来不是销毁根 fiber，而是销毁并重建**子插件**。

await root.fiber.dispose()
console.log('[7] 调用了 root.fiber.dispose()。state =', root.fiber.state, '，uid =', root.fiber.uid, '（仍然是 0 → 根永远活着）')

const afterRootDispose = await root.plugin(helloPlugin, { greeting: '根还活着，所以我能挂载' })
console.log('[7] 根 fiber 依旧可用，新插件 uid =', afterRootDispose.uid)

// ---------------------------------------------------------------------------
// 小结
// ---------------------------------------------------------------------------
//
// 记住四件事，后面三节都建立在这上面：
//   ① `ctx.plugin(P, config)` 返回 Fiber；await 它才知道装载完成
//   ② 插件体拿到的是**子 Context**，不是传入的那个
//   ③ 资源必须注册在 fiber 上（effect / on / provide），否则不会被回收
//   ④ Fiber 有状态机，PENDING 的插件随时可能因为依赖没到位而根本没跑

console.log('\n阶段 2-01 结束。下一步：npm run s2:02')
