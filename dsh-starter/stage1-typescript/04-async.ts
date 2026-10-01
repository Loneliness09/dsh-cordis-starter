/**
 * 阶段 1-04：异步、并发与取消
 *
 * 运行：npm run s1:04
 *
 * Cordis 的生命周期几乎全是异步的（`await ctx.plugin(...)`），
 * DSH 的工具实现也大量依赖 `exec.signal` 做协作式取消。
 * 这一节是后面所有内容的地基。
 */

// ---------------------------------------------------------------------------
// 1. Promise：JS 的 Future
// ---------------------------------------------------------------------------
//
// Python: asyncio.Future / coroutine
// Java  : CompletableFuture
// JS    : Promise —— 但它**立即开始执行**，不像 coroutine 需要被调度才跑。
//
// 三种状态：pending → fulfilled 或 rejected，一旦定型不可更改。

const immediate = Promise.resolve('立即完成')
const delayed = new Promise<string>((resolve) => {
  setTimeout(() => resolve('200ms 后完成'), 200)
})

// `.then` 是回调风格；`.catch` 处理异常；`.finally` 无论成败都执行（适合清理）
delayed
  .then((value) => {
    console.log('[1] .then 收到：', value)
  })
  .catch((error: unknown) => {
    console.error('[1] .catch 收到：', error)
  })
  .finally(() => {
    console.log('[1] .finally 执行')
  })

// ---------------------------------------------------------------------------
// 2. async / await：语法糖，本质还是 Promise
// ---------------------------------------------------------------------------

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

async function fetchUser(id: number): Promise<{ id: number; name: string }> {
  await sleep(50)
  if (id < 0) throw new Error(`非法 id: ${id}`)
  return { id, name: `user-${id}` }
}

// 标注 `: Promise<T>` 表示"这个函数返回一个将来会给出 T 的 Promise"。
// await 只能在 async 函数里用（同理 Python 的 await 只能在 async def 里）。
async function demoAwait(): Promise<void> {
  const user = await fetchUser(1)
  console.log('[2] await 结果：', user)

  // 错误处理：try/catch 是唯一手段（没有 Python 那种 except 表达式的等价物）
  try {
    await fetchUser(-1)
  } catch (error) {
    if (error instanceof Error) console.log('[2] 捕获异步异常：', error.message)
  }
}

// ---------------------------------------------------------------------------
// 3. 并发：串行 vs 并行
// ---------------------------------------------------------------------------
//
// ⚠️ 最容易踩的坑：在 for 循环里 await，是**串行**的。
//    要并行，必须先发起所有 Promise，再统一 await。
//    这跟 Python 的 asyncio.gather 是同一个道理。

async function serial(): Promise<string[]> {
  const out: string[] = []
  for (const id of [1, 2, 3]) {
    await sleep(50) // 每次等 50ms → 总共约 150ms
    out.push(`serial-${id}`)
  }
  return out
}

async function parallel(): Promise<string[]> {
  // 先把三个 Promise 全部创建出来（它们立刻开始跑），再 await
  const pending = [1, 2, 3].map(async (id) => {
    await sleep(50)
    return `parallel-${id}`
  })
  return Promise.all(pending) // 总共约 50ms
}

// 其它组合器（对照 Python 的 asyncio）：
//   Promise.all         ≈ asyncio.gather(..., return_exceptions=False)  一个失败全失败
//   Promise.allSettled  ≈ asyncio.gather(..., return_exceptions=True)   从不抛异常
//   Promise.race        ≈ asyncio.wait(..., FIRST_COMPLETED)            第一个定型（含失败）
//   Promise.any         ≈ 无直接对应；第一个**成功**的，全失败才抛 AggregateError

async function demoCombinators(): Promise<void> {
  const settled = await Promise.allSettled([fetchUser(1), fetchUser(-1), fetchUser(3)])
  console.log(
    '[3] allSettled 逐项结果：',
    settled.map((r) => (r.status === 'fulfilled' ? r.value.name : `失败(${r.reason.message})`)),
  )

  const [serialResult, parallelResult] = await Promise.all([timed(serial), timed(parallel)])
  console.log(`[3] 串行耗时 ${serialResult.ms}ms，并行耗时 ${parallelResult.ms}ms`)
  console.log('[3] 串行结果：', serialResult.value, '| 并行结果：', parallelResult.value)
}

async function timed<T>(fn: () => Promise<T>): Promise<{ value: T; ms: number }> {
  const start = Date.now()
  const value = await fn()
  return { value, ms: Date.now() - start }
}

// ---------------------------------------------------------------------------
// 4. 取消：AbortController / AbortSignal
// ---------------------------------------------------------------------------
//
// JS 没有 Python 的 asyncio.CancelledError，也没有 Java 的 Future.cancel()。
// 标准做法是"协作式取消"：一个 signal 对象 + 被调用方主动检查。
//
//   const controller = new AbortController()
//   controller.signal   → 传给下游
//   controller.abort()  → 触发取消
//   signal.aborted      → 布尔值，随时可查
//   signal.addEventListener('abort', ...) → 收到取消通知
//
// DSH 里每个工具实现都会拿到 `exec.signal`，必须主动观测它，
// 否则超时/用户中断时你的工具会一直跑下去（这是官方明确要求的行为）。

async function cancellableWork(signal: AbortSignal, label: string): Promise<string> {
  for (let step = 1; step <= 5; step++) {
    // 协作式取消的关键：在每一步的"可中断点"检查信号
    if (signal.aborted) {
      throw new Error(`${label} 被取消于第 ${step} 步`)
    }
    await sleep(40)
  }
  return `${label} 完成`
}

async function demoCancellation(): Promise<void> {
  const controller = new AbortController()
  const task = cancellableWork(controller.signal, 'job-A')

  // 100ms 后取消（此时任务大约在第 3 步）
  setTimeout(() => controller.abort(), 100)

  try {
    console.log('[4] 结果：', await task)
  } catch (error) {
    if (error instanceof Error) console.log('[4] 被取消：', error.message)
  }

  // 已经取消过的 signal 传给新任务是"一开始就取消"
  console.log('[4] signal.aborted =', controller.signal.aborted)
}

// ---------------------------------------------------------------------------
// 5. 微任务顺序：理解 Cordis 生命周期的关键
// ---------------------------------------------------------------------------
//
// JS 是单线程事件循环：
//   同步代码 → 清空微任务队列(microtask) → 执行一个宏任务(macrotask) → 再清空微任务 …
//
//   Promise 的 then/await 续体  →  微任务
//   setTimeout / setInterval    →  宏任务
//   同步代码                     →  立刻执行
//
// "await 之后的代码"等价于 `.then(...)`，所以它总是在**当前同步代码跑完之后**才执行。
// 这就是为什么 `ctx.plugin(P)` 返回的 fiber 可以立刻被 await，
// 但插件体真正跑完是在未来的某个微任务里。

async function demoMicrotasks(): Promise<void> {
  console.log('[5] A 同步开始')
  await Promise.resolve()
  console.log('[5] C await 之后（微任务）')
}

console.log('[5] 顺序演示开始')
void demoMicrotasks()
console.log('[5] B 同步结束 —— 注意 B 在 C 之前')

// ---------------------------------------------------------------------------
// 6. 一条硬规则：不要在构造函数里做异步
// ---------------------------------------------------------------------------
//
// 构造函数不能是 async（`async constructor` 是语法错误）。
// 这会引出 Cordis 里最常见的一个设计模式：
//   Service 构造函数只做"注册"，真正的异步初始化放到构造函数之外，
//   或者推迟到第一次使用时惰性执行。
// 阶段 3 的插件里你会看到具体做法。

// ---------------------------------------------------------------------------
// 收尾：等所有演示跑完再退出
// ---------------------------------------------------------------------------

await Promise.all([immediate, demoAwait(), demoCombinators(), demoCancellation()])

// 顶层 await：ESM 模块里可以直接在顶层写 await，不需要包一层 async main()。
// 这是 CommonJS 做不到的，也是 Cordis 坚持 ESM 的原因之一。
await sleep(250)

console.log('\n阶段 1-04 结束。下一步：npm run s1:05')
