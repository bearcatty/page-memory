import {uiText, uiHtml, localizeMessage} from "./i18n.js";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const EVENT_NAMES = new Set(["consent_enabled", "history_mode_enabled"]);
export function betaOrigin(base) {
  if (!base) return "";
  const url = new URL(base);
  if (url.username || url.password || url.search || url.hash || url.pathname !== "/" || (url.protocol !== "https:" && !(url.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)))) throw new Error(uiText("无效的反馈服务配置"));
  return url.origin;
}
export function betaPlatform(platform = "") {
  return /mac/i.test(platform) ? "mac" : /win/i.test(platform) ? "windows" : /linux/i.test(platform) ? "linux" : "other";
}
function failure(message, retryable = false, retryAfter = 0) { return Object.assign(new Error(message), {retryable, retryAfter}); }
export function createBetaClient({storage, fetcher, base = "", version, platform = "other", permission = async () => false, uuid = () => crypto.randomUUID(), now = () => Date.now(), budgetMs = 3000}) {
  let origin = "", configurationError = "";
  try { origin = betaOrigin(base); } catch { configurationError = uiText("反馈服务配置无效，已停用网络功能"); }
  let stateWork = Promise.resolve(), feedbackWork = Promise.resolve(), eventController;
  const serial = (operation) => { const result = stateWork.then(operation, operation); stateWork = result.catch(() => {}); return result; };
  const serialFeedback = (operation) => { const result = feedbackWork.then(operation, operation); feedbackWork = result.catch(() => {}); return result; };
  async function state() {
    const current = {consent: false, consentOrigin: "", generation: 0, instanceId: null, queue: [], names: [], attempts: 0, nextAttemptAt: 0, ...(await storage.get("betaState")).betaState};
    if (current.consentOrigin && current.consentOrigin !== origin) return {...current, consent: false, instanceId: null, queue: [], names: []};
    return current;
  }
  const save = (value) => storage.set({betaState: value});
  const event = (name) => ({event_id: uuid(), name, version, platform});
  async function post(path, body, controller = new AbortController()) {
    if (!origin) throw failure(uiText("反馈服务尚未配置，请使用邮件反馈"));
    if (!(await permission(origin))) throw failure(uiText("尚未授予反馈服务的连接权限"));
    const timer = setTimeout(() => controller.abort(), budgetMs);
    try {
      const response = await fetcher(`${origin}${path}`, {method: "POST", headers: {"Content-Type": "application/json"}, body: JSON.stringify(body), credentials: "omit", referrerPolicy: "no-referrer", cache: "no-store", redirect: "error", signal: controller.signal});
      if (response.status === 410 && path === "/api/v1/feedback") throw failure(uiText("这条反馈已被删除，原请求不能重试。草稿仍保留；如需提交新反馈，请先点击「清除本机草稿」后重新填写。"), false);
      if (!response.ok) throw failure(response.status === 409 ? uiText("提交内容与原请求不一致，请检查后重新提交") : uiText("服务暂未确认提交，请稍后重试"), response.status === 429 || response.status >= 500, Math.min(3600000, Math.max(response.status === 429 ? 60000 : 0, (Math.max(0, Number(response.headers.get("Retry-After"))) || 0) * 1000)));
      const result = await response.json();
      if (result?.ok !== true) throw failure(uiText("服务未返回有效回执，请保留草稿后重试"), true);
      return result;
    } catch (error) {
      if (typeof error.retryable === "boolean") throw error;
      throw failure(uiText("网络离线或请求超时，尚未确认成功；草稿或事件将按规则保留"), true);
    } finally { clearTimeout(timer); }
  }
  async function status() {
    const current = await state();
    const draft = (await storage.get("betaFeedbackDraft")).betaFeedbackDraft;
    return {configured: Boolean(origin), origin, consent: current.consent, queued: current.queue.length, error: localizeMessage(current.error || configurationError), draft: draft?.form || null};
  }
  async function setConsent(enabled) {
    if (!enabled) eventController?.abort();
    return serial(async () => {
      const current = await state();
      if (!enabled) {
        await save({consent: false, consentOrigin: "", generation: current.generation + 1, instanceId: null, queue: [], names: [], attempts: 0, nextAttemptAt: 0});
        return status();
      }
      if (!origin || !(await permission(origin))) throw failure(uiText("请先配置并允许连接反馈服务"));
      if (current.consent) return status();
      // Do not infer or backfill whether history mode was enabled earlier.
      await save({consent: true, consentOrigin: origin, generation: current.generation + 1, instanceId: uuid(), queue: [event("consent_enabled")], names: ["consent_enabled"], attempts: 0, nextAttemptAt: 0});
      return status();
    });
  }
  async function recordEvent(name) {
    if (!EVENT_NAMES.has(name)) throw failure(uiText("不支持的产品事件"));
    return serial(async () => {
      const current = await state();
      if (!origin || !current.consent || current.names.includes(name) || current.queue.length >= 8) return false;
      await save({...current, queue: [...current.queue, event(name)], names: [...current.names, name]});
      return true;
    });
  }
  async function flush() {
    return serial(async () => {
      const current = await state();
      if (!origin || !current.consent || !current.queue.length || current.nextAttemptAt > now()) return;
      const batch = current.queue.slice(0, 8);
      eventController = new AbortController();
      try {
        const response = await post("/api/v1/events", {schema_version: 1, instance_id: current.instanceId, events: batch.map(({event_id, name, version, platform}) => ({event_id, name, version, platform}))}, eventController);
        if (!Number.isInteger(response.accepted) || !Number.isInteger(response.duplicates) || response.accepted < 0 || response.duplicates < 0 || response.accepted + response.duplicates !== batch.length) throw failure(uiText("统计回执不完整"), true);
        const latest = await state();
        if (latest.generation === current.generation && latest.consent) await save({...latest, queue: latest.queue.filter(item => !batch.some(sent => sent.event_id === item.event_id)), attempts: 0, nextAttemptAt: 0, error: ""});
      } catch (error) {
        const latest = await state();
        if (latest.generation !== current.generation || !latest.consent) return;
        const attempts = (latest.attempts || 0) + 1;
        await save({...latest, attempts, queue: error.retryable && attempts < 8 ? latest.queue : [], nextAttemptAt: now() + Math.max(error.retryAfter || 0, Math.min(3600000, 60000 * 2 ** Math.min(attempts, 6))), error: uiText("统计暂未确认；不会影响本机保存与找回")});
      } finally { eventController = null; }
    });
  }
  async function submitFeedback(input) {
    return serialFeedback(async () => {
      if (Object.keys(input).some(key => !["category", "message", "email", "linkInstance"].includes(key))) throw failure(uiText("反馈含不支持的字段"));
      const form = {category: input.category, message: typeof input.message === "string" ? input.message.trim() : "", email: typeof input.email === "string" ? input.email.trim() : "", linkInstance: input.linkInstance === true};
      if (!["problem", "suggestion", "other"].includes(form.category) || !form.message || form.message.length > 4000 || form.email.length > 254 || (form.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(form.email))) throw failure(uiText("请检查反馈类别、说明长度或邮箱格式"));
      const fingerprint = [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(JSON.stringify({form, version, origin}))))].map(n => n.toString(16).padStart(2, "0")).join("");
      const receipt = (await storage.get("betaFeedbackReceipt")).betaFeedbackReceipt;
      if (receipt?.fingerprint === fingerprint) return {feedback_id: receipt.feedback_id, duplicate: true};
      const previous = (await storage.get("betaFeedbackDraft")).betaFeedbackDraft;
      let payload;
      if (previous?.fingerprint === fingerprint && previous.nextAttemptAt > now()) throw failure(uiText("服务限流，请等待后再重试"), true, previous.nextAttemptAt - now());
      if (previous?.fingerprint === fingerprint) payload = previous.payload;
      else {
        payload = {schema_version: 1, request_id: uuid(), category: form.category, message: form.message, version, platform};
        if (form.email) payload.email = form.email;
        if (form.linkInstance) {
          const instanceId = await serial(async () => {
            const current = await state();
            if (current.instanceId) return current.instanceId;
            const id = uuid(); await save({...current, instanceId: id}); return id;
          });
          payload.link_instance = true; payload.instance_id = instanceId;
        }
      }
      await storage.set({betaFeedbackDraft: {form, fingerprint, payload}});
      let result;
      try { result = await post("/api/v1/feedback", payload); }
      catch (error) {
        if (error.retryAfter > 0) await storage.set({betaFeedbackDraft: {form, fingerprint, payload, nextAttemptAt: now() + error.retryAfter}});
        throw error;
      }
      if (typeof result.feedback_id !== "string" || !UUID.test(result.feedback_id.slice(2)) || !result.feedback_id.startsWith("F-")) throw failure(uiText("未收到真实反馈编号，请保留草稿重试"), true);
      await storage.set({betaFeedbackReceipt: {fingerprint, feedback_id: result.feedback_id}});
      await storage.remove("betaFeedbackDraft");
      return {feedback_id: result.feedback_id, duplicate: result.duplicate === true};
    });
  }
  async function clearDraft() { await storage.remove(["betaFeedbackDraft", "betaFeedbackReceipt"]); }
  return {status, setConsent, recordEvent, flush, submitFeedback, clearDraft};
}
