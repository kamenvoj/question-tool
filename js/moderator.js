import {
  onAuthStateChanged, signInWithEmailAndPassword, signOut
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";
import {
  ref, onValue, off, update, set, push, get, serverTimestamp
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-database.js";
import {
  auth, db, el, timeAgo, clockTime, eventWithDefaults, sortedTargets, sortedRooms, roomBlocks,
  targetName, voteCount, studentUrl, qrSvg, qrDataUrl, toast, store, natural, GENERAL, NO_ROOM
} from "./common.js";
import { DEFAULT_EVENT, DEFAULT_ROOMS } from "./firebase-config.js";

const $ = (id) => document.getElementById(id);

const state = {
  event: eventWithDefaults(null),
  rooms: {},
  room: store.get("bt_mod_room", ""),
  targets: {},
  questions: {},
  votes: {},
  hidden: {},
  queue: {},
  projections: {},
  filter: { block: "@active", target: "*", status: "open", sort: "votes", search: "", ...store.get("bt_mod_filter", {}) },
  subs: []
};

/* =========================================================
   Sály – pomocné funkce
   ========================================================= */
const hasRooms = () => Object.keys(state.rooms).length > 0;
const curRoom = () => (hasRooms() && state.rooms[state.room] ? state.room : "");
const roomName = (id) => (id ? (state.rooms[id]?.name || id) : "");
const activeBlockOf = (id) => (id ? (state.rooms[id]?.activeBlock ?? "").toString() : "");
const projKey = () => curRoom() || NO_ROOM;
const projection = () => {
  const p = state.projections?.[projKey()];
  return p && typeof p === "object" ? p : { mode: "idle" };
};
const inRoom = (q) => !curRoom() || (q.room || "") === curRoom();

/* =========================================================
   Přihlášení
   ========================================================= */
$("login-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  $("login-err").hidden = true;
  try {
    await signInWithEmailAndPassword(auth, $("login-email").value.trim(), $("login-pass").value);
  } catch (err) {
    console.error(err);
    showLoginError("Přihlášení se nepovedlo. Zkontrolujte e-mail a heslo.");
  }
});

$("logout").addEventListener("click", () => signOut(auth));

function showLoginError(msg) {
  $("login-err").textContent = msg;
  $("login-err").hidden = false;
}

function showLogin() {
  unsubscribeAll();
  $("app").hidden = true;
  $("login").hidden = false;
}

onAuthStateChanged(auth, async (user) => {
  if (!user || user.isAnonymous) { showLogin(); return; }
  // Ověření oprávnění: číst skryté otázky smí jen moderátor.
  try {
    await get(ref(db, "hidden"));
  } catch {
    showLoginError("Tento účet nemá oprávnění moderátora.");
    await signOut(auth);
    return;
  }
  $("login").hidden = true;
  $("app").hidden = false;
  await ensureEventConfig();
  subscribeAll();
});

async function ensureEventConfig() {
  try {
    const snap = await get(ref(db, "config/event"));
    if (!snap.exists()) await set(ref(db, "config/event"), DEFAULT_EVENT);
  } catch (err) { console.error(err); }
}

function sub(path, fn) {
  const r = ref(db, path);
  onValue(r, (s) => fn(s.val()), (err) => { console.error(path, err); toast(`Chyba načítání (${path})`, "error"); });
  state.subs.push(r);
}

function unsubscribeAll() {
  state.subs.forEach((r) => off(r));
  state.subs = [];
}

function subscribeAll() {
  unsubscribeAll();
  sub("config/event", (v) => { state.event = eventWithDefaults(v); renderEvent(); });
  sub("config/rooms", (v) => { state.rooms = v || {}; renderRoomsEverywhere(); });
  sub("config/targets", (v) => { state.targets = v || {}; renderRoomBar(); renderPeople(); renderAll(); });
  sub("questions", (v) => { state.questions = v || {}; renderAll(); });
  sub("votes", (v) => { state.votes = v || {}; renderAll(); });
  sub("hidden", (v) => { state.hidden = v || {}; renderHidden(); renderAll(); });
  sub("queue", (v) => { state.queue = v || {}; renderAll(); });
  sub("projection", (v) => { state.projections = v || {}; renderAll(); });
}

function renderRoomsEverywhere() {
  renderRoomBar();
  renderAll();
  renderPeople();
  renderRoomsSettings();
  renderQrCards();
}

/* =========================================================
   Záložky
   ========================================================= */
document.querySelectorAll(".tab").forEach((t) => t.addEventListener("click", () => {
  document.querySelectorAll(".tab").forEach((x) => x.classList.toggle("on", x === t));
  $("tab-questions").hidden = t.dataset.tab !== "questions";
  $("tab-people").hidden = t.dataset.tab !== "people";
  $("tab-settings").hidden = t.dataset.tab !== "settings";
}));

/* =========================================================
   Lišta sálů a aktivní blok
   ========================================================= */
function selectRoom(id) {
  state.room = id;
  store.set("bt_mod_room", id);
  renderRoomsEverywhere();
}

function renderRoomBar() {
  const rooms = sortedRooms(state.rooms);
  $("roombar").hidden = rooms.length === 0;
  const cur = curRoom();
  $("room-switch").replaceChildren(
    ...rooms.map((r) => {
      const n = Object.values(state.questions).filter((q) => q.room === r.id && !q.asked).length;
      return el("button", {
        class: `rs${r.id === cur ? " on" : ""}`, type: "button", onclick: () => selectRoom(r.id)
      }, r.name, n ? el("span", { class: "rs-count", text: n }) : null);
    }),
    rooms.length > 1 ? el("button", { class: `rs all${cur ? "" : " on"}`, type: "button", onclick: () => selectRoom(""), text: "Všechny sály" }) : null
  );

  // aktivní blok
  const wrap = $("active-block-wrap");
  wrap.hidden = !cur;
  if (cur) {
    const ab = activeBlockOf(cur);
    const blocks = roomBlocks(state.targets, cur);
    if (ab && !blocks.includes(ab)) blocks.push(ab);
    const counts = {};
    sortedTargets(state.targets).forEach((t) => { if (t.room === cur && t.block) counts[t.block] = (counts[t.block] || 0) + 1; });
    const sel = $("active-block");
    sel.replaceChildren(
      el("option", { value: "", text: "Všechny bloky (bez omezení)" }),
      ...blocks.sort(natural).map((b) => el("option", { value: b, text: `${b} (${counts[b] || 0} prezentujících)` }))
    );
    sel.value = ab;
    wrap.classList.toggle("set", !!ab);
  }
  $("open-proj").href = cur ? `projekce.html?sal=${encodeURIComponent(cur)}` : "projekce.html";
}

$("active-block").addEventListener("change", (e) => {
  const cur = curRoom();
  if (!cur) return;
  const v = e.target.value;
  run(set(ref(db, `config/rooms/${cur}/activeBlock`), v || null), v ? `Aktivní blok v sále ${roomName(cur)}: ${v}` : `${roomName(cur)}: všechny bloky`);
  if (state.filter.block !== "@active") { state.filter.block = "@active"; saveFilter(); }
});

/* =========================================================
   Operace s daty
   ========================================================= */
async function run(promise, okMsg) {
  try { await promise; if (okMsg) toast(okMsg); }
  catch (err) { console.error(err); toast("Operace se nepovedla.", "error"); }
}

function queueList() {
  return Object.entries(state.queue)
    .filter(([id]) => state.questions[id] && inRoom(state.questions[id]))
    .map(([id, v]) => ({ id, order: v.order ?? 0 }))
    .sort((a, b) => a.order - b.order)
    .map((x) => x.id);
}

function addToQueue(qid) {
  const max = Math.max(0, ...Object.values(state.queue).map((v) => v.order ?? 0));
  run(set(ref(db, `queue/${qid}`), { order: max + 1 }));
}

function removeFromQueue(qid) {
  run(set(ref(db, `queue/${qid}`), null));
}

function writeQueueOrder(ids) {
  const upd = {};
  ids.forEach((id, i) => { upd[`queue/${id}/order`] = i + 1; });
  run(update(ref(db), upd));
}

function moveInQueue(qid, delta) {
  const ids = queueList();
  const i = ids.indexOf(qid);
  const j = i + delta;
  if (i < 0 || j < 0 || j >= ids.length) return;
  [ids[i], ids[j]] = [ids[j], ids[i]];
  writeQueueOrder(ids);
}

function setAsked(qid, asked) {
  run(update(ref(db, `questions/${qid}`), asked
    ? { asked: true, askedAt: serverTimestamp() }
    : { asked: null, askedAt: null }));
}

function project(mode, current = null) {
  return run(set(ref(db, `projection/${projKey()}`), { mode, current, updatedAt: serverTimestamp() }));
}

/** Pokud je otázka na některém plátně, vrátí plátno na úvod. */
function clearProjectionOf(qid, upd) {
  Object.entries(state.projections || {}).forEach(([key, p]) => {
    if (p && typeof p === "object" && p.current === qid) upd[`projection/${key}`] = { mode: "idle", current: null };
  });
}

function hideQuestion(qid) {
  const q = state.questions[qid];
  if (!q) return;
  const upd = {
    [`hidden/${qid}`]: q,
    [`questions/${qid}`]: null,
    [`queue/${qid}`]: null
  };
  clearProjectionOf(qid, upd);
  run(update(ref(db), upd), "Otázka skryta. Najdete ji ve filtru „Skryté“.");
}

function restoreQuestion(qid) {
  const q = state.hidden[qid];
  if (!q) return;
  run(update(ref(db), { [`questions/${qid}`]: q, [`hidden/${qid}`]: null }), "Otázka je znovu viditelná.");
}

function deleteQuestion(qid) {
  const q = state.questions[qid] || state.hidden[qid];
  const preview = q?.text ? `\n\n„${q.text.slice(0, 120)}${q.text.length > 120 ? "…" : ""}“` : "";
  if (!confirm(`Opravdu otázku natrvalo smazat?${preview}`)) return;
  const upd = {
    [`questions/${qid}`]: null,
    [`hidden/${qid}`]: null,
    [`votes/${qid}`]: null,
    [`authors/${qid}`]: null,
    [`queue/${qid}`]: null
  };
  clearProjectionOf(qid, upd);
  run(update(ref(db), upd), "Otázka smazána.");
}

/* ---------- ovládání projekce ---------- */
$("proj-idle").addEventListener("click", () => project("idle"));
$("proj-queue").addEventListener("click", () => project("queue"));
$("proj-blank").addEventListener("click", () => project("blank"));

$("proj-next").addEventListener("click", async () => {
  const cur = projection().current;
  const ids = queueList();
  if (cur && state.questions[cur] && !state.questions[cur].asked) {
    await run(update(ref(db, `questions/${cur}`), { asked: true, askedAt: serverTimestamp() }));
  }
  const i = ids.indexOf(cur);
  const after = ids.slice(i + 1).find((id) => !state.questions[id]?.asked && id !== cur);
  const any = ids.find((id) => !state.questions[id]?.asked && id !== cur);
  const next = after || any;
  if (next) project("question", next);
  else { project("idle"); toast("Ve frontě už nejsou žádné nepoložené otázky."); }
});

$("proj-prev").addEventListener("click", () => {
  const ids = queueList();
  const i = ids.indexOf(projection().current);
  if (i > 0) project("question", ids[i - 1]);
  else toast("Tohle je první otázka ve frontě.");
});

$("queue-clean").addEventListener("click", () => {
  const upd = {};
  queueList().forEach((id) => { if (state.questions[id]?.asked) upd[`queue/${id}`] = null; });
  if (!Object.keys(upd).length) { toast("Ve frontě nejsou žádné položené otázky."); return; }
  run(update(ref(db), upd));
});

/* =========================================================
   Filtry
   ========================================================= */
function saveFilter() { store.set("bt_mod_filter", state.filter); renderAll(); }
$("f-status").value = state.filter.status;
$("f-sort").value = state.filter.sort;
$("f-search").value = state.filter.search || "";
$("f-block").addEventListener("change", (e) => { state.filter.block = e.target.value; saveFilter(); });
$("f-target").addEventListener("change", (e) => { state.filter.target = e.target.value; saveFilter(); });
$("f-status").addEventListener("change", (e) => { state.filter.status = e.target.value; saveFilter(); });
$("f-sort").addEventListener("change", (e) => { state.filter.sort = e.target.value; saveFilter(); });
$("f-search").addEventListener("input", (e) => { state.filter.search = e.target.value; saveFilter(); });

/* =========================================================
   Vykreslení – otázky a fronta
   ========================================================= */
function targetPill(q) {
  const general = (q.target || GENERAL) === GENERAL;
  return el("span", { class: `tpill${general ? " general" : ""}`, text: general ? "Všem" : targetName(state.targets, q.target) });
}

function placeBadges(q) {
  return [
    !curRoom() && q.room ? el("span", { class: "badge room", text: roomName(q.room) }) : null,
    q.block ? el("span", { class: "badge block", text: q.block }) : null
  ];
}

function questionItem(qid, q, inQueuePos) {
  const votes = voteCount(state.votes, qid);
  const isNew = q.createdAt && Date.now() - q.createdAt < 3 * 60 * 1000;
  const p = projection();
  const onScreen = p.mode === "question" && p.current === qid;
  return el("li", { class: `qi${q.asked ? " asked" : ""}${onScreen ? " onscreen" : ""}` },
    el("div", { class: "qi-meta" },
      targetPill(q),
      ...placeBadges(q),
      el("span", { class: "votes", title: "Počet hlasů", text: `▲ ${votes}` }),
      el("span", { class: "muted", title: timeAgo(q.createdAt), text: clockTime(q.createdAt) }),
      isNew && !q.asked ? el("span", { class: "badge new", text: "NOVÁ" }) : null,
      q.asked ? el("span", { class: "badge asked", text: `✓ Položeno ${clockTime(q.askedAt)}` }) : null,
      inQueuePos ? el("span", { class: "badge queued", text: `Ve frontě #${inQueuePos}` }) : null,
      onScreen ? el("span", { class: "badge screen", text: "Na plátně" }) : null
    ),
    el("p", { class: "qi-text", text: q.text }),
    el("div", { class: "qi-actions" },
      inQueuePos
        ? el("button", { class: "btn small", onclick: () => removeFromQueue(qid), text: "Odebrat z fronty" })
        : el("button", { class: "btn small primary", onclick: () => addToQueue(qid), text: "+ Do fronty" }),
      el("button", { class: "btn small", onclick: () => setAsked(qid, !q.asked), text: q.asked ? "↺ Nepoloženo" : "✓ Položeno" }),
      el("button", { class: "btn small", onclick: () => project("question", qid), text: "Promítnout" }),
      el("span", { class: "spacer" }),
      el("button", { class: "btn small ghost", onclick: () => hideQuestion(qid), text: "Skrýt" }),
      el("button", { class: "btn small ghost danger-text", onclick: () => deleteQuestion(qid), text: "Smazat" })
    )
  );
}

function hiddenItem(id, q) {
  return el("li", { class: "qi hidden-q" },
    el("div", { class: "qi-meta" },
      targetPill(q),
      ...placeBadges(q),
      el("span", { class: "votes", title: "Počet hlasů", text: `▲ ${voteCount(state.votes, id)}` }),
      el("span", { class: "muted", text: clockTime(q.createdAt) }),
      el("span", { class: "badge hid", text: "Skryto – studenti ji nevidí" })
    ),
    el("p", { class: "qi-text", text: q.text }),
    el("div", { class: "qi-actions" },
      el("button", { class: "btn small primary", onclick: () => restoreQuestion(id), text: "↺ Zviditelnit" }),
      el("span", { class: "spacer" }),
      el("button", { class: "btn small ghost danger-text", onclick: () => deleteQuestion(id), text: "Smazat" })
    )
  );
}

let dragId = null;

function queueItem(qid, q, pos) {
  const votes = voteCount(state.votes, qid);
  const p = projection();
  const onScreen = p.mode === "question" && p.current === qid;
  const li = el("li", {
    class: `qi queue-item${q.asked ? " asked" : ""}${onScreen ? " onscreen" : ""}`,
    draggable: "true",
    dataset: { id: qid }
  },
    el("div", { class: "qnum", text: pos }),
    el("div", { class: "qbody" },
      el("div", { class: "qi-meta" },
        targetPill(q),
        ...placeBadges(q),
        el("span", { class: "votes", text: `▲ ${votes}` }),
        onScreen ? el("span", { class: "badge screen", text: "Na plátně" }) : null
      ),
      el("p", { class: "qi-text", text: q.text }),
      el("div", { class: "qi-actions" },
        el("label", { class: "check-asked" },
          el("input", { type: "checkbox", checked: !!q.asked, onchange: (e) => setAsked(qid, e.target.checked) }),
          " Položeno"
        ),
        el("button", { class: "btn small", onclick: () => project("question", qid), text: "Promítnout" }),
        el("span", { class: "spacer" }),
        el("button", { class: "btn small icon", title: "Posunout výš", "aria-label": "Posunout výš", onclick: () => moveInQueue(qid, -1), text: "↑" }),
        el("button", { class: "btn small icon", title: "Posunout níž", "aria-label": "Posunout níž", onclick: () => moveInQueue(qid, 1), text: "↓" }),
        el("button", { class: "btn small icon ghost", title: "Odebrat z fronty", "aria-label": "Odebrat z fronty", onclick: () => removeFromQueue(qid), text: "✕" })
      )
    )
  );
  li.addEventListener("dragstart", (e) => {
    dragId = qid;
    li.classList.add("dragging");
    e.dataTransfer.effectAllowed = "move";
    try { e.dataTransfer.setData("text/plain", qid); } catch { /* ignorovat */ }
  });
  li.addEventListener("dragend", () => { dragId = null; li.classList.remove("dragging"); clearDropMarks(); });
  li.addEventListener("dragover", (e) => {
    if (!dragId || dragId === qid) return;
    e.preventDefault();
    const r = li.getBoundingClientRect();
    const before = e.clientY < r.top + r.height / 2;
    clearDropMarks();
    li.classList.add(before ? "drop-before" : "drop-after");
  });
  li.addEventListener("drop", (e) => {
    e.preventDefault();
    if (!dragId || dragId === qid) return;
    const r = li.getBoundingClientRect();
    const before = e.clientY < r.top + r.height / 2;
    const ids = queueList().filter((id) => id !== dragId);
    const idx = ids.indexOf(qid) + (before ? 0 : 1);
    ids.splice(idx, 0, dragId);
    clearDropMarks();
    writeQueueOrder(ids);
  });
  return li;
}

function clearDropMarks() {
  document.querySelectorAll(".drop-before, .drop-after").forEach((n) => n.classList.remove("drop-before", "drop-after"));
}

/** Blok, podle kterého se filtruje seznam ("" = bez omezení). */
function filterBlock() {
  const cur = curRoom();
  if (!cur) return "";
  if (state.filter.block === "@active") return activeBlockOf(cur);
  if (state.filter.block === "*") return "";
  return state.filter.block || "";
}

function renderAll() {
  if ($("app").hidden) return;
  const cur = curRoom();
  const qs = state.questions;
  const roomIds = Object.keys(qs).filter((id) => inRoom(qs[id]));
  const qOrder = queueList();
  const qPos = Object.fromEntries(qOrder.map((id, i) => [id, i + 1]));

  // statistiky (za vybraný sál)
  const totalVotes = roomIds.reduce((s, id) => s + voteCount(state.votes, id), 0);
  const asked = roomIds.filter((id) => qs[id].asked).length;
  const hiddenIds = Object.keys(state.hidden).filter((id) => inRoom(state.hidden[id]));
  $("stats").textContent = `${cur ? roomName(cur) + ": " : ""}${roomIds.length} otázek · ${totalVotes} hlasů · ${asked} položeno${hiddenIds.length ? ` · ${hiddenIds.length} skryto` : ""}`;
  $("all-title").textContent = cur ? `Otázky – ${roomName(cur)}` : "Všechny otázky";

  // filtr bloků
  const fB = $("f-block");
  fB.hidden = !cur;
  if (cur) {
    const ab = activeBlockOf(cur);
    const blocks = new Set(roomBlocks(state.targets, cur));
    roomIds.forEach((id) => { if (qs[id].block) blocks.add(qs[id].block); });
    fB.replaceChildren(
      el("option", { value: "@active", text: ab ? `Aktivní blok (${ab})` : "Aktivní blok (všechny)" }),
      el("option", { value: "*", text: "Všechny bloky" }),
      ...[...blocks].sort(natural).map((b) => el("option", { value: b, text: b }))
    );
    fB.value = [...fB.options].some((o) => o.value === state.filter.block) ? state.filter.block : "@active";
  }
  const block = filterBlock();

  // filtr adresátů s počty
  const counts = {};
  roomIds.forEach((id) => { const t = qs[id].target || GENERAL; counts[t] = (counts[t] || 0) + 1; });
  const fT = $("f-target");
  const tList = sortedTargets(state.targets).filter((t) => !cur || t.room === cur);
  fT.replaceChildren(
    el("option", { value: "*", text: `Všichni adresáti (${roomIds.length})` }),
    el("option", { value: GENERAL, text: `Všem – obecné (${counts[GENERAL] || 0})` }),
    ...tList.map((t) => el("option", { value: t.id, text: `${t.name}${t.block ? ` · ${t.block}` : ""} (${counts[t.id] || 0})` }))
  );
  fT.value = [...fT.options].some((o) => o.value === state.filter.target) ? state.filter.target : "*";

  // seznam otázek
  const { target, status, sort } = state.filter;
  const search = (state.filter.search || "").trim().toLowerCase();
  const hiddenMode = status === "hidden";
  const source = hiddenMode ? state.hidden : qs;
  let items = Object.keys(source)
    .filter((id) => inRoom(source[id]))
    .map((id) => ({ id, q: source[id], v: voteCount(state.votes, id) }));
  if (block) items = items.filter((x) => (x.q.block || "") === block);
  if (target !== "*") items = items.filter((x) => (x.q.target || GENERAL) === target);
  if (status === "open") items = items.filter((x) => !x.q.asked);
  if (status === "notqueued") items = items.filter((x) => !x.q.asked && !qPos[x.id]);
  if (status === "asked") items = items.filter((x) => x.q.asked);
  if (search) items = items.filter((x) => (x.q.text || "").toLowerCase().includes(search));
  const byNew = (a, b) => (b.q.createdAt || 0) - (a.q.createdAt || 0);
  if (sort === "votes") items.sort((a, b) => b.v - a.v || byNew(a, b));
  if (sort === "new") items.sort(byNew);
  if (sort === "old") items.sort((a, b) => -byNew(a, b));

  $("all-count").textContent = `(${items.length})`;
  $("all-empty").hidden = items.length > 0;
  $("all-empty").textContent = hiddenMode ? "Žádné skryté otázky." : (block ? `Žádné otázky v bloku ${block}.` : "Žádné otázky.");
  $("all-list").replaceChildren(...items.map((x) => hiddenMode ? hiddenItem(x.id, x.q) : questionItem(x.id, x.q, qPos[x.id])));

  const optHidden = $("f-status").querySelector('option[value="hidden"]');
  if (optHidden) optHidden.textContent = hiddenIds.length ? `Skryté (${hiddenIds.length})` : "Skryté";

  // fronta
  $("queue-count").textContent = qOrder.length ? `(${qOrder.filter((id) => !qs[id].asked).length} zbývá z ${qOrder.length})` : "";
  $("queue-empty").hidden = qOrder.length > 0;
  $("queue-list").replaceChildren(...qOrder.map((id, i) => queueItem(id, qs[id], i + 1)));

  // počty nepoložených otázek u přepínače sálů
  if (hasRooms()) renderRoomCounts();

  renderProjectionState();
}

function renderRoomCounts() {
  $("room-switch").querySelectorAll(".rs:not(.all)").forEach((btn, i) => {
    const r = sortedRooms(state.rooms)[i];
    if (!r) return;
    const n = Object.values(state.questions).filter((q) => q.room === r.id && !q.asked).length;
    let badge = btn.querySelector(".rs-count");
    if (n && !badge) { badge = el("span", { class: "rs-count" }); btn.append(badge); }
    if (badge) { if (n) badge.textContent = n; else badge.remove(); }
  });
}

function renderProjectionState() {
  const p = projection();
  let txt = "Úvod + QR";
  if (p.mode === "queue") txt = "Fronta otázek";
  if (p.mode === "blank") txt = "Skryto (prázdné plátno)";
  if (p.mode === "question") {
    const q = state.questions[p.current];
    txt = q ? `Otázka: ${q.text.slice(0, 60)}${q.text.length > 60 ? "…" : ""}` : "Otázka (už neexistuje)";
  }
  const cur = curRoom();
  $("proj-state").textContent = cur ? `${roomName(cur)} – ${txt}` : txt;
  $("proj-q-ctrl").hidden = p.mode !== "question";
  ["proj-idle", "proj-queue", "proj-blank"].forEach((id) => $(id).classList.remove("active"));
  if (p.mode === "idle" || !p.mode) $("proj-idle").classList.add("active");
  if (p.mode === "queue") $("proj-queue").classList.add("active");
  if (p.mode === "blank") $("proj-blank").classList.add("active");
}

/* =========================================================
   Nastavení – akce
   ========================================================= */
function renderEvent() {
  const ev = state.event;
  $("ev-name").textContent = ev.title || "Otázky";
  const pill = $("status-open");
  pill.textContent = ev.open ? "● Příjem otázek otevřen" : "● Příjem otázek uzavřen";
  pill.className = `pill ${ev.open ? "ok" : "closed"}`;
  pill.title = "Kliknutím přepnete (platí pro všechny sály)";
  if (document.activeElement?.closest?.("#event-form")) return; // nepřepisovat rozepsaný formulář
  $("ev-kicker").value = ev.kicker || "";
  $("ev-title").value = ev.title || "";
  $("ev-subtitle").value = ev.subtitle || "";
  $("ev-open").checked = !!ev.open;
}

$("status-open").addEventListener("click", () => {
  run(update(ref(db, "config/event"), { open: !state.event.open }));
});

$("event-form").addEventListener("submit", (e) => {
  e.preventDefault();
  run(set(ref(db, "config/event"), {
    kicker: $("ev-kicker").value.trim(),
    title: $("ev-title").value.trim(),
    subtitle: $("ev-subtitle").value.trim(),
    open: $("ev-open").checked
  }), "Uloženo.");
  document.activeElement?.blur?.();
});

/* =========================================================
   Prezentující
   ========================================================= */
function nextTargetOrder() {
  return Math.max(0, ...Object.values(state.targets).map((t) => t.order ?? 0)) + 1;
}

function roomOptions(selected, includeNone = true) {
  return [
    includeNone ? el("option", { value: "", text: "— bez sálu —" }) : null,
    ...sortedRooms(state.rooms).map((r) => el("option", { value: r.id, text: r.name, selected: r.id === selected }))
  ];
}

function peopleRows() {
  const cur = curRoom();
  const roomOrder = Object.fromEntries(sortedRooms(state.rooms).map((r, i) => [r.id, i]));
  return sortedTargets(state.targets)
    .filter((t) => !cur || t.room === cur || !t.room)
    .sort((a, b) =>
      (roomOrder[a.room] ?? 99) - (roomOrder[b.room] ?? 99) ||
      (a.block ? 0 : 1) - (b.block ? 0 : 1) ||
      natural(a.block, b.block) ||
      a.order - b.order || a.name.localeCompare(b.name, "cs"));
}

/** Píše uživatel právě do pole uvnitř daného prvku? (tlačítka se nepočítají) */
function isEditing(selector) {
  const a = document.activeElement;
  return !!(a && a.closest?.(selector) && (a.tagName === "INPUT" || a.tagName === "SELECT" || a.tagName === "TEXTAREA"));
}

let peopleDirty = false;
function renderPeople() {
  if ($("app").hidden) return;
  if (isEditing("#people-body")) { peopleDirty = true; return; } // nepřepisovat během psaní
  peopleDirty = false;
  const cur = curRoom();
  const rooms = hasRooms();
  $("people-scope").textContent = cur ? `– ${roomName(cur)}` : (rooms ? "– všechny sály" : "");
  $("th-room").hidden = !rooms;
  $("t-room").hidden = !rooms;
  $("t-room").replaceChildren(...roomOptions(cur));

  // nabídka bloků pro našeptávání
  const allBlocks = new Set();
  sortedTargets(state.targets).forEach((t) => { if (t.block) allBlocks.add(t.block); });
  $("blocks-dl").replaceChildren(...[...allBlocks].sort(natural).map((b) => el("option", { value: b })));

  const rows = peopleRows();
  $("people-empty").hidden = rows.length > 0;
  $("people-body").replaceChildren(...rows.map((t, i) => {
    const active = t.room && t.block && activeBlockOf(t.room) === t.block;
    const save = (field, value) => run(update(ref(db, `config/targets/${t.id}`), { [field]: value === "" ? null : value }));
    return el("tr", { class: `${active ? "active" : ""}${!t.room && rooms ? " noroom" : ""}` },
      el("td", { class: "ord" },
        el("button", { class: "btn small icon", title: "Výš", "aria-label": "Posunout výš", disabled: i === 0, onclick: () => swapTargets(rows, i, i - 1), text: "↑" }),
        el("button", { class: "btn small icon", title: "Níž", "aria-label": "Posunout níž", disabled: i === rows.length - 1, onclick: () => swapTargets(rows, i, i + 1), text: "↓" })
      ),
      el("td", {}, el("input", {
        value: t.name, maxlength: "80", "aria-label": "Jméno", class: "in-name",
        onchange: (e) => { const v = e.target.value.trim(); if (!v) { e.target.value = t.name; return; } save("name", v); }
      })),
      el("td", {}, el("input", {
        value: t.note, maxlength: "160", placeholder: "Název prezentace", "aria-label": "Název prezentace",
        onchange: (e) => save("note", e.target.value.trim())
      })),
      rooms ? el("td", {}, el("select", {
        "aria-label": "Sál", onchange: (e) => save("room", e.target.value)
      }, ...roomOptions(t.room))) : null,
      el("td", { class: "blk" }, el("input", {
        value: t.block, maxlength: "40", placeholder: "—", list: "blocks-dl", "aria-label": "Blok", class: "short",
        onchange: (e) => save("block", e.target.value.trim())
      }), active ? el("span", { class: "badge live", text: "aktivní" }) : null),
      el("td", {}, el("button", {
        class: "btn small ghost danger-text", text: "Smazat",
        onclick: () => {
          const n = Object.values(state.questions).filter((q) => q.target === t.id).length;
          const extra = n ? `\n\nPozor: ${n} otázek je adresováno tomuto jménu. Zůstanou zachované, ale zobrazí se jako „Neznámý adresát“.` : "";
          if (confirm(`Smazat „${t.name}“?${extra}`)) run(set(ref(db, `config/targets/${t.id}`), null));
        }
      }))
    );
  }));
}
$("people-body").addEventListener("focusout", () => setTimeout(() => { if (peopleDirty) renderPeople(); }, 50));

function swapTargets(list, i, j) {
  const a = list[i], b = list[j];
  const upd = {};
  list.forEach((t, k) => { upd[`config/targets/${t.id}/order`] = k + 1; });
  upd[`config/targets/${a.id}/order`] = j + 1;
  upd[`config/targets/${b.id}/order`] = i + 1;
  run(update(ref(db), upd));
}

$("target-form").addEventListener("submit", (e) => {
  e.preventDefault();
  const name = $("t-name").value.trim();
  if (!name) return;
  const t = { name, order: nextTargetOrder() };
  const note = $("t-note").value.trim();
  const room = hasRooms() ? $("t-room").value : "";
  const block = $("t-block").value.trim();
  if (note) t.note = note;
  if (room) t.room = room;
  if (block) t.block = block;
  run(set(push(ref(db, "config/targets")), t), `Přidáno: ${name}`);
  $("t-name").value = "";
  $("t-note").value = "";
  $("t-name").focus();
});

/* ---------- hromadný import ---------- */
function matchRoom(token) {
  const tok = (token || "").trim().toLowerCase();
  if (!tok) return { id: curRoom(), ok: true };
  const rooms = sortedRooms(state.rooms);
  const hit = rooms.find((r) => r.id.toLowerCase() === tok || r.name.toLowerCase() === tok)
    || (tok.length >= 2 ? rooms.find((r) => r.name.toLowerCase().includes(tok)) : null);
  return hit ? { id: hit.id, ok: true } : { id: curRoom(), ok: false };
}

function parseImport(text) {
  const rows = [];
  let unmatched = 0;
  text.split(/\r?\n/).forEach((line, idx) => {
    if (!line.trim()) return;
    const cells = (line.includes("\t") ? line.split("\t") : line.split(";")).map((c) => c.trim());
    const name = cells[0] || "";
    if (!name) return;
    if (idx === 0 && /^(jm[eé]no|name|student)$/i.test(name)) return; // záhlaví
    const r = matchRoom(cells[2]);
    if (!r.ok) unmatched++;
    rows.push({ name: name.slice(0, 80), note: (cells[1] || "").slice(0, 160), room: hasRooms() ? r.id : "", block: (cells[3] || "").slice(0, 40) });
  });
  return { rows, unmatched };
}

$("import-text").addEventListener("input", () => {
  const { rows, unmatched } = parseImport($("import-text").value);
  $("import-preview").textContent = rows.length
    ? `Rozpoznáno ${rows.length} řádků${unmatched ? ` · u ${unmatched} se nepodařilo poznat sál (použije se ${roomName(curRoom()) || "„bez sálu“"})` : ""}.`
    : "";
});

$("import-btn").addEventListener("click", () => {
  const { rows } = parseImport($("import-text").value);
  if (!rows.length) { toast("Nic k importu. Vložte řádky se jmény.", "error"); return; }
  if (!confirm(`Importovat ${rows.length} prezentujících?`)) return;
  const upd = {};
  let order = nextTargetOrder();
  rows.forEach((r) => {
    const t = { name: r.name, order: order++ };
    if (r.note) t.note = r.note;
    if (r.room) t.room = r.room;
    if (r.block) t.block = r.block;
    upd[`config/targets/${push(ref(db, "config/targets")).key}`] = t;
  });
  run(update(ref(db), upd), `Importováno ${rows.length} prezentujících.`);
  $("import-text").value = "";
  $("import-preview").textContent = "";
});

/* =========================================================
   Nastavení – sály
   ========================================================= */
function renderRoomsSettings() {
  const list = sortedRooms(state.rooms);
  if (!isEditing("#rooms-list")) {
    $("rooms-list").replaceChildren(...list.map((r, i) => el("li", { class: "target" },
      el("code", { class: "rcode", text: r.id }),
      el("input", {
        class: "tname-in", value: r.name, maxlength: "60", "aria-label": "Název sálu",
        onchange: (e) => { const v = e.target.value.trim(); if (!v) { e.target.value = r.name; return; } run(update(ref(db, `config/rooms/${r.id}`), { name: v })); }
      }),
      el("button", { class: "btn small icon", "aria-label": "Posunout výš", disabled: i === 0, onclick: () => swapRooms(list, i, i - 1), text: "↑" }),
      el("button", { class: "btn small icon", "aria-label": "Posunout níž", disabled: i === list.length - 1, onclick: () => swapRooms(list, i, i + 1), text: "↓" }),
      el("button", {
        class: "btn small ghost danger-text", text: "Smazat",
        onclick: () => {
          const nq = Object.values(state.questions).filter((q) => q.room === r.id).length;
          const nt = Object.values(state.targets).filter((t) => t.room === r.id).length;
          const extra = (nq || nt) ? `\n\nV sále je ${nt} prezentujících a ${nq} otázek. Zůstanou uložené, ale nebudou přiřazené k žádnému existujícímu sálu.` : "";
          if (!confirm(`Smazat sál „${r.name}“?${extra}`)) return;
          run(update(ref(db), { [`config/rooms/${r.id}`]: null, [`projection/${r.id}`]: null }));
          if (state.room === r.id) selectRoom("");
        }
      })
    )));
  }
  const missing = DEFAULT_ROOMS.filter((d) => !state.rooms[d.code]);
  $("default-rooms-wrap").hidden = missing.length === 0;
  $("default-rooms").textContent = `Vytvořit sály: ${missing.map((d) => d.name).join(", ")}`;
}

function swapRooms(list, i, j) {
  const upd = {};
  list.forEach((r, k) => { upd[`config/rooms/${r.id}/order`] = k + 1; });
  upd[`config/rooms/${list[i].id}/order`] = j + 1;
  upd[`config/rooms/${list[j].id}/order`] = i + 1;
  run(update(ref(db), upd));
}

function nextRoomOrder() {
  return Math.max(0, ...Object.values(state.rooms).map((r) => r.order ?? 0)) + 1;
}

$("room-form").addEventListener("submit", (e) => {
  e.preventDefault();
  const code = $("r-code").value.trim().toLowerCase();
  const name = $("r-name").value.trim();
  if (!/^[a-z0-9-]{1,20}$/.test(code)) { toast("Kód může obsahovat jen malá písmena bez diakritiky, číslice a pomlčku.", "error"); return; }
  if (state.rooms[code]) { toast("Sál s tímto kódem už existuje.", "error"); return; }
  if (!name) return;
  run(set(ref(db, `config/rooms/${code}`), { name, order: nextRoomOrder() }), `Přidán sál: ${name}`);
  $("r-code").value = "";
  $("r-name").value = "";
});

$("default-rooms").addEventListener("click", () => {
  const upd = {};
  let order = nextRoomOrder();
  DEFAULT_ROOMS.filter((d) => !state.rooms[d.code]).forEach((d) => { upd[`config/rooms/${d.code}`] = { name: d.name, order: order++ }; });
  if (Object.keys(upd).length) run(update(ref(db), upd), "Sály vytvořeny.");
});

/* =========================================================
   Nastavení – QR kódy
   ========================================================= */
function qrCard(title, url, fileName, screenUrl) {
  return el("div", { class: "qr-card" },
    el("h3", { text: title }),
    (() => { const d = el("div", { class: "qr" }); d.innerHTML = qrSvg(url, 6, 2); return d; })(), // výstup knihovny, bez uživatelských dat
    el("p", {}, el("a", { href: url, target: "_blank", rel: "noopener", class: "qr-link", text: url })),
    el("p", { class: "btn-row" },
      el("button", {
        class: "btn small", text: "Kopírovat odkaz",
        onclick: async () => {
          try { await navigator.clipboard.writeText(url); toast("Odkaz zkopírován."); }
          catch { toast("Kopírování se nepovedlo, označte odkaz ručně.", "error"); }
        }
      }),
      el("a", { class: "btn small", href: qrDataUrl(url, 14, 4), download: fileName, text: "Stáhnout QR" }),
      el("a", { class: "btn small", href: screenUrl, target: "_blank", rel: "noopener", text: "QR obrazovka ↗" })
    )
  );
}

function renderQrCards() {
  const rooms = sortedRooms(state.rooms);
  $("qr-help").hidden = rooms.length === 0;
  $("qr-cards").replaceChildren(
    ...rooms.map((r) => qrCard(r.name, studentUrl(r.id), `qr-${r.id}.gif`, `projekce.html?sal=${encodeURIComponent(r.id)}`)),
    qrCard(rooms.length ? "Bez předvybraného sálu" : "Odkaz pro studenty", studentUrl(), "qr-otazky.gif", "projekce.html")
  );
}

/* =========================================================
   Nastavení – skryté otázky
   ========================================================= */
function renderHidden() {
  const items = Object.entries(state.hidden).sort((a, b) => (b[1].createdAt || 0) - (a[1].createdAt || 0));
  $("hidden-count").textContent = items.length ? `(${items.length})` : "";
  $("hidden-empty").hidden = items.length > 0;
  $("hidden-list").replaceChildren(...items.map(([id, q]) => hiddenItem(id, q)));
}

/* =========================================================
   Nastavení – export a mazání
   ========================================================= */
$("export-csv").addEventListener("click", () => {
  const qPos = {};
  Object.entries(state.queue).sort((a, b) => (a[1].order ?? 0) - (b[1].order ?? 0)).forEach(([id], i) => { qPos[id] = i + 1; });
  const rows = [["Čas", "Sál", "Blok", "Adresát", "Otázka", "Hlasy", "Položeno", "Pořadí ve frontě", "Skrytá"]];
  const add = (id, q, hidden) => rows.push([
    q.createdAt ? new Date(q.createdAt).toLocaleString("cs-CZ") : "",
    roomName(q.room),
    q.block || "",
    targetName(state.targets, q.target),
    q.text || "",
    voteCount(state.votes, id),
    q.asked ? "ano" : "ne",
    qPos[id] || "",
    hidden ? "ano" : "ne"
  ]);
  Object.entries(state.questions).sort((a, b) => (a[1].createdAt || 0) - (b[1].createdAt || 0)).forEach(([id, q]) => add(id, q, false));
  Object.entries(state.hidden).forEach(([id, q]) => add(id, q, true));
  const csv = rows.map((r) => r.map((c) => `"${String(c).replace(/"/g, '""')}"`).join(";")).join("\r\n");
  const blob = new Blob(["﻿" + csv], { type: "text/csv;charset=utf-8" });
  const a = el("a", { href: URL.createObjectURL(blob), download: `otazky-${new Date().toISOString().slice(0, 10)}.csv` });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
});

$("wipe-confirm").addEventListener("input", (e) => { $("wipe").disabled = e.target.value.trim() !== "SMAZAT"; });
$("wipe").addEventListener("click", () => {
  if ($("wipe-confirm").value.trim() !== "SMAZAT") return;
  run(update(ref(db), {
    questions: null, votes: null, authors: null, hidden: null, queue: null, lastPost: null, projection: null
  }), "Všechny otázky a hlasy byly smazány.");
  $("wipe-confirm").value = "";
  $("wipe").disabled = true;
});

$("wipe-people").addEventListener("click", () => {
  const n = Object.keys(state.targets).length;
  if (!n) { toast("Seznam prezentujících je prázdný."); return; }
  if (!confirm(`Smazat všech ${n} prezentujících? Otázky zůstanou, ale adresát se u nich zobrazí jako „Neznámý adresát“.`)) return;
  run(set(ref(db, "config/targets"), null), "Prezentující smazáni.");
});

setInterval(renderAll, 30000);
