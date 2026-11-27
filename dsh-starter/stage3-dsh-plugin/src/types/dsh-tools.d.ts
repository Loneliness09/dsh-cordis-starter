/**
 * `@deepseek-ai/dsh-tools` 的类型声明。
 *
 * ⚠️ 这是一份**手工编写的教学垫片**，不是官方声明文件。
 *
 * 为什么需要它？
 *   DSH 以 app.asar 的形式分发，里面**只保留了编译后的 lib/index.js**，
 *   官方源码里的 `lib/types` 目录下的 `.d.ts` 声明文件没有被打包进来
 *   （我们用 tools/asar_tool.py 列过，整个 asar 里 0 个 .d.ts）。
 *   所以要让 TypeScript 认得 `defineTool`，只有两条路：
 *     a) 从 DSH 源码仓库拿真的 .d.ts（你没有源码 checkout）
 *     b) 按官方 README + 已编译代码的实际用法，手写一份
 *   这里选 (b)。
 *
 * 与真实 API 的差异（对写插件有影响的部分）：
 *   1. `output.schema` 在真 API 里是 `JsonSchemaNode`，有完整的类型约束；
 *      这里放宽成 `Record<string, unknown>`，所以你写错 schema 不会被检查。
 *   2. 真 API 的 `InferArgs` 支持 16 层嵌套容器、`oneOf`、`json` 等；
 *      这里实现了核心的一层推导，覆盖入门所需的全部场景。
 *      好消息是：**推导的机制和真的一样**，看懂这里就看懂了官方那套类型体操。
 *   3. 真 API 还有 `timeoutMs`、`presentCall`、`presentResult`、
 *      `projectContent`、`finalizeContent`、`deferLoading` 等可选字段，
 *      这里只保留入门必需的部分。
 *
 * 因此：这份垫片适合学习和验证逻辑，不适合当作 API 的唯一真相。
 * 查确切字段请用真源码 `reference/deepseek-harness/packages/core/tools/src/`，
 * 或该包的 `README.zh.md`（在 `packages/core/tools/` 下），
 * 或 `reference/dsh-packages/dsh-tool-cordis/lib/types/api-catalog.js`（0.2.0 里生成好的目录）。
 */

// ---------------------------------------------------------------------------
// 1. JSON 与内容块
// ---------------------------------------------------------------------------

/** 工具参数、输出值都必须是可无损 JSON 化的数据。 */
export type JsonValue = string | number | boolean | null | JsonValue[] | { [key: string]: JsonValue }

/** 返回给模型的内容块。最常用的是纯文本。 */
export interface ContentPart {
  type: 'text'
  text: string
}

/** 执行失败时携带的结构化错误。 */
export interface ToolFailure {
  message: string
}

// ---------------------------------------------------------------------------
// 2. 参数 schema DSL
// ---------------------------------------------------------------------------
//
// 这是 DSH 自己的一套 Schema DSL，和 JSON Schema 很像但不是同一个东西。
// 作者写它来声明"这个工具接受什么参数"，框架据此校验模型给的入参。

/** 一个参数的声明。 */
export interface ParamSpec {
  type: 'string' | 'number' | 'integer' | 'boolean' | 'null' | 'array' | 'object' | 'json'
  /** 是否必填。省略即选填。 */
  required?: boolean
  /** 给模型看的说明，会进入工具 schema，直接影响模型用不用得好这个工具。 */
  description?: string
  /** type: 'array' 时，声明元素的形状。 */
  items?: ParamSpec
  /** type: 'object' 时，声明各字段。 */
  properties?: Record<string, ParamSpec>
  /** type: 'object' 时，是否允许出现未声明的字段。 */
  additionalProperties?: boolean
}

// ---------------------------------------------------------------------------
// 3. 从 schema 推导出参数类型 —— TypeScript 的类型体操
// ---------------------------------------------------------------------------
//
// 这一段是整个垫片最有意思的地方：它让 `execute(args, exec)` 里的 args
// 自动拥有正确的类型，你**不需要手写 interface**。
//
// 这是"类型层面的函数"：输入一个 schema 类型，输出一个对象类型。
// 对照阅读：官方实现在 dsh-tools 的 src/schema.ts 里，机制完全一样，
// 只是多支持了几种容器和 oneOf。

/** 递归地把一个 ParamSpec 类型映射成它描述的值的类型。 */
export type ValueOf<S> = S extends { type: 'string' }
  ? string
  : S extends { type: 'number' | 'integer' }
    ? number
    : S extends { type: 'boolean' }
      ? boolean
      : S extends { type: 'null' }
        ? null
        : S extends { type: 'array'; items: infer I }
          ? ValueOf<I>[]
          : S extends { type: 'object'; properties: infer P }
            ? { [K in keyof P]: ValueOf<P[K]> }
            : JsonValue

/** 挑出所有写了 `required: true` 的键。`[keyof P]` 把这组键的联合取出来。 */
type RequiredKeys<P> = { [K in keyof P]: P[K] extends { required: true } ? K : never }[keyof P]

/** 其余的键都是选填。 */
type OptionalKeys<P> = Exclude<keyof P, RequiredKeys<P>>

/**
 * 把参数声明映射成 `execute` 收到的对象类型：
 *   必填键 → 直接是值类型
 *   选填键 → 值类型 | undefined（用 `?` 表达）
 *
 * 这个 `&` 交叉类型合出来的效果，和手写 interface 完全等价。
 */
export type InferArgs<P> = {
  [K in Extract<RequiredKeys<P>, keyof P>]: ValueOf<P[K]>
} & {
  [K in Extract<OptionalKeys<P>, keyof P>]?: ValueOf<P[K]>
}

// ---------------------------------------------------------------------------
// 4. 工具执行上下文
// ---------------------------------------------------------------------------
//
// 这些字段直接从官方 api-catalog 的声明抄来（ToolExecutionInput / ToolExecution）。

/** 一次工具调用的身份与上下文。 */
export interface ToolExecution {
  /** 本次调用的 id。 */
  readonly callId: string
  /** 由框架分配的不透明关联 token，用于把日志/事件和这次调用对上。 */
  readonly token: symbol
  /** 被调用的工具名。 */
  readonly name: string
  /** 模型给出的原始参数（已经过校验，但类型是 unknown，因为你才知道目标类型）。 */
  readonly arguments: unknown
  /** 发起这次调用的 agent；内置工具通常要求它存在。 */
  readonly agent?: unknown
  /** 调用方拥有的取消信号。**必须观测它**，否则超时/中断时你的工具会一直跑。 */
  readonly signal: AbortSignal
}

/** 工具执行结果：成功或失败，用 `isError` 这个可辨识标签区分。 */
export type ToolExecutionResult =
  | {
      readonly isError: false
      readonly value: JsonValue
      readonly content: ContentPart[]
    }
  | {
      readonly isError: true
      readonly error: ToolFailure
      readonly content: ContentPart[]
    }

// ---------------------------------------------------------------------------
// 5. 工具定义与注册表
// ---------------------------------------------------------------------------

/** `defineTool` 的入参形状。 */
export interface ToolDefinitionInput<P extends Record<string, ParamSpec>, O> {
  /** 面向模型的工具名。全局唯一，冲突会被注册表拒绝。 */
  name: string
  /** 面向模型的描述。这是模型判断"什么时候用这个工具"的唯一依据，值得认真写。 */
  description: string
  /** 参数声明。留空表示这个工具不接受参数。 */
  parameters: P
  /** 输出声明：schema 用于协议层，render 把值变成给模型看的内容块。 */
  output: {
    schema: Record<string, unknown>
    render: (args: InferArgs<P>, value: O) => ContentPart[]
  }
  /** 工具主体。返回值会先按 output.schema 校验，再交给 render。 */
  execute: (args: InferArgs<P>, exec: ToolExecution) => O | Promise<O>
}

/** 注册表接受的工具定义（已擦除泛型信息）。 */
export interface ToolDefinition {
  readonly name: string
  readonly description: string
}

/** 发起一次工具调用的入参。真实 API 里这些字段由 agent loop 填好。 */
export interface ToolCallInput {
  callId: string
  rootCallId?: string
  name: string
  arguments: unknown
  agent?: unknown
  parent?: symbol
  signal: AbortSignal
}

/** 每个 agent 的工具注册表，通过 `ctx.tools` 访问。 */
export interface ToolRegistry {
  /**
   * 注册一个工具。注册即生效 —— 注册表的 schema 会自动流入系统提示词组装。
   * 返回注销函数；但通常你不需要它，因为注册是 effect，会随插件卸载而撤销。
   */
  register(definition: ToolDefinition): () => void
  /** 按名字取一个工具（在当前作用域视角下）。 */
  get(name: string): ToolDefinition | undefined
  /** 当前可见的工具 schema 列表（不含 execute 函数）。 */
  schemas(scope?: unknown): unknown[]
  /**
   * 走完整执行流水线调用一个工具：pre-execute 策略 → 守卫 → 分发 →
   * post-execute → finalizeContent → tools/result 通知。
   *
   * 正常业务代码不直接调用它（模型才是调用方），它主要用于测试和子调用。
   */
  execute(exec: ToolCallInput): Promise<ToolExecutionResult>
}

/**
 * 构造一个类型化工具定义。
 *
 * 泛型 `P` 从 `parameters` 推导，`O` 从 `execute` 的返回值推导，
 * 于是 `execute(args, exec)` 里的 `args` 自动带上正确类型。
 */
export function defineTool<P extends Record<string, ParamSpec>, O>(
  definition: ToolDefinitionInput<P, O>,
): ToolDefinition

/**
 * 工具注册表这个 Cordis 服务本身的类。
 *
 * 真实的 `@deepseek-ai/dsh-tools` 把 `ToolRuntime` 同时作为具名导出和默认导出
 * （见 dsh-tools/lib/index.js 末尾的 `export { ..., ToolRuntime, ToolRuntime as default, ... }`），
 * 所以既可以 `ctx.plugin(ToolRuntime)` 也可以 `ctx.plugin(DshTools)`。
 */
export class ToolRuntime {
  constructor(ctx: unknown, config?: unknown)
}

export default ToolRuntime
