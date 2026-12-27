"use strict";

/**
 * 캘린더 확인(개편 7단계, 2026-12-27 — 설계 docs/redesign/07-calendar-check.md).
 * 구글 캘린더에서 옮기거나 지운 일정을 찾아 **보여 주기만** 한다. 맞추는 것은 사람이 고른다(라우트).
 *
 * 🔒 조회 실패를 삭제로 보지 않는다 — 삭제는 구글이 404·410·`cancelled`로 답했을 때만.
 * 🔒 비교하는 것은 날짜·시간과 삭제뿐이다(제목·장소·참석자는 ERP가 기준). 구글에서도 그 필드만 읽는다.
 * 결과는 메모리에만 둔다(재시작하면 다음 확인에서 다시 만든다). 화면은 저장된 구글 값과 **지금의 세션**을
 * 다시 비교해 그리므로, ERP에서 고쳐 같아진 줄은 다음 확인을 기다리지 않고 사라진다.
 */

const { db } = require("./db");
const { todayYmd } = require("./lib/date");
const calendar = require("./calendar");

const PAST_DAYS = 31;
const FUTURE_DAYS = 180;
const INTERVAL_MS = 10 * 60 * 1000;

let found = new Map(); // 세션 id → { googleKey } | { gone: true }
let lastRun = { at: null, error: "" };
let running = null;
const touched = new Set(); // 확인이 도는 동안 저장·적용된 세션 — 그 결과가 더 새것이라 옛 조회로 덮지 않는다

const shiftDays = (ymd, n) => new Date(Date.parse(`${ymd}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);

/**
 * 판정(순수). erpKey=지금 세션, sentKey=마지막으로 구글에 보낸 값(없으면 null), googleKey=구글의 지금 값.
 * null=같음 · deleted=지워짐 · unsent=ERP 변경이 안 갔다 · edited=구글에서 바꿨다 · unknown=보낸 기록이 없어 모른다.
 */
function classify({ erpKey, sentKey = null, googleKey = null, gone = false }) {
  if (gone) return "deleted";
  if (!googleKey || googleKey === erpKey) return null;
  if (!sentKey) return "unknown";
  return googleKey === sentKey ? "unsent" : "edited";
}

const LINKED_SQL = `
  SELECT s.*, p.title AS project_title, p.artist, p.artist_company, p.production_company, r.name AS room_name,
         (SELECT i.invoice_number FROM invoice_items it JOIN invoices i ON i.id = it.invoice_id WHERE it.session_id = s.id LIMIT 1) AS invoice_number,
         EXISTS (SELECT 1 FROM invoice_items it WHERE it.session_id = s.id) AS invoiced
  FROM sessions s JOIN projects p ON p.id = s.project_id LEFT JOIN rooms r ON r.id = s.room_id
  WHERE s.gcal_event_id IS NOT NULL AND s.status <> '취소'`;

/** 확인이 필요한 세션 목록(날짜순) — 저장된 구글 값 × 지금의 세션. */
function pending() {
  const out = [];
  for (const [id, g] of found) {
    const s = db().prepare(`${LINKED_SQL} AND s.id = ?`).get(id);
    if (!s) continue; // 삭제·취소됨
    const erpKey = calendar.sessionTimesKey(s);
    const kind = classify({ erpKey, sentKey: s.gcal_sent, googleKey: g.googleKey, gone: g.gone });
    if (kind) out.push({ session: s, kind, erpKey, googleKey: g.googleKey || null });
  }
  return out.sort((a, b) => (a.session.session_date + (a.session.start_time || "")).localeCompare(b.session.session_date + (b.session.start_time || "")) || a.session.id - b.session.id);
}

/** 저장·적용 직후 결과 반영: 맞춰졌으면 지우고, 구글 값이 남았으면 그 값을 기록한다. */
function resolve(sessionId) { touched.add(Number(sessionId)); found.delete(Number(sessionId)); }
function note(sessionId, value) { touched.add(Number(sessionId)); found.set(Number(sessionId), value); }

function status() { return { ...lastRun, running: Boolean(running) }; }

async function doRun(today) {
  touched.clear();
  const ready = calendar.syncStatus();
  if (!ready.ok) return { at: new Date().toISOString(), error: "구글 캘린더 자동 연동이 꺼져 있습니다." };
  const from = shiftDays(today, -PAST_DAYS), to = shiftDays(today, FUTURE_DAYS);
  const rows = db().prepare(`${LINKED_SQL} AND s.session_date BETWEEN ? AND ?`).all(from, to);
  const studio = calendar.getStudioCalendarId();
  const calOf = (s) => s.gcal_calendar_id || studio;
  const cals = new Set([studio, ...db().prepare("SELECT DISTINCT gcal_calendar_id AS c FROM rooms WHERE gcal_calendar_id IS NOT NULL").all().map((r) => r.c), ...rows.map(calOf)]);

  const events = new Map(); // event id → { calId, key } | { gone }
  const failed = new Set();
  for (const calId of cals) {
    const list = await calendar.listEventTimes(calId, from, shiftDays(to, 1));
    if (!list) { failed.add(calId); continue; }
    for (const ev of list) {
      const prev = events.get(ev.id);
      if (prev && !prev.gone) continue; // 캘린더 사이로 옮긴 일정은 원래 캘린더에 cancelled로 남는다 — 살아 있는 쪽이 우선
      events.set(ev.id, ev.gone ? { gone: true } : { calId, key: ev.key });
    }
  }

  const next = new Map();
  let skipped = 0;
  for (const s of rows) {
    if (failed.has(calOf(s))) { skipped++; continue; }
    let g = events.get(s.gcal_event_id);
    if (!g) { // 목록에 없음 = 기간 밖으로 옮겼을 수 있다 → 하나씩 확인
      const one = await calendar.inspectEvent(s.gcal_event_id, calOf(s));
      if (one.state === "error") { skipped++; continue; }
      g = one.state === "gone" ? { gone: true } : { calId: calOf(s), key: one.key };
    }
    if (g.gone) { next.set(s.id, { gone: true }); continue; }
    // 구글에서 다른 연결 캘린더로 옮겼으면 '지금 있는 곳'만 고쳐 적는다(다음 저장이 룸 캘린더로 되돌린다).
    if (g.calId !== calOf(s)) db().prepare("UPDATE sessions SET gcal_calendar_id = ? WHERE id = ? AND gcal_event_id = ?").run(g.calId, s.id, s.gcal_event_id);
    const erpKey = calendar.sessionTimesKey(s);
    if (g.key === erpKey) {
      // 같으면 기준값으로 기록 — 이 기능 이전 세션도 한 번 확인되면 '누가 바꿨는지'를 알 수 있게 된다.
      // 조회하는 사이 저장됐을 수 있으니 읽었을 때의 값일 때만 쓴다.
      if (s.gcal_sent !== erpKey) db().prepare("UPDATE sessions SET gcal_sent = ? WHERE id = ? AND gcal_sent IS ?").run(erpKey, s.id, s.gcal_sent);
      continue;
    }
    next.set(s.id, { googleKey: g.key });
  }
  // 못 읽은 세션은 이전 결과를 그대로 둔다(오류로 목록이 비어 '문제없음'처럼 보이지 않게).
  if (skipped) for (const s of rows) if (!next.has(s.id) && found.has(s.id) && (failed.has(calOf(s)) || !events.has(s.gcal_event_id))) next.set(s.id, found.get(s.id));
  for (const id of touched) found.has(id) ? next.set(id, found.get(id)) : next.delete(id);
  found = next;
  return { at: new Date().toISOString(), error: skipped ? `세션 ${skipped}건은 구글에서 읽지 못했습니다.` : "" };
}

/** 전체 확인. 이미 돌고 있으면 그 결과를 함께 기다린다. 던지지 않는다. */
function run({ today = todayYmd() } = {}) {
  if (!running) {
    running = doRun(today)
      .catch((e) => {
        console.error("[calendar-check] 확인 실패 —", (e && e.message) || e);
        return { at: new Date().toISOString(), error: "확인하지 못했습니다(서버 로그 확인)." };
      })
      .then((r) => {
        if (r.error && r.error !== lastRun.error) console.warn("[calendar-check] " + r.error); // 같은 오류를 10분마다 반복해 남기지 않는다
        lastRun = r;
        running = null;
        return r;
      });
  }
  return running;
}

/** 서버 기동 시 1회 호출 — 30초 뒤 첫 확인, 이후 10분마다. 프로세스 종료를 붙잡지 않는다. */
function start() {
  setTimeout(run, 30 * 1000).unref();
  setInterval(run, INTERVAL_MS).unref();
}

module.exports = { classify, pending, resolve, note, status, run, start };
