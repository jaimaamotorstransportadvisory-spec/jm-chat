/* JM Chat calls: voice and video, one-to-one or small groups (mesh, up to about 6 people).
   Signaling uses Supabase Realtime broadcast; media goes phone-to-phone (WebRTC). */
(() => {
  "use strict";
  const ICE = [{ urls: ["stun:stun.l.google.com:19302", "stun:stun1.l.google.com:19302"] }];
  const MAX = 6;
  let C = null;            // core API from app.js
  let inbox = null;        // my invite channel
  let call = null;         // active call state
  let ringing = null;      // incoming invite waiting for answer
  let ringTimer = null, ringAudio = null;
  const $ = id => document.getElementById(id);
  const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

  function ui() {
    if ($("call-ui")) return;
    const d = document.createElement("div");
    d.innerHTML = `
    <div id="ring-ui" class="call-overlay hidden">
      <div class="ring-box"><div class="ring-icon">📞</div><b id="ring-name"></b><small id="ring-kind"></small>
        <div class="call-btns"><button id="ring-no" class="cbtn red" type="button">✕</button><button id="ring-yes" class="cbtn green" type="button">✓</button></div></div>
    </div>
    <div id="call-ui" class="call-overlay hidden">
      <div class="call-top"><b id="call-title"></b><small id="call-status"></small></div>
      <div id="call-grid" class="call-grid"></div>
      <div class="call-btns">
        <button id="call-mic" class="cbtn" type="button" title="Mute">🎤</button>
        <button id="call-cam" class="cbtn" type="button" title="Camera">📷</button>
        <button id="call-flip" class="cbtn" type="button" title="Switch camera">🔄</button>
        <button id="call-end" class="cbtn red" type="button" title="End">✕</button>
      </div>
    </div>`;
    document.body.append(...d.children);
    $("ring-yes").onclick = accept;
    $("ring-no").onclick = decline;
    $("call-end").onclick = () => hangup(true);
    $("call-mic").onclick = () => toggle("audio");
    $("call-cam").onclick = () => toggle("video");
    $("call-flip").onclick = flip;
  }

  function init(core) {
    C = core; ui();
    if (inbox) C.sb.removeChannel(inbox);
    inbox = C.sb.channel("inbox:" + C.me().id, { config: { broadcast: { self: false } } })
      .on("broadcast", { event: "invite" }, ({ payload }) => onInvite(payload))
      .on("broadcast", { event: "cancel" }, ({ payload }) => { if (ringing && ringing.callId === payload.callId) stopRing(true); })
      .subscribe();
  }

  // ---------- starting ----------
  async function start(roomId, video) {
    if (call) { C.toast("Ek call pehle se chal rahi hai."); return; }
    const me = C.me();
    const targets = C.membersOf(roomId).filter(id => id !== me.id);
    if (!targets.length) { C.toast("Is chat mein aur koi nahi hai."); return; }
    if (targets.length + 1 > MAX) { C.toast(`Group call mein ${MAX} log tak hi ho sakte hain.`); return; }
    const callId = Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
    if (!await join(callId, roomId, video, true)) return;
    const payload = { callId, room: roomId, from: me.id, video, roomName: C.roomTitle(roomId) };
    for (const id of targets) {
      const ch = C.sb.channel("inbox:" + id);
      ch.subscribe(st => { if (st === "SUBSCRIBED") { ch.send({ type: "broadcast", event: "invite", payload }); setTimeout(() => C.sb.removeChannel(ch), 3000); } });
    }
    call.invited = targets;
    C.postSystem(roomId, video ? "📹 Video call shuru ki" : "📞 Voice call shuru ki");
    setTimeout(() => { if (call && call.callId === callId && call.peers.size === 0) { C.toast("Kisi ne call nahi uthayi."); hangup(true); } }, 45000);
  }

  // ---------- incoming ----------
  function onInvite(p) {
    if (call || ringing) return; // busy
    ringing = p;
    $("ring-name").textContent = C.nameOf(p.from);
    $("ring-kind").textContent = (p.video ? "Video call" : "Voice call") + (p.roomName && C.isGroup(p.room) ? " · " + p.roomName : "");
    $("ring-ui").classList.remove("hidden");
    playRing();
    ringTimer = setTimeout(() => stopRing(true), 40000);
    C.notifyCall(p);
  }
  function playRing() {
    try {
      const ctx = new (window.AudioContext || window.webkitAudioContext)();
      ringAudio = { ctx, iv: setInterval(() => {
        const o = ctx.createOscillator(), g = ctx.createGain();
        o.frequency.value = 740; o.connect(g); g.connect(ctx.destination);
        g.gain.setValueAtTime(0.25, ctx.currentTime); g.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.8);
        o.start(); o.stop(ctx.currentTime + 0.8);
      }, 1500) };
    } catch { /* no audio */ }
    try { navigator.vibrate && navigator.vibrate([400, 200, 400, 200, 400]); } catch { }
  }
  function stopRing(missed) {
    clearTimeout(ringTimer);
    if (ringAudio) { clearInterval(ringAudio.iv); try { ringAudio.ctx.close(); } catch { } ringAudio = null; }
    $("ring-ui").classList.add("hidden");
    if (missed && ringing) C.toast("Missed call: " + C.nameOf(ringing.from));
    ringing = null;
  }
  async function accept() {
    const p = ringing; stopRing(false);
    if (!p) return;
    await join(p.callId, p.room, p.video, false);
  }
  function decline() {
    const p = ringing; stopRing(false);
    if (!p) return;
    const ch = C.sb.channel("rtc:" + p.callId);
    ch.subscribe(st => { if (st === "SUBSCRIBED") { ch.send({ type: "broadcast", event: "decline", payload: { from: C.me().id } }); setTimeout(() => C.sb.removeChannel(ch), 2000); } });
  }

  // ---------- the call ----------
  async function join(callId, roomId, video, isCaller) {
    let stream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true }, video: video ? { facingMode: "user", width: { ideal: 640 }, height: { ideal: 480 } } : false });
    } catch (e) {
      C.toast("Mic/camera ki permission nahi mili. Phone settings mein allow karo.");
      return false;
    }
    call = { callId, roomId, video, stream, peers: new Map(), started: Date.now(), facing: "user", isCaller };
    $("call-title").textContent = C.roomTitle(roomId);
    $("call-status").textContent = isCaller ? "Ring ho raha hai…" : "Jud raha hai…";
    $("call-cam").classList.toggle("hidden", !video);
    $("call-flip").classList.toggle("hidden", !video);
    $("call-ui").classList.remove("hidden");
    tile("me", "Aap", stream, true);

    const me = C.me().id;
    const ch = C.sb.channel("rtc:" + callId, { config: { broadcast: { self: false } } });
    call.ch = ch;
    // Pairing: whoever has the smaller id makes the offer, so two phones never both offer.
    ch.on("broadcast", { event: "hello" }, ({ payload }) => {
        if (payload.from === me || !call) return;
        send("here", { to: payload.from });
        if (me < payload.from) makePeer(payload.from, true);
      })
      .on("broadcast", { event: "here" }, ({ payload }) => {
        if (payload.to !== me || !call) return;
        if (me < payload.from) makePeer(payload.from, true);
      })
      .on("broadcast", { event: "offer" }, async ({ payload }) => {
        if (payload.to !== me) return;
        const pc = makePeer(payload.from, false);
        await pc.setRemoteDescription(payload.sdp);
        const ans = await pc.createAnswer(); await pc.setLocalDescription(ans);
        send("answer", { to: payload.from, sdp: pc.localDescription });
        flushIce(payload.from);
      })
      .on("broadcast", { event: "answer" }, async ({ payload }) => {
        if (payload.to !== me) return;
        const p = call && call.peers.get(payload.from); if (!p) return;
        await p.pc.setRemoteDescription(payload.sdp); flushIce(payload.from);
      })
      .on("broadcast", { event: "ice" }, async ({ payload }) => {
        if (payload.to !== me || !call) return;
        const p = call.peers.get(payload.from);
        if (!p || !p.pc.remoteDescription) { (call.iceQ ||= {})[payload.from] = [...((call.iceQ || {})[payload.from] || []), payload.cand]; return; }
        try { await p.pc.addIceCandidate(payload.cand); } catch { }
      })
      .on("broadcast", { event: "bye" }, ({ payload }) => dropPeer(payload.from))
      .on("broadcast", { event: "decline" }, ({ payload }) => { C.toast(C.nameOf(payload.from) + " ne call kaat di"); if (call && call.peers.size === 0 && (call.invited || []).length <= 1) hangup(true); })
      .subscribe(st => { if (st === "SUBSCRIBED") send("hello", {}); });
    return true;
  }
  function send(event, payload) { if (call && call.ch) call.ch.send({ type: "broadcast", event, payload: { ...payload, from: C.me().id } }); }
  async function flushIce(peer) {
    const q = call && call.iceQ && call.iceQ[peer]; if (!q) return;
    const p = call.peers.get(peer);
    for (const c of q) { try { await p.pc.addIceCandidate(c); } catch { } }
    delete call.iceQ[peer];
  }

  function makePeer(id, offerer) {
    if (call.peers.has(id)) return call.peers.get(id).pc;
    const pc = new RTCPeerConnection({ iceServers: ICE });
    call.stream.getTracks().forEach(t => pc.addTrack(t, call.stream));
    pc.onicecandidate = e => { if (e.candidate) send("ice", { to: id, cand: e.candidate }); };
    pc.ontrack = e => tile(id, C.nameOf(id), e.streams[0], false);
    pc.onconnectionstatechange = () => {
      if (pc.connectionState === "connected") status();
      if (pc.connectionState === "failed") { C.toast("Connection nahi bana (" + C.nameOf(id) + "). Network badal ke try karo."); dropPeer(id); }
    };
    call.peers.set(id, { pc });
    if (offerer) (async () => { const o = await pc.createOffer(); await pc.setLocalDescription(o); send("offer", { to: id, sdp: pc.localDescription }); })();
    status();
    return pc;
  }
  function dropPeer(id) {
    if (!call) return;
    const p = call.peers.get(id);
    if (p) { try { p.pc.close(); } catch { } call.peers.delete(id); }
    const t = document.querySelector(`#call-grid [data-id="${id}"]`); if (t) t.remove();
    status();
    if (call.peers.size === 0 && Date.now() - call.started > 3000 && !call.isCaller) hangup(false);
    else if (call.peers.size === 0 && call.isCaller && call.everConnected) hangup(false);
  }
  function status() {
    if (!call) return;
    const n = [...call.peers.values()].filter(p => p.pc.connectionState === "connected").length;
    if (n) call.everConnected = true;
    clearInterval(call.tick);
    if (n) call.tick = setInterval(() => {
      const s = Math.floor((Date.now() - (call.connAt ||= Date.now())) / 1000);
      $("call-status").textContent = `${n + 1} log · ${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
    }, 1000);
    else $("call-status").textContent = call.peers.size ? "Jud raha hai…" : (call.isCaller ? "Ring ho raha hai…" : "Intezaar…");
  }
  function tile(id, name, stream, mine) {
    let t = document.querySelector(`#call-grid [data-id="${id}"]`);
    if (!t) {
      t = document.createElement("div"); t.className = "tile"; t.dataset.id = id;
      t.innerHTML = `<video autoplay playsinline ${mine ? "muted" : ""}></video><div class="tile-name">${esc(name)}</div><div class="tile-avatar">${esc((name || "?").slice(0, 1))}</div>`;
      $("call-grid").appendChild(t);
    }
    const v = t.querySelector("video");
    v.srcObject = stream;
    const hasVideo = stream.getVideoTracks().length > 0;
    t.classList.toggle("audio-only", !hasVideo);
    v.play().catch(() => { });
    $("call-grid").dataset.n = $("call-grid").children.length;
  }
  function toggle(kind) {
    if (!call) return;
    const tr = kind === "audio" ? call.stream.getAudioTracks() : call.stream.getVideoTracks();
    tr.forEach(t => t.enabled = !t.enabled);
    const on = tr[0] && tr[0].enabled;
    $(kind === "audio" ? "call-mic" : "call-cam").classList.toggle("off", !on);
  }
  async function flip() {
    if (!call || !call.video) return;
    call.facing = call.facing === "user" ? "environment" : "user";
    try {
      const s = await navigator.mediaDevices.getUserMedia({ video: { facingMode: call.facing } });
      const nt = s.getVideoTracks()[0];
      const old = call.stream.getVideoTracks()[0];
      for (const { pc } of call.peers.values()) { const snd = pc.getSenders().find(x => x.track && x.track.kind === "video"); if (snd) snd.replaceTrack(nt); }
      call.stream.removeTrack(old); old.stop(); call.stream.addTrack(nt);
      tile("me", "Aap", call.stream, true);
    } catch { C.toast("Camera badal nahi paya."); }
  }
  function hangup(notify) {
    if (!call) return;
    const c = call; call = null;
    if (notify) try { c.ch.send({ type: "broadcast", event: "bye", payload: { from: C.me().id } }); } catch { }
    if (c.isCaller && (c.invited || []).length && !c.everConnected) {
      for (const id of c.invited) { const ch = C.sb.channel("inbox:" + id); ch.subscribe(st => { if (st === "SUBSCRIBED") { ch.send({ type: "broadcast", event: "cancel", payload: { callId: c.callId } }); setTimeout(() => C.sb.removeChannel(ch), 2000); } }); }
    }
    for (const { pc } of c.peers.values()) try { pc.close(); } catch { }
    c.stream.getTracks().forEach(t => t.stop());
    clearInterval(c.tick);
    setTimeout(() => { try { C.sb.removeChannel(c.ch); } catch { } }, 500);
    $("call-grid").innerHTML = "";
    $("call-ui").classList.add("hidden");
    if (c.everConnected && c.connAt) {
      const s = Math.floor((Date.now() - c.connAt) / 1000);
      if (c.isCaller) C.postSystem(c.roomId, `📞 Call khatam · ${Math.floor(s / 60)} min ${s % 60} sec`);
    } else if (c.isCaller) C.postSystem(c.roomId, "📞 Call nahi uthi");
  }

  window.JMCalls = { init, start, busy: () => !!call };
})();
