const $ = (s) => document.querySelector(s);
let timer = null;
let activeView = "devices";
let trainingSearchTimer = null;
let trainingSource = "twylx.bsky.social";

function h(tag, props, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (k === "class") e.className = v;
    else if (k.startsWith("on")) e.addEventListener(k.slice(2), v);
    else e.setAttribute(k, v);
  }
  for (const k of kids.flat()) if (k !== null && k !== undefined && k !== false) e.append(typeof k === "string" || typeof k === "number" ? document.createTextNode(String(k)) : k);
  return e;
}
function msg(t) { $("#msg").textContent = t || ""; }
function ago(iso) {
  const m = (Date.now() - Date.parse(iso)) / 60000;
  if (!Number.isFinite(m)) return "unknown";
  if (m < 1) return "just now";
  if (m < 60) return Math.round(m) + "m ago";
  if (m < 1440) return Math.round(m / 60) + "h ago";
  return Math.floor(m / 1440) + "d ago";
}
function countryName(code) {
  if (!code) return "";
  try { return new Intl.DisplayNames(["en"], { type: "region" }).of(code) || code; } catch (e) { return code; }
}
function place(d) {
  const parts = [d.city, d.region, countryName(d.country)].filter(Boolean);
  return parts.length ? parts.join(", ") : "Location unknown";
}

async function api(path, opts) {
  const o = opts || {};
  const headers = {};
  if (o.body) headers["content-type"] = "application/json";
  const res = await fetch(path, {
    method: o.method || "GET",
    headers,
    credentials: "same-origin",
    cache: "no-store",
    body: o.body ? JSON.stringify(o.body) : undefined
  });
  let data = null;
  try { data = await res.json(); } catch (e) {}
  if (!res.ok) throw new Error((data && (data.error || data.detail)) || "HTTP " + res.status);
  return data;
}

function tile(value, label, hero) {
  return h("div", { class: "tile" + (hero ? " hero" : "") }, h("b", {}, String(value)), h("span", {}, label));
}

function deviceCard(d) {
  const online = Date.now() - Date.parse(d.last_seen) <= 5 * 60000;
  const title = d.custom_name || d.name;
  return h("div", { class: "card" },
    h("div", { class: "row" }, h("span", { class: "dot" + (online ? " on" : "") }), h("strong", {}, title), d.custom_name ? h("span", { class: "handle" }, "(" + d.name + ")") : ""),
    h("div", { class: "line" }, h("strong", {}, "Location: "), place(d)),
    h("div", { class: "line" }, h("strong", {}, "Device: "), [d.platform, d.browser, d.installed ? "installed app" : "in browser"].filter(Boolean).join(" · ")),
    d.timezone ? h("div", { class: "line" }, h("strong", {}, "Time zone: "), d.timezone) : "",
    h("div", { class: "line" }, h("strong", {}, "Last active: "), online ? "now" : ago(d.last_seen)),
    h("div", { class: "line" }, h("strong", {}, "First seen: "), ago(d.first_seen) + " · opened " + d.opens + " time(s)"),
    h("div", { class: "actions" }, h("button", { class: "alt", onclick: () => rename(d) }, "Rename"), h("button", { class: "alt danger", onclick: () => remove(d) }, "Remove")));
}

async function loadDevices() {
  const d = await api("/api/admin/devices");
  $("#tiles").replaceChildren(
    tile(d.total, "Devices using ClientRadar", true),
    tile(d.active_now, "Active now"),
    tile(d.active_24h, "Active last 24h"),
    tile(d.active_7d, "Active last 7 days"));
  $("#list").replaceChildren(...(d.devices.length ? d.devices.map(deviceCard) : [h("p", { class: "muted" }, "No devices yet. A device appears here the first time it opens ClientRadar after this update.")]));
}

async function loadTraining() {
  $("#training-status").textContent = "Loading saved training examples…";
  const params = new URLSearchParams({ limit: "100" });
  const source = trainingSource;
  const q = $("#training-search").value.trim();
  if (source) params.set("source", source);
  if (q) params.set("q", q);
  const [data, profileData] = await Promise.all([
    api("/api/training/stored?" + params.toString()),
    api("/api/training/profile")
  ]);
  const counts = data.sourceCounts || [];
  const sourceCount = (handle) => {
    const row = counts.find((x) => x.sourceHandle === handle);
    return row ? row.count : 0;
  };
  const selectedLabel = trainingSource === "twylx.bsky.social" ? "@twylx" : "@artspaper";
  $("#training-tiles").replaceChildren(
    tile(data.count, "Matching " + selectedLabel + " replies", true),
    tile(sourceCount(trainingSource), selectedLabel + " saved replies"),
    tile(sourceCount(trainingSource === "twylx.bsky.social" ? "artspaper.bsky.social" : "twylx.bsky.social"), "Other account replies"),
    tile(profileData.count || 0, "Combined style-profile samples"));
  const p = profileData.profile || {};
  const signals = p.signals || {};
  $("#training-profile").replaceChildren(
    h("h2", {}, "Shared style profile"),
    h("p", { class: "muted" }, "Calculated from the latest saved replies across both training accounts. This is a summary of writing patterns, not an AI-generated transcript."),
    metric("Average words per reply", p.avgWordsPerReply),
    metric("Average words per sentence", p.avgWordsPerSentence),
    metric("Average characters per reply", p.avgCharactersPerReply),
    metric("Greeting frequency", percent(signals.greeting)),
    metric("Questions frequency", percent(signals.question)),
    metric("Exclamation frequency", percent(signals.exclamation)),
    metric("Casual contractions", percent(signals.casualContractions)),
    metric("Emoji average per reply", signals.emoji ?? 0),
    h("div", { class: "muted" }, p.generatedAt ? "Profile calculated: " + ago(p.generatedAt) : "No profile data yet."));
  const rows = data.examples || [];
  $("#training-list").replaceChildren(...(rows.length ? rows.map(trainingCard) : [h("div", { class: "card muted" }, "No saved examples match these filters. Use Sync training to collect public replies.")]));
  $("#training-status").textContent = "Showing " + rows.length + " replies from " + selectedLabel + " · " + data.count + " match your search. Latest 100 maximum.";
}
function percent(v) { return Math.round((Number(v) || 0) * 100) + "%"; }
function metric(label, value) { return h("div", { class: "metric-row" }, h("span", {}, label), h("strong", {}, value == null ? "—" : String(value))); }

function trainingCard(x) {
  const source = x.sourceHandle || "Unknown source";
  const card = h("article", { class: "card" },
    h("div", { class: "row" }, h("span", { class: "badge medium" }, source), h("span", { class: "handle" }, x.createdAt ? new Date(x.createdAt).toLocaleString() : "Date unavailable")),
    h("div", { class: "training-reply text" }, x.text || ""),
    x.parentText ? h("div", { class: "context" }, h("strong", {}, "Parent context · " + (x.parentAuthor || "unknown") + ": "), x.parentText) : null,
    x.rootText && x.rootText !== x.parentText ? h("div", { class: "context" }, h("strong", {}, "Thread context · " + (x.rootAuthor || "unknown") + ": "), x.rootText) : null,
    h("div", { class: "line" }, "Saved " + ago(x.collectedAt)));
  return card;
}

async function load() {
  try {
    $("#login").classList.add("hidden");
    $("#panel").classList.remove("hidden");
    if (activeView === "training") await loadTraining();
    else await loadDevices();
    msg("");
    if (!timer) timer = setInterval(() => { if (activeView === "devices") loadDevices().catch(e => msg(e.message)); }, 30000);
  } catch (e) {
    msg(e.message);
    if (/password|token|login required/i.test(e.message)) logout(true);
  }
}

async function syncTraining() {
  const button = $("#sync-training");
  button.disabled = true;
  button.textContent = "Syncing…";
  $("#training-status").textContent = "Fetching public replies from both training accounts…";
  try {
    const result = await api("/api/training/sync?limit=50", { method: "POST" });
    $("#training-status").textContent = "Sync complete · fetched " + result.fetched + " · added " + result.inserted + " new examples · " + result.total + " saved total.";
    await loadTraining();
  } catch (e) {
    $("#training-status").textContent = "Sync failed: " + e.message;
  } finally {
    button.disabled = false;
    button.textContent = "Sync training";
  }
}

async function rename(d) {
  const v = prompt("Name for this device (leave empty to use its own name):", d.custom_name || d.name);
  if (v === null) return;
  try { await api("/api/admin/devices/" + d.id, { method: "PATCH", body: { name: v } }); await loadDevices(); } catch (e) { msg(e.message); }
}
async function remove(d) {
  if (!confirm("Remove this device from the list? It will show up again if it opens ClientRadar again.")) return;
  try { await api("/api/admin/devices/" + d.id, { method: "DELETE" }); await loadDevices(); } catch (e) { msg(e.message); }
}
function showView(view) {
  activeView = view;
  $("#devices-view").classList.toggle("hidden", view !== "devices");
  $("#training-view").classList.toggle("hidden", view !== "training");
  $("#devices-tab").className = view === "devices" ? "btn" : "alt";
  $("#training-tab").className = view === "training" ? "btn" : "alt";
  load();
}
function logout(keepMsg) {
  fetch("/api/admin/logout", { method: "POST", credentials: "same-origin" }).catch(() => {});
  if (timer) { clearInterval(timer); timer = null; }
  $("#panel").classList.add("hidden");
  $("#login").classList.remove("hidden");
  $("#pw").value = "";
  if (keepMsg !== true) msg("");
}

$("#login-btn").addEventListener("click", async () => {
  const pw = $("#pw").value;
  if (!pw) { msg("Type the admin password first."); return; }
  msg("Checking…");
  $("#login-btn").disabled = true;
  try {
    await api("/api/admin/login", { method: "POST", body: { password: pw } });
    $("#pw").value = "";
    await load();
  } catch (e) {
    msg(e.message);
  } finally {
    $("#login-btn").disabled = false;
  }
});
$("#pw").addEventListener("keydown", (e) => { if (e.key === "Enter") $("#login-btn").click(); });
$("#refresh").addEventListener("click", load);
$("#logout").addEventListener("click", () => logout());
$("#devices-tab").addEventListener("click", () => showView("devices"));
$("#training-tab").addEventListener("click", () => showView("training"));
$("#sync-training").addEventListener("click", syncTraining);
function chooseTrainingSource(source) {
  trainingSource = source;
  const twylx = source === "twylx.bsky.social";
  $("#source-twylx").className = twylx ? "btn" : "alt";
  $("#source-artspaper").className = twylx ? "alt" : "btn";
  $("#source-twylx").setAttribute("aria-pressed", String(twylx));
  $("#source-artspaper").setAttribute("aria-pressed", String(!twylx));
  $("#training-search").value = "";
  loadTraining().catch(e => $("#training-status").textContent = e.message);
}
$("#source-twylx").addEventListener("click", () => chooseTrainingSource("twylx.bsky.social"));
$("#source-artspaper").addEventListener("click", () => chooseTrainingSource("artspaper.bsky.social"));
$("#training-search").addEventListener("input", () => {
  clearTimeout(trainingSearchTimer);
  trainingSearchTimer = setTimeout(() => loadTraining().catch(e => $("#training-status").textContent = e.message), 300);
});

api("/api/admin/session").then(() => load()).catch(() => { $("#panel").classList.add("hidden"); $("#login").classList.remove("hidden"); });
