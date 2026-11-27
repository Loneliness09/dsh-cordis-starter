# dsh-cordis-starter

用**一个能跑的项目**入门 [Cordis](https://github.com/deepseek-ai/deepseek-harness) 框架与
**DeepSeek Harness (DSH)** 插件开发。

写给这样的你：会 Python / Java，有一定算法基础，但没写过 TypeScript；
想读 DSH 和 Cordis 的源码，以后能自己写插件、拓技术栈。

不是文档摘要，是能跑的东西 —— 19 个命令，一条一条都能验证。

---

## 这个仓库里有什么

```
dsh-starter/          ← 项目主体（三条学习路线 + 全部示例代码）
research/             ← 一份实测报告：DSH 插件加载机制（含 1292 行完整配置树）
reference/            ← 不入库。由 npm run extract-source 从本机 DSH 解出来
```

`dsh-starter/` 内部：

| 目录 | 内容 | 你能学到 |
|---|---|---|
| `stage1-typescript/` | 5 个可运行示例 | TS 基础，全程用 Python/Java 做对照 |
| `stage2-cordis/` | 6 个可运行示例 | Context / Service / inject / 事件 / 生命周期 / Config |
| `stage3-dsh-plugin/` | 一个完整插件 | 真 DSH 插件的解剖、三层验证、安装脚本 |
| `docs/` | 三份长文档 | 源码阅读地图、DSH 架构、TS 速查 |
| `scripts/` | 工具 | 解包 app.asar、建依赖链接、生成类型 |

---

## 快速开始

**前置条件**：Windows、Node ≥ 22.6（要 `--experimental-strip-types`）、
本机装有 DeepSeek Harness、Python 3（只需标准库）。

```powershell
cd dsh-starter

# 1) 准备参考源码（两份：克隆的真 TS 源码 + 本机 asar 解出的编译产物）
#    reference/ 不入库，clone 仓库后必须先跑这一步，否则文档里的链接全是 404
npm run fetch-source
#    GitHub 直连不通时加代理（端口换成你自己的）：
#    node scripts/fetch-source.mjs --proxy http://127.0.0.1:7897

# 2) 建依赖链接 + 从框架源码生成类型声明
npm run setup

# 3) 开始
npm run s1:01
```

**建议节奏**：先读 [`dsh-starter/README.md`](dsh-starter/README.md)，
然后直接跳到阶段 2。阶段 1 是工具性的，可以边写边查
[`docs/ts-for-python-java-devs.md`](dsh-starter/docs/ts-for-python-java-devs.md)。

---

## 为什么 `reference/` 不在仓库里

`npm run fetch-source` 会准备**两份**源码，分工不同：

| 位置 | 来源 | 形态 | 用途 |
|---|---|---|---|
| `reference/deepseek-harness/` | GitHub 克隆 | **真 TS 源码 + 4207 篇设计文档** | **读** —— 阅读地图、注释、流程图都基于它 |
| `reference/dsh-packages/` | 本机 `app.asar` 解出 | 编译后 JS，283 包 | **跑** —— `node_modules` 的 junction 指向它 |

它不入库有三个原因：可以一键再生、永远和你的 DSH 版本一致、避免 vendor 上游代码
（一共 184 MB）。

**但两者对"能不能跑"的影响不一样**（实测过）：

| 你想 | 需要 | 需要网络 |
|---|---|---|
| 跑阶段 1（纯 TS 示例） | 什么都不用 | 否 |
| 跑阶段 2/3、类型检查 | 只要 `dsh-packages`（本机 asar） | 否 |
| 点开文档里的源码链接 | 还要 `deepseek-harness`（克隆） | 是 |

也就是说 **GitHub 连不上不耽误学**，只耽误你点源码链接。离线时：
`node scripts/fetch-source.mjs --skip-clone`
（顺便说：它们**全是 MIT 许可** —— `dsh-*` 包是 `Copyright (c) 2026 DeepSeek`，
`cordis`/`cosmokit`/`schemastery` 是 `Copyright (c) 2021-present Shigma` ——
所以不提交是工程选择，不是许可限制。）

---

## 三层验证的插件

`stage3-dsh-plugin/` 里那个插件（给 agent 加一个「本会话工具使用统计」工具）
是分层验证过的，一层比一层接近真实：

| 命令 | 验证的是 | 用的东西是真的吗 |
|---|---|---|
| `npm run s3:smoke` | 插件**逻辑**（30 项断言） | 真 Cordis + 真 `dsh-tools` 注册表 |
| `npm run s3:verify` | 补丁**接线**（8 项断言） | 真 `dsh` 二进制合成 profile |
| `npm run s3:verify:boot` | **真实装载**（11 项断言） | 真 DSH 进程启动，真 Loader |

`verify:boot` 的做法值得一提：它在最小 headless profile 里额外装一个**探针插件**，
探针声明 `inject: ['lab']` —— 而 `lab` 是我们的插件提供的服务。Cordis 的规则是
「依赖不满足就不装载」，**所以探针能跑起来，本身就证明了我们的插件已被真实 DSH 装载**。
整个过程不调用任何模型 API（探针 76 毫秒就退出了）。

---

## 项目里几个反直觉的设计决定

都有原因，详细解释见 [`dsh-starter/README.md`](dsh-starter/README.md)：

1. **运行时和类型走两条路** —— `node_modules` 指向编译产物，`tsconfig.paths`
   指向从框架源码生成的 `.d.ts`。因为框架源码用了 `const enum`/`namespace`，
   不该拖累你自己代码的严格度。
2. **TypeScript 单独装在 `toolchain/`** —— 免得 `npm install` 把那 283 个手建
   junction 当「多余包」剪掉。
3. **示例代码避开 `enum`/`namespace`/参数属性** —— 我们用
   `node --experimental-strip-types` 直接跑 `.ts`，它只擦类型、不生成代码。
4. **junction 要建两套** —— Node 会把 junction 解开成真实路径，再从真实路径
   向上找 `node_modules`。只建一套就会报
   `Cannot find package '@deepseek-ai/cosmokit' imported from .../cordis/lib/index.js`。

---

## 已知限制

- **只在 Windows 上验证过。** 依赖 junction、`dsh.cmd`、Windows 路径引号行为。
  核心内容（Cordis、示例代码）是跨平台的，但 `scripts/` 和两个 `verify-*.mjs` 不是。
- **DSH 包的 `.d.ts` 是手写垫片。** DSH 以 `app.asar` 分发，里面一个 `.d.ts` 都没有，
  所以 `stage3-dsh-plugin/src/types/` 下那份是照官方 README 和已编译代码写的，
  比真 API 宽松（`output.schema` 的类型没约束）。
- **插件没有装进任何真实 profile。** 加载验证跑在隔离的 `DSH_HOME` 里；
  `install.mjs` 写好了也测过，但装进你自己的 profile 需要重启 DSH。

---

## 许可

本仓库自己的代码（`dsh-starter/`、`research/`）以 [MIT](LICENSE) 许可发布，
Copyright (c) 2026 Jarvis Sun。

它讨论和引用的第三方代码各自归其作者，也都是 MIT：

- `cordis` / `cosmokit` / `schemastery` —— Copyright (c) 2021-present Shigma
- DeepSeek Harness 及其 `dsh-*` 包 —— Copyright (c) 2026 DeepSeek，
  上游在 [deepseek-ai/deepseek-harness](https://github.com/deepseek-ai/deepseek-harness)

这些包**不随本仓库分发**，而是由 `npm run extract-source` 从你本机安装的
DeepSeek Harness 中解出（见「为什么 `reference/` 不在仓库里」）。
