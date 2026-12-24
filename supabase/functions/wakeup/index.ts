// ウェイクアップタイマーの Supabase Edge Function `wakeup`
//
// 毎朝5:30にライトがついてから、体を起こすまで何分かかったかを記録する。
//
// Apple Watch のショートカット「起きた」から:
//   POST、ヘッダー x-wakeup-key が wu_config.shortcut_key と同じときだけ、今の時刻を記録する。
//   10分以内に2回押しても1回分だけ残す。返事は短い文字（ショートカットが表示する）。
// アプリから（ログイン済み・ALLOWED_EMAIL のアカウントのみ）:
//   list（記録を読む）/ add（時刻を手で入れる）/ remove（消す）/ key（ショートカット用の合言葉を見る）/ rotate（合言葉を作り直す）
// 使うシークレット: ALLOWED_EMAIL（ほかのアプリと共通）
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-wakeup-key",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json; charset=utf-8" } });
const text = (body: string, status = 200) =>
  new Response(body, { status, headers: { ...CORS, "Content-Type": "text/plain; charset=utf-8" } });

const norm = (k: string) => k.toUpperCase().replace(/[^A-Z0-9]/g, "");
function env(name: string): string {
  for (const [k, v] of Object.entries(Deno.env.toObject())) {
    if (norm(k) === norm(name)) return v.trim().replace(/^["']|["']$/g, "").trim();
  }
  return "";
}
const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });

async function config(key: string) {
  const { data } = await admin.from("wu_config").select("value").eq("key", key).maybeSingle();
  return data?.value ?? "";
}
function sameKey(a: string, b: string) {
  if (!a || !b || a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}

// 日本時間の「HH:MM」と、その日のライト（既定 5:30）から何分か
const JST = 9 * 3600_000;
const hhmm = (d: Date) => new Date(d.getTime() + JST).toISOString().slice(11, 16);
function minutesFromLight(d: Date, light: string) {
  const [h, m] = (light || "05:30").split(":").map(Number);
  const j = new Date(d.getTime() + JST);
  return Math.round((j.getUTCHours() * 60 + j.getUTCMinutes() + j.getUTCSeconds() / 60) - (h * 60 + m));
}

async function requireUser(req: Request) {
  const token = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
  if (!token) return null;
  const { data, error } = await admin.auth.getUser(token);
  if (error || !data?.user) return null;
  const allowed = env("ALLOWED_EMAIL").toLowerCase().split(",").map((x) => x.trim()).filter(Boolean);
  if (!allowed.includes((data.user.email ?? "").toLowerCase())) return null;
  return data.user;
}

// ── ショートカット「起きた」 ──
async function fromShortcut(req: Request) {
  const given = (req.headers.get("x-wakeup-key") ?? "").trim();
  if (!sameKey(given, await config("shortcut_key"))) return text("合言葉が違います。アプリの設定にある合言葉を入れ直してください", 401);
  const now = new Date();
  const light = await config("light_time");
  const { data: recent } = await admin.from("wu_wakeups").select("woke_at")
    .gte("woke_at", new Date(now.getTime() - 10 * 60_000).toISOString()).limit(1);
  if (recent?.length) {
    const t = new Date(recent[0].woke_at);
    return text(`${hhmm(t)}にもう記録してあります`);
  }
  const { error } = await admin.from("wu_wakeups").insert({ woke_at: now.toISOString(), source: "watch" });
  if (error) return text("記録できませんでした: " + error.message, 500);
  const min = minutesFromLight(now, light);
  const tail = min >= 0 && min < 180 ? `（ライトから${min}分）` : "";
  return text(`${hhmm(now)} 起きた${tail}`);
}

// ── アプリ ──
async function fromApp(req: Request) {
  if (!(await requireUser(req))) return json({ error: "ログインしてください" }, 401);
  const body = await req.json().catch(() => ({}));
  const action = String(body.action ?? "");
  if (action === "list") {
    const since = new Date(Date.now() - 120 * 86400_000).toISOString();
    const { data, error } = await admin.from("wu_wakeups").select("id, woke_at, source")
      .gte("woke_at", since).order("woke_at", { ascending: false }).limit(500);
    if (error) throw error;
    return json({ items: data ?? [], light: (await config("light_time")) || "05:30" });
  }
  if (action === "add") {
    const at = new Date(String(body.at ?? ""));
    if (isNaN(at.getTime())) throw new Error("時刻を入れてください");
    if (at.getTime() > Date.now() + 60_000) throw new Error("これからの時刻は入れられません");
    const { error } = await admin.from("wu_wakeups").insert({ woke_at: at.toISOString(), source: "manual" });
    if (error) throw error;
    return json({ ok: true });
  }
  if (action === "remove") {
    const { error } = await admin.from("wu_wakeups").delete().eq("id", Number(body.id));
    if (error) throw error;
    return json({ ok: true });
  }
  if (action === "key") return json({ key: await config("shortcut_key") });
  if (action === "rotate") {
    const b = crypto.getRandomValues(new Uint8Array(24));
    const key = [...b].map((x) => x.toString(16).padStart(2, "0")).join("");
    const { error } = await admin.from("wu_config").upsert({ key: "shortcut_key", value: key });
    if (error) throw error;
    return json({ key });
  }
  return json({ error: "不明な操作です" }, 400);
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return text("POSTで呼んでください", 405);
  try {
    if (req.headers.get("x-wakeup-key") !== null) return await fromShortcut(req);
    return await fromApp(req);
  } catch (e) {
    return json({ error: e instanceof Error ? e.message : String(e) }, 500);
  }
});
