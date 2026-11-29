/**
 * Pulse Calendar API (Cloudflare Pages Functions + D1)
 *
 *  POST /api/signup   {id, password}        -> {id, token}
 *  POST /api/login    {id, password}        -> {id, token}
 *  POST /api/logout                         -> {ok}
 *  GET  /api/me                             -> {id, photo}
 *  GET  /api/data                           -> {state}
 *  PUT  /api/data     {state}               -> {ok, updated}
 *  POST /api/extract  {images:[{media_type,data}], month:"YYYY-MM"} -> {events, tasks, dropped, notes}
 *
 * Every data route is scoped to the user resolved from the bearer token, so one
 * account can never read or write another account's calendar.
 */
import Anthropic from "@anthropic-ai/sdk";

const enc = new TextEncoder();
const PBKDF2_ITER = 100000;
const SESSION_DAYS = 30;
const DAILY_PHOTO_LIMIT = 20;
const MAX_STATE_BYTES = 2_000_000;
const MAX_PHOTO_BYTES = 15_000_000;
const ID_RX = /^[a-z0-9_]{3,20}$/;
const DROP_RX = /목표|달성/;
const DATE_RX = /^\d{4}-\d{2}-\d{2}$/;
const TIME_RX = /^([01]\d|2[0-3]):[0-5]\d$/;
const IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp", "image/gif"];

class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

const json = (data, status = 200) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
  });

const hex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
const sha256 = async (s) => hex(await crypto.subtle.digest("SHA-256", enc.encode(s)));

async function pbkdf2(password, saltHex) {
  const key = await crypto.subtle.importKey("raw", enc.encode(password), "PBKDF2", false, ["deriveBits"]);
  const salt = new Uint8Array(saltHex.match(/../g).map((h) => parseInt(h, 16)));
  const bits = await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt, iterations: PBKDF2_ITER }, key, 256);
  return hex(bits);
}

function safeEqual(a, b) {
  if (a.length !== b.length) return false;
  let r = 0;
  for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return r === 0;
}

async function readJson(request, maxBytes) {
  const text = await request.text();
  if (text.length > maxBytes) throw new HttpError(413, "보낸 데이터가 너무 커요.");
  try { return JSON.parse(text); } catch { throw new HttpError(400, "잘못된 요청이에요."); }
}

function credentials(body) {
  const id = String(body?.id ?? "").trim().toLowerCase();
  const password = String(body?.password ?? "");
  if (!ID_RX.test(id)) throw new HttpError(400, "ID는 영문 소문자·숫자·밑줄(_)로 3~20자여야 해요.");
  if (password.length < 8 || password.length > 128) throw new HttpError(400, "비밀번호는 8자 이상이어야 해요.");
  return { id, password };
}

async function createSession(db, userId) {
  const token = hex(crypto.getRandomValues(new Uint8Array(32)));
  const now = Date.now();
  await db.batch([
    db.prepare("DELETE FROM sessions WHERE user_id = ? AND expires < ?").bind(userId, now),
    db.prepare("INSERT INTO sessions (token_hash, user_id, expires) VALUES (?, ?, ?)")
      .bind(await sha256(token), userId, now + SESSION_DAYS * 864e5),
  ]);
  return token;
}

function bearer(request) {
  const m = (request.headers.get("authorization") || "").match(/^Bearer ([a-f0-9]{64})$/);
  return m ? m[1] : null;
}

async function currentUser(request, db) {
  const token = bearer(request);
  if (!token) return null;
  const row = await db.prepare("SELECT user_id, expires FROM sessions WHERE token_hash = ?").bind(await sha256(token)).first();
  if (!row || row.expires < Date.now()) return null;
  return row.user_id;
}

const kstToday = () => new Date(Date.now() + 9 * 36e5).toISOString().slice(0, 10);

/* ---------------- photo extraction (Claude vision) ---------------- */

const EXTRACT_SCHEMA = {
  type: "object",
  properties: {
    events: {
      type: "array",
      items: {
        type: "object",
        properties: {
          date: { type: "string" },
          start: { type: "string" },
          end: { type: "string" },
          title: { type: "string" },
        },
        required: ["date", "start", "end", "title"],
        additionalProperties: false,
      },
    },
    tasks: {
      type: "array",
      items: {
        type: "object",
        properties: { title: { type: "string" }, due: { type: "string" } },
        required: ["title", "due"],
        additionalProperties: false,
      },
    },
    notes: { type: "string" },
  },
  required: ["events", "tasks", "notes"],
  additionalProperties: false,
};

const extractPrompt = (today, month) => `첨부한 사진은 한국 사용자의 일정 자료예요(캘린더 화면 캡처, 다이어리, 손글씨 메모, 시간표 등). 사진에 보이는 일정을 빠짐없이 뽑아 주세요.

- 오늘은 ${today}(한국 시간)예요. 사진에 연도나 월이 보이지 않으면 ${month}로 보세요.
- date는 YYYY-MM-DD, start와 end는 24시간제 HH:MM으로 써 주세요. "오후 3시"는 15:00이에요.
- 시간이 적혀 있지 않은 일정은 start와 end를 빈 문자열로 두세요. 시작 시간만 있으면 end만 빈 문자열로 두세요.
- 여러 날에 걸친 일정은 날짜마다 하나씩 나눠서 적어 주세요.
- 과제, 제출, 마감, 할 일처럼 해야 할 일이 분명한 항목은 events 대신 tasks에 넣고, 마감일을 due에 YYYY-MM-DD로 써 주세요. 마감일을 모르면 빈 문자열로 두세요.
- title은 사진에 적힌 표현 그대로 짧게 써 주세요.
- 사진에 없는 일정을 지어내지 마세요. 글씨가 흐려서 확신할 수 없는 항목은 빼고, 무엇을 뺐는지 notes에 한 문장으로 적어 주세요. 빠진 것이 없으면 notes는 빈 문자열로 두세요.`;

async function extractFromPhotos(env, body) {
  const images = Array.isArray(body?.images) ? body.images.slice(0, 5) : [];
  if (!images.length) throw new HttpError(400, "사진을 한 장 이상 올려 주세요.");
  const content = images.map((img) => {
    if (!IMAGE_TYPES.includes(img?.media_type) || typeof img?.data !== "string" || !img.data) {
      throw new HttpError(400, "JPG, PNG, WEBP, GIF 사진만 올릴 수 있어요.");
    }
    return { type: "image", source: { type: "base64", media_type: img.media_type, data: img.data } };
  });
  const today = kstToday();
  const month = /^\d{4}-\d{2}$/.test(body?.month) ? body.month : today.slice(0, 7);
  content.push({ type: "text", text: extractPrompt(today, month) });

  const client = new Anthropic({ apiKey: env.ANTHROPIC_API_KEY });
  let response;
  try {
    response = await client.beta.messages.create({
      model: "claude-opus-5-5",
      max_tokens: 16000,
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      output_config: { effort: "medium", format: { type: "json_schema", schema: EXTRACT_SCHEMA } },
      messages: [{ role: "user", content }],
    });
  } catch (e) {
    if (e instanceof Anthropic.RateLimitError) throw new HttpError(429, "AI가 지금 바빠요. 잠시 뒤에 다시 시도해 주세요.");
    if (e instanceof Anthropic.AuthenticationError) throw new HttpError(503, "서버에 설정된 AI 키가 올바르지 않아요.");
    if (e instanceof Anthropic.BadRequestError) throw new HttpError(400, "사진을 읽을 수 없어요. 다른 사진으로 시도해 주세요.");
    if (e instanceof Anthropic.APIConnectionError) throw new HttpError(502, "AI 서버에 연결하지 못했어요.");
    if (e instanceof Anthropic.APIError) throw new HttpError(502, "AI 인식 중에 오류가 났어요.");
    throw e;
  }
  if (response.stop_reason === "refusal") throw new HttpError(422, "이 사진은 인식할 수 없어요.");
  if (response.stop_reason === "max_tokens") throw new HttpError(422, "일정이 너무 많아요. 사진을 나눠서 올려 주세요.");

  const text = response.content.filter((b) => b.type === "text").map((b) => b.text).join("");
  let out;
  try { out = JSON.parse(text); } catch { throw new HttpError(502, "AI 응답을 읽지 못했어요. 다시 시도해 주세요."); }

  let dropped = 0;
  const clean = (s, n) => String(s ?? "").trim().slice(0, n);
  const events = [];
  for (const e of out.events || []) {
    const title = clean(e.title, 60), date = clean(e.date, 10);
    let start = clean(e.start, 5), end = clean(e.end, 5);
    if (!title || !DATE_RX.test(date)) continue;
    if (DROP_RX.test(title)) { dropped++; continue; }           // 요구사항 5: '목표'·'달성' 일정은 폐기
    if (!TIME_RX.test(start)) start = "";
    if (!start || !TIME_RX.test(end)) end = "";
    events.push({ date, start, end, title });
  }
  const tasks = [];
  for (const t of out.tasks || []) {
    const title = clean(t.title, 60), due = clean(t.due, 10);
    if (!title) continue;
    if (DROP_RX.test(title)) { dropped++; continue; }
    tasks.push({ title, due: DATE_RX.test(due) ? due : "" });
  }
  return { events, tasks, dropped, notes: clean(out.notes, 300) };
}

/* ---------------- router ---------------- */

export async function onRequest({ request, env, params }) {
  const db = env.DB;
  if (!db) return json({ error: "서버 데이터베이스가 설정되지 않았어요." }, 500);
  const path = "/" + [].concat(params.path || []).join("/");
  const method = request.method;

  const requireUser = async () => {
    const user = await currentUser(request, db);
    if (!user) throw new HttpError(401, "로그인이 필요해요.");
    return user;
  };

  try {
    if (method === "POST" && path === "/signup") {
      const { id, password } = credentials(await readJson(request, 4096));
      const salt = hex(crypto.getRandomValues(new Uint8Array(16)));
      const hash = await pbkdf2(password, salt);
      const res = await db.prepare("INSERT INTO users (id, salt, hash, created) VALUES (?, ?, ?, ?) ON CONFLICT(id) DO NOTHING")
        .bind(id, salt, hash, Date.now()).run();
      if (!res.meta.changes) throw new HttpError(409, "이미 사용 중인 ID예요.");
      return json({ id, token: await createSession(db, id) });
    }

    if (method === "POST" && path === "/login") {
      const body = await readJson(request, 4096);
      const id = String(body?.id ?? "").trim().toLowerCase();
      const password = String(body?.password ?? "");
      const now = Date.now();
      const fail = ID_RX.test(id) ? await db.prepare("SELECT n, until FROM login_fails WHERE user_id = ?").bind(id).first() : null;
      if (fail && fail.n >= 10 && fail.until > now) throw new HttpError(429, "로그인 시도가 너무 많아요. 15분 뒤에 다시 시도해 주세요.");
      const user = ID_RX.test(id) ? await db.prepare("SELECT salt, hash FROM users WHERE id = ?").bind(id).first() : null;
      const hash = await pbkdf2(password, user ? user.salt : "00".repeat(16));   // same work whether or not the ID exists
      if (!user || !safeEqual(hash, user.hash)) {
        if (ID_RX.test(id)) {
          await db.prepare(
            "INSERT INTO login_fails (user_id, n, until) VALUES (?, 1, ?) " +
            "ON CONFLICT(user_id) DO UPDATE SET n = CASE WHEN until < ? THEN 1 ELSE n + 1 END, until = ?"
          ).bind(id, now + 9e5, now, now + 9e5).run();
        }
        throw new HttpError(401, "ID 또는 비밀번호가 맞지 않아요.");
      }
      await db.prepare("DELETE FROM login_fails WHERE user_id = ?").bind(id).run();
      return json({ id, token: await createSession(db, id) });
    }

    if (method === "POST" && path === "/logout") {
      const token = bearer(request);
      if (token) await db.prepare("DELETE FROM sessions WHERE token_hash = ?").bind(await sha256(token)).run();
      return json({ ok: true });
    }

    if (method === "GET" && path === "/me") {
      const user = await requireUser();
      return json({ id: user, photo: !!env.ANTHROPIC_API_KEY, photoLimit: DAILY_PHOTO_LIMIT });
    }

    if (method === "GET" && path === "/data") {
      const user = await requireUser();
      const row = await db.prepare("SELECT state, updated FROM user_data WHERE user_id = ?").bind(user).first();
      return json({ state: row ? JSON.parse(row.state) : null, updated: row ? row.updated : 0 });
    }

    if (method === "PUT" && path === "/data") {
      const user = await requireUser();
      const body = await readJson(request, MAX_STATE_BYTES);
      const state = body?.state;
      if (!state || typeof state !== "object" || !Array.isArray(state.events)) throw new HttpError(400, "저장할 데이터 형식이 맞지 않아요.");
      const updated = Date.now();
      await db.prepare(
        "INSERT INTO user_data (user_id, state, updated) VALUES (?, ?, ?) " +
        "ON CONFLICT(user_id) DO UPDATE SET state = excluded.state, updated = excluded.updated"
      ).bind(user, JSON.stringify(state), updated).run();
      return json({ ok: true, updated });
    }

    if (method === "POST" && path === "/extract") {
      const user = await requireUser();
      if (!env.ANTHROPIC_API_KEY) throw new HttpError(503, "사진 인식용 AI 키가 아직 서버에 설정되지 않았어요.");
      const day = kstToday();
      const q = await db.prepare("SELECT n FROM photo_quota WHERE user_id = ? AND day = ?").bind(user, day).first();
      if (q && q.n >= DAILY_PHOTO_LIMIT) throw new HttpError(429, `사진 인식은 하루 ${DAILY_PHOTO_LIMIT}번까지 할 수 있어요.`);
      const body = await readJson(request, MAX_PHOTO_BYTES);
      await db.prepare(
        "INSERT INTO photo_quota (user_id, day, n) VALUES (?, ?, 1) ON CONFLICT(user_id, day) DO UPDATE SET n = n + 1"
      ).bind(user, day).run();
      return json(await extractFromPhotos(env, body));
    }

    return json({ error: "없는 주소예요." }, 404);
  } catch (e) {
    if (e instanceof HttpError) return json({ error: e.message }, e.status);
    console.error(e);
    return json({ error: "서버 오류가 났어요. 잠시 뒤에 다시 시도해 주세요." }, 500);
  }
}
