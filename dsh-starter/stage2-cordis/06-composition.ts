/**
 * 阶段 2-06：组合 —— 把前面五节拼成一个小应用
 *
 * 运行：npm run s2:06
 *
 * 这个文件不再引入新概念，而是把 Cordis 的四个部件串起来用一遍：
 *
 *   Service      → 一个"购物车"服务
 *   Service.check→ 服务的**可用性谓词**：满足之前，依赖方不装载
 *   inject       → 一个"报表"插件，依赖购物车
 *   事件         → 购物车发事件，报表插件监听
 *   effect       → 两者的资源都在卸载时被清掉
 *
 * 重点看两件事，它们最能体现 Cordis 的性格：
 *
 *   ① 「框架不轮询」：check() 的结果变了，**必须有人显式通知**，
 *      否则依赖方会永远停在 PENDING。这是新手最容易卡住的地方。
 *   ② 卸载顺序：提供者自己的 effect 先按逆序清理，然后才轮到依赖方。
 */

import { Context, Service } from '@deepseek-ai/cordis'

// ---------------------------------------------------------------------------
// 1. 类型声明：服务和事件都要在这里"注入"类型
// ---------------------------------------------------------------------------

declare module '@deepseek-ai/cordis' {
  interface Context {
    cart: Cart
  }
  interface Events {
    'cart/add'(item: string): void
  }
}

// ---------------------------------------------------------------------------
// 2. 购物车服务
// ---------------------------------------------------------------------------

class Cart extends Service {
  /** 车里的东西。故意用 public：演示"服务可以对外暴露状态"。 */
  items: string[] = []

  /**
   * 服务是否"可用"。
   *
   * 这个字段配合下面的 `[Service.check]()` 使用：
   * 谓词返回 false 时，对依赖方来说这个服务**等于不存在** ——
   * 它们的 fiber 会停在 PENDING，插件体一次都不执行。
   */
  open = false

  constructor(ctx: Context) {
    super(ctx, 'cart')
    console.log('    [cart] 服务已 provide（此刻 open=false，依赖方还不能装载）')

    // 监听自己发的事件。注意 ctx.on 是 effect，会随本 fiber 回收。
    ctx.on('cart/add', (item) => {
      this.items.push(item)
      console.log(`    [cart] 收到 cart/add → 加入「${item}」，车里共 ${this.items.length} 件`)
    })

    // 这个 effect 是"插件自己的资源"的示例。它的清理时机见下面的输出。
    // 注意阶段 2-04 的结论：**单个 effect 内部**的多个清理函数是逆序执行的，
    // 但**不同 effect 之间**是并发发起的，不要依赖它们的先后。
    // 这里能可靠观察到的只有一件事：提供者的清理发生在依赖者之前。
    ctx.effect(() => {
      console.log('    [cart] 资源 setup')
      return () => console.log('    [cart] 资源 cleanup')
    }, 'cart-resource')
  }

  total(): number {
    return this.items.length
  }

  /**
   * 可用性谓词。
   *
   * 框架在三个时机调用它：
   *   ① 某个 fiber 刚启动时检查自己的依赖
   *   ② 有服务被 provide / unprovide 时（通过 notify）
   *   ③ 提供者 fiber 跨越 ACTIVE 边界时
   *
   * ⚠️ 框架**不轮询**。所以如果你在运行时改了 `open`，
   *    必须自己调用 `ctx.reflect.notify(['cart'])` 让框架重新评估。
   */
  [Service.check](): boolean {
    return this.open
  }
}

// ---------------------------------------------------------------------------
// 3. 消费方：一个依赖购物车的报表插件
// ---------------------------------------------------------------------------

const reporter = Object.assign(
  (ctx: Context) => {
    console.log(`    [reporter] 插件体执行（说明依赖已就绪），当前车里 ${ctx.cart.total()} 件`)

    ctx.on('cart/add', (item) => {
      console.log(`    [reporter] 看到「${item}」，现在共 ${ctx.cart.total()} 件`)
    })

    // 返回清理函数也可以，和 ctx.effect 等价。
    // 这里用 ctx.effect 是为了带 label，方便 getEffects() 诊断。
    ctx.effect(() => {
      console.log('    [reporter] effect setup')
      return () => console.log('    [reporter] effect cleanup')
    }, 'reporter-resource')
  },
  { inject: ['cart'] },
)

// ---------------------------------------------------------------------------
// 4. 组装
// ---------------------------------------------------------------------------

const root = new Context()
root.logger.exporter({
  export(message) {
    console.log(`    <日志 ${message.name}> ${message.level}: ${message.args.join(' ')}`)
  },
})

console.log('[1] 挂 Cart（提供服务，但 check() === false）')
const cartFiber = root.plugin(Cart)
await cartFiber

// root 是根 context，读服务不受 inject 限制（见阶段 2-02 的规则说明）
const cart = root.get('cart') as Cart | undefined
console.log(`    root.get('cart') 拿到实例了吗？ ${cart !== undefined}`)
console.log(`    它的 check() 现在返回： ${cart?.[Service.check]()}`)

console.log('\n[2] 挂 reporter（此时依赖"不可用"）')
const reporterFiber = root.plugin(reporter)
// ⚠️ 这里绝对**不能** await reporterFiber！
//    只要 open 一直是 false，这个 await 永远不会 settle —— 不报错，就是不返回。
//    阶段 2-02 讲过这个坑，这里是它的真实形态。
console.log(`    reporter 的 state = ${reporterFiber.state}（0=PENDING）`)

console.log('\n[3] 把 cart 变成可用')
if (cart) cart.open = true
console.log('    改完 open 之后，reporter 还是 PENDING —— 因为框架不轮询')
console.log(`    reporter 的 state = ${reporterFiber.state}`)

console.log('    显式通知框架重新评估：')
root.reflect.notify(['cart'])
await reporterFiber
console.log(`    reporter 现在 state = ${reporterFiber.state}（2=ACTIVE），uid = ${reporterFiber.uid}`)

console.log('\n[4] 发事件，两个插件都收到（按注册顺序）')
root.emit('cart/add', '苹果')
root.emit('cart/add', '香蕉')

console.log('\n[5] 卸载 Cart —— 观察清理顺序')
await cartFiber.dispose()
console.log(`    reporter 的 state = ${reporterFiber.state}（0=PENDING：依赖没了，但它没报错）`)
console.log('    ↑ 注意它的 effect cleanup 在上面被调用过 —— 依赖消失时它被卸载了')

console.log('\n[6] 依赖回来 → reporter 的插件体会**再执行一遍**')
const cartFiber2 = root.plugin(Cart)
await cartFiber2
console.log(`    新 Cart 已挂上，reporter 的 state = ${reporterFiber.state}（0=PENDING）`)
console.log('    为什么还是 PENDING？因为新实例的 open 又是 false，check() 依然不通过。')

const cart2 = root.get('cart') as Cart | undefined
if (cart2) cart2.open = true
console.log('    把新实例的 open 设为 true，再显式通知：')
root.reflect.notify(['cart'])
await reporterFiber
console.log(`    reporter 现在 state = ${reporterFiber.state}，uid 仍然是 ${reporterFiber.uid}（还是同一个 fiber）`)
console.log('    ↑ 但插件体又跑了一次 —— 所以插件的所有资源都必须能成对撤销')

// ---------------------------------------------------------------------------
// 5. fiber.dispose() vs ctx.registry.delete(plugin)
// ---------------------------------------------------------------------------

console.log('\n[7] 两种"卸载"的区别')

function worker(ctx: Context) {
  console.log(`    [worker#${ctx.fiber.uid}] 启动`)
  ctx.effect(() => () => console.log('    [worker] 停止'), 'worker')
}

const w1 = root.plugin(worker)
const w2 = root.plugin(worker)
await w1
await w2
console.log(`    同一个插件挂了两份：uid = ${w1.uid} 和 ${w2.uid}`)

await w1.dispose()
console.log(`    只 dispose(w1) 之后：w1.uid = ${w1.uid}（已销毁），w2.uid = ${w2.uid}（还活着）`)

// registry.delete(plugin) 按**插件**卸载，把它所有的 fiber 都销毁。
// 注意它内部调 dispose() 但**不 await**，所以要自己等。
root.registry.delete(worker)
await w1.await()
await w2.await()
console.log(`    registry.delete(worker) 之后：w2.uid = ${w2.uid}（两份都没了）`)

// ---------------------------------------------------------------------------
// 6. Cordis 全貌：一张图收尾
// ---------------------------------------------------------------------------
//
//   ┌──────────────────────────────────────────────────────────────┐
//   │  Context（Proxy）                                            │
//   │   ├─ 读 ctx.x       → 沿 fiber 链查 store（只认 inject）      │
//   │   ├─ 读 ctx.logger  → 内置服务，任何 context 都能读           │
//   │   ├─ ctx.plugin(P)  → 建一个 Fiber，返回它                    │
//   │   ├─ ctx.on(e, fn)  → 注册监听器（就是一个 effect）           │
//   │   └─ ctx.provide()  → 注册服务（也是一个 effect）             │
//   └──────────────────────────────────────────────────────────────┘
//                    │ 每个插件实例一个
//                    ▼
//   ┌──────────────────────────────────────────────────────────────┐
//   │  Fiber                                                       │
//   │   ├─ state:  PENDING → LOADING → ACTIVE → UNLOADING → DISPOSED│
//   │   ├─ inject: 依赖清单                                        │
//   │   ├─ store:  依赖的当前实现快照（由 inject 决定装什么）        │
//   │   ├─ epoch:  "":uid:uid  形式的依赖版本向量（决定要不要重跑）   │
//   │   └─ _disposables: 这个 fiber 上所有 effect 的清理函数         │
//   └──────────────────────────────────────────────────────────────┘
//
// 三句话总结：
//   ① 一切注册都是 effect，effect 归属于创建它的 fiber。
//   ② 依赖是可变的：服务消失插件就卸载，服务回来插件就重跑。
//   ③ 所以插件体必须是"可重入的纯 setup 代码"，状态要么放服务里、
//      要么放 effect 里，绝不能靠"我只执行一次"这个假设。

await root.fiber.dispose()

console.log('\n阶段 2-06 结束 —— 阶段 2（Cordis）全部完成。')
console.log('接下来进入阶段 3（真实 DSH 插件）：npm run s3:smoke')
