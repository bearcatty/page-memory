import {uiText, uiHtml} from "./i18n.js";
const DRAFT_KEY = 'shiye-feedback-draft-v1';
const CONSENT_KEY = 'shiye-download-consent-v1';
export async function postBeta(base, route, payload, {fetchImpl = globalThis.fetch, signal, timeoutMs = 3000} = {}) {
  if (base !== '/api/v1') throw new Error('disabled');
  const abort = new AbortController();
  const cancel = () => abort.abort();
  if (signal?.aborted) abort.abort(); else signal?.addEventListener('abort', cancel, {once: true});
  const timer = setTimeout(cancel, timeoutMs);
  try {
    const response = await fetchImpl(base + route, {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(payload), credentials: 'omit', signal: abort.signal, referrerPolicy: 'no-referrer'});
    const data = await response.json();
    if (!response.ok || data.ok !== true) throw new Error(data.error?.code || 'invalid_response');
    return data;
  } finally { clearTimeout(timer); signal?.removeEventListener('abort', cancel); }
}
export function downloadRecorder({base, version, storage, fetchImpl, uuid = () => crypto.randomUUID()}) {
  let enabled = false, pending = new Set();
  try { enabled = storage.getItem(CONSENT_KEY) === 'yes'; } catch { /* No storage: consent stays off. */ }
  return {
    get enabled() { return enabled; },
    setConsent(value) {
      enabled = value === true;
      try { if (enabled) storage.setItem(CONSENT_KEY, 'yes'); else storage.removeItem(CONSENT_KEY); } catch { /* Local-only preference. */ }
      if (!enabled) { for (const abort of pending) abort.abort(); pending.clear(); }
    },
    click() {
      if (!enabled || base !== '/api/v1' || pending.size >= 8) return;
      const abort = new AbortController(); pending.add(abort);
      // This is fire-and-forget observation of a click, never a download gate.
      try {
        void postBeta(base, '/download-clicks', {schema_version: 1, click_id: uuid(), version}, {fetchImpl, signal: abort.signal}).catch(() => {}).finally(() => pending.delete(abort));
      } catch { pending.delete(abort); /* Observation must not affect download. */ }
    },
  };
}
function platform() {
  const value = navigator.platform.toLowerCase();
  return value.includes('mac') ? 'mac' : value.includes('win') ? 'windows' : value.includes('linux') ? 'linux' : 'other';
}
if (typeof document !== 'undefined') {
  const script = document.querySelector('script[data-beta-api]');
  const base = script?.dataset.betaApi || '', version = script?.dataset.version;
  const form = document.querySelector('#beta-feedback');
  if (form) {
    const status = document.querySelector('#beta-feedback-status'), submit = form.querySelector('[type=submit]');
    const controls = [...form.querySelectorAll('input,textarea,select')];
    let snapshot = null, completed = false;
    const lock = (value) => controls.forEach(input => { input.disabled = value; });
    const save = () => {
      if (snapshot) return;
      try { sessionStorage.setItem(DRAFT_KEY, JSON.stringify({category: form.elements.category.value, message: form.elements.message.value, email: form.elements.email.value, diagnostics: form.elements.diagnostics.checked})); } catch { /* Draft storage unavailable. */ }
    };
    try {
      const saved = JSON.parse(sessionStorage.getItem(DRAFT_KEY) || 'null');
      if (saved) {
        snapshot = saved.snapshot || null;
        form.elements.category.value = saved.category || snapshot?.category || 'problem';
        form.elements.message.value = saved.message || snapshot?.message || '';
        form.elements.email.value = saved.email || snapshot?.email || '';
        form.elements.diagnostics.checked = Boolean(saved.diagnostics || snapshot?.version);
        if (snapshot) { lock(true); status.textContent = uiText('上次结果未确认。重试会发送同一条反馈；开始新反馈可能创建另一条。'); }
      }
    } catch { /* Ignore invalid local drafts; no data is uploaded on load. */ }
    form.addEventListener('input', save);
    document.querySelector('#beta-feedback-new').addEventListener('click', () => {
      snapshot = null; completed = false; lock(false); form.reset(); submit.disabled = base !== '/api/v1';
      try { sessionStorage.removeItem(DRAFT_KEY); } catch { /* No draft storage. */ }
      status.textContent = uiText('新反馈。若上次响应丢失，原反馈仍可能已经收到。');
    });
    if (base !== '/api/v1') { submit.disabled = true; status.textContent = uiText('站内反馈尚未开放，请使用下方邮件入口；下载和本机功能不受影响。'); }
    form.addEventListener('submit', async event => {
      event.preventDefault(); if (completed || submit.disabled || base !== '/api/v1') return;
      if (!snapshot) {
        snapshot = {schema_version: 1, request_id: crypto.randomUUID(), category: form.elements.category.value, message: form.elements.message.value.trim()};
        const email = form.elements.email.value.trim(); if (email) snapshot.email = email;
        if (form.elements.diagnostics.checked) { snapshot.version = version; snapshot.platform = platform(); }
        try { sessionStorage.setItem(DRAFT_KEY, JSON.stringify({snapshot})); } catch { /* Retry ID remains in memory. */ }
      }
      submit.disabled = true; lock(true); status.textContent = uiText('正在提交，请等待真实回执…');
      try {
        const result = await postBeta(base, '/feedback', snapshot);
        if (!/^F-[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(result.feedback_id || '')) throw new Error('invalid_response');
        completed = true; status.textContent = uiHtml`反馈已收到，编号：${result.feedback_id}。这不表示已处理或已验证邮箱。`;
        try { sessionStorage.removeItem(DRAFT_KEY); } catch { /* No local draft remains when available. */ }
      } catch (error) {
        status.textContent = error.message === 'feedback_deleted' ? uiText('这条反馈已被删除，原请求不能重试。草稿仍保留；如需提交新反馈，请明确点击「开始新反馈」后重新填写。') : error.message === 'rate_limited' ? uiText('提交过于频繁。请至少等待60秒后重试，同一内容不会重复创建编号。') : uiText('未取得成功回执。可以重试同一内容，或明确开始新反馈；请勿反复另开提交。');
        submit.disabled = false;
      }
    });
  }
  const checkbox = document.querySelector('#beta-download-consent');
  if (checkbox) {
    let storage;
    try { storage = localStorage; } catch { storage = {getItem() {}, setItem() {}, removeItem() {}}; }
    const recorder = downloadRecorder({base, version, storage}); checkbox.checked = recorder.enabled;
    checkbox.disabled = base !== '/api/v1';
    if (checkbox.disabled) document.querySelector('#beta-download-status').textContent = uiText('当前未开放下载点击统计。');
    checkbox.addEventListener('change', () => recorder.setConsent(checkbox.checked));
    for (const link of document.querySelectorAll('a[download][href*="/downloads/"]')) link.addEventListener('click', () => recorder.click());
  }
}
