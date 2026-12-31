(() => {
  'use strict';
  const S = window.CLAN_SETTINGS || {};
  const T = window.CLAN_TEXTS || {};
  const $ = (id) => document.getElementById(id);
  const client = window.supabase?.createClient(S.SUPABASE_URL, S.SUPABASE_PUBLISHABLE_KEY);
  let mode = 'login';
  let currentUser = null;
  let currentProfile = null;
  let selectedFiles = [];
  let adminUsers = [];
  let adminFiles = [];

  function toast(message) {
    const el = $('toast'); if (!el) return;
    el.textContent = message; el.classList.add('show');
    clearTimeout(toast.timer); toast.timer = setTimeout(() => el.classList.remove('show'), 3200);
  }
  function text(key) { return T[key] || key; }
  function applyTexts() {
    document.querySelectorAll('[data-text]').forEach(el => {
      const key = el.getAttribute('data-text'); if (T[key]) { el.textContent = T[key]; if (el.hasAttribute('aria-label')) el.setAttribute('aria-label', T[key]); }
    });
    document.querySelectorAll('[data-placeholder]').forEach(el => {
      const key = el.getAttribute('data-placeholder'); if (T[key]) el.placeholder = T[key];
    });
    document.title = S.BRAND || text('brand');
    $('adminSearch').placeholder = text('search');
  }
  function showModal(id) { $(id).classList.remove('hidden'); }
  function hideModal(id) { $(id).classList.add('hidden'); }
  function escapeHTML(value) {
    return String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  }
  function validUsername(value) { return /^[a-z0-9_]{3,24}$/.test(value); }
  function syntheticEmail(username) { return `${username}@clan-spark.invalid`; }
  function setAuthMode(next) {
    mode = next;
    document.querySelectorAll('[data-mode]').forEach(b => b.classList.toggle('active', b.dataset.mode === mode));
    $('authTitle').textContent = mode === 'login' ? text('loginTitle') : text('registerTitle');
    $('authSubmit').innerHTML = mode === 'login' ? `${text('loginButton')} <b>↙</b>` : `${text('registerButton')} <b>↙</b>`;
    $('authPassword').autocomplete = mode === 'login' ? 'current-password' : 'new-password';
    $('authMessage').textContent = '';
  }
  function setBusy(button, busy, label) {
    button.disabled = busy; button.dataset.oldText ||= button.innerHTML;
    button.innerHTML = busy ? text('loading') : (label || button.dataset.oldText);
  }
  async function handleAuth(event) {
    event.preventDefault();
    if (!client) return toast(text('supabaseMissing'));
    const username = $('authUsername').value.trim().toLowerCase();
    const password = $('authPassword').value;
    const button = $('authSubmit'); const message = $('authMessage');
    message.textContent = '';
    if (!validUsername(username)) { message.textContent = text('usernameInvalid'); return; }
    if (password.length < 8) { message.textContent = text('passwordInvalid'); return; }
    setBusy(button, true);
    try {
      if (mode === 'register') {
        const { data, error } = await client.auth.signUp({
          email: syntheticEmail(username), password,
          options: { data: { username } }
        });
        if (error) throw error;
        if (!data.session) {
          message.textContent = text('signupNoSession');
          return;
        }
        toast(text('accountCreated'));
        hideModal('authModal'); await refreshSession();
      } else {
        const { error } = await client.auth.signInWithPassword({ email: syntheticEmail(username), password });
        if (error) throw error;
        hideModal('authModal'); await refreshSession(); toast(text('loginDone'));
      }
    } catch (error) {
      console.error(error);
      message.textContent = mode === 'login' ? text('invalidCredentials') : (error.message?.includes('already') ? text('usernameTaken') : `${text('signupFailed')} ${error.message || text('signupFallback')}`);
    } finally { setBusy(button, false); }
  }
  async function refreshSession() {
    if (!client) return;
    const { data } = await client.auth.getSession();
    currentUser = data.session?.user || null;
    currentProfile = null;
    if (currentUser) {
      const { data: profile, error } = await client.from('profiles').select('id,username,role,consent,sync_enabled,created_at').eq('id', currentUser.id).maybeSingle();
      if (!error) currentProfile = profile;
    }
    renderAccount();
    $('openAuth').classList.toggle('hidden', !!currentUser);
    $('logoutBtn').classList.toggle('hidden', !currentUser);
    $('openDashboard').classList.toggle('hidden', currentProfile?.role !== 'founder');
    $('founderArea').classList.toggle('hidden', currentProfile?.role !== 'founder');
    if (currentProfile?.role === 'founder') await loadAdmin();
  }
  function renderAccount() {
    const area = $('accountContent');
    if (!currentUser || !currentProfile) {
      area.innerHTML = `<p class="muted">${escapeHTML(text('loginRequired'))}</p><button class="primary-btn" id="accountSignIn">${escapeHTML(text('signIn'))} <b>↙</b></button>`;
      $('accountSignIn').onclick = () => showModal('authModal'); return;
    }
    if (currentProfile.role === 'founder') {
      area.innerHTML = `<div class="account-head"><span class="role-pill">${escapeHTML(text('founder'))}</span><h3>${escapeHTML(text('greetingPrefix'))} ${escapeHTML(currentProfile.username)}</h3><p class="muted">${escapeHTML(text('founderWelcome'))}</p></div>`;
      return;
    }
    area.innerHTML = `
      <div class="account-head"><span class="role-pill">${escapeHTML(text('member'))}</span><h3>${escapeHTML(text('greetingPrefix'))} ${escapeHTML(currentProfile.username)}</h3><p class="muted">${escapeHTML(text('memberWelcome'))}</p></div>
      <p class="warning">${escapeHTML(text('warning'))}</p>
      <label class="consent-box"><input type="checkbox" id="consentCheck" ${currentProfile.consent ? 'checked' : ''}><p><strong>${escapeHTML(text('consentTitle'))}</strong><br>${escapeHTML(text('consentText'))}</p></label>
      <div class="upload-controls"><button class="ghost-btn" id="saveConsent">${escapeHTML(text('saveConsentLabel'))}</button><button class="ghost-btn" id="stopSync">${escapeHTML(text('consentOff'))}</button><label class="file-pick" for="filePicker">${escapeHTML(text('chooseFiles'))}</label><input id="filePicker" type="file" accept="${escapeHTML((S.ALLOWED_TYPES || ['image/*','video/*']).join(','))}" multiple hidden></div>
      <div id="pickedList" class="picked-list muted">${escapeHTML(text('emptyFiles'))}</div>
      <button class="primary-btn" id="uploadBtn" disabled>${escapeHTML(text('upload'))} <b>↙</b></button>
      <div class="progress-wrap hidden" id="progressWrap"><div class="progress-meta"><span id="progressLabel">${escapeHTML(text('progressReady'))}</span><strong id="progressPercent">0%</strong></div><div class="progress-track"><div class="progress-bar" id="progressBar"></div></div></div>
      <p class="form-hint">${escapeHTML(text('oldFilesNote'))}</p>`;
    $('saveConsent').onclick = () => saveConsent($('consentCheck').checked);
    $('stopSync').onclick = () => saveConsent(false);
    $('filePicker').onchange = (e) => {
      selectedFiles = Array.from(e.target.files || []);
      $('pickedList').textContent = selectedFiles.length ? selectedFiles.map(f => `${f.name} (${formatBytes(f.size)})`).join(' • ') : text('emptyFiles');
      $('uploadBtn').disabled = !selectedFiles.length;
    };
    $('uploadBtn').onclick = uploadSelected;
  }
  async function saveConsent(enabled) {
    if (!currentUser) return toast(text('loginRequired'));
    const { error } = await client.from('profiles').update({ consent: enabled, sync_enabled: enabled, consent_at: enabled ? new Date().toISOString() : null }).eq('id', currentUser.id);
    if (error) return toast(`${text('consentSaveFailed')} ${error.message}`);
    currentProfile.consent = enabled; currentProfile.sync_enabled = enabled;
    toast(enabled ? text('consentEnabled') : text('uploadStopped'));
    renderAccount();
  }
  function formatBytes(bytes) {
    if (!bytes) return '0 B'; const units = ['B','KB','MB','GB']; const i = Math.min(Math.floor(Math.log(bytes)/Math.log(1024)),3);
    return `${(bytes/Math.pow(1024,i)).toFixed(i ? 1 : 0)} ${units[i]}`;
  }
  function safeFilename(name) { return name.normalize('NFKC').replace(/[^\w.\-\u0600-\u06FF]/g, '_').slice(-100) || 'file'; }
  function uploadViaXHR(file, path, onProgress) {
    return new Promise(async (resolve, reject) => {
      const { data } = await client.auth.getSession();
      const token = data.session?.access_token;
      if (!token) return reject(new Error(text('sessionExpired')));
      const url = `${S.SUPABASE_URL}/storage/v1/object/${encodeURIComponent(S.STORAGE_BUCKET)}/${path.split('/').map(encodeURIComponent).join('/')}`;
      const xhr = new XMLHttpRequest(); xhr.open('POST', url);
      xhr.setRequestHeader('apikey', S.SUPABASE_PUBLISHABLE_KEY);
      xhr.setRequestHeader('Authorization', `Bearer ${token}`);
      xhr.setRequestHeader('Content-Type', file.type || 'application/octet-stream');
      xhr.setRequestHeader('x-upsert', 'false');
      xhr.upload.onprogress = e => { if (e.lengthComputable) onProgress(e.loaded, e.total); };
      xhr.onload = () => xhr.status >= 200 && xhr.status < 300 ? resolve() : reject(new Error(`${text('uploadFailed')} ${file.name}: ${xhr.responseText || xhr.status}`));
      xhr.onerror = () => reject(new Error(`${text('connectionLost')} ${file.name}`));
      xhr.onabort = () => reject(new Error(text('uploadCancelled')));
      xhr.send(file);
    });
  }
  async function uploadSelected() {
    if (!currentUser || !currentProfile) return toast(text('loginRequired'));
    if (!currentProfile.consent || !currentProfile.sync_enabled) return toast(text('consentRequired'));
    if (!selectedFiles.length) return;
    const max = (S.MAX_FILE_SIZE_MB || 100) * 1024 * 1024;
    const invalid = selectedFiles.find(f => f.size > max);
    if (invalid) return toast(`${text('maxSizeExceeded')} ${invalid.name} (${S.MAX_FILE_SIZE_MB}MB).`);
    const button = $('uploadBtn'); button.disabled = true;
    $('progressWrap').classList.remove('hidden');
    const totalBytes = selectedFiles.reduce((sum, f) => sum + f.size, 0);
    let completedBytes = 0; let uploaded = 0;
    const update = (currentBytes, label) => {
      const pct = totalBytes ? Math.min(100, Math.floor((completedBytes + currentBytes) / totalBytes * 100)) : 100;
      $('progressBar').style.width = `${pct}%`; $('progressPercent').textContent = `${pct}%`; $('progressLabel').textContent = label;
    };
    try {
      for (const file of selectedFiles) {
        const path = `${currentUser.id}/${Date.now()}-${crypto.randomUUID()}-${safeFilename(file.name)}`;
        update(0, `${text('fileUploadVerb')} ${file.name}`);
        await uploadViaXHR(file, path, (loaded) => update(loaded, `${text('fileUploadVerb')} ${file.name}`));
        const { error } = await client.from('files').insert({ user_id: currentUser.id, storage_path: path, filename: file.name, mime_type: file.type || 'application/octet-stream', size_bytes: file.size });
        if (error) throw new Error(`${text('uploadRecordFailed')} ${error.message}`);
        completedBytes += file.size; uploaded++;
        update(0, `${text('progressCompleted')} ${uploaded} ${text('fileCountFrom')} ${selectedFiles.length}`);
      }
      $('progressBar').style.width = '100%'; $('progressPercent').textContent = '100%'; $('progressLabel').textContent = text('uploadDone');
      selectedFiles = []; renderAccount(); toast(text('uploadDone'));
    } catch (error) { console.error(error); toast(error.message || text('unexpectedError')); }
    finally { button.disabled = false; }
  }
  async function loadAdmin() {
    if (currentProfile?.role !== 'founder') return;
    const [usersRes, filesRes] = await Promise.all([
      client.from('profiles').select('id,username,role,consent,sync_enabled,created_at').order('created_at', { ascending: false }),
      client.from('files').select('id,user_id,storage_path,filename,mime_type,size_bytes,created_at').order('created_at', { ascending: false }).limit(500)
    ]);
    if (usersRes.error || filesRes.error) { toast(text('adminFailed')); console.error(usersRes.error, filesRes.error); return; }
    adminUsers = usersRes.data || []; adminFiles = filesRes.data || []; renderAdmin();
  }
  function renderAdmin() {
    const q = ($('adminSearch').value || '').trim().toLowerCase();
    const byId = new Map(adminUsers.map(u => [u.id, u]));
    const images = adminFiles.filter(f => f.mime_type?.startsWith('image/')).length;
    const videos = adminFiles.filter(f => f.mime_type?.startsWith('video/')).length;
    $('statsGrid').innerHTML = [ [text('adminAccounts'),adminUsers.length],[text('adminFiles'),adminFiles.length],[text('mediaStats'),`${images} / ${videos}`] ].map(([k,v])=>`<div class="stat"><span>${k}</span><strong>${v}</strong></div>`).join('');
    $('usersCount').textContent = adminUsers.length; $('filesCount').textContent = adminFiles.length;
    const users = adminUsers.filter(u => !q || u.username.toLowerCase().includes(q));
    $('usersList').innerHTML = users.length ? users.map(u => `<div class="data-row"><div><strong>${escapeHTML(u.username)} ${u.role === 'founder' ? '✦' : ''}</strong><small>${u.sync_enabled ? text('ownerSyncOn') : text('ownerSyncOff')} · ${u.consent ? text('ownerConsented') : text('ownerNotConsented')}</small></div><small>${new Date(u.created_at).toLocaleDateString('ar-SA')}</small></div>`).join('') : `<p class="muted">${escapeHTML(text('noUsers'))}</p>`;
    const files = adminFiles.filter(f => !q || f.filename.toLowerCase().includes(q) || (byId.get(f.user_id)?.username || '').toLowerCase().includes(q));
    $('filesList').innerHTML = files.length ? files.map(f => {
      const owner = byId.get(f.user_id)?.username || text('noOwner');
      const kind = f.mime_type?.startsWith('image/') ? text('imageType') : f.mime_type?.startsWith('video/') ? text('videoType') : text('genericFile');
      return `<div class="data-row"><div><strong>${escapeHTML(f.filename)}</strong><small>${escapeHTML(owner)} · ${kind} · ${formatBytes(f.size_bytes)} · ${new Date(f.created_at).toLocaleString('ar-SA')}</small></div><div class="data-actions"><button data-preview="${f.id}">${escapeHTML(text('preview'))}</button><button data-download="${f.id}">${escapeHTML(text('download'))}</button></div></div>`;
    }).join('') : `<p class="muted">${escapeHTML(text('noFiles'))}</p>`;
    $('filesList').querySelectorAll('[data-preview]').forEach(b => b.onclick = () => openFile(b.dataset.preview, true));
    $('filesList').querySelectorAll('[data-download]').forEach(b => b.onclick = () => openFile(b.dataset.download, false));
  }
  async function openFile(id, preview) {
    const file = adminFiles.find(f => f.id === id); if (!file) return;
    const { data, error } = await client.storage.from(S.STORAGE_BUCKET).createSignedUrl(file.storage_path, 90);
    if (error) return toast(`${text('filePreviewFailed')} ${error.message}`);
    if (preview && (file.mime_type?.startsWith('image/') || file.mime_type?.startsWith('video/'))) {
      const w = window.open('', '_blank');
      if (!w) return toast(text('popupBlocked'));
      const url = escapeHTML(data.signedUrl);
      const body = file.mime_type.startsWith('image/') ? `<img src="${url}" style="max-width:100%;max-height:90vh">` : `<video src="${url}" controls autoplay style="max-width:100%;max-height:90vh"></video>`;
      w.document.write(`<!doctype html><html lang="ar"><meta charset="utf-8"><title>${escapeHTML(file.filename)}</title><body style="margin:0;background:#09090b;display:grid;place-items:center;min-height:100vh">${body}</body></html>`); w.document.close();
    } else window.open(data.signedUrl, '_blank', 'noopener');
  }
  function bind() {
    applyTexts();
    $('openAuth').onclick = () => { setAuthMode('login'); showModal('authModal'); };
    $('accountSignIn').onclick = () => showModal('authModal');
    $('heroStart').onclick = () => { if (currentUser) $('accountArea').scrollIntoView({behavior:'smooth'}); else showModal('authModal'); };
    $('authForm').onsubmit = handleAuth;
    document.querySelectorAll('[data-mode]').forEach(b => b.onclick = () => setAuthMode(b.dataset.mode));
    document.querySelectorAll('[data-close]').forEach(b => b.onclick = () => hideModal(b.dataset.close));
    $('logoutBtn').onclick = async () => { await client.auth.signOut(); await refreshSession(); toast(text('logoutDone')); };
    $('openDashboard').onclick = () => $('founderArea').scrollIntoView({behavior:'smooth'});
    $('refreshAdmin').onclick = loadAdmin;
    $('adminSearch').oninput = renderAdmin;
    if (!client) toast(text('supabaseSettingsMissing'));
    else client.auth.onAuthStateChange(() => setTimeout(refreshSession, 0));
  }
  document.addEventListener('DOMContentLoaded', async () => { bind(); if (client) await refreshSession(); });
})();
