/**
 * 阶段 2-05：Config —— 插件配置的校验与默认值
 *
 * 运行：npm run s2:05
 *
 * 到目前为止，插件的配置都是我们自己写个类型标注就完事了：
 *     function helloPlugin(ctx: Context, config: { greeting: string })
 * 类型标注只管编译期，运行时不检查。而插件的配置是**用户从 YAML 里写的**
 * —— 那是任意的、不可信的数据。所以 Cordis 提供了一条真正的校验路径：
 *
 *     ctx.plugin(插件, 用户的原始配置)
 *       → 用插件上的 `Config` schema 校验
 *         → 失败：抛 ValidationError，插件体根本不执行
 *         → 成功：插件体拿到**填好默认值、去过未知字段处理**的对象
 *
 * 在 DSH 里这就是 `cordis.patch.yml` 里那一行 `config:` 的入口：
 * 你写的每个 config 字段，都是先过 schema 再进插件的。
 */

import { Context, ValidationError } from '@deepseek-ai/cordis'
import Schema from '@deepseek-ai/schemastery'

// ---------------------------------------------------------------------------
// 0. 先解决一个会让你困惑的问题：为什么 logger 不打印？
// ---------------------------------------------------------------------------
//
// Cordis 的默认 logger **只把日志存进内存 buffer**，不输出到控制台
// （见 cordis/src/logger.ts 的默认 exporter）。
// 在校验失败这种场景下，框架会先 logger.error 记一笔再抛错 ——
// 如果你看不到任何输出，不是没发生，是没接线。
//
// 装一个 exporter 就能看到。这一步本身也是一个 effect，随 fiber 回收。

const root = new Context()
root.logger.exporter({
  export(message) {
    console.log(`    <日志 ${message.name}> ${message.level}: ${message.args.join(' ')}`)
  },
})

// ---------------------------------------------------------------------------
// 1. 用 schemastery 写一个 schema
// ---------------------------------------------------------------------------
//
// schemastery 是 Cordis 作者写的 schema 库，也是 DSH 里配置校验的统一选择。
// 它的对象天然满足 standard-schema 规范，所以能被 Cordis 直接消费。
//
// 常用构件（和别的校验库基本一一对应）：
//   z.string() / z.number() / z.boolean() / z.natural() / z.const(x)
//   z.array(item) / z.dict(value) / z.object({...}) / z.union([...])
//   .default(v)      缺省值
//   .required()      必填（不写 default 时，对象里的字段默认是可选的吗？见下）
//   .description(s)  说明，DSH 的配置页会用它生成表单
//   .min(n) / .max(n) / .role('textarea') 等约束与呈现提示

const configSchema = Schema.object({
  greeting: Schema.string().default('world').description('问候语'),
  retries: Schema.number().min(0).max(5).default(3).description('重试次数'),
  tags: Schema.array(Schema.string()).default([]).description('标签'),
  verbose: Schema.boolean().default(false),
})

/** 从 schema 反推配置类型 —— schemastery 的 schema 本身是可调用的，所以用 ReturnType。 */
type GreeterConfig = ReturnType<typeof configSchema>

// ---------------------------------------------------------------------------
// 2. 把 schema 挂到插件上
// ---------------------------------------------------------------------------
//
// 三种插件形态各有各的挂法：
//   函数插件   Object.assign(fn, { Config: schema })
//   类插件     static Config = schema
//   对象插件   { apply, Config: schema }
//
// ⚠️ 顺带一个真实的坑：
//     `Object.assign(fn, { name: 'x' })` 会在运行时抛
//     TypeError: Cannot assign to read only property 'name' of function ...
//     因为函数的 name 属性是只读的。要改名只能用 Object.defineProperty。

function greeter(ctx: Context, config: GreeterConfig): void {
  console.log(`    [greeter] 插件体执行：greeting=${config.greeting} retries=${config.retries} tags=${JSON.stringify(config.tags)} verbose=${config.verbose}`)
}

const greeterPlugin = Object.assign(greeter, { Config: configSchema })

// ---------------------------------------------------------------------------
// 3. 合法配置：缺失字段被默认值补齐
// ---------------------------------------------------------------------------

console.log('[3] 只给 greeting，其余让 schema 补默认值')

const fiber = root.plugin(greeterPlugin, { greeting: '你好' })
await fiber
console.log('    插件体拿到的完整配置：', JSON.stringify(fiber.config))
console.log('    ↑ retries / tags / verbose 都被 schema 的 default 补上了')

// 注意 `fiber.config` 是**校验后**的配置，而 `fiber._config` 是你传进去的原始值。
// 每次插件体被重新执行（依赖变化），config 都会重新解析一次。

// ---------------------------------------------------------------------------
// 4. 非法配置：插件体不执行，await 会 reject
// ---------------------------------------------------------------------------

console.log('\n[4] 非法配置（retries: 99 超出 max: 5）')

try {
  const bad = root.plugin(greeterPlugin, { retries: 99 })
  await bad
  console.log('    ⚠️ 竟然没抛错？不符合预期')
} catch (error) {
  if (error instanceof ValidationError) {
    console.log('    捕获到 ValidationError')
    console.log('    错误消息：')
    for (const line of error.message.split('\n')) console.log('      ' + line)
    console.log('    它是 TypeError 的子类吗？', error instanceof TypeError)
    console.log('    error.name =', error.name)
  } else {
    console.log('    捕获到别的错误：', error)
  }
}
console.log('    ↑ 注意上面还有一行 <日志 ...> error: ... —— 框架先记了日志再抛错')

// 类型不对也会被拦下。
// 同样用断言绕过编译期检查 —— 真实场景里这份数据来自 YAML，编译期看不见。
try {
  const wrongType = { retries: 'not a number' } as unknown as Parameters<typeof root.plugin>[1]
  await root.plugin(greeterPlugin, wrongType)
} catch (error) {
  if (error instanceof ValidationError) console.log('\n[4] 类型错误：', error.message.split('\n')[1]?.trim())
}

// ---------------------------------------------------------------------------
// 5. fiber.update()：改配置并重启插件
// ---------------------------------------------------------------------------
//
// 两个必须知道的细节：
//
//   ① 坏配置是**同步抛出**的（不进 restart），好配置则是"发射后不管" ——
//      update() 不会返回 Promise，它把 restart 丢在后台跑。
//      想等它生效，要再 `await fiber` 一次。
//
//   ② ⚠️ update() 在**校验之前**就已经把 _config 写成了新值
//      （见 cordis/src/fiber.ts:736-738）。
//      所以校验失败的那份坏配置会留在 _config 里，下次激活时再报一次。
//      实用建议：自己先校验一遍再 update。

console.log('\n[5] fiber.update()')

fiber.update({ greeting: '第二次', retries: 1, tags: ['a'], verbose: true })
await fiber // update 是异步的，要再等一次
console.log('    更新后 fiber.config =', JSON.stringify(fiber.config))

try {
  // 这里故意传一份类型就不对的配置。
  // TypeScript 当然会拦下来，所以我们用类型断言强行绕过 ——
  // 要验证的正是"运行时校验器也能拦住它"。在真实场景里，
  // 这份烂数据来自 YAML 文件，编译期根本看不见它。
  const badConfig = { retries: 'bad' } as unknown as Parameters<typeof fiber.update>[0]
  fiber.update(badConfig)
  console.log('    ⚠️ 坏配置竟然没同步抛错？')
} catch (error) {
  console.log('    坏配置是同步抛出的：', error instanceof ValidationError ? error.name : error)
}

// ---------------------------------------------------------------------------
// 6. 校验器长什么样：standard-schema 接口
// ---------------------------------------------------------------------------
//
// Cordis 内部就是用这个接口做校验的（cordis/src/fiber.ts:50 resolveConfig）：
//
//     const result = runtime.Config['~standard'].validate(config)
//     if ('then' in result) throw new TypeError('Async config validation is not supported')
//     if (result.issues) throw new ValidationError(result.issues)
//     return result.value
//
// 所以任何满足 standard-schema 的库都能用（zod、valibot…），
// 你也可以手写一个 —— 只要暴露 `~standard.validate`。

console.log('\n[6] 直接调用校验器')

const validate = configSchema['~standard'].validate as (input: unknown) => {
  value?: unknown
  issues?: readonly { message: string; path?: readonly (string | number)[] }[]
}

const ok = validate({ retries: 2 })
console.log('    合法输入 → value =', JSON.stringify(ok.value), '，issues =', ok.issues)

const notOk = validate({ retries: -1 })
console.log('    非法输入 → issues =', JSON.stringify(notOk.issues?.map((i) => ({ path: i.path, message: i.message }))))

// ---------------------------------------------------------------------------
// 7. 同一插件多实例、各自不同配置：ctx.intercept
// ---------------------------------------------------------------------------
//
// 有时服务需要"每个使用者看到不同的配置"。
// `ctx.intercept(name, config)` 给**之后**加载的插件叠一层该服务的配置，
// Service 通过 `[Service.resolveConfig]` 把它们从根到近合并起来。
//
// 入门的你只需要知道它存在、以及它是"配置注入"而不是"服务注入"。
// DSH 里 logger 的 level、loader 的 await 就用这个机制。

console.log('\n[7] 多实例各自配置')

for (const [index, greeting] of ['甲', '乙', '丙'].entries()) {
  const instance = root.plugin(greeterPlugin, { greeting, retries: index })
  await instance
  console.log(`    实例 ${index} 的 fiber.uid = ${instance.uid}，config.greeting = ${instance.config.greeting}`)
}

// ---------------------------------------------------------------------------
// 8. 小结：写插件时的配置检查清单
// ---------------------------------------------------------------------------
//
//   ✅ 每个可调的值都放进 Config，而不是硬编码 —— 用户才能在 patch 里改
//   ✅ 给每个字段写 .description()，DSH 的配置界面会用它
//   ✅ 该有默认值的都给 .default()，这样用户什么都不写也能跑起来
//   ✅ schema 只保证"类型和粗粒度范围"，业务约束（比如"必须 > 0"）在插件体里再查一次
//   ✅ 把配置当成**不可变**的读 —— 改配置的正确姿势是 fiber.update()
//   ❌ 不要在插件体里缓存"这次拿到的 config 一定还是这个值"：插件体会重跑，
//      每次都会重新解析一份

await root.fiber.dispose()

console.log('\n阶段 2-05 结束。下一步：npm run s2:06')
