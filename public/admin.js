// ===========================================================================
// admin.js — owner dashboard: customer list -> click -> full conversation
// ===========================================================================

const usersEl = document.getElementById('users');
const convosEl = document.getElementById('convos');
const convoTitle = document.getElementById('convo-title');

let activeUserId = null;

function fmt(ts) {
  if (!ts) return '';
  return new Date(ts).toLocaleString(undefined, {
    month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit',
  });
}

function escapeHtml(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

// --- Load customers --------------------------------------------------------
async function loadUsers() {
  try {
    const res = await fetch('/api/admin/users');
    const data = await res.json();
    if (!res.ok) throw new Error(data.error);

    if (!data.users.length) {
      usersEl.innerHTML = '<div class="empty">No customers yet.</div>';
      return;
    }

    usersEl.innerHTML = '';
    for (const u of data.users) {
      const row = document.createElement('div');
      row.className = 'user-row';
      row.dataset.id = u.id;
      row.innerHTML = `
        <div class="uname">${escapeHtml(u.name)}</div>
        <div class="uemail">${escapeHtml(u.email)}</div>
        <div class="udate">First seen ${fmt(u.created_at)}</div>`;
      row.addEventListener('click', () => selectUser(u));
      usersEl.appendChild(row);
    }
  } catch (err) {
    usersEl.innerHTML = `<div class="empty">Error: ${escapeHtml(err.message)}</div>`;
  }
}

// --- Load one customer's conversations -------------------------------------
async function selectUser(user) {
  activeUserId = user.id;
  document.querySelectorAll('.user-row').forEach((r) =>
    r.classList.toggle('active', r.dataset.id === user.id));
  convoTitle.textContent = `${user.name}'s conversations`;
  convosEl.innerHTML = '<div class="empty">Loading…</div>';

  try {
    const res = await fetch(`/api/admin/users/${user.id}/conversations`);
    const data = await res.json();
    if (!res.ok) throw new Error(data.error);

    if (!data.conversations.length) {
      convosEl.innerHTML = '<div class="empty">No conversations yet.</div>';
      return;
    }

    convosEl.innerHTML = '';
    for (const c of data.conversations) {
      const block = document.createElement('div');
      block.className = 'convo';
      const meta = document.createElement('div');
      meta.className = 'convo-meta';
      meta.textContent = `Conversation · ${c.status} · started ${fmt(c.started_at)} · ${c.messages.length} messages`;
      block.appendChild(meta);

      if (!c.messages.length) {
        const e = document.createElement('div');
        e.className = 'empty';
        e.textContent = '(no messages)';
        block.appendChild(e);
      }

      for (const m of c.messages) {
        const msg = document.createElement('div');
        msg.className = `dmsg ${m.role}`;
        const trace =
          m.role === 'assistant' && m.retrieved_ids
            ? `<div class="dtrace">retrieved: ${escapeHtml(m.retrieved_ids)}${
                m.settings_used ? ' · temp ' + escapeHtml(m.settings_used.temperature) : ''
              }</div>`
            : '';
        msg.innerHTML = `
          <div class="dbubble">${escapeHtml(m.content)}</div>
          <div class="dtime">${m.role} · ${fmt(m.created_at)}</div>
          ${trace}`;
        block.appendChild(msg);
      }
      convosEl.appendChild(block);
    }
  } catch (err) {
    convosEl.innerHTML = `<div class="empty">Error: ${escapeHtml(err.message)}</div>`;
  }
}

loadUsers();
// Refresh customer list every 15s so new chats appear live during a demo.
setInterval(loadUsers, 15000);
