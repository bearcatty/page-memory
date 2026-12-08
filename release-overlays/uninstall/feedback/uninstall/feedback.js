const ENDPOINT = "https://uninstall-api.shiye.app/submit";
const REASON_KEYS = ["not_needed", "confusing_setup", "missing_pages", "need_sync", "privacy_concern"];

const copy = {
  en: {
    heading: "What made you uninstall Shiye?",
    intro: "One click is enough, no account or email needed. You can also just close this page.",
    reasons: {
      not_needed: "Didn't need it",
      confusing_setup: "Hard to get started",
      missing_pages: "Couldn't find pages I read",
      need_sync: "Need cross-device sync",
      privacy_concern: "Privacy or permissions concern",
    },
    label: "Anything else? (optional, up to 500 characters)",
    privacy: "Anonymous. Please do not include private URLs, page contents or sensitive information.",
    email: "Send feedback",
    mailto: "Or email hello@shiye.app ↗",
    delivery: "Only your selected reason and optional note are sent. No personal identifiers or browsing data.",
    empty: "Pick a reason above or write a short note first.",
    sending: "Sending...",
    sent: "Thanks! Your feedback was recorded. You can close this page now.",
    failed: "Could not send right now. You can still email hello@shiye.app if you'd like.",
    subject: "Shiye uninstall feedback",
  },
  "zh-CN": {
    heading: "愿意点一下卸载拾页的原因吗？",
    intro: "点一个选项即可匿名提交，无需邮箱；也可以直接关闭此页。",
    reasons: {
      not_needed: "平时用不上",
      confusing_setup: "装完不知道怎么用",
      missing_pages: "搜不到刚看过的网页",
      need_sync: "需要多端同步",
      privacy_concern: "担心权限或隐私",
    },
    label: "还有补充吗？（选填，最多 500 字）",
    privacy: "匿名提交。请勿填写私人网址、网页正文或敏感信息。",
    email: "提交补充说明",
    mailto: "或直接发邮件到 hello@shiye.app ↗",
    delivery: "仅发送你点选的原因与可选文字，不包含个人身份或浏览记录。",
    empty: "请先点选上方原因，或写一句补充说明。",
    sending: "正在提交…",
    sent: "已收到，感谢反馈！现在可以关闭此页了。",
    failed: "暂时无法提交，也可以直接写信到 hello@shiye.app。",
    subject: "拾页卸载反馈",
  },
  "zh-TW": {
    heading: "願意點一下解除安裝拾頁的原因嗎？",
    intro: "點一個選項即可匿名提交，無需郵箱；也可以直接關閉此頁。",
    reasons: {
      not_needed: "平常用不上",
      confusing_setup: "裝完不知道怎麼用",
      missing_pages: "搜不到剛看過的網頁",
      need_sync: "需要跨裝置同步",
      privacy_concern: "擔心權限或隱私",
    },
    label: "還有補充嗎？（選填，最多 500 字）",
    privacy: "匿名提交。請勿填寫私人網址、網頁內文或敏感資訊。",
    email: "送出補充說明",
    mailto: "或直接寄信至 hello@shiye.app ↗",
    delivery: "僅送出你點選的原因與可選文字，不含個人身分或瀏覽紀錄。",
    empty: "請先點選上方原因，或寫一句補充說明。",
    sending: "正在送出…",
    sent: "已收到，感謝回饋！現在可以關閉此頁了。",
    failed: "暫時無法送出，也可以直接寄信至 hello@shiye.app。",
    subject: "拾頁解除安裝意見",
  },
  ja: {
    heading: "Shiyeをアンインストールした理由を教えてください",
    intro: "ワンクリックで匿名送信できます。そのまま閉じても構いません。",
    reasons: {
      not_needed: "必要なかった",
      confusing_setup: "使い方がわかりにくかった",
      missing_pages: "見たページが見つからなかった",
      need_sync: "デバイス間同期が必要",
      privacy_concern: "権限やプライバシーが気になった",
    },
    label: "補足があれば（任意・最大500文字）",
    privacy: "匿名で送信されます。個人のURLや機密情報は含めないでください。",
    email: "フィードバックを送信",
    mailto: "または hello@shiye.app へメール ↗",
    delivery: "選択した理由と任意メモのみ送信され、個人情報や閲覧履歴は含まれません。",
    empty: "上の理由を選ぶか、一言入力してください。",
    sending: "送信中…",
    sent: "ありがとうございます。記録しました。このページは閉じて構いません。",
    failed: "送信できませんでした。hello@shiye.app までメールでもお送りいただけます。",
    subject: "Shiyeアンインストールのフィードバック",
  },
  de: {
    heading: "Warum haben Sie Shiye deinstalliert?",
    intro: "Ein Klick genügt, ganz anonym. Sie können diese Seite auch einfach schließen.",
    reasons: {
      not_needed: "Brauche es nicht",
      confusing_setup: "Einstieg war unklar",
      missing_pages: "Gelesene Seiten nicht gefunden",
      need_sync: "Brauche Geräte-Sync",
      privacy_concern: "Bedenken zu Rechten/Datenschutz",
    },
    label: "Noch etwas? (optional, bis zu 500 Zeichen)",
    privacy: "Anonym. Bitte keine privaten URLs, Seiteninhalte oder sensiblen Daten eingeben.",
    email: "Feedback senden",
    mailto: "Oder E-Mail an hello@shiye.app ↗",
    delivery: "Es werden nur Grund und optionaler Hinweis gesendet, keine persönlichen Daten.",
    empty: "Bitte wählen Sie oben einen Grund oder schreiben Sie kurz etwas.",
    sending: "Wird gesendet…",
    sent: "Danke! Ihr Feedback wurde gespeichert. Sie können diese Seite schließen.",
    failed: "Konnte gerade nicht gesendet werden. Schreiben Sie gern an hello@shiye.app.",
    subject: "Shiye-Deinstallationsfeedback",
  },
  es: {
    heading: "¿Por qué desinstalaste Shiye?",
    intro: "Basta un clic, es anónimo. También puedes cerrar esta página.",
    reasons: {
      not_needed: "No lo necesitaba",
      confusing_setup: "Difícil de empezar",
      missing_pages: "No encontré páginas leídas",
      need_sync: "Necesito sincronización",
      privacy_concern: "Dudas sobre permisos/privacidad",
    },
    label: "¿Algo más? (opcional, hasta 500 caracteres)",
    privacy: "Anónimo. No incluyas URL privadas, contenido ni información sensible.",
    email: "Enviar comentarios",
    mailto: "O escribe a hello@shiye.app ↗",
    delivery: "Solo se envía el motivo elegido y la nota opcional, sin datos personales.",
    empty: "Elige un motivo arriba o escribe una nota breve.",
    sending: "Enviando…",
    sent: "¡Gracias! Registramos tu respuesta. Ya puedes cerrar esta página.",
    failed: "No se pudo enviar ahora. También puedes escribir a hello@shiye.app.",
    subject: "Comentarios sobre la desinstalación de Shiye",
  },
  fr: {
    heading: "Pourquoi avez-vous désinstallé Shiye ?",
    intro: "Un clic suffit, c’est anonyme. Vous pouvez aussi fermer cette page.",
    reasons: {
      not_needed: "Je n’en avais pas besoin",
      confusing_setup: "Prise en main peu claire",
      missing_pages: "Pages lues introuvables",
      need_sync: "Besoin de synchro multi-appareils",
      privacy_concern: "Inquiétude vie privée/permissions",
    },
    label: "Autre chose ? (facultatif, 500 caractères max)",
    privacy: "Anonyme. N’incluez pas d’URL privées ni d’informations sensibles.",
    email: "Envoyer le retour",
    mailto: "Ou écrire à hello@shiye.app ↗",
    delivery: "Seuls le motif et la note facultative sont envoyés, sans donnée personnelle.",
    empty: "Choisissez un motif ci-dessus ou écrivez une courte note.",
    sending: "Envoi…",
    sent: "Merci ! Votre retour est enregistré. Vous pouvez fermer cette page.",
    failed: "Envoi impossible pour l’instant. Vous pouvez écrire à hello@shiye.app.",
    subject: "Commentaires sur la désinstallation de Shiye",
  },
  "pt-BR": {
    heading: "Por que você desinstalou o Shiye?",
    intro: "Um clique basta, é anônimo. Você também pode fechar esta página.",
    reasons: {
      not_needed: "Não precisei",
      confusing_setup: "Difícil de começar",
      missing_pages: "Não achei páginas lidas",
      need_sync: "Preciso de sincronização",
      privacy_concern: "Dúvida sobre privacidade/permissões",
    },
    label: "Mais alguma coisa? (opcional, até 500 caracteres)",
    privacy: "Anônimo. Não inclua URLs privadas ou informações sensíveis.",
    email: "Enviar feedback",
    mailto: "Ou envie e-mail para hello@shiye.app ↗",
    delivery: "Apenas o motivo escolhido e a nota opcional são enviados, sem dados pessoais.",
    empty: "Escolha um motivo acima ou escreva uma nota curta.",
    sending: "Enviando…",
    sent: "Obrigado! Seu feedback foi registrado. Você já pode fechar esta página.",
    failed: "Não foi possível enviar agora. Você pode escrever para hello@shiye.app.",
    subject: "Feedback sobre a desinstalação do Shiye",
  },
};

const names = {
  en: "English",
  "zh-CN": "简体中文",
  "zh-TW": "繁體中文",
  de: "Deutsch",
  es: "Español",
  fr: "Français",
  ja: "日本語",
  "pt-BR": "Português (Brasil)",
};

function resolveLanguage(value) {
  const tag = String(value).replaceAll("_", "-").toLowerCase();
  if (tag.startsWith("zh")) return /tw|hk|hant/.test(tag) ? "zh-TW" : "zh-CN";
  if (tag.startsWith("pt")) return "pt-BR";
  return Object.hasOwn(copy, tag.split("-")[0]) ? tag.split("-")[0] : "en";
}

let language = resolveLanguage(navigator.language);
let selectedReason = "";
const selector = document.getElementById("language");
const reasonsBox = document.getElementById("reasons");
const statusEl = document.getElementById("status");
const submitBtn = document.getElementById("email");
const mailtoLink = document.getElementById("mailto-link");

for (const [code, name] of Object.entries(names)) {
  const option = document.createElement("option");
  option.value = code;
  option.textContent = name;
  selector.append(option);
}

async function sendFeedback(reason, note) {
  const t = copy[language];
  statusEl.textContent = t.sending;
  submitBtn.disabled = true;
  try {
    const res = await fetch(ENDPOINT, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ reason, note, lang: language }),
      credentials: "omit",
      referrerPolicy: "no-referrer",
    });
    if (!res.ok) throw new Error("http_" + res.status);
    statusEl.textContent = t.sent;
  } catch {
    statusEl.textContent = t.failed;
  } finally {
    submitBtn.disabled = false;
  }
}

function render() {
  const t = copy[language];
  document.documentElement.lang = language;
  for (const id of ["heading", "intro", "label", "privacy", "email", "delivery"]) {
    document.getElementById(id).textContent = t[id];
  }
  mailtoLink.textContent = t.mailto;
  mailtoLink.href = "mailto:hello@shiye.app?subject=" + encodeURIComponent(t.subject);
  selector.value = language;

  reasonsBox.replaceChildren();
  for (const key of REASON_KEYS) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "reason-chip" + (selectedReason === key ? " selected" : "");
    btn.dataset.reason = key;
    btn.textContent = t.reasons[key];
    btn.addEventListener("click", () => {
      selectedReason = key;
      for (const el of reasonsBox.querySelectorAll(".reason-chip")) {
        el.classList.toggle("selected", el.dataset.reason === key);
      }
      const note = document.getElementById("reason").value.trim().slice(0, 500);
      void sendFeedback(key, note);
    });
    reasonsBox.append(btn);
  }
}

selector.addEventListener("change", () => {
  language = selector.value;
  statusEl.textContent = "";
  render();
});

submitBtn.addEventListener("click", () => {
  const note = document.getElementById("reason").value.trim().slice(0, 500);
  if (!selectedReason && !note) {
    statusEl.textContent = copy[language].empty;
    return;
  }
  void sendFeedback(selectedReason || "other", note);
});

render();
