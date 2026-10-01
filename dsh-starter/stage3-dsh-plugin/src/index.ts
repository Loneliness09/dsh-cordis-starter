/**
 * 阶段 3：你的第一个真实 DSH 插件 —— `@local/dsh-starter-lab`
 *
 * 这个插件给每个 agent 提供一个「本会话工具使用统计」能力：
 *   - 一个工具 lab_report    ：让模型自己查询它调用过哪些工具、各调了多少次
 *   - 一个服务 lab           ：其他插件可以 inject 它，读写同一份统计
 *   - 一个事件监听 tools/result：观测每次工具调用的最终结果
 *   - 一份 Config            ：可跟踪名单与显示行数上限，从 cordis.patch.yml 配置
 *
 * 它刻意把 DSH 插件最常用的四类扩展点都用了一遍，是"抄改即用"的模板。
 *
 * ────────────────────────────────────────────────────────────────────────
 * Host 插件必须导出的东西（见 dsh-agent-preset 自带的 cordis-plugin-development 技能
 * 的 references/host-plugin.md）：
 *
 *   export const name      可选。给 Loader / 日志用的稳定标识
 *   export const inject    可选。需要的服务；缺一个插件就不激活
 *   export const Config    可选。配置 schema；Loader 用它校验补丁行里的 config
 *   export function apply  必需。插件体
 *
 * 或者换成 `export default class extends Service { ... }`（服务型插件）。
 * **两种形态不要混用。**
 *
 * apply(ctx, config) 里创建的一切都必须能撤销：用 ctx.effect / ctx.on /
 * ctx.tools.register —— 它们全都是注册在当前 fiber 上的 effect。
 * ────────────────────────────────────────────────────────────────────────
 */

import z from '@deepseek-ai/schemastery'
import { defineTool } from '@deepseek-ai/dsh-tools'
// Context 只当类型用，所以标 `type`；Service 要当值用（extends），不能标。
// 这就是阶段 1-05 讲的 verbatimModuleSyntax 规则。
import { Service, type Context } from '@deepseek-ai/cordis'

// ---------------------------------------------------------------------------
// 1. 服务：把统计能力暴露给别的插件
// ---------------------------------------------------------------------------
//
// 服务名是普通的字符串。注册后，任何声明了 `inject: ['lab']` 的插件
// 都能通过 `ctx.lab` 拿到这个实例。
//
// 为什么要做成服务而不是把逻辑都塞进 apply？
//   - 别的插件可以复用（比如一个 UI 面板想显示这张统计表）
//   - 服务随 fiber 自动注销，不需要你手写销毁逻辑

/** 一个工具被调用的累计次数。 */
export interface ToolUsage {
  tool: string
  count: number
  lastError: boolean
}

class LabService extends Service {
  // ⚠️ 真实的坑，值得单独记住：
  //
  //   不要给 Cordis 的 Service 用 JS 的 `#private` 字段！
  //
  // 原因：读 `ctx.lab` 时，Cordis 返回的不是原始实例，而是一层 traceable Proxy
  // （见 cordis/src/reflect.ts:158 `return getTraceable(ctx, impl.value)`）。
  // 方法调用时 `this` 是那个 Proxy，而 JS 的私有字段 `#x` 是**词法**绑定的机制，
  // 穿不过 Proxy，于是运行时报：
  //     TypeError: Cannot read private member #counts from an object
  //                whose class did not declare it
  //
  // 用 TypeScript 的 `private` 就没问题 —— 它只是编译期检查，运行时就是普通属性。
  // （同理，别的框架里的 `#` 字段遇到代理对象也会有这个问题，不只是 Cordis。）
  private counts = new Map<string, number>()
  private errors = new Map<string, boolean>()

  /** 统计起点，用于报告里的"统计窗口"。 */
  readonly since = new Date()

  constructor(ctx: Context) {
    super(ctx, 'lab')
  }

  /** 记一次调用。由 tools/result 监听器调用。 */
  record(tool: string, isError: boolean): void {
    this.counts.set(tool, (this.counts.get(tool) ?? 0) + 1)
    this.errors.set(tool, isError)
  }

  /** 取当前快照，按调用次数从多到少排序。 */
  snapshot(): ToolUsage[] {
    return [...this.counts.entries()]
      .map(([tool, count]) => ({ tool, count, lastError: this.errors.get(tool) ?? false }))
      .sort((a, b) => b.count - a.count || a.tool.localeCompare(b.tool))
  }

  /** 本次会话一共发生了多少次工具调用。 */
  total(): number {
    let sum = 0
    for (const count of this.counts.values()) sum += count
    return sum
  }

  /** 清空统计。演示"服务可以对外提供写操作"。 */
  reset(): void {
    this.counts.clear()
    this.errors.clear()
  }
}

// 声明合并：让 `ctx.lab` 有类型（见阶段 1-05 / 阶段 2-02）
declare module '@deepseek-ai/cordis' {
  interface Context {
    lab: LabService
  }
}

// ---------------------------------------------------------------------------
// 2. 插件的稳定标识与依赖
// ---------------------------------------------------------------------------

/** Loader 与日志用的稳定名字。 */
export const name = 'starter-lab'

/**
 * 依赖声明。只有一个：`tools`。
 *
 * 如果当前 profile / preset 没有挂载 `@deepseek-ai/dsh-tools`
 * （它提供 ctx.tools），这个插件会静静地停在 PENDING，
 * 既不报错也不生效 —— 这正是阶段 2-02 讲过的那个坑。
 */
export const inject = ['tools']

// ---------------------------------------------------------------------------
// 3. 配置 schema
// ---------------------------------------------------------------------------
//
// `Config` 必须是一个 standard-schema 对象。schemastery 生成的 schema
// 天然满足 standard-schema 规范，所以 DSH 里到处都用它。
//
// Loader 在插件激活前调用 schema 校验补丁行里的 config；
// 校验失败会让这个插件变成 FAILED 状态并记录错误。

export const Config = z.object({
  /**
   * 只统计这些工具。留空数组 = 统计全部（默认）。
   * 之所以用"空数组代表全部"而不是 `null`，是因为 YAML 里写数组更自然。
   */
  track: z.array(z.string()).default([]),
  /**
   * lab_report 一次最多返回几行。
   *
   * 用 `z.natural()` 而不是 `z.number()`：前者是非负整数，能挡住 3.5 和 -1。
   * DSH 自己的工具也是这么写的（见 dsh-tools 的 `z.natural().min(1)`）。
   * 注意 schema 挡不住 0，所以 apply 里还会再校验一次 —— "schema 管类型，
   * 代码管取值范围"是插件里的常见双层防御。
   */
  maxRows: z.natural().default(10),
})

/** 从 schema 反推出配置的 TypeScript 类型（schemastery 的 schema 是可调用的）。 */
type LabConfig = ReturnType<typeof Config>

// ---------------------------------------------------------------------------
// 4. 输出 schema 的 DSL
// ---------------------------------------------------------------------------
//
// ⚠️ 注意：这里的 `required: true` 写在**字段内部**，
//    和标准 JSON Schema 的 `required: [...]` 数组不同。
//    defineTool 会在注册前把它转换成真正的 JSON Schema
//    （见 dsh-tools/lib/index.js:848-850 的 parameterSchemaSpecToJsonSchema
//      和 valueSchemaSpecToJsonSchema）。
//
// 转换后的 schema 会经过 assertSupportedJsonSchema 校验，
// 所以你写错了会在**注册时**就抛错，而不是等到模型调用。

const reportOutputSchema = {
  type: 'object',
  additionalProperties: false,
  properties: {
    total: { type: 'integer', required: true },
    since: { type: 'string', required: true },
    rows: {
      type: 'array',
      required: true,
      items: {
        type: 'object',
        additionalProperties: false,
        properties: {
          tool: { type: 'string', required: true },
          count: { type: 'integer', required: true },
          lastError: { type: 'boolean', required: true },
        },
      },
    },
  },
} as const

// ---------------------------------------------------------------------------
// 5. 插件体
// ---------------------------------------------------------------------------

/**
 * 插件入口。
 *
 * @param ctx    — 这个插件**自己的**子 Context（不是挂载它的那个 ctx）
 * @param config — 已按 Config schema 校验并填好默认值的配置
 */
export function apply(ctx: Context, config: LabConfig): void {
  // 再兜一层防御性校验。真实插件里很常见：
  // schema 只能保证类型，不能保证取值范围。
  if (!Number.isSafeInteger(config.maxRows) || config.maxRows < 1) {
    throw new Error('dsh-starter-lab: maxRows 必须是正整数')
  }

  // ---- 5.1 提供 lab 服务 -------------------------------------------------
  //
  // `ctx.plugin(LabService)` 会 new 一个 LabService，它的构造函数里
  // super(ctx, 'lab') 把它注册为 ctx.lab。
  // 这一步也是 effect：插件卸载时服务自动注销。
  void ctx.plugin(LabService)

  // ---- 5.2 关键：在自己的 ctx 上读不到自己提供的服务 ----------------------
  //
  // 这是 Cordis 里最容易被绊住的一条规则，值得完整说明。
  //
  // 你可能会想直接写 `ctx.lab.record(...)`。**它会抛错**：
  //     Error: cannot get property "lab" without inject
  //
  // 原因在 cordis/src/reflect.ts:136-171 的 Proxy.get 里。读 `ctx.<名字>`
  // 的解析顺序是：
  //     ① 如果这个名字是 context 对象自己的属性（ctx.plugin / ctx.on /
  //        ctx.fiber / ctx.logger ...）→ 直接返回
  //     ② 否则从**当前 fiber** 开始沿 fiber 链向上找 `fiber.store[名字]`
  //        - 找到 → 返回
  //        - 没找到，但名字在你的 inject 里 → 抛"服务未就绪"
  //        - 没找到，且已到根 fiber → 抛 "without inject"
  //
  // 而 `fiber.store` 里装的是什么？看 reflect.ts:288-295 的 provide：
  //     const impl = { name, value, fiber: this.ctx.fiber, check }
  //     this.store[key] = impl
  //     this.ctx.fiber.store![name] = impl      // ← 只放进**提供者自己**那个 fiber
  // 之后通过 notify() 通知那些**在 inject 里声明了它**的 fiber
  // （reflect.ts:320 `if (!(name in fiber.inject)) continue`）。
  //
  // 于是结论是：
  //   - 提供服务的那个 fiber（这里是 LabService 的 fiber）自己能读
  //   - 声明了 `inject: ['lab']` 的 fiber 能读
  //   - **插件的 apply 所在的那个 fiber 两者都不是，所以读不到**
  //   - 例外：根 context 走的是"不检查"的分支（reflect.ts:152
  //     `if (!ctx.fiber.runtime) return ctx.reflect.get(prop, false)`），
  //     所以 `root.lab` 和 `ctx.get('lab')` 不受这条限制
  //
  // 正确做法就是 Cordis 设计好的那个：**用 ctx.inject 声明你要消费的服务**，
  // 在它的回调里干活。回调拿到的是一个新 context，它的 fiber 声明了 ['lab']，
  // 因此 `inner.lab` 有值；同时它仍然能顺着父 fiber 读到 `tools`。
  //
  // 顺带一提：这解释了为什么"插件可以提供并消费自己的服务"要靠这一步 ——
  // 也提醒你不要把 `lab` 写进顶层 inject，那会死锁：
  // 插件体要先跑起来才能挂 LabService，而 inject 又要求 lab 先就绪。
  ctx.inject(['lab'], (inner) => {
    // ---- 5.3 监听 tools/result -----------------------------------------
    //
    // 事件签名（来自官方 api-catalog）：
    //   mode: 'emit'
    //   'tools/result'(exec: Readonly<ToolExecution>, result: Readonly<ToolExecutionResult>): undefined
    //
    // 因为它是 emit 模式：
    //   - 同步派发，**不会等待**你返回的 Promise
    //   - 返回值被忽略
    //   - 你**不能**在这里改结果（要改请用 tools/post-execute 的 waterfall）
    //   - 监听器抛错会被框架兜住，不会影响工具本身
    //
    // 所以这里只做纯粹的观测：改一改内存里的计数。
    inner.on('tools/result', (exec, result) => {
      // track 非空时只统计名单内的工具
      if (config.track.length > 0 && !config.track.includes(exec.name)) return
      inner.lab.record(exec.name, result.isError)
    })

    // ---- 5.4 注册工具 lab_report ---------------------------------------
    //
    // defineTool 的泛型会从参数声明推导出 execute 的 args 类型：
    //   parameters.max_rows?: number  →  args.max_rows?: number
    // 所以下面 `args.max_rows ?? config.maxRows` 是有类型的，不需要手写 interface。
    const disposeTool = inner.tools.register(
      defineTool({
        name: 'lab_report',

        // ⚠️ description 是**面向模型**的，它决定了模型什么时候会用这个工具。
        //    写清楚"什么时候该用"比写清楚"它做了什么"更重要。
        description:
          'Report how many tool calls this session has made so far, grouped by tool name. ' +
          'Use it when the user asks what tools you have used, how many calls you made, ' +
          'or when you want to check your own tool usage. Read-only unless `reset` is true.',

        parameters: {
          max_rows: {
            type: 'integer',
            description: 'Maximum number of rows to return, most-called first. Defaults to the configured limit.',
          },
          reset: {
            type: 'boolean',
            description: 'When true, clear the counters after building the report. Defaults to false.',
          },
        },

        output: {
          schema: reportOutputSchema,
          // render 把结构化返回值变成给模型看的内容块。
          // 返回 JSON 字符串是常见做法：模型能直接读到结构。
          render: (_args, value) => [
            { type: 'text', text: JSON.stringify(value, null, 2) },
          ],
        },

        // execute 是工具主体。
        //   args — 模型给的参数（已按 parameters schema 校验过）
        //   exec — 本次调用的上下文，**必须**观测 exec.signal
        execute: (args, exec) => {
          // 协作式取消：在开始干活前先看一眼。
          // DSH 官方要求每个工具主体都观测 exec.signal，否则用户中断/超时后
          // 你的代码还会继续跑。这个工具很快，所以只需检查一次；
          // 长任务应当在每个可中断点检查。
          if (exec.signal.aborted) {
            throw new Error('lab_report 已被取消')
          }

          const limit = args.max_rows ?? config.maxRows
          const rows = inner.lab.snapshot().slice(0, Math.max(1, limit))
          const report = {
            total: inner.lab.total(),
            since: inner.lab.since.toISOString(),
            rows,
          }

          // reset 是显式请求才执行 —— 有副作用的工具必须让模型明确表达意图
          if (args.reset === true) inner.lab.reset()

          return report
        },
      }),
    )

    // ---- 5.5 生命周期日志 ----------------------------------------------
    //
    // `ctx.effect` 的用途在这里都体现出来了：
    //   ① 打一条"插件已激活"的日志
    //   ② 返回清理函数，在卸载时打"已卸载"
    //   ③ 顺便把 disposeTool 收进这个 effect —— 其实不必要（注册表自己会清理），
    //      但显式交回可以让清理顺序更确定。想看清这一点请看阶段 2-04。
    inner.effect(() => {
      inner.logger?.info?.('dsh-starter-lab 已激活：track=%o maxRows=%d', config.track, config.maxRows)

      return () => {
        inner.logger?.info?.('dsh-starter-lab 已卸载，共记录 %d 次工具调用', inner.lab.total())
        disposeTool()
      }
    }, 'dsh-starter-lab 生命周期')
  })
}
