/**
 * 阶段 1-05 的辅助文件：一个"迷你框架"，用来演示模块与声明合并。
 * 它不是 Cordis，但故意模仿了 Cordis 的类型结构。
 *
 * 本文件不会被直接运行，只被 05-modules-and-augmentation.ts 导入。
 */

/** 一个最小的"服务容器"类型。真实 Cordis 的 Context 也是这么被扩展的。 */
export interface Context {
  base: string
}

/** 一个最小的"事件表"类型。真实 Cordis 用同名的 Events 接口。 */
export interface Events {
  'demo/ping': (payload: { at: number }) => void
}

/** 最小实现：只为了让演示能跑起来。 */
export class TinyContext {
  base = 'tiny'
  #listeners = new Map<string, ((payload: never) => void)[]>()

  on<K extends keyof Events>(name: K, listener: Events[K]): () => void {
    const list = this.#listeners.get(name as string) ?? []
    list.push(listener as (payload: never) => void)
    this.#listeners.set(name as string, list)
    return () => {
      const current = this.#listeners.get(name as string) ?? []
      this.#listeners.set(
        name as string,
        current.filter((item) => item !== listener),
      )
    }
  }

  emit<K extends keyof Events>(name: K, payload: Parameters<Events[K]>[0]): void {
    for (const listener of this.#listeners.get(name as string) ?? []) {
      ;(listener as (payload: Parameters<Events[K]>[0]) => void)(payload)
    }
  }
}
