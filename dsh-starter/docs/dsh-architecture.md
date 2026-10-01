# DSH 是怎么搭起来的

这份文档回答一个问题：**一堆叫 `dsh-xxx` 的包，是怎么变成一个能用的应用的？**

读完之后你应该能看懂以下两件事：
- DSH 出厂时装了哪些插件、它们的依赖关系
- 一个插件从"磁盘上的一个目录"到"在某个 agent 里真的生效"，中间经过了什么

> 本文所有结论都来自对这份安装的实测（`dsh --dump-config` 的合成结果、
> `app.asar` 里的 `lib/index.js`、以及各包的官方 README）。
> 涉及源码的位置都给了 `文件:行号`。

---

## 一、三层结构

```
┌─────────────────────────────────────────────────────────────────┐
│  Electron 应用（DeepSeek Harness.exe）                           │
│   ├─ 主进程：desktop-host                                        │
│   └─ 渲染进程：Web UI（就是你现在看的这个界面）                     │
└─────────────────────────────────────────────────────────────────┘
                            │
                            ▼
┌─────────────────────────────────────────────────────────────────┐
│  dsh CLI / 启动器                                                │
│   ├─ 读 profile 的 package.json → dsh.profile.bundles            │
│   ├─ 按顺序合成每个 bundle 的 cordis.patch.yml                    │
│   ├─ 叠加 profile 的 cordis.patch.yml、$DSH_HOME/cordis.patch.yml │
│   └─ 把合成结果交给 Cordis Loader                                 │
└─────────────────────────────────────────────────────────────────┘
                            │
                            ▼
┌─────────────────────────────────────────────────────────────────┐
│  Cordis：Context + Service + Fiber + 事件总线                    │
│   加载出两棵**插件树**（见第三节）                                 │
└─────────────────────────────────────────────────────────────────┘
```

---

## 二、Profile：一次运行的完整配置

一个 profile 就是 `$DSH_HOME/profiles/<名字>/` 里的四五个文件。
你这台机器上是 `C:\Users\<user>\.dsh\profiles\desktop\`：

| 文件 | 作用 | 能不能手改 |
|---|---|---|
| `package.json` | 记录 `dsh.profile.bundles`（装了哪些组合包）和 `dependencies` | ✅ 改这里加插件 |
| `cordis.patch.yml` | **你的覆盖层**。改配置、启停插件都写这里 | ✅ 主要就改它 |
| `cordis.yml` | 插件树根，内容永远是 `[]` | ❌ 启动器每次会重写成 `[]` |
| `pnpm-workspace.yaml` | 包管理设置 | ❌ 交给 `dsh plugin` 管 |

`desktop` 这个 profile 比较特殊：**它由 Electron 应用独占管理**。
`dsh --profile desktop ...` 会被 CLI 直接拒绝：

```
error: profile "desktop" is managed exclusively by the Electron application
```

这不是 bug，是设计：desktop 的生命周期由 GUI 掌握，不允许外部 CLI 插一脚。

### 配置分层：谁覆盖谁

```
① bundle 层     按 dsh.profile.bundles 的顺序，逐个应用它的 cordis.patch.yml
② profile 层    profiles/desktop/cordis.patch.yml
③ home 层       $DSH_HOME/cordis.patch.yml
④ CLI 层        --patch 指定的文件
```

**后一层覆盖前一层，按行的 `id` 匹配。** 当前 desktop profile 的 bundles 是：

```json
"bundles": ["@deepseek-ai/dsh-base", "@deepseek-ai/dsh-web-app"]
```

`dsh-base` 提供了 Host 平面的全部基础设施（约 530 行补丁），
`dsh-web-app` 提供 Web 界面和四个 agent preset（约 560 行补丁）。
合成之后是 **1292 行 YAML，183 个顶层行**。

---

## 三、两棵插件树（最容易搞混的地方）

DSH 里同时存在两棵独立的 Cordis 插件树：

### 树 A：profile 树（Host 平面）

装着所有**共享服务**。你能在合成结果里看到它们：

| 行 id | 包 | 提供什么 |
|---|---|---|
| `tools` | `@deepseek-ai/dsh-tools` | **`ctx.tools`** —— 工具注册表 |
| `system-prompt` | `@deepseek-ai/dsh-system-prompt` | `ctx.systemPrompt` |
| `llm` | `@deepseek-ai/dsh-llm` | `ctx.llm` |
| `session` | `@deepseek-ai/dsh-session` | `ctx.session` |
| `agent` | `@deepseek-ai/dsh-agent` | agent 的创建与管理 |
| `timer` | `@deepseek-ai/cordis-plugin-timer` | `ctx.timer`（纯 Cordis 插件） |
| `hmr` | `@deepseek-ai/dsh-hmr` | 热重载 |
| `plugin-manager` | `@deepseek-ai/dsh-plugin-manager` | 安装/启停插件 |

### 树 B：per-agent preset 树

每个 `@deepseek-ai/dsh-agent-preset` 声明行有一个 `config.plugins`，
那是一个**独立的 Loader 树**（`dsh-agent-preset/lib/index.js`）。
出厂有四个 preset：`standard`（默认）、`ptc`、`minimal`、`cordis`。

**关键事实：面向模型的工具挂在树 B，不在树 A。**
`dsh-web-app` 故意把树 A 里的那几份工具插件设成 `disabled: true`
（`dsh-web-app/cordis.patch.yml:430-481,552-556`），真正的实例在 preset 里。

```
树 A（profile）                          树 B（preset-standard）
├─ tools        ← ctx.tools 在这里        └─ config.plugins:
├─ system-prompt                              ├─ persona
├─ llm                                        ├─ tool-bash / tool-pwsh
├─ session                                    ├─ tool-fs
├─ agent                                      ├─ tool-todo
├─ ...                                        ├─ tool-web
└─ starter-lab  ← 我们的插件插在这里            └─ ...
                  （工具全局可见）
```

### 该把插件放哪棵？

| 你的插件 | 放树 A（profile 顶层） | 放树 B（preset 内） |
|---|---|---|
| 提供共享服务（别的插件要 inject） | ✅ 必须 | ❌ 服务会困在 preset 内部 |
| 注册面向模型的工具，希望所有 agent 都能用 | ✅ 简单 | 需要逐个 preset 加 |
| 只对特定 agent 生效 | ❌ | ✅ |
| 加 prompt 段、policy | ❌ | ✅ |

**我们阶段 3 的插件选树 A**，理由写在 `stage3-dsh-plugin/cordis.patch.yml` 里。
官方对"scoped 工具"推荐树 B，等你要做精细控制时再迁移。

#### 两个实测出来的补充结论

**① "工具必须放 preset"并不是硬性规定。**
`dsh-base` 本身就在 profile 层挂了 `tool-fs` / `tool-pwsh` / `tool-workflow` /
`tool-subagent` 等工具插件（`dsh-base/cordis.patch.yml:267-399`）。
是 `dsh-web-app` 才把这些 Host 平面的副本设成 `disabled: true`
（`dsh-web-app/cordis.patch.yml:430-481,552-556`），改在 preset 里挂。
换句话说，"默认这样组织"是 web bundle 的选择，不是 Loader 的要求。

这一条我们是这么验证的：搭一个只有 `dsh-base + dsh-headless` 的 profile
（不装 `dsh-web-app`），启动它，然后读注册表 —— 看到 25 个全局工具，
包括 `read` / `write` / `pwsh` / `glob` / `grep`。说明它们确实是 base 提供的。

**② 没有 preset 会屏蔽全局工具。**
我们全文搜了所有 `.yml` 里的 `restrict` / `allow` / `deny`：**零命中**。
唯一的 `ctx.tools.restrict()` 调用点在 `dsh-subagent/lib/index.js:521`，
而且它作用在 `childCtx`（子 agent 的 context）上，用的是这次委派的 `toolFilter` 配置。

所以在 profile 层注册的工具，对使用**任何** preset 的 agent 都是可见的。
这直接决定了我们阶段 3 插件的落点选择是对的。
（验证方式：见 `stage3-dsh-plugin/verify-boot.mjs` —— 它真的启动了一个 DSH 进程，
确认 `lab_report` 出现在注册表里，并且旁边还有 24 个出厂工具。）

---

## 四、Bundle：插件的分发单元

**一个目录只要 `package.json` 里有 `dsh.bundle.patch` 字段，它就是一个可安装的组合包。**

```json
{
  "name": "@local/dsh-starter-lab",
  "type": "module",
  "exports": { ".": "./dist/index.js" },
  "dsh": { "bundle": { "patch": "./cordis.patch.yml" } }
}
```

`cordis.patch.yml` 是一个**顶层 YAML 数组**，每项是一条 patch 指令。
语义全部在 `applyEntryPatches()` 里（`cordis-plugin-include/lib/index.js:56-105`），
`dsh --dump-config` 调的也是同一个函数 —— 所以 dump 不会和真正启动不一致。

### 补丁方言

| 键 | 含义 |
|---|---|
| `id` | 目标行的 id。**非 insert** 的 patch 必须给，找不到就警告+跳过 |
| `name` | 只用来做**断言**（和目标的 name 不符就警告+跳过），**不是改名** |
| `insert` | 插入行。不带 `id` → 追加到顶层；带 `id` → 那个 id 必须是 **`group: true`** 的行 |
| `config` | 整体**替换**，**不深合并** ← 最容易踩的坑 |
| `disabled` | `true` / `false` / `!!js "表达式"` |
| `group` | `true` 表示这行是个分组，它的 `config` 是**子行数组** |
| `isolate` | `{ 服务名: true \| '标签' }`，给服务开独立作用域 |
| `inject` | 额外的依赖声明 |

两条最容易搞错的：

1. **`insert` 带 `id` 时目标必须是 group。** 我们实测过：`preset-standard`
   不是 group（它的 `config` 是 `{id, order, plugins}` 对象），
   所以 `- id: preset-standard` + `insert:` 会被**静默跳过**，只留一条警告。
   要改 preset 只能新建一个 preset，或者把它的 `config` 整个重写。

2. **`config` 是整体替换。** "我只改了 maxRows，怎么别的配置都没了？"
   —— 因为 id 定位的 patch 不深合并。

### `!!js` 表达式

`disabled: !!js "!ctx.get('profileContext')"` 这种写法在**每次挂载决策时**求值。
它被编译成 `new Function('ctx', 'expr', 'with (ctx) { return eval(expr) }')`
（`cordis-plugin-loader/lib/index.js:232-248`）。

**它能看到的**：`ctx.baseUrl`（补丁文件所在目录）、`ctx.<服务名>`、
`ctx.get('profileContext')`、以及真正的 Node 全局（`process`、`Buffer`…）。
**没有沙箱** —— 能写但别在里面干危险的事。
注意它**只在挂载时求值**，`--dump-config` 不会求值（dump 里原样打印）。

---

## 五、一个插件从磁盘到生效

```
① 目录里有 package.json（含 dsh.bundle.patch）
   └─ 这个字段是唯一的门槛（dsh-plugin-manager/lib/index.js:226-229）
② 目录能被 Loader 解析到
   └─ 三种可能：DSH 自带、profile 的 node_modules、或 file: 依赖
③ 补丁把一行插进插件树
   └─ 通常由安装动作写进 profile 的 dsh.profile.bundles 达成
④ Loader 按 name import 那个模块
   └─ 导出必须是：apply 函数 / 带 apply 的对象 / Service 类（默认导出）
⑤ Cordis 建一个 Fiber，校验 config，执行 apply
   └─ 这一步之后，插件注册的工具/服务/监听器才真正存在
```

第 ④ 步的导出形态（来自官方 `cordis-plugin-development` 技能）：

```js
// 形态一：函数插件（最常见）
export const name = 'my-plugin'
export const inject = ['tools']
export const Config = z.object({ ... })
export function apply(ctx, config) { ... }

// 形态二：服务插件（默认导出 Service 子类）
export default class MyService extends Service { ... }
```

**两种形态不要混用。**

---

## 六、安装插件：`install_bundle` 做了什么

官方入口是 `plugin_manager` 工具的 `install_bundle` 动作
（只在 `cordis` preset 的"创造模式"下才有这个工具）。
它在 `dsh-plugin-manager/lib/index.js:1691-1813`，按顺序：

1. 锁住 `<profile>/package.json`
2. 需要就先把 `allowBuilds` 写进 `pnpm-workspace.yaml`
3. 快照 `package.json` 和 `pnpm-lock.yaml`
4. 跑 `pnpm add <spec> --registry=<url>`（在 profile 目录里）
5. 失败就回滚那两份文件
6. 对比 `dependencies` 找出新增的包，检查它有 `dsh.bundle`
7. **解析**它声明的每个 patch 文件（提前发现语法错误）
8. 把包名**追加**到 `dsh.profile.bundles`
9. 若这个名字本来就在 `dependencies` 里 → 返回 `restart-required`；否则走 HMR 重载

`application` 的取值：`applied`（HMR 生效了）/ `restart-required` / `cancelled` / `failed`。

### 无依赖的本地组合包：最小手工等价物

官方文档明确说"不要手工复现这些步骤"，但**当你要在没有 `plugin_manager`
的环境里装东西时**（比如我们这个项目），等价操作只有三步：

```
① 在 <profile>/node_modules/<包名> 建一个目录联接，指向你的插件目录
② <profile>/package.json 的 dependencies 里加一条 "file:<你的目录>"
③ 把包名追加到 dsh.profile.bundles 的末尾
```

第 ③ 步必须**追加在末尾**：补丁分层是后者胜出，放最后你这层才有话语权。

本项目 `stage3-dsh-plugin/install.mjs` 就是这三步的可执行版本，
带备份和撤销。

> 实测补充：只要联接在了，**即使 `dependencies` 是空的，插件也能加载**
> —— 解析器找的是 node_modules，不是 dependencies 列表。
> 但 `install_bundle` 两个都写，而且少写 dependencies 会让插件管理器
> 认为它"未安装"从而无法卸载。所以照抄，别省。

---

## 七、加载失败怎么查

DSH **没有 `--verbose` / `DSH_LOG` / `LOG_LEVEL` 这类开关**。能用的手段有限：

| 手段 | 能看到什么 |
|---|---|
| `dsh --profile <名字> --dump-config` | 合成后的**配置**树（能看到行在不在、config 对不对）。**不能对 desktop 用** |
| Web GUI → 设置 → 插件 | 运行中的条目：`entryId` / `moduleName` / `enabled` / `fiberPhase` |
| 启动器的 stderr | `dsh: skipping profile bundle "<名字>": <原因>` 和 `dsh: disabling profile plugin <行>: <原因>` |
| `<profile>/.plugin-manager/logs/` | `install_bundle` 的 pnpm 日志 |
| `$DSH_HOME/logs/startup-*.log` | 只在启动自检失败时才写 |

**排查顺序**建议：

1. 行在合成树里吗？→ `--dump-config`（换个 profile 名，或看 GUI 的插件页）
2. 模块能 import 吗？→ 手工 `node -e "import('包名')"` 试试
3. 应用抛错了吗？→ 读该包的 `README.zh.md`，对照导出形态要求
4. **插件停在 PENDING 了吗？** → 这是最常见也最难发现的失败：
   依赖没满足时插件体一次都不跑，**而且不报错**。
   检查 `inject` 里的每个服务名是不是真的存在、提供它的行是不是被 `disabled` 了。

第 4 条值得单独强调，因为它是"装了插件但毫无反应"的头号原因。
阶段 2-02 专门演示了这个机制。

---

## 八、动手验证

这个项目里有三个脚本可以直接观察上面讲的东西：

```powershell
cd O:\DSH\Test\dsh-starter

# ① 补丁接线：用真 dsh 二进制合成一遍，确认我们的行落在树 A 顶层
npm run s3:verify
# → 产出 stage3-dsh-plugin/.verify/dump-config.yml（1292 行完整合成结果）

# ② 真实装载：从零搭一个最小 headless profile，真的启动一次 DSH，
#    由探针插件确认我们的插件已装载、工具已注册
npm run s3:verify:boot
# → 产出 stage3-dsh-plugin/.verify-boot/boot-report.json

# ③ 解出更多 DSH 源码来读
npm run extract-source
```

想自己搭一个最小 profile 玩玩，`verify-boot.mjs` 里就有全部三个文件的内容 ——
一个 profile 小到只需要：

```
profiles/myprofile/
├── package.json      { "dsh": { "profile": { "bundles": ["@deepseek-ai/dsh-base", "@deepseek-ai/dsh-headless"] } } }
├── cordis.yml        []
└── cordis.patch.yml  []      ← 你的覆盖层
```

然后 `dsh --profile myprofile "随便一个任务"` 就能跑。
想看别的组合：把 `verify-compose.mjs` 里的 profile 换掉，
或者在合成结果里搜任意包名，就能知道它在哪一层、被谁插进去的
（每段前面有 `# == <来源层>` 注释）。

---

## 附：本机现状速查

| 项 | 值 |
|---|---|
| DSH_HOME | `C:\Users\<user>\.dsh` |
| 当前 profile | `desktop`（由 Electron 独占） |
| profile 目录 | `C:\Users\<user>\.dsh\profiles\desktop` |
| bundles | `dsh-base` → `dsh-web-app` |
| 合成后行数 | 1292 行 / 183 个顶层行 |
| 默认 agent preset | `standard` |
| 创造模式 preset | `cordis`（唯一挂载 `dsh-tool-cordis` 并启用 `dsh-plugin-manager/tools` 的） |
| dsh CLI | `...\resources\runtime\cli\bin\dsh.cmd` |
| 自带 pnpm | `...\resources\runtime\pnpm\bin\pnpm.cjs` |
| 源码归档 | `...\resources\app.asar`（121 MB） |
