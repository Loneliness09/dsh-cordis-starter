# research —— 关于 DSH 插件加载机制的实测资料

这些文件是为了搞清一件事而做的调查：**一个插件从磁盘上的目录，
到在某个 agent 里真的生效，中间到底经过了什么？**

结论已经提炼进 [`../dsh-starter/docs/dsh-architecture.md`](../dsh-starter/docs/dsh-architecture.md)
和 [`../dsh-starter/stage3-dsh-plugin/cordis.patch.yml`](../dsh-starter/stage3-dsh-plugin/cordis.patch.yml) 的注释。
这个目录保留原始材料，供你想深挖时查证。

| 文件 | 是什么 |
|---|---|
| `dsh-plugin-install.md` | **主报告**（64 KB）。逐条回答 bundle 清单、补丁方言、`install_bundle` 的每一步、激活条件、两棵插件树的区别、日志在哪。带大量 `文件:行号` 引用 |
| `dump-config-desktop.yml` | `dsh --profile desktop --dump-config` 的**真实输出**（444 字节）—— 它是一个错误，证明了 desktop profile 不允许 CLI 访问 |
| `dump-config-desktop-equivalent.yml` | **最重要的参考文件**。把 desktop profile 复制到隔离的 `DSH_HOME` 后合成出来的完整配置树：**1292 行、183 个顶层行**。DSH 到底装了哪些插件、谁提供什么服务，全在这里 |
| `dump-config-isolated-web.yml` | 隔离 `DSH_HOME` 下 web profile 的合成结果（46922 字节）。用来确认上面那份结论不是某次运行的偶然结果 |
| `dump-config-manual-bundle.yml` | 手工装一个极简 bundle **之后**的合成结果（47036 字节，比上面多一行）—— 证明补丁真的多加了一行 |
| `desktop-equivalent.patch.yml` | 复刻 desktop 时用的覆盖层（内容与真实 profile 的 `cordis.patch.yml` 逐字节相同） |

> 清理说明：原先这里还有 4 个 dump，内容是**逐字节相同**的副本
> （`dump-config-mimic.yml`、`dump-default-config-web.yml` 与
> `dump-config-isolated-web.yml` 相同；`dump-default-config-manual-bundle.yml`、
> `dump-config-manual-bundle-no-dep.yml` 与 `dump-config-manual-bundle.yml` 相同）。
> 它们已删除，每个重复组只留一份代表。
>
> 顺带记录两个当时靠对比发现的结论：
> ① `dump-config-manual-bundle-no-dep.yml` 与带 `dependencies` 的那份**完全相同** ——
>    说明只要 node_modules 里的联接在，**`dependencies` 里没有条目也能加载**。
> ② `dump-default-config-web.yml` 与完整 dump 相同 —— 说明那个 profile 的
>    用户覆盖层是空的（`[]`）。
>
> 想重新生成，见下面「怎么自己复现」。

## 几条最有价值的结论（摘要）

1. **`dsh --profile desktop ...` 永远被拒绝。**
   `dsh/lib/bin.js:35-37,112`：`profile "desktop" is managed exclusively by the Electron application`。
   所以想 dump 或启动 desktop profile，只能靠隔离 `DSH_HOME` + 换个名字。

2. **`dsh plugin --profile desktop ...` 需要先完全退出应用。**
   它要拿 profile `package.json` 的写锁（`dsh/lib/plugin-*.js:90-93`），
   而运行中的应用持有它 —— 会得到 `EPERM ... package.json.lock`。

3. **新装的 bundle 可以不重启就生效，但只在特定条件下。**
   `dsh-base` 启用了 `dsh-hmr`，`installBundle` 会自己走 HMR 队列重载。
   但如果包名**本来就在 `dependencies` 里**（也就是"替换已装包"），
   它会返回 `restart-required` 而不重载。

4. **`install_bundle` 的完整步骤**在报告 B 节，含它写的每一个文件和字段。
   无依赖本地组合包的最小手工等价物是"两次编辑 + 一个联接"。

5. **补丁的 `config` 是整体替换，永不深合并。**
   这是"我明明只改了一个字段，怎么别的都没了"的唯一原因。

6. **`insert` 带 `id` 时，那个 id 必须是一个 `group: true` 的行**，
   否则只打印一条警告然后静默跳过。`preset-standard` 不是 group ——
   所以我们没有选择"往 preset 里插"，而是插在 profile 顶层。

## 怎么自己复现

```powershell
cd O:\DSH\Test\dsh-starter
npm run s3:verify          # 会用真 dsh 二进制重新合成一遍，产出 .verify/dump-config.yml
```

或者手工：

```powershell
$env:DSH_HOME = "O:\DSH\Test\dsh-starter\stage3-dsh-plugin\.verify\home"
& "$env:LOCALAPPDATA\Programs\DeepSeek Harness\resources\runtime\cli\bin\dsh.cmd" `
    --profile starter-verify --dump-config
```

合成结果里每段前面有 `# == <来源层>` 注释，能看出每行是哪一层加进去的。
