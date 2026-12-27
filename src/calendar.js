"use strict";

/**
 * Google Calendar 충돌 검사 모듈 — 전용 스튜디오 캘린더 FreeBusy 읽기.
 *
 * 목적: 앱 밖(구글 캘린더에서 직접)에서 잡은 일정과도 세션 예약이 겹치지 않게 막는다.
 *       앱 DB 안의 세션끼리 겹침은 data.findSessionConflict가 담당하고, 여기서는 외부 캘린더를 본다.
 *
 * 설계(Drive와 동일 패턴):
 * - 관리자(치프) OAuth refresh token을 재사용(drive.getRefreshToken), scope 'calendar.readonly' 추가 필요.
 * - 치프가 /settings에서 고른 "스튜디오 캘린더" 하나의 FreeBusy(바쁜 시간대)만 읽는다 → 일정 제목 미열람(프라이버시).
 * - 미연동/권한없음/네트워크 오류는 fail-open(null) — 검사 실패로 예약 자체가 마비되지 않게 한다.
 */

const { google } = require("googleapis");
const { config } = require("./config");
const { getState, setState } = require("./db");
const { oauthClient } = require("./auth");
const { getRefreshToken } = require("./drive"); // Drive와 같은 refresh token 재사용

const STATE_STUDIO_CALENDAR = "studio_calendar_id"; // admin_state에 저장된 스튜디오 캘린더 id
const STATE_STUDIO_LOCATION = "studio_location"; // 예약 일정 기본 장소(관리에서 설정)

function getStudioCalendarId() {
  return getState(STATE_STUDIO_CALENDAR) || null;
}

function setStudioCalendarId(id) {
  setState(STATE_STUDIO_CALENDAR, String(id || "").trim() || null);
}

function getStudioLocation() {
  return getState(STATE_STUDIO_LOCATION) || "";
}

function setStudioLocation(v) {
  setState(STATE_STUDIO_LOCATION, String(v || "").trim() || null);
}

/** refresh token으로 인증된 Calendar 클라이언트. 미연동이면 null. */
function calendarClient() {
  const refresh = getRefreshToken();
  if (!config.googleConfigured || !refresh) return null;
  const auth = oauthClient();
  auth.setCredentials({ refresh_token: refresh });
  return google.calendar({ version: "v3", auth });
}

/** 치프의 캘린더 목록(스튜디오 캘린더 선택용). 실패 시 []. */
async function listCalendars() {
  const cal = calendarClient();
  if (!cal) return [];
  try {
    const { data } = await cal.calendarList.list({ minAccessRole: "reader", maxResults: 100 });
    return (data.items || []).map((c) => ({ id: c.id, summary: c.summary || c.id, primary: !!c.primary }));
  } catch (_e) {
    return [];
  }
}

const RE_DATE = /^\d{4}-\d{2}-\d{2}$/;
const RE_TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

/** RFC3339(KST, +09:00) 타임스탬프. date='YYYY-MM-DD', time='HH:MM'. addDay>0이면 날짜를 더한다. */
function rfc3339Kst(date, time, addDay = 0) {
  let d = date;
  if (addDay) {
    const dt = new Date(`${date}T00:00:00Z`);
    dt.setUTCDate(dt.getUTCDate() + addDay);
    d = dt.toISOString().slice(0, 10);
  }
  return `${d}T${time}:00+09:00`;
}


/**
 * 일정 시간 본문: 시작·종료 있으면 시간 일정(KST·야간 익일), 없으면 종일(다일이면 endDate까지).
 *
 * 🔒 `clearOpposite`(갱신 경로 전용) — **반대 필드를 명시적으로 null로 지운다.**
 * `events.patch`는 중첩 객체까지 **병합**해서, 종일이던 일정을 시간으로 바꾸며 `start:{dateTime}`만
 * 보내면 구글에 남아 있던 `start.date`와 합쳐져 date·dateTime이 공존하고 **400 Invalid start time**이
 * 난다(2026-08-03 사용자 리포트 — 종일 3일→변경, 종일 1일→시간 둘 다 이 경로였고 fail-safe라
 * 조용히 실패했다). 시간→종일 전환도 같은 이유로 막힌다.
 * 생성(insert)에는 넣지 않는다 — 지울 기존 값이 없고, 불필요한 null은 거부될 여지만 만든다.
 */
function eventTimes(date, start, end, endDate, clearOpposite = false) {
  if (RE_TIME.test(start) && RE_TIME.test(end)) {
    const overnight = end <= start;
    const clear = clearOpposite ? { date: null } : {};
    return {
      start: { dateTime: rfc3339Kst(date, start), timeZone: "Asia/Seoul", ...clear },
      end: { dateTime: rfc3339Kst(date, end, overnight ? 1 : 0), timeZone: "Asia/Seoul", ...clear },
    };
  }
  // 종일: Google end.date는 배타적(마지막 날 다음날). 다일(endDate>date)이면 endDate+1, 단일이면 date+1.
  const last = endDate && String(endDate) > String(date) ? String(endDate) : date;
  const dt = new Date(`${last}T00:00:00Z`);
  dt.setUTCDate(dt.getUTCDate() + 1);
  const clear = clearOpposite ? { dateTime: null, timeZone: null } : {};
  return { start: { date, ...clear }, end: { date: dt.toISOString().slice(0, 10), ...clear } };
}

/**
 * 일정 시간의 비교용 문자열(개편 7단계). 종일 = `D|시작일|끝 다음날`, 시간 = `T|KST 시작|KST 끝`(분 단위).
 * ERP 값은 eventTimes를 거쳐 만들므로 '보내는 형태'와 '비교하는 형태'가 갈리지 않는다. 읽을 수 없으면 null.
 */
function timesKey(ev) {
  const s = ev && ev.start, e = ev && ev.end;
  if (!s || !e) return null;
  if (s.date && e.date) return `D|${s.date}|${e.date}`;
  const kst = (v) => {
    const ms = Date.parse(v || "");
    return Number.isNaN(ms) ? null : new Date(ms + 9 * 3600000).toISOString().slice(0, 16);
  };
  const a = kst(s.dateTime), b = kst(e.dateTime);
  return a && b ? `T|${a}|${b}` : null;
}

function sessionTimesKey(s) {
  return timesKey(eventTimes(s.session_date, s.start_time, s.end_time, s.all_day ? s.end_date : null));
}

/** timesKey → 세션 칸. ERP가 표현할 수 없는 형태(24시간 이상 이어지는 시간 일정·길이 0)면 null. */
function sessionTimesFromKey(key) {
  const [kind, a, b] = String(key || "").split("|");
  if (kind === "D" && RE_DATE.test(a) && RE_DATE.test(b) && b > a) {
    const last = new Date(Date.parse(`${b}T00:00:00Z`) - 86400000).toISOString().slice(0, 10);
    return { session_date: a, all_day: 1, end_date: last > a ? last : null, start_time: null, end_time: null };
  }
  if (kind !== "T") return null;
  const mins = (Date.parse(`${b}:00Z`) - Date.parse(`${a}:00Z`)) / 60000;
  if (!(mins > 0 && mins < 1440)) return null;
  return { session_date: a.slice(0, 10), all_day: 0, end_date: null, start_time: a.slice(11), end_time: b.slice(11) };
}

/**
 * 참석자 응답 상태(2026-10-22 사용자 결정). `{email}`만 보내면 구글이 응답을 needsAction으로
 * 되돌려, 세션을 저장하거나 재동기화할 때마다 전원이 '응답 대기'가 됐다(실측: accepted → needsAction).
 * → ①이미 응답한 사람(accepted·declined·tentative)은 그 응답을 그대로 둔다 ②응답 전인 하우스 엔지니어(autoAccept)는
 *   accepted — ERP 배정이 곧 참석 확정 ③그 외(외주·외부)는 needsAction으로 두어 본인이 수락한다.
 * `prev`=구글의 현재 참석자(갱신 경로만). `autoAccept` 미지정 = 전원 자동 수락(호출부 호환).
 */
function attendeeList(emails, prev = null, autoAccept = null) {
  const prior = new Map((prev || []).map((a) => [String(a.email || "").toLowerCase(), a.responseStatus]));
  const auto = autoAccept ? new Set(autoAccept.map((e) => String(e).toLowerCase())) : null;
  return emails.map((email) => {
    const key = String(email).toLowerCase();
    const st = prior.get(key);
    if (st && st !== "needsAction") return { email, responseStatus: st };
    return { email, responseStatus: !auto || auto.has(key) ? "accepted" : "needsAction" };
  });
}

function eventBody({ title, location, description, date, start, end, endDate, attendees, autoAccept, keepTimes }, clearOpposite = false, prevAttendees = null) {
  // keepTimes(갱신 전용) = 구글에서 바꾼 시간을 덮어쓰지 않는다 — 시간을 아예 보내지 않는다(개편 7단계).
  const body = Object.assign({ summary: title || "스튜디오 세션" }, keepTimes ? {} : eventTimes(date, start, end, endDate, clearOpposite));
  if (location) body.location = location;
  if (description) body.description = description;
  // 참석자(프로젝트 매니저·예약담당자·담당엔지니어 이메일). 초대 메일은 안 보냄(캘린더 이벤트에만 표시) — sendUpdates 미지정(기본 none).
  if (Array.isArray(attendees) && attendees.length) body.attendees = attendeeList(attendees, prevAttendees, autoAccept);
  return body;
}

// 연동이 안 됐거나 실패한 이유를 로그로 남긴다(연동은 여전히 fail-safe라 예약은 안 막힌다).
// "왜 캘린더로 안 넘어갔나"를 Render 로그에서 바로 확인할 수 있게 하는 진단용.
function skipReason(cal, calId, date) {
  if (!config.googleConfigured) return "googleConfigured=false(OAuth 미설정)";
  if (!getRefreshToken()) return "refresh_token 없음(Drive/Calendar 미연동 — 치프 재로그인 필요)";
  if (!cal) return "calendarClient null";
  if (!calId) return "studio_calendar_id 미선택(/settings 환경설정에서 스튜디오 캘린더 선택 필요)";
  if (!RE_DATE.test(date)) return `날짜 형식 오류(${date})`;
  return "";
}

/** 현재 캘린더 자동연동 준비 상태(설정 수준, 특정 날짜와 무관). { ok, reason }. ok면 세션 저장 시 자동 연동됨. */
function syncStatus() {
  const reason = skipReason(calendarClient(), getStudioCalendarId(), "2999-01-01");
  return { ok: !reason, reason };
}

/** 일정이 올라갈 캘린더 — 룸에 지정된 캘린더(input.calendarId), 없으면 스튜디오 캘린더. */
function targetCalendarId(input = {}) {
  return input.calendarId || getStudioCalendarId();
}

/** 대상 캘린더(룸 캘린더 또는 스튜디오 캘린더)에 일정 생성 → event id. 미연동/오류면 null(예약 자체는 막지 않음). */
async function createEvent(input = {}) {
  const cal = calendarClient();
  const calId = targetCalendarId(input);
  if (!cal || !calId || !RE_DATE.test(input.date)) {
    console.warn(`[calendar] createEvent 스킵 — ${skipReason(cal, calId, input.date)}`);
    return null;
  }
  try {
    const { data } = await cal.events.insert({ calendarId: calId, requestBody: eventBody(input) });
    return data.id || null;
  } catch (e) {
    console.error(`[calendar] createEvent 실패 — code=${e && e.code} status=${e && e.status} msg=${e && e.message}`);
    return null;
  }
}

const isGone = (e) => Boolean(e && (e.code === 404 || e.code === 410));

/**
 * 일정 하나의 지금 상태. { state: "ok", event, key } | { state: "gone" } | { state: "error" }.
 * ⚠️ 지운 일정은 한동안 404가 아니라 `status: "cancelled"`로 읽힌다 — 둘 다 gone. 그 밖의 오류는 **절대 gone이 아니다**.
 */
async function inspectEvent(eventId, calendarId = null) {
  const cal = calendarClient();
  const calId = calendarId || getStudioCalendarId();
  if (!cal || !calId || !eventId) return { state: "error" };
  try {
    const { data } = await cal.events.get({ calendarId: calId, eventId });
    if (data && data.status === "cancelled") return { state: "gone" };
    return { state: "ok", event: data || {}, key: timesKey(data) };
  } catch (e) {
    if (isGone(e)) return { state: "gone" };
    console.error(`[calendar] inspectEvent 실패 — code=${e && e.code} msg=${e && e.message}`);
    return { state: "error" };
  }
}

/** 기간 안 일정의 id·시간·삭제 여부만(제목은 읽지 않는다). 한 쪽이라도 실패하면 null — 반쪽 목록으로 판단하지 않는다. */
async function listEventTimes(calendarId, fromYmd, toYmd) {
  const cal = calendarClient();
  if (!cal || !calendarId) return null;
  const out = [];
  try {
    let pageToken;
    do {
      const { data } = await cal.events.list({
        calendarId, pageToken, showDeleted: true, singleEvents: true, maxResults: 2500,
        timeMin: rfc3339Kst(fromYmd, "00:00"), timeMax: rfc3339Kst(toYmd, "00:00"),
        fields: "nextPageToken,items(id,status,start,end)",
      });
      for (const ev of data.items || []) out.push({ id: ev.id, gone: ev.status === "cancelled", key: timesKey(ev) });
      pageToken = data.nextPageToken;
    } while (pageToken);
    return out;
  } catch (e) {
    console.error(`[calendar] listEventTimes 실패 — code=${e && e.code} msg=${e && e.message}`);
    return null;
  }
}

/**
 * 기존 일정 수정(시간/제목/장소) → event id. 일정이 없으면(404) 새로 만들어 새 id 반환.
 * `fromCalendarId` = 그 일정이 지금 있는 캘린더(sessions.gcal_calendar_id, NULL=스튜디오 캘린더).
 * 대상 캘린더와 다르면(룸을 Studio C로 바꿈·룸 캘린더 지정 후 재동기화) **먼저 events.move로 옮긴다** —
 * 지우고 새로 만들면 id가 바뀌고 실패 시 일정이 두 벌이 되거나 사라진다. move는 id를 유지한다.
 * `recreate=false`(취소 세션) — 구글에서 일정이 지워졌으면(404) 되살리지 않고 null. 사람이 지운 취소 기록을
 * 재동기화가 다시 만들어 내면 안 된다.
 */
async function updateEvent(eventId, input = {}, fromCalendarId = null, { recreate = true, current = null } = {}) {
  const cal = calendarClient();
  const calId = targetCalendarId(input);
  if (!cal || !calId || !RE_DATE.test(input.date)) {
    console.warn(`[calendar] updateEvent 스킵 — ${skipReason(cal, calId, input.date)}`);
    return null;
  }
  if (!eventId) return createEvent(input); // 연동 후 처음 수정되는 옛 세션 → 새로 생성
  const fromId = fromCalendarId || getStudioCalendarId();
  if (fromId && fromId !== calId) {
    try {
      await cal.events.move({ calendarId: fromId, eventId, destination: calId });
    } catch (e) {
      if (e && (e.code === 404 || e.code === 410)) return recreate ? createEvent(input) : null; // 원래 캘린더에서 지워졌으면 대상에 재생성
      console.error(`[calendar] updateEvent move 실패 — code=${e && e.code} msg=${e && e.message}`);
      return null; // 옮기지 못했으면 실패로 알린다(기존 연결·캘린더 기록은 그대로)
    }
  }
  // 현재 참석자 응답을 읽어 보존한다(attendeeList). 읽기 실패는 무시 — 없으면 전원 accepted로 보낸다(404는 아래 patch가 처리).
  // current = 호출부가 방금 읽은 일정(inspectEvent) — 있으면 다시 읽지 않는다.
  let prevAttendees = (current && current.attendees) || null;
  if (!current) {
    try {
      const { data } = await cal.events.get({ calendarId: calId, eventId });
      prevAttendees = (data && data.attendees) || null;
    } catch (_e) { /* fail-safe */ }
  }
  try {
    // clearOpposite=true — patch 병합으로 date/dateTime이 공존하지 않게(종일↔시간 전환, 위 eventTimes 참조).
    await cal.events.patch({ calendarId: calId, eventId, requestBody: eventBody(input, true, prevAttendees) });
    return eventId;
  } catch (e) {
    if (e && e.code === 404) return recreate ? createEvent(input) : null; // 외부에서 지워졌으면 재생성
    // 400이면 시간 형태 충돌일 가능성이 크다(종일↔시간 전환). null로 지우는 방식은 **구글 문서에 명시가 없어**
    // 확증할 수 없으므로, 병합 자체가 없는 update(전체 교체)로 한 번 더 시도한다. 우리는 제목·장소·설명·
    // 참석자·시간을 매번 전부 보내므로 교체해도 잃는 것이 없다(구글에서 바꾼 시간을 남기는 갱신은 위 keepTimes 조건으로 여기 오지 않는다).
    if (e && e.code === 400 && !input.keepTimes) { // 시간을 안 보낸 갱신은 전체 교체로 되풀이할 수 없다
      try {
        await cal.events.update({ calendarId: calId, eventId, requestBody: eventBody(input, false, prevAttendees) });
        console.warn(`[calendar] updateEvent patch 400 → update로 복구 — msg=${e && e.message}`);
        return eventId;
      } catch (e2) {
        console.error(`[calendar] updateEvent 실패(update 폴백도) — code=${e2 && e2.code} msg=${e2 && e2.message}`);
        return null;
      }
    }
    console.error(`[calendar] updateEvent 실패 — code=${e && e.code} status=${e && e.status} msg=${e && e.message}`);
    // 🔒 **실패는 null로 알린다**(2026-08-03 사용자 요청 '연동 실패를 화면에 보이게'). 예전엔 기존 id를 그대로
    // 돌려줘서 syncSessionEvent가 성공으로 보고했고, 저장은 됐는데 캘린더만 안 바뀐 걸 사용자가 나중에 알았다
    // (종일↔시간 400이 그렇게 며칠 숨어 있었다). ⚠️`gcal_event_id`는 지워지지 않는다 — syncSessionEvent가
    // newId가 있을 때만 setSessionEventId를 부르므로, 여기서 null을 줘도 기존 연결은 그대로다.
    return null;
  }
}

/** 일정 삭제(calendarId = 일정이 있는 캘린더, 없으면 스튜디오 캘린더). 미연동/없음/오류는 조용히 무시. */
async function deleteEvent(eventId, calendarId = null) {
  const cal = calendarClient();
  const calId = calendarId || getStudioCalendarId();
  if (!cal || !calId || !eventId) return false;
  try {
    await cal.events.delete({ calendarId: calId, eventId });
    return true;
  } catch (e) {
    if (e && e.code !== 404 && e && e.code !== 410) console.error(`[calendar] deleteEvent 실패 — code=${e && e.code} msg=${e && e.message}`);
    return false;
  }
}

module.exports = {
  STATE_STUDIO_CALENDAR,
  STATE_STUDIO_LOCATION,
  getStudioCalendarId,
  setStudioCalendarId,
  getStudioLocation,
  setStudioLocation,
  calendarClient,
  listCalendars,
  targetCalendarId,
  rfc3339Kst,
  eventTimes, // 종일/다일/야간 시간 조립(순수) — 테스트 노출(KST +1일 산술 회귀 잠금)
  timesKey, sessionTimesKey, sessionTimesFromKey, // 비교용 시간 문자열(개편 7단계)
  inspectEvent,
  listEventTimes,
  eventBody,
  attendeeList, // 참석자 응답 규칙(순수) — 테스트 노출
  createEvent,
  updateEvent,
  deleteEvent,
  syncStatus,
};
