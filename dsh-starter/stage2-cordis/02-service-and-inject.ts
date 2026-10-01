/**
 * 阶段 2-02：Service 与 inject —— Cordis 的依赖注入
 *
 * 运行：npm run s2:02
 *
 * 这一节是整个 Cordis 里最需要理解的部分。它和 Spring 的 @Autowired
 * 表面相似，但语义完全不同：
 *
 *   Spring：容器启动时把依赖注入进来。依赖没了？应用根本起不来。
 *   Cordis：依赖在就装载，依赖没了就**卸载**，依赖回来就**重新装载**。
 *
 * 也就是说，一个 Cordis 插件的插件体可能被执行 0 次、1 次或多次。
 * 这是为什么它必须"可重入"——也是为什么必须用 ctx.effect 管资源。
 */

import { Context, Service } from '@deepseek-ai/cordis'

// ---------------------------------------------------------------------------
// 1. 声明式类型增强：让 `ctx.counter` 有类型
// ---------------------------------------------------------------------------
//
// Cordis 的 Context 是个 Proxy，运行时 `ctx.counter` 能拿到服务实例。
// 但 TypeScript 不知道这件事，所以要用**声明合并**告诉它。
//
// 这是 Cordis 插件作者必写的一段"样板代码"，每个提供服务的插件都要写。
// （回忆阶段 1-05 讲的 declare module 机制。）

declare module '@deepseek-ai/cordis' {
  interface Context {
    /** 我们自己的计数器服务。名字必须和 super(ctx, '...') 里的字符串一致。 */
    counter: Counter
  }
}

// ---------------------------------------------------------------------------
// 2. 定义一个 Service
// ---------------------------------------------------------------------------
//
// Service 是个抽象基类。子类的构造函数第一件事就是调用
// `super(ctx, name)`，这一步会**立刻把自己注册到 ctx 上**。
//
// 和 Java 的 Bean 最大的不同：
//   - 注册不需要注解扫描，不需要配置文件，`super()` 那一刻就注册完成
//   - 注册是绑定在 fiber 上的，fiber 销毁 → 服务自动注销
//   - 服务的"名字"是个普通字符串，不是类名

class Counter extends Service {
  value = 0

  constructor(ctx: Context) {
    //               ↑ 这里必须显式接收 ctx
    super(ctx, 'counter')
    //     ↑ 注册为 ctx.counter
    console.log('    [Counter] 构造函数执行 —— 服务已注册为 ctx.counter')
  }

  next(): number {
    return ++this.value
  }

  get current(): number {
    return this.value
  }
}

// 注意：Service 的构造函数是**同步**的（JS 不允许 async constructor）。
// 需要异步初始化时，通常做成惰性的 getter / 首次调用时初始化，
// 或者在外层再挂一个负责异步准备的插件。

// ---------------------------------------------------------------------------
// 3. 消费方：用 inject 声明依赖
// ---------------------------------------------------------------------------
//
// `inject` 可以写在三种形态的插件上（函数加属性、类的静态字段、对象的属性）。
// 数组形式 = "我需要这些服务，不需要额外配置"。
// 对象形式 = "我需要这些服务，并且要传入 intercept 配置"（稍后讲）。

let consumerRuns = 0

function consumerPlugin(ctx: Context) {
  consumerRuns++
  console.log(`    [consumer] 第 ${consumerRuns} 次执行插件体。ctx.counter.current = ${ctx.counter.current}`)

  // 关键：在插件体里注册 effect，这样依赖消失时这个 effect 会被撤销。
  // 下一节（2-04）会详细讲 effect，这里先看它"被自动撤销"的效果。
  ctx.effect(() => {
    console.log('    [consumer] 注册了一个 effect（模拟订阅 / 定时器 / 打开的文件）')
    return () => {
      console.log('    [consumer] effect 清理函数被调用')
    }
  }, 'consumer 的示例 effect')
}

// 给函数插件挂上 inject。用 Object.assign 是 Cordis 官方 README 的写法。
const consumer = Object.assign(consumerPlugin, {
  inject: ['counter'],
})

// ---------------------------------------------------------------------------
// 4. 顺序无关：先挂消费方，再提供服务
// ---------------------------------------------------------------------------
//
// 这是 Cordis 和大多数 DI 框架最不一样的地方：
// **消费方可以比提供方先注册。** 它只是先待在 PENDING 状态，什么都不做。

console.log('[4] 先挂消费方（此时还没有 counter 服务）')

const root = new Context()
const consumerFiber = root.plugin(consumer)

console.log('    消费方 fiber 的 state =', consumerFiber.state, '（0=PENDING：依赖没到，插件体一次都没跑）')
console.log('    consumerRuns =', consumerRuns, '（确实是 0）')

// 现在提供 Counter 服务
console.log('[4] 现在挂 Counter（提供服务）')
const counterFiber = await root.plugin(Counter)
await consumerFiber

console.log('    消费方 fiber 的 state =', consumerFiber.state, '（2=ACTIVE），consumerRuns =', consumerRuns)

// 服务实例可以直接从 ctx 上读，也可以从任何子 context 上读
console.log('[4] 直接用服务：', root.counter.next(), root.counter.next(), '当前值 =', root.counter.current)

// ---------------------------------------------------------------------------
// 5. ⭐ 依赖消失 → 消费方被自动卸载
// ---------------------------------------------------------------------------
//
// 这是 Cordis 的核心机制，也是最容易让人困惑的地方。
//
// 当你销毁提供服务的那份 fiber 时，服务从 ctx 上消失。
// Cordis 会**立刻卸载所有依赖它的插件**：执行它们的 effect 清理函数，
// 让它们回到 PENDING 状态。

console.log('[5] 销毁 Counter 的 fiber —— 观察消费方发生了什么')
await counterFiber.dispose()

console.log('    消费方 fiber 的 state =', consumerFiber.state, '（0=PENDING：因为依赖没了）')
console.log('    consumerRuns 仍然是', consumerRuns, '（插件体没有被再次执行，只是被卸载了）')

// ---------------------------------------------------------------------------
// 6. ⭐ 依赖回来 → 消费方被自动重新装载
// ---------------------------------------------------------------------------
//
// 这就是"插件体可能执行多次"的来源。
// 所以在插件体里创建的每一件东西，都必须通过 ctx.effect / ctx.on /
// ctx.provide 注册，否则第二次执行时会重复创建、旧的那份永远泄漏。

console.log('[6] 重新挂 Counter —— 消费方的插件体会再跑一遍')
await root.plugin(Counter)
await consumerFiber

console.log('    消费方 fiber 的 state =', consumerFiber.state, '，consumerRuns =', consumerRuns, '（+1 了）')

// ---------------------------------------------------------------------------
// 7. ctx.inject() 简写
// ---------------------------------------------------------------------------
//
// `ctx.inject(deps, callback)` 等价于 `ctx.plugin({ inject: deps, apply: callback })`。
// 写一次性逻辑时更顺手，不必专门定义一个具名插件。

const stopInject = await root.inject(['counter'], (ctx) => {
  console.log('    [inject 简写] 依赖就绪，执行。current =', ctx.counter.current)
  return () => console.log('    [inject 简写] 清理')
})

await stopInject.dispose()

// ---------------------------------------------------------------------------
// 8. 不写 inject 会怎样？
// ---------------------------------------------------------------------------
//
// 如果你直接 `ctx.counter` 而服务不存在，Proxy 会返回 undefined，
// 你在 undefined 上调用方法就会抛 TypeError。
// `inject` 的价值就是让框架**代替你做这个判断**，并且提供自动重试。
//
// 也提供了几个底层方法，用于动态场景：
//   ctx.get('counter')           读服务实例，没有则 undefined（不会抛）
//   ctx.provide('name', value)   动态提供/注销服务
//   ctx.registry.delete(Plugin)  按插件卸载（销毁它的所有 fiber）
//   ctx.set('name', value)       直接写一个服务槽位

console.log('[8] 底层 API：')
console.log("    ctx.get('counter') 有值吗？", root.get('counter') !== undefined)
console.log("    ctx.get('不存在的服务') =", root.get('不存在的服务'))

// ---------------------------------------------------------------------------
// 9. ⚠️ 一个真实的坑：inject 里写了永远不存在的服务
// ---------------------------------------------------------------------------
//
// 那个插件的 fiber 会永远停在 PENDING，插件体一次都不跑，**而且不会报错**。
// 在 DSH 里这表现为"我明明装了插件，但它什么都不做"。
//
// 官方推荐的防御写法是把可选依赖也放进 inject（插件就自然不激活），
// 而不是在插件体里写 `if (!ctx.xxx) return`。

const neverFiber = root.plugin(Object.assign(() => {
  console.log('    这行永远不会打印')
}, { inject: ['一个永远不存在的服务'] }))

console.log('[9] 依赖永不满足的插件，state =', neverFiber.state, '（0=PENDING，且不会报错）')
console.log('    这就是 DSH 里"插件装了但没反应"最常见的原因：依赖名写错，或提供它的插件被 disabled。')

// 收尾
await neverFiber.dispose()
await root.fiber.dispose()

console.log('\n阶段 2-02 结束。下一步：npm run s2:03')
