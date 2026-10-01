/**
 * 阶段 2-03：事件系统 —— 五种分发模式
 *
 * 运行：npm run s2:03
 *
 * Cordis 的事件总线不是"发个通知就完了"，它给了五种**分发语义**。
 * 这一节把这五种并排列出来对照。DSH 的几乎所有扩展点都是这五种之一：
 *
 *   emit       —— 只通知，不等你                    （如 session/event）
 *   parallel   —— 并发等待所有监听器                （如 profile/ready）
 *   bail       —— 同步找第一个"接管者"               （如 internal/config）
 *   serial     —— 异步找第一个"接管者"
 *   waterfall  —— 责任链，你决定要不要放行            （如 tools/pre-execute、agent/request）
 *
 * 搞清楚这五个的区别，你就看懂了 DSH 一半的插件文档。
 */

import { Context } from '@deepseek-ai/cordis'

// ---------------------------------------------------------------------------
// 1. 声明事件类型
// ---------------------------------------------------------------------------
//
// 和 ctx.myService 一样，`Events` 接口也要用声明合并来扩展。
// 键是事件名（约定用 `域/动作` 的斜杠风格），值是**监听器函数的类型**。
//
// 注意：这里写的是"监听器的签名"，不是"载荷类型"。
// 所以多参数事件就直接多写几个参数。

declare module '@deepseek-ai/cordis' {
  interface Events {
    /** 只通知，无返回值 */
    'demo/notice'(message: string, level: number): void
    /** 并发分发：监听器可以是异步的 */
    'demo/parallel'(label: string): void | Promise<void>
    /** 需要一个返回值：谁先返回非空值谁就"接管" */
    'demo/resolve'(question: string): string | undefined
    /** 同上，但允许异步判断 */
    'demo/serial'(name: string): string | undefined | Promise<string | undefined>
    /** 专门用来演示"返回空字符串也算接管" */
    'demo/empty'(): string
    /**
     * 责任链。注意两点：
     *   ① 最后一个参数 next **不接受任何参数**
     *   ② 调用方传进来的"最终实现"也写成 `() => 返回值`，因为它就是链尾的 next
     */
    'demo/policy'(payload: PolicyPayload, next: () => string | Promise<string>): string | Promise<string>
  }
}

/** waterfall 演示用的载荷。用对象是为了演示"就地修改对下游可见"。 */
interface PolicyPayload {
  command: string
  /** 每个经手的监听器把自己的名字追加进来，用来观察执行轨迹 */
  stage: string[]
}

const root = new Context()

// ---------------------------------------------------------------------------
// 2. emit：同步通知，忽略返回值，不等待异步监听器
// ---------------------------------------------------------------------------
//
// 源码：EventsService.emit → this.dispatch('emit', args).map(cb => cb(...args))
//
// 注意是 `.map` 而不是 `await`：监听器如果返回 Promise，**没人管它**。
// 这是最容易踩的坑 —— 你在监听器里写了 async，以为发事件的人会等你。

console.log('[2] emit 演示')
const off1 = root.on('demo/notice', (message, level) => {
  console.log(`    监听器 A（同步）收到：${message} / level=${level}`)
})
root.on('demo/notice', (message) => {
  console.log(`    监听器 B（同步）收到：${message}`)
})
root.on('demo/notice', (message) => {
  // ⚠️ async 监听器在 emit 下不会被等待
  void (async () => {
    await new Promise((resolve) => setTimeout(resolve, 10))
    console.log(`    监听器 C（async）姗姗来迟：${message} —— 它出现在所有同步输出之后`)
  })()
})

root.emit('demo/notice', 'hello', 1)
console.log('    emit 已返回（监听器 C 还没打印，它被 setTimeout 推到后面了）')

// 监听器按注册顺序执行（除非用 prepend）。
// 取消监听：调用 on() 返回的那个函数。
off1()
root.emit('demo/notice', '第二次（A 已经取消订阅）', 2)

// ---------------------------------------------------------------------------
// 3. parallel：并发等待所有监听器，任一失败则整体抛 AggregateError
// ---------------------------------------------------------------------------
//
// 源码：await Promise.allSettled(...)；有 rejected 就 throw new AggregateError(...)
//
// 注意是**并发**（allSettled），不是顺序。所以监听器之间不能有依赖。

console.log('[3] parallel 演示')
root.on('demo/parallel', async (label) => {
  await new Promise((resolve) => setTimeout(resolve, 30))
  console.log(`    [parallel] 慢监听器（30ms）完成：${label}`)
})
root.on('demo/parallel', async (label) => {
  await new Promise((resolve) => setTimeout(resolve, 10))
  console.log(`    [parallel] 快监听器（10ms）完成：${label}`)
})

await root.parallel('demo/parallel', 'x')
console.log('    parallel 返回时两个监听器都已完成（"快"先打印，因为并发而非顺序）')

// ---------------------------------------------------------------------------
// 4. bail：同步寻找第一个"接管者"
// ---------------------------------------------------------------------------
//
// 判据来自源码 isBailed(value)：
//     返回 !== null && !== false && !== undefined  → 接管了，立刻停止
//     返回 null / false / undefined                → 表示"我不处理，下一个"
//
// 所以 **返回 undefined 是"弃权"，返回 '' 或 0 是"我接管，结果就是空字符串/零"**。
// 这个区别很容易搞错。

console.log('[4] bail 演示')

root.on('demo/resolve', (question) => {
  console.log(`    监听器 1 看到问题：${question}，我处理不了`)
  return undefined // 弃权
})
root.on('demo/resolve', (question) => {
  console.log(`    监听器 2 决定接管：${question}`)
  return '由监听器 2 回答' // 非空 → 后面的监听器不会执行
})
root.on('demo/resolve', () => {
  console.log('    监听器 3 —— 这行不应该打印')
  return '由监听器 3 回答'
})

const answer = root.bail('demo/resolve', '今天星期几？')
console.log('    bail 的返回值：', answer)

// ⚠️ 陷阱：返回空字符串也算"接管"
root.on('demo/empty', () => '')
const emptyAnswer = root.bail('demo/empty')
console.log("    返回 '' 时 bail 认为它接管了（isBailed('') === true）：", JSON.stringify(emptyAnswer))

// ---------------------------------------------------------------------------
// 5. serial：bail 的异步版本
// ---------------------------------------------------------------------------
//
// 逐个 await，遇到第一个 bail 值就返回。适合"需要异步判断谁来处理"的场景。

console.log('[5] serial 演示')
root.on('demo/serial', async (name) => {
  await new Promise((resolve) => setTimeout(resolve, 5))
  console.log(`    [serial] 监听器 1 看到 ${name}，弃权`)
  return undefined
})
root.on('demo/serial', async () => {
  await new Promise((resolve) => setTimeout(resolve, 5))
  console.log('    [serial] 监听器 2 接管')
  return 'serial 的结果'
})

console.log('    serial 返回值：', await root.serial('demo/serial', 'q'))

// ---------------------------------------------------------------------------
// 6. waterfall：责任链 —— DSH 里最重要的模式
// ---------------------------------------------------------------------------
//
// 源码（cordis/lib/index.js:317，和 src/events.ts:234 一致）：
//
//     waterfall(...args) {
//       const cbs = this.dispatch('waterfall', args)
//       const inner = args.pop()          // 最后一个参数是"最终实现"
//       const next = () => {              // ← 注意：next 没有形参！
//         return (cbs.shift() ?? inner)(...args)   // 永远转发**最初的** args
//       }
//       args.push(next)                   // 把 next 作为最后一个参数传进去
//       return next()
//     }
//
// ⚠️ 第一个必须记住的点：`next` **不接受参数**。
//    写 `next(newValue)` 不会报错（加了类型断言的话），但那个参数会被**静默忽略**，
//    下游收到的仍然是最初的 args。下面 [6b] 有专门演示。
//
// ⚠️ 第二个点：调用方传进来的"最终实现"**也写成 `() => 返回值`**，因为它就是链尾的 next。
//    所以默认行为要用到请求内容时，靠的是**闭包**，而不是参数：
//        ctx.waterfall('demo/policy', payload, () => 'EXECUTED')
//    这正好解释了为什么 `next` 不需要形参 —— 默认行为在调用点就已经握有全部上下文了。
//
// 于是 waterfall 有三种合法用法：
//
//   ① 前置守卫：不调用 next，直接 return 一个值 → 整条链到此为止
//      （下游监听器和"最终实现"都不会执行）
//
//   ② 后置包装：先 `const r = await next()`，再基于 r 算出新值并 return
//      —— 这是 Koa / Express 中间件的写法，也是 DSH 里最常见的改写方式。
//      因为 cbs.shift() 已经把下游都跑完了，你 return 的就是整条链的最终结果。
//      真实例子见 dsh-agent-instructions 的 agent/pre-step 监听器。
//
//   ③ 就地修改对象载荷：payload 是同一个对象引用，你改字段，下游立刻看得到。
//      DSH 的 `tools/execute` 就是这种用法（源码里那个变量干脆叫 mutableExec）。
//      注意这只对**对象**成立；字符串/数字这类原始值是改不动下游的。
//
// DSH 官方实践文档里的铁律「不拥有这个决定的监听器，必须 return next()」
// 说的就是：如果你只是路过看看，别忘了把控制权交出去；
// 否则你会**静默地**把下游和默认行为全部关掉。

console.log('[6] waterfall 演示')

// ① 前置守卫：命中禁用词就接管，不调用 next
root.on('demo/policy', (payload, next) => {
  if (payload.command.includes('forbidden')) {
    payload.stage.push('守卫')
    console.log(`    ① 守卫（最外层）："${payload.command}" 命中禁用词 → 返回 DENIED，不调用 next`)
    return 'DENIED'
  }
  console.log(`    ① 守卫（最外层）："${payload.command}" 通过，交给下游`)
  return next()
})

// ③ 就地修改载荷：下游能看到 stage 的变化
root.on('demo/policy', (payload, next) => {
  payload.stage.push('打标层')
  console.log('    ③ 打标层：往 payload.stage 里推了一项，然后调用 next()')
  return next()
})

// ② 后置包装：先跑完下游，再改写结果（Koa 风格）
root.on('demo/policy', async (payload, next) => {
  const result = await next()
  payload.stage.push('加工层')
  const wrapped = `${result} [已被加工层包装]`
  console.log('    ② 加工层（最内层）：拿到下游结果后改写 →', wrapped)
  return wrapped
})

// 最终实现：没有任何插件介入时的默认行为。
// 注意它是**无参**的 —— 需要 payload 就靠下面的闭包。
const makeFinalPolicy = (payload: PolicyPayload) => () => {
  payload.stage.push('默认实现')
  return `EXECUTED(${payload.command})`
}

const payload1: PolicyPayload = { command: 'hello world', stage: [] }
console.log('    ---------------------------------------------')
console.log('    结果 1：', await root.waterfall('demo/policy', payload1, makeFinalPolicy(payload1)))
console.log('    执行轨迹：', payload1.stage.join(' → '))
console.log('    ---------------------------------------------')

const payload2: PolicyPayload = { command: 'a forbidden thing', stage: [] }
console.log('    结果 2：', await root.waterfall('demo/policy', payload2, makeFinalPolicy(payload2)))
console.log('    执行轨迹：', payload2.stage.join(' → '))
console.log('    ↑ 只经过"守卫"就终止了 —— 这就是前置守卫的"否决"')

// ---------------------------------------------------------------------------
// 6b. 演示那个陷阱：next(参数) 会被静默忽略
// ---------------------------------------------------------------------------

console.log('[6b] next() 传参陷阱演示')

const probe = new Context()
probe.on('demo/policy', (payload, next) => {
  const rewritten: PolicyPayload = { command: payload.command.toUpperCase(), stage: payload.stage }
  console.log(`    监听器 A 收到 "${payload.command}"，尝试用 next(新载荷) 改写`)
  // TypeScript 会在这里报错：next 期望 0 个参数。
  // 为了演示"即使传了也被忽略"，用类型断言绕过检查。
  return (next as (value?: PolicyPayload) => string | Promise<string>)(rewritten)
})
probe.on('demo/policy', (payload) => {
  console.log(`    监听器 B 实际收到的是 "${payload.command}" ← 原样，A 的改写没生效`)
  return `B(${payload.command})`
})

const payload3: PolicyPayload = { command: 'lowercase text', stage: [] }
console.log('    结果：', await probe.waterfall('demo/policy', payload3, makeFinalPolicy(payload3)))
await probe.fiber.dispose()

// ---------------------------------------------------------------------------
// 7. 监听器选项：prepend 与 once
// ---------------------------------------------------------------------------
//
// prepend: true 让监听器插到列表最前面（默认追加到最后）。
// 这很重要：waterfall 的顺序由注册顺序决定，插队是唯一的干预手段。
// DSH 里"必须先跑的安全策略"就靠 prepend。

console.log('[7] prepend / once 演示')
root.on('demo/notice', (message) => console.log(`    [prepend] 我插队到最前面：${message}`), true /* 布尔简写 = prepend */)
root.emit('demo/notice', '看顺序', 3)

root.once('demo/notice', (message) => console.log(`    [once] 我只出现一次：${message}`))
root.emit('demo/notice', '第一次', 4)
root.emit('demo/notice', '第二次（once 已经消失）', 5)

// ---------------------------------------------------------------------------
// 8. 监听器随 fiber 自动销毁
// ---------------------------------------------------------------------------
//
// `ctx.on()` 内部是 `this.ctx.fiber.effect(...)`（见 events.ts:254 register）。
// 所以监听器是注册在那个 fiber 上的资源：插件卸载 → 监听器自动解绑，
// 你**不需要**手动 off()。
//
// 这就是为什么插件作者几乎从不保存 ctx.on() 的返回值 —— 生命周期已经托管了。
// 只有"插件还活着，但我现在就想少听一会儿"时才需要手动调用它。

const scoped = await root.plugin((ctx: Context) => {
  ctx.on('demo/notice', (message) => console.log(`    [子插件] 我在听：${message}`))
  console.log('    [子插件] 已注册监听器')
})
root.emit('demo/notice', '子插件在线', 6)
await scoped.dispose()
root.emit('demo/notice', '子插件已卸载，它不会再出声', 7)

// ---------------------------------------------------------------------------
// 9. 一个必须知道的细节：不要直接调 ctx.events.emit()
// ---------------------------------------------------------------------------
//
// EventsService.dispatch 的第一行（events.ts:166）：
//
//     const thisArg = typeof args[0] === 'object' || typeof args[0] === 'function'
//       ? args.shift() : null
//
// 也就是说它**靠第一个参数的类型**来判断"有没有显式指定 this"。
// `ctx.emit(name, payload)` 是经过 Proxy 混入的版本，会自动把 ctx 作为 this 传进去，
// 所以不会出问题。但如果你绕过它、直接写 `ctx.events.emit('x', someObject)`，
// someObject 会被误当成 this，事件名就错位了。
//
// 结论：永远用 `ctx.emit / ctx.on / ctx.waterfall`，不要用 `ctx.events.*`。

await root.fiber.dispose()

console.log('\n阶段 2-03 结束。下一步：npm run s2:04')
