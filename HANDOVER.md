# 交接说明 · 项目一：`dsh-starter`

给**接手这个仓库的另一个会话**看。

目标：5 分钟内知道这里有什么、什么已经验证过、**哪些坑别再踩第二遍**。

---

## 0. 一句话

这是一个用 Python/Java 开发者的认知起点、教 TypeScript + Cordis 框架 + DeepSeek Harness
插件开发的入门项目。**已完成并推送**，当前处于冻结状态（除非有人要修 bug）。

- 仓库：<https://github.com/Loneliness09/dsh-cordis-starter>
- 本地：`O:\DSH\Test`（`dsh-starter/` + `research/` + 被忽略的 `reference/`）
- 验证状态：**19 个 npm 命令全部通过**，含一次真实 DSH 进程启动验证

---

## 1. 现在是什么状态

| 部分 | 状态 |
|---|---|
| 阶段 1 TypeScript（5 个示例） | ✅ 完成，零依赖可跑 |
| 阶段 2 Cordis（6 个示例） | ✅ 完成，跑真框架 4.0.4 |
| 阶段 3 DSH 插件（可安装 bundle） | ✅ 完成，三层验证全过 |
| 文档（阅读地图 / 架构 / TS 速查） | ✅ 完成 |
| 插件装进用户的 `desktop` profile | ❌ **没做**，需要重启 DSH 会断开对话，故意留给用户 |
| 非 Windows 平台 | ❌ 未验证（junction、`dsh.cmd`、路径引号都是 Windows 特有） |

---

## 2. 文件地图

仓库根是 `dsh-cordis-starter\`。它**不是工作区根** —— 工作区根是它的上一层：

```
O:\DSH\Test\                       ← 工作区根（不是 git 仓库，只是容器）
├── dsh-cordis-starter\            ← 本仓库（git 根在这里）
│   ├── .git\
│   ├── README.md                  项目一的门面（GitHub 首页）
│   ├── HANDOVER.md                本文件
│   ├── LICENSE                    MIT
│   ├── dsh-starter/               项目主体（41 个入库文件）
│   │   ├── stage1-typescript/     5 个可运行示例：值/类型 → 类 → 泛型 → 异步 → 声明合并
│   │   ├── stage2-cordis/         6 个：Context/plugin → Service/inject → 事件 → effect → Config → 组合
│   │   ├── stage3-dsh-plugin/     可安装插件 + 30 项冒烟测试 + 两个 verify 脚本
│   │   ├── docs/                  阅读地图（含精确锚点表 + 版本差异表）、DSH 架构、TS 速查
│   │   └── scripts/               asar 解包、fetch-source、建 junction、生成 .d.ts
│   └── research/                  项目一的实测报告（64 KB）+ 配置树 dump
├── reference\                     ⚠️ 不入任何仓库。fetch-source 生成，183 MB
│   ├── deepseek-harness/          GitHub 克隆：真 TS 源码 + 4207 篇设计文档【读】
│   └── dsh-packages/              app.asar 解出：编译后 JS，283 包【跑】
└── agent-lab\                     另一个项目（独立仓库，与本项目无代码依赖）
```

> **`reference/` 在仓库外面**（工作区根下，两个项目共享）。
> `scripts/lib/reference-dir.mjs` 会依次向上找 `reference/`，
> 所以"仓库内"和"仓库旁边"两种布局都能跑。
> 文档因此**只用代码字体给路径、不做 Markdown 链接** —— 指向仓库外的链接
> 在 GitHub 上必然 404，换克隆位置也会失效。

**两条最重要的命令**：

```powershell
cd dsh-cordis-starter/dsh-starter
npm run fetch-source   # 准备两份源码（克隆失败不影响跑，见下）
npm run setup          # 建 junction + 生成 .d.ts
```

---

## 3. 已验证的事实（可直接复现）

这些不是推断，是跑出来的。**接手时不要凭直觉推翻它们，先自己复现一遍**。

```powershell
# 全量回归（19 个命令）
npm run link; npm run types:framework; npm run check
npm run s1:01 .. s1:05; npm run s2:01 .. s2:06
npm run s3:check; npm run s3:build; npm run s3:smoke; npm run s3:verify; npm run s3:verify:boot
```

| 事实 | 怎么证的 |
|---|---|
| **跑起来不需要 GitHub 克隆** | 把 `reference/deepseek-harness` 藏起来，10 项验证全过 |
| **阶段 1 连 reference 都不需要** | 把整个 `reference/` 藏起来，只有 `s1:*` 能跑 |
| 插件能在真 DSH 里装载 | `s3:verify:boot` 用探针插件证明（11 项断言，不调模型 API） |
| 补丁接线正确 | `s3:verify` 真 `dsh --dump-config`，1370 行合成树，8 项断言 |
| 工具逻辑正确 | `s3:smoke` 真 `dsh-tools` 注册表，30 项断言 |
| 工具可注册在 profile 层且全局可见 | 探针在真实注册表里看到 25 个工具，含 24 个出厂工具 |

**验证的设计思路值得复用**：分三层（逻辑 / 接线 / 真实装载），一层比一层接近真实。
其中 `s3:verify:boot` 的探针技巧是核心：

> 探针插件声明 `inject: ['lab']`，而 `lab` 是待验证插件提供的服务。
> Cordis 的规则是"依赖不满足就不装载"——
> **所以探针能跑起来这件事，本身就证明了待验证插件已装载完成**。

---

## 4. 踩过的坑（按类别，每条都是真花过时间的）

### A. Cordis 语义 —— 这些是框架行为，不是 bug

| 症状 | 根因 | 修法 |
|---|---|---|
| 插件体在 `ctx.plugin()` 返回后才执行 | `_reload()` 里先 `await Promise.resolve()` | 永远 `await ctx.plugin()` |
| `root.fiber.dispose()` 什么都关不掉 | 根 fiber 的 `dispose` 实现成 `restart()` | 关停要销毁子 fiber |
| **自己 `apply` 里读不到自己提供的服务** | `provide()` 只写进**提供者自己**的 fiber store | 用 `ctx.inject(['x'], inner => ...)` |
| `#private` 字段报 `Cannot read private member` | `ctx.svc` 返回 traceable Proxy，不是原实例 | 用 TS `private`；或 `[symbols.original]` |
| `ctx.svc !== ctx.svc` | 每次读都新建 proxy | 比较前取 `[symbols.original]` |
| 改了 `check()` 的条件服务还是不可用 | **框架不轮询** | 显式 `ctx.reflect.notify(['名'])` |
| waterfall 里下游行为整个消失 | 监听器没 `return next()` = 否决 | 不拥有决策权就必须 `return next()` |
| `next(newValue)` 改写无效 | `next` **没有形参**，参数被静默忽略 | `const r = await next(); return 改写(r)` |
| `emit` 拿不到返回值 | `emit` 丢弃返回值、不等 async | 用 `waterfall`/`bail`/`serial` |
| `await fiber` 之后再 `await fiber` 没等 | `await` 把 thenable 拆成真 Fiber | `await fiber.await()` |
| 生成器 effect 的 `return` 报 TS2769 | 运行期收、类型不收 | 统一用 `yield` |

### B. Windows + Node junction（最容易吃暗亏的一类）

| 症状 | 根因 | 修法 |
|---|---|---|
| `Cannot find package '@deepseek-ai/cosmokit' imported from .../cordis/lib/index.js` | Node 把 junction **解成真实路径**再从真实路径向上找 `node_modules` | **两处都建 junction**（项目内 + 参考树内） |
| 判断"链接是否已存在"永远失败 | `lstatSync(j).isSymbolicLink()` 是 `false`，而 `readdirSync().isSymbolicLink()` 是 `true` —— **两套 API 互相矛盾** | 用语义判据（解开后能读到同名包） |
| 担心 `rmSync(recursive)` 把源包删掉 | Node 眼里 junction 是目录 | 只用 `rmdirSync`（Windows 的 RemoveDirectory 作用于链接本身） |
| `cpSync(recursive)` 报 `errno 1314 / ERROR_PRIVILEGE_NOT_HELD` | 目标端重建 reparse point 需要特权 | 别递归复制含 junction 的目录；只复制需要的配置文件 |
| `'C:\Users\Some' is not recognized` | `shell:true` + 参数数组**不给路径加引号** | 拼成一整条命令行字符串 |

### C. DSH 插件模型

| 知识点 | 内容 |
|---|---|
| bundle 的唯一门槛 | `package.json` 里 `dsh.bundle.patch` 字段 |
| **patch 的 `config` 是整体替换** | 永不深合并。"只改了一个字段，怎么别的都没了"就是这个 |
| `insert` 带 `id` 时 | 目标必须是 `group: true` 的行，否则**静默跳过**（`preset-standard` 就不是） |
| desktop profile | CLI 硬性拒绝（`managed exclusively by the Electron application`）+ 运行中持有写锁 |
| 工具挂载位置 | 可注册在 profile 层（全局可见）；官方默认放 preset 层，但不是硬性规定 |
| 类型声明 | asar 里 **0 个 `.d.ts`**，只能手写垫片 |
| 版本差异 | `Service.resolveConfig` → `resolveIntercept`（0.2.3 起）；`cordis-plugin-development` 技能已被移除 |

### D. 工具链 / TypeScript

| 症状 | 根因 | 修法 |
|---|---|---|
| 运行 `.ts` 报 `ERR_INVALID_TYPESCRIPT_SYNTAX` | `--experimental-strip-types` 只擦类型不生成代码 | 禁 `enum`/`namespace`/参数属性；开 `erasableSyntaxOnly` 拦住 |
| 一堆诡异语法错误 + 末尾 `Unterminated template literal` | 注释里写了 `**/*.d.ts`，其中 `**/` 含 `*/`，**提前结束了块注释** | 注释里别写 `**/` |
| `Object.assign(fn, { name: 'x' })` 抛 TypeError | 函数 `name` 只读 | `Object.defineProperty` / 函数声明 / 对象插件 |
| 框架源码过不了 strict | Cordis 用了 `const enum`/`namespace` 且没开 strict | 用 `--noCheck` 生成 `.d.ts`，让严格模式只作用于自己的代码 |

### E. 本机运行环境的两个限制（做自动化时必踩）

| 限制 | 表现 | 应对 |
|---|---|---|
| **沙箱禁止命名管道** | MSYS `sh.exe`/`bash.exe` 直接 `couldn't create signal pipe, Win32 error 5` → git 调用凭据助手失败 → 推到 GitHub 报 `could not read Username` | 需要放宽沙箱执行推送；或用 `-c http.proxy=` + 提权一次 |
| **捕获子进程输出会触发上一条** | 管道/变量捕获时 sh.exe 起不来 | 用 `stdio: 'inherit'`，别接管道 |
| GitHub 直连不通 | `Failed to connect to github.com port 443` | 走代理 `-c http.proxy=http://127.0.0.1:7897`（用户本机有 Clash） |

### F. 编码坑（会**永久损坏**文件）

| 症状 | 根因 | 修法 |
|---|---|---|
| 中文全变乱码 | PowerShell `Get-Content -Raw \| Set-Content` 默认按 ANSI(GBK) 解码 UTF-8 | 用 `[System.IO.File]::ReadAllText/WriteAllText` + `UTF8Encoding($false)` |
| `ConvertFrom-Json` 报莫名参数错误 | PowerShell 5.1 解析器怪癖 | 用 `node -e "JSON.parse(...)"` 复核，别信 PS 的报错 |

---

## 5. 没做完 / 已知限制

1. **插件没装进任何真实 profile。** 加载验证跑在隔离 `DSH_HOME` 里；`install.mjs` 写好也测过，但装进用户自己的 profile 需要重启 DSH（会断开对话）。
2. **只在 Windows 验证过。** `scripts/` 和两个 `verify-*.mjs` 依赖 junction、`dsh.cmd`、Windows 引号行为。
3. **DSH 类型垫片是手写的。** `output.schema` 的类型没有约束，比真 API 宽松。
4. **`reference/` 不入库**（184 MB，可再生）。它在**仓库外面**（工作区根下），
   文档只用代码字体给路径、不做链接，没跑 `fetch-source` 时那些文件不存在 —— 这是**预期行为**，不是 bug。
5. **两套源码有版本差**：克隆 `0.2.3-alpha.2` vs 本机 asar `0.2.0-rc.2`。写文档时行号会漂，**以符号名为锚点**。

---

## 6. 接手建议

**如果你想继续完善它：**

- 先跑一遍第 3 节的全量回归，确认基线是绿的
- 改 Cordis 相关代码前，先读 `dsh-starter/docs/source-reading-map.md` 的**附录三（精确锚点表）**
  和**附录四（版本差异表）**，能省掉大量试错
- 动 `scripts/*.mjs` 时注意第 4 节 B/E 两类坑

**如果你想另起炉灶做自己的 agent：**

这个项目的 `stage3-dsh-plugin/` 是最好的模板来源 —— 它示范了
完整的 bundle 结构、三层验证策略、以及探针证明装载的技巧。

**不要做的事：**

- ❌ 别把 `reference/` 提交进仓库（184 MB 且会过期）
- ❌ 别在文档里用行号当锚点（框架在演进，用符号名）
- ❌ 别信 PowerShell 的 JSON 报错和文件读写编码（见 4.F）
- ❌ 别指望 `root.fiber.dispose()` 能关掉任何东西

---

## 7. 一句话总结

这个项目最值钱的不是那些示例代码，是 **6 份"症状→根因→修法"的坑表**。
每个坑都真实花过时间，其中"junction 真实路径解析"和"自己提供的服务自己读不到"
这两条，是 Cordis 生态里最容易吃暗亏的地方。
