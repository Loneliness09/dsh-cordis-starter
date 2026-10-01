/**
 * 启动探针：证明「真实的 DSH 进程装载了我们的插件」。
 *
 * 为什么需要它？
 *   前面两个验证证明的是"插件逻辑对"和"补丁接线对"。但两件事都还没证明：
 *   真实的 DSH 启动流程会不会**真的把它加载起来**。
 *   这个探针就是为了把最后这一段补上。
 *
 * 它怎么做到"无懈可击"的？
 *
 *   ① 它声明 `inject: ['lab']` —— 而 `lab` 正是我们的插件提供的服务。
 *      Cordis 的规则是：依赖不满足就不装载，依赖出现才执行插件体。
 *      所以探针能跑起来这件事**本身就证明了我们的插件已经装载完成**。
 *      （这个机制见阶段 2-02。）
 *
 *   ② 它再去真实的工具注册表里查 `lab_report` 在不在。
 *      在就说明我们的插件不只是装载了，还成功注册了工具。
 *
 *   ③ 它把结论写进一个文件，然后退出进程 —— 整个验证不需要调用任何模型 API。
 *
 * 用 `node index.js` 是跑不起来的，它必须在 DSH 的 Cordis 环境里被加载。
 */

import { writeFileSync } from 'node:fs'

/** Loader / 日志里的稳定标识。 */
export const name = 'boot-probe'

/**
 * 依赖两样东西：
 *   lab   —— 由我们自己的插件提供（这是"顺序保证"的关键）
 *   tools —— 由 profile 层的 @deepseek-ai/dsh-tools 提供
 */
export const inject = ['lab', 'tools']

/**
 * 配置 schema。
 *
 * 用最朴素的对象字面量而不是 schemastery，是为了让这个探针**零依赖** ——
 * 它要能在任何 profile 里跑起来，不依赖任何包。
 * standard-schema 的接口就长这样，Cordis 只要求 `~standard.validate`。
 */
export const Config = {
  '~standard': {
    version: 1,
    vendor: 'dsh-starter-boot-probe',
    validate(value) {
      const config = value && typeof value === 'object' ? value : {}
      const output = typeof config.output === 'string' ? config.output : ''
      return { value: { ...config, output } }
    },
  },
}

/**
 * 报告写到哪里。
 *
 * 优先级：环境变量 > 补丁行里的 config。
 * 用环境变量是为了让验证脚本不必改写源文件 ——
 * 补丁里的那个路径只能是个占位符，真正的路径由外层脚本通过环境变量注入。
 */
function resolveOutputPath(config) {
  const fromEnv = process.env.DSH_STARTER_PROBE_OUTPUT
  if (typeof fromEnv === 'string' && fromEnv.length > 0) return fromEnv
  if (typeof config?.output === 'string' && config.output.length > 0) return config.output
  return undefined
}

/**
 * 最多等多久（毫秒）才认为工具没注册上。
 *
 * 为什么要等？因为探针和我们插件的"注册工具"那一步都在等 `lab` 出现，
 * 两者是并发被唤醒的，存在一个微小的竞态。轮询几秒最稳。
 */
const TOOL_WAIT_MS = 5000
const POLL_INTERVAL_MS = 50

export function apply(ctx, config) {
  void (async () => {
    const output = resolveOutputPath(config)
    if (!output) {
      process.stderr.write('boot-probe: 没有指定报告输出路径（环境变量 DSH_STARTER_PROBE_OUTPUT 或 config.output）\n')
      process.exit(5)
      return
    }

    const startedAt = Date.now()
    let toolRegistered = false
    let visibleTools = []
    let note

    // 快路径：正常情况下工具这时**已经**注册好了，于是这个循环第一次迭代就
    // 同步走完并 `process.exit(0)` —— DSH 还没来得及跑任务，结论就拿到手了。
    // 这也意味着整个验证过程一次模型 API 都不会调用。
    while (true) {
      try {
        const schemas = ctx.tools.schemas()
        visibleTools = schemas
          .map((schema) => schema?.name)
          .filter((name) => typeof name === 'string')
          .sort()
        if (visibleTools.includes('lab_report')) {
          toolRegistered = true
          break
        }
      } catch (error) {
        // ctx.tools 读不到了 —— 一般是应用已经开始卸载插件（比如任务提前报错退出）。
        // 记一笔收工，不要在这里抛错，否则拿不到任何结论。
        note = `读取 ctx.tools 失败：${error?.message}`
        break
      }

      if (Date.now() - startedAt >= TOOL_WAIT_MS) {
        note = `等了 ${TOOL_WAIT_MS} ms 仍未看到 lab_report`
        break
      }
      // 只有确实需要等待时，才第一次让出执行权
      await new Promise((resolve) => setTimeout(resolve, POLL_INTERVAL_MS))
    }

    const report = {
      // ---- 进程事实 ----
      pid: process.pid,
      finishedAt: new Date().toISOString(),
      waitedMs: Date.now() - startedAt,
      note: note ?? null,
      nodeVersion: process.version,

      // ---- 最硬的一条证据：这个模块是从哪儿被加载的 ----
      // 它必须指向隔离 profile 的 node_modules 里那个目录联接。
      // 这条不受任何环境变量的影响，无法被"泄漏的 env"伪造。
      probeModuleUrl: import.meta.url,

      // ---- DSH 环境事实 ----
      // 这两个环境变量由启动器注入到 agent 的 shell 调用里，
      // 见 dsh-agent-preset 的官方技能文档。
      dshProfile: process.env.DSH_PROFILE ?? null,
      dshProfileDir: process.env.DSH_PROFILE_DIR ?? null,
      dshHome: process.env.DSH_HOME ?? null,

      // ---- Cordis 事实 ----
      probeFiberUid: ctx.fiber.uid,
      probeFiberState: ctx.fiber.state,
      probeFiberName: ctx.fiber.name,

      // ---- 我们的插件确实装载了吗 ----
      // ctx.lab 能读到，是因为探针声明了 inject: ['lab']；
      // 而 lab 只有在我们的插件装载后才会存在。
      hasLabService: ctx.lab !== undefined,
      labServiceClass: ctx.lab?.constructor?.name ?? null,
      labCanAnswer: typeof ctx.lab?.total === 'function' ? ctx.lab.total() : null,

      // ---- 工具注册表 ----
      hasToolsService: visibleTools.length > 0 || toolRegistered,
      toolRegistered,
      visibleToolCount: visibleTools.length,
      visibleTools,
    }

    try {
      writeFileSync(output, JSON.stringify(report, undefined, 2) + '\n', 'utf8')
    } catch (error) {
      process.stderr.write(`boot-probe: 写报告失败 ${error?.message}\n`)
      process.exit(3)
    }

    // 结论：装载成功 → 0；没成功 → 2（让外层脚本能区分）
    process.exit(toolRegistered && report.hasLabService ? 0 : 2)
  })().catch((error) => {
    process.stderr.write(`boot-probe: 探针自身抛错 ${error?.stack ?? error}\n`)
    process.exit(4)
  })
}
