/**
 * 把 DSH 的服务与事件"注入"到 Cordis 的类型里。
 *
 * 这就是阶段 1-05 和阶段 2-02 讲过的**声明合并**，在真实 DSH 插件里的用法：
 *   - `ctx.tools`  由 @deepseek-ai/dsh-tools 在运行时提供
 *   - `tools/result` 事件由同一个包在运行时派发
 * 两者在 DSH 的官方源码里都有自己的 .d.ts 做这件事；因为 asar 没打包 .d.ts，
 * 我们在这里补上自己用到的那两个。
 *
 * 你写自己的插件时，如果需要：
 *   - 用到别的服务（ctx.fs / ctx.session / ctx.systemPrompt ...）
 *   - 监听别的事件（agent/created / tools/pre-execute ...）
 * 就要按同样的方式在这里追加声明，否则 TypeScript 会报"属性不存在"。
 * 每个服务/事件的**真实签名**可以在这些地方查到：
 *   - `reference/deepseek-harness/packages/<分组>/<包名>/src/`（真 TS 源码，最权威）
 *   - `reference/dsh-packages/dsh-tool-cordis/lib/types/api-catalog.js`（0.2.0 里生成好的目录，609 KB，好搜）
 *   - 对应包的 `README.zh.md`（在克隆的 `packages/<分组>/<包名>/` 下）
 */

import type { ToolExecution, ToolExecutionResult, ToolRegistry } from '@deepseek-ai/dsh-tools'

declare module '@deepseek-ai/cordis' {
  interface Context {
    /** 工具注册表。前提是当前 profile / preset 里挂载了 `@deepseek-ai/dsh-tools`。 */
    tools: ToolRegistry
  }

  interface Events {
    /**
     * 观测一次工具调用的**最终结果**。
     *
     * 官方说明（api-catalog）：
     *   mode: 'emit'
     *   summary: 'Observe the frozen, lossless-JSON final outcome.'
     *   监听器抛错会被框架兜住，不影响工具本身。
     *
     * 因为它是 `emit` 模式：
     *   - 同步派发，不等待你返回的 Promise
     *   - 返回值被忽略
     *   - 你**不能**在这里修改结果（要改结果请用 tools/post-execute 的 waterfall）
     */
    'tools/result'(exec: Readonly<ToolExecution>, result: Readonly<ToolExecutionResult>): undefined
  }
}
