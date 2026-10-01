/**
 * 阶段 3 冒烟测试：把插件挂进**真实的 Cordis + 真实的 dsh-tools 工具注册表**跑一遍。
 *
 * 运行：npm run s3:smoke
 *
 * 这个测试不需要启动整个 DSH 应用，就能验证插件里除了"Loader 接线"之外的
 * 全部逻辑：
 *   ✓ apply() 能正常装载、Config 被校验和填充默认值
 *   ✓ Config schema 能拒绝非法配置
 *   ✓ lab 服务注册成功，且能被 ctx 读到
 *   ✓ lab_report 工具通过真实注册表的 schema 校验并注册成功
 *   ✓ tools/result 监听器真的会被触发，计数真的在涨
 *   ✓ 工具的 render 输出是模型能读到的内容
 *   ✓ 卸载后服务与工具都消失（没有资源泄漏）
 *
 * 它验证不了的是：Loader 是否把补丁行接对、preset 树里是否真的挂上了 ——
 * 那部分靠 cordis.patch.yml + install.mjs + verify-compose.mjs 验证。
 */

import { Context } from '@deepseek-ai/cordis'
// ToolRuntime 是 @deepseek-ai/dsh-tools 的默认导出，也是一个 Cordis 服务。
// 挂上它，ctx.tools 就活了 —— 和 DSH 运行时的做法完全一致。
import ToolRuntime from '@deepseek-ai/dsh-tools'
// ⚠️ 但 ToolRuntime 自己声明了 `static inject = ['systemPrompt']`
//    （见 dsh-tools/lib/index.js:2660）。依赖不满足它就停在 PENDING，
//    ctx.tools 根本不会出现 —— 这是阶段 2-02 那个坑的真实案例。
//    所以我们得先把 systemPrompt 服务挂上。
import SystemPrompt from '@deepseek-ai/dsh-system-prompt'

// 直接导入 TypeScript 源码（Node 的 --experimental-strip-types 会擦掉类型）。
// 这样类型信息和实现是同一份，不会出现"测的是旧产物"的问题。
import { apply, name as pluginName, Config } from '../src/index.ts'

// ---------------------------------------------------------------------------
// 测试脚手架
// ---------------------------------------------------------------------------

let passed = 0
let failed = 0

function check(label: string, condition: boolean, detail = ''): void {
  if (condition) {
    passed++
    console.log(`  ✓ ${label}${detail ? `  ${detail}` : ''}`)
  } else {
    failed++
    console.log(`  ✗ ${label}${detail ? `  ${detail}` : ''}`)
  }
}

/**
 * 把一个执行结果压成一行摘要。
 *
 * 这里之所以要单独写个函数、而不是在调用处直接访问 `result.error`：
 * `ToolExecutionResult` 是个**可辨识联合**，只有先按 `isError` 收窄，
 * 才能安全访问 `error` 或 `value` —— 这正是阶段 1-03 讲的判别联合 +
 * 收窄在真实代码里的用法。参数类型也故意放宽，好让断言处不必先收窄。
 */
function describe(result: { isError: boolean } & Record<string, unknown>): string {
  return result.isError ? `error=${JSON.stringify(result.error)}` : `value=${JSON.stringify(result.value)}`
}

/** 造一个合法的工具调用输入。真实调用由框架填充，这里手工构造。 */
function callInput(toolName: string, args: unknown, signal: AbortSignal) {
  return {
    callId: `smoke-${Math.random().toString(36).slice(2, 10)}`,
    name: toolName,
    arguments: args,
    signal,
  }
}

// ---------------------------------------------------------------------------
console.log('\n=== 0. 先验证 Config schema 本身 ===')
// ---------------------------------------------------------------------------

{
  // Cordis 校验配置用的就是这个 standard-schema 入口
  // （见 cordis/src/fiber.ts:50 的 resolveConfig）。
  // 它的返回类型是 `Result | Promise<Result>`（规范允许异步校验），
  // 而 Cordis 明确拒绝异步——我们在测试里也按同步处理，所以收窄一下类型。
  type StandardResult = { value?: unknown; issues?: readonly { message: string }[] }
  const validate = (input: unknown) => Config['~standard'].validate(input) as StandardResult

  const empty = validate({})
  check('空配置能通过校验', !empty.issues, '默认值会被填上')
  check('默认值确实填上了', JSON.stringify(empty.value) === JSON.stringify({ track: [], maxRows: 10 }), JSON.stringify(empty.value))

  const withValues = validate({ track: ['bash'], maxRows: 3 })
  check('显式配置能通过校验', !withValues.issues, JSON.stringify(withValues.value))

  const bad = validate({ maxRows: 'not a number' })
  check('非法类型被拒绝', Boolean(bad.issues), bad.issues?.[0] ? `→ ${bad.issues[0].message}` : '')

  const alsoBad = validate({ maxRows: 3.5 })
  check('非整数也被拒绝（z.natural 的功劳）', Boolean(alsoBad.issues), alsoBad.issues?.[0] ? `→ ${alsoBad.issues[0].message}` : '')

  const negative = validate({ maxRows: -1 })
  check('负数也被拒绝', Boolean(negative.issues), negative.issues?.[0] ? `→ ${negative.issues[0].message}` : '')

  // ⚠️ 但 0 能通过 schema（非负整数包含 0），所以 apply 里还有第二层校验。
  //    这就是"schema 管类型，代码管取值范围"的双层防御。
  const zero = validate({ maxRows: 0 })
  check('0 能通过 schema —— 所以需要 apply 里的第二层校验', !zero.issues, JSON.stringify(zero.value))
}

// ---------------------------------------------------------------------------
console.log('\n=== 1. 正常装载：工具与服务都到位 ===')
// ---------------------------------------------------------------------------

const root = new Context()
// 先挂工具注册表（相当于 profile 里挂了 @deepseek-ai/dsh-tools）
await root.plugin(SystemPrompt)
await root.plugin(ToolRuntime)
check('ctx.tools 已可用', root.tools !== undefined)

// 再挂我们的插件，配置里把 maxRows 调小，方便观察截断
const fiber = await root.plugin(
  { name: pluginName, inject: ['tools'], apply },
  { track: [], maxRows: 3 },
)
check('插件装载后状态为 ACTIVE', fiber.state === 2, `state=${fiber.state}`)

check('lab 服务已注册', root.lab !== undefined)
check('初始总调用数为 0', root.lab.total() === 0)

// 工具是否真的进了注册表？（这一步会走真实注册表的 schema 校验）
const registered = root.tools.schemas()
const toolNames = JSON.stringify(registered)
check('lab_report 已注册进真实注册表', toolNames.includes('lab_report'), `可见工具数=${registered.length}`)

// ---------------------------------------------------------------------------
console.log('\n=== 2. 调用工具：走完整的执行流水线 ===')
// ---------------------------------------------------------------------------

{
  const controller = new AbortController()
  const result = await root.tools.execute(
    callInput('lab_report', {}, controller.signal) as never,
  )

  check('执行成功（isError === false）', result.isError === false, describe(result))
  check('结果带有内容块', Array.isArray(result.content) && result.content.length > 0)

  const text = result.content[0] && 'text' in result.content[0] ? String(result.content[0].text) : ''
  console.log('    ── 模型会看到的内容 ──')
  for (const line of text.split('\n')) console.log(`    │ ${line}`)
  console.log('    ──────────────────────')

  const value =
    result.isError === false ? (result.value as { total: number; rows: unknown[]; since: string }) : undefined
  check('返回值里 since 是合法 ISO 时间', typeof value?.since === 'string' && !Number.isNaN(Date.parse(value.since)))
  // ⚠️ 这里断言 total === 0 不是 bug，而是框架的**时序**决定的：
  //    一次调用的完整顺序是 execute → post-execute → finalizeContent → tools/result。
  //    也就是说 tools/result 是在工具已经算完、结果已经渲染之后才派发的，
  //    所以"本次调用"不会被算进它自己刚生成的那份报告里。
  //    记住这一点：观测类事件看到的是已完成的历史，不含当前这一次。
  check('报告不含当前这一次调用（tools/result 在工具体之后才派发）', value?.total === 0, `total=${value?.total}`)
  check('rows 是空数组而不是 undefined', Array.isArray(value?.rows) && value.rows.length === 0)
}

// ---------------------------------------------------------------------------
console.log('\n=== 3. tools/result 监听器确实在记账 ===')
// ---------------------------------------------------------------------------

{
  const controller = new AbortController()

  // 故意调用一个不存在的工具：注册表会返回结构化错误，而 tools/result 仍会派发。
  const missing = await root.tools.execute(
    callInput('一个并不存在的工具', {}, controller.signal) as never,
  )
  check('调用不存在的工具得到结构化错误', missing.isError === true, describe(missing))

  // 再正常调用两次
  await root.tools.execute(callInput('lab_report', {}, controller.signal) as never)
  await root.tools.execute(callInput('lab_report', {}, controller.signal) as never)

  const snapshot = root.lab.snapshot()
  console.log('    当前统计：', JSON.stringify(snapshot))
  check('lab_report 的计数在增长', (snapshot.find((row) => row.tool === 'lab_report')?.count ?? 0) === 3)
  check('不存在的工具也被记了一笔并标记失败', snapshot.some((row) => row.tool === '一个并不存在的工具' && row.lastError))
}

// ---------------------------------------------------------------------------
console.log('\n=== 4. maxRows 截断与 reset 副作用 ===')
// ---------------------------------------------------------------------------

{
  const controller = new AbortController()
  const result = await root.tools.execute(
    callInput('lab_report', { max_rows: 1 }, controller.signal) as never,
  )
  const value = result.isError === false ? (result.value as { rows: unknown[] }) : undefined
  check('max_rows=1 时只返回 1 行', value?.rows.length === 1, `rows=${value?.rows.length}`)

  const before = root.lab.total()
  const afterReset = await root.tools.execute(
    callInput('lab_report', { reset: true }, controller.signal) as never,
  )
  const resetValue = afterReset.isError === false ? (afterReset.value as { total: number }) : undefined
  check('reset 前统计非零', before > 0, `before=${before}`)
  check('reset 时报告本身反映的是清空前的数字', resetValue?.total === before, `total=${resetValue?.total}`)
  // 注意：reset 之后 tools/result 还会为本次调用记账，所以不会是 0
  check('reset 之后计数被重新开始', root.lab.total() < before, `after=${root.lab.total()}`)
}

// ---------------------------------------------------------------------------
console.log('\n=== 5. 取消信号被观测 ===')
// ---------------------------------------------------------------------------

{
  const controller = new AbortController()
  controller.abort() // 一上来就是已取消
  const result = await root.tools.execute(
    callInput('lab_report', {}, controller.signal) as never,
  )
  // 注册表在派发前就发现取消，会返回 ABORTED_BEFORE_DISPATCH，
  // 所以我们的 execute 甚至不会被调用 —— 这正是"框架负责一部分取消检查"的体现。
  check('已取消的信号导致调用未成功', result.isError === true, describe(result))
}

// ---------------------------------------------------------------------------
console.log('\n=== 6. 卸载后没有资源泄漏 ===')
// ---------------------------------------------------------------------------

{
  // 先抓住 tools 的引用：销毁根 fiber 会把挂在它上面的 ToolRuntime 也一并卸载，
  // 之后 root.tools 就没了 —— 这也是"资源随 fiber 回收"的一个现场证据。
  const tools = root.tools
  const beforeCount = tools.schemas().length
  check('卸载前 lab_report 在注册表里', JSON.stringify(tools.schemas()).includes('lab_report'), `可见工具数=${beforeCount}`)

  await root.fiber.dispose()

  check('卸载后 ctx.lab 已消失', root.get('lab') === undefined)
  check('卸载后 lab_report 已从注册表移除', !JSON.stringify(tools.schemas()).includes('lab_report'))
  check('连 ToolRuntime 自己也被根 fiber 带走了（root.tools 变成 undefined）', root.get('tools') === undefined)
}

// ---------------------------------------------------------------------------
console.log('\n=== 7. 非法配置会被拒绝 ===')
// ---------------------------------------------------------------------------

{
  const ctx2 = new Context()
  await ctx2.plugin(SystemPrompt)
  await ctx2.plugin(ToolRuntime)
  let threw = ''
  try {
    await ctx2.plugin({ name: pluginName, inject: ['tools'], apply }, { track: [], maxRows: 0 })
  } catch (error) {
    threw = error instanceof Error ? error.message : String(error)
  }
  check('maxRows=0 被 apply 里的防御性校验拒绝', threw.includes('maxRows'), `→ ${threw}`)
  await ctx2.fiber.dispose()
}

// ---------------------------------------------------------------------------
console.log(`\n结果：${passed} 通过，${failed} 失败\n`)
if (failed > 0) process.exitCode = 1
