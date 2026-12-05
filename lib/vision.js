/** Resolve image support through the invoking Harness Agent. No alternate provider or API key. */
export function currentRoute(exec) {
  const agent = exec?.agent
  const complete = (route) => route && typeof route.provider === 'string' && route.provider.length
    && typeof route.model === 'string' && route.model.length
  // Support host routes that expose the model service and the earlier request header.
  let route
  try { route = agent?.session?.requestHeader?.()?.config } catch { route = undefined }
  if (complete(route)) return { provider: route.provider, model: route.model }
  try { route = agent?.model?.current?.() } catch { route = undefined }
  if (complete(route)) return { provider: route.provider, model: route.model }
  route = agent?.options
  return complete(route) ? { provider: route.provider, model: route.model } : {}
}

/**
 * 当前主 route 是否声明 image 输入（决定 Mode C 直读是否可用）。
 * @param {object} ctx - Cordis 上下文（提供 llm 服务）
 * @param {object} exec - 工具执行上下文
 * @returns {Promise<boolean>} route 未解析/llm 不可用时返回 false
 */
export async function routeImageCapable(ctx, exec) {
  try {
    const { provider, model } = currentRoute(exec)
    const llm = ctx?.get?.('llm')
    if (!provider || !model || !llm) return false
    const info = await llm.resolveModelInfo(provider, model)
    return Boolean(info?.inputModalities?.includes?.('image'))
  } catch {
    return false
  }
}
