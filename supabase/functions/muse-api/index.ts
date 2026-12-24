// «Ми ❤️» — API для зовнішніх асистентів (Muse). Авторизація: Authorization: Bearer mi_…
import { createClient } from "jsr:@supabase/supabase-js@2";

const sb = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
const CORS = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, content-type", "Access-Control-Allow-Methods": "GET, POST, PATCH, DELETE, OPTIONS" };
const json = (b: unknown, s = 200) => new Response(JSON.stringify(b, null, 1), { status: s, headers: { ...CORS, "Content-Type": "application/json; charset=utf-8" } });
const err = (s: number, m: string) => json({ error: m }, s);

const CATS: [string, RegExp][] = [
  ["Овочі й фрукти", /картопл|цибул|морк|помідор|томат|огір|банан|ябл|апельсин|мандарин|лимон|капуст|часник|перец|перц|зелен|кріп|петрушк|ягод|виноград|груш|авокадо|кабач|буряк|гриб|салат|шпинат|ківі|персик|слив/i],
  ["Молочне й яйця", /молок|сир|кефір|йогурт|масл[оа] верш|вершк|сметан|ряжанк|творог|яйц|моцарел|бринз/i],
  ["М’ясо й риба", /курк|кури|філе|свинин|ялович|фарш|ковбас|сосиск|риб|лосос|шинк|бекон|індич|креветк|тунець|оселед/i],
  ["Хліб і випічка", /хліб|батон|булк|лаваш|багет|печив|торт|круасан|тісто/i],
  ["Бакалія", /рис|гречк|макарон|спагет|борошн|цукор|сіль|олі[яї]|кав[аиу]|чай|круп|вівсян|консерв|соус|кетчуп|майонез|спеці|мед|горіх|пластівц|квасол|оцет/i],
  ["Напої", /вод[аиу]|сік|соки|пиво|вин[оа]|кола|лимонад|шампанськ|мінерал/i],
  ["Солодке", /шоколад|цукерк|морозив|зефір|мармелад|вафл|чипс/i],
  ["Побут і гігієна", /папір|паперов|мил[оа]|шампун|порош|губк|пакет|серветк|зубн|гель|прокладк|дезодор|засіб|рушник|фольг|плівк|батарей|лампочк/i],
  ["Для котика", /корм|наповнювач|котик|кота|кіт|ласощ/i],
];
const catOf = (t: string) => (CATS.find(([, re]) => re.test(t)) || ["Інше"])[0];
const split = (v: unknown) => (Array.isArray(v) ? v.map(String).join("\n") : String(v ?? "")).split(/[\n,;]+/).map(x => x.replace(/^[\s\-•*·\d.)\]]+/, "").trim()).filter(Boolean).slice(0, 60).map(x => x.slice(0, 120));
const MOODS = ["love", "good", "meh", "tired", "sad", "angry"];

async function sha256(s: string) {
  const b = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s)));
  return [...b].map(x => x.toString(16).padStart(2, "0")).join("");
}
const must = <T>(r: { data: T; error: { message: string } | null }) => { if (r.error) throw new Error(r.error.message); return r.data; };

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: CORS });
  try {
    const url = new URL(req.url);
    const path = url.pathname.replace(/^.*?\/muse-api/, "").replace(/\/+$/, "") || "/";
    const seg = path.split("/").filter(Boolean);
    const m = req.method;

    const tok = (req.headers.get("authorization") || "").replace(/^Bearer\s+/i, "").trim() || (req.headers.get("x-api-key") || "").trim();
    if (!/^mi_[0-9a-f]{48}$/.test(tok)) return err(401, "Потрібен ключ: Authorization: Bearer mi_…");
    const key = must(await sb.from("api_keys").select("id,couple_id,user_id").eq("key_hash", await sha256(tok)).maybeSingle()) as { id: string; couple_id: string; user_id: string } | null;
    if (!key) return err(401, "Ключ недійсний або відкликаний");
    const C = key.couple_id, U = key.user_id;
    sb.from("api_keys").update({ last_used_at: new Date().toISOString() }).eq("id", key.id).then(() => {});

    const body = m === "POST" || m === "PATCH" ? await req.json().catch(() => ({})) : {};
    const members = must(await sb.from("couple_members").select("user_id,display_name").eq("couple_id", C)) as { user_id: string; display_name: string }[];
    const nameOf = (id: string | null) => members.find(x => x.user_id === id)?.display_name || null;
    const visibleList = async (id: string) => {
      const l = must(await sb.from("lists").select("*").eq("id", id).eq("couple_id", C).maybeSingle()) as Record<string, unknown> | null;
      return l && (!l.hidden || l.author_id === U) ? l : null;
    };

    // ── Огляд
    if (seg.length === 0 && m === "GET") {
      const c = must(await sb.from("couples").select("start_date").eq("id", C).single()) as { start_date: string | null };
      const days = c.start_date ? Math.floor((Date.now() - Date.parse(c.start_date)) / 864e5) : null;
      return json({ app: "Ми ❤️", you: nameOf(U), partner: members.find(x => x.user_id !== U)?.display_name || null, together_since: c.start_date, days_together: days,
        endpoints: ["GET /lists", "GET /lists/{id}", "POST /lists", "POST /lists/{id}/items", "PATCH /items/{id}", "DELETE /items/{id}", "GET /reminders", "POST /reminders", "PATCH /reminders/{id}", "GET /events", "POST /events", "GET /notes", "POST /notes", "GET /moods", "POST /moods", "GET /messages", "POST /messages"] });
    }

    // ── Списки
    if (seg[0] === "lists") {
      if (seg.length === 1 && m === "GET") {
        const ls = (must(await sb.from("lists").select("id,title,kind,hidden,author_id,updated_at").eq("couple_id", C).order("updated_at", { ascending: false })) as Record<string, unknown>[]).filter(l => !l.hidden || l.author_id === U);
        const its = ls.length ? must(await sb.from("list_items").select("list_id,done").in("list_id", ls.map(l => l.id as string))) as { list_id: string; done: boolean }[] : [];
        return json(ls.map(l => { const it = its.filter(i => i.list_id === l.id); return { id: l.id, title: l.title, kind: l.kind, private: !!l.hidden, items: it.length, left: it.filter(i => !i.done).length }; }));
      }
      if (seg.length === 1 && m === "POST") {
        const title = String(body.title || "").trim().slice(0, 80);
        if (!title) return err(400, "title обов’язковий");
        const kind = body.kind === "check" ? "check" : "shop";
        const l = must(await sb.from("lists").insert({ couple_id: C, author_id: U, title, kind, hidden: !!body.private }).select("id,title,kind").single()) as { id: string; kind: string };
        const arr = split(body.items);
        if (arr.length) must(await sb.from("list_items").insert(arr.map(t => ({ list_id: l.id, text: t, category: kind === "shop" ? catOf(t) : "", added_by: U }))));
        return json({ ...l, added: arr.length }, 201);
      }
      const L = seg[1] ? await visibleList(seg[1]) : null;
      if (!L) return err(404, "Список не знайдено");
      if (seg.length === 2 && m === "GET") {
        const it = must(await sb.from("list_items").select("id,text,category,done,created_at").eq("list_id", L.id).order("created_at")) as Record<string, unknown>[];
        return json({ id: L.id, title: L.title, kind: L.kind, private: !!L.hidden, items: it });
      }
      if (seg.length === 3 && seg[2] === "items" && m === "POST") {
        const arr = split(body.text ?? body.items);
        if (!arr.length) return err(400, "text обов’язковий (можна через кому)");
        const rows = must(await sb.from("list_items").insert(arr.map(t => ({ list_id: L.id, text: t, category: L.kind === "shop" ? catOf(t) : "", added_by: U }))).select("id,text,category")) as unknown[];
        await sb.from("lists").update({ updated_at: new Date().toISOString() }).eq("id", L.id);
        return json({ added: rows }, 201);
      }
      return err(405, "Метод не підтримується");
    }
    if (seg[0] === "items" && seg[1]) {
      const it = must(await sb.from("list_items").select("id,list_id,done").eq("id", seg[1]).maybeSingle()) as { id: string; list_id: string; done: boolean } | null;
      if (!it || !(await visibleList(it.list_id))) return err(404, "Пункт не знайдено");
      if (m === "PATCH") {
        const done = typeof body.done === "boolean" ? body.done : !it.done;
        must(await sb.from("list_items").update({ done, done_by: done ? U : null }).eq("id", it.id));
        return json({ id: it.id, done });
      }
      if (m === "DELETE") { must(await sb.from("list_items").delete().eq("id", it.id)); return json({ deleted: it.id }); }
      return err(405, "Метод не підтримується");
    }

    // ── Нагадування
    if (seg[0] === "reminders") {
      if (seg.length === 1 && m === "GET") {
        let qy = sb.from("reminders").select("id,text,remind_at,done,author_id").eq("couple_id", C).order("remind_at", { ascending: true, nullsFirst: false }).limit(100);
        if (url.searchParams.get("all") !== "1") qy = qy.eq("done", false);
        return json((must(await qy) as Record<string, unknown>[]).map(r => ({ ...r, author: nameOf(r.author_id as string) })));
      }
      if (seg.length === 1 && m === "POST") {
        const text = String(body.text || "").trim().slice(0, 200);
        if (!text) return err(400, "text обов’язковий");
        let at: string | null = null;
        if (body.remind_at) { const t = Date.parse(String(body.remind_at)); if (isNaN(t)) return err(400, "remind_at має бути ISO 8601, напр. 2026-12-25T18:00:00+01:00"); at = new Date(t).toISOString(); }
        return json(must(await sb.from("reminders").insert({ couple_id: C, author_id: U, text, remind_at: at }).select("id,text,remind_at").single()), 201);
      }
      if (seg.length === 2 && (m === "PATCH" || m === "DELETE")) {
        const r = must(await sb.from("reminders").select("id,done").eq("id", seg[1]).eq("couple_id", C).maybeSingle()) as { id: string; done: boolean } | null;
        if (!r) return err(404, "Нагадування не знайдено");
        if (m === "DELETE") { must(await sb.from("reminders").delete().eq("id", r.id)); return json({ deleted: r.id }); }
        const done = typeof body.done === "boolean" ? body.done : !r.done;
        must(await sb.from("reminders").update({ done }).eq("id", r.id));
        return json({ id: r.id, done });
      }
      return err(405, "Метод не підтримується");
    }

    // ── Події
    if (seg[0] === "events") {
      if (m === "GET") return json(must(await sb.from("events").select("id,title,date,kind,yearly").eq("couple_id", C).order("date")));
      if (m === "POST") {
        const title = String(body.title || "").trim().slice(0, 120);
        if (!title || !/^\d{4}-\d{2}-\d{2}$/.test(String(body.date || ""))) return err(400, "Потрібні title і date (YYYY-MM-DD)");
        const kind = ["event", "anniversary", "moment"].includes(body.kind) ? body.kind : "event";
        return json(must(await sb.from("events").insert({ couple_id: C, author_id: U, title, date: body.date, kind, yearly: !!body.yearly }).select("id,title,date,kind,yearly").single()), 201);
      }
      return err(405, "Метод не підтримується");
    }

    // ── Нотатки
    if (seg[0] === "notes") {
      if (m === "GET") return json(must(await sb.from("notes").select("id,title,body,updated_at").eq("couple_id", C).order("updated_at", { ascending: false }).limit(50)));
      if (m === "POST") {
        const title = String(body.title || "").trim().slice(0, 120), text = String(body.body || "").slice(0, 5000);
        if (!title && !text) return err(400, "Потрібні title або body");
        return json(must(await sb.from("notes").insert({ couple_id: C, author_id: U, title, body: text, updated_by: U }).select("id,title").single()), 201);
      }
      return err(405, "Метод не підтримується");
    }

    // ── Настрій
    if (seg[0] === "moods") {
      if (m === "GET") {
        const from = new Date(Date.now() - 7 * 864e5).toISOString().slice(0, 10);
        return json((must(await sb.from("moods").select("day,mood,note,author_id").eq("couple_id", C).gte("day", from).order("day", { ascending: false })) as Record<string, unknown>[]).map(x => ({ day: x.day, who: nameOf(x.author_id as string), mood: x.mood, note: x.note })));
      }
      if (m === "POST") {
        if (!MOODS.includes(body.mood)) return err(400, "mood: " + MOODS.join(" | "));
        const day = new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Warsaw" });
        const note = String(body.note || "").slice(0, 120);
        must(await sb.from("moods").upsert({ couple_id: C, author_id: U, day, mood: body.mood, note, updated_at: new Date().toISOString() }, { onConflict: "author_id,day" }));
        return json({ day, mood: body.mood, note }, 201);
      }
      return err(405, "Метод не підтримується");
    }

    // ── Повідомлення
    if (seg[0] === "messages") {
      if (m === "GET") {
        const lim = Math.min(50, Math.max(1, Number(url.searchParams.get("limit")) || 20));
        return json((must(await sb.from("messages").select("id,text,created_at,author_id").eq("couple_id", C).order("created_at", { ascending: false }).limit(lim)) as Record<string, unknown>[]).map(x => ({ id: x.id, from: nameOf(x.author_id as string), text: x.text, at: x.created_at })));
      }
      if (m === "POST") {
        const text = String(body.text || "").trim().slice(0, 500);
        if (!text) return err(400, "text обов’язковий");
        return json(must(await sb.from("messages").insert({ couple_id: C, author_id: U, text }).select("id,text,created_at").single()), 201);
      }
      return err(405, "Метод не підтримується");
    }

    return err(404, "Невідомий шлях. GET / — список можливостей");
  } catch (e) {
    console.error(e);
    return err(500, "Помилка сервера: " + (e instanceof Error ? e.message : String(e)));
  }
});
