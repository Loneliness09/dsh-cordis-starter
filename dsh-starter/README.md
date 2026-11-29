# dsh-starter

从零上手 **Cordis 框架**与 **DeepSeek Harness 插件开发**。

写给这样的你：会 Python / Java，有一定算法基础，但没写过 TypeScript；
想读 DSH 和 Cordis 的源码，以后能自己写插件、拓技术栈。

**这个项目不是文档摘要，是一套能跑的东西。** 每个阶段你都会亲手运行真实的框架，
看到真实的输出，最后做出一个真的能装进 DSH 的插件。

---

## 先看这个：30 秒了解你手上有什么

DSH 的源码有两份，分工明确 —— **读代码用克隆，跑代码用 asar 解出的那份**：

| 位置 | 形态 | 版本 | 用途 |
|---|---|---|---|
| `reference/deepseek-harness/` | **GitHub 克隆**：真 TS 源码 + 设计文档，22949 文件 | `0.2.3-alpha.2` | **读** —— 阅读地图、注释、流程图都基于这一份 |
| `reference/dsh-packages/` | 本机 `app.asar` 解出：编译后 JS，283 包 | `0.2.0-rc.2` | **跑** —— `node_modules` 里的 junction 指向它 |

> **为什么这里是代码字体、不是链接？**
> 这两份源码**不在仓库里**（184 MB，由 `npm run fetch-source` 生成），
> 而 Markdown 的相对链接只能指向仓库内的文件 —— 指向仓库外的写法
> 在 GitHub 上点开是 404，换个克隆位置也会指错。
> 所以全文的约定是：**仓库内的文件给链接，仓库外的只给路径**。
>
> 路径约定：`reference/` 默认在**本仓库的兄弟目录**（本机是 `O:\DSH\Test\reference\`）。
> 单独 clone 本仓库时它会在克隆目录旁边；跑过 `npm run fetch-source` 即可，
> 脚本会自动向上查找（仓库内、兄弟目录都支持）。

克隆里最值得看的四处：

| 位置 | 内容 | 为什么珍贵 |
|---|---|---|
| `vendor/cordis/src/*.ts` | **Cordis 框架的真 TypeScript 源码**（9 个文件） | 不是编译产物，框架的全部机制都能直接读懂 |
| `.agents/notes/` | **4207 篇设计文档**（1402 篇有中文），分 `archived`/`implemented`/`proposed`/`rejected` | 回答"为什么这么设计"，比读实现有用得多 |
| `packages/core/` | `agent`、`agent-loop`、`session`、`system-prompt`、`tools`、`tool-executor-*` | agent 循环的全部实现 |
| `packages/bundle/base/` + `packages/bundle/web-app/` 的 `cordis.patch.yml` | DSH 的**插件接线图** | DSH 到底装了哪些插件、怎么插的 |

另外有两个东西**只在 asar 那份里有**（克隆的 0.2.3 已移除或本就不存）：

| 位置 | 内容 | 原因 |
|---|---|---|
| `dsh-agent-preset/skills/cordis-plugin-development/` | 官方的"写插件"技能，含模板和参考文档 | 0.2.3 换成了 `dsh-doc` 技能，旧版独有 |
| `dsh-tool-cordis/lib/types/api-catalog.js` | 官方生成的 API 目录（609 KB） | 构建产物，源码仓库里不存 |

> 顺带一提：`app.asar` 里**没有任何 `.d.ts`**（我们数过，0 个）。
> 所以 DSH 包的公开类型只能靠官方源码库或手写垫片 ——
> 阶段 3 会教你怎么办，这也是个真实世界的常见处境。

另外 [`../research/`](../research/) 里放着一份 **64 KB 的实测报告**，
把"插件从磁盘目录到在 agent 里生效"的每一步都查证到了 `文件:行号` 级别
（含 1292 行的完整合成配置树）。结论已提炼进
[`docs/dsh-architecture.md`](docs/dsh-architecture.md)。

---

## 三条学习路线，一天一条

```
阶段 1  TypeScript 速成          5 个可运行文件，全部用 Python/Java 做对照
  └─ 目标：能读懂 Cordis 源码里的类型标注

阶段 2  Cordis 框架              6 个可运行文件，跑的是真框架
  └─ 目标：理解 DI + 事件 + 生命周期这三位一体

阶段 3  真实 DSH 插件            一个完整 bundle：源码 + 清单 + 补丁 + 测试 + 安装脚本
  └─ 目标：做出自己的插件，并知道它在 DSH 里是怎么被接上的
```

### 开始之前：三步准备

```powershell
cd O:\DSH\Test\dsh-starter

# 0) 准备参考源码（两份：克隆的真 TS 源码 + 本机 asar 解出的编译产物）
#    reference/ 不入库，所以 clone 仓库后必须先跑这一步，否则文档里的链接全是 404
npm run fetch-source
#    GitHub 直连不通时加代理（端口换成你自己的）：
#    node scripts/fetch-source.mjs --proxy http://127.0.0.1:7897

# 1) 把解出来的 DSH 包联进本项目（junction，不复制文件，秒级完成）
npm run link

# 2) 从框架的 TS 源码生成类型声明（.types/）
npm run types:framework
```

准备完就是一步到位：`npm run fetch-source && npm run setup`

> **为什么需要第 0 步？** 文档大量引用 `reference/` 下的源码，但那份**不入库**
> （184 MB，且可再生）。没有它，阅读地图、速查表里提到的文件全都不存在。
> `fetch-source` 会准备两份：`reference/deepseek-harness/`（读）和
> `reference/dsh-packages/`（跑），分工见上表。
>
> **什么必需、什么可选**（这两条是实测的，不是推测）：
>
> | 你想要 | 需要哪一份 | 没网也行 |
> |---|---|---|
> | 跑阶段 1（5 个纯 TS 示例） | **都不需要** | ✅ |
> | 跑阶段 2/3、类型检查 | 只要 `dsh-packages`（asar 解出） | ✅ |
> | 打开阅读地图/速查表里的源码链接 | 还要 `deepseek-harness`（克隆） | ❌ 需要代理 |
>
> 验证方式：把 `reference/deepseek-harness` 藏起来后，`check` / `s1:*` / `s2:*` / `s3:*`
> 全部 10 项照常通过；把整个 `reference/` 藏起来，则只有阶段 1 能跑。
> 所以**克隆失败不影响学习进度**，只影响你点开源码链接。离线时用：
> `node scripts/fetch-source.mjs --skip-clone`
>
> **为什么需要第 2 步？** 见下面「四个反直觉的设计决定」。
> `npm run link` 会在**两个地方**建 junction，原因见第 4 条 —— 少建一处就会
> 报 `Cannot find package '@deepseek-ai/cosmokit' imported from .../cordis/lib/index.js`。

---

## 阶段 1：TypeScript 速成

```powershell
npm run s1:01   # 值、类型与"结构化类型"
npm run s1:02   # 接口、类与函数
npm run s1:03   # 泛型、工具类型与"可辨识联合"
npm run s1:04   # 异步、并发与取消
npm run s1:05   # 模块、import type 与声明合并  ← 最重要的一节
```

配套速查表：[`docs/ts-for-python-java-devs.md`](docs/ts-for-python-java-devs.md)
（语法对照 + 20 条易错清单，查阅用）

**每节末尾都有一个"给 Python/Java 开发者的差异提示"。** 重点理解三件事：

1. **TypeScript 的类型在运行时完全不存在。** 我们用 `node --experimental-strip-types`
   跑 `.ts`，Node 只是把类型当注释擦掉。
2. **TS 是结构化类型，Java 是名义类型。** 形状对就兼容，不需要 `implements`。
3. **声明合并**是 Cordis 的核心惯用法。`ctx.myService` 和自定义事件的类型，
   全靠它"注入"到框架的 `Context` / `Events` 接口里。**读懂 1-05 才能读懂 Cordis。**

跑一遍类型检查（会发现 tsconfig 开了完整的 strict + `erasableSyntaxOnly`）：

```powershell
npm run check
```

---

## 阶段 2：Cordis 框架

```powershell
npm run s2:01   # Context 与 plugin：fiber、状态机、dispose
npm run s2:02   # Service 与 inject：动态依赖注入  ← 最核心的一节
npm run s2:03   # 事件系统：五种分发模式
npm run s2:04   # effect 与销毁：资源管理的全部细节
npm run s2:05   # Config：用 schemastery 校验配置
npm run s2:06   # 组合：把上面全部串起来
```

**Cordis 是什么？** 一句话：*依赖注入容器 + 事件总线 + 生命周期管理器*，三合一。
和 Spring 的对照：

| Cordis | Spring | 关键差异 |
|---|---|---|
| `Context` | `ApplicationContext` | 同一个对象既是容器也是事件总线 |
| `Service` 子类 | `@Service` Bean | 注册靠 `super(ctx, 'name')`，不靠注解扫描 |
| `inject: ['x']` | `@Autowired` | **不是"启动时注入"**：依赖没到就不启动，依赖走了就卸载，回来就重跑 |
| `Fiber` | Bean 作用域 + `DisposableBean` | 一次插件实例的全部资源都挂在它上面，销毁即全清 |
| `ctx.on/emit` | `ApplicationEventPublisher` | 五种分发语义，见 2-03 |

**最需要扭转的直觉**：Cordis 插件的插件体**可能被执行 0 次、1 次或多次**。
所以它必须"可重入"——凡是在插件体里创建的东西，都要通过 `ctx.effect` /
`ctx.on` / `ctx.provide` / `ctx.plugin` 注册，才会随插件一起被回收。
这就是 2-02 和 2-04 反复演示的东西。

---

## 阶段 3：你的第一个真实 DSH 插件

```powershell
npm run s3:build        # 编译 TypeScript → dist/index.js（bundle 的入口）
npm run s3:check        # 类型检查
npm run s3:smoke        # 冒烟测试：装进真 Cordis + 真 dsh-tools 注册表跑一遍（30 项断言）
npm run s3:verify       # 真 dsh 二进制合成 profile，确认补丁接线正确（8 项断言）
npm run s3:verify:boot  # 真 DSH 进程启动一次，确认插件真的被装载了（11 项断言）
npm run s3:install      # 装进 desktop profile（⚠️ 需要先完全退出 DeepSeek Harness）
```

**三层验证，一层比一层接近真实。三个都通过，才算"这个插件是活的"。**

| 命令 | 验证的是 | 用的东西是真的吗 |
|---|---|---|
| `s3:smoke` | 插件**逻辑** | 真 Cordis + 真 `dsh-tools` 注册表（不是 mock） |
| `s3:verify` | 补丁**接线** | 真 `dsh` 二进制合成 profile（`--dump-config`） |
| `s3:verify:boot` | **真实装载** | 真 DSH 进程启动，真 Loader，真插件树 |

`verify:boot` 的做法值得说一句：它在最小 headless profile 里额外装一个**探针插件**，
探针声明 `inject: ['lab']` —— 而 `lab` 是我们的插件提供的服务。
Cordis 的规则是"依赖不满足就不装载"，**所以探针能跑起来，本身就证明了我们的插件已装载**。
探针再去真实注册表里确认 `lab_report` 在里面，写个 JSON 然后退出。

实测 11 项全过，而且**一次模型 API 都没调用**（探针 76 毫秒就退出了）：

```
✓ ctx.lab 存在 —— 即我们的插件已经装载并注册了服务   服务类名 LabService
✓ lab_report 出现在真实的工具注册表里                可见工具 25 个
✓ 注册表里也能看到 DSH 出厂的工具（read/write/pwsh...）—— 排除"注册表是空的"
```

插件叫 `@local/dsh-starter-lab`，它做一件小事但把 DSH 的四类扩展点都用了一遍：

| 扩展点 | 用在哪 | 学到什么 |
|---|---|---|
| `Config` schema | `track` / `maxRows` 两个可调项 | 配置怎么从 `cordis.patch.yml` 流进插件 |
| Service | `ctx.lab` | 怎么给别的插件提供能力 |
| Tool | `lab_report` | `defineTool` 的参数 DSL + 类型推导 + `exec.signal` 协作式取消 |
| Event | `ctx.on('tools/result')` | 怎么观测框架事件，以及 `emit` 模式的时序限制 |

详细解剖见 [`stage3-dsh-plugin/README.md`](stage3-dsh-plugin/README.md)。

### 阶段 3 会踩到的四个真实的坑

这些都是我们在写这个插件的**过程中真的撞上**的，不是编出来的：

1. **`ctx.lab` 在 `apply` 里读不到自己提供的服务。**
   报错 `cannot get property "lab" without inject`。
   原因是 Cordis 沿 fiber 链查 `store`，而 `provide` 只把服务放进**提供者自己**那个 fiber
   （`cordis/src/reflect.ts:293`）。正确写法是用 `ctx.inject(['lab'], ...)`。
   源码级解释见 `stage3-dsh-plugin/src/index.ts` 的 5.2 节。

2. **`#private` 字段在 Service 里会炸。**
   `TypeError: Cannot read private member #counts from an object whose class did not declare it`。
   因为 `ctx.svc` 返回的不是原实例，而是一层 traceable Proxy（`reflect.ts:158`）。
   用 TypeScript 的 `private` 就好——它只是编译期检查。

3. **`**/` 会把块注释提前结束。**
   在注释里写 `` `lib/types/**/*.d.ts` ``，其中的 `**/` 含有 `*/`，
   于是注释在那一行就结束了，后面的中文变成"代码"，报一堆莫名其妙的语法错误
   （包括在文件末尾报 `Unterminated template literal`）。

4. **`Object.assign(fn, { name: 'x' })` 运行时报错。**
   函数的 `name` 属性是只读的。要改名得用 `Object.defineProperty`。

### 关于安装到 desktop profile

**这一步有个你必须知道的约束**：你正在通过 DSH 的 Web GUI 和它对话，
而那个 GUI **就是** desktop profile 本身。所以：

- `dsh --profile desktop ...` 会被 CLI 直接拒绝
  （"profile desktop is managed exclusively by the Electron application"）
- 装插件需要写 `<profile>/package.json`，而**运行中的应用持有它的写锁**
- **重启 DSH 会终止你当前这个会话**

所以 `s3:install` 会先把该做的事都做完、备份好、打印撤销命令，然后提醒你：
**从托盘完全退出 DeepSeek Harness，再运行它，然后重启应用。**
不想动你的环境也完全没问题 —— 前四个命令已经把插件本身验证透了。

---

## 四个反直觉的设计决定

这个项目里有几处看起来"多此一举"的做法，都是有原因的：

### 1. 为什么运行时和类型走两条路？

`node_modules/@deepseek-ai/cordis` 指向**编译产物** `lib/index.js`（运行时用），
而 `tsconfig.json` 的 `paths` 把它指向 `.types/cordis/src/index.d.ts`（类型检查用）。

因为 Cordis 的源码是"为了跑起来"写的，不是为了"被严格检查"写的：
它用了 `const enum`、`namespace`、构造函数参数属性，也没有开 `strict`。
我们不想让框架内部的写法拖累你代码的严格度，所以先用宽松配置把类型"抽"成 `.d.ts`，
再让完整 strict 模式只作用在你的代码上。抽取命令就是 `npm run types:framework`。

### 2. 为什么要单开一个 `toolchain/` 放 TypeScript？

因为 `node_modules/@deepseek-ai/*` 全是手建的 junction，不是 npm 装的。
如果直接在项目根跑 `npm install`，npm 会把它们当作"多余的包"删掉。
所以 TypeScript 和 `@types/node` 单独装在一个子项目里。

### 3. 为什么示例代码要避开 `enum` / `namespace` / 参数属性？

我们用 Node 22 的 `--experimental-strip-types` 直接跑 `.ts`。
它只做**文本擦除**，不做代码生成，所以上面那三种语法（还有 `import x = require()`）
处理不了。`tsconfig.json` 里的 `"erasableSyntaxOnly": true` 会让 tsc 提前帮你拦住。

### 4. 为什么 junction 要建两套？

`npm run link` 会在两个地方各建 283 个 junction：

```
dsh-starter/node_modules/@deepseek-ai/*      ← 我们自己代码的 import 用
reference/dsh-packages/node_modules/@deepseek-ai/*   ← 包与包之间互相 import 用
```

**第二套不是冗余，是必需的。** 原因是 Node 解析依赖时会先把模块解析成**真实路径**，
再从真实路径所在目录向上找 `node_modules`：

```
我们的代码   dsh-starter/stage2-cordis/01-*.ts
  import '@deepseek-ai/cordis'
    → 向上找到 dsh-starter/node_modules/@deepseek-ai/cordis   ✓
    → 真实路径 = reference/dsh-packages/cordis/lib/index.js

cordis 的代码 reference/dsh-packages/cordis/lib/index.js
  import '@deepseek-ai/cosmokit'      ← 关键在这里
    → 从**真实路径** reference/dsh-packages/cordis/lib/ 向上找
    → .../cordis/node_modules        ✗
      .../dsh-packages/node_modules  ✗ ← 除非我们建了它
      O:\DSH\Test\node_modules       ✗
    → ERR_MODULE_NOT_FOUND
```

这个报错极具迷惑性：cosmokit 明明就在 cordis 旁边，为什么说找不到？
因为它不是从"你看见的路径"开始找的，而是从**链接解开之后的真实路径**开始找的。

两种解法：运行时加 `--preserve-symlinks`，或者像我们这样在参考树里也挂一套。
我们选后者——这样 `node stage2-cordis/01-xxx.ts` 直接跑就行，不需要你记任何参数。
（这也是 npm 安装时的自然状态：npm 把包装成**真实目录**，所以同级依赖天然能找到。）

> **别删 `reference/`。** 它和 `dsh-starter/node_modules/@deepseek-ai/` 不是重复的两份数据，
> 而是**同一份数据的两个入口**：node_modules 里那 283 个条目全是 junction（链接），
> 占 0 字节，数据本体在 `reference/dsh-packages/`。删掉 reference 等于删掉数据本身，
> 整个项目立刻跑不起来（`npm run link` 也救不回来，它只建链接、不产生数据）。
>
> 顺带一个 Node 的坑，`scripts/link-deps.mjs` 里因此绕开了它：
> **Node 的两套 API 对 Windows junction 的判定是矛盾的** ——
> `lstatSync(junction).isSymbolicLink()` 是 `false`（说它是目录），
> 而 `readdirSync(dir, { withFileTypes: true })` 的 `Dirent.isSymbolicLink()` 是 `true`（说它是链接），
> `readlinkSync()` 则直接抛 `EINVAL`。所以凡是"用 `isSymbolicLink()` 判断这是不是链接"的代码，
> 都会在其中一套 API 下失效。本脚本改用"解开后能读到同名包"这个语义判据，
> 删除时也只用 `rmdirSync`（Windows 的 RemoveDirectory 作用于链接本身），
> 避免 `rmSync(recursive)` 万一跟进 junction 把源包删掉。

---

## 目录结构

```
dsh-starter/
├── README.md                      ← 你在这里
├── package.json                   所有运行命令
├── tsconfig.json                  阶段 1/2 的严格类型检查配置
├── .types/                        从框架源码生成的 .d.ts（npm run types:framework 产出）
├── node_modules/@deepseek-ai/     指向 reference/dsh-packages 的 junction（npm run link 产出）
├── toolchain/                     独立的 TypeScript + @types/node 安装点
├── scripts/
│   ├── fetch-source.mjs           准备两份参考源码（克隆 + asar 解包，支持代理）
│   ├── link-deps.mjs              建 junction
│   ├── build-types.mjs            从框架 TS 源码生成 .d.ts
│   ├── tsconfig.framework-types.json
│   ├── asar_tool.py               读写 Electron app.asar 的工具
│   ├── extract-dsh-source.py      一键解包 DSH 源码
│   └── lib/reference-dir.mjs      reference/ 的定位逻辑（仓库内 / 兄弟目录都支持）
├── stage1-typescript/             5 个可运行示例
├── stage2-cordis/                 6 个可运行示例
├── stage3-dsh-plugin/             完整的可安装插件
│   ├── README.md                  插件的逐段解剖
│   ├── src/index.ts               插件源码（带详细中文注释）
│   ├── src/types/*.d.ts           DSH API 的类型垫片 + 声明合并
│   ├── test/smoke.ts              30 项断言的冒烟测试
│   ├── cordis.patch.yml           组合包补丁（怎么插进插件树）
│   ├── install.mjs                安装 / 卸载脚本
│   └── verify-compose.mjs         用真 dsh 二进制验证接线
└── docs/
    ├── ts-for-python-java-devs.md   TypeScript 速查（对照 + 易错清单）
    ├── dsh-architecture.md          DSH 是怎么搭起来的
    └── source-reading-map.md        源码阅读地图：先读哪个文件、为什么
```

参考材料（`reference/` **不在仓库里**，由 `npm run fetch-source` 生成）：

```
O:\DSH\Test\                          ← 工作区根（不是 git 仓库，只是容器）
├── dsh-cordis-starter\               ← 本仓库（项目一）
│   ├── .git\
│   ├── dsh-starter\                  ← 你在这里
│   │   └── node_modules\@deepseek-ai\    junction（npm run link 产出）
│   ├── research\                     插件加载机制的实测报告与配置树 dump
│   ├── HANDOVER.md                   交接说明
│   └── README.md
├── reference\                        ← 共享，不入任何仓库（两个项目都读它）
│   ├── deepseek-harness\             GitHub 克隆：真 TS 源码 + 设计文档【读】
│   │   └── 22949 个文件
│   └── dsh-packages\                 app.asar 解出：编译后 JS，283 包【跑】
│       └── node_modules\@deepseek-ai\    junction（第二套，给包之间互相 import 用）
└── agent-lab\                        ← 另一个项目（独立仓库，与本项目无代码依赖）
```

> `reference\dsh-packages\node_modules\` 是 `npm run link` 建的第二套 junction，
> **不是垃圾目录**，别删。原因见「四个反直觉的设计决定」第 4 条。
>
> **`reference\` 本身更不能删** —— 它是数据本体，`dsh-starter\node_modules\@deepseek-ai\`
> 里那 283 个条目只是指向它的 junction（占 0 字节）。两者不是重复的两份。
> 真实的磁盘占用：`reference\dsh-packages` 26.7 MB，两处 node_modules 各 0 MB。
>
> 如果你把本仓库单独 clone 到别处（没有 `reference\` 这个兄弟目录），
> `scripts/lib/reference-dir.mjs` 会依次向上找 `reference/`；
> 都找不到就落在仓库的兄弟目录 —— 所以两种布局都能跑。

---

## 读完这些之后，下一步读什么

按这个顺序，从"框架"走到"应用"。
**路径都相对 `reference/deepseek-harness/`**（真 TS 源码那一份，仓库外，见上）。
没跑过 `npm run fetch-source` 的话这些文件不存在 —— 见上文「为什么需要第 0 步」。
（同样只给路径、不做链接，原因见上文那个说明框。）

| 顺序 | 读什么 | 能回答什么问题 |
|---|---|---|
| 1 | `vendor/cordis/src/context.ts` | Context 是什么？`extend`/`isolate`/`intercept` 干什么用的？ |
| 2 | `vendor/cordis/src/service.ts` | Service 的构造契约、可调用服务、intercept 配置合并 |
| 3 | `vendor/cordis/src/registry.ts` | `ctx.plugin` 怎么解析插件形态、Fiber 怎么建出来 |
| 4 | `vendor/cordis/src/reflect.ts` | **`ctx.x` 到底怎么解析的** —— 读权限规则、traceable Proxy |
| 5 | `vendor/cordis/src/fiber.ts` | 状态机、epoch 机制、effect 与清理顺序 |
| 6 | `vendor/cordis/src/events.ts` | 五种分发模式的确切实现 |
| 7 | `vendor/timer/src/index.ts` | **一个完整、简短、地道的官方插件**长什么样 |
| 8 | `packages/deliverables/tool-present/src/index.ts` | **DSH 工具插件的最小完整范例**（`Config` + `inject` + `apply` + `defineTool`） |
| 9 | `packages/bundle/base/cordis.patch.yml` | DSH 装了哪些插件、怎么分组的 |
| 10 | `packages/bundle/web-app/cordis.patch.yml` + `presets/` | agent preset 树、工具到底挂在哪 |

> **关于行号**：仓库在演进，行号会漂。阅读地图里给的是**符号锚点**
> （`extend()`、`_refresh()` 这种），按符号搜索定位最稳；
> 想直接跳行的，见阅读地图末尾的「精确锚点表」，那份是对着
> `0.2.3-alpha.2` 实测的。

详细的导览（每个文件该重点看什么）见 [`docs/source-reading-map.md`](docs/source-reading-map.md)。

---

## 遇到问题

| 症状 | 原因 / 怎么办 |
|---|---|
| `Cannot find package '@deepseek-ai/cordis'` | 还没建 junction，跑 `npm run link` |
| `Cannot find package '@deepseek-ai/cosmokit' imported from .../cordis/lib/index.js` | junction 只建了一套。`npm run link` 会在参考树里补上第二套，原因见「四个反直觉的设计决定」第 4 条 |
| `npm run check` 报找不到 `.types/...` | 还没生成类型，跑 `npm run types:framework` |
| 运行 `.ts` 报 `ERR_INVALID_TYPESCRIPT_SYNTAX` | 用了不可擦除语法。看报错行，对照 `docs/ts-for-python-java-devs.md` 第 3.5 节 |
| `npm run check` 报框架源码里的错 | `.types` 是旧的。重新跑 `npm run types:framework` |
| 插件装了但 `ctx.tools` 没有 | `@deepseek-ai/dsh-tools` 没挂载，或者插件停在 PENDING（依赖没满足）。这是阶段 2-02 那个坑 |
| `s3:install` 报 `EPERM` / `EBUSY` | DeepSeek Harness 还在运行并持有 profile 的写锁。从**托盘**完全退出再试 |
| DSH 里装了插件但毫无反应 | 见阶段 3 README 的「排查清单」 |
