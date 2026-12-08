import { createClient } from "npm:@supabase/supabase-js@2.45.4";
import webpush from "npm:web-push@3.6.7";

// Надсилає push-сповіщення парі. Виклики:
//  {kind:'test'} + Authorization: Bearer <JWT користувача>  — тестове сповіщення собі
//  {kind:'row', table, record} + x-push-secret                — з тригера бази (нові записи, реакції, капсули)
//  {kind:'due'} + x-push-secret                               — щохвилини з pg_cron (нагадування)
//  {kind:'pet', pet_id, need} + x-push-secret                 — котик кличе (pg_cron, раз на 15 хв)
// Кожне сповіщення також іде в Telegram тим, хто привʼязав бота (таблиця tg_links, секрет TELEGRAM_BOT_TOKEN).

const sb = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
  auth: { persistSession: false, autoRefreshToken: false },
});
const TG_TOKEN = (Deno.env.get("TELEGRAM_BOT_TOKEN") || "").trim().replace(/^["']|["']$/g, "").replace(/^bot/i, "").trim();
const APP = "https://bugsbuuny111-arch.github.io/Test1/";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (b: unknown, s = 200) =>
  new Response(JSON.stringify(b), { status: s, headers: { ...cors, "Content-Type": "application/json" } });

// deno-lint-ignore no-explicit-any
let cfg: any = null;
async function getCfg() {
  if (cfg) return cfg;
  const { data, error } = await sb.from("push_config").select("*").eq("id", 1).single();
  if (error) throw error;
  webpush.setVapidDetails(data.vapid_subject, data.vapid_public, data.vapid_private);
  cfg = data;
  return cfg;
}

const short = (t: string | null | undefined, n = 140) => {
  const s = (t || "").trim();
  return s.length > n ? s.slice(0, n - 1) + "…" : s;
};
const fmtDate = (d: string) => {
  const [y, m, dd] = String(d).split("-");
  return `${dd}.${m}.${y}`;
};
const escHtml = (s: unknown) => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

// Те саме сповіщення — у Telegram, з кнопкою, що відкриває потрібний екран у мінізастосунку
// deno-lint-ignore no-explicit-any
async function sendTg(userIds: string[], payload: Record<string, any>) {
  if (!TG_TOKEN || !userIds.length) return 0;
  const { data: links } = await sb.from("tg_links").select("chat_id").in("user_id", userIds);
  const path = String(payload.url || "./").replace(/^\.\//, "");
  const buttons = [[{ text: "Відкрити", web_app: { url: APP + path } }]];
  if (payload.tag === "pet-need") buttons.unshift([{ text: "Котик у чаті", callback_data: "cat" }]);
  let sent = 0;
  await Promise.all((links || []).map(async (l) => {
    try {
      const r = await fetch(`https://api.telegram.org/bot${TG_TOKEN}/sendMessage`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ chat_id: l.chat_id, text: `<b>${escHtml(payload.title)}</b>\n${escHtml(payload.body)}`, parse_mode: "HTML", reply_markup: { inline_keyboard: buttons } }),
      });
      const j = await r.json();
      if (j.ok) sent++;
      else if (j.error_code === 403) await sb.from("tg_links").delete().eq("chat_id", l.chat_id);   // бота заблокували
      else console.error("tg failed", j.description);
    } catch (e) { console.error("tg failed", e); }
  }));
  return sent;
}

// deno-lint-ignore no-explicit-any
async function sendTo(userIds: string[], payload: Record<string, any>) {
  if (!userIds.length) return 0;
  const tgSent = sendTg(userIds, payload).catch((e) => { console.error(e); return 0; });
  const { data: subs, error } = await sb.from("push_subscriptions").select("*").in("user_id", userIds);
  if (error) throw error;
  let sent = 0;
  await Promise.all((subs || []).map(async (s) => {
    try {
      await webpush.sendNotification(
        { endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } },
        JSON.stringify(payload),
        { TTL: 60 * 60 * 24, urgency: "high" },
      );
      sent++;
    } catch (e) {
      // deno-lint-ignore no-explicit-any
      const err = e as any;
      const code = err?.statusCode;
      if (code === 404 || code === 410) await sb.from("push_subscriptions").delete().eq("id", s.id);
      else console.error("push failed", code, err?.body || err?.message);
    }
  }));
  return sent + await tgSent;
}

async function members(coupleId: string) {
  const { data } = await sb.from("couple_members").select("user_id, display_name").eq("couple_id", coupleId);
  return data || [];
}

const MOOD: Record<string, string> = { love: "🥰 закоханий настрій", good: "😊 гарний настрій", meh: "😐 так собі", tired: "😴 втомлений(а)", sad: "😔 сумно", angry: "😤 не в гуморі" };
const NEED: Record<string, (n: string) => string> = {
  food: (n) => `🍽️ ${n} голодний — погодуйте мене!`,
  water: (n) => `💧 ${n} хоче пити`,
  mood: (n) => `🥺 ${n} сумує — пограйтеся зі мною`,
  clean: (n) => `🛁 ${n} брудненький — час купатися`,
  energy: (n) => `😴 ${n} дуже втомився — вкладіть мене спати`,
  health: (n) => `🤒 ${n} погано почувається — потрібна турбота`,
};

// deno-lint-ignore no-explicit-any
function rowPayload(table: string, r: any, name: string) {
  switch (table) {
    case "messages":
      return { title: `${name} ❤️`, body: short(r.text), tag: "msg", url: "./#home" };
    case "photos":
      return { title: name, body: "Додав(ла) нове фото 📷", tag: "photos", url: "./#photos" };
    case "notes":
      return { title: `${name}: нова нотатка`, body: short(r.title || r.body) || "Без назви", tag: `note-${r.id}`, url: "./#notes" };
    case "events":
      return { title: "Нова подія в календарі", body: `${short(r.title, 80)} — ${fmtDate(r.date)} (${name})`, tag: `ev-${r.id}`, url: "./#cal" };
    case "reminders":
      return { title: `${name} додав(ла) нагадування`, body: short(r.text), tag: `remnew-${r.id}`, url: "./#rem" };
    case "pets":
      return { title: `${name} завів(ла) улюбленця 🐾`, body: `${r.kind === "cat" ? "Котик" : "Песик"} ${short(r.name, 30)}${r.breed ? " · " + short(r.breed, 40) : ""}`, tag: "pet", url: "./#pet" };
    case "capsules":
      return { title: `${name} заклав(ла) капсулу часу 💌`, body: `Відкриється ${fmtDate(r.open_at)}. До того часу — секрет 🔒`, tag: `cap-new`, url: "./#mem" };
    case "capsule_open":
      return { title: "💌 Капсула часу відкрилась", body: `Від ${name}: «${short(r.title, 70)}»`, tag: "cap-open", url: "./#mem" };
    case "reactions":
      return { title: `${name} ${r.emoji}`, body: `на «${short(r.text, 80)}»`, tag: "react", url: "./#home" };
    case "moods":
      return { title: `Настрій ${name}`, body: `Сьогодні: ${MOOD[r.mood] || r.mood}${r.note ? " — " + short(r.note, 80) : ""}`, tag: "mood", url: "./#home" };
  }
  return null;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  try {
    const c = await getCfg();
    const body = await req.json().catch(() => ({}));

    if (body.kind === "test") {
      const token = (req.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "");
      const { data, error } = await sb.auth.getUser(token);
      if (error || !data.user) return json({ error: "unauthorized" }, 401);
      const { count } = await sb.from("push_subscriptions").select("id", { count: "exact", head: true }).eq("user_id", data.user.id);
      const sent = await sendTo([data.user.id], { title: "Ми ❤️", body: "Сповіщення працюють 💕", tag: "test", url: "./#home" });
      return json({ devices: count || 0, sent });
    }

    if (req.headers.get("x-push-secret") !== c.secret) return json({ error: "forbidden" }, 403);

    if (body.kind === "row") {
      const r = body.record || {};
      if (!r.couple_id || !r.author_id) return json({ skipped: true });
      const ms = await members(r.couple_id);
      const name = ms.find((m) => m.user_id === (r.by || r.author_id))?.display_name || "Партнер";
      const targets = ms.filter((m) => m.user_id !== r.author_id).map((m) => m.user_id);
      const p = rowPayload(body.table, r, name);
      if (!p) return json({ skipped: true });
      return json({ sent: await sendTo(targets, p) });
    }

    if (body.kind === "pet") {
      const now = new Date();
      const cutoff = new Date(now.getTime() - 5.5 * 3600 * 1000).toISOString();
      const { data: claimed } = await sb.from("pets").update({ alert_at: now.toISOString() })
        .eq("id", body.pet_id).or(`alert_at.is.null,alert_at.lt.${cutoff}`).select("id, couple_id, name");
      const pet = claimed?.[0];
      if (!pet) return json({ skipped: true });
      const ms = await members(pet.couple_id);
      const n = short(pet.name, 30) || "Котик";
      const msg = (NEED[body.need] || NEED.mood)(n);
      return json({ sent: await sendTo(ms.map((m) => m.user_id), { title: `${n} кличе вас 🐾`, body: msg, tag: "pet-need", url: `./pet.html?name=${encodeURIComponent(n)}` }) });
    }

    if (body.kind === "due") {
      const now = new Date();
      const { data: due, error } = await sb.from("reminders").select("*")
        .lte("remind_at", now.toISOString()).is("notified_at", null).eq("done", false).limit(100);
      if (error) throw error;
      let sent = 0;
      for (const r of due || []) {
        const { data: claimed } = await sb.from("reminders").update({ notified_at: now.toISOString() })
          .eq("id", r.id).is("notified_at", null).select("id");
        if (!claimed?.length) continue;
        if (now.getTime() - Date.parse(r.remind_at) > 24 * 3600 * 1000) continue;
        const ms = await members(r.couple_id);
        sent += await sendTo(ms.map((m) => m.user_id), { title: "⏰ Нагадування", body: short(r.text), tag: `rem-${r.id}`, url: "./#rem" });
      }
      return json({ due: (due || []).length, sent });
    }

    return json({ ok: true });
  } catch (e) {
    console.error(e);
    return json({ error: String((e as Error)?.message || e) }, 500);
  }
});
