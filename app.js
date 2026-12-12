/* JM Team Chat: group chat with @tags and file sharing. */
(() => {
  "use strict";
  const cfg = window.JM_CONFIG || {};
  const $ = id => document.getElementById(id);
  const EMAIL_DOMAIN = "staff.jmchat.app";
  const BUCKET = "chat-files";
  const PAGE = 300;

  if (!cfg.SUPABASE_URL || cfg.SUPABASE_URL.startsWith("PASTE")) {
    document.body.innerHTML = '<p style="padding:24px;font-family:sans-serif">Setup not finished: fill config.js with the Supabase project URL and anon key.</p>';
    return;
  }
  const sb = window.supabase.createClient(cfg.SUPABASE_URL, cfg.SUPABASE_ANON_KEY, {
    auth: { persistSession: true, autoRefreshToken: true }
  });

  // ---------- state ----------
  let me = null;               // my profile row
  let people = new Map();      // id -> profile
  let messages = [];           // sorted oldest -> newest
  let onlyTagged = false;
  let pendingFile = null;      // {file, previewUrl}
  let channel = null;
  const urlCache = new Map();  // file_path -> signed url
  const readSent = new Set(JSON.parse(localStorage.getItem("jm_read") || "[]"));

  // ---------- helpers ----------
  const show = id => {
    for (const s of document.querySelectorAll(".screen")) s.classList.add("hidden");
    $(id).classList.remove("hidden");
  };
  const toast = (t, ms = 2500) => {
    const el = $("toast"); el.textContent = t; el.classList.remove("hidden");
    clearTimeout(toast._t); toast._t = setTimeout(() => el.classList.add("hidden"), ms);
  };
  const esc = s => String(s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const cleanPhone = p => (p || "").replace(/\D/g, "").slice(-10);
  const phoneEmail = p => `${cleanPhone(p)}@${EMAIL_DOMAIN}`;
  const fmtTime = d => new Date(d).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  const fmtDay = d => {
    const x = new Date(d), t = new Date(), y = new Date(Date.now() - 864e5);
    if (x.toDateString() === t.toDateString()) return "Today";
    if (x.toDateString() === y.toDateString()) return "Yesterday";
    return x.toLocaleDateString([], { day: "numeric", month: "short", year: "numeric" });
  };
  const fmtSize = n => n > 1048576 ? (n / 1048576).toFixed(1) + " MB" : Math.max(1, Math.round(n / 1024)) + " KB";
  const nameOf = id => people.get(id)?.name || "Unknown";

  // ---------- auth screen ----------
  let mode = "login";
  function setMode(m) {
    mode = m;
    $("tab-login").classList.toggle("active", m === "login");
    $("tab-signup").classList.toggle("active", m === "signup");
    $("name-row").classList.toggle("hidden", m !== "signup");
    $("f-name").required = m === "signup";
    $("auth-submit").textContent = m === "login" ? "Login" : "Create account";
    $("f-pass").autocomplete = m === "login" ? "current-password" : "new-password";
    $("auth-msg").textContent = "";
  }
  $("tab-login").onclick = () => setMode("login");
  $("tab-signup").onclick = () => setMode("signup");

  $("auth-form").onsubmit = async e => {
    e.preventDefault();
    const msg = $("auth-msg"); msg.className = "msg"; msg.textContent = "Please wait…";
    const phone = cleanPhone($("f-phone").value), pass = $("f-pass").value, name = $("f-name").value.trim();
    if (phone.length !== 10) { msg.textContent = "Enter a 10 digit mobile number."; return; }
    $("auth-submit").disabled = true;
    try {
      if (mode === "signup") {
        if (name.length < 2) throw new Error("Enter your full name.");
        const { data, error } = await sb.auth.signUp({ email: phoneEmail(phone), password: pass });
        if (error) throw error;
        if (!data.session) throw new Error("Setup issue: turn OFF 'Confirm email' in Supabase Authentication settings.");
        const { error: pe } = await sb.from("profiles").insert({ id: data.user.id, name, phone });
        if (pe) throw pe;
      } else {
        const { error } = await sb.auth.signInWithPassword({ email: phoneEmail(phone), password: pass });
        if (error) throw new Error(/invalid/i.test(error.message) ? "Wrong mobile number or password." : error.message);
      }
      msg.textContent = "";
      await afterLogin();
    } catch (err) {
      msg.textContent = /already registered/i.test(err.message) ? "This number already has an account. Use Login." : err.message;
    } finally { $("auth-submit").disabled = false; }
  };

  for (const b of document.querySelectorAll(".logout")) b.onclick = async () => {
    if (channel) sb.removeChannel(channel);
    await sb.auth.signOut();
    localStorage.removeItem("jm_cache");
    me = null; show("auth");
  };
  $("pending-refresh").onclick = () => afterLogin();

  async function afterLogin() {
    const { data: { session } } = await sb.auth.getSession();
    if (!session) { show("auth"); return; }
    const { data, error } = await sb.from("profiles").select("*").eq("id", session.user.id).maybeSingle();
    if (error) { // probably offline: use cached view
      const cache = JSON.parse(localStorage.getItem("jm_cache") || "null");
      if (cache && cache.me) { me = cache.me; people = new Map(cache.people.map(p => [p.id, p])); messages = cache.messages; show("chat"); render(); setOnline(false); return; }
      show("auth"); $("auth-msg").textContent = "Cannot connect. Check internet."; return;
    }
    if (!data) { await sb.auth.signOut(); show("auth"); setMode("signup"); $("auth-msg").textContent = "Account not complete. Please sign up again with your name."; return; }
    me = data;
    if (!me.approved) { show("pending"); return; }
    await startChat();
  }

  // ---------- chat ----------
  async function loadPeople() {
    const { data } = await sb.from("profiles").select("*").order("name");
    if (data) people = new Map(data.map(p => [p.id, p]));
  }
  async function startChat() {
    show("chat");
    $("me-line").textContent = `${me.name} (${me.phone})${me.role === "admin" ? " · Owner" : ""}`;
    await loadPeople();
    const { data, error } = await sb.from("messages").select("*").eq("room", "group")
      .order("created_at", { ascending: false }).limit(PAGE);
    if (!error) messages = data.reverse();
    render(true);
    subscribe();
    flushOutbox();
    askNotifyOnce();
  }

  function subscribe() {
    if (channel) sb.removeChannel(channel);
    channel = sb.channel("group-room")
      .on("postgres_changes", { event: "INSERT", schema: "public", table: "messages", filter: "room=eq.group" }, ({ new: m }) => {
        if (messages.some(x => x.id === m.id)) return;
        // replace my optimistic copy if present
        const i = messages.findIndex(x => x._tmp && x.sender_id === m.sender_id && x.body === m.body && x.file_name == m.file_name);
        if (i >= 0) messages.splice(i, 1);
        messages.push(m);
        render(true);
        if (m.sender_id !== me.id) notify(m);
      })
      .on("postgres_changes", { event: "*", schema: "public", table: "profiles" }, async () => { await loadPeople(); render(); })
      .subscribe(status => {
        $("top-sub").textContent = status === "SUBSCRIBED" ? `${[...people.values()].filter(p => p.approved).length} members` : "connecting…";
        if (status === "SUBSCRIBED") catchUp();
      });
  }

  // After reconnecting, fetch anything missed.
  async function catchUp() {
    const last = messages.filter(m => !m._tmp).at(-1);
    if (!last) return;
    const { data } = await sb.from("messages").select("*").eq("room", "group").gt("id", last.id).order("id");
    if (data && data.length) {
      for (const m of data) if (!messages.some(x => x.id === m.id)) messages.push(m);
      render(true);
    }
  }

  function isTagged(m) { return me && (m.mentions || []).includes(me.id); }

  function bodyHtml(m) {
    let html = esc(m.body || "");
    const ids = [...(m.mentions || [])].sort((a, b) => nameOf(b).length - nameOf(a).length);
    for (const id of ids) {
      const tag = "@" + esc(nameOf(id));
      html = html.split(tag).join(`<span class="mention${id === me.id ? " you" : ""}">${tag}</span>`);
    }
    return html.replace(/(https?:\/\/[^\s<]+)/g, '<a href="$1" target="_blank" rel="noopener">$1</a>');
  }

  function fileHtml(m) {
    if (!m.file_path && !m._localUrl) return "";
    const isImg = (m.file_type || "").startsWith("image/");
    if (isImg) return `<img class="photo" data-path="${esc(m.file_path || "")}" src="${m._localUrl || ""}" alt="photo">`;
    const icon = /pdf/.test(m.file_type) ? "📕" : /sheet|excel|csv/.test(m.file_type) ? "📗" : /word|document/.test(m.file_type) ? "📘" : "📄";
    return `<a class="file-card" data-path="${esc(m.file_path || "")}" href="#" data-name="${esc(m.file_name)}"><span class="ficon">${icon}</span><span><b>${esc(m.file_name)}</b><small>${fmtSize(m.file_size || 0)} · tap to open</small></span></a>`;
  }

  function render(scroll) {
    const box = $("messages");
    const atBottom = box.scrollHeight - box.scrollTop - box.clientHeight < 120;
    const list = onlyTagged ? messages.filter(isTagged) : messages;
    let html = "", lastDay = "";
    for (const m of list) {
      const day = fmtDay(m.created_at);
      if (day !== lastDay) { html += `<div class="day">${day}</div>`; lastDay = day; }
      const mine = m.sender_id === me.id;
      const cls = ["bubble", mine ? "me" : "", !mine && isTagged(m) ? "tagged" : "", m._tmp ? "sending" : "", m._failed ? "failed" : ""].join(" ");
      const status = m._failed ? "not sent, will retry" : m._tmp ? "sending…" : fmtTime(m.created_at);
      html += `<div class="${cls}" data-id="${m.id}">${mine ? "" : `<div class="who">${esc(nameOf(m.sender_id))}</div>`}${fileHtml(m)}${m.body ? `<div>${bodyHtml(m)}</div>` : ""}<div class="meta">${status}</div></div>`;
    }
    box.innerHTML = html || `<p class="empty">${onlyTagged ? "Nobody has tagged you yet." : "No messages yet. Say hello!"}</p>`;
    loadImages();
    if (scroll || atBottom) box.scrollTop = box.scrollHeight;
    const tagCount = messages.filter(m => isTagged(m) && !readSent.has(m.id)).length;
    $("tag-count").textContent = tagCount;
    $("tag-count").classList.toggle("hidden", tagCount === 0);
    saveCache();
    markRead();
  }

  async function signedUrl(path) {
    if (urlCache.has(path)) return urlCache.get(path);
    const { data, error } = await sb.storage.from(BUCKET).createSignedUrl(path, 3600);
    if (error) return null;
    urlCache.set(path, data.signedUrl);
    setTimeout(() => urlCache.delete(path), 3000e3);
    return data.signedUrl;
  }
  async function loadImages() {
    for (const img of document.querySelectorAll("img.photo[data-path]")) {
      if (img.getAttribute("src") || !img.dataset.path) continue;
      const u = await signedUrl(img.dataset.path);
      if (u) img.src = u;
    }
  }

  $("messages").onclick = async e => {
    const img = e.target.closest("img.photo");
    if (img && img.src) { $("viewer").querySelector("img").src = img.src; $("viewer").classList.remove("hidden"); return; }
    const card = e.target.closest(".file-card");
    if (card && card.dataset.path) {
      e.preventDefault();
      const u = await signedUrl(card.dataset.path);
      if (u) window.open(u, "_blank"); else toast("Could not open file. Check internet.");
    }
  };
  $("viewer").onclick = () => $("viewer").classList.add("hidden");

  // ---------- read tracking (for the owner's report) ----------
  let readTimer = null;
  function markRead() {
    clearTimeout(readTimer);
    readTimer = setTimeout(async () => {
      if (document.hidden || !me || !navigator.onLine) return;
      const rows = messages.filter(m => !m._tmp && m.sender_id !== me.id && !readSent.has(m.id))
        .map(m => ({ message_id: m.id, user_id: me.id }));
      if (!rows.length) return;
      const { error } = await sb.from("message_reads").upsert(rows, { onConflict: "message_id,user_id", ignoreDuplicates: true });
      if (!error) {
        rows.forEach(r => readSent.add(r.message_id));
        localStorage.setItem("jm_read", JSON.stringify([...readSent].slice(-2000)));
        $("tag-count").classList.add("hidden");
      }
    }, 800);
  }
  document.addEventListener("visibilitychange", () => { if (!document.hidden) { markRead(); catchUp(); } });

  // ---------- offline cache + outbox ----------
  function saveCache() {
    try {
      localStorage.setItem("jm_cache", JSON.stringify({
        me, people: [...people.values()],
        messages: messages.filter(m => !m._tmp).slice(-PAGE)
      }));
    } catch { /* storage full: ignore */ }
  }
  const outbox = () => JSON.parse(localStorage.getItem("jm_outbox") || "[]");
  const setOutbox = o => localStorage.setItem("jm_outbox", JSON.stringify(o));

  function setOnline(on) {
    $("offline-bar").classList.toggle("hidden", on);
    if (on) { flushOutbox(); catchUp(); }
  }
  addEventListener("online", () => setOnline(true));
  addEventListener("offline", () => setOnline(false));

  let flushing = false;
  async function flushOutbox() {
    if (flushing || !navigator.onLine || !me) return;
    flushing = true;
    let box = outbox();
    while (box.length) {
      const item = box[0];
      const { error } = await sb.from("messages").insert(item.row);
      if (error) break;
      box.shift(); setOutbox(box);
      const t = messages.find(m => m._key === item.key);
      if (t) t._failed = false;
    }
    flushing = false;
    render();
  }

  // ---------- composer ----------
  const text = $("text");
  text.addEventListener("input", () => {
    text.style.height = "auto"; text.style.height = Math.min(text.scrollHeight, 120) + "px";
    mentionSearch();
  });
  text.addEventListener("keydown", e => {
    const box = $("mention-box");
    if (!box.classList.contains("hidden")) {
      const items = [...box.querySelectorAll("button")];
      let i = items.findIndex(b => b.classList.contains("sel"));
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault(); items[i]?.classList.remove("sel");
        i = (i + (e.key === "ArrowDown" ? 1 : -1) + items.length) % items.length; items[i].classList.add("sel"); return;
      }
      if (e.key === "Enter" || e.key === "Tab") { e.preventDefault(); (items[i] || items[0])?.click(); return; }
      if (e.key === "Escape") { box.classList.add("hidden"); return; }
    }
    if (e.key === "Enter" && !e.shiftKey && matchMedia("(pointer:fine)").matches) { e.preventDefault(); $("composer").requestSubmit(); }
  });

  function mentionSearch() {
    const box = $("mention-box");
    const upto = text.value.slice(0, text.selectionStart);
    const m = upto.match(/(?:^|\s)@([^\s@]{0,20}(?: [^\s@]{0,20})?)$/);
    if (!m) { box.classList.add("hidden"); return; }
    const q = m[1].toLowerCase();
    const list = [...people.values()].filter(p => p.approved && p.id !== me.id && p.name.toLowerCase().includes(q)).slice(0, 8);
    if (!list.length) { box.classList.add("hidden"); return; }
    box.innerHTML = list.map((p, i) => `<button type="button" class="${i ? "" : "sel"}" data-id="${p.id}"><b>${esc(p.name)}</b> <small>${esc(p.phone)}</small></button>`).join("");
    box.classList.remove("hidden");
    box.onclick = e => {
      const b = e.target.closest("button"); if (!b) return;
      const p = people.get(b.dataset.id);
      const start = upto.length - m[1].length - 1;
      text.value = text.value.slice(0, start) + "@" + p.name + " " + text.value.slice(text.selectionStart);
      const pos = start + p.name.length + 2;
      text.focus(); text.setSelectionRange(pos, pos);
      box.classList.add("hidden");
    };
  }

  $("file-input").onchange = async e => {
    const f = e.target.files[0]; e.target.value = "";
    if (!f) return;
    if (f.size > 50 * 1048576) { toast("File too big. Max 50 MB."); return; }
    const file = f.type.startsWith("image/") && f.type !== "image/gif" ? await shrinkImage(f) : f;
    pendingFile = { file, previewUrl: file.type.startsWith("image/") ? URL.createObjectURL(file) : null };
    const pv = $("file-preview");
    pv.innerHTML = `${pendingFile.previewUrl ? `<img src="${pendingFile.previewUrl}">` : "📄"}<span>${esc(file.name)} · ${fmtSize(file.size)}</span><button type="button" title="Remove">✕</button>`;
    pv.classList.remove("hidden");
    pv.querySelector("button").onclick = clearFile;
  };
  function clearFile() { pendingFile = null; $("file-preview").classList.add("hidden"); }

  // Photos are resized to save free storage space (about 200-400 KB each).
  function shrinkImage(file) {
    return new Promise(resolve => {
      const img = new Image();
      img.onload = () => {
        const max = 1600, s = Math.min(1, max / Math.max(img.width, img.height));
        const c = document.createElement("canvas");
        c.width = Math.round(img.width * s); c.height = Math.round(img.height * s);
        c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
        c.toBlob(b => {
          if (!b || b.size >= file.size) return resolve(file);
          resolve(new File([b], file.name.replace(/\.\w+$/, "") + ".jpg", { type: "image/jpeg" }));
        }, "image/jpeg", 0.8);
      };
      img.onerror = () => resolve(file);
      img.src = URL.createObjectURL(file);
    });
  }

  $("composer").onsubmit = async e => {
    e.preventDefault();
    const body = text.value.trim();
    if (!body && !pendingFile) return;
    const mentions = [...people.values()].filter(p => p.approved && body.includes("@" + p.name)).map(p => p.id);
    const key = Date.now() + "-" + Math.random().toString(36).slice(2);
    const f = pendingFile;
    const tmp = { id: "tmp" + key, _tmp: true, _key: key, sender_id: me.id, body, mentions, created_at: new Date().toISOString(),
      file_name: f?.file.name || null, file_type: f?.file.type || null, file_size: f?.file.size || null, _localUrl: f?.previewUrl };
    messages.push(tmp);
    text.value = ""; text.style.height = "auto"; clearFile(); $("mention-box").classList.add("hidden");
    render(true);

    const row = { room: "group", sender_id: me.id, body, mentions };
    if (f) {
      if (!navigator.onLine) { tmp._failed = true; render(); toast("Files need internet. Try again when online."); return; }
      const safe = f.file.name.replace(/[^\w.\-]+/g, "_").slice(-80);
      const path = `${me.id}/${key}-${safe}`;
      const { error } = await sb.storage.from(BUCKET).upload(path, f.file, { contentType: f.file.type || "application/octet-stream" });
      if (error) { tmp._failed = true; render(); toast("Upload failed: " + error.message); return; }
      Object.assign(row, { file_path: path, file_name: f.file.name, file_type: f.file.type || "application/octet-stream", file_size: f.file.size });
    }
    if (!navigator.onLine) { tmp._failed = true; setOutbox([...outbox(), { key, row }]); render(); return; }
    const { error } = await sb.from("messages").insert(row);
    if (error) { tmp._failed = true; setOutbox([...outbox(), { key, row }]); render(); }
  };

  // ---------- tagged filter ----------
  $("btn-tagged").onclick = () => { onlyTagged = !onlyTagged; $("filter-bar").classList.toggle("hidden", !onlyTagged); render(true); };
  $("filter-clear").onclick = () => { onlyTagged = false; $("filter-bar").classList.add("hidden"); render(true); };

  // ---------- menu ----------
  $("btn-menu").onclick = e => { e.stopPropagation(); $("menu").classList.toggle("hidden"); };
  document.addEventListener("click", e => { if (!e.target.closest("#menu")) $("menu").classList.add("hidden"); });

  $("btn-staff").onclick = () => { show("staff"); renderStaff(); };
  $("staff-back").onclick = () => { show("chat"); render(true); };
  async function renderStaff() {
    await loadPeople();
    const isAdmin = me.role === "admin";
    const all = [...people.values()].sort((a, b) => (a.approved - b.approved) || a.name.localeCompare(b.name));
    $("staff-list").innerHTML = all.map(p => `<div class="staff-row"><div class="info"><b>${esc(p.name)}</b>${p.role === "admin" ? '<span class="pill">Owner</span>' : ""}${p.approved ? "" : '<span class="pill">waiting</span>'}<small>${esc(p.phone)}</small></div>${
      isAdmin && p.id !== me.id ? (p.approved ? `<button class="danger" data-act="remove" data-id="${p.id}">Remove</button>` : `<button data-act="approve" data-id="${p.id}">Approve</button> <button class="danger" data-act="remove" data-id="${p.id}">Reject</button>`) : ""
    }</div>`).join("");
  }
  $("staff-list").onclick = async e => {
    const b = e.target.closest("button[data-act]"); if (!b) return;
    const p = people.get(b.dataset.id);
    if (b.dataset.act === "approve") {
      const { error } = await sb.from("profiles").update({ approved: true }).eq("id", p.id);
      toast(error ? error.message : `${p.name} approved`);
    } else {
      if (!confirm(`Remove ${p.name}? They will lose access.`)) return;
      const { error } = await sb.from("profiles").update({ approved: false }).eq("id", p.id);
      toast(error ? error.message : `${p.name} removed`);
    }
    renderStaff();
  };

  // ---------- install ----------
  let installEvt = null;
  addEventListener("beforeinstallprompt", e => { e.preventDefault(); installEvt = e; $("install-now").classList.remove("hidden"); });
  $("btn-install").onclick = () => show("install");
  $("install-back").onclick = () => { show("chat"); render(true); };
  $("install-now").onclick = async () => { if (installEvt) { installEvt.prompt(); installEvt = null; $("install-now").classList.add("hidden"); } };

  // ---------- notifications (while the app is open or in background) ----------
  function askNotifyOnce() {
    if (!("Notification" in window)) { $("btn-notify").classList.add("hidden"); return; }
    if (Notification.permission === "granted") $("btn-notify").classList.add("hidden");
  }
  $("btn-notify").onclick = async () => {
    if (!("Notification" in window)) { toast("Install the app first (menu > Install app)."); return; }
    const r = await Notification.requestPermission();
    toast(r === "granted" ? "Notifications on" : "Notifications blocked. Allow them in phone settings.");
    askNotifyOnce();
  };
  async function notify(m) {
    if (!document.hidden || !("Notification" in window) || Notification.permission !== "granted") return;
    const title = isTagged(m) ? `${nameOf(m.sender_id)} tagged you` : nameOf(m.sender_id);
    const body = m.body || (m.file_name ? "📎 " + m.file_name : "");
    try {
      const reg = await navigator.serviceWorker?.getRegistration();
      if (reg) reg.showNotification(title, { body, icon: "icons/icon-192.png", tag: "jm-" + m.id, renotify: true, requireInteraction: isTagged(m) });
      else new Notification(title, { body, icon: "icons/icon-192.png" });
    } catch { /* ignore */ }
  }

  // ---------- boot ----------
  if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js").catch(() => {});
  if (!navigator.onLine) $("offline-bar").classList.remove("hidden");
  setMode("login");
  sb.auth.onAuthStateChange((evt) => { if (evt === "SIGNED_OUT") show("auth"); });
  afterLogin();
})();
