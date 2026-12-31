"use strict";

/**
 * 프로젝트 한 장(개편 10단계 — docs/redesign/10-one-sheet.md): 입력 상자 + 세션·작업 줄 + 오른쪽 정보·청구서.
 * 줄 = 한 일. 누르면 그 자리에서 고치고, 체크해서 바로 청구서 작성 화면으로 간다. 청구된 줄은 읽기 전용이다.
 * 청구할 수 있는지는 여기서 판단하지 않는다 — listBillableItems 결과(billable)만 믿는다(청구 대기함과 같은 조건).
 */

const { esc, formatKRW, pageHeader, dateCombo, personLabel, detailsChevron } = require("./views");
const { POSTPROD_SESSION_TYPES, RENTAL_SESSION_TYPES } = require("./config");
const { todayYmd, formatYmdShort } = require("./lib/date");
const { sessionFieldset } = require("./views.composer");
const { timeLabel, sessionBookerOptions } = require("./views.sessions");
const { engineerSelect, taskTypeOptions } = require("./views.projects");
const { invoiceBadge } = require("./views.invoices");
const { listSessionDirectors, listSessionEngineers, listProjectContacts, listProjectManagers, getRoom, taskTypeLabel } = require("./data");

const FOLD_BILLED = 5; // 청구 끝난 줄이 이만큼 되면 접는다 — 남은 일이 먼저 보이게

/** 올해가 아니면 연도를 붙인다(여러 해에 걸친 프로젝트). */
const shortDate = (ymd) => (ymd ? (ymd.slice(0, 4) === todayYmd().slice(0, 4) ? formatYmdShort(ymd) : `${Number(ymd.slice(0, 4))}. ${Number(ymd.slice(5, 7))}. ${Number(ymd.slice(8, 10))}.`) : "");

/** 세션 줄의 상태. tone: ''=흐리게, open=아직 청구할 것, warn=손봐야 청구할 수 있는 것 */
function sessionState(s, item, internal) {
  if (s.status === "취소") return { text: "취소" };
  if (s.invoiced) return { text: "청구됨", amount: s.billed_amount };
  if (s.waived) return { text: "청구 안 함" };
  if (s.session_date > todayYmd()) return { text: "예정" };
  if (item) return { text: "미청구", tone: "open" };
  // 시간이 없으면 청구 대기함에도 안 올라간다 — 조용히 빠지지 않게 줄에서 말한다.
  if (!internal && RENTAL_SESSION_TYPES.includes(s.session_type) && !s.billed_task_id) return { text: "시간 필요", tone: "warn" };
  return { text: "" };
}

function stateCell(st, canBill) {
  const tone = st.tone === "open" ? "font-medium text-fg" : st.tone === "warn" ? "text-warning" : "text-muted";
  return `<span class="sheet-state ${tone}">${st.amount && canBill ? `<span class="tabular">${formatKRW(st.amount)}</span> ` : ""}${esc(st.text)}</span>`;
}

function checkbox(item, label, canBill) {
  if (!canBill || !item || item.waived) return `<span class="sheet-check" aria-hidden="true"></span>`;
  return `<label class="sheet-check"><input type="checkbox" name="items" value="${esc(item.key)}" form="bill-form" aria-label="${esc(label)} 고르기" data-sheet-item${item.future ? " data-confirm-pending" : ""} /></label>`;
}

/** 줄 하나. body가 있으면 눌러서 펼치고, 없으면(청구됨) 읽기 전용. */
function row({ id, item, label, canBill, cells, body = "", open = false, made = false, dim = false }) {
  const cls = `sheet-cells${made ? " sheet-made" : ""}${dim ? " opacity-60" : ""}`;
  return `
    <div class="sheet-row">
      ${checkbox(item, label, canBill)}
      ${body
        ? `<details id="${id}" class="min-w-0 flex-1"${open ? " open" : ""}><summary class="row-link ${cls}">${cells}</summary><div class="sheet-edit">${body}</div></details>`
        : `<div id="${id}" class="min-w-0 flex-1 ${cls}">${cells}</div>`}
    </div>`;
}

/** 펼친 줄의 맨 아래: 왼쪽 = 이 줄을 없애는 동작, 오른쪽 = 저장. 다른 폼의 단추라 Enter의 기본 동작이 되지 않는다(함정 #22). */
function actions(buttons) {
  return `
    <div class="mt-3 flex flex-wrap items-center gap-2">
      ${buttons.map((b) => `<button type="submit" form="${b.form}" class="btn-ghost btn-sm ${b.danger ? "text-danger" : ""}">${esc(b.label)}</button>`).join("")}
      <span class="ml-auto flex items-center gap-2"><span class="text-xs text-warning" data-dirty-hint hidden>저장되지 않은 변경사항</span><button type="submit" class="btn-primary btn-sm transition" data-dirty-save>저장</button></span>
    </div>`;
}
const postForm = (id, action, { confirm = "", fields = {} } = {}) =>
  `<form id="${id}" method="post" action="${action}" class="hidden"${confirm ? ` data-confirm="${esc(confirm)}"` : ""}>${Object.entries(fields).map(([k, v]) => `<input type="hidden" name="${k}" value="${esc(v)}" />`).join("")}</form>`;

function sessionRow(s, { item, managers, rooms, internal, open, made, canBill }) {
  const engineers = listSessionEngineers(s.id);
  const directors = listSessionDirectors(s.id);
  const room = s.room_id ? rooms.find((r) => Number(r.id) === Number(s.room_id)) || getRoom(s.room_id) : null;
  const place = s.location_label || s.location || (room && room.name) || "";
  const sub = [directors.map((d) => personLabel(d.name, d.activity_name)).join(", "), s.memo].filter(Boolean).join(" · ");
  const canceled = s.status === "취소";
  const cells = `
    <span class="sheet-date">${esc(shortDate(s.session_date))}</span>
    <span class="sheet-main"><span class="font-medium">${esc(s.session_type)}</span> <span class="tabular">${timeLabel(s)}</span>${place ? `<span class="text-muted"> · ${esc(place)}</span>` : ""}${sub ? `<span class="block truncate text-xs text-muted">${esc(sub)}</span>` : ""}</span>
    <span class="sheet-who">${esc(engineers.map((e) => e.name).join(", "))}</span>
    ${stateCell(sessionState(s, item, internal), canBill)}`;
  const label = `${shortDate(s.session_date)} ${s.session_type}`;
  if (s.invoiced) return row({ id: `sess-${s.id}`, item, label, canBill, cells, made });
  const back = `/projects/${s.project_id}?tab=sessions&open=${s.id}`;
  const body = `
    ${postForm(`del-sess-${s.id}`, `/sessions/${s.id}/delete`, { confirm: "이 세션을 삭제할까요?" })}
    ${postForm(`cancel-sess-${s.id}`, `/sessions/${s.id}/status`, canceled
      ? { fields: { status: "예정", return: back } }
      : { confirm: "이 세션을 취소할까요? 구글 캘린더에는 '(취소)' 표시로 남습니다.", fields: { status: "취소", return: back } })}
    ${canBill ? postForm(`waive-sess-${s.id}`, `/sessions/${s.id}/waive`, { fields: { return: back } }) : ""}
    <form method="post" action="/sessions/${s.id}" class="composer composer-flat composer-untitled" data-session-form data-session-id="${s.id}" data-dirty-form>
      <input type="hidden" name="status" value="${esc(s.status || "예정")}" />
      ${sessionFieldset({ managers, rooms, s, engineers, directors, booker: sessionBookerOptions(managers, s) })}
      ${actions([
        { form: `del-sess-${s.id}`, label: "삭제", danger: true },
        { form: `cancel-sess-${s.id}`, label: canceled ? "일정 취소 해제" : "일정 취소" },
        ...(internal || canceled || !canBill ? [] : [{ form: `waive-sess-${s.id}`, label: s.waived ? "청구하기" : "청구 안 함" }]),
      ])}
    </form>`;
  return row({ id: `sess-${s.id}`, item, label, canBill, cells, body, open, made, dim: canceled });
}

function taskFields(t, managers, sameSong) {
  const legacy = !t.engineer_id && t.engineer_name ? String(t.engineer_name) : "";
  const cls = "input mt-1 block py-1.5 text-sm";
  return `
      <div class="grid gap-3 sm:grid-cols-3">
        <div>
          <label class="label-sm mb-0">곡명<input class="${cls}" name="song_title" value="${esc(t.song_title || "")}" autocomplete="off" data-song-title /></label>
          ${sameSong > 1 ? `<label class="mt-1.5 flex items-center gap-1.5 text-xs" data-song-all hidden><input type="checkbox" name="song_all" value="1" checked /> 같은 곡 ${sameSong}건 함께 바꾸기</label>` : ""}
        </div>
        <div><label class="label-sm mb-0">종류<select class="${cls}" name="task_type">${taskTypeOptions(t.task_type)}</select></label></div>
        <div><label class="label-sm mb-0">담당<select class="${cls}" name="engineer_id">${engineerSelect(managers, t)}</select></label></div>
        <div data-worker-rate><label class="label-sm mb-0">외주 지급단가<input class="${cls} tabular" name="worker_rate" inputmode="numeric" placeholder="0" value="${esc(String(t.worker_rate || ""))}" /></label></div>
        <div><span class="label-sm">작업일</span>${dateCombo("work_date", t.work_date || "", { label: "작업일", placeholder: "없음", inputCls: "input w-full py-1.5 text-sm" })}</div>
        <div><label class="label-sm mb-0">곡 아티스트<input class="${cls}" name="song_artist" value="${esc(t.song_artist || "")}" autocomplete="off" /></label></div>
      </div>
      ${legacy ? `<input type="hidden" name="engineer_name" value="${esc(legacy)}" />` : ""}`;
}

function taskRow(t, { project, item, managers, sameSong, open, made, canBill }) {
  const internal = !!project.internal_support;
  const state = t.is_invoiced ? { text: "청구됨", amount: t.total_price || 0 } : t.waived ? { text: "청구 안 함" } : item ? { text: "미청구", tone: "open" } : { text: "" };
  const title = t.song_title || project.title;
  const cells = `
    <span class="sheet-main sheet-main-first"><span class="font-medium">${esc(title)}</span> ${esc(taskTypeLabel(t.task_type))}${t.song_artist || t.work_date ? `<span class="block truncate text-xs text-muted">${esc([t.song_artist, shortDate(t.work_date)].filter(Boolean).join(" · "))}</span>` : ""}</span>
    <span class="sheet-who">${esc(t.engineer_name || "")}</span>
    ${stateCell(state, canBill)}`;
  const label = `${title} ${taskTypeLabel(t.task_type)}`;
  if (t.is_invoiced) return row({ id: `task-${t.id}`, item, label, canBill, cells, made });
  const back = `/projects/${project.id}?tab=tracks&expand=${t.id}`;
  const body = `
    ${postForm(`del-task-${t.id}`, `/projects/tasks/${t.id}/delete`, { confirm: "이 작업을 삭제할까요?" })}
    ${canBill ? postForm(`waive-task-${t.id}`, `/projects/tasks/${t.id}/waive`, { fields: { return: back } }) : ""}
    <form method="post" action="/projects/tasks/${t.id}" id="task-form-${t.id}" class="composer composer-flat composer-untitled" data-dirty-form>
      ${taskFields(t, managers, sameSong)}
      ${actions([
        { form: `del-task-${t.id}`, label: "삭제", danger: true },
        ...(internal || !canBill ? [] : [{ form: `waive-task-${t.id}`, label: t.waived ? "청구하기" : "청구 안 함" }]),
      ])}
    </form>`;
  return row({ id: `task-${t.id}`, item, label, canBill, cells, body, open, made });
}

/** 줄 묶음 — 청구 끝난 줄이 많으면 접어 남은 일을 먼저 보인다. rows = [{html, billed, target}] */
function section(title, id, rows, { note = "" } = {}) {
  if (!rows.length) return "";
  const billed = rows.filter((r) => r.billed);
  const fold = billed.length >= FOLD_BILLED && billed.length < rows.length;
  const list = fold
    ? `<details class="group"${billed.some((r) => r.target) ? " open" : ""}><summary class="row-link sheet-fold">청구됨 ${billed.length}건 ${detailsChevron()}</summary>${billed.map((r) => r.html).join("")}</details>${rows.filter((r) => !r.billed).map((r) => r.html).join("")}`
    : rows.map((r) => r.html).join("");
  return `
    <section class="mt-8" id="${id}">
      <h2 class="mb-1 text-sm font-semibold">${title}</h2>
      ${note ? `<p class="mb-1 text-sm text-warning">${esc(note)}</p>` : ""}
      <div class="border-t border-border">${list}</div>
    </section>`;
}

/** 고른 줄(없으면 지난 미청구 전부)로 청구서 작성 화면을 연다. 금액·청구처는 거기서 사람이 정한다. */
function billBar(project, billable) {
  const live = billable.filter((i) => !i.waived);
  if (!live.length) return "";
  const due = live.filter((i) => !i.future);
  return `
    <form id="bill-form" method="get" action="/invoices/new" data-bill-form data-all="${esc(due.map((i) => i.key).join(","))}" class="sheet-bill">
      <input type="hidden" name="return" value="/projects/${project.id}" />
      <div class="flex items-center justify-end gap-3" data-bill-bar>
        <span class="text-sm text-muted" data-bill-count>미청구 ${due.length}건</span>
        <button class="btn-primary btn-sm" type="submit">청구서 만들기</button>
      </div>
    </form>`;
}

function infoList(p) {
  const pm = p.manager_id ? listProjectManagers({ includeInactive: true }).find((m) => Number(m.id) === Number(p.manager_id)) : null;
  const rows = [
    ["아티스트", p.artist],
    ["소속", p.artist_company],
    ["제작/운영", p.production_company],
    ["고객측 담당자", listProjectContacts(p.id).map((c) => [personLabel(c.name, c.activity_name), c.phone].filter(Boolean).join(" ")).join("\n")],
    ["PM", pm && pm.name],
    ["청구", p.internal_support ? "내부 지원" : ""],
    ["메모", p.memo],
  ].filter(([, v]) => v);
  return `
    <section>
      <div class="flex items-baseline justify-between"><h2 class="text-sm font-semibold">정보</h2><a href="/projects/${p.id}?edit=1" class="text-sm text-muted hover:text-fg">수정</a></div>
      ${rows.length ? `<dl class="mt-1 border-t border-border">${rows.map(([k, v]) => `<div class="side-row"><dt>${k}</dt><dd>${esc(v)}</dd></div>`).join("")}</dl>` : ""}
    </section>`;
}

function invoiceList(p, invoices) {
  if (!invoices.length) return "";
  const back = encodeURIComponent(`/projects/${p.id}`);
  return `
    <section class="mt-8" id="invoices">
      <h2 class="mb-1 text-sm font-semibold">청구서</h2>
      <div class="border-t border-border">${invoices.map((i) => `
        <a href="/invoices/${i.id}?return=${back}" class="row-link side-row"><span class="min-w-0"><span class="block truncate text-fg">${esc(i.title)}</span>${invoiceBadge(i)}</span><span class="shrink-0 font-medium tabular text-fg">${formatKRW(i.amount)}</span></a>`).join("")}
      </div>
    </section>`;
}

/**
 * @param {object} o
 * @param {string} o.composer 입력 상자 HTML
 * @param {Array} o.billable listBillableItems({projectId, showWaived:true})의 항목
 * @param {{session?:number, task?:number}} o.open 펼칠 줄   @param {Set<string>} o.made 방금 추가한 줄("s12"·"t34")
 * @param {string} o.deliverables 자료 전달 목록(있을 때만)   @param {boolean} o.canDeliver
 * @param {boolean} o.canBill 아니면 금액·청구 단추·청구서 목록이 없다
 */
function projectSheet({ project, sessions, tasks, billable, postprod, invoices, managers, rooms, composer, open = {}, made = new Set(), deliverables = "", canDeliver = false, canBill = true, back }) {
  const items = new Map(billable.map((i) => [i.key, i]));
  const internal = !!project.internal_support;
  const songs = new Map();
  for (const t of tasks) if (!t.is_invoiced) songs.set(t.song_title || "", (songs.get(t.song_title || "") || 0) + 1);
  const sessionRows = sessions.map((s) => ({
    billed: s.invoiced, target: open.session === s.id,
    html: sessionRow(s, { item: items.get(`s${s.id}`), managers, rooms, internal, open: open.session === s.id, made: made.has(`s${s.id}`), canBill }),
  }));
  const taskRows = tasks.map((t) => ({
    billed: !!t.is_invoiced, target: open.task === t.id,
    html: taskRow(t, { project, item: items.get(`t${t.id}`), managers, sameSong: songs.get(t.song_title || "") || 0, open: open.task === t.id, made: made.has(`t${t.id}`), canBill }),
  }));
  const postprodNote = postprod ? `${POSTPROD_SESSION_TYPES.join("·")} 세션은 작업을 추가해야 청구할 수 있습니다.` : "";
  return `
    ${pageHeader({ title: project.title, back })}
    <div class="sheet">
      <div class="min-w-0">
        ${composer}
        ${section("세션", "sessions", sessionRows, { note: postprodNote })}
        ${section("작업", "tasks", taskRows)}
        ${canBill ? billBar(project, billable) : ""}
        ${deliverables ? `<div id="deliverables" class="mt-8">${deliverables}</div>` : ""}
      </div>
      <aside class="min-w-0">
        ${infoList(project)}
        ${invoiceList(project, invoices)}
        ${canDeliver && !deliverables ? `<section class="mt-8"><div class="flex items-baseline justify-between"><h2 class="text-sm font-semibold">자료 전달</h2><a href="/projects/${project.id}/deliverables/new" class="text-sm text-muted hover:text-fg">업로드</a></div></section>` : ""}
      </aside>
    </div>`;
}

module.exports = { projectSheet };
