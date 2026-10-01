/**
 * 阶段 1-02：接口、类与函数
 *
 * 运行：npm run s1:02
 *
 * 本文件聚焦"TS 里写类"和 Java 的差异，以及 Cordis 插件作者最常用的几种写法。
 */

// ---------------------------------------------------------------------------
// 1. interface：只描述形状，不产生任何运行时代码
// ---------------------------------------------------------------------------
//
// 关键点：interface 在编译后**完全消失**。它不像 Java 的 interface 那样
// 会在字节码里留下类型信息，也不参与运行时的方法分派。

interface Endpoint {
  readonly url: string // readonly：赋值后不能再改（仅编译期检查）
  method: 'GET' | 'POST' // 字面量联合类型：只能取这两个字符串之一
  retries?: number // 可选字段
  headers: Record<string, string> // Record<K, V> ≈ Java 的 Map<K, V> 的类型版
}

const endpoint: Endpoint = {
  url: 'https://example.com',
  method: 'GET',
  headers: { accept: 'application/json' },
}

// endpoint.url = 'x'   // ❌ 编译报错：Cannot assign to 'url' because it is a read-only property
// endpoint.method = 'PUT'  // ❌ 编译报错：'PUT' 不在 'GET' | 'POST' 里
console.log('[1] interface 描述的对象：', endpoint)

// ---------------------------------------------------------------------------
// 2. class：TS 的类和 Java 的类最像，但有几个重要差异
// ---------------------------------------------------------------------------

class HttpClient implements Endpoint {
  readonly url: string
  method: 'GET' | 'POST' = 'GET'
  headers: Record<string, string> = {}
  retries = 0

  // ❗ 注意这里：TS 允许 `constructor(private url: string)` 这种"参数属性"简写，
  //    但那属于**不可擦除语法**——Node 直接跑 .ts 时无法处理，会被报错拒绝。
  //    所以本项目用最朴素的写法：先声明字段，再在构造函数里赋值。
  //    （tsconfig 里的 "erasableSyntaxOnly": true 就是用编译器帮你守住这条线。）
  //
  //    参数属性长这样，**本项目不要用**：
  //        constructor(private readonly url: string) { super() }

  constructor(url: string, retries = 3) {
    this.url = url
    this.retries = retries
  }

  // 访问修饰符：public（默认）/ private / protected
  // 和 Java 基本一致，但**只是编译期检查**，运行时谁都拦不住你。
  private describeRetries(): string {
    return `retries=${this.retries}`
  }

  protected tag(): string {
    return `[${this.method} ${this.url}]`
  }

  // 真·私有字段：用 # 前缀。这是 JS 语言本身的特性，**运行时**真的访问不到。
  // 适合放不希望被外部碰到的内部状态。Java 没有等价物。
  #secret = 'token-abc'
  secretLength(): number {
    return this.#secret.length
  }

  get info(): string {
    // getter：写法和 Java 的 getter 不同，调用时不用加括号
    return `${this.tag()} ${this.describeRetries()}`
  }
}

const client = new HttpClient('https://api.example.com')
console.log('[2] 类实例：', client.info, '| secret 长度:', client.secretLength())

// `implements` 只是"检查你有没有满足这个形状"。
// 因为 TS 是结构化类型，即使不写 implements，只要形状对得上就兼容；
// 写 implements 的价值是让编译器**主动帮你检查**，避免默默写错。
const asEndpoint: Endpoint = client
console.log('[2] 类实例当 interface 用：', asEndpoint.url, asEndpoint.method)

// ---------------------------------------------------------------------------
// 3. 抽象类：和 Java 几乎一样
// ---------------------------------------------------------------------------

abstract class Storage {
  abstract read(key: string): string | undefined
  abstract write(key: string, value: string): void
  // 抽象类可以提供具体实现（接口做不到这点，因为接口没有运行时代码）
  exists(key: string): boolean {
    return this.read(key) !== undefined
  }
}

class MemoryStorage extends Storage {
  // Map 就是 JS 内置的字典，≈ Python 的 dict / Java 的 HashMap
  #data = new Map<string, string>()

  // override 关键字是可选的，但 tsconfig 开了 noImplicitOverride 就变成必须的。
  // 它的作用是防止"父类改了方法名，子类悄悄变成新方法"这种 bug。
  override read(key: string): string | undefined {
    return this.#data.get(key)
  }

  override write(key: string, value: string): void {
    this.#data.set(key, value)
  }
}

const store = new MemoryStorage()
store.write('k', 'v')
console.log('[3] 抽象类：', store.read('k'), '存在?', store.exists('k'), '不存在?', store.exists('nope'))

// ---------------------------------------------------------------------------
// 4. 函数：TS 的箭头函数与 this
// ---------------------------------------------------------------------------
//
// 本项目里你会大量看到箭头函数 `(x) => ...`。
// 它和 Python 的 lambda 像，但**可以写多行**，而且不绑定自己的 this
// —— 也就是说箭头函数里的 this 永远是"定义时外层作用域的 this"。
//
// 这一点对 Cordis 插件很重要：你会写出这种代码
//     ctx.on('agent/created', (agent) => { /* 这里的 ctx 仍是外层插件的 ctx */ })
// 如果写成 `function (agent) { ... }`，this 就不再指向外层了。

function withDefault(a: number, b: number = 10, ...rest: number[]): number {
  // b 带默认值 → 可选；rest 是可变参数 → 相当于 Java 的 int... 
  return a + b + rest.reduce((sum, n) => sum + n, 0)
}

console.log('[4] 函数参数：', withDefault(1), withDefault(1, 2), withDefault(1, 2, 3, 4))

// 函数重载：写多个"只有签名没有实现"的声明，最后跟一个宽松的实现。
// 这些签名声明会在编译后消失，所以是可擦除语法。
function firstOf(value: string): string
function firstOf(value: number[]): number
function firstOf(value: string | number[]): string | number {
  // return typeof value === 'string' ? value.charAt(0) : (value[0] ?? 0)
  return typeof value === 'string' ? value.charAt(0) : (value[0] ?? 0)

}
console.log('[4] 重载：', firstOf('hello'), firstOf([9, 8, 7]))

// ---------------------------------------------------------------------------
// 5. 那些"看起来像 Java、其实不一样"的地方
// ---------------------------------------------------------------------------

// ① 没有方法重载的运行时支持：上面的重载只是类型层面的收窄，
//    运行时只有一个函数体，参数个数不对也不会报错。

// ② 没有多重继承，但可以用 interface 组合多个形状：
interface Readable {
  read(key: string): string | undefined
}
interface Writable {
  write(key: string, value: string): void
}
interface ReadWritable extends Readable, Writable {} // interface 可以多继承

const rw: ReadWritable = store
rw.write('a', 'b')
console.log('[5] interface 多继承：', rw.read('a'))

// ③ 类字段有"初始化顺序"，且字段初始化发生在构造函数体之前。
//    所以不要在字段初始化里引用还没赋值的构造函数参数。

// ④ 结构类型让"鸭子类型"在编译期就成立，IDE 会提示你缺哪个字段，
//    比 Python 运行时才发现 AttributeError 友好得多。

console.log('\n阶段 1-02 结束。下一步：npm run s1:03')
