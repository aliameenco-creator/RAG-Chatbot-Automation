// ===========================================================================
// app.js — chat logic + slider panel + reset
// ===========================================================================

const state = {
  conversationId: null,
  userName: null,
};

// --- Generation presets ----------------------------------------------------
const PRESETS = {
  safe: { temperature: 0.2, topP: 0.9, topK: 40, maxOutputTokens: 512, frequencyPenalty: 0, presencePenalty: 0 },
  chaos: { temperature: 1.8, topP: 1, topK: 40, maxOutputTokens: 1024, frequencyPenalty: 0, presencePenalty: 0 },
};

// --- Element refs ----------------------------------------------------------
const $ = (id) => document.getElementById(id);
const gate = $('gate');
const gateForm = $('gate-form');
const gateError = $('gate-error');
const chat = $('chat');
const messagesEl = $('messages');
const chatForm = $('chat-form');
const chatInput = $('chat-input');
const sendBtn = $('send-btn');

// =====================================================================
// Session: name/email gate
// =====================================================================
gateForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  gateError.hidden = true;
  const name = $('name-input').value.trim();
  const email = $('email-input').value.trim();
  if (!name || !email) return;

  const submitBtn = gateForm.querySelector('button');
  submitBtn.disabled = true;
  submitBtn.textContent = 'Starting…';

  try {
    const res = await fetch('/api/session', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name, email }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Could not start session.');

    state.conversationId = data.conversationId;
    state.userName = data.name;

    gate.hidden = true;
    chat.hidden = false;
    greet();
    chatInput.focus();
  } catch (err) {
    gateError.textContent = err.message;
    gateError.hidden = false;
  } finally {
    submitBtn.disabled = false;
    submitBtn.textContent = 'Start chatting';
  }
});

function greet() {
  addBotMessage(
    `Hi ${state.userName}! 🌿 I'm your PureGlow assistant. Tell me about your skin concern, ` +
    `skin type, or budget — for example "something gentle for redness under $40" — and I'll recommend products from our catalog.`
  );
}

// =====================================================================
// Chat
// =====================================================================
chatForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  const text = chatInput.value.trim();
  if (!text || !state.conversationId) return;

  addUserMessage(text);
  chatInput.value = '';
  setComposerEnabled(false);
  const typing = addTyping();

  try {
    const res = await fetch('/api/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        conversationId: state.conversationId,
        message: text,
        settings: currentSettings(),
      }),
    });
    const data = await res.json();
    typing.remove();

    if (!res.ok) throw new Error(data.error || 'Something went wrong.');

    addBotMessage(data.reply, { products: data.products, noMatch: data.noMatch });
  } catch (err) {
    typing.remove();
    addBotMessage(`⚠️ ${err.message}`);
  } finally {
    setComposerEnabled(true);
    chatInput.focus();
  }
});

// =====================================================================
// Rendering
// =====================================================================
function addUserMessage(text) {
  const el = document.createElement('div');
  el.className = 'msg user';
  el.innerHTML = `<div class="bubble"></div>`;
  el.querySelector('.bubble').textContent = text;
  messagesEl.appendChild(el);
  scrollDown();
}

function addBotMessage(text, opts = {}) {
  const el = document.createElement('div');
  el.className = 'msg bot' + (opts.noMatch ? ' nomatch' : '');
  const bubble = document.createElement('div');
  bubble.className = 'bubble';
  bubble.textContent = text;
  el.appendChild(bubble);

  if (opts.products && opts.products.length) {
    el.appendChild(renderProducts(opts.products));
  }
  messagesEl.appendChild(el);
  scrollDown();
}

function renderProducts(products) {
  const wrap = document.createElement('div');
  wrap.className = 'products';
  for (const p of products) {
    const concerns = Array.isArray(p.concerns) ? p.concerns.slice(0, 3).join(', ') : '';
    const card = document.createElement('div');
    card.className = 'product-card';
    const orderUrl = p.order_url || ('https://alibaii.com/search?q=' + encodeURIComponent(p.name));
    card.innerHTML = `
      <img src="${p.image_url}" alt="${escapeHtml(p.name)}" loading="lazy" />
      <div class="product-info">
        <div class="pname">${escapeHtml(p.name)}</div>
        <div class="pmeta">${escapeHtml(p.brand || '')} · ${escapeHtml(p.size || '')}${concerns ? ' · ' + escapeHtml(concerns) : ''}</div>
        <div class="pprice">$${p.price}</div>
      </div>
      <a class="order-btn" href="${orderUrl}" target="_blank" rel="noopener">Order →</a>`;
    wrap.appendChild(card);
  }
  return wrap;
}

function addTyping() {
  const el = document.createElement('div');
  el.className = 'msg bot typing';
  el.innerHTML = `<div class="bubble"><span class="dot"></span><span class="dot"></span><span class="dot"></span></div>`;
  messagesEl.appendChild(el);
  scrollDown();
  return el;
}

function scrollDown() { messagesEl.scrollTop = messagesEl.scrollHeight; }
function setComposerEnabled(on) { chatInput.disabled = !on; sendBtn.disabled = !on; }
function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

// =====================================================================
// Reset button (session-only; does NOT wipe the database)
// =====================================================================
$('reset-btn').addEventListener('click', resetSession);

function resetSession() {
  state.conversationId = null;
  state.userName = null;
  messagesEl.innerHTML = '';
  setComposerEnabled(true);
  chat.hidden = true;
  gate.hidden = false;
  gateForm.reset();
  $('name-input').focus();
}

// =====================================================================
// Settings / slider panel
// =====================================================================
const settingsPanel = $('settings-panel');
const backdrop = $('settings-backdrop');
const SLIDER_IDS = ['temperature', 'topP', 'topK', 'maxOutputTokens', 'frequencyPenalty', 'presencePenalty'];

$('settings-toggle').addEventListener('click', () => toggleSettings(true));
$('settings-close').addEventListener('click', () => toggleSettings(false));
backdrop.addEventListener('click', () => toggleSettings(false));

function toggleSettings(open) {
  settingsPanel.hidden = !open;
  backdrop.hidden = !open;
}

// Live value labels
for (const id of SLIDER_IDS) {
  const slider = $(id);
  slider.addEventListener('input', () => {
    document.querySelector(`[data-val="${id}"]`).textContent = slider.value;
    // Manual change deselects presets
    document.querySelectorAll('.preset-btn').forEach((b) => b.classList.remove('active'));
  });
}

// Preset buttons
document.querySelectorAll('.preset-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    const preset = PRESETS[btn.dataset.preset];
    for (const id of SLIDER_IDS) {
      $(id).value = preset[id];
      document.querySelector(`[data-val="${id}"]`).textContent = preset[id];
    }
    document.querySelectorAll('.preset-btn').forEach((b) => b.classList.remove('active'));
    btn.classList.add('active');
  });
});

function currentSettings() {
  const s = {};
  for (const id of SLIDER_IDS) s[id] = Number($(id).value);
  return s;
}
