"use strict";

const express = require("express");
const { requireAuth, requireEditor, canEdit } = require("../auth");
const {
  listProjectManagers,
  listRooms,
  getRoom,
  upcomingSessions,
  pastSessions,
  sessionsForCalendar,
  getSessionCard,
  getProjectForUser,
  getSessionForUser,
  createSession,
  updateSession,
  setSessionStatus,
  setSessionWaived,
  setSessionEventId,
  setSessionSent,
  setSessionTimes,
  deleteSession,
  busySessionRanges,
  sessionAttendeeEmails,
  houseEngineerEmails,
  listSessionDirectors,
  listSessionEngineers,
  contactOptions,
  partyOptions,
} = require("../data");
const { config } = require("../config");
const { layout, pageHeader, esc, flashBanner, errorPage, emptyState, tabBar, searchBox, personLabel, personComboOptionsScript, personComboCompanyScript } = require("../views");
const { sessionProjectCard, monthCalendar, sessionCardModal } = require("../views.sessions");
const { safePath } = require("../lib/nav");
const { todayYmd } = require("../lib/date");
const { asyncHandler } = require("../lib/async");
const { logAudit } = require("../lib/audit");
const { placeLabel } = require("../lib/place-label"); // Places Details → 캘린더 제목용 짧은 장소 라벨
const calendar = require("../calendar");
const calendarCheck = require("../calendar-check"); // 구글과 다른 일정(개편 7단계)
const { calendarCheckPage, calendarCheckBanner, timesLabel } = require("../views.calendar-check");

const router = express.Router();

/** 세션+프로젝트 → 구글 캘린더 일정 입력(제목=제작사·아티스트, 제작사 없으면 레이블(소속사)·아티스트, 장소=관리 기본값). */
/** 캘린더 이벤트 '종류' 표기 — '{종류} 세션'(믹싱만 '믹스 세션'). 사용자 요청. */
function sessionTypeLabel(session) {
  const t = session.session_type;
  if (!t) return "";
  if (t === "믹싱") return "믹스 세션"; // 사용자 표기 선호(믹싱 → 믹스)
  return `${t} 세션`;
}

/**
 * 캘린더 제목 뒤 종류 태그 — `[녹음]`·`[믹스]`(2026-10-22 사용자 요청 — 월간뷰에서 녹음인지 믹스인지 식별이 안 됐다).
 * 짧은 표기: 대관은 '대관'을 떼고, '기타'는 붙이지 않는다(정보가 없다). 모르는 종류는 그대로.
 */
const TYPE_TAG = { 믹싱: "믹스", "촬영 대관": "촬영", "작업 대관": "작업", 기타: "" };
function sessionTypeTag(session) {
  const t = String(session.session_type || "").trim();
  const tag = Object.hasOwn(TYPE_TAG, t) ? TYPE_TAG[t] : t;
  return tag ? `[${tag}]` : "";
}

function eventInputForSession(session, project) {
  // ⚠️ trim 필수 — 공백만 든 값(" ")은 truthy라 그대로 두면 제목 앞자리를 차지하고, 화면상으로는
  // "아티스트를 안 적었는데 프로젝트명이 안 붙는다"로 보인다(값이 있는지 없는지 눈으로 구분이 안 된다).
  const company = String(project.production_company || project.artist_company || "").trim(); // 제작사 우선, 없으면 레이블(레이블 자체 제작분)
  // 앞자리 = **누구의 일인지**. 아티스트가 있으면 아티스트, 없으면 **프로젝트명**으로 대신한다
  // (2026-08-03 사용자 요청 — 아티스트를 안 적으면 제목이 회사 이름 하나뿐이라 그 회사의 여러 일정이
  //  캘린더에서 전부 같은 제목으로 보였다). 아티스트가 있으면 종전대로 프로젝트명은 넣지 않는다 —
  //  제목이 길어지고, 프로젝트명은 이벤트 설명 맨 앞에 이미 있다.
  const who = String(project.artist || "").trim() || String(project.title || "").trim();
  const baseTitle = [who, company].filter(Boolean).join(" · ") || "스튜디오 세션"; // 아티스트 먼저(2026-07-05 사용자 요청 — 이전엔 회사가 먼저)
  // 취소된 세션은 캘린더에서 삭제하지 않고 제목에 '(취소)' prefix를 붙여 기록으로 남긴다(2026-07-15 사용자 요청).
  const cancelable = session.status === "취소" ? `(취소) ${baseTitle}` : baseTitle;
  // 종류 태그는 장소(@) 앞 — `루나 · 뮤직팜 [녹음] @잠실실내체육관`.
  const typeTag = sessionTypeTag(session);
  const typed = typeTag ? `${cancelable} ${typeTag}` : cancelable;
  // 외부 일정은 **제목 맨 뒤에 장소**를 붙인다(2026-08-03 사용자 요청 — 월간뷰·알림에는 제목만 보여서
  // 어디서 하는 일정인지 열어봐야 알았다). 라벨은 자동완성에서 고를 때만 생기고, 스튜디오 룸 세션은
  // sessionFields가 null로 지우므로 여기 조건 하나로 '외부 일정만'이 성립한다.
  const placeTag = String(session.location_label || "").trim();
  const title = placeTag ? `${typed} @${placeTag}` : typed;
  // 담당 디렉터(다대다) 이름 — 본명 (활동명) 병기(전면 병기 통일, 2026-07-05). 캘린더 설명에 포함.
  const directors = session.id ? listSessionDirectors(session.id).map((d) => personLabel(d.name, d.activity_name)).filter(Boolean) : [];
  // 담당 엔지니어(다대다, 2026-07-05) — 배정된 전원을 콤마로 병기(레거시 engineer_name은 첫 명뿐이라 여러 명일 때 누락됨).
  const engineers = session.id ? listSessionEngineers(session.id).map((e) => e.name).filter(Boolean) : [];
  const description = [
    project.title ? `프로젝트: ${project.title}` : "", // 맨 앞에 프로젝트명(2026-07-05 사용자 요청 — 캘린더 공유 시 식별용)
    session.session_type ? `종류: ${sessionTypeLabel(session)}` : "",
    session.booker_name ? `예약: ${session.booker_name}` : "",
    engineers.length ? `엔지니어: ${engineers.join(", ")}` : "",
    directors.length ? `디렉터: ${directors.join(", ")}` : "",
    session.memo ? `메모: ${session.memo}` : "",
    config.baseUrl ? `${config.baseUrl}/projects/${session.project_id}` : "",
  ].filter(Boolean).join("\n");
  const attendees = sessionAttendeeEmails(session, project); // 프로젝트 매니저·예약담당자·담당엔지니어 이메일(참석자)
  const autoAccept = houseEngineerEmails(); // 하우스 엔지니어만 자동 수락, 나머지는 본인이 수락
  // 룸에 캘린더가 지정돼 있으면 그 캘린더로(예: Studio C 전용 캘린더). 없으면 null → 스튜디오 캘린더.
  const room = session.room_id ? getRoom(session.room_id) : null;
  const calendarId = (room && room.gcal_calendar_id) || null;
  return { title, location: session.location || calendar.getStudioLocation(), description, attendees, autoAccept, calendarId, date: session.session_date, start: session.start_time, end: session.end_time, endDate: session.all_day ? session.end_date : null };
}

/**
 * 세션 저장 후 구글 캘린더 일정 동기화(생성/수정). fail-safe(예약은 안 막힘) + 결과 반환.
 * 반환 { synced, setup?, reason?, kept?, overwrote?, gone? } — calFlash가 안내 문구를 고른다.
 *
 * 🔒 **구글에서 바꾼 것을 말없이 덮어쓰지 않는다**(개편 7단계, 07 문서 §4-2):
 *  · 구글 값 = 마지막으로 보낸 값 → 평소대로 전부 보낸다
 *  · 다르고, 이번 저장이 시간을 고쳤다(`prevKey`≠지금) → ERP 값으로 덮고, 덮은 값을 `overwrote`로 알린다
 *  · 다르고, 시간은 안 고쳤다 → 시간만 빼고 보낸다(`kept`)
 *  · 구글에서 지워졌다 → 다시 만들지 않는다(`gone`)
 * `force` = 확인 화면에서 사람이 'ERP 시간으로'를 고른 경우 — 위 판단 없이 보낸다.
 */
async function syncSessionEvent(user, session, { prevKey = null, force = false } = {}) {
  const project = getProjectForUser(user, session.project_id);
  if (!project) return { synced: false, reason: "프로젝트를 찾을 수 없음" };
  // 취소된 세션도 삭제하지 않고 '(취소)' 제목으로 업데이트해 기록으로 남긴다(eventInputForSession이 prefix 처리, 2026-07-15 사용자 요청).
  // 실제 세션 삭제(/delete)는 여전히 캘린더 일정도 삭제한다 — 취소(기록 유지) ≠ 삭제(제거).
  const st = calendar.syncStatus(); // 설정 수준 준비 상태(미연동/캘린더 미선택 등)
  // setup=true → 설정 문제(환경설정에서 캘린더를 고르면 된다). 없으면 API 오류라 안내 문구가 달라야 한다.
  if (!st.ok) return { synced: false, setup: true, reason: st.reason };
  // 캘린더에 한 번도 올라간 적 없는(gcal_event_id NULL) 세션을 '취소'하면 새로 만들지 않는다.
  // updateEvent(null)이 createEvent로 폴백하므로, 미연동 중 만든 세션을 나중에 연동 후 취소하면
  // 없던 '(취소)' 일정이 새로 생기던 것 차단(전수 점검 2026-07-15). 이미 있는 일정만 '(취소)' 제목 반영.
  if (session.status === "취소" && !session.gcal_event_id) return { synced: true };
  try {
    const input = eventInputForSession(session, project);
    const erpKey = calendar.sessionTimesKey(session);
    let current = null, kept = false, overwrote = "";
    if (session.gcal_event_id) {
      const now = await calendar.inspectEvent(session.gcal_event_id, session.gcal_calendar_id);
      if (now.state === "error") return { synced: false, reason: "구글 캘린더 일정을 읽지 못함(서버 로그 확인)" };
      if (now.state === "gone") {
        if (session.status === "취소") { calendarCheck.resolve(session.id); return { synced: true }; } // 취소 기록은 되살리지 않는다
        calendarCheck.note(session.id, { gone: true });
        return { synced: false, gone: true, reason: "구글 캘린더에서 지워진 일정" };
      }
      current = now.event;
      if (!force && now.key && now.key !== erpKey && now.key !== session.gcal_sent) {
        const timeChanged = Boolean(prevKey && prevKey !== erpKey);
        if (!timeChanged) kept = true;
        else if (now.key !== prevKey) overwrote = now.key; // 기록이 없는 옛 세션: 고치기 전 값과 같았으면 덮은 게 없다
      }
      if (kept) { input.keepTimes = true; calendarCheck.note(session.id, { googleKey: now.key }); }
    }
    const newId = await calendar.updateEvent(session.gcal_event_id || null, input, session.gcal_calendar_id, { recreate: false, current });
    if (!newId) return { synced: false, reason: "구글 캘린더 API 오류(서버 로그 확인)" };
    // 일정 id와 함께 **어느 캘린더에 있는지**도 기록한다 — 룸을 바꿔 다른 캘린더로 옮겨 갈 때·삭제할 때 출발지가 된다.
    const calId = calendar.targetCalendarId(input);
    if (newId !== session.gcal_event_id || calId !== session.gcal_calendar_id) setSessionEventId(session.id, newId, calId);
    if (!kept) { setSessionSent(session.id, erpKey); calendarCheck.resolve(session.id); }
    return { synced: true, ...(kept ? { kept } : {}), ...(overwrote ? { overwrote } : {}) };
  } catch (e) {
    console.error("[sessions] 캘린더 동기화 실패 —", (e && e.message) || e);
    return { synced: false, reason: "동기화 중 오류(서버 로그 확인)" };
  }
}

/**
 * 캘린더 동기화 결과 → flash 키. 실패는 **원인별로 문구가 달라야** 한다(2026-08-03 사용자 요청):
 * 설정 문제는 사용자가 환경설정에서 고칠 수 있고, API 오류는 다시 저장하거나 재동기화할 일이다.
 */
function calFlash(cal, okKey) {
  if (!cal) return okKey;
  if (cal.gone) return `${okKey}_cal_gone`;
  if (cal.kept) return `${okKey}_cal_kept`;
  if (cal.synced !== false) return okKey;
  return cal.setup ? `${okKey}_cal_off` : `${okKey}_cal_err`;
}

/** 세션 시간 겹침 안내 페이지(409, 앱 내부 세션끼리 · 같은 룸). */
function sessionConflictMessage(c, user) {
  const when = [c.session_date, [c.start_time, c.end_time].filter(Boolean).join("–")].filter(Boolean).join(" ");
  const room = c.room_name || "룸 미지정";
  return errorPage({
    code: 409,
    title: "세션 시간이 겹칩니다",
    message: `같은 룸(${room})에 이미 같은 시간대 ${c.session_type} 세션이 있습니다 — ${c.project_title} (${when}). 다른 시간이나 다른 룸을 고르세요. 겹치는 줄 알면서 등록하려면 폼으로 돌아가 그대로 저장하면 확인창이 뜹니다.`,
    user,
  });
}

// ── 전역 일정(다가오는 세션 + 지난 세션) ──
router.get("/sessions", requireAuth, (req, res) => {
  const editable = canEdit(req.user);
  const view = req.query.view === "list" ? "list" : "calendar"; // 기본=캘린더(서베이, 2026-07-11 사용자 요청)
  const viewTab = (v, label) =>
    `<a href="/sessions?view=${v}" class="rounded-md px-3 py-1 text-sm ${view === v ? "bg-primary text-primary-fg" : "text-muted hover:text-fg"}">${label}</a>`;
  const viewToggle = `<div class="ml-auto flex gap-0.5 rounded-lg border border-border p-0.5">${viewTab("list", "목록")}${viewTab("calendar", "캘린더")}</div>`;

  let content;
  if (view === "calendar") {
    const ym = /^\d{4}-\d{2}$/.test(req.query.month || "") ? req.query.month : todayYmd().slice(0, 7);
    content = monthCalendar(ym, sessionsForCalendar(req.user, ym), { canEdit: editable, openId: Number(req.query.open) || null }); // 앞뒤 달 넘침 포함(구글식). 카드 래퍼 없이 — 그리드 라인으로 화면 끝까지(full)
  } else {
    const managers = editable ? listProjectManagers() : [];
    const rooms = editable ? listRooms({ bookableOnly: true }) : []; // 예약은 최상위 단위로만(하위 공간·Lounge 제외)
    // 이름/프로젝트 검색(?q=): 조회된 목록을 프로젝트명·예약자·엔지니어·종류·메모로 필터(인메모리, 대소문자 무시).
    const q = String(req.query.q || "").trim();
    const ql = q.toLowerCase();
    const matchesQ = (s) =>
      !ql ||
      [s.project_title, s.artist, s.artist_company, s.production_company, s.booker_name, s.engineer_name, s.session_type, s.memo]
        .filter(Boolean).join(" ").toLowerCase().includes(ql);
    const up = upcomingSessions(req.user, { limit: 50 }).filter(matchesQ);
    const past = pastSessions(req.user, { limit: 20 }).filter(matchesQ);
    // 접기 섹션 → 탭바(일정=다가오는 / 지난 세션). ?stab=upcoming(기본)/past, view=list·검색어 유지.
    const stab = req.query.stab === "past" ? "past" : "upcoming";
    const searchBoxHtml = searchBox({
      action: "/sessions", q, placeholder: "프로젝트 · 예약 담당자 · 엔지니어 검색", label: "세션 검색",
      suggestUrl: "/sessions/suggest",
      hidden: `<input type="hidden" name="view" value="list" /><input type="hidden" name="stab" value="${esc(stab)}" />`,
    });
    const resultNote = q
      ? `<div class="mb-3 text-sm text-muted">"${esc(q)}" 결과 ${up.length + past.length}건 · <a href="/sessions?view=list" class="text-primary hover:underline">전체 보기</a></div>`
      : "";
    const sessTabs = tabBar({
      tabs: [
        { key: "upcoming", label: `일정 ${up.length}` },
        { key: "past", label: `지난 세션 ${past.length}` },
      ],
      activeKey: stab,
      hrefFn: (k) => `/sessions?view=list&stab=${k}${q ? "&q=" + encodeURIComponent(q) : ""}`,
    });
    const activeSess = stab === "past" ? past : up;
    // 프로젝트별로 묶어 카드(판) 분리 — 같은 프로젝트 세션은 한 판, 다른 프로젝트는 다른 판(프로젝트 목록과 통일감).
    // 첫 등장 순서 유지 = 날짜순(가까운/최근 세션의 프로젝트가 위로).
    const groups = [];
    const gIdx = new Map();
    for (const s of activeSess) {
      if (!gIdx.has(s.project_id)) { gIdx.set(s.project_id, groups.length); groups.push([]); }
      groups[gIdx.get(s.project_id)].push(s);
    }
    // 연락처·회사 옵션 JSON은 페이지당 1회(공유 스크립트) — 행마다 편집 폼이 전체 임베드하면 목록이 수 MB로 불음(2026-07-09~10 스케일 점검).
    const optionsRef = editable && activeSess.length ? "pc-shared-contacts" : "";
    const sharedOpts = optionsRef ? personComboOptionsScript(optionsRef, contactOptions()) + personComboCompanyScript("pc-company-shared", partyOptions({ role: "company" })) : "";
    const listHtml = activeSess.length
      ? `${sharedOpts}<div class="space-y-3">${groups.map((g) => sessionProjectCard(g, { isAdmin: editable, managers, rooms, optionsRef })).join("")}</div>`
      : emptyState(
          stab === "past" ? "지난 세션이 없습니다." : q ? "검색 결과가 없습니다." : "다가오는 세션이 없습니다. ‘+ 새로 만들기’로 예약하세요.",
          { card: true }
        );
    content = `${searchBoxHtml}${resultNote}${sessTabs}${listHtml}`;
  }

  const body = `
    ${flashBanner(req.query)}
    ${editable ? calendarCheckBanner(calendarCheck.pending().length) : ""}
    ${pageHeader({ title: "일정", desc: "스튜디오 세션(녹음 · 믹싱 · 마스터링)", action: viewToggle })}
    ${content}`;
  res.send(layout({ title: "일정", user: req.user, current: "/sessions", body, wide: true })); // 목록·캘린더 모두 넓게(2026-07-16 레이아웃 통일)
});

// ── 캘린더 세션 카드(팝오버 조각) — 칩 클릭 시 app.js가 fetch해 중앙 모달로 표시(2026-07-11) ──
router.get("/sessions/:id/card", requireAuth, (req, res) => {
  const s = getSessionCard(req.user, Number(req.params.id));
  if (!s) return res.status(404).send('<div class="card m-4 text-sm text-muted">세션을 찾을 수 없습니다.</div>');
  res.send(sessionCardModal(s, { canEdit: canEdit(req.user) }));
});

// ── 검색 제안(typeahead JSON) — 다가오는+지난 세션에서 매칭 → 프로젝트 세션 탭으로 이동 ──
router.get("/sessions/suggest", requireAuth, (req, res) => {
  const ql = String(req.query.q || "").trim().toLowerCase();
  if (!ql) return res.json([]);
  const all = [...upcomingSessions(req.user, { limit: 100 }), ...pastSessions(req.user, { limit: 100 })];
  const match = (s) =>
    [s.project_title, s.artist, s.artist_company, s.production_company, s.booker_name, s.engineer_name, s.session_type, s.memo]
      .filter(Boolean).join(" ").toLowerCase().includes(ql);
  const rows = all.filter(match).slice(0, 8);
  res.json(rows.map((s) => ({
    label: s.project_title || s.session_type,
    sub: [s.session_date, s.session_type, s.engineer_name].filter(Boolean).join(" · "),
    href: `/projects/${s.project_id}?tab=sessions`,
  })));
});

// ── 장소 주소 자동완성(JSON) — Google Places API(New) 백엔드 프록시 ──
// 클라가 구글 스크립트를 직접 부르지 않고(=CSP 그대로) 서버가 대신 호출·API 키 미노출. 미설정/오류는 fail-safe([]).
// 반환: [{ label(주요), sub(보조), value(채울 전체 주소) }] — app.js [data-place-suggest]가 드롭다운으로 표시·클릭 시 채움.
router.get("/sessions/place-suggest", requireEditor, asyncHandler(async (req, res) => {
  const q = String(req.query.q || "").trim();
  if (!config.placesApiKey || q.length < 2) return res.json([]);
  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 4000); // 4s 타임아웃(느린 외부 API가 요청을 막지 않게)
    const r = await fetch("https://places.googleapis.com/v1/places:autocomplete", {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Goog-Api-Key": config.placesApiKey },
      body: JSON.stringify({ input: q, languageCode: "ko" }),
      signal: ctrl.signal,
    });
    clearTimeout(timer);
    if (!r.ok) { console.error("[places] autocomplete 실패 HTTP " + r.status); return res.json([]); }
    const data = await r.json();
    const out = (data.suggestions || [])
      .map((s) => s.placePrediction)
      .filter(Boolean)
      .map((p) => ({
        label: (p.structuredFormat && p.structuredFormat.mainText && p.structuredFormat.mainText.text) || (p.text && p.text.text) || "",
        sub: (p.structuredFormat && p.structuredFormat.secondaryText && p.structuredFormat.secondaryText.text) || "",
        value: (p.text && p.text.text) || (p.structuredFormat && p.structuredFormat.mainText && p.structuredFormat.mainText.text) || "",
        placeId: p.placeId || "", // 캘린더 제목 라벨 조회용(/sessions/place-label) — 고른 항목에서만 쓴다
      }))
      .filter((x) => x.value)
      .slice(0, 6);
    res.json(out);
  } catch (e) {
    if (e.name !== "AbortError") console.error("[places] autocomplete 오류: " + (e && e.message)); // fail-safe
    res.json([]);
  }
}));

// ── 캘린더 제목에 붙일 짧은 장소 라벨(JSON, 2026-08-03) ──
// 자동완성에서 **고른 순간** 한 번 호출한다. 저장 경로에 두지 않는 이유: 라벨을 저장할 때 계산하면
// 세션 저장이 외부 API 응답에 묶여, 구글이 느린 날 예약 저장까지 함께 느려진다(캘린더 동기화를 fail-safe로
// 둔 것과 같은 이유). 고르는 순간은 이미 사용자가 네트워크를 기다리는 중이라 한 번 더 붙어도 체감이 없다.
// 라벨 규칙은 lib/place-label(순수 함수) — 국내=장소명/동네+번지, 해외=국가+도시.
router.get("/sessions/place-label", requireEditor, asyncHandler(async (req, res) => {
  const id = String(req.query.id || "").trim();
  // placeId는 URL 경로에 들어가므로 형태를 검증한다(구글 placeId = 영숫자·_·-).
  if (!config.placesApiKey || !/^[A-Za-z0-9_-]{5,512}$/.test(id)) return res.json({ label: "" });
  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 4000);
    const r = await fetch("https://places.googleapis.com/v1/places/" + encodeURIComponent(id) + "?languageCode=ko", {
      headers: {
        "X-Goog-Api-Key": config.placesApiKey,
        "X-Goog-FieldMask": "id,types,displayName,shortFormattedAddress,addressComponents", // 마스크 필수(없으면 400)
      },
      signal: ctrl.signal,
    });
    clearTimeout(timer);
    if (!r.ok) { console.error("[places] details 실패 HTTP " + r.status); return res.json({ label: "" }); }
    res.json({ label: placeLabel(await r.json()) });
  } catch (e) {
    if (e.name !== "AbortError") console.error("[places] details 오류: " + (e && e.message)); // fail-safe — 라벨만 없이 간다
    res.json({ label: "" });
  }
}));

// ── 겹침 경고용 점유 구간(JSON) ──
// 그 날짜·**그 룸**의 점유 구간을 기준일 자정 절대 분축으로 반환(전날 야간분은 start 음수).
// 서버의 겹침 차단(findSessionConflict)과 **같은 함수**(busySessionRanges)를 쓰므로 경고 ≡ 차단.
//
// ⚠️ 구글 캘린더 FreeBusy 합산은 2026-07-23에 제거했다 — 단일 캘린더라 룸을 구분 못 하고 이벤트 id가 없어
// 자기 일정도 못 빼서, 동기화된 세션을 편집할 때마다 거짓 경고가 떴다. 그 경고를 승인하면
// override_conflict=1이 서버의 진짜 검사를 통째로 꺼서 실제 이중 예약이 통과하던 경로였다.
// (앱→구글 단방향이라 캘린더 내용은 사실상 DB 복제 — 룸 점유의 진실원천은 앱 DB다.)
router.get("/sessions/availability", requireEditor, (req, res) => {
  const date = String(req.query.date || "");
  const excludeId = Number(req.query.exclude) || null;
  const room = Number(req.query.room) || 0; // 빈 값 = '룸 미지정'(room_id NULL) → IFNULL 0, 서버 판정과 동일
  const busy = busySessionRanges(date, { excludeId, room }).map((r) => ({
    start: r.start,
    end: r.end,
    label: `${r.room_name || "룸 미지정"} ${r.start_time}–${r.end_time} · ${r.project_title || ""}`.trim(),
  }));
  res.json({ date, busy });
});

function sessionInputError(e, res, user) {
  if (e.message === "SESSION_DATE_REQUIRED")
    return res.status(400).send(errorPage({ code: 400, title: "세션 날짜가 필요합니다", message: "세션 날짜를 입력하세요.", user }));
  if (e.message === "SESSION_TIME_CONFLICT") return res.status(409).send(sessionConflictMessage(e.conflict, user));
  if (e.message === "SESSION_INVOICED")
    return res.status(400).send(errorPage({ code: 400, title: "이미 청구된 세션", message: "이미 청구된 세션은 수정·삭제할 수 없습니다. 청구서를 삭제한 뒤 시도하세요.", user }));
  // 이미 이체한 외주 지급 기록(원천세 신고 근거)이 세션 삭제·엔지니어 배정 해제로 사라지는 것을 막는다.
  if (e.message === "PAYOUT_LOCKED")
    return res.status(409).send(errorPage({ code: 409, title: "지급 완료된 외주 정산이 있습니다", message: "이 세션에 이미 지급 처리된 외주 정산 기록이 있어 삭제하거나 담당 엔지니어를 뺄 수 없습니다. 외주 작업자 > 정산에서 해당 지급을 취소한 뒤 다시 시도하세요.", user }));
  throw e;
}

// ── 세션 추가(프로젝트 하위) ──
router.post("/sessions", requireEditor, asyncHandler(async (req, res) => {
  let s;
  try {
    s = createSession(req.user, Number(req.body.project_id), req.body); // 내부 겹침 검사 + 종료 자동계산
  } catch (e) {
    return sessionInputError(e, res, req.user);
  }
  if (!s) return res.status(404).send("프로젝트를 찾을 수 없습니다.");
  // 다중 룸 도입: 단일 스튜디오 캘린더는 룸을 구분하지 못해 다른 룸 일정으로 오탐 차단이 생긴다.
  // → 구글 FreeBusy 하드 차단은 비활성화하고, 룸별 겹침(앱 DB, createSession 내부 검사)을 정식 차단으로 삼는다.
  //   구글 캘린더 일정 자동 생성/수정/삭제 동기화는 그대로 유지.
  const cal = await syncSessionEvent(req.user, s); // 구글 캘린더에 일정 자동 생성 + 결과
  res.redirect(`/projects/${s.project_id}?tab=sessions&open=${s.id}&flash=${calFlash(cal, "added")}`);
}));

// ── 세션 수정 ──
router.post("/sessions/:id", requireEditor, asyncHandler(async (req, res) => {
  let s;
  const before = getSessionForUser(req.user, Number(req.params.id));
  const prevKey = before ? calendar.sessionTimesKey(before) : null; // 이번 저장이 시간을 고쳤는지 판단용
  try {
    s = updateSession(req.user, Number(req.params.id), req.body);
  } catch (e) {
    if (e.message === "SESSION_INVOICED") {
      const ex = getSessionForUser(req.user, Number(req.params.id));
      return res.redirect(`/projects/${ex ? ex.project_id : ""}?tab=sessions&error=session_invoiced`);
    }
    return sessionInputError(e, res, req.user);
  }
  if (!s) return res.status(404).send("세션을 찾을 수 없습니다.");
  const cal = await syncSessionEvent(req.user, s, { prevKey }); // 일정 수정(id 없으면 생성) + 결과
  const note = cal.overwrote
    ? `notice=${encodeURIComponent(`저장됨 · 구글 캘린더에서 바꾼 ${timesLabel(cal.overwrote)}을 ERP 시간으로 덮어썼습니다`)}&notice_warn=1`
    : `flash=${calFlash(cal, "saved")}`;
  res.redirect(`/projects/${s.project_id}?tab=sessions&open=${s.id}&${note}`);
}));

// ── 일정 취소 / 취소 해제(개편 5단계 — 완료 상태 없음. setSessionStatus가 '취소' 외 값은 전부 '예정'으로) ──
router.post("/sessions/:id/status", requireEditor, asyncHandler(async (req, res) => {
  let r;
  try {
    r = setSessionStatus(req.user, Number(req.params.id), req.body.status);
  } catch (e) {
    if (e.message === "SESSION_INVOICED") {
      const ex = getSessionForUser(req.user, Number(req.params.id));
      return res.redirect(`/projects/${ex ? ex.project_id : ""}?tab=sessions&error=session_invoiced`);
    }
    throw e;
  }
  if (!r) return res.status(404).send("세션을 찾을 수 없습니다.");
  await syncSessionEvent(req.user, r); // 상태변경 캘린더 동기화(취소→'(취소)' 제목 업데이트, 삭제 아님)
  const back = safePath(req.body.return); // 캘린더 팝오버에서 처리하면 캘린더로 복귀(내부 경로만)
  res.redirect(back || `/projects/${r.project_id}?tab=sessions&flash=saved`);
}));


// ── 세션 '청구 안 함'(무료 처리) 토글(2026-07-06 사용자 요청 — 리허설 등 의도적 무료 세션) ──
// 청구 생성 폼(청구 후보 목록)에서만 노출·되돌리기 가능.
router.post("/sessions/:id/waive", requireEditor, (req, res) => {
  let r;
  try {
    r = setSessionWaived(req.user, Number(req.params.id));
  } catch (e) {
    if (e.message === "SESSION_INVOICED") {
      const ex = getSessionForUser(req.user, Number(req.params.id));
      return res.redirect(`/projects/${ex ? ex.project_id : ""}?tab=invoice`);
    }
    throw e;
  }
  if (!r) return res.status(404).send("세션을 찾을 수 없습니다.");
  res.redirect(safePath(req.body.return) || `/projects/${r.project_id}?tab=invoice`); // 청구 대기함에서 누르면 대기함으로(개편 3단계)
});

// ── 캘린더 확인(개편 7단계) — 구글에서 옮기거나 지운 일정을 사람이 골라 맞춘다 ──
const CHECK_PATH = "/sessions/calendar-check";
const checkRedirect = (res, notice, warn = false, extra = "") => res.redirect(`${CHECK_PATH}?notice=${encodeURIComponent(notice)}${warn ? "&notice_warn=1" : ""}${extra}`);

router.get(CHECK_PATH, requireEditor, (req, res) => {
  const body = flashBanner(req.query) + calendarCheckPage({ items: calendarCheck.pending(), status: calendarCheck.status(), conflictId: Number(req.query.conflict) || null });
  res.send(layout({ title: "캘린더 확인", user: req.user, current: "/sessions", body }));
});

router.post(`${CHECK_PATH}/run`, requireEditor, asyncHandler(async (req, res) => {
  const r = await calendarCheck.run();
  checkRedirect(res, r.error || "확인했습니다.", Boolean(r.error));
}));

/** 적용 직전 재확인: 화면에서 본 구글 값(seen)과 지금 값이 같을 때만 진행한다. 다르면 안내하고 false. */
async function sameAsSeen(req, res, s) {
  const now = await calendar.inspectEvent(s.gcal_event_id, s.gcal_calendar_id);
  if (now.state === "error") { checkRedirect(res, "구글 캘린더를 읽지 못했습니다. 잠시 뒤 다시 시도하세요.", true); return false; }
  const key = now.state === "gone" ? "gone" : now.key;
  if (key && key === req.body.seen) return true;
  calendarCheck.note(s.id, now.state === "gone" ? { gone: true } : { googleKey: now.key });
  checkRedirect(res, "그사이 캘린더가 또 바뀌었습니다. 다시 확인하세요.", true);
  return false;
}

const checkAction = (fn) => asyncHandler(async (req, res) => {
  const s = getSessionForUser(req.user, Number(req.params.id));
  if (!s || !s.gcal_event_id || s.status === "취소") return checkRedirect(res, "이미 처리됐거나 없는 일정입니다.", true);
  if (!(await sameAsSeen(req, res, s))) return;
  try {
    await fn(req, res, s);
  } catch (e) {
    if (e.message === "SESSION_INVOICED") return checkRedirect(res, "이미 청구된 세션이라 ERP에서 바꿀 수 없습니다.", true);
    if (e.message === "SESSION_TIME_CONFLICT") {
      const c = e.conflict;
      return checkRedirect(res, `같은 룸에 겹치는 세션이 있습니다 — ${c.project_title} (${c.session_date} ${c.start_time}–${c.end_time})`, true, `&conflict=${s.id}`);
    }
    throw e;
  }
});

// 캘린더 시간으로 변경 — 구글은 이미 그 시간이라 다시 보내지 않는다.
router.post("/sessions/:id/calendar-apply", requireEditor, checkAction(async (req, res, s) => {
  const times = calendar.sessionTimesFromKey(req.body.seen);
  if (!times) return checkRedirect(res, "ERP에 저장할 수 없는 시간입니다(24시간 이상). ERP에서 직접 고치세요.", true);
  setSessionTimes(req.user, s.id, times, { allowConflict: req.body.override_conflict === "1" });
  setSessionSent(s.id, req.body.seen);
  calendarCheck.resolve(s.id);
  checkRedirect(res, "ERP를 캘린더 시간으로 바꿨습니다.");
}));

// ERP 시간으로 되돌리기 · 다시 보내기 · (지워진 일정) 다시 올리기
router.post("/sessions/:id/calendar-push", requireEditor, checkAction(async (req, res, s) => {
  const gone = req.body.seen === "gone";
  const r = await syncSessionEvent(req.user, gone ? { ...s, gcal_event_id: null, gcal_calendar_id: null } : s, { force: true });
  if (!r.synced) return checkRedirect(res, "구글 캘린더에 반영하지 못했습니다. 잠시 뒤 다시 시도하세요.", true);
  checkRedirect(res, gone ? "캘린더에 다시 올렸습니다." : "캘린더를 ERP 시간으로 바꿨습니다.");
}));

// 구글에서 지운 일정 → 세션 취소(세션은 남는다). 구글에는 새로 만들지 않는다.
router.post("/sessions/:id/calendar-cancel", requireEditor, checkAction(async (req, res, s) => {
  if (req.body.seen !== "gone") return checkRedirect(res, "캘린더에 남아 있는 일정입니다.", true);
  setSessionStatus(req.user, s.id, "취소");
  calendarCheck.resolve(s.id);
  checkRedirect(res, "세션을 취소했습니다.");
}));

// ── 세션 삭제 ──
/** 변경 이력용 요약 — 지운 뒤엔 번호로 찾을 수 없어 날짜·시간·종류·프로젝트를 적는다(메모 제외). */
function deletedSessionLabel(s, title) {
  const days = s.end_date && s.end_date !== s.session_date ? `${s.session_date}~${s.end_date}` : s.session_date;
  const time = s.all_day ? "종일" : [s.start_time, s.end_time].filter(Boolean).join("–");
  return `#${s.id} ${[days, time, s.session_type].filter(Boolean).join(" ")} · ${title || ""}`;
}

router.post("/sessions/:id/delete", requireEditor, asyncHandler(async (req, res) => {
  const id = Number(req.params.id);
  const existing = getSessionForUser(req.user, id); // 일정 삭제용 gcal_event_id 확보
  let r;
  try {
    r = deleteSession(req.user, id);
  } catch (e) {
    if (e.message === "SESSION_INVOICED") {
      return res.redirect(`/projects/${existing ? existing.project_id : ""}?tab=sessions&error=session_invoiced`);
    }
    return sessionInputError(e, res, req.user);
  }
  if (!r) return res.status(404).send("세션을 찾을 수 없습니다.");
  const project = getProjectForUser(req.user, r.project_id);
  logAudit(req.user, "session.delete", deletedSessionLabel(existing, project && project.title));
  if (existing && existing.gcal_event_id) await calendar.deleteEvent(existing.gcal_event_id, existing.gcal_calendar_id);
  res.redirect(`/projects/${r.project_id}?tab=sessions&flash=deleted`);
}));

module.exports = router;
module.exports.eventInputForSession = eventInputForSession; // settings.routes.js 캘린더 재동기화 버튼에서 재사용(제목 포맷 통일)
module.exports.syncSessionEvent = syncSessionEvent; // 회귀 테스트(취소+무id 유령 일정 가드) 재사용
module.exports.calFlash = calFlash; // 회귀 테스트(동기화 실패 안내 분기) 재사용
module.exports.sessionInputError = sessionInputError; // /new(빠른 생성)가 같은 오류 화면(겹침·지급 잠금)을 쓰게
