# 阶段 3：`@local/dsh-starter-lab`

一个**真的能装进 DSH** 的插件。它做一件小事，但把 DSH 插件的四类扩展点都用了一遍，
是"抄改即用"的模板。

---

## 它做什么

给每个 agent 加一个 `lab_report` 工具：让模型可以查自己**这一轮用了哪些工具、各调用了几次**。
比如你问"你刚才都用了什么工具"，我（模型）就能调它来回答。

顺带它还提供一个 `lab` 服务，别的插件可以 `inject` 它拿到同一份统计。

**为什么选这个功能？** 因为它足够小能一次看懂，又足够真——用到了 Config、Service、
Tool、Event 四类扩展点，而且没有文件 I/O、没有网络、没有副作用，测试起来是确定性的。

---

## 先跑起来（不需要装进 DSH）

```powershell
cd O:\DSH\Test\dsh-starter

npm run s3:build         # TypeScript → dist/index.js
npm run s3:check         # 类型检查
npm run s3:smoke         # 30 项断言，装在**真 Cordis + 真 dsh-tools 注册表**上跑
npm run s3:verify        # 用**真 dsh 二进制**合成一遍 profile，确认补丁接线正确
npm run s3:verify:boot   # 用**真 DSH 进程**启动一次，确认插件真的被装载了
```

三层验证，一层比一层接近真实。**三个都通过，才算"这个插件是活的"。**

| 命令 | 验证的是 | 用的是真的吗 | 断言数 |
|---|---|---|---|
| `s3:smoke` | 插件**逻辑** | 真 Cordis + 真 `dsh-tools` 注册表（不是 mock） | 30 |
| `s3:verify` | **补丁接线** | 真 `dsh` 二进制合成 profile（`--dump-config`） | 8 |
| `s3:verify:boot` | **真实装载** | 真 DSH 进程启动，真 Loader，真插件树 | 11 |

### `s3:smoke` 覆盖了什么

关键在于它不是 mock：脚本里 `await ctx.plugin(ToolRuntime)` 挂的是
**`@deepseek-ai/dsh-tools` 的真实实现**，然后 `ctx.tools.execute(...)` 走的是
真实的五阶段执行流水线（pre-execute 策略 → 守卫 → 分发 → post-execute →
finalizeContent → `tools/result` 通知）。

所以它验证的是**插件逻辑本身**：

| 组 | 验证内容 |
|---|---|
| 0 | `Config` schema：默认值填充、类型检查、非整数/负数被拒 |
| 1 | 装载后 `ctx.tools` 可用、fiber ACTIVE、`lab` 服务注册、工具进了真注册表 |
| 2 | 工具能被调用，`render` 产出的内容块是模型能读的 JSON |
| 3 | `tools/result` 监听器确实在记账，失败的调用被标记 |
| 4 | `max_rows` 截断、`reset` 副作用 |
| 5 | 协作式取消（`exec.signal`） |
| 6 | 卸载后服务与工具都消失，没有泄漏 |
| 7 | 非法配置被 `apply` 里的第二层校验拒绝 |

它**验证不了**的是 Loader 接线和真实装载——那是后两个命令的活。

### `s3:verify` 做了什么

它把 `desktop` profile 复制到一个隔离的 `DSH_HOME`，改个名字（因为
`dsh --profile desktop` 会被拒绝），用 `install.mjs` 装上我们的 bundle，
然后跑 `dsh --profile starter-verify --dump-config`，断言：

```
# == @local/dsh-starter-lab       ← 分层来源标注
- id: starter-lab
  name: '@local/dsh-starter-lab'
  config:
    track: []
    maxRows: 10
```

`--dump-config` 调的是和真正启动时**同一个** `applyEntryPatches()`
（`cordis-plugin-include/lib/index.js:56`），所以这份 dump 不会和实际启动结果漂移。

产物存在 `.verify/dump-config.yml`（1292 行完整合成结果），可以自己翻。

### `s3:verify:boot` 做了什么 —— 最强的一步

前两个命令都还没证明"真实的 DSH 启动流程会不会真的把它装载起来"。
这个命令补上那一段，做法很直接：

1. **从零搭一个最小 headless profile**（`dsh-base` + `dsh-headless` + 我们 + 探针）。
   为什么不复制 desktop？因为 desktop 是 **web** 应用：它不接受位置参数，
   而且启动时会开 HTTP 端口。`dsh-headless` 的官方描述是
   "one-shot task mode directly over dsh-base"——不开端口、不留后台进程。
2. **装两个组合包**：我们的插件，加一个 `@local/dsh-boot-probe` 探针。
3. **真的启动一次 DSH**。
4. 探针声明了 `inject: ['lab']`，而 `lab` 是我们的插件提供的服务。
   Cordis 的规则是"依赖不满足就不装载"——**所以探针能跑起来，
   本身就证明了我们的插件已经装载完成**。
5. 探针再去真实注册表里查 `lab_report`，把结论写进 JSON，然后 `process.exit(0)`。

实测结果是 11 项全通过，其中包括：

```
✓ ctx.lab 存在 —— 即我们的插件已经装载并注册了服务   服务类名 LabService
✓ lab_report 出现在真实的工具注册表里                可见工具 25 个
✓ 探针模块是从隔离 profile 的 node_modules 里加载的
✓ 注册表里也能看到 DSH 出厂的工具（排除"注册表是空的"这种可能）
    进程退出码 0；探针等待工具出现用了 76 ms；Node v24.18.1
```

最后那条"出厂工具"的断言很重要：如果注册表是空的，`lab_report` 在里面
也说明不了什么。它能同时看到 `read` / `write` / `pwsh` 这些出厂工具，
才说明我们看到的是一张**真的、活的**注册表。

而且**整个过程一次模型 API 都没调用** —— 探针在 agent 开始干活之前就退出了
（76 毫秒）。这也是把它做成独立脚本而不是塞进 smoke 的原因：
它必须真的启动一个 DSH 进程。

> 顺带发现两件有用的事：
> ① `dsh-base` 本身就在 **profile 层**挂了 `tool-fs` / `tool-pwsh` / `tool-workflow`
>    这些工具插件；`dsh-web-app` 才把它们在 Host 平面设成 `disabled: true`，
>    改在 agent preset 里挂。所以"工具必须放 preset"并不是硬性规定。
> ② 没有任何 preset 对全局工具做 `restrict`（唯一的调用点是 `dsh-subagent`
>    给**子 agent** 用的 `toolFilter`）。所以在 profile 层注册的工具
>    对使用任何 preset 的 agent 都是可见的 —— 我们的放置方式是对的。

### `verify-compose.mjs` / `verify-boot.mjs` 里踩到的两个 Windows 坑

注释里都写了原因，这里也列一下：

1. **子进程输出不能用管道捕获。** DSH 的沙箱不允许程序打开命名管道，
   所以 `child_process` 用默认的 `stdio: 'pipe'` 会静默失败（stdout/stderr 都是空的）。
   改成把 fd 交给子进程做文件重定向就绕开了。
2. **`shell: true` + 参数数组不会给可执行文件路径加引号。**
   Windows 的用户名里常带空格（`C:\Users\Some Name\...`），会得到
   `'C:\Users\Some' is not recognized as an internal or external command`。
   所以要把整条命令行拼成一个字符串。
3. 还有一条不算坑但容易忽略：本脚本自己就跑在一个 profile 启动的 Harness 里，
   `DSH_PROFILE` / `DSH_PROFILE_DIR` 会从当前 shell **泄漏**给子进程，
   让断言变成假的。所以要显式从子进程环境里删掉它们。

---

## 装进 DSH（可选）

```powershell
npm run s3:install
```

### ⚠️ 三条你必须先知道的事

1. **你正在对话的这个 GUI 就是 `desktop` profile。** 装完必须重启 DSH 才生效，
   而**重启会终止当前会话**。
2. **运行中的应用持有 profile 的写锁。** 所以要先从**托盘**完全退出
   DeepSeek Harness（关窗口不算），再运行安装脚本，然后再打开。
3. **`dsh --profile desktop ...` 用不了。** CLI 会拒绝：
   `profile "desktop" is managed exclusively by the Electron application`。
   安装只能靠脚本直接改 profile 文件（这正是 `install.mjs` 做的事）。

`install.mjs` 会备份 profile 的 `package.json`、打印完整的撤销命令、
并且在写不进去的时候明确告诉你是锁的问题。

不想动你的环境完全没问题 —— 前三个命令已经把插件本身验证透了。

### 装完之后怎么确认生效

1. **设置 → 插件** 里应该能看到 `@local/dsh-starter-lab` 这一行
2. 新开一个会话，问："你这一轮用了哪些工具，各几次？"
   模型应该会调用 `lab_report`
3. 想调整行为，改 profile 的 `cordis.patch.yml`：

```yaml
- id: starter-lab
  name: '@local/dsh-starter-lab'
  config:
    track: ['bash', 'read_file']   # 只统计这两个
    maxRows: 5
```

⚠️ 记住阶段 3 那个坑：**id 定位的 patch 会整体替换 `config`，不做深合并**。
所以要么把字段写全，要么接受"没写的字段用 schema 默认值"。

---

## 逐段解剖

### `package.json` —— 组合包清单

```json
{
  "name": "@local/dsh-starter-lab",
  "type": "module",
  "exports": { ".": "./dist/index.js" },
  "dsh": { "bundle": { "patch": "./cordis.patch.yml" } }
}
```

`dsh.bundle.patch` 是**唯一的门槛** —— 有这个字段，这个目录就是一个可安装的组合包
（`dsh-plugin-manager/lib/index.js:226-229`）。没有它，装上去只会得到 `not-bundle` 错误。

`exports` 必须指到编译产物：DSH 不做 TypeScript 编译，Loader 只 `import` 包入口。

### `cordis.patch.yml` —— 怎么插进插件树

```yaml
- insert:
    - id: starter-lab
      name: '@local/dsh-starter-lab'
      config: { track: [], maxRows: 10 }
```

一行 insert，追加到 profile 插件树的顶层。文件里有大段注释解释：
- 补丁方言的保留键和语义
- 为什么 `config` 是整体替换
- **为什么我们选 profile 顶层而不是 agent preset**（以及要改的话该怎么做）

这是整个阶段 3 最值得细读的文件之一。

### `src/index.ts` —— 插件本体

按 5 个小节组织，每节都对应一个真实问题：

| 节 | 内容 | 关键学习点 |
|---|---|---|
| 1 | `LabService extends Service` | 服务构造契约；**不要用 `#private`**（traceable Proxy 会破坏它） |
| 2 | `name` / `inject` / `Config` 三个导出 | Host 插件必须导出什么 |
| 3 | `Config = z.object({...})` | schemastery；`.default()` vs `.required()`；`z.natural()` |
| 4 | `reportOutputSchema` | DSH 的输出 schema DSL（`required: true` 写在字段内，不是 JSON Schema 的数组） |
| 5.1 | `ctx.plugin(LabService)` | 怎么提供服务 |
| **5.2** | **`ctx.inject(['lab'], inner => ...)`** | **本文件最重要的一节**：为什么 `apply` 里读不到自己提供的服务，附源码级解释 |
| 5.3 | `ctx.on('tools/result', ...)` | `emit` 模式的时序限制：它看到的是已完成的历史，不含当前这次 |
| 5.4 | `ctx.tools.register(defineTool({...}))` | 参数 DSL、类型推导、`render`、`exec.signal` 协作式取消 |
| 5.5 | `ctx.effect(...)` | 生命周期日志 + 显式交回 disposer |

### `src/types/*.d.ts` —— 缺失的类型垫片

**为什么需要手写？** 因为 DSH 以 `app.asar` 分发，而里面**一个 `.d.ts` 都没有**
（我们数过）。官方源码库里有，但你没有源码 checkout。所以：

| 文件 | 作用 |
|---|---|
| `dsh-tools.d.ts` | 手工声明的 `defineTool` / `ToolRegistry` / `ToolExecution`，含 `InferArgs` 类型体操 |
| `cordis-augment.d.ts` | 用声明合并把 `ctx.tools` 和 `tools/result` 事件注入 Cordis 类型 |
| `dsh-system-prompt.d.ts` | 冒烟测试需要（因为 `ToolRuntime` 声明了 `static inject = ['systemPrompt']`） |

`dsh-tools.d.ts` 里的 **`InferArgs`** 特别值得读：它用条件类型把
"参数声明"映射成"`execute` 收到的对象类型"，机制和官方实现一样
（官方在 `src/schema.ts`，多支持了几种容器和 `oneOf`）。
看懂它就等于看懂了官方那套类型体操。

### `test/smoke.ts` —— 30 项断言

值得注意的写法：
- 用真实的 `ToolRuntime` 和 `SystemPrompt` 服务，不 mock
- `describe()` 辅助函数演示**可辨识联合 + 收窄**的实战用法
- 多处断言旁边写了"为什么是这个值"，比如
  "报告不含当前这一次调用（`tools/result` 在工具体之后才派发）"

### `install.mjs` / `verify-compose.mjs`

`install.mjs` 是 `install_bundle` 对"无依赖本地组合包"的**最小手工等价物**：
建 junction + 改 `dependencies` + 追加 `dsh.profile.bundles`（必须追加在**末尾**，
因为补丁分层是后者胜出）。它也可以装别的组合包（`--bundle-dir`），
`verify-boot.mjs` 就是用这个能力装启动探针的。

`verify-compose.mjs`（真 dsh 合成一遍）和 `verify-boot.mjs`（真 DSH 启动一次）
是两个不同层次的验证。前者证明"配置树对了"，后者证明"插件真的被装载了"。

---

## 排查清单：装了插件但没反应

按这个顺序查。**第 4 条是头号原因。**

| # | 检查 | 怎么看 |
|---|---|---|
| 1 | 行在合成树里吗？ | `npm run s3:verify`，或看 GUI 的 设置 → 插件 |
| 2 | 模块能 import 吗？ | `node -e "import('@local/dsh-starter-lab')"`（在 profile 目录里跑） |
| 3 | 导出的形态对吗？ | 必须是 `apply` 函数 / 带 apply 的对象 / Service 类默认导出，**不能混用** |
| 4 | **插件是不是停在 PENDING？** | 依赖没满足时插件体一次都不跑，**而且不报错**。检查 `inject` 里每个服务名是否真的存在、提供它的行是否被 `disabled` |
| 5 | 服务名拼对了吗？ | `inject: ['tools']` 里的 `tools` 必须和 `super(ctx, 'tools')` 完全一致 |
| 6 | Config 校验过了吗？ | 校验失败会让 fiber 变 FAILED。看日志或 GUI 的插件页 |
| 7 | 改的是生效的那一层吗？ | 有四个补丁层（bundle → profile → home → CLI），后者盖前者 |

---

## 下一步可以做什么

改这个插件来练手，从易到难：

1. **改 Config** —— 加一个 `includeFailures: boolean`，让报告可以选择不列失败的调用。
   体会 schema + `cordis.patch.yml` 的往返。
2. **加第二个工具** —— 比如 `lab_reset` 专门清空统计。
   注意：有副作用的工具应该独立成一个工具，而不是藏在 `reset` 参数里。
3. **换一个扩展点** —— 用 `ctx.systemPrompt.section()` 加一段提示词（需要先查
   `api-catalog.js` 确认签名）。
4. **加一条策略** —— 用 `ctx.tools.guard(...)` 或监听 `tools/pre-execute`
   watermark，做一次"某些工具在某种条件下不允许调用"。
   **读 `dsh-agent-preset/skills/cordis-plugin-development/references/practices.md`
   再动手** —— 里面讲了从弱到强的扩展点选择顺序。
5. **做一个 UI 插件** —— 在 Web 界面上加一个面板显示这张统计表。
   起点是官方模板
   `dsh-agent-preset/skills/cordis-plugin-development/templates/decoration/`（四个文件）。
   这一步会引入 `dsh.client` 清单和 slot 注册，是另一个量级的工作。
6. **把插件挪到 agent preset 里** —— 体会两棵树的差别和 `isolate` 的作用。
   做法见 `cordis.patch.yml` 末尾的注释。
