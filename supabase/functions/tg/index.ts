import { createClient } from "npm:@supabase/supabase-js@2.45.4";

// Telegram-бот «Ми ❤️». Виклики:
//  POST від Telegram (вебхук) + заголовок X-Telegram-Bot-Api-Secret-Token  — повідомлення й натискання кнопок
//  ?setup=1                                   — зареєструвати вебхук, команди й кнопку мінізастосунку (можна викликати повторно)
//  {kind:'link'} + Authorization: Bearer JWT   — посилання t.me/<бот>?start=<код>, щоб привʼязати Telegram до акаунта
//  {kind:'webapp_login', initData}             — вхід у мінізастосунок без пароля для привʼязаного Telegram
//  {kind:'morning'} + x-push-secret            — ранкове повідомлення (pg_cron)
// Токен бота — секрет TELEGRAM_BOT_TOKEN у Supabase → Edge Functions → Secrets.

const TOKEN = (Deno.env.get("TELEGRAM_BOT_TOKEN") || "").trim().replace(/^["']|["']$/g, "").replace(/^bot/i, "").trim();
const SB_URL = Deno.env.get("SUPABASE_URL")!;
const APP = "https://bugsbuuny111-arch.github.io/Test1/";
const TZ = "Europe/Kyiv";

const sb = createClient(SB_URL, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
  auth: { persistSession: false, autoRefreshToken: false },
});

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (b: unknown, s = 200) =>
  new Response(JSON.stringify(b), { status: s, headers: { ...cors, "Content-Type": "application/json" } });

// ───────── Telegram API ─────────
// deno-lint-ignore no-explicit-any
async function tg(method: string, body: Record<string, any>) {
  const r = await fetch(`https://api.telegram.org/bot${TOKEN}/${method}`, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
  });
  const j = await r.json().catch(() => ({ ok: false, description: "bad json" }));
  if (!j.ok && !/message is not modified/.test(j.description || "")) console.error(method, j.description);
  return j;
}
let botName = "";
async function username() {
  if (!botName) botName = (await tg("getMe", {})).result?.username || "";
  return botName;
}
const enc = new TextEncoder();
const hex = (b: ArrayBuffer) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, "0")).join("");
async function hmac(key: ArrayBuffer | Uint8Array, msg: string) {
  const k = await crypto.subtle.importKey("raw", key, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return crypto.subtle.sign("HMAC", k, enc.encode(msg));
}
// Секрет вебхука виводиться з токена — окремий секрет не потрібен
async function hookSecret() { return hex(await crypto.subtle.digest("SHA-256", enc.encode("mi-webhook:" + TOKEN))).slice(0, 48); }

const esc = (s: unknown) => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const short = (t: string | null | undefined, n = 140) => { const s = (t || "").trim(); return s.length > n ? s.slice(0, n - 1) + "…" : s; };
const plural = (n: number, a: string, b: string, c: string) => { const m10 = n % 10, m100 = n % 100; return m10 === 1 && m100 !== 11 ? a : m10 >= 2 && m10 <= 4 && (m100 < 10 || m100 >= 20) ? b : c; };
const ymdKyiv = (d = new Date()) => new Intl.DateTimeFormat("en-CA", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit" }).format(d);
const dayNum = (ymd: string) => { const [y, m, d] = ymd.split("-").map(Number); return Date.UTC(y, m - 1, d) / 864e5; };
const fmtD = (ymd: string) => { const [y, m, d] = ymd.split("-"); return `${d}.${m}.${y}`; };

type Btn = { text: string; callback_data?: string; web_app?: { url: string }; url?: string };
const kb = (rows: Btn[][]) => ({ inline_keyboard: rows });
const app = (text = "Відкрити «Ми»", path = ""): Btn => ({ text, web_app: { url: APP + path } });

// ───────── Хто пише ─────────
type Ctx = { chat: number; uid: string; cid: string; me: string; partner: { uid: string; name: string } | null; pending: string };
async function ctxFor(chat: number): Promise<Ctx | null> {
  const { data: l } = await sb.from("tg_links").select("user_id, pending").eq("chat_id", chat).maybeSingle();
  if (!l) return null;
  const { data: m } = await sb.from("couple_members").select("couple_id, display_name").eq("user_id", l.user_id).maybeSingle();
  if (!m) return null;
  const { data: ms } = await sb.from("couple_members").select("user_id, display_name").eq("couple_id", m.couple_id);
  const p = (ms || []).find((x) => x.user_id !== l.user_id);
  return { chat, uid: l.user_id, cid: m.couple_id, me: m.display_name || "Я", partner: p ? { uid: p.user_id, name: p.display_name || "Партнер" } : null, pending: l.pending || "" };
}
const setPending = (c: Ctx, v: string) => sb.from("tg_links").update({ pending: v }).eq("chat_id", c.chat);

// Відповідь: нове повідомлення або заміна того, під яким натиснули кнопку
// deno-lint-ignore no-explicit-any
async function show(chat: number, text: string, markup?: any, editId?: number) {
  const base = { chat_id: chat, text, parse_mode: "HTML", reply_markup: markup, link_preview_options: { is_disabled: true } };
  if (editId) { const r = await tg("editMessageText", { ...base, message_id: editId }); if (r.ok || /not modified/.test(r.description || "")) return; }
  await tg("sendMessage", base);
}

// ───────── Екрани ─────────
function menuKb() {
  return kb([
    [app()],
    [{ text: "Скільки днів", callback_data: "d" }, { text: "Сьогодні", callback_data: "today" }],
    [{ text: "Настрій", callback_data: "mood" }, { text: "Котик", callback_data: "cat" }],
    [{ text: "Списки", callback_data: "list" }, { text: "Написати", callback_data: "msg" }],
  ]);
}
async function menu(c: Ctx, editId?: number) {
  await show(c.chat, `Привіт, ${esc(c.me)}! Що робимо?`, menuKb(), editId);
}

async function daysText(cid: string) {
  const { data: cp } = await sb.from("couples").select("start_date").eq("id", cid).single();
  if (!cp?.start_date) return "Дата початку стосунків ще не вказана — додайте її в застосунку (⚙️).";
  const t = ymdKyiv(), n = dayNum(t) - dayNum(cp.start_date);
  const [, sm, sd] = cp.start_date.split("-"), y = Number(t.slice(0, 4));
  let next = `${y}-${sm}-${sd}`; if (dayNum(next) < dayNum(t)) next = `${y + 1}-${sm}-${sd}`;
  const left = dayNum(next) - dayNum(t);
  return `Ви разом уже <b>${n}</b> ${plural(n, "день", "дні", "днів")} ❤️\n` +
    (left === 0 ? "Сьогодні ваша річниця!" : `До річниці ${left} ${plural(left, "день", "дні", "днів")}.`);
}

async function todayText(cid: string) {
  const t = ymdKyiv(), md = t.slice(5);
  const { data: evs } = await sb.from("events").select("title, date, yearly").eq("couple_id", cid);
  const today = (evs || []).filter((e) => e.date === t || (e.yearly && e.date.slice(5) === md));
  const { data: rems } = await sb.from("reminders").select("text, remind_at").eq("couple_id", cid).eq("done", false).order("remind_at");
  const remsToday = (rems || []).filter((r) => r.remind_at && ymdKyiv(new Date(r.remind_at)) === t);
  const hm = (iso: string) => new Intl.DateTimeFormat("uk-UA", { timeZone: TZ, hour: "2-digit", minute: "2-digit" }).format(new Date(iso));
  const lines: string[] = [];
  for (const e of today) lines.push(`• ${esc(short(e.title, 80))}`);
  for (const r of remsToday) lines.push(`• ${hm(r.remind_at)} — ${esc(short(r.text, 80))}`);
  return lines.length ? `<b>Сьогодні</b>\n${lines.join("\n")}` : "На сьогодні нічого не заплановано ✨";
}

// ───────── Настрій ─────────
const MOODS: [string, string][] = [["love", "🥰 Закохано"], ["good", "😊 Добре"], ["meh", "😐 Так собі"], ["tired", "😴 Втома"], ["sad", "😔 Сумно"], ["angry", "😤 Не в гуморі"]];
const MOOD_N = Object.fromEntries(MOODS);
async function moodScreen(c: Ctx, editId?: number) {
  const { data } = await sb.from("moods").select("author_id, mood").eq("couple_id", c.cid).eq("day", ymdKyiv());
  const mine = data?.find((x) => x.author_id === c.uid), their = c.partner && data?.find((x) => x.author_id === c.partner!.uid);
  const text = `<b>Настрій сьогодні</b>\nТи: ${mine ? MOOD_N[mine.mood] : "ще не відмічено"}` +
    (c.partner ? `\n${esc(c.partner.name)}: ${their ? MOOD_N[their.mood] : "ще не відмічено"}` : "");
  const rows: Btn[][] = [];
  for (let i = 0; i < MOODS.length; i += 2) rows.push(MOODS.slice(i, i + 2).map(([k, n]) => ({ text: n, callback_data: "mood:" + k })));
  rows.push([{ text: "← Меню", callback_data: "m" }]);
  await show(c.chat, text, kb(rows), editId);
}
async function setMood(c: Ctx, mood: string) {
  if (!MOOD_N[mood]) return;
  const { error } = await sb.from("moods").upsert(
    { couple_id: c.cid, author_id: c.uid, day: ymdKyiv(), mood, note: "", updated_at: new Date().toISOString() },
    { onConflict: "author_id,day" },
  );
  if (error) throw error;
}

// ───────── Котик (ті самі правила, що в pet.html) ─────────
const RATE: Record<string, number> = { food: 8, water: 10, clean: 4, energy: 4, mood: 6 };
const FOODS: Record<string, { n: string; food: number; mood?: number; health?: number }> = {
  dry: { n: "сухий корм", food: 25, mood: 2 }, fish: { n: "рибку", food: 35, mood: 8 }, chicken: { n: "курочку", food: 40, mood: 6, health: 3 },
  treat: { n: "ласощі", food: 10, mood: 22 }, vitamin: { n: "вітаміни", food: 2, health: 30 },
};
const clamp = (v: number) => Math.max(0, Math.min(100, v));
const lvlOf = (xp: number) => { let l = 1; while (xp >= 50 * l * (l + 1)) l++; return l; };
// deno-lint-ignore no-explicit-any
function decay(o: any, h: number) {
  h = Math.min(48, Math.max(0, h));
  for (const k in RATE) o[k] = clamp(o[k] - RATE[k] * h);
  const avg = (o.food + o.water + o.clean + o.energy + o.mood) / 5, worst = Math.min(o.food, o.water, o.clean, o.energy, o.mood);
  o.health = clamp(o.health + (worst < 15 || avg < 35 ? -6 : avg > 60 ? 3 : 0) * h);
}
// deno-lint-ignore no-explicit-any
async function petNow(cid: string): Promise<any | null> {
  const { data: p } = await sb.from("pets").select("*").eq("couple_id", cid).maybeSingle();
  if (!p) return null;
  decay(p, (Date.now() - Date.parse(p.stats_at)) / 36e5);
  return p;
}
const bar = (v: number) => { const n = Math.round(v / 10); return "▰".repeat(n) + "▱".repeat(10 - n); };
// deno-lint-ignore no-explicit-any
function catText(p: any, note = "") {
  const low = [["food", "голодний"], ["water", "хоче пити"], ["mood", "сумує"], ["clean", "брудненький"], ["energy", "втомився"]]
    .filter(([k]) => p[k] < 30).map(([, t]) => t);
  const head = `🐱 <b>${esc(p.name)}</b> · рівень ${lvlOf(p.xp || 0)} · ${Math.round(p.coins)} монет` + (low.length ? `\n${esc(p.name)} ${low.join(", ")}` : "");
  const rows = [["Їжа", p.food], ["Вода", p.water], ["Настрій", p.mood], ["Чистота", p.clean], ["Енергія", p.energy], ["Здоровʼя", p.health]]
    .map(([n, v]) => `<code>${bar(v as number)}</code> ${n}`).join("\n");
  return (note ? note + "\n\n" : "") + head + "\n\n" + rows;
}
const catKb = (name: string) => kb([
  [{ text: "Погодувати", callback_data: "cat:feed" }, { text: "Напоїти", callback_data: "cat:drink" }],
  [{ text: "Погратися", callback_data: "cat:play" }, { text: "Вкласти спати", callback_data: "cat:sleep" }],
  [app("Кімната котика", "pet.html?name=" + encodeURIComponent(name))],
  [{ text: "← Меню", callback_data: "m" }],
]);
async function catScreen(c: Ctx, editId?: number, note = "") {
  const p = await petNow(c.cid);
  if (!p || p.kind !== "cat") return show(c.chat, "Котика ще немає — заведіть його в застосунку.", kb([[app()], [{ text: "← Меню", callback_data: "m" }]]), editId);
  await show(c.chat, catText(p, note), catKb(p.name), editId);
}
async function catAction(c: Ctx, act: string): Promise<string> {
  const p = await petNow(c.cid);
  if (!p) return "Котика ще немає.";
  const inv = { ...(p.inv || {}) };
  let xp = 0, coins = 0, note = "";
  if (act === "feed") {
    const fid = ["dry", "fish", "chicken", "treat", "vitamin"].find((k) => (inv[k] || 0) > 0);
    if (!fid) return `Корм закінчився — купіть його в магазині в кімнаті котика.`;
    const f = FOODS[fid]; inv[fid]--; p.food = clamp(p.food + f.food); p.mood = clamp(p.mood + (f.mood || 0)); p.health = clamp(p.health + (f.health || 0));
    xp = 8; note = `Ням! ${esc(p.name)} зʼїв ${f.n} 😋`;
  } else if (act === "drink") { p.water = clamp(p.water + 40); xp = 5; note = `${esc(p.name)} попив водички 💧`; }
  else if (act === "play") {
    if (p.energy < 15) return `${esc(p.name)} надто втомився для гри — вкладіть його спати.`;
    p.mood = clamp(p.mood + 22); p.energy = clamp(p.energy - 14); p.food = clamp(p.food - 5); p.water = clamp(p.water - 6); xp = 15; coins = 10;
    note = `${esc(p.name)} ганяв клубок 🧶 +10 монет`;
  } else if (act === "sleep") { p.energy = clamp(p.energy + 40); xp = 10; note = `${esc(p.name)} солодко поспав 😴`; }
  else return "";
  const before = lvlOf(p.xp || 0); p.xp = (p.xp || 0) + xp; p.coins = (p.coins || 0) + coins;
  const after = lvlOf(p.xp); if (after > before) { p.coins += 25 * after; note += `\nНовий рівень ${after}! +${25 * after} монет`; }
  const now = new Date().toISOString();
  const { error } = await sb.from("pets").update({
    food: p.food, water: p.water, clean: p.clean, energy: p.energy, mood: p.mood, health: p.health,
    coins: Math.round(p.coins), xp: p.xp, inv, stats_at: now, last_action: act, last_by: c.uid, last_at: now,
  }).eq("id", p.id);
  if (error) throw error;
  return note;
}

// ───────── Списки ─────────
async function visibleLists(c: Ctx) {
  const { data } = await sb.from("lists").select("id, title, kind, hidden, author_id").eq("couple_id", c.cid).order("created_at");
  return (data || []).filter((l) => !l.hidden || l.author_id === c.uid);
}
async function listsScreen(c: Ctx, editId?: number) {
  const ls = await visibleLists(c);
  if (!ls.length) return show(c.chat, "Списків ще немає — створіть перший у застосунку.", kb([[app("Відкрити списки", "#lists")], [{ text: "← Меню", callback_data: "m" }]]), editId);
  if (ls.length === 1) return listScreen(c, ls[0].id, editId);
  await show(c.chat, "<b>Списки</b>", kb([...ls.map((l) => [{ text: l.title, callback_data: "l:" + l.id }]), [{ text: "← Меню", callback_data: "m" }]]), editId);
}
async function listScreen(c: Ctx, id: string, editId?: number) {
  const ls = await visibleLists(c), l = ls.find((x) => x.id === id);
  if (!l) return listsScreen(c, editId);
  const { data: items } = await sb.from("list_items").select("id, text, done").eq("list_id", id).eq("done", false).order("created_at").limit(40);
  const rows: Btn[][] = (items || []).map((it) => [{ text: "☐ " + short(it.text, 40), callback_data: "li:" + it.id }]);
  rows.push([{ text: "＋ Додати", callback_data: "la:" + id }]);
  rows.push([{ text: ls.length > 1 ? "← Списки" : "← Меню", callback_data: ls.length > 1 ? "list" : "m" }]);
  const text = `<b>${esc(l.title)}</b>\n` + (items?.length ? "Натисніть пункт, щоб відмітити його." : "Усе куплено ✨");
  await show(c.chat, text, kb(rows), editId);
}
async function canTouchList(c: Ctx, listId: string) { return (await visibleLists(c)).some((l) => l.id === listId); }

// ───────── Обробка оновлень від Telegram ─────────
// deno-lint-ignore no-explicit-any
async function onMessage(m: any) {
  if (m.chat?.type !== "private") return;
  const chat = m.chat.id as number, text = String(m.text || "").trim();
  if (!text) return;
  const start = text.match(/^\/start(?:\s+(\S+))?/);
  if (start?.[1]) {
    const { data: claimed } = await sb.from("tg_link_codes").delete().eq("code", start[1]).gt("expires_at", new Date().toISOString()).select("user_id");
    const uid = claimed?.[0]?.user_id;
    if (!uid) return show(chat, "Посилання застаріло. Створіть нове в застосунку: ⚙️ → «Підключити Telegram».", kb([[app()]]));
    await sb.from("tg_links").delete().eq("chat_id", chat).neq("user_id", uid);
    const { error } = await sb.from("tg_links").upsert({ user_id: uid, chat_id: chat, username: m.from?.username || "", pending: "", linked_at: new Date().toISOString() }, { onConflict: "user_id" });
    if (error) throw error;
    const c = await ctxFor(chat);
    if (!c) return show(chat, "Telegram підключено ✅ Коли зʼявиться пара, тут буде все про вас двох.");
    await show(chat, `Telegram підключено ✅\nТепер сюди приходитимуть сповіщення про ${c.partner ? esc(c.partner.name) : "вашу пару"}, нагадування й котика.`);
    return menu(c);
  }
  const c = await ctxFor(chat);
  if (!c) {
    return show(chat, "🐾 <b>Вітаю в «Ми ❤️»!</b>\nЦе ваш затишний простір на двох: повідомлення, настрій, календар, спогади й спільний котик.\n\nНатисніть <b>«Відкрити»</b>, щоб увійти. А щоб сюди приходили сповіщення, у застосунку відкрийте ⚙️ → <b>«Підключити Telegram»</b>.", kb([[app("Відкрити")]]));
  }
  const cmd = text.startsWith("/") ? text.split(/[\s@]/)[0].toLowerCase() : "";
  if (cmd) {
    if (c.pending) await setPending(c, "");
    if (cmd === "/start" || cmd === "/menu") return menu(c);
    if (cmd === "/days") return show(chat, await daysText(c.cid), kb([[{ text: "← Меню", callback_data: "m" }]]));
    if (cmd === "/today") return show(chat, await todayText(c.cid), kb([[{ text: "← Меню", callback_data: "m" }]]));
    if (cmd === "/mood") return moodScreen(c);
    if (cmd === "/cat") return catScreen(c);
    if (cmd === "/list") return listsScreen(c);
    if (cmd === "/msg") { await setPending(c, "msg"); return show(chat, `Напишіть повідомлення для ${esc(c.partner?.name || "партнера")}:`, kb([[{ text: "Скасувати", callback_data: "m" }]])); }
    return menu(c);
  }
  // Текст без команди
  if (c.pending === "msg") {
    await setPending(c, "");
    if (!c.partner) return show(chat, "Партнер ще не приєднався до пари.");
    const { error } = await sb.from("messages").insert({ couple_id: c.cid, author_id: c.uid, text: short(text, 500) });
    if (error) throw error;
    return show(chat, `Надіслано ${esc(c.partner.name)} ❤️`, menuKb());
  }
  if (c.pending.startsWith("la:")) {
    const listId = c.pending.slice(3); await setPending(c, "");
    if (!(await canTouchList(c, listId))) return listsScreen(c);
    const parts = text.split(/[\n,;]+/).map((s) => short(s, 120)).filter(Boolean).slice(0, 30);
    if (parts.length) { const { error } = await sb.from("list_items").insert(parts.map((t) => ({ list_id: listId, text: t, added_by: c.uid }))); if (error) throw error; }
    return listScreen(c, listId);
  }
  await setPending(c, "say:" + short(text, 500));
  return show(chat, `Надіслати це ${esc(c.partner?.name || "партнеру")}?`, kb([[{ text: "Надіслати ❤️", callback_data: "say" }, { text: "Ні", callback_data: "m" }]]));
}

// deno-lint-ignore no-explicit-any
async function onCallback(q: any) {
  const chat = q.message?.chat?.id as number, mid = q.message?.message_id as number, data = String(q.data || "");
  const c = chat ? await ctxFor(chat) : null;
  let toast = "";
  try {
    if (!c) { toast = "Спершу підключіть Telegram у застосунку"; return; }
    if (c.pending && data !== "say") await setPending(c, "");
    if (data === "m") return await menu(c, mid);
    if (data === "d") return await show(chat, await daysText(c.cid), kb([[{ text: "← Меню", callback_data: "m" }]]), mid);
    if (data === "today") return await show(chat, await todayText(c.cid), kb([[{ text: "← Меню", callback_data: "m" }]]), mid);
    if (data === "mood") return await moodScreen(c, mid);
    if (data.startsWith("mood:")) { await setMood(c, data.slice(5)); toast = "Настрій збережено"; return await moodScreen(c, mid); }
    if (data === "cat") return await catScreen(c, mid);
    if (data.startsWith("cat:")) { const note = await catAction(c, data.slice(4)); return await catScreen(c, mid, note); }
    if (data === "list") return await listsScreen(c, mid);
    if (data.startsWith("l:")) return await listScreen(c, data.slice(2), mid);
    if (data.startsWith("li:")) {
      const { data: it } = await sb.from("list_items").select("id, list_id").eq("id", data.slice(3)).maybeSingle();
      if (it && await canTouchList(c, it.list_id)) { await sb.from("list_items").update({ done: true, done_by: c.uid }).eq("id", it.id); toast = "Відмічено ✓"; return await listScreen(c, it.list_id, mid); }
      return await listsScreen(c, mid);
    }
    if (data.startsWith("la:")) { await setPending(c, data); return await show(chat, "Напишіть, що додати (можна кілька через кому):", kb([[{ text: "Скасувати", callback_data: "l:" + data.slice(3) }]]), mid); }
    if (data === "msg") { await setPending(c, "msg"); return await show(chat, `Напишіть повідомлення для ${esc(c.partner?.name || "партнера")}:`, kb([[{ text: "Скасувати", callback_data: "m" }]]), mid); }
    if (data === "say") {
      const text = c.pending.startsWith("say:") ? c.pending.slice(4) : ""; await setPending(c, "");
      if (!text) return await menu(c, mid);
      if (!c.partner) return await show(chat, "Партнер ще не приєднався до пари.", menuKb(), mid);
      const { error } = await sb.from("messages").insert({ couple_id: c.cid, author_id: c.uid, text });
      if (error) throw error;
      return await show(chat, `Надіслано ${esc(c.partner.name)} ❤️`, menuKb(), mid);
    }
  } catch (e) { console.error(e); toast = "Не вдалося — спробуйте ще раз"; }
  finally { await tg("answerCallbackQuery", { callback_query_id: q.id, text: toast || undefined }); }
}

// ───────── Ранкове повідомлення ─────────
async function morning() {
  const { data: links } = await sb.from("tg_links").select("user_id, chat_id");
  let sent = 0;
  for (const l of links || []) {
    const c = await ctxFor(l.chat_id);
    if (!c) continue;
    const text = `☀️ <b>Доброго ранку, ${esc(c.me)}!</b>\n${await daysText(c.cid)}\n\n${await todayText(c.cid)}`;
    const r = await tg("sendMessage", { chat_id: l.chat_id, text, parse_mode: "HTML", reply_markup: menuKb() });
    if (r.ok) sent++;
    else if (r.error_code === 403) await sb.from("tg_links").delete().eq("chat_id", l.chat_id);   // бота заблокували
  }
  return sent;
}

// ───────── Вхід у мінізастосунок ─────────
async function webappLogin(initData: string) {
  const p = new URLSearchParams(initData), hash = p.get("hash");
  if (!hash) return null;
  p.delete("hash");
  const check = [...p.entries()].map(([k, v]) => `${k}=${v}`).sort().join("\n");
  const secret = await hmac(enc.encode("WebAppData"), TOKEN);
  if (hex(await hmac(new Uint8Array(secret), check)) !== hash) return null;
  if (Date.now() / 1000 - Number(p.get("auth_date") || 0) > 86400) return null;
  const tgUser = JSON.parse(p.get("user") || "{}");
  const { data: l } = await sb.from("tg_links").select("user_id").eq("chat_id", tgUser.id).maybeSingle();
  if (!l) return { linked: false };
  const { data: u } = await sb.auth.admin.getUserById(l.user_id);
  if (!u?.user?.email) return { linked: false };
  const { data, error } = await sb.auth.admin.generateLink({ type: "magiclink", email: u.user.email });
  if (error) throw error;
  return { linked: true, token_hash: data.properties.hashed_token };
}

async function pushSecret() {
  const { data } = await sb.from("push_config").select("secret").eq("id", 1).single();
  return data?.secret as string;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (!TOKEN) return json({ error: "TELEGRAM_BOT_TOKEN не задано в секретах функцій" }, 500);
  try {
    const url = new URL(req.url);
    if (url.searchParams.get("setup")) {
      const hook = `${SB_URL}/functions/v1/tg`;
      const a = await tg("setWebhook", { url: hook, secret_token: await hookSecret(), allowed_updates: ["message", "callback_query"], drop_pending_updates: true });
      await tg("setMyCommands", { commands: [
        { command: "menu", description: "Меню" }, { command: "days", description: "Скільки днів разом" }, { command: "today", description: "Що сьогодні" },
        { command: "mood", description: "Настрій дня" }, { command: "cat", description: "Котик" }, { command: "list", description: "Списки" }, { command: "msg", description: "Написати партнеру" },
      ] });
      await tg("setChatMenuButton", { menu_button: { type: "web_app", text: "Відкрити", web_app: { url: APP } } });
      // Імʼя й описи, які Telegram показує в профілі бота та на порожньому чаті
      await tg("setMyName", { name: "Ми ❤️" });
      await tg("setMyShortDescription", { short_description: "Затишний простір для вас двох: повідомлення, настрій, спогади й котик 🐾" });
      await tg("setMyDescription", { description: "🐾 Вітаю в «Ми ❤️»!\n\nЦе ваш затишний простір на двох: повідомлення, настрій дня, календар, нагадування, списки, спогади й спільний котик.\n\nНатисніть «Почати», а потім «Відкрити»." });
      return json({ webhook: a.ok, bot: await username(), error: a.ok ? undefined : a.description, token_format_ok: /^\d{6,}:[\w-]{30,}$/.test(TOKEN) });
    }

    const hdr = req.headers.get("x-telegram-bot-api-secret-token");
    if (hdr) {
      if (hdr !== await hookSecret()) return json({ error: "forbidden" }, 403);
      const upd = await req.json();
      try {
        if (upd.message) await onMessage(upd.message);
        else if (upd.callback_query) await onCallback(upd.callback_query);
      } catch (e) {
        console.error(e);
        const chat = upd.message?.chat?.id; if (chat) await tg("sendMessage", { chat_id: chat, text: "Щось пішло не так. Спробуйте ще раз." });
      }
      return json({ ok: true });   // Telegram не повторює оновлення, якщо відповідь 200
    }

    const body = await req.json().catch(() => ({}));
    if (body.kind === "link") {
      const token = (req.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "");
      const { data, error } = await sb.auth.getUser(token);
      if (error || !data.user) return json({ error: "unauthorized" }, 401);
      const code = hex(crypto.getRandomValues(new Uint8Array(12)).buffer);
      await sb.from("tg_link_codes").delete().eq("user_id", data.user.id);
      const ins = await sb.from("tg_link_codes").insert({ code, user_id: data.user.id, expires_at: new Date(Date.now() + 15 * 60e3).toISOString() });
      if (ins.error) throw ins.error;
      const name = await username();
      return json({ url: `https://t.me/${name}?start=${code}`, bot: name });
    }
    if (body.kind === "webapp_login") {
      const r = await webappLogin(String(body.initData || ""));
      return r ? json(r) : json({ error: "bad initData" }, 401);
    }
    if (body.kind === "morning") {
      if (req.headers.get("x-push-secret") !== await pushSecret()) return json({ error: "forbidden" }, 403);
      return json({ sent: await morning() });
    }
    return json({ ok: true });
  } catch (e) {
    console.error(e);
    return json({ error: String((e as Error)?.message || e) }, 500);
  }
});
