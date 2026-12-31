"use strict";

/** 관리(/settings) 렌더 — 환경설정·콘텐츠·담당자·시스템 탭 섹션 + 행 렌더러. src/routes/settings.routes.js에서 분리. */

const { bookerOptions } = require("./views.sessions"); // 목록에 없는 값 보존까지 세션 폼과 같은 옵션
const { db } = require("./db");
const { isChief, PERMISSIONS, permsOf } = require("./auth");
const { config, ROLES, ROLE_LABELS } = require("./config");
const {
  listProjectManagers,
  listRooms,
  listTaskTypes,
  getStudioInfo,
  getStudioLogo,
  getProMinutes,
  getDefaultBooker,
} = require("./data");
const { esc, formatBytes, tabBar } = require("./views");
const { facts, fieldRow } = require("./views.party");
const drive = require("./drive");
const calendar = require("./calendar");
const alerts = require("./notify");
const mailer = require("./mailer");
const { localFileCount, driveFileCount } = require("./lib/storage-migrate");
const fs = require("fs");
const path = require("path");
const { backupDir } = require("./lib/maintenance");
const { listAudit } = require("./lib/audit");
const { kstDateTime, kstYmd, todayYmd } = require("./lib/date"); // DB는 UTC — 표시는 KST(2026-07-20)
const { getState } = require("./db");

// 감사 로그 action → 화면 라벨(2026-07-20 인증 기록 추가와 함께). 여기 없는 action은 원문 그대로 보인다 —
// 새 action을 추가할 때 이 맵을 안 고쳐도 화면이 깨지지 않게(라벨은 읽기 편의일 뿐 진실원천은 action 문자열).
// 조회는 Object.hasOwn으로 — `AUDIT_LABELS["constructor"]`는 프로토타입 체인 때문에 함수 객체가 잡힌다.
const AUDIT_LABELS = {
  "auth.login": "구글 로그인",
  "auth.access": "접속",
  "auth.deny": "로그인 거부",
  "session.delete": "세션 삭제",
  "project.delete": "프로젝트 삭제",
  "user.role": "역할 변경",
  "user.perm": "권한 변경",
};

/** 화면 안의 구역 — 제목 줄(오른쪽에 버튼 하나)과 줄들. */
const block = (title, inner, action = "") => `<section class="mt-8 first:mt-0"><div class="flex min-h-[2.75rem] items-center justify-between gap-3 border-b border-border text-sm"><h3 class="font-semibold">${title}</h3>${action}</div>${inner}</section>`;
const NONE = `<p class="py-2.5 text-sm text-muted">없음</p>`;
const okText = (ok, on, off) => (ok ? esc(on) : `<span class="text-warning">${esc(off)}</span>`);

/** 설정 화면의 저장 줄 — `data-dirty-form`과 짝(안 바뀌면 흐리고, 바꾼 채 나가면 경고). */
function saveRow() {
  return `<div class="flex items-center justify-end gap-3 pt-3">
    <span class="text-xs text-warning" data-dirty-hint hidden>저장되지 않은 변경사항</span>
    <button class="btn-primary transition" type="submit" data-dirty-save>저장</button>
  </div>`;
}

/**
 * 줄 메뉴(⋯) — 위로·아래로·삭제. 버튼은 `form=`으로 표 바깥의 숨은 폼을 가리킨다(폼 안에 폼 금지).
 * @param {string} name 읽어 주는 이름 @param {{up:string,down:string,del:string}} ids 폼 id
 */
function rowMenu(name, { up, down, del }) {
  const item = (form, label, cls = "") => `<button class="block w-full px-4 py-2.5 text-left text-sm hover:bg-elevated sm:py-2 ${cls}" type="submit" form="${form}">${label}</button>`;
  return `<details class="relative shrink-0" data-menu>
        <summary class="btn-ghost btn-sm cursor-pointer list-none px-2.5 [&::-webkit-details-marker]:hidden" aria-label="${esc(name)} 메뉴">⋯</summary>
        <div class="absolute right-0 z-20 mt-1 w-32 overflow-hidden rounded-lg border border-border bg-bg py-1 shadow-lg">${item(up, "위로")}${item(down, "아래로")}${item(del, "삭제", "text-danger")}</div>
      </details>`;
}
/** rowMenu가 가리키는 숨은 폼 셋. */
function rowMenuForms(base, { up, down, del }, confirm) {
  return `
    <form id="${up}" method="post" action="${base}/move" hidden><input type="hidden" name="dir" value="up" /></form>
    <form id="${down}" method="post" action="${base}/move" hidden><input type="hidden" name="dir" value="down" /></form>
    <form id="${del}" method="post" action="${base}/delete" hidden data-confirm="${esc(confirm)}"></form>`;
}
/** 목록 아래의 새 줄 — 이름만 적고 [추가]. */
function addRow({ action, name, placeholder, hidden = "" }) {
  return `<form method="post" action="${action}" class="mt-3 flex items-center gap-2">${hidden}
        <input class="input min-w-0 flex-1" name="${name}" placeholder="${esc(placeholder)}" aria-label="${esc(placeholder)}" autocomplete="off" required />
        <button class="btn-ghost shrink-0" type="submit">추가</button>
      </form>`;
}

/** 부트스트랩 치프(ADMIN_EMAIL)는 강등/비활성 불가 — 잠금 방지. */
function isBootstrapChief(user) {
  return Boolean(config.adminEmail) && user && user.email === config.adminEmail;
}

function listUsers() {
  // 연계된 작업 담당자(project_managers)의 전화를 함께 — 하우스 엔지니어 정보 수정 폼에 표시
  return db().prepare(`SELECT u.*, pm.phone AS mgr_phone FROM users u
       LEFT JOIN project_managers pm ON pm.user_id = u.id
       ORDER BY u.active DESC, u.role, u.email`).all();
}

/** 스태프 계정 — 로그인할 수 있는 사람. 추가·역할·삭제는 치프만, 스태프는 보기만. */
function peopleTab(currentUser) {
  const chief = isChief(currentUser);
  const add = chief
    ? `<form method="post" action="/settings/users" class="mt-3 flex flex-wrap items-center gap-2">
          <input class="input min-w-0 flex-1 basis-32" name="user_name" placeholder="이름" aria-label="이름" autocomplete="off" />
          <input class="input min-w-0 flex-[2] basis-48" type="email" name="email" placeholder="구글 이메일" aria-label="구글 이메일" required />
          <select class="input w-auto" name="role" aria-label="역할">${roleOptions("staff")}</select>
          <button class="btn-ghost shrink-0" type="submit">추가</button>
        </form>`
    : "";
  return `<div>${listUsers().map((u) => userRow(u, currentUser, chief)).join("") || NONE}</div>${add}`;
}

/** 작업 종류 화면 — 후반작업 카탈로그(금액 없음). */
function taskTypesPane() {
  const rows = listTaskTypes({ includeInactive: true });
  return `
      <section id="task-types-section">    ${rows.length ? `<form method="post" action="/settings/task-types/bulk" id="task-types-bulk-form" data-dirty-form>
          <div class="space-y-1.5">${rows.map(taskTypeRow).join("")}</div>${saveRow()}
        </form>${rows.map((t) => rowMenuForms(`/settings/task-types/${t.id}`, taskTypeForms(t), `'${t.label}' 작업 종류를 삭제할까요? 이 종류로 만든 작업은 남지만 이름이 코드로 보입니다.`)).join("")}` : NONE}
        ${addRow({ action: "/settings/task-types", name: "label", placeholder: "새 작업 종류" })}
      </section>`;
}

/** 자료 저장(공유 드라이브) 상태 + 서버에 남은 파일 옮기기. 설정은 환경변수로만 바꾼다. */
function driveStorageSection() {
  if (!drive.isLinked()) return block("자료 저장", facts([["위치", okText(false, "", "서버 디스크 — 공유 드라이브 미설정")]]));
  const localN = localFileCount();
  return block("자료 저장", facts([
    ["위치", "공유 드라이브 omg-studios-erp"],
    ["파일", `${driveFileCount()}개`],
    ["서버에 남은 파일", localN ? `<form method="post" action="/settings/migrate-drive" class="flex flex-wrap items-center gap-3" data-confirm="서버에 남은 파일 ${localN}개를 공유 드라이브로 옮길까요? 옮긴 뒤 서버의 원본은 지웁니다."><span class="text-warning">${localN}개</span><button class="btn-ghost btn-sm" type="submit">드라이브로 옮기기</button></form>` : ""],
  ]), `<a class="btn-ghost btn-xs" href="/settings/drive-check">연결 확인</a>`);
}

/** 스튜디오 캘린더 — 세션을 자동으로 올릴 구글 캘린더. */
async function studioCalendarSection(chief = false) {
  const relink = `<a class="underline" href="/auth/google">구글 계정 연결</a>`;
  const note = (html) => block("캘린더", `<p class="py-2.5 text-sm text-warning">${html}</p>`);
  if (!config.googleConfigured) return note("구글 로그인이 설정되지 않았습니다.");
  // 캘린더는 관리자 OAuth 토큰을 쓴다(Drive 서비스 계정과 별개).
  if (!drive.isOAuthLinked()) return note(`연결된 구글 계정이 없습니다. ${relink}`);
  const calendars = await calendar.listCalendars();
  const current = calendar.getStudioCalendarId();
  if (!calendars.length) return note(`캘린더 목록을 불러오지 못했습니다. ${relink}`);
  const known = calendars.some((c) => c.id === current);
  const form = `<form method="post" action="/settings/studio-calendar" class="pt-1.5" data-dirty-form>
      ${fieldRow("세션을 올릴 곳", `<select class="input" name="calendar_id">
            <option value="" ${current ? "" : "selected"}>사용 안 함</option>
            ${current && !known ? `<option value="${esc(current)}" selected>(목록에 없음)</option>` : ""}
            ${calendars.map((c) => `<option value="${esc(c.id)}" ${c.id === current ? "selected" : ""}>${esc(c.summary)}${c.primary ? " · 기본" : ""}</option>`).join("")}
          </select>`)}
      ${saveRow()}
    </form>`;
  // 이미 올라간 일정을 지금 표기로 다시 쓴다(치프 전용 라우트).
  const resync = current && chief
    ? `<form method="post" action="/settings/resync-calendar" data-confirm="캘린더에 올라간 세션 일정(취소 포함)의 제목·설명을 지금 방식으로 다시 씁니다. 계속할까요?"><button class="btn-ghost btn-xs" type="submit">일정 다시 쓰기</button></form>`
    : "";
  return block("캘린더", form, resync);
}

/** 장소 — 룸과 외부 장소. 같은 장소끼리만 시간 겹침을 검사한다. 계층 없는 평면 목록(sort_order). */
function roomsSection(calendars = []) {
  const rooms = listRooms({ includeInactive: true });
  return `
    <section id="rooms-section">  ${rooms.length ? `<form method="post" action="/settings/rooms/bulk" id="rooms-bulk-form" data-dirty-form>
        <div class="space-y-1.5">${rooms.map((r) => roomRow(r, calendars)).join("")}</div>${saveRow()}
      </form>${rooms.map((r) => rowMenuForms(`/settings/rooms/${r.id}`, roomForms(r), `'${r.name}' 장소를 삭제할까요? 이 장소로 예약된 세션은 '장소 미지정'으로 바뀝니다.`)).join("")}` : NONE}
      ${addRow({ action: "/settings/rooms", name: "room_name", placeholder: "새 장소", hidden: '<input type="hidden" name="bookable" value="1" />' })}
    </section>`;
}

const roomForms = (r) => ({ up: `room-mv-u-${r.id}`, down: `room-mv-d-${r.id}`, del: `room-del-${r.id}` });

/** 장소 한 줄 — 좁으면 이름·⋯이 첫 줄, 나머지가 아랫줄. */
function roomRow(r, calendars = []) {
  const check = (name, on, label) => `<label class="flex cursor-pointer items-center gap-1.5 whitespace-nowrap text-sm"><input type="checkbox" name="${name}_${r.id}" value="1" ${on ? "checked" : ""} class="h-4 w-4 rounded border-border text-primary" /> ${label}</label>`;
  return `
    <div class="flex flex-wrap items-center gap-x-3 gap-y-1.5 max-sm:pb-2 sm:flex-nowrap" id="room-${r.id}">
      <input class="input min-w-0 flex-1" name="room_name_${r.id}" value="${esc(r.name)}" aria-label="장소 이름" autocomplete="off" required />
      <div class="order-last flex w-full flex-wrap items-center gap-3 sm:order-none sm:w-auto sm:flex-nowrap">
        ${check("bookable", r.bookable, "예약")}${check("is_external", r.is_external, "외부")}
        ${roomCalendarSelect(r, calendars)}
      </div>
      ${rowMenu(r.name, roomForms(r))}
    </div>`;
}

/**
 * 룸별 캘린더 select(2026-10-22 — Studio C는 다른 룸과 장소가 안 겹쳐 따로 보고 싶다는 요청).
 * 캘린더 목록이 없으면(구글 미연동·자동 연동 꺼짐) **그리지 않는다** — 값이 안 오면 updateRoom이 기존 지정을 보존한다.
 * 지정된 캘린더가 목록에 없어도(권한 해제 등) 옵션으로 살려 둔다(전 화면 불변식 — 안 그러면 다른 칸만 고쳐 저장해도 지정이 지워진다).
 */
function roomCalendarSelect(r, calendars) {
  if (!calendars.length) return "";
  const cur = r.gcal_calendar_id || "";
  const known = calendars.some((c) => c.id === cur);
  return `<select class="input w-auto min-w-0 max-sm:flex-1 sm:w-[11rem]" name="gcal_calendar_${r.id}" aria-label="${esc(r.name)} 캘린더">
        <option value="" ${cur ? "" : "selected"}>기본 캘린더</option>
        ${cur && !known ? `<option value="${esc(cur)}" selected>(목록에 없음)</option>` : ""}
        ${calendars.map((c) => `<option value="${esc(c.id)}" ${c.id === cur ? "selected" : ""}>${esc(c.summary)}</option>`).join("")}
      </select>`;
}

/** 예약 기본값 — 새 세션에 미리 채워지는 값 셋. 한 폼·한 저장. */
function bookingDefaultsSection() {
  return `<form method="post" action="/settings/booking-defaults" data-dirty-form>
        ${fieldRow("세션 시간", `<span class="flex items-center gap-2"><input class="input w-24" name="pro_hours" type="number" step="0.5" min="0.5" value="${esc(String(getProMinutes() / 60))}" /><span class="text-sm">시간 · 녹음 제외</span></span>`)}
        ${fieldRow("예약 담당자", `<select class="input" name="default_booker">
            <option value="">지정 안 함</option>
            ${bookerOptions(listProjectManagers(), getDefaultBooker() || "")}
          </select>`)}
        ${fieldRow("일정 주소", `<input class="input" name="studio_location" value="${esc(calendar.getStudioLocation())}" />`)}
        ${saveRow()}
      </form>`;
}

/** 스튜디오 정보 — 견적서·내역서·거래명세서 PDF의 공급자란과 로고. */
function studioInfoSection() {
  const s = getStudioInfo();
  const logo = getStudioLogo();
  const field = (name, label, ph = "") => fieldRow(label, `<input class="input" name="${name}" value="${esc(s[name] || "")}"${ph ? ` placeholder="${ph}"` : ""} />`);
  return `<form method="post" action="/settings/studio-info" data-dirty-form>
        ${field("studio_biz_name", "상호")}
        ${field("studio_biz_no", "사업자번호", "000-00-00000")}
        ${field("studio_owner_name", "대표자")}
        ${field("studio_tel", "연락처")}
        ${field("studio_biz_type", "업태")}
        ${field("studio_biz_item", "종목")}
        ${field("studio_address", "주소")}
        ${saveRow()}
      </form>
      <div class="mt-8">${block("로고", `
        ${logo ? `<img src="${esc(logo)}" alt="로고" class="mt-3 max-h-20 rounded border border-border bg-white p-2" />` : ""}
        <form method="post" action="/settings/studio-logo" enctype="multipart/form-data" class="mt-3 flex flex-wrap items-center gap-2">
          <input class="min-w-0 flex-1 text-sm" type="file" name="logo" accept="image/png,image/jpeg" aria-label="로고 파일(PNG·JPG, 2MB까지)" required />
          <button class="btn-ghost shrink-0" type="submit">올리기</button>
        </form>`, logo ? `<form method="post" action="/settings/studio-logo/delete" data-confirm="로고를 삭제할까요?"><button class="btn-ghost btn-xs text-danger" type="submit">삭제</button></form>` : "")}</div>`;
}

/**
 * 알림 — 웹훅(Slack/Discord)과 청구 메일을 한 폼·한 저장으로. 테스트 발송은 따로.
 * ⚠️ 저장은 치프 전용(requireChief). 스태프에게는 상태만.
 */
function alertsSection(chief = true) {
  const url = alerts.getConfiguredWebhook();
  const env = alerts.envWebhookActive();
  const list = mailer.getRecipients();
  if (!chief) {
    return `${facts([["웹훅", okText(url || env, "설정됨", "없음")], ["청구 메일", okText(list.length, list.join(", "), "받는 사람 없음")]])}`;
  }
  const warn = (text) => `<p class="mt-1 text-xs text-warning">${text}</p>`;
  const test = (path, label) => `<form method="post" action="${path}"><button class="btn-ghost btn-sm" type="submit">${label}</button></form>`;
  return `<form method="post" action="/settings/alerts" data-dirty-form>
      ${fieldRow("웹훅 주소", `<input class="input" name="webhook_url" value="${esc(url)}" placeholder="https://hooks.slack.com/services/…" />${env ? warn("환경변수 ALERT_WEBHOOK이 우선합니다. 이 값은 쓰이지 않습니다.") : ""}`)}
      ${fieldRow("청구 메일", `<input class="input" name="alert_email" value="${esc(mailer.getRecipientsRaw())}" placeholder="쉼표로 여러 명" />${mailer.gmailClient() ? "" : warn("구글 계정이 연결되지 않아 메일이 나가지 않습니다.")}`)}
      ${saveRow()}
    </form>
    ${url || env || list.length ? `<div class="mt-8 flex flex-wrap gap-2">${url || env ? test("/settings/alert-webhook/test", "웹훅 테스트") : ""}${list.length ? test("/settings/alert-email/test", "메일 테스트") : ""}</div>` : ""}`;
}

/**
 * last_login(UTC) → '오늘/어제/N일 전' 표시.
 * ⚠️**KST 달력 날짜 차이**로 센다(2026-07-20) — 경과 시간(밀리초 나눗셈)으로 세면 20시간 전 로그인이
 * 어제였는데도 '오늘'로 나온다. '오늘/어제'는 시계가 아니라 달력의 말이다.
 */
function lastLoginLabel(iso) {
  if (!iso) return "";
  const day = kstYmd(iso);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return "";
  const days = Math.round((Date.parse(`${todayYmd()}T00:00:00Z`) - Date.parse(`${day}T00:00:00Z`)) / 86400000);
  if (!isFinite(days)) return "";
  const label = days <= 0 ? "오늘" : days === 1 ? "어제" : `${days}일 전`;
  return `로그인 ${label}`;
}

const roleOptions = (cur) => ROLES.map((r) => `<option value="${esc(r)}" ${r === cur ? "selected" : ""}>${esc(ROLE_LABELS[r] || r)}</option>`).join("");

/** 계정 한 줄. 치프는 눌러서 이름·전화·역할·삭제. 본인과 기본 치프는 삭제 불가, 본인 역할은 변경 불가. */
function userRow(u, currentUser, chief = true) {
  const isSelf = u.id === currentUser.id;
  const name = u.name || u.email;
  const state = !u.active ? "비활성" : u.google_sub ? lastLoginLabel(u.last_login) : `<span class="text-warning">로그인 전</span>`;
  const cells = `<span class="sheet-main"><span class="font-medium">${esc(name)}</span>${isSelf ? ` <span class="text-muted">나</span>` : ""} <span class="text-muted">${esc(u.email)}</span></span><span class="text-muted">${esc(ROLE_LABELS[u.role] || u.role)}</span><span class="sheet-state text-xs text-muted sm:!min-w-[6rem]">${state}</span>`;
  if (!chief) return `<div class="sheet-row sheet-cells">${cells}</div>`;
  const role = isSelf ? "" : `<form method="post" action="/settings/users/${u.id}/role">${fieldRow("역할", `<select class="input" name="role" data-autosubmit>${roleOptions(u.role)}</select>`)}</form>`;
  const del = isSelf || isBootstrapChief(u)
    ? ""
    : `<form method="post" action="/settings/users/${u.id}/delete" data-confirm="${esc(name)} 계정을 삭제할까요? 로그인할 수 없게 되고 작업 담당자에서도 빠집니다."><button class="btn-ghost text-danger" type="submit">삭제</button></form>`;
  return `<details class="border-b border-border"><summary class="row-link sheet-cells">${cells}</summary>
      <div class="sheet-edit">${role}
        <form method="post" action="/settings/users/${u.id}/edit" id="user-edit-${u.id}">
          ${fieldRow("이름", `<input class="input" name="user_name" value="${esc(u.name || "")}" autocomplete="off" />`)}
          ${fieldRow("전화", `<input class="input" name="phone" autocomplete="off" value="${esc(u.mgr_phone || "")}" />`)}
        </form>
        <div class="flex items-center justify-between pt-1">${del || "<span></span>"}<button class="btn-primary" type="submit" form="user-edit-${u.id}">저장</button></div>
      </div>
    </details>`;
}

const taskTypeForms = (t) => ({ up: `tt-mv-u-${t.id}`, down: `tt-mv-d-${t.id}`, del: `tt-del-${t.id}` });

function taskTypeRow(t) {
  return `
    <div class="flex items-center gap-3" id="task-type-${t.id}">
      <input class="input min-w-0 flex-1" name="label_${t.id}" value="${esc(t.label)}" aria-label="작업 종류" required />
      ${rowMenu(t.label, taskTypeForms(t))}
    </div>`;
}

/** 구글 연락처 — 저장할 때 자동으로 올라간다. 빠진 사람은 한꺼번에 올린다(치프). */
function googleContactsSection(chief) {
  const count = (cond) => db().prepare(`SELECT COUNT(*) c FROM parties WHERE kind='person'${cond}`).get().c;
  const missing = count(" AND google_resource_name IS NULL");
  return block("연락처", facts([
    ["구글에 있음", `${count("") - missing}명`],
    ["아직 없음", missing ? `<span class="text-warning">${missing}명</span>` : ""],
  ]), chief && missing
    ? `<form method="post" action="/settings/push-contacts" data-confirm="연락처 ${missing}명을 구글 주소록에 새로 만들까요?"><button class="btn-ghost btn-xs" type="submit">구글로 보내기</button></form>`
    : "");
}

// ── 시스템 탭(2026-07-09 관리 개선) — 연동·백업·데이터 상태를 한눈에 + 감사 로그 열람 ──

/** 최신 DB 백업 정보(backups/app-*.db 최대 mtime). 없으면 null. */
function lastBackupInfo() {
  try {
    const dir = backupDir();
    const files = fs.readdirSync(dir).filter((f) => /^app-\d{4}-\d{2}-\d{2}\.db$/.test(f));
    if (!files.length) return { count: 0, latest: null };
    let latest = null;
    for (const f of files) {
      const st = fs.statSync(path.join(dir, f));
      if (!latest || st.mtimeMs > latest.mtimeMs) latest = { name: f, mtimeMs: st.mtimeMs, size: st.size };
    }
    return { count: files.length, latest };
  } catch (_e) { return { count: 0, latest: null }; }
}

/**
 * 시스템 경고 목록(탭 배지·상태 카드 공용). 조용히 죽는 것들의 가시화가 목적:
 * 백업이 26시간 넘게 없으면(cron 침묵 실패) / Drive 미연동 / 캘린더 자동 연동 꺼짐.
 */
function systemWarnings() {
  const warns = [];
  const b = lastBackupInfo();
  if (!b.latest) warns.push("DB 백업 파일이 없습니다. 매일 백업이 돌지 않고 있습니다.");
  else if (Date.now() - b.latest.mtimeMs > 26 * 3600 * 1000) warns.push(`마지막 DB 백업이 ${Math.floor((Date.now() - b.latest.mtimeMs) / 3600000)}시간 전입니다. 매일 백업이 멈췄는지 확인하세요.`);
  // 디스크 여유(2026-07-09 스케일 점검): 디스크가 차면 SQLite 쓰기 실패 = 전면 장애인데 감시가 없었음. 500MB 미만이면 경고.
  const free = diskFreeBytes();
  if (free != null && free < 500 * 1024 * 1024) warns.push(`디스크 여유 공간이 ${formatBytes(free)}뿐입니다. 가득 차면 저장이 실패합니다.`);
  // 자료 저장(서비스 계정)과 OAuth(메일·캘린더·연락처)는 별개 자격증명이라 경고도 나눈다.
  if (!drive.isLinked()) warns.push("공유 드라이브가 설정되지 않아 첨부와 백업이 서버 디스크에만 있습니다.");
  if (config.googleConfigured && !drive.isOAuthLinked()) warns.push("구글 계정이 연결되지 않아 메일·캘린더·연락처가 동작하지 않습니다.");
  if (!getState("studio_calendar_id")) warns.push("스튜디오 캘린더가 꺼져 있어 세션이 구글 캘린더에 올라가지 않습니다.");
  // 청구 알림 메일(2026-07-14): 수신 주소가 없으면 청구가 발행돼도 아무에게도 안 간다(조용한 장애 클래스).
  if (!mailer.getRecipients().length) warns.push("청구 메일을 받을 사람이 없습니다.");
  return warns;
}

/** DB가 있는 디스크의 여유 바이트(측정 불가 플랫폼은 null — 경고·표시 생략). */
function diskFreeBytes() {
  try {
    const st = fs.statfsSync(path.dirname(config.dbPath));
    return Number(st.bavail) * Number(st.bsize);
  } catch (_e) { return null; }
}

/** 시스템 — 확인할 것, 연동·백업·데이터 상태, 기록. chief=수동 백업·접속 기록. */
function systemTab(chief) {
  const warns = systemWarnings();
  let peopleOn = false;
  try { peopleOn = !!require("./people").peopleClient(); } catch (_e) { peopleOn = false; }
  const b = lastBackupInfo();
  const size = (f) => { try { return fs.statSync(f).size; } catch (_e) { return 0; } };
  const cnt = (t) => db().prepare(`SELECT COUNT(*) c FROM ${t}`).get().c;
  const free = diskFreeBytes();
  let version = "";
  try { version = require("../package.json").version || ""; } catch (_e) { /* 무시 */ }
  const upMin = Math.floor(process.uptime() / 60);

  // 변경 이력과 접속 기록은 나눈다 — 한 목록이면 접속 기록이 삭제·청구 기록을 최근 50건 밖으로 밀어낸다.
  const auditRow = (a) => `<div class="sheet-row sheet-cells">
        <span class="shrink-0 tabular text-xs text-muted">${esc(kstDateTime(a.at))}</span>
        <span class="shrink-0 ${a.action === "auth.deny" ? "text-warning" : ""}">${esc(Object.hasOwn(AUDIT_LABELS, a.action) ? AUDIT_LABELS[a.action] : a.action)}</span>
        <span class="sheet-main text-muted">${esc(a.target || "")}${a.ip ? ` · ${esc(a.ip)}` : ""}</span>
        <span class="shrink-0 text-xs text-muted">${esc(a.user_email || "")}</span>
      </div>`;
  const log = (title, rows) => block(title, rows.map(auditRow).join("") || NONE);

  // ⚠️ 접속 기록은 치프 전용 — 스태프도 이 화면에 들어오는데, 대표·치프의 IP·기기와 거부된 이메일이 들어 있다.
  return `${warns.length ? block(`<span class="text-warning">확인할 것 ${warns.length}</span>`, warns.map((w) => `<p class="border-b border-border py-2.5 text-sm">${esc(w)}</p>`).join("")) : ""}
    ${block("연동", facts([
    ["자료 저장", okText(drive.isLinked(), "공유 드라이브", "서버 디스크")],
    ["구글 계정", okText(drive.isOAuthLinked(), drive.getDriveAccountEmail() || "연결됨", "연결 안 됨")],
    ["캘린더", okText(getState("studio_calendar_id"), "자동 등록", "꺼짐")],
    ["연락처", okText(peopleOn, "자동 등록", "연결 안 됨")],
    ["웹훅", okText(alerts.isConfigured(), "설정됨", "없음")],
    ["청구 메일", okText(mailer.isConfigured(), `${mailer.getRecipients().length}명`, "받는 사람 없음")],
  ]))}
    ${block("백업", facts([
    ["마지막", b.latest ? `${esc(kstDateTime(new Date(b.latest.mtimeMs).toISOString()))} · ${formatBytes(b.latest.size)}` : okText(false, "", "없음")],
    ["보관", b.count ? `${b.count}개` : ""],
  ]), chief ? `<form method="post" action="/settings/backup-now"><button class="btn-ghost btn-xs" type="submit">지금 백업</button></form>` : "")}
    ${block("데이터", facts([
    ["DB", formatBytes(size(config.dbPath) + size(`${config.dbPath}-wal`))],
    ["디스크 여유", free == null ? "" : `<span class="${free < 500 * 1024 * 1024 ? "text-warning" : ""}">${formatBytes(free)}</span>`],
    ["건수", `프로젝트 ${cnt("projects")} · 세션 ${cnt("sessions")} · 청구 ${cnt("invoices")} · 연락처·업체 ${cnt("parties")}`],
    ["서버에 남은 파일", localFileCount() ? `<span class="text-warning">${localFileCount()}개</span>` : ""],
    ["앱", `${esc(version)} · Node ${esc(process.version)} · 가동 ${upMin >= 60 ? `${Math.floor(upMin / 60)}시간 ` : ""}${upMin % 60}분`],
  ]))}
    ${log("변경 이력", listAudit(50))}
    ${chief ? log("접속 · 로그인", listAudit(50, "auth")) : ""}`;
}

/** 환경설정 탭 — 손이 자주 가는 순서. chief=치프에게만 보인다. */
const SETTINGS_NAV = [
  { key: "rooms", label: "장소" },
  { key: "tasks", label: "작업 종류" },
  { key: "booking", label: "예약 기본값" },
  { key: "users", label: "스태프 계정" },
  { key: "perms", label: "권한", chief: true },
  { key: "studio", label: "스튜디오 정보" },
  { key: "google", label: "구글 연동" },
  { key: "alerts", label: "알림" },
  { key: "system", label: "시스템" },
];
/** 이 사람이 열 수 있는 화면의 키. */
const settingsKeys = (chief) => SETTINGS_NAV.filter((i) => chief || !i.chief).map((i) => i.key);

/** 위쪽 탭. 시스템 옆 숫자 = 확인할 것 개수. */
function settingsTabs(current, { warnCount = 0, chief = false } = {}) {
  const keys = settingsKeys(chief);
  return tabBar({
    tabs: SETTINGS_NAV.filter((i) => keys.includes(i.key)).map((i) => ({ key: i.key, label: i.key === "system" && warnCount ? `${i.label} ${warnCount}` : i.label })),
    activeKey: current,
    hrefFn: (k) => `/settings?s=${k}`,
  });
}

/**
 * 권한 — 사람(행) × 할 수 있는 일(열). 저장은 한 번에(POST /settings/permissions, 치프 전용).
 * 🔒 `user_id`를 실은 줄만 저장된다 — 치프(늘 전부 켜짐)와 화면에 없던 사람은 건드리지 않는다.
 */
function permissionsPane() {
  const users = listUsers().filter((u) => u.active);
  const rows = users.map((u) => {
    const on = permsOf(u);
    const locked = u.role === "chief";
    const name = u.name || u.email;
    return `<tr data-perm-row>
        <th scope="row"><span class="font-medium">${esc(name)}</span> <span class="font-normal text-muted">${esc(ROLE_LABELS[u.role] || u.role)}</span>${locked ? "" : `<input type="hidden" name="user_id" value="${u.id}" />`}</th>
        ${PERMISSIONS.map((p) => `<td><label><input type="checkbox" ${locked ? "disabled" : `name="perm_${u.id}" value="${p.key}" data-perm="${p.key}"`}${on.includes(p.key) ? " checked" : ""} aria-label="${esc(`${name} ${p.label}`)}" /></label></td>`).join("")}
      </tr>`;
  }).join("");
  return `<form method="post" action="/settings/permissions" data-dirty-form data-perm-form>
      <div class="overflow-x-auto"><table class="perm-table">
        <thead><tr><th scope="col">이름</th>${PERMISSIONS.map((p) => `<th scope="col">${esc(p.label)}</th>`).join("")}</tr></thead>
        <tbody>${rows}</tbody>
      </table></div>
      ${saveRow()}
    </form>`;
}

module.exports = {
  peopleTab,
  taskTypesPane,
  driveStorageSection,
  studioCalendarSection,
  roomsSection,
  bookingDefaultsSection,
  studioInfoSection,
  alertsSection,
  googleContactsSection,
  systemTab,
  systemWarnings,
  isBootstrapChief,
  settingsKeys,
  settingsTabs,
  permissionsPane,
};
