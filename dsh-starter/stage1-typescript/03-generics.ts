/**
 * 阶段 1-03：泛型、工具类型与"可辨识联合"
 *
 * 运行：npm run s1:03
 *
 * Cordis 的公开 API 大量使用泛型（`Service<T>`、`Inject<M>`、`Awaitable<T>`），
 * 读懂这一节，你才有能力读 `cordis/src/*.ts`。
 */

// ---------------------------------------------------------------------------
// 1. 泛型函数
// ---------------------------------------------------------------------------
//
// Java 的泛型是"擦除"的，运行时拿不到 T；TS 的泛型**也是**擦除的。
// 但 TS 多了"类型推导"：绝大多数情况你不需要像 Java 那样显式写 <String>。

function identity<T>(value: T): T {
  return value
}

// 调用时不写 <T>，TS 从实参推导出来
const n = identity(42) // number
const s = identity('hi') // string
console.log('[1] 泛型函数：', n, s)

// 约束：T 必须满足某个形状。语法是 `T extends X`。
// 注意这个 extends 不是"继承"，而是"必须兼容/可赋值给"。
function longest<T extends { length: number }>(a: T, b: T): T {
  return a.length >= b.length ? a : b
}
console.log('[1] 泛型约束：', longest('hello', 'hi'), longest([1, 2, 3], [1]))

// 默认类型参数
function wrap<T = string>(value: T): { value: T } {
  return { value }
}
console.log('[1] 默认类型参数：', wrap('x'), wrap(1))

// ---------------------------------------------------------------------------
// 2. 泛型接口 / 泛型类
// ---------------------------------------------------------------------------

interface Box<T> {
  get(): T
  map<U>(fn: (value: T) => U): Box<U>
}

// 这是 Cordis 里 `Awaitable<T>` 那类辅助类型的典型形态。
type Awaitable<T> = T | Promise<T>

// 泛型类：和 Java 的 `class Box<T>` 几乎一样
class Ref<T> {
  // 显式声明字段 + 构造函数里赋值。
  // 不用 `constructor(public current: T)` 那种"参数属性"简写——它是不可擦除语法，
  // Node 直接跑 .ts 时会报错。（tsconfig 的 erasableSyntaxOnly 会替你拦住。）
  current: T

  constructor(initial: T) {
    this.current = initial
  }

  set(next: T): void {
    this.current = next
  }
}

const ref = new Ref<number>(1)
ref.set(2)
console.log('[2] 泛型类：', ref.current)

// ---------------------------------------------------------------------------
// 3. keyof / typeof / 索引访问 —— 从已有类型里"算"出新类型
// ---------------------------------------------------------------------------
//
// 这是 TS 比 Java 泛型强大的地方：类型层面可以做运算。

interface User {
  id: number
  nickname: string
  admin: boolean
}

// keyof T：取出 T 的所有字段名，得到一个字符串字面量联合
type UserKey = keyof User // 'id' | 'nickname' | 'admin'

// T[K]：索引访问类型，取出某个字段的类型
type IdType = User['id'] // number

// typeof：注意！在**类型位置**上，typeof 取的是"某个变量的类型"
const sampleUser: User = { id: 1, nickname: 'a', admin: false }
type SampleUser = typeof sampleUser // User

function getField<T, K extends keyof T>(obj: T, key: K): T[K] {
  return obj[key]
}
console.log('[3] keyof/索引访问：', getField(sampleUser, 'nickname'))

// 把上面的类型名打出来，纯粹为了让 tsc 检查它们（运行时是 undefined）
const keyNames: UserKey[] = ['id', 'nickname', 'admin']
const idValue: IdType = 5
const alsoUser: SampleUser = sampleUser
console.log('[3] 类型别名只是编译期概念：', keyNames.length, idValue, alsoUser.id)

// ---------------------------------------------------------------------------
// 4. 内置工具类型：不写一行"实现"就造出新类型
// ---------------------------------------------------------------------------
//
// 这些是 TypeScript 标准库自带的，日常使用频率极高。

type PartialUser = Partial<User> // 所有字段变可选
type RequiredUser = Required<PartialUser> // 所有字段变必填
type PublicUser = Omit<User, 'admin'> // 去掉某些字段
type JustId = Pick<User, 'id'> // 只保留某些字段
type ReadonlyUser = Readonly<User> // 所有字段变 readonly
type UserMap = Record<string, User> // 字典类型
type MaybeUser = User | null | undefined
type NonNullUser = NonNullable<MaybeUser> // 去掉 null/undefined

// 常用的还有：
//   ReturnType<typeof fn>     取函数返回值类型
//   Parameters<typeof fn>     取函数参数类型（元组）
//   Awaited<Promise<T>>       取 Promise 解开后的类型
//   InstanceType<typeof C>    取类的实例类型

function makeUser(id: number): User {
  return { id, nickname: `u${id}`, admin: false }
}
type MadeUser = ReturnType<typeof makeUser>
type MadeArgs = Parameters<typeof makeUser>
type Unwrapped = Awaited<Promise<MadeUser>>

const partial: PartialUser = { id: 1 }
const publicUser: PublicUser = { id: 1, nickname: 'a' }
const userMap: UserMap = { a: sampleUser }
const args: MadeArgs = [7]
const unwrapped: Unwrapped = makeUser(7)
console.log('[4] 工具类型：', partial, publicUser, Object.keys(userMap), args, unwrapped.nickname)

// ---------------------------------------------------------------------------
// 5. 可辨识联合（discriminated union）+ 穷尽检查
// ---------------------------------------------------------------------------
//
// 这是 TS 里最重要的建模手法，没有之一。
// Cordis 的事件、DSH 的工具结果、会话事件全都长这个样子：
// 一个公共的"标签字段"（通常是 type/kind），加一组互不相同的分支。
//
// 好处：你可以对每个分支单独处理，TS 会保证你**不漏掉任何一个分支**。

type Shape =
  | { kind: 'circle'; radius: number }
  | { kind: 'square'; side: number }
  | { kind: 'rect'; width: number; height: number }

function area(shape: Shape): number {
  switch (shape.kind) {
    case 'circle':
      return Math.PI * shape.radius ** 2
    case 'square':
      return shape.side ** 2
    case 'rect':
      return shape.width * shape.height
    default: {
      // 穷尽检查：如果未来给 Shape 加了新分支而忘了在这里处理，
      // 下面这行会**编译报错**（因为 shape 不再是 never）。
      // 这比 Java 的 switch + 默认抛异常更可靠，也不会漏到运行时。
      const exhaustive: never = shape
      throw new Error(`未处理的分支: ${JSON.stringify(exhaustive)}`)
    }
  }
}

console.log('[5] 可辨识联合：', area({ kind: 'circle', radius: 1 }), area({ kind: 'square', side: 2 }), area({ kind: 'rect', width: 2, height: 3 }))

// ---------------------------------------------------------------------------
// 6. any / unknown / never —— 三个容易混淆的类型
// ---------------------------------------------------------------------------
//
// any      ：关掉类型检查。任何操作都合法。**能不用就不用**。
// unknown  ：安全的 any。可以赋给任何变量，但你不能对它做任何操作，
//            必须先收窄。适合表示"来自外部的、我还不知道是什么的数据"。
// never    ：不可能存在的值。函数的返回值类型是 never 表示它永远不返回
//            （抛异常或死循环）。上面穷尽检查就用到它。
//
// 从 Python 类比：any ≈ 完全不看类型；unknown ≈ Any 但强制你做 isinstance 检查。

function parseJson(text: string): unknown {
  return JSON.parse(text)
}

const parsed = parseJson('{"a":1}')
if (typeof parsed === 'object' && parsed !== null && 'a' in parsed) {
  console.log('[6] unknown 收窄后使用：', (parsed as { a: number }).a)
}

function fail(message: string): never {
  throw new Error(message)
}

try {
  fail('演示 never')
} catch (error) {
  // 注意：strict 模式下 catch 到的值是 unknown，不是 any。
  // 这是 TS 4.4 之后的行为，逼你像 Python 一样先判断异常类型。
  if (error instanceof Error) {
    console.log('[6] catch 到 unknown：', error.message)
  }
}

console.log('\n阶段 1-03 结束。下一步：npm run s1:04')
