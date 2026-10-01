/**
 * `@deepseek-ai/dsh-system-prompt` 的最小类型垫片。
 *
 * 为什么测试里需要它？
 *   因为 `ToolRuntime` 声明了 `static inject = ['systemPrompt']`
 *   （dsh-tools/lib/index.js:2660）。依赖不满足它就停在 PENDING，
 *   `ctx.tools` 根本不会出现，冒烟测试跑不起来。
 *
 *   所以测试里要先挂 `@deepseek-ai/dsh-system-prompt` —— 它提供
 *   `ctx.systemPrompt`。这条依赖链本身就是一个很好的练习：
 *   想知道一个服务"从哪来"，就顺着 `static inject` / `export const inject` 往上找。
 */

declare module '@deepseek-ai/dsh-system-prompt' {
  /** 插件形态：一个 Cordis 类插件（Service 子类）。 */
  const plugin: (ctx: unknown, config?: unknown) => unknown
  export default plugin
}
