/**
 * 阶段 1-01：值、类型与"结构化类型"
 *
 * 运行：npm run s1:01
 *
 * 【最重要的一句话】
 * TypeScript 的类型在运行时**完全不存在**——它们只存在于编译期/编辑器里。
 * 我们用 `node --experimental-strip-types` 运行本文件时，Node 只是把类型标注
 * 像注释一样"擦掉"，剩下的就是普通 JavaScript。
 *
 * 【给 Python / Java 开发者的映射】
 *   TS 的类型标注      ≈ Python 的 type hints（但会被真正检查）
 *   TS 的 interface    ≈ Java 的 interface，但不需要 implements（见下）
 *   TS 的编译期检查     ≈ Java 编译器，只不过它有类型推导，绝大多数标注可以省略
 *   JS 的运行时        ≈ 动态类型，和 Python 一样（变量没有类型，值才有）
 */

// ---------------------------------------------------------------------------
// 1. 三种声明方式：let / const / 类型标注
// ---------------------------------------------------------------------------

// JS 和 Python 一样是动态类型：类型跟着"值"走，不跟着"变量"走。
let count = 0 // 推导为 number
const name = 'dsh' // 推导为字面量类型 'dsh'（不是 string！）

// 显式标注写在变量名后面，用冒号。这点和 Python 的 `x: int = 0` 很像。
let label: string = 'harness'

console.log('[1] 类型推导：', { count, name, label })

// ---------------------------------------------------------------------------
// 2. 基础类型 & 与 Java/Python 的对照
// ---------------------------------------------------------------------------

const anInt: number = 42 // 注意：没有 int / float / double 之分，全是 number
const aBigInt: bigint = 42n // 需要超过 2^53 的整数时才用
const aString: string = 'hi' // 单引号双引号反引号都行；没有 char
const aBool: boolean = true
const nothing: null = null
const missing: undefined = undefined

// 数组：两种写法完全等价。TS 社区更常用第一种。
const nums: number[] = [1, 2, 3]
const numsAlt: Array<number> = [4, 5, 6]

// 元组：固定长度 + 固定每项类型。Java 没有，Python 的 tuple 更接近。
// 返回多值时非常实用，不需要像 Java 那样专门造一个类。
const pair: [string, number] = ['age', 30]

// 对象类型：直接描述"这个对象有哪些字段"。
// 这就是 TS 的核心——类型描述的是"值的形状"，不是"值的身份"。
const user: { id: number; nickname: string } = { id: 1, nickname: 'jarvis' }

console.log('[2] 基础类型：', {
  anInt,
  aBigInt: aBigInt.toString(),
  aString,
  aBool,
  nothing,
  missing,
  nums,
  numsAlt,
  pair,
  user,
})

// ---------------------------------------------------------------------------
// 3. 结构化类型（structural typing）—— 最反直觉、也最关键的一点
// ---------------------------------------------------------------------------
//
// Java 是**名义类型**：只要类名/接口名对不上，哪怕长得一模一样也不兼容。
// TS 是**结构化类型**：只要形状对得上就兼容，名字无关紧要。
//
// 所以下面这段在 TS 里完全合法，在 Java 里则必须显式 implements。

interface HasName {
  name: string
}

// 注意：Dog 从来没有写过 implements HasName。
class Dog {
  name = 'wangcai'
}

const hasName: HasName = new Dog() // ✅ 合法！因为 Dog 的形状满足 HasName
console.log('[3] 结构化类型：Dog 无需 implements 就能当 HasName 用 →', hasName.name)

// ---------------------------------------------------------------------------
// 4. 联合类型与收窄（narrowing）—— TS 里最常写的一类代码
// ---------------------------------------------------------------------------
//
// Python 用 `Union[int, str]`；TS 用竖线 `number | string`。
// 好处是：TS 的控制流分析能在 if 里自动"收窄"类型，你不需要 cast。

type Id = number | string

function formatId(id: Id): string {
  // 在这里 id 的类型是 number | string
  if (typeof id === 'number') {
    // 在这个分支里，TS 已经知道 id 一定是 number
    return `num-${id.toFixed(0)}`
  }
  // 走到这里，TS 推导出 id 一定是 string
  return `str-${id.toUpperCase()}`
}

console.log('[4] 联合类型收窄：', formatId(7), formatId('abc'))

// `typeof` 只是收窄手段之一，可用的还有：
//   Array.isArray(x)      → x is any[]
//   x === null            → 排除 null
//   'key' in obj          → 判断字段是否存在
//   x instanceof Foo      → 判断类
// 这个能力在 Python 里要靠 mypy 的 TypeGuard 手工写，TS 是内置的。

// ---------------------------------------------------------------------------
// 5. 可选字段与"严格空值"
// ---------------------------------------------------------------------------
//
// 打开 strict 后，TS 的行为接近 Java 的 Optional / Kotlin 的可空类型：
// null 和 undefined 不能被当作别的类型用，必须先判空。
//
// 注意 ? 和 Python 的 `Optional[str]` 一个意思，但写法在字段名后面。

interface Config {
  host: string
  port?: number // 可选：类型是 number | undefined
}

function describe(cfg: Config): string {
  // cfg.port 可能是 undefined，所以不能直接参与运算。
  // `??` 是"空值合并"：左边是 null/undefined 才取右边。
  // 它和 Python 的 `or` 不同：`0 ?? 80` 得到 0，而 `0 or 80` 在 Python 里得到 80。
  const port = cfg.port ?? 80
  return `${cfg.host}:${port}`
}

console.log('[5] 可选字段：', describe({ host: 'localhost' }), describe({ host: 'localhost', port: 8080 }))

// 可选链 ?. ：左边是 null/undefined 就直接短路成 undefined，不报错。
const maybeUser: { profile?: { email: string } } = {}
console.log('[5] 可选链：', maybeUser.profile?.email) // undefined，不抛异常

// ---------------------------------------------------------------------------
// 6. type vs interface：该用哪个？
// ---------------------------------------------------------------------------
//
// 两者 95% 的场景可以互换。经验法则：
//   - 描述"对象的形状"（尤其是要给外部模块扩展时）→ interface
//   - 描述联合类型、元组、函数签名、给已有类型起别名 → type
//
// 关键差异：interface 可以被"声明合并"（同名的多个 interface 会自动合并），
// type 不能。Cordis 正是靠这一点把 `ctx.tools` 注入到 Context 类型里的
// —— 阶段 1-05 和阶段 2 会反复用到这个机制。

type Point = { x: number; y: number }
interface PointLike {
  x: number
  y: number
}

const p1: Point = { x: 1, y: 2 }
const p2: PointLike = p1 // 结构相同，互相兼容
console.log('[6] type 与 interface 互通：', p1, p2)

console.log('\n阶段 1-01 结束。下一步：npm run s1:02')
