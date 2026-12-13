/**
 * guard.js —— 安全护栏（P3）。
 *
 * 1. 区域限制：仅允许操作 allowedApps 白名单中的应用（会话级）。
 * 2. 危险操作审批：目标标签命中危险词（删除/支付/购买/转账…）→ ctx.approval 征询用户。
 * 3. 敏感输入保护：密码框（AXSecureTextField）永不让模型输入——type 直接拒绝，click 需审批。
 * 4. 快照 TTL / 无快照拒绝：已在 snapshot.js 实现（动作一律要求新鲜快照）。
 */
import { getSnapshot, isFresh } from './snapshot.js'

/** 危险词表（命中即审批）。 */
const DANGEROUS_PATTERNS = [
  /删除|移除|清空|清倒|格式化|卸载|永久/,
  /支付|付款|购买|下单|结账|转账|汇款|提交订单|确认交易/,
  /退出登录|注销|登出/,
  /\b(?:delete|remove|erase|format|uninstall|pay|purchase|checkout|transfer|place order|empty trash|sign out|log out)\b/i,
]

/** 密码类 AX role（macOS）。 */
const CLICK_TOOLS = new Set(['computer_click', 'computer_double_click', 'computer_right_click'])
const TEXT_ROLES = new Set(['AXTextField', 'AXTextArea'])
const sensitive = (info) => info.isPassword === true
  || /password|passcode|securetext/i.test([info.role, info.subrole].join(' '))
  || /密码|口令|验证码|\b(?:password|passcode|pin|one.time code)\b/i.test(info.label || '')

/** 区域限制只约束"操作类"工具；观察/列表/启动为只读或无害，不受限。 */
const OPERATION_TOOLS = new Set([
  'computer_click', 'computer_double_click', 'computer_right_click',
  'computer_type', 'computer_key', 'computer_scroll', 'computer_drag',
])

/** 目标标签是否命中危险词。 */
export function isDangerousLabel(label) {
  const s = String(label || '')
  return DANGEROUS_PATTERNS.some((re) => re.test(s))
}

/**
 * 统一动作前置守卫。
 * @param {object} ctx - Cordis 上下文（提供 approval 服务）
 * @param {object} cfg - 插件配置（allowedApps）
 * @param {string} toolName - 当前工具名
 * @param {object} args - 工具参数
 * @param {object} exec - 工具执行上下文（exec.agent）
 * @returns {Promise<{ok:boolean, reason?:string}>} 通过返回 {ok:true}
 */
export async function guard(ctx, cfg, toolName, args, exec) {
  const snap = getSnapshot()

  // 所有操作工具都必须先建立快照；白名单为空也不能绕过这一安全边界。
  if (OPERATION_TOOLS.has(toolName) && !snap) {
    return { ok: false, reason: '没有可用的观察快照：请先调用 screen_observe 再执行动作。' }
  }

  // 1. 区域限制：allowedApps 非空时，操作类工具的快照窗口应用必须在白名单内
  if (OPERATION_TOOLS.has(toolName) && cfg.allowedApps && cfg.allowedApps.length > 0) {
    if (!snap) {
      return { ok: false, reason: '区域限制：先调用 screen_observe 建立快照才能操作。' }
    }
    if (!cfg.allowedApps.includes(snap.appName)) {
      return {
        ok: false,
        reason: `区域限制：应用 "${snap.appName}" 不在允许操作列表（${cfg.allowedApps.join(' / ')}）中，已拒绝。`,
      }
    }
  }

  // Current focus and raw coordinates do not establish the receiving control.
  if (toolName === 'computer_key' || toolName === 'computer_drag') {
    return { ok: false, reason: '无法验证按键或拖拽的目标，已拒绝。' }
  }
  if (!CLICK_TOOLS.has(toolName) && toolName !== 'computer_type') return { ok: true }
  if (!isFresh(cfg.ttlMs)) return { ok: false, reason: '观察快照已过期：请重新观察。' }
  if (args.element == null || args.x !== undefined || args.y !== undefined) {
    return { ok: false, reason: '无法验证坐标或当前焦点，请使用观察到的元素编号。' }
  }
  const info = snap.entries?.get(Number(args.element))
  if (!info || typeof info.token !== 'string' || !info.token || !info.role) {
    return { ok: false, reason: '目标缺少有效令牌或可识别角色，请重新观察。' }
  }
  const protectedTarget = sensitive(info)
  if (toolName === 'computer_type') {
    // Do not treat a generic or unknown platform role as evidence of non-password input.
    if (protectedTarget || !TEXT_ROLES.has(info.role)) {
      return { ok: false, reason: '敏感输入保护：仅允许向明确识别的普通文本控件输入。' }
    }
  } else if (!info.label && !protectedTarget) {
    return { ok: false, reason: '无法识别无标签点击目标，请重新观察。' }
  }
  if (protectedTarget || isDangerousLabel(info.label)) {
    const outcome = await askApproval(ctx, exec, toolName, '检测到敏感控件或危险目标，是否仅为本次批准？')
    if (outcome !== 'allowed-once' || exec?.signal?.aborted) {
      return { ok: false, reason: '危险操作未获本次批准，已取消。' }
    }
    if (getSnapshot() !== snap || !isFresh(cfg.ttlMs)) {
      return { ok: false, reason: '审批期间观察目标已变更或过期，请重新观察。' }
    }
  }

  return { ok: true }
}

/** 通过 ctx.approval 征询用户（失败关闭：无 approval/agent 时视为不可用）。 */
async function askApproval(ctx, exec, toolName, reason) {
  if (!ctx.approval || !exec?.agent) return 'unavailable'
  try {
    return await ctx.approval.request({ agent: exec.agent, toolName, reason })
  } catch {
    return 'unavailable'
  }
}
