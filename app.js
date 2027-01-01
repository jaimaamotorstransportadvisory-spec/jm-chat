/* JM Team Chat: groups, personal chats, @tags, file sharing. */
(() => {
  "use strict";
  const cfg = window.JM_CONFIG || {};
  const $ = id => document.getElementById(id);
  const EMAIL_DOMAIN = "staff.jmchat.app";
  const BUCKET = "chat-files";
  const PAGE = 300;
  const MAIN_ROOM = "group";

  if (!cfg.SUPABASE_URL || cfg.SUPABASE_URL.startsWith("PASTE")) {
    document.body.innerHTML = '<p style="padding:24px;font-family:sans-serif">Setup not finished: fill config.js with the Supabase project URL and anon key.</p>';
    return;
  }
  const sb = window.supabase.createClient(cfg.SUPABASE_URL, cfg.SUPABASE_ANON_KEY, {
    auth: { persistSession: true, autoRefreshToken: true }
  });

  // ---------- state ----------
  let me = null;                 // my profile row
  let people = new Map();        // id -> profile
  let rooms = new Map();         // id -> room row
  let msgs = new Map();          // room id -> messages (oldest -> newest)
  let loadedRooms = new Set();   // rooms whose full history is loaded
  let current = null;            // open room id
  let onlyTagged = false;
  let pendingFile = null;        // {file, previewUrl}
  let pendingShare = null;       // {file, text} sent from SEAT WORK
  let channel = null;
  const urlCache = new Map();
  const readSent = new Set(JSON.parse(localStorage.getItem("jm_read") || "[]"));
  const inFrame = window.parent !== window;
  const inApp = !!window.JMApp;

  // ---------- helpers ----------
  const show = id => {
    for (const s of document.querySelectorAll(".screen")) s.classList.add("hidden");
    $(id).classList.remove("hidden");
  };
  const toast = (t, ms = 2500) => {
    const el = $("toast"); el.textContent = t; el.classList.remove("hidden");
    clearTimeout(toast._t); toast._t = setTimeout(() => el.classList.add("hidden"), ms);
  };
  const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const cleanPhone = p => (p || "").replace(/\D/g, "").slice(-10);
  const phoneEmail = p => `${cleanPhone(p)}@${EMAIL_DOMAIN}`;
  const fmtTime = d => new Date(d).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  const fmtDay = d => {
    const x = new Date(d), t = new Date(), y = new Date(Date.now() - 864e5);
    if (x.toDateString() === t.toDateString()) return "Today";
    if (x.toDateString() === y.toDateString()) return "Yesterday";
    return x.toLocaleDateString([], { day: "numeric", month: "short", year: "numeric" });
  };
  const fmtShort = d => new Date(d).toDateString() === new Date().toDateString() ? fmtTime(d) : new Date(d).toLocaleDateString([], { day: "numeric", month: "short" });
  const fmtSize = n => n > 1048576 ? (n / 1048576).toFixed(1) + " MB" : Math.max(1, Math.round(n / 1024)) + " KB";
  const nameOf = id => people.get(id)?.name || "Unknown";
  const initials = n => (n || "?").split(/\s+/).map(w => w[0]).join("").slice(0, 2).toUpperCase();
  const dmId = (a, b) => "dm:" + [a, b].sort().join(":");
  const dmOther = r => (r.members || []).find(x => x !== me.id);
  const roomName = r => r.kind === "dm" ? nameOf(dmOther(r)) : r.name;
  const roomMembers = r => (r.members && r.members.length) ? r.members.filter(id => people.get(id)?.approved) : [...people.values()].filter(p => p.approved).map(p => p.id);
  const list = id => { if (!msgs.has(id)) msgs.set(id, []); return msgs.get(id); };
  const isTagged = m => me && (m.mentions || []).includes(me.id);
  const unreadOf = id => list(id).filter(m => !m._tmp && m.sender_id !== me.id && !readSent.has(m.id));

  // ---------- OPEN MODE: bina password, sirf naam chuno ----------
  const OPEN_KEY = "jm_open_me";
  async function renderPicker() {
    const box = $("pick-list");
    const { data, error } = await sb.from("profiles").select("id,name,phone,role,approved").eq("approved", true).order("name");
    if (error || !data || !data.length) { box.innerHTML = '<p class="muted">Naam nahi mile. Neeche wale button se login karo.</p>'; return; }
    box.innerHTML = data.map(p => `<button type="button" data-id="${p.id}">👤 ${esc(p.name)}${p.role === "admin" ? " (Owner)" : ""}</button>`).join("");
  }
  $("pick-list").onclick = e => {
    const b = e.target.closest("button[data-id]"); if (!b) return;
    localStorage.setItem(OPEN_KEY, b.dataset.id);
    afterLogin();
  };
  $("pick-more").onclick = () => $("auth-more").classList.toggle("hidden");
  function showAuth() { show("auth"); renderPicker(); }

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
    localStorage.removeItem(OPEN_KEY);
    me = null; showAuth();
  };
  $("pending-refresh").onclick = () => afterLogin();

  async function afterLogin() {
    const { data: { session } } = await sb.auth.getSession();
    const openId = localStorage.getItem(OPEN_KEY);
    if (!session && !openId) { showAuth(); return; }
    const { data, error } = await sb.from("profiles").select("*").eq("id", session ? session.user.id : openId).maybeSingle();
    if (error) {
      const cache = JSON.parse(localStorage.getItem("jm_cache") || "null");
      if (cache && cache.me) {
        me = cache.me; people = new Map(cache.people.map(p => [p.id, p])); rooms = new Map(cache.rooms.map(r => [r.id, r]));
        msgs = new Map(Object.entries(cache.msgs)); show("home"); renderHome(); setOnline(false); return;
      }
      showAuth(); $("auth-msg").textContent = "Cannot connect. Check internet."; return;
    }
    if (!data && !session) { localStorage.removeItem(OPEN_KEY); showAuth(); return; }
    if (!data) { await sb.auth.signOut(); showAuth(); setMode("signup"); $("auth-msg").textContent = "Account not complete. Please sign up again with your name."; return; }
    me = data;
    if (!me.approved) { show("pending"); return; }
    await start();
  }

  // ---------- data ----------
  async function loadPeople() {
    const { data } = await sb.from("profiles").select("*").order("name");
    if (data) people = new Map(data.map(p => [p.id, p]));
  }
  async function loadRooms() {
    const { data } = await sb.from("rooms").select("*").order("created_at");
    if (data) rooms = new Map(data.map(r => [r.id, r]));
  }
  async function loadRecent() {
    const { data } = await sb.from("messages").select("*").order("id", { ascending: false }).limit(800);
    if (!data) return;
    for (const m of data.reverse()) { const l = list(m.room); if (!l.some(x => x.id === m.id)) l.push(m); }
  }
  async function loadRoom(id) {
    if (loadedRooms.has(id)) return;
    const { data, error } = await sb.from("messages").select("*").eq("room", id).order("id", { ascending: false }).limit(PAGE);
    if (error) return;
    const tmp = list(id).filter(m => m._tmp);
    msgs.set(id, data.reverse().concat(tmp));
    loadedRooms.add(id);
  }

  async function start() {
    const isAdmin = me.role === "admin";
    for (const id of ["me-line", "me-line2"]) $(id).textContent = `${me.name} (${me.phone})${isAdmin ? " · Owner" : ""}`;
    $("btn-newgroup").classList.toggle("hidden", !isAdmin);
    await Promise.all([loadPeople(), loadRooms()]);
    await loadRecent();
    show("home"); renderHome();
    subscribe();
    flushOutbox();
    askNotifyOnce();
    if (inFrame) parent.postMessage({ type: "jmReady" }, "*");
    window.jmCheckShare();
    if (window.JMCalls) JMCalls.init(coreApi());
  }

  function subscribe() {
    if (channel) sb.removeChannel(channel);
    channel = sb.channel("jm-all")
      .on("postgres_changes", { event: "INSERT", schema: "public", table: "messages" }, ({ new: m }) => {
        const l = list(m.room);
        if (l.some(x => x.id === m.id)) return;
        const i = l.findIndex(x => x._tmp && x.sender_id === m.sender_id && x.body === m.body && (x.file_name || null) === (m.file_name || null));
        if (i >= 0) l.splice(i, 1);
        l.push(m);
        if (!rooms.has(m.room)) loadRooms().then(refresh); else refresh();
        if (m.sender_id !== me.id) notify(m);
      })
      .on("postgres_changes", { event: "*", schema: "public", table: "rooms" }, async () => { await loadRooms(); refresh(); })
      .on("postgres_changes", { event: "*", schema: "public", table: "profiles" }, async () => { await loadPeople(); refresh(); })
      .subscribe(status => { if (status === "SUBSCRIBED") catchUp(); });
  }
  function refresh() {
    if (current && !$("chat").classList.contains("hidden")) render(); else renderHome();
    saveCache();
  }

  async function catchUp() {
    let last = 0;
    for (const l of msgs.values()) for (const m of l) if (!m._tmp && m.id > last) last = m.id;
    const { data } = await sb.from("messages").select("*").gt("id", last).order("id");
    if (data && data.length) {
      for (const m of data) { const l = list(m.room); if (!l.some(x => x.id === m.id)) l.push(m); }
      refresh();
    }
  }

  // ---------- chat list ----------
  function roomEntries() {
    const out = [];
    for (const r of rooms.values()) {
      if (r.kind === "dm") continue;
      out.push({ id: r.id, name: r.name, kind: "group", room: r });
    }
    for (const p of people.values()) {
      if (!p.approved || p.id === me.id) continue;
      const id = dmId(me.id, p.id);
      out.push({ id, name: p.name, kind: "dm", person: p, room: rooms.get(id) });
    }
    // Owner also sees personal chats between other staff (for the record).
    if (me.role === "admin") for (const r of rooms.values()) {
      if (r.kind === "dm" && !r.members.includes(me.id)) out.push({ id: r.id, name: r.members.map(nameOf).join(" ↔ "), kind: "spy", room: r });
    }
    for (const e of out) { const l = list(e.id); e.last = l[l.length - 1]; }
    return out.sort((a, b) => (b.last ? new Date(b.last.created_at) : 0) - (a.last ? new Date(a.last.created_at) : 0) || a.name.localeCompare(b.name));
  }

  function renderHome() {
    if (!me) return;
    const q = $("home-search").value.trim().toLowerCase();
    const entries = roomEntries().filter(e => !q || e.name.toLowerCase().includes(q));
    const row = e => {
      const un = unreadOf(e.id), tagged = un.some(isTagged);
      const prev = e.last ? `${e.last.sender_id === me.id ? "You: " : e.kind !== "dm" ? esc(nameOf(e.last.sender_id).split(" ")[0]) + ": " : ""}${e.last.file_name ? "📎 " : ""}${esc(e.last.body || e.last.file_name || "")}` : (e.kind === "dm" ? "Tap to chat" : "No messages yet");
      return `<div class="room-row" data-id="${esc(e.id)}" data-kind="${e.kind}" data-person="${e.person ? e.person.id : ""}">
        <div class="avatar" style="${e.kind === "dm" ? "background:#dfe9e4" : ""}">${e.kind === "dm" ? esc(initials(e.name)) : "👥"}</div>
        <div class="info"><b>${esc(e.name)}</b><small>${prev}</small></div>
        <div class="side">${e.last ? fmtShort(e.last.created_at) : ""}${un.length ? `<br><span class="unread${tagged ? " tag" : ""}">${tagged ? "@ " : ""}${un.length}</span>` : ""}</div></div>`;
    };
    const active = entries.filter(e => e.last || e.kind === "group");
    const rest = entries.filter(e => !e.last && e.kind === "dm");
    const spy = active.filter(e => e.kind === "spy");
    const main = active.filter(e => e.kind !== "spy");
    $("room-list").innerHTML =
      main.map(row).join("") +
      (rest.length ? `<div class="list-head">Staff: start a personal chat</div>` + rest.map(row).join("") : "") +
      (spy.length ? `<div class="list-head">Owner view: staff personal chats</div>` + spy.map(row).join("") : "") ||
      '<p class="empty">No chats yet.</p>';
    const total = [...msgs.keys()].reduce((n, id) => n + unreadOf(id).length, 0);
    $("home-sub").textContent = total ? `${total} unread` : "Jai Maa Motors";
  }
  $("home-search").oninput = renderHome;
  $("room-list").onclick = e => {
    const r = e.target.closest(".room-row"); if (!r) return;
    openRoom(r.dataset.id, r.dataset.person || null);
  };

  async function ensureDm(personId) {
    const id = dmId(me.id, personId);
    if (rooms.has(id)) return id;
    const row = { id, name: "dm", kind: "dm", members: [me.id, personId].sort(), created_by: me.id };
    const { error } = await sb.from("rooms").upsert(row, { onConflict: "id", ignoreDuplicates: true });
    if (error) { toast("Could not start chat: " + error.message); return null; }
    rooms.set(id, row);
    return id;
  }

  async function openRoom(id, personId) {
    if (personId && !rooms.has(id)) { id = await ensureDm(personId); if (!id) return; }
    current = id; onlyTagged = false; $("filter-bar").classList.add("hidden");
    const r = rooms.get(id);
    const name = r ? roomName(r) : "Chat";
    $("room-title").textContent = r && r.kind === "dm" && !r.members.includes(me.id) ? r.members.map(nameOf).join(" ↔ ") : name;
    $("room-avatar").textContent = r && r.kind === "dm" ? initials(name) : "👥";
    $("top-sub").textContent = r && r.kind === "dm" ? (people.get(dmOther(r))?.phone || "") : `${roomMembers(r || {}).length} members`;
    const canWrite = !r || r.kind !== "dm" || r.members.includes(me.id);
    $("composer").classList.toggle("hidden", !canWrite);
    $("btn-call").classList.toggle("hidden", !canWrite || !(navigator.mediaDevices && navigator.mediaDevices.getUserMedia) || (inFrame && !inApp));
    show("chat");
    render(true);
    await loadRoom(id);
    render(true);
    if (pendingShare) {
      pendingFile = { file: pendingShare.file, previewUrl: null };
      showFilePreview();
      if (pendingShare.text) text.value = pendingShare.text + " ";
      pendingShare = null; $("share-bar").classList.add("hidden");
      text.focus();
    }
  }
  $("room-back").onclick = () => { current = null; show("home"); renderHome(); };

  // ---------- render messages ----------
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
    if (!m.file_path && !m._localUrl && !m.file_name) return "";
    const isImg = (m.file_type || "").startsWith("image/");
    if (isImg && (m.file_path || m._localUrl)) return `<img class="photo" data-path="${esc(m.file_path || "")}" src="${m._localUrl || ""}" alt="photo">`;
    const icon = /pdf/.test(m.file_type) ? "📕" : /sheet|excel|csv/.test(m.file_type) ? "📗" : /word|document/.test(m.file_type) ? "📘" : "📄";
    return `<a class="file-card" data-path="${esc(m.file_path || "")}" href="#" data-name="${esc(m.file_name)}"><span class="ficon">${icon}</span><span><b>${esc(m.file_name)}</b><small>${fmtSize(m.file_size || 0)} · tap to open</small></span></a>`;
  }
  function render(scroll) {
    if (!current) return;
    const box = $("messages");
    const atBottom = box.scrollHeight - box.scrollTop - box.clientHeight < 120;
    const all = list(current);
    const shown = onlyTagged ? all.filter(isTagged) : all;
    const r = rooms.get(current);
    const group = !r || r.kind !== "dm" || !r.members.includes(me.id);
    let html = "", lastDay = "";
    for (const m of shown) {
      const day = fmtDay(m.created_at);
      if (day !== lastDay) { html += `<div class="day">${day}</div>`; lastDay = day; }
      const mine = m.sender_id === me.id;
      const cls = ["bubble", mine ? "me" : "", !mine && isTagged(m) ? "tagged" : "", m._tmp ? "sending" : "", m._failed ? "failed" : ""].join(" ");
      const status = m._failed ? "not sent, will retry" : m._tmp ? "sending…" : fmtTime(m.created_at);
      html += `<div class="${cls}" data-id="${m.id}">${mine || !group ? "" : `<div class="who">${esc(nameOf(m.sender_id))}</div>`}${fileHtml(m)}${m.body ? `<div>${bodyHtml(m)}</div>` : ""}<div class="meta">${status}</div></div>`;
    }
    box.innerHTML = html || `<p class="empty">${onlyTagged ? "Nobody has tagged you here yet." : "No messages yet. Say hello!"}</p>`;
    loadImages();
    if (scroll || atBottom) box.scrollTop = box.scrollHeight;
    const tagCount = all.filter(m => isTagged(m) && !readSent.has(m.id)).length;
    $("tag-count").textContent = tagCount;
    $("tag-count").classList.toggle("hidden", tagCount === 0);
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
      if (!u) { toast("Could not open file. Check internet."); return; }
      if (window.JMApp) JMApp.openUrl(u); else if (inFrame) parent.postMessage({ type: "jmOpenUrl", url: u }, "*"); else window.open(u, "_blank");
    }
  };
  $("viewer").onclick = () => $("viewer").classList.add("hidden");

  // ---------- read tracking ----------
  let readTimer = null;
  function markRead() {
    clearTimeout(readTimer);
    readTimer = setTimeout(async () => {
      if (document.hidden || !me || !current || !navigator.onLine || $("chat").classList.contains("hidden")) return;
      const r = rooms.get(current);
      if (r && r.kind === "dm" && !r.members.includes(me.id)) return; // owner viewing others' chat: don't mark
      const rows = unreadOf(current).map(m => ({ message_id: m.id, user_id: me.id }));
      if (!rows.length) return;
      const { error } = await sb.from("message_reads").upsert(rows, { onConflict: "message_id,user_id", ignoreDuplicates: true });
      if (!error) {
        rows.forEach(x => readSent.add(x.message_id));
        localStorage.setItem("jm_read", JSON.stringify([...readSent].slice(-5000)));
        $("tag-count").classList.add("hidden");
      }
    }, 800);
  }
  document.addEventListener("visibilitychange", () => { if (!document.hidden) { markRead(); catchUp(); } });

  // ---------- offline cache + outbox ----------
  function saveCache() {
    try {
      const m = {}; for (const [k, v] of msgs) m[k] = v.filter(x => !x._tmp).slice(-100);
      localStorage.setItem("jm_cache", JSON.stringify({ me, people: [...people.values()], rooms: [...rooms.values()], msgs: m }));
    } catch { /* storage full */ }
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
      const { error } = await sb.from("messages").insert(box[0].row);
      if (error) break;
      box.shift(); setOutbox(box);
    }
    flushing = false;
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
    const members = roomMembers(rooms.get(current) || {});
    const cands = members.map(id => people.get(id)).filter(p => p && p.id !== me.id && p.name.toLowerCase().includes(q)).slice(0, 8);
    if (!cands.length) { box.classList.add("hidden"); return; }
    box.innerHTML = cands.map((p, i) => `<button type="button" class="${i ? "" : "sel"}" data-id="${p.id}"><b>${esc(p.name)}</b> <small>${esc(p.phone)}</small></button>`).join("");
    box.classList.remove("hidden");
    box.onclick = e => {
      const b = e.target.closest("button"); if (!b) return;
      const p = people.get(b.dataset.id);
      const startAt = upto.length - m[1].length - 1;
      text.value = text.value.slice(0, startAt) + "@" + p.name + " " + text.value.slice(text.selectionStart);
      const pos = startAt + p.name.length + 2;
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
    showFilePreview();
  };
  function showFilePreview() {
    const pv = $("file-preview"), file = pendingFile.file;
    pv.innerHTML = `${pendingFile.previewUrl ? `<img src="${pendingFile.previewUrl}">` : "📄"}<span>${esc(file.name)} · ${fmtSize(file.size)}</span><button type="button" title="Remove">✕</button>`;
    pv.classList.remove("hidden");
    pv.querySelector("button").onclick = clearFile;
  }
  function clearFile() { pendingFile = null; $("file-preview").classList.add("hidden"); }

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
    const room = current;
    const body = text.value.trim();
    if (!room || (!body && !pendingFile)) return;
    const mentions = roomMembers(rooms.get(room) || {}).map(id => people.get(id)).filter(p => p && body.includes("@" + p.name)).map(p => p.id);
    const key = Date.now() + "-" + Math.random().toString(36).slice(2);
    const f = pendingFile;
    const tmp = { id: "tmp" + key, _tmp: true, _key: key, room, sender_id: me.id, body, mentions, created_at: new Date().toISOString(),
      file_name: f?.file.name || null, file_type: f?.file.type || null, file_size: f?.file.size || null, _localUrl: f?.previewUrl };
    list(room).push(tmp);
    text.value = ""; text.style.height = "auto"; clearFile(); $("mention-box").classList.add("hidden");
    render(true);

    const row = { room, sender_id: me.id, body, mentions };
    if (f) {
      if (!navigator.onLine) { tmp._failed = true; render(); toast("Files need internet. Try again when online."); return; }
      const safe = f.file.name.replace(/[^\w.\-]+/g, "_").slice(-80);
      const path = `${me.id}/${key}-${safe}`;
      const { error } = await sb.storage.from(BUCKET).upload(path, f.file, { contentType: f.file.type || "application/octet-stream" });
      if (error) { tmp._failed = true; render(); toast("Upload failed: " + error.message); return; }
      Object.assign(row, { file_path: path, file_name: f.file.name, file_type: f.file.type || "application/octet-stream", file_size: f.file.size });
      tmp.file_path = path;
    }
    if (!navigator.onLine) { tmp._failed = true; setOutbox([...outbox(), { key, row }]); render(); return; }
    const { error } = await sb.from("messages").insert(row);
    if (error) { tmp._failed = true; setOutbox([...outbox(), { key, row }]); render(); toast("Not sent: " + error.message); }
  };

  // ---------- tagged filter ----------
  $("btn-tagged").onclick = () => { onlyTagged = !onlyTagged; $("filter-bar").classList.toggle("hidden", !onlyTagged); render(true); };
  $("filter-clear").onclick = () => { onlyTagged = false; $("filter-bar").classList.add("hidden"); render(true); };
  // ---------- calls ----------
  $("btn-call").onclick = e => {
    e.stopPropagation();
    let m = $("call-menu");
    if (!m) {
      m = document.createElement("div"); m.id = "call-menu"; m.className = "menu";
      m.innerHTML = '<button type="button" data-v="0">📞 Voice call</button><button type="button" data-v="1">📹 Video call</button>';
      document.body.appendChild(m);
      m.onclick = ev => { const b = ev.target.closest("button"); if (!b) return; m.classList.add("hidden"); window.JMCalls && JMCalls.start(current, b.dataset.v === "1"); };
    }
    m.classList.toggle("hidden");
  };
  function coreApi() {
    return {
      sb, me: () => me, nameOf, toast,
      membersOf: id => roomMembers(rooms.get(id) || {}),
      roomTitle: id => { const r = rooms.get(id); return r ? roomName(r) : "Call"; },
      isGroup: id => { const r = rooms.get(id); return !r || r.kind !== "dm"; },
      postSystem: (room, body) => sb.from("messages").insert({ room, sender_id: me.id, body, mentions: [] }).then(() => {}),
      notifyCall: p => {
        if (!document.hidden || !("Notification" in window) || Notification.permission !== "granted") return;
        try { new Notification((p.video ? "📹 " : "📞 ") + nameOf(p.from) + " call kar rahe hain", { icon: "icons/icon-192.png", requireInteraction: true }); } catch { }
      }
    };
  }

  // ---------- menus ----------
  $("btn-menu").onclick = e => { e.stopPropagation(); $("menu").classList.toggle("hidden"); };
  $("home-menu-btn").onclick = e => { e.stopPropagation(); $("home-menu").classList.toggle("hidden"); };
  document.addEventListener("click", e => { if (!e.target.closest(".menu")) { $("menu").classList.add("hidden"); $("home-menu").classList.add("hidden"); const cm = $("call-menu"); if (cm) cm.classList.add("hidden"); } });

  let staffBack = "home";
  const openStaff = from => { staffBack = from; show("staff"); renderStaff(); };
  $("btn-staff").onclick = () => openStaff("chat");
  $("btn-staff2").onclick = () => openStaff("home");
  $("staff-back").onclick = () => { show(staffBack); staffBack === "chat" ? render(true) : renderHome(); };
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

  // ---------- new group (owner) ----------
  $("btn-newgroup").onclick = () => {
    $("ng-name").value = "";
    $("ng-members").innerHTML = [...people.values()].filter(p => p.approved && p.id !== me.id)
      .map(p => `<label class="ng-row"><input type="checkbox" value="${p.id}"> <span><b>${esc(p.name)}</b> <small>${esc(p.phone)}</small></span></label>`).join("") || "<p class='muted'>Approve staff first.</p>";
    show("newgroup");
  };
  $("ng-back").onclick = () => { show("home"); renderHome(); };
  $("ng-create").onclick = async () => {
    const name = $("ng-name").value.trim();
    const members = [...document.querySelectorAll("#ng-members input:checked")].map(i => i.value);
    if (name.length < 2) { toast("Enter a group name."); return; }
    if (!members.length) { toast("Choose at least one member."); return; }
    const id = "g:" + Date.now().toString(36);
    const { error } = await sb.from("rooms").insert({ id, name, kind: "group", members: [me.id, ...members], created_by: me.id });
    if (error) { toast(error.message); return; }
    await loadRooms();
    openRoom(id);
  };

  // ---------- install ----------
  let installEvt = null;
  addEventListener("beforeinstallprompt", e => { e.preventDefault(); installEvt = e; $("install-now").classList.remove("hidden"); });
  $("btn-install").onclick = $("btn-install2").onclick = () => show("install");
  $("install-back").onclick = () => { show("home"); renderHome(); };
  $("install-now").onclick = async () => { if (installEvt) { installEvt.prompt(); installEvt = null; $("install-now").classList.add("hidden"); } };
  if (inFrame || inApp) { $("btn-install").classList.add("hidden"); $("btn-install2").classList.add("hidden"); }

  // ---------- notifications ----------
  function askNotifyOnce() {
    const hide = !("Notification" in window) || Notification.permission === "granted" || inFrame;
    $("btn-notify").classList.toggle("hidden", hide); $("btn-notify2").classList.toggle("hidden", hide);
  }
  $("btn-notify").onclick = $("btn-notify2").onclick = async () => {
    if (!("Notification" in window)) { toast("Install the app first (menu > Install app)."); return; }
    const r = await Notification.requestPermission();
    toast(r === "granted" ? "Notifications on" : "Notifications blocked. Allow them in phone settings.");
    askNotifyOnce();
  };
  async function notify(m) {
    if (inFrame) parent.postMessage({ type: "jmUnread", count: [...msgs.keys()].reduce((n, id) => n + unreadOf(id).length, 0) }, "*");
    if (!document.hidden || !("Notification" in window) || Notification.permission !== "granted") return;
    const r = rooms.get(m.room);
    const where = r && r.kind !== "dm" ? ` · ${r.name}` : "";
    const title = isTagged(m) ? `${nameOf(m.sender_id)} tagged you${where}` : nameOf(m.sender_id) + where;
    const body = m.body || (m.file_name ? "📎 " + m.file_name : "");
    try {
      const reg = await navigator.serviceWorker?.getRegistration();
      if (reg) reg.showNotification(title, { body, icon: "icons/icon-192.png", tag: "jm-" + m.id, renotify: true, requireInteraction: isTagged(m) });
      else new Notification(title, { body, icon: "icons/icon-192.png" });
    } catch { /* ignore */ }
  }

  // ---------- share from SEAT WORK ----------
  // SEAT WORK sends {type:'jmShare', name, base64, mime, text} with postMessage.
  function handleShare(d) {
    if (!d || d.type !== "jmShare" || !d.base64) return;
    try {
      const bin = atob(d.base64), arr = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
      const file = new File([arr], d.name || "file.pdf", { type: d.mime || "application/pdf" });
      pendingShare = { file, text: d.text || "" };
      $("share-text").textContent = `📎 ${file.name}: kis chat mein bhejna hai? Neeche chuno.`;
      $("share-bar").classList.remove("hidden");
      if (me && me.approved) { current = null; show("home"); renderHome(); }
    } catch (err) { toast("Could not read file from SEAT WORK"); }
  }
  addEventListener("message", e => {
    const okOrigin = /(^https:\/\/[\w.-]+\.googleusercontent\.com$)|(^https:\/\/script\.google\.com$)/.test(e.origin) || e.origin === location.origin;
    if (okOrigin) handleShare(e.data);
  });
  // Inside the SEAT WORK Android app (window.JMApp).
  window.jmCheckShare = () => {
    if (!window.JMApp || !me || !me.approved) return;
    try { const s = JMApp.takeShare(); if (s) handleShare(JSON.parse(s)); } catch (err) { /* ignore */ }
  };
  window.jmBack = () => {
    if (!$("chat").classList.contains("hidden") || !$("staff").classList.contains("hidden") || !$("newgroup").classList.contains("hidden") || !$("install").classList.contains("hidden")) {
      current = null; show("home"); renderHome(); return true;
    }
    return false;
  };
  $("share-cancel").onclick = () => { pendingShare = null; $("share-bar").classList.add("hidden"); };

  // ---------- boot ----------
  if ("serviceWorker" in navigator && !inFrame) navigator.serviceWorker.register("sw.js").catch(() => {});
  if (!navigator.onLine) $("offline-bar").classList.remove("hidden");
  setMode("login");
  sb.auth.onAuthStateChange(evt => { if (evt === "SIGNED_OUT" && !localStorage.getItem(OPEN_KEY)) showAuth(); });
  afterLogin();
})();
