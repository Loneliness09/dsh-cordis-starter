# 源码阅读地图

**先读哪个文件、每个文件该看什么、哪些地方容易读错。**

本文件里的路径都相对 **`reference/deepseek-harness/`**（真 TypeScript 源码，
`0.2.3-alpha.2`）。`reference/` 在**仓库外面**，由 `npm run fetch-source` 生成 ——
所以全文只用**代码字体给路径、不做 Markdown 链接**：指向仓库外的链接在 GitHub 上
必然 404，换个克隆位置还会失效。

- `reference/deepseek-harness/` —— **读**用（真 TS + 4207 篇设计文档）
- `reference/dsh-packages/` —— **跑**用（asar 解出的 `0.2.0-rc.2` 编译产物，
  `node_modules` 的 junction 指向它）

> 📦 **先准备源码再读。** 没跑过 `npm run fetch-source` 的话，下面提到的文件都不存在。
> 想点开看，把路径复制到编辑器里；不要期待这里出现可点的链接。

> ⚠️ **关于行号**
> 表格第一列的行号是在 **`0.2.0-rc.2`** 上测的。克隆版 `0.2.3-alpha.2` 有漂移，
> 最狠的 `fiber.ts` 差了近 90 行（754 → 842 行）。
> 所以**定位请以第二列里的符号名为准**（`extend()`、`_refresh()` 这种，同名基本只有一处），
> 按符号搜比按行号跳稳。
> 常用锚点在克隆里的**确切行号**见文末[附录三](#anchor-table)。
>
> 两版之间还有 API 变动（比如 `Service.resolveConfig` 改名了），
> 见文末[附录四](#version-diff)。

阅读顺序不是字母序，而是**依赖序**：后面的文件建立在前面之上。
按这个顺序读，每一步都只需要理解一个新概念。

---

## 第 0 步：先建立正确的心理模型

在读任何代码之前，先把这五句话记住。它们能解释后面 90% 的"为什么这么写"。

1. **Context 是个 Proxy。** `ctx.foo` 不是普通属性访问，它走 `ReflectService.handler.get`。
   整个框架最反直觉的行为都来自这一条。

2. **读 `ctx.svc` 拿到的不是原对象，是一层 traceable Proxy。**
   目的是让服务方法里的 `this.ctx` 指向**调用者**而不是服务拥有者。
   代价：`#private` 字段失效、`ctx.svc !== ctx.svc`。

3. **`ctx.svc` 只能在"你有权读"的 context 上成功。**
   权限 = 你的 fiber 或任一祖先 fiber 在 `inject` 里声明过它。
   根 context 例外，它不受限制。

4. **一切注册都是 effect，effect 归属于创建它的 fiber。**
   `ctx.on` / `ctx.provide` / `ctx.plugin` / `ctx.effect` 全是同一个机制。
   所以"资源回收"不需要你操心，但"提前释放"需要你保留 disposer。

5. **插件体会被执行 0..N 次。**
   `inject` 的 epoch（依赖版本向量）变化就重跑。插件体必须是可重入的 setup 代码。

---

## 第 1 步：`context.ts`（152 行，15 分钟）

**读它得到**：Context 是什么、为什么它是 Proxy、三个子 context 构造器。

重点看：

| 行 | 看什么 |
|---|---|
| 16-33 | `interface Context` 的成员。**注意它只有 7 个成员** —— 其余全是别的文件用声明合并加上去的 |
| 42-68 | `Context.is` 用 `Symbol.for` 做品牌，跨 realm / 跨 cordis 副本都成立。这是为什么不用 `instanceof` |
| 71-84 | 构造函数：**构造期间就 `new Proxy(this)`，然后返回 Proxy**（第 83 行 `return self`）。这是"Context 是 Proxy"的源头 |
| 77 | 根 fiber：`new Fiber(self, {}, Object.create(null), null, () => [])` —— 第 4 个参数 `null` 表示"没有 runtime"，就是根 fiber 的标识 |
| 99-107 | `extend()`：`Object.create(getTraceable(this, this))` + 复制 meta 的全部自有描述符（**包括 symbol 键**） |
| 121-125 | `isolate()`：shadow 一份 isolate 表。**同 label 的两次 isolate 会 join** 同一个作用域 |
| 138-145 | `intercept()`：叠一层服务配置。在 `service.ts` 的 `resolveConfig` 里被消费 |

**容易读错的地方**：
- `context.ts` 里 `Context` 类**没有** `plugin` / `on` / `emit` 方法。它们是
  `registry.ts` 和 `events.ts` 通过 `declare module './context.ts'` 加的**类型**，
  运行时则通过 `reflect.mixin()` 挂上去的。
- `extend()` 的第 101 行 `getTraceable(this, this)` 看着奇怪 —— 它是在给
  "继承链上的 Proxy"套一层 traceable 包装，好让子 context 的属性访问也能被追踪。

---

## 第 2 步：`service.ts`（125 行，10 分钟）

**读它得到**：服务是什么、构造函数做了什么、什么是"可调用服务"。

重点看：

| 行 | 看什么 |
|---|---|
| 11-27 | `Service` 上那一串 `static readonly X: unique symbol`。**这就是 Cordis 的"注解槽"** —— 用 symbol 做键挂元数据，等价于 Java 的注解 |
| 42-59 | 构造函数。三件事：① 解析服务名 ② **如果是可调用服务就换成 callable 对象**（45-52）③ `ctx.reflect.provide(name, self, check)`（57） |
| 45-52 | JS 的一个巧妙用法：基类构造函数返回一个对象，派生类的 `this` 就变成那个对象。`createCallable` 让 `ctx.logger('name')` 这种"服务即函数"成立 |
| 61-63 | `[Service.filter]` —— 服务自己当 thisArg 派发事件时，按 isolate 作用域过滤监听器 |
| 86-102 | `[Service.resolveConfig]` —— intercept 配置怎么从根到近合并（`unshift` 保证根的先应用）。⚠️ **克隆版改了名**：`[symbols.resolveConfig]` → `[symbols.resolveIntercept]`（克隆 `service.ts:99`），并新增 `[symbols.mergeIntercept]`（`:86`） |

**和 Java 的对照**：Java 的 `@Autowired` 在容器启动时完成注入；
Cordis 的服务注册是**构造函数的一个副作用**，而且它的生命周期绑在 fiber 上，
fiber 销毁就自动注销。所以 Cordis 里没有"Bean 定义"这种东西。

---

## 第 3 步：`registry.ts`（337 行，20 分钟）

**读它得到**：`ctx.plugin()` 到底做了什么、插件有哪几种形态、Fiber 怎么被创建。

重点看：

| 行 | 看什么 |
|---|---|
| 8-10 | `isApplicable()`：判断是不是"带 apply 的对象插件"。**这就是三种插件形态的判定逻辑** |
| 19-24 | `Inject` 类型：数组形式（只要服务）和对象形式（带 intercept 配置） |
| 37-60 | `@Inject()` 装饰器。类上用、方法上用（方法上会**延迟调用**直到依赖就绪） |
| 71-88 | `Inject.resolve()`：把三种声明形式归一成 `{名字: 配置}` 的普通 map |
| 99-146 | `Plugin` 命名空间。**`Base` 里的 5 个字段就是插件能声明的全部元数据**：`name` / `Config` / `inject` / `provide` / `intercept` |
| 222-228 | `resolve()`：**用插件入口函数本身作为 key**。这就是为什么"同一个插件挂多份"能共享 runtime 记录 |
| 316-336 | `plugin()` 主流程：校验形态 → `assertActive()` → 找/建 runtime → `new Fiber(...)` → 包一层 `then`（331-335） |
| 331-335 | ⚠️ **`await` 拆包陷阱**：`wrapped.then` 返回 `fiber.await()` 的结果。所以 `const f = await ctx.plugin(p)` 拿到的是**真 Fiber（没有 then）**，再 `await f` 是静默空操作 |
| 300-302 | `inject()` = `plugin({ inject, apply: callback, name: callback.name })` |

---

## 第 4 步：`reflect.ts`（458 行，40 分钟）★ 最重要

**读它得到**：`ctx.x` 的完整解析规则。**读懂这个文件，Cordis 就没有黑魔法了。**

| 行 | 看什么 |
|---|---|
| 80-91 | `isSpecialProperty()`：symbol、`prototype`、`then`、数字字符串、`_` 开头的都直接放行。**`then` 必须在列**，否则 `await ctx` 会去读服务 |
| 135-171 | **`get` handler 的判定顺序**（下面单独展开） |
| 173-205 | `set` 和 `has`。`has` 会返回 `!!props[prop]` —— 所以 `'x' in ctx` 对"已登记但 check() 不过"的服务**也返回 true** |
| 209-211 | `props`：**全应用唯一**的名字表。⚠️ 它**不受 isolate 影响** —— 这就是为什么两个 isolate 作用域里挂同名 mixin 服务会报 `property "x" is already declared as accessor` |
| 234-243 | `_getImpl(name, strict)`。`strict=false`（根 context 用）不做任何权限检查 |
| 254-265 | `set()`：只有提供者 fiber 能写服务值，否则 `cannot set property "X" in multiple fibers` |
| 277-305 | **`provide()`** —— 下一节详说 |
| 314-336 | **`notify()`** —— 下一节详说 |
| 345-353 | `accessor()`。⚠️ `props` 已存在同名就抛错 |
| 364-390 | `mixin()`：`ctx.on` = `ctx.events.on` 但 `this.ctx` 仍指向调用者的实现 |
| 399-417 | `getTraceable` / `createTraceable` 的入口 |

### 4a. `get` handler 的判定顺序（135-171）

```
读 ctx.<prop>
│
├─ ① isSpecialProperty(prop)?          → 原样返回
│     （symbol / prototype / then / 数字串 / _ 开头）
│
├─ ② Reflect.has(target, prop)?        → getTraceable(...) 返回
│     target 是**根实例**。内置服务 reflect/registry/events/logger
│     和 fiber/baseUrl/root、以及类方法都走这条
│     → 结论：内置服务任何 context 都能读，而且不受 inject 限制
│
├─ ③ 造好 error（带着调用栈，最后才抛）
│
├─ ④ target.reflect.props[prop] 是 accessor? → def.get.call(调用者ctx, ...)
│
├─ ⑤ 调用者 fiber 没有 runtime（= 根 context）?
│     → ctx.reflect.get(prop, false)   ← 非严格：不查 inject，不要求提供者 ACTIVE
│       没提供就返回 undefined
│
└─ ⑥ 否则发 internal/get waterfall，默认实现是"沿 fiber 链上行查找"：
      let fiber = 调用者的 fiber
      loop:
        fiber.store?.[prop] 有?          → 返回它（getTraceable 包装）
        prop in fiber.inject?            → 抛 "cannot get required service X in inactive context"
        fiber 没有 runtime?              → 抛 "cannot get property X without inject"
        isolate 符号变了?                 → 同上抛
        fiber = fiber.parent.fiber       → 继续
```

### 4b. 读取权限的最终结论

| 场景 | 能不能读 `ctx.x` |
|---|---|
| 根 context（`root.x`） | ✅ 不受任何限制 |
| `ctx.get('x')` | ✅ 不受限制（返回 undefined 表示没有） |
| 你的 fiber 在 `inject` 里声明了 `x`，且服务可用 | ✅ |
| 你的 fiber 声明了 `x`，但服务此刻不可用 | ❌ `cannot get required service "x" in inactive context` |
| 你的 fiber **没有**声明 `x`，但**祖先 fiber** 声明了 | ✅ **权限沿 fiber 树向下继承** |
| 兄弟插件的 fiber 声明了 `x`，你没有 | ❌ `cannot get property "x" without inject` |
| 提供 `x` 的就是你自己这个 fiber | ✅ `provide()` 第 293 行把它写进自己的 store |
| 提供 `x` 的是你的**子插件** fiber | ❌ ⚠️ 这一条最容易踩。见下 |

**最后一条是阶段 3 撞到的真实问题。** 看 `provide()`（277-305）：

```ts
provide(name, value, check) {
  return this.ctx.fiber.effect(() => {
    ...
    const impl = { name, value, fiber: this.ctx.fiber, check }
    this.store[key] = impl
    this.ctx.fiber.store![name] = impl     // ← 只放进**提供者自己**那个 fiber
    if (this.ctx.fiber.state === FiberState.ACTIVE) {
      this.notify([name])                   // ← 再通知那些 inject 了它的 fiber
    }
    ...
  })
}
```

而 `notify()`（314-336）里有一句关键的过滤：

```ts
for (const name of names) {
  if (!(name in fiber.inject)) continue    // ← 只有声明了依赖的 fiber 才会被通知
  ...
  fiber._checkImpl(name)
}
```

所以：**`ctx.plugin(MyService)` 提供 `myService` 之后，
`apply` 自己的那个 ctx 读不到 `myService`** —— 你不是提供者 fiber，也没声明依赖它。
正确做法：

```ts
void ctx.plugin(MyService)                        // 挂服务
ctx.inject(['myService'], (inner) => {            // 在声明了依赖的作用域里用
  inner.myService.doThing()
})
```

这个坑在 `stage3-dsh-plugin/src/index.ts` 的 5.2 节有完整的源码级解释。

---

## 第 5 步：`fiber.ts`（842 行，60 分钟）★ 第二大

**读它得到**：生命周期状态机、epoch 机制、effect 与清理顺序、配置校验。

| 行 | 看什么 |
|---|---|
| 19-40 | `ValidationError`：`extends TypeError`，消息格式 `invalid config:\n  - <消息> (at <路径>)` |
| 50-62 | `resolveConfig()`：standard-schema 的 `~standard.validate`，**明确拒绝异步校验** |
| 83-101 | `Effect` 类型：一个 effect 体可以返回的 5 种形状 |
| 139-154 | **`FiberState`**：`PENDING=0 LOADING=1 ACTIVE=2 FAILED=3 DISPOSED=4 UNLOADING=5`。⚠️ 它是 `const enum`，**运行时不导出**（编译产物里被内联了），所以代码里只能写数字或自备名字表 |
| 222-333 | 构造函数。重点：① 236 `ctx = parent.extend({ fiber: this })` ② 265 **`dispose` 本身就是父 fiber 上的一个 effect** —— "子插件是父插件的一个 effect" ③ 302 发 `internal/plugin`（loader 在这里补 entry）④ 314-319 检查依赖并 `_refresh()` |
| 320-332 | **根 fiber 分支**：`this.dispose = () => this.restart()`。所以 `root.fiber.dispose()` 是重启，根永远死不了 |
| 336-343 | `name` getter：沿祖先找最近的 runtime.name，找不到就是 `'root'` |
| 351-354 | `assertActive()`：`uid === null` 就抛 `CordisError('INACTIVE_EFFECT')` |
| 415-561 | **`effect()`**。最复杂的一段。看 427-442（局部 disposer 的逆序清理）、444-454（`collect` 把 wrapper 从 fiber 级列表挪进局部）、504-514（wrapper 上挂 `symbols.effect` 诊断信息） |
| 574-579 | `_getState()`：状态**派生**规则（不是直接赋值） |
| 581-595 | `_updateState()`：**唯一**写 `this.state` 的地方。同时发 `internal/status`，并在跨 ACTIVE 边界时 `notify` 自己提供的服务（588-594） |
| 597-609 | `_checkImpl()`：从 `reflect._getImpl` 拿实现，跑 `check()`，通过就写 `_store` |
| **611-623** | **`_refresh()` —— epoch 机制**，见下 |
| 625-639 | `_setEpoch()`：值没变就早退；`inertia` 非空就只记值不转移 |
| 646-673 | `_reload()`：**`await Promise.resolve()` 让出微任务** → 校验 epoch → 解析 config → `_execute`（插件体在这里跑）→ 结算 |
| 675-696 | `_unload()`：`Promise.all` 并发跑所有 disposer → 看 epoch 决定是回 PENDING 还是立刻重载 |
| 704-710 | `await()`：等 inertia 结束，有 `_error` 就抛 |
| 736-753 | `update()`：⚠️ 738 行**在校验之前**就把 `_config` 写成新值了 |

### 5a. epoch：依赖的版本向量

```ts
_refresh() {
  let epoch: string | boolean = false
  epoch = ''
  for (const name of Object.keys(this.inject)) {
    const impl = this._store[name]
    if (!impl) { epoch = INACTIVE; break }
    epoch += ':' + impl.fiber.uid      // ← 把提供者的 fiber uid 拼进去
  }
  this._setEpoch(epoch)
}
```

`epoch` 是 `''`（无依赖）或 `':3'` / `':3:7'`（依赖由 fiber#3 / #3+#7 提供）这样的字符串。
`_setEpoch` 拿它和旧值比：

- `INACTIVE → 非 INACTIVE` → `_reload()`（装载）
- 其它变化 → `_unload()`（卸载）

**为什么不用布尔？** 因为"服务被换了个实现"必须被察觉。
老 fiber 销毁、新 fiber provide 同名服务时，布尔仍是 true，
依赖方会继续拿着旧引用跑。拼上 `uid`（每次 Fiber 构造都递增）之后，
提供者换实例必然改变字符串 → 强制卸载重载。

**为什么用字符串而不是数字？** 因为它同时是**取消令牌**。
`_reload` / `_unload` 都在开头捕获旧 epoch、结尾比较：
不一致就说明"加载期间依赖变了"，当前这次加载作废。
字符串的**值比较**正好承担这个角色。

### 5b. 状态转移全表

| 从 | 到 | 触发 |
|---|---|---|
| — | PENDING | 字段初始化（194） |
| — | ACTIVE | 根 fiber 分支（320-324） |
| PENDING | LOADING | 依赖齐备：构造期的 `_checkImpl`+`_refresh`，或 `notify` → `_refresh` |
| LOADING | ACTIVE | `_reload` 正常结束且 epoch 没变 |
| LOADING | FAILED | `_reload` 捕获到插件体/配置错误（659-664） |
| LOADING | UNLOADING | `_reload` 结束时 epoch 变了（加载期间依赖被撤销） |
| UNLOADING | LOADING | `_unload` 结束时 epoch 不是 INACTIVE（依赖已恢复） |
| UNLOADING | PENDING | `_unload` 结束时 epoch 是 INACTIVE |
| ACTIVE | UNLOADING | `restart()` / 依赖消失 / `dispose()` |
| 任意 | DISPOSED | `dispose()` 先把 `uid=null` |

**两条"中途反转"（LOADING→UNLOADING、UNLOADING→LOADING）是这套设计的关键**：
状态转移是**可被取消的**，取消令牌就是 epoch 字符串。

### 5c. effect 的清理顺序（重要且反直觉）

| 范围 | 顺序 | 源码 |
|---|---|---|
| **单个 effect 内部**的多个 disposer | **逆序**（后注册先清理） | 431 `disposables.splice(0).reverse()` |
| **同一个 fiber 上不同 effect** 之间 | **并发**（`Promise.all`），**无顺序保证** | 676 `Promise.all(this._disposables.clear().map(...))` |
| 嵌套 effect（内层被**返回**给外层） | 内层从 fiber 级挪进外层局部表，随外层一起清理 | 448-454 `collect` |
| 嵌套 effect（内层**没被返回**） | 两者是**兄弟**，各自独立，外层单独清理不会带上内层 | 同上 |

实践建议：
- ✅ 可以依赖：同一个 effect 内 `yield` 出的清理函数逆序执行
- ❌ 不要依赖：effect A 一定比 effect B 先清理
- 需要严格顺序 → 把它们放进**同一个** effect

---

## 第 6 步：`events.ts`（375 行，25 分钟）

| 行 | 看什么 |
|---|---|
| 13-15 | `isBailed(value)`：**`!== null && !== false && !== undefined`**。所以返回 `''` 或 `0` 算"认领"，返回 `false` 算"弃权" |
| 24-32 | `DispatchMode` 五个成员 |
| 34-109 | `declare module './context.ts'`：把 7 个方法挂到 Context 上。**这就是声明合并的官方范例** |
| 111-117 | `EventOptions`：`prepend` / `global` |
| 165-175 | `dispatch()`：**靠第一个参数的类型判断有没有 thisArg**（对象/函数就是 thisArg）。所以别直接调 `ctx.events.emit(name, 对象)` —— 对象会被吃掉 |
| 183-187 | `parallel`：`Promise.allSettled` + 有 rejected 就抛 `AggregateError` |
| 194-196 | `emit`：`.map(cb => cb(...))` —— **不 await、不看返回值** |
| 204-209 | `serial`：顺序 await，遇到 bail 值就返回 |
| 217-222 | `bail`：同步版 serial |
| **234-243** | **`waterfall`**：见下 |
| 254-260 | `register()`：**监听器就是一个 effect**（`this.ctx.fiber.effect(...)`） |
| 288-318 | `on` / `once`。布尔简写 = `prepend` |

### 6a. waterfall 的精确语义

```ts
waterfall(...args) {
  const cbs = this.dispatch('waterfall', args)
  const inner = args.pop()        // 最后一个实参是"最内层"
  const next = () => {            // ← 注意：next 没有形参！
    return (cbs.shift() ?? inner)(...args)   // 永远转发**最初的** args
  }
  args.push(next)
  return next()
}
```

三个必须记住的点：

1. **`next` 不接受参数。** 写 `next(newValue)` 不会报错，但那个参数被**静默忽略**，
   下游收到的仍是最初的 args。我们在阶段 2-03 专门演示了这个陷阱。

2. **最终实现也写成 `() => 值`。** 调用方传进来的最后一个实参就是链尾的 next，
   所以默认行为要用到请求内容时靠的是**闭包**，而不是参数：
   ```ts
   ctx.waterfall('my/event', payload, () => 'EXECUTED')
   ```

3. **只有三种合法用法**：

   | 用法 | 写法 |
   |---|---|
   | 前置守卫（可否决） | 不调用 `next()`，直接 `return 自己的值` |
   | 后置包装（Koa 风格） | `const r = await next(); return 改写(r)` |
   | 就地修改对象载荷 | 改 `payload` 的字段后 `return next()`（对象是共享引用） |

   官方铁律：**不拥有这个决定的监听器，必须 `return next()`**，
   否则你会静默地把下游和默认行为全部关掉。

真实范例（`dsh-agent-instructions/lib/index.js:1271`）：

```js
ctx.on("agent/pre-step", async ({ agent, messages, step, signal }, next) => {
  const decision = await next()                 // ① 先让下游算出决定
  ...
  return { ...decision, messages: entered }     // ② 展开改写，成为整条链的结果
})
```

---

## 第 7 步：`logger.ts`（约 263 行，10 分钟）

| 行 | 看什么 |
|---|---|
| 6-10 | `interface Intercept { logger: ... }` —— 让 `ctx.intercept('logger', {...})` 有类型 |
| 184-186 | `interface LoggerService extends Record<...> { (name?: string): Logger }` —— **类 + 同名接口合并出调用签名**，让 `ctx.logger('name')` 通过类型检查 |
| 204-211 | `noShadow: true` |
| 213-221 | 默认 exporter **只 push 进 buffer**。所以看不到日志不是没发生，是没接线 |
| 227-238 | `exporter()`："dispose it with the current fiber" |

---

## 第 8 步：`utils.ts`（约 297 行，20 分钟）

| 行 | 看什么 |
|---|---|
| 27-31 | `DisposableList`：O(1) 按值删除的有序集合 |
| 43-47 | `Tracker` 类型：`{ associate?, property, noShadow? }` |
| 149-154 | `createShadow()`：取 `target['ctx']` 的**原始值**作为 shadow |
| **155-163** | **`createShadowMethod()`**：把方法的 `this` 换成 shadow ctx |
| **165-218** | **`createTraceable()`** —— traceable Proxy 的全部逻辑。见下 |
| 220-223 | `applyTraceable`：通过 `Service.invoke` 分发"服务即函数"的调用 |

### 8a. traceable Proxy 为什么存在、代价是什么

**为什么**：从 `ctx` 读出一个服务时，框架需要同时满足两个互相矛盾的需求：

| 需求 | 怎么做 |
|---|---|
| 服务方法里的 `this.ctx` 应该指向**调用者**（这样 `ctx.timer.timeout()` 创建的定时器随调用者回收） | proxy 的 `get` 在读到 `tracker.property`（通常是 `'ctx'`）时，返回**调用者的 ctx** |
| 服务的"身份"（日志名）应该来自**拥有者** | 用 `[symbols.shadow]` 保存拥有者的 ctx，logger 用它取名 |

`noShadow: true` 的服务（logger / registry / events / reflect / loader）
保留 shadow，因为它们的输出要指向 origin fiber。

**代价**（都实测过）：

| 现象 | 说明 |
|---|---|
| `#private` 字段失效 | `this` 是 proxy，不是原实例 → `TypeError: Cannot read private member #x from an object whose class did not declare it` |
| `ctx.svc !== ctx.svc` | 每次 `get` 都新建一个 proxy |
| `weakMap.get(ctx.svc)` 命中率为 0 | 同上 |
| 每次读服务有分配开销 | 读一次 = 1 个 proxy；读方法 = `createShadow`（内含 `extend` + `defineProperty`）+ `createShadowMethod` 各 1 个 |

**逃生口**：

```ts
const raw = ctx.svc[symbols.original]   // 拿回原实例（utils.ts:176）
```

或者干脆在 Service 里**不用 `#private`** —— 用 TS 的 `private`（编译期检查，运行时是普通字段）。
构造函数里的 `this` **不是** proxy（proxy 只在从 ctx 读出来时产生），所以
`const self = this` 在构造函数里抓到的是原对象。

---

## 第 9 步：`schemastery/src/index.ts`（约 962 行）

只需要看**顶层导出和 `Schema.object` / `.default` / `.min` / `.max`** 的用法，
以及它怎么实现 `~standard.validate` 这个 standard-schema 接口。
不需要读懂里面那套疯狂的类型体操。

配套读 `cordis/src/fiber.ts` 的 `resolveConfig`（50-62）就知道它被怎么用。

---

## 第 10 步：官方插件范例

读完框架，看两个真实插件把一切串起来：

### `cordis-plugin-timer/src/index.ts`（约 50 行）★ 最佳起点

一个完整、简短、地道的 Cordis 插件。它演示了：
- `declare module` 声明 `ctx.timer`
- `class TimerService extends Service`
- **可调用服务**（`Service.invoke`）
- `this.ctx.effect(...)` 如何让定时器随**调用者**回收
- `TimerService[Service.check]()`

### `dsh-tool-present/lib/index.js`（DSH 工具插件的最小完整范例）

**这就是阶段 3 那个插件的学习模板。** 它演示了 DSH 工具插件的确切解剖：

```js
import z from "@deepseek-ai/schemastery"
import { defineTool } from "@deepseek-ai/dsh-tools"

const name = "tool-present"                                     // 稳定标识
const Config = z.object({ maxFiles: z.number().default(8) })    // 配置 schema
const inject = ["tools", "fs", "sessionProjections"]            // 依赖

function apply(ctx, config) {
  ctx.tools.register(defineTool({
    name: "present",
    description: "...",                    // ⚠️ 面向模型，决定它什么时候用
    parameters: { files: { type: "array", required: true, items: {...} } },
    output: { schema: {...}, render: (_args, value) => [{ type: "text", text: ... }] },
    async execute(args, exec) { ... },     // 必须观测 exec.signal
  }))
}

export { Config, apply, inject, name }
```

对照阅读 `dsh-tools/README.zh.md`（有完整的 `defineTool` 说明和
工具执行流水的五个阶段）。

---

## 附：按目的查文件

| 我想知道… | 读这个 |
|---|---|
| `ctx.x` 为什么读不到 | `reflect.ts` 的 `get` handler（克隆 176-233）+ `provide()`（克隆 313） |
| 插件为什么被重复执行 | `fiber.ts` 的 `_refresh()`（克隆 639）/ epoch |
| 资源什么时候被清理、什么顺序 | `fiber.ts` 的 `effect()`（克隆 445 起）+ `_unload()`（克隆 734） |
| 事件为什么没拿到返回值 | `events.ts` 的 `emit()`（克隆 207）—— 丢弃返回值 |
| waterfall 里的监听器为什么把关掉了 | `events.ts` 的 `waterfall()`（克隆 250）+ 检查它有没有 `return next()` |
| 服务的配置从哪来 | `service.ts` 的 `[symbols.resolveIntercept]`（克隆 99）+ `context.ts` 的 `intercept()`（克隆 146） |
| 插件有哪几种写法 | `registry.ts` 的 `Plugin.Base` 五个字段（克隆 100） |
| DSH 装了哪些插件 | `reference/deepseek-harness/packages/bundle/base/cordis.patch.yml` |
| 工具的 schema 长什么样 | `reference/deepseek-harness/packages/core/tools/README.zh.md` |
| 某个服务/事件的确切签名 | 想读真 TS：`reference/deepseek-harness/packages/extensions/tool-cordis/src/api-catalog.ts`<br>想直接查生成的目录：`reference/dsh-packages/dsh-tool-cordis/lib/types/api-catalog.js`（0.2.0 独有） |
| 写插件的官方指导 | `reference/dsh-packages/dsh-agent-preset/skills/cordis-plugin-development/`（0.2.0 独有；0.2.3 已换成 `dsh-doc`） |

---

## 附二：Cordis 常见错误速查

这些都是实际会遇到的，按"症状 → 原因 → 修法"排列。

| 症状 | 原因（源码位置） | 修法 |
|---|---|---|
| `cannot get property "x" without inject` | 你的 fiber（及祖先）没声明 `inject: ['x']`（`reflect.ts:163`） | 加进 `inject`；或从根 context / `ctx.get()` 读 |
| `cannot get property "x" without inject`（**自己提供的服务**） | `provide()` 只把服务放进**提供者自己**的 fiber（`reflect.ts:293`） | 用 `ctx.inject(['x'], inner => ...)` 在声明了依赖的作用域里用 |
| `cannot get required service "x" in inactive context` | 你声明了依赖，但它此刻不可用（提供者没加载 / `check()` 返回 false） | 等提供者；或检查 `check()` 逻辑 |
| 插件装了但什么都不做，也不报错 | fiber 停在 PENDING | 检查 `inject` 里每个服务名；见上一条 |
| `TypeError: Cannot read private member #x...` | Service 里用了 JS `#private`，而 `ctx.svc` 是 traceable Proxy | 改用 TS `private`；或用 `ctx.svc[symbols.original]` |
| `ctx.svc !== ctx.svc` | 每次读都新建 Proxy | 比较前取 `[symbols.original]`，或比较稳定字段 |
| `cannot create effect on inactive context` | 在已销毁的 fiber 上注册（`fiber.ts:351-354`、`419-422`） | 一切注册都放进插件体内部 |
| `service "x" has been registered at <owner>` | 同一个 fiber 重复 provide 同名服务（`reflect.ts:289-291`） | 用 `ctx.plugin(MyService)` 挂载，不要手动再 `ctx.provide` |
| `cannot set property "x" without provide` | 在插件 ctx 上直接赋值 | 用 `extend` / `isolate` / `intercept` / `provide` |
| `property "x" is already declared as accessor` | 两个 isolate 作用域里挂了同名 mixin 服务 —— `props` 表**不受 isolate 影响**（`reflect.ts:209-211`） | 别指望 isolate 隔离 ctx 属性名；给 mixin 加前缀 |
| `emit` 拿不到返回值 | `emit` 丢弃返回值（`events.ts:194-196`） | 用 `waterfall` / `bail` / `serial` |
| waterfall 里下游行为整个消失了 | 监听器没 `return next()` 就被当成否决（`events.ts:234-243`） | 不拥有决策权就必须 `return next()` |
| `next(newValue)` 改写没生效 | `next` 没有形参，参数被静默忽略（`events.ts:236-238`） | 用 `const r = await next(); return 改写(r)` |
| 改了 `check()` 的条件但服务还是不可用 | **框架不轮询** | 显式 `ctx.reflect.notify(['服务名'])` |
| `await` 插件永远不返回 | 依赖永远不满足 → 永远 PENDING | 别 await 依赖未就绪的 fiber；先 await 提供者 |
| `await fiber` 之后再 `await fiber` 没等 | `await` 把 thenable 拆成了真 Fiber（`registry.ts:331-335`） | 用 `await fiber.await()` |
| `fiber.update()` 后以为已生效 | `update` 丢弃 `restart()` 的 promise（`fiber.ts:748-752`） | `fiber.update(cfg); await fiber` |
| `update(bad)` 之后下次激活莫名失败 | `_config` 在校验**之前**就被写入（`fiber.ts:736-738`） | 自己先校验再 update |
| `Object.assign(fn, { name: 'x' })` 抛 TypeError | 函数 `name` 只读 | `Object.defineProperty` / 函数声明 / 对象插件 |
| 看不到任何日志输出 | 默认 exporter 只写内存 buffer（`logger.ts:213-221`） | `ctx.logger.exporter({ export(m) {...} })` |
| `root.fiber.dispose()` 关不掉任何东西 | 根 fiber 的 `dispose` 就是 `restart`（`fiber.ts:331`） | 关停 = 销毁所有子 fiber |

**最后三条通用建议**（来自官方 `cordis-plugin-development` 技能）：

1. **在插件体里注册一切**，`ctx.effect` / `ctx.on` / `ctx.provide` / `ctx.plugin`
   全都是 effect，会随 fiber 回收。你唯一需要操心的例外是"提前释放"。
2. **用最弱的机制解决问题**。从弱到强：
   `ctx.tools.restrict()`（只能删除工具）→ `ctx.tools.guard()`（只能拒绝）→
   waterfall 监听器（能改写，但依赖注册顺序）→ 替换整个组装。
   机制越强，你需要负责保留的"别人的贡献"就越多。
3. **可调的值都放进 `Config`**，别硬编码。用户的 patch 层能跨版本存活。

---

<a id="anchor-table"></a>
## 附录三：精确锚点表（克隆 `0.2.3-alpha.2` 实测）

想直接跳行的话用这张表。**已在克隆上逐条核对**，不是推算的。
文件都在 `reference/deepseek-harness/vendor/cordis/src/` 下。

### `context.ts`（152 行）

| 符号 | 行 |
|---|---|
| `interface Context` | 16 |
| `export class Context` | 42 |
| `constructor()` | 73 |
| `extend(meta` | 101 |
| `isolate(name` | 126 |
| `intercept(name` | 146 |

### `service.ts`（125 行）

| 符号 | 行 |
|---|---|
| `export abstract class Service` | 12 |
| `static readonly init/check/invoke/metadata/extend/tracker` | 14-24 |
| `mergeIntercept` / `resolveIntercept` 两个 symbol | 26 / 28 |
| `constructor(protected ctx` | 45 |
| `[symbols.mergeIntercept]` 实现 | 86 |
| `[symbols.resolveIntercept]` 实现 | 99 |

### `registry.ts`（337 行）

| 符号 | 行 |
|---|---|
| `export namespace Plugin` | 98 |
| `interface Base<T>`（5 个元数据字段） | 100 |
| `export class RegistryService` | 195 |
| `resolve(plugin: Plugin` | 222 |
| `inject(inject: Inject` | 300 |
| `plugin(plugin: Plugin` | 316 |

### `reflect.ts`（458 行）

| 符号 | 行 |
|---|---|
| `function isSpecialProperty` | 86 |
| **`static handler`（Proxy 的全部 trap）** | **176** |
| `get: (target, prop, ctx` | 177 |
| `provide(name, value, check)` 实现 | 313 |
| `notify(names` 实现 | 357 |

### `fiber.ts`（842 行）

| 符号 | 行 |
|---|---|
| `export function resolveConfig` | 80 |
| `export type Effect`（5 种形状） | 113 |
| `export const enum FiberState` | 177 |
| `_checkImpl(name` | 344 |
| `assertActive()` | 379 |
| `effect(execute: () => Effect` | 445 |
| `_getState()` | 602 |
| `_updateState()` | 609 |
| **`_refresh()`（epoch 机制）** | **639** |
| `_setEpoch()` | 652 |
| `resolveConfig(config)`（实例方法，旧名 `_resolveConfig`） | 698 |
| `_reload()` | 703 |
| `_unload()` | 734 |
| `await()` | 776 |
| `update(config: any` | 805 |

### `events.ts`（375 行）

| 符号 | 行 |
|---|---|
| `export function isBailed` | 12 |
| `export type DispatchMode` | 31 |
| `declare module './context.ts'`（挂到 Context 上） | 33 |
| `dispatch(type: string` | 182 |
| `parallel()` | 193 |
| `emit(...args` | 207 |
| `serial()` | 218 |
| `bail(...args` | 232 |
| **`waterfall(...args`（责任链）** | **250** |
| `register(label`（监听器即 effect） | 267 |

---

<a id="version-diff"></a>
## 附录四：`0.2.0-rc.2` → `0.2.3-alpha.2` 的已知差异

我们手上有两套源码，对照着能看出这两版之间变了什么。
**这不是完整的 changelog**，只列我在改文档时实际撞见、并且核对过的。

### 文件规模

| 文件 | 0.2.0-rc.2 | 0.2.3-alpha.2 |
|---|---:|---:|
| `context.ts` | 146 | 152 |
| `service.ts` | 115 | 125 |
| `registry.ts` | 337 | 337（没变） |
| `reflect.ts` | 418 | 458 |
| `fiber.ts` | 754 | 842 |
| `events.ts` | 352 | 375 |
| `logger.ts` | 约 260 | 263 |
| `utils.ts` | 约 280 | 297 |

### API 变动

| 变了什么 | 0.2.0-rc.2 | 0.2.3-alpha.2 |
|---|---|---|
| Service 的 intercept 配置解析 | `Service.resolveConfig`（`unique symbol`） | **改名** `Service.resolveIntercept` |
| —— | 无 | **新增** `Service.mergeIntercept` |
| Fiber 的配置解析方法 | `_resolveConfig()`（私有） | `resolveConfig()`（**公开**，去掉下划线） |
| Fiber 对外暴露的解析函数 | `resolveConfig(runtime, config)` | 同名，仍在（`fiber.ts:80`） |
| 插件技能 | `cordis-plugin-development`（含模板） | **移除**，换成 `dsh-doc` 技能 |
| 包数量 | 283 | 406（含 vendor） |

> **这本身就是一个知识点**：框架的 API 会动。
> 所以写文档时要把**符号名**而不是行号当锚点，把**版本号**写清楚。
> 你以后给自己的 agent 写工具描述时也一样 —— 让模型按"符号名/文件名"定位，
> 比让它记行号可靠得多。
