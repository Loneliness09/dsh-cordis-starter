# TypeScript 速查表（Python / Java 视角）

这张表是**查阅用**的，不是教程。想按顺序学请看 [`stage1-typescript/`](../stage1-typescript/)。

---

## 1. 类型系统总览

| 概念 | Python | Java | TypeScript |
|---|---|---|---|
| 类型何时存在 | 运行时（对象有类型） | 运行时（字节码保留类型） | **仅编译期**，运行时完全擦除 |
| 类型检查 | 可选（mypy/pyright） | 编译期强制 | 编译期强制 |
| 变量有类型吗 | 否，值才有 | 是 | 否，值才有（标注只是"这个变量以后只能装这个类型"） |
| 名义/结构 | 鸭子类型 | 名义类型 | **结构类型**（形状对就兼容） |
| 空值 | `None` | `null` | `null` + `undefined`，strict 下必须判空 |
| 泛型 | `TypeVar` / `Generic[T]` | `List<T>`，擦除 | `<T>`，擦除 + 类型推导 |
| 类型运算 | 基本没有 | 基本没有 | `keyof`、`typeof`、条件类型、映射类型 |
| 接口 | `Protocol` / ABC | `interface` | `interface`（可声明合并） |

---

## 2. 语法对照

### 2.1 变量与函数

```python
# Python
name: str = "dsh"
def greet(who: str, times: int = 1) -> str:
    return f"hi {who}" * times
```
```java
// Java
String name = "dsh";
String greet(String who, int times) { return "hi " + who; }
```
```ts
// TypeScript
const name: string = 'dsh'
function greet(who: string, times: number = 1): string {
  return `hi ${who}`.repeat(times)
}
```
- 类型写在**后面**（`who: string`），返回值类型在括号后（`: string`）。这一点像 Python 的 `def f(x: int) -> str:`。
- 没有 `int`/`float`/`double` 之分，统一是 `number`。
- 参数默认值 `times: number = 1` 让参数变成可选。
- 模板字符串用反引号 + `${}`，等价于 Python 的 f-string。

### 2.2 容器类型

| 用途 | Python | Java | TypeScript |
|---|---|---|---|
| 列表 | `list[int]` | `List<Integer>` | `number[]` 或 `Array<number>` |
| 字典 | `dict[str, int]` | `Map<String,Integer>` | `Record<string, number>` |
| 定长元组 | `tuple[str, int]` | 无 | `[string, number]` |
| 集合 | `set[int]` | `Set<Integer>` | `Set<number>` |
| 可空 | `Optional[int]` | `Integer`（可 null） | `number \| undefined` |
| 任意 | `Any` | `Object` | `unknown`（安全） / `any`（不安全） |
| 不可变 | `Final` / frozen | `final` | `readonly`（字段）/ `Readonly<T>`（全部字段） |

### 2.3 类

```ts
class Client implements Endpoint {
  readonly url: string          // 字段声明（Java 也必须声明；Python 通常写在 __init__）
  #secret = 'x'                 // JS 真私有字段，运行时不可访问（Java/Python 都没有等价物）
  private cache = new Map()     // TS 私有：仅编译期，运行时照样能被访问

  constructor(url: string) {
    this.url = url              // this 不会自动赋值，必须显式写（Python 的 self 也是）
  }

  get info(): string { return this.url }   // getter：访问时不加括号
  override toString(): string { return this.url }  // noImplicitOverride 下必须写 override
}
```
- `this` 相当于 Python 的 `self`，但是**隐式参数**，不用写在参数列表里。
- ❗ **不要写** `constructor(private url: string)` 这种"参数属性"简写——它是不可擦除语法，`node --experimental-strip-types` 会拒绝。
- `implements` 只是让编译器**帮你检查**；不写也能用（结构类型）。
- 抽象类用 `abstract class`，和 Java 一致。

### 2.4 联合类型与收窄

| 需求 | TypeScript 写法 |
|---|---|
| 多选一 | `type Id = number \| string` |
| 字面量限定 | `type Method = 'GET' \| 'POST'` |
| 判类型 | `typeof x === 'number'` / `x instanceof Foo` / `Array.isArray(x)` |
| 判字段 | `'key' in obj` |
| 判空 | `x === null` / `x == null`（同时覆盖 null 和 undefined） |
| 断言 | `x as Foo`（不检查，慎用） |
| 安全断言 | `x satisfies Foo`（检查但仍保留推导出的窄类型） |
| 不可达检查 | `const _never: never = x`（穷尽 switch 用） |

### 2.5 模块

```ts
import { Context, Service } from '@deepseek-ai/cordis'   // 命名导入（推荐）
import type { Context } from '@deepseek-ai/cordis'       // 仅类型，运行时不产生 import
import * as cordis from '@deepseek-ai/cordis'            // 命名空间导入
import { TinyContext, type Context } from './x.ts'       // 混用，逐项标 type
export function apply(ctx: Context) {}                   // 命名导出
export default class MyPlugin {}                         // 默认导出
export type { Foo }                                      // 仅导出类型
```
- 相对导入**必须带扩展名**（本项目里写 `.ts`）。这是 Node ESM 的硬性要求。
- `verbatimModuleSyntax: true` 时，**只要一项只当类型用，就必须标 `type`**，否则运行时 import 会失败。

### 2.6 异步

| 需求 | TypeScript |
|---|---|
| 声明异步函数 | `async function f(): Promise<T>` |
| 等待 | `await promise`（只能在 async 函数或 ESM 顶层用） |
| 全部并行 | `await Promise.all([a, b])` |
| 并行且不抛 | `await Promise.allSettled([a, b])` |
| 首个定型 | `Promise.race([a, b])` |
| 首个成功 | `Promise.any([a, b])` |
| 延迟 | `new Promise(r => setTimeout(r, ms))` |
| 取消 | `AbortController` + `signal`（协作式，被调用方必须主动检查） |

---

## 3. 那些让 Python/Java 开发者最容易栽的坑

| # | 现象 | 原因 | 正确做法 |
|---|---|---|---|
| 1 | `ReferenceError: Cannot access 'X' before initialization` | `const`/`let` 有"暂时性死区"，不像 Python 的 `NameError` 那么晚才报 | 声明放使用之前 |
| 2 | 运行时 `SyntaxError: Unexpected identifier` | 用了不可擦除语法（`enum`、`namespace`、参数属性） | 看 [阶段 1-05](../stage1-typescript/05-modules-and-augmentation.ts) 的清单；靠 `erasableSyntaxOnly` 提前拦截 |
| 3 | `does not provide an export named 'X'` | 把接口当值导入了 | 改成 `import type { X }` |
| 4 | `'x' is possibly 'undefined'` | strict 空值检查 | 用 `??`、`?.` 或先 `if (x === undefined) return` |
| 5 | 改了对象，界面上没变 | JS 对象是引用，但很多框架靠**引用相等**判变化 | 造新对象（展开运算符 `{ ...old, k: v }`）而不是 mutate |
| 6 | 循环里 `await` 很慢 | 串行等待 | 先 `map` 出全部 Promise，再 `Promise.all` |
| 7 | `this` 是 `undefined` | `function` 的 `this` 由调用方式决定，不是定义位置 | 用箭头函数 `() => {}`（`this` 取外层） |
| 8 | 数字比较出错 | `0.1 + 0.2 !== 0.3`（IEEE 754，Python 也一样） | 用容差比较，或整数化 |
| 9 | `==` 的诡异行为 | `==` 会做隐式转换 | **永远用 `===`** |
| 10 | 对象键顺序/遍历 | `for...in` 遍历原型链上的键 | 用 `Object.keys()` / `for...of Object.entries()` |
| 11 | `await` 一个不是 Promise 的值 | 合法但会多一个微任务 | 无所谓，但别指望它变成同步 |
| 12 | 忘了 `await` | 静默地拿到一个 Promise 对象，后面报奇怪的错 | 开 `no-floating-promises` 类检查（本项目未启用，靠自觉） |

---

## 3.5 我们在写这个项目时**真的撞上**的坑

下面六条不是从文档抄的，是实打实花了时间才定位出来的。
它们有个共同特点：**报错信息和真正的原因完全不沾边**。

### ① 块注释里的 `*/` —— `**/` 会提前结束注释

```ts
/**
 * 官方源码里的 `lib/types/** /*.d.ts` 没有被打包进来   ← 把中间的空格去掉试试
 */
```

`**/` 里的第二个 `*` 加上 `/` 就是 `*/`，注释在那一行就结束了。
于是后面的中文变成"代码"，你会看到一堆莫名其妙的错误：
`Expression expected`、`Module declaration names may only use ' or " quoted strings`，
最后在**文件末尾**报 `Unterminated template literal`（因为某个反引号开了模板字符串却没闭合）。

**识别特征**：报错位置在注释里，且最后一个错误在文件最后一行。

**修法**：注释里别写 `**/`。拆开写（`lib/types 下的 .d.ts`）或用别的措辞。

### ② `Object.assign(fn, { name: 'x' })` 运行时报错

```
TypeError: Cannot assign to read only property 'name' of function '(ctx) => { ... }'
```

函数的 `name` 属性是**只读**的（`writable: false`），而 `Object.assign` 用 `[[Set]]` 写入。
ESM 是严格模式，所以直接抛错。`inject`、`Config` 这些**新**属性不受影响，只有
`name`（和 `length`、`prototype`）会炸。

```ts
// 三种可用写法
Object.defineProperty(fn, 'name', { value: 'my-plugin' })  // ① 改
function myPlugin(ctx: Context) { }                        // ② 函数声明自带 name
ctx.plugin({ name: 'my-plugin', inject: [], apply(ctx) {} }) // ③ 对象插件
```

### ③ `await` 会把 thenable 拆成普通对象

Cordis 的 `ctx.plugin()` 返回一个"既是 Fiber 又是 PromiseLike"的包装对象。
`await` 它之后，你拿到的是**真 Fiber**，而真 Fiber **没有 `.then`**：

```ts
const fiber = ctx.plugin(MyPlugin)
await fiber              // ✅ 等装载完成
await fiber              // ⚠️ 静默空操作 —— fiber 不是 thenable
```

**后果**：你以为在等，其实没等。我们踩到过一次：
`fiber.update(bad)` 之后 `await fiber` 没等，状态还在 LOADING 就又 update，
最后以一个未处理的 ValidationError 退出（exit 1）。

**修法**：需要再次等待时用 `await fiber.await()`，或者保留 `ctx.plugin()` 的返回值。

### ④ 生成器 effect 的 `return` 值：运行时收、类型不收

```ts
ctx.effect(function* () {
  yield () => cleanup1()
  return () => cleanup2()      // ⚠️ strict 下 TS2769
})
```

运行时会**连生成器的 return 值也当 disposer 收下**
（`cordis/src/fiber.ts:376-382` 会迭代到 `result.done`），
但公开类型是 `Iterable<Disposable, void, void>` —— 只允许 `return void`。

**修法**：统一用 `yield`。既通过类型检查，语义也更直观（`return` 的清理函数顺序最靠后，
容易看错）。

### ⑤ 日志不打印 ≠ 没发生

Cordis 的默认 logger **只把消息 push 进内存 buffer**，不输出到控制台。
所以在"配置校验失败"这种场景下，框架先 `logger.error` 记一笔再抛错，
而你什么都看不到。

```ts
root.logger.exporter({
  export(message) { console.log(`<${message.name}> ${message.level}: ${message.args.join(' ')}`) },
})
```

### ⑥ 在 PowerShell 里往返 UTF-8 文件会毁掉中文

```powershell
# ❌ 这样会把中文全部压成乱码
(Get-Content file.ts -Raw) -replace 'a','b' | Set-Content file.ts

# ✅ 显式指定编码，读和写都要
$t = [System.IO.File]::ReadAllText($path, [System.Text.UTF8Encoding]::new($false))
$t = $t.Replace('a','b')
[System.IO.File]::WriteAllText($path, $t, [System.Text.UTF8Encoding]::new($false))
```

`Get-Content` 默认按系统 ANSI 代码页解码（中文 Windows 上是 GBK），
所以 UTF-8 的中文会被解读成乱码，再写回去就是**永久的**损坏。
我们在改一个中文注释密集的文件时就是这样把文件弄坏的。

**教训**：在 Windows 上处理含非 ASCII 的源文件，要么用编辑器的编辑工具，
要么显式指定 UTF-8；别用 `Get-Content | Set-Content` 管道。

---

## 4. 本项目的三条硬约束

1. **只写可擦除语法。** 靠 `tsconfig.json` 里的 `erasableSyntaxOnly: true` + `node --experimental-strip-types` 双重保证。
2. **相对导入带 `.ts` 扩展名。** Node ESM 的要求，没有例外。
3. **只当类型用的东西必须标 `type`。** 因为我们开 `verbatimModuleSyntax: true`，它能让"类型擦除"这条规则在编译期就被验证，而不是运行时才炸。

这三条都不是 Cordis 的怪癖，而是"用 Node 原生跑 TypeScript"的代价。等到你给插件加构建步骤（阶段 3 的做法），约束 1、2 就会消失——但先理解它们，你会更清楚 TypeScript 到底做了什么。

---

## 5. 怎么查一个类型/一个 API

| 想知道 | 命令 |
|---|---|
| 整个项目的类型错误 | `npm run check` |
| 框架某个类型怎么定义的 | 打开 `reference/deepseek-harness/vendor/cordis/src/*.ts`（**真 TS 源码**） |
| DSH 某个包的公开 API | 读该包的 `README.zh.md`（每个包都带中文文档），在 `reference/deepseek-harness/packages/<分组>/<包名>/` 下 |
| 某个 Service / Event 的确切方法 | 读 `reference/deepseek-harness/packages/extensions/tool-cordis/src/api-catalog.ts`（生成器源码）<br>或 `reference/dsh-packages/dsh-tool-cordis/lib/types/api-catalog.js`（0.2.0 里已生成好的 609 KB 目录，更好搜） |
| 某个包在 DSH 里怎么接线 | `reference/deepseek-harness/packages/bundle/base/cordis.patch.yml` 和 `packages/bundle/web-app/cordis.patch.yml` |
| 某个设计为什么这么做 | `reference/deepseek-harness/.agents/notes/` —— 4207 篇设计文档，按 `archived/implemented/proposed/rejected` 分类，1402 篇有中文 |
