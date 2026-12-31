"use strict";

/**
 * 입력 상자(개편 10단계 — docs/redesign/10-one-sheet.md §5): 프로젝트 이름 + 고르는 값들 + 추가.
 * 저장은 `/new`와 같은 POST 하나다. 같은 이름 확인·룸 겹침·프로젝트 자동 생성 규칙을 여기서 다시 만들지 않는다.
 * 세션·작업 칸은 fieldset 둘 — 고르지 않은 쪽은 disabled라 제출되지 않는다(app.js [data-composer]).
 */

const { esc, dateCombo, companyCombo, personCombo, personComboOptionsScript, personComboCompanyScript } = require("./views");
const { SESSION_TYPES, RENTAL_SESSION_TYPES } = require("./config");
const { endDateOf, timeBox, roomSelect, externalPlaceField, engineerRow } = require("./views.sessions");
const { artistCombo, engineerSelect, taskTypeOptions, defaultTaskType } = require("./views.projects");
const { contactOptions, partyOptions, getProMinutes, getDefaultBooker } = require("./data");
const { todayYmd } = require("./lib/date");

function projectPick() {
  return `
      <div class="relative" data-project-pick data-pick-inline data-suggest-url="/new/project-suggest" data-match-url="/new/project-match">
        <input class="composer-title" name="project_title" placeholder="프로젝트" aria-label="프로젝트" autocomplete="off" required role="combobox" aria-expanded="false" aria-autocomplete="list" data-project-input />
        <div class="absolute left-0 right-0 top-full z-30 mt-1 hidden max-h-80 overflow-auto rounded-xl border border-border bg-surface py-1 shadow-lg" data-suggest-pop role="listbox"></div>
        <input type="hidden" name="project_id" value="" data-picked-id />
        <div class="composer-title items-center gap-2" data-picked hidden>
          <span class="truncate font-medium" data-picked-title></span>
          <span class="truncate text-sm text-muted" data-picked-sub></span>
          <button type="button" class="ml-auto shrink-0 text-sm text-muted hover:text-fg" data-picked-clear>변경</button>
        </div>
      </div>
      <input type="hidden" name="project_new_confirmed" value="" data-project-new-confirmed />`;
}

/**
 * 세션 칸 묶음 — 새로 추가할 때와 프로젝트 한 장에서 고칠 때가 같은 모양이다(s = 고치는 세션).
 * booker = 예약 담당자 옵션 HTML(고칠 때만 보인다. 추가할 때는 숨은 칸이 '나'로 보낸다).
 */
function sessionFieldset({ managers, rooms, s = {}, engineers = [], directors = [], booker = "", on = true }) {
  const rows = engineers.length ? engineers.map((e) => engineerRow(managers, e.id, e.worker_rate, { compact: true })).join("") : engineerRow(managers, null, 0, { compact: true });
  const date = s.session_date || todayYmd();
  return `
      <fieldset data-composer-kind="session"${on ? "" : " disabled hidden"}>
        <input type="hidden" name="override_conflict" value="" data-override-conflict />
        <span hidden data-duration-group data-pro-default="${getProMinutes()}"></span>
        <input type="hidden" name="custom_hours" value="" data-custom-hours />
        <input type="hidden" name="duration_mode" value="custom" />
        <div class="composer-row">
          ${dateCombo("session_date", date, { marker: "data-session-date", label: "날짜", required: true })}
          <div class="flex items-center gap-2">
          ${timeBox("start_time", s.start_time, "시작", 'data-start-input aria-label="시작 시간"')}
          ${timeBox("end_time", s.end_time, "종료", 'data-end-input aria-label="종료 시간"')}
          <span class="text-sm tabular text-muted" data-duration-label></span>
          </div>
          <div data-composer-end${s.all_day ? "" : " hidden"}>${dateCombo("end_date", endDateOf(s), { marker: "data-end-date", label: "종료 날짜" })}</div>
          <label class="flex cursor-pointer items-center gap-1.5 text-sm"><input type="checkbox" name="all_day" value="1" class="h-4 w-4" data-all-day${s.all_day ? " checked" : ""} /> 종일</label>
        </div>
        <p class="mt-2 text-xs text-warning" data-conflict-warn hidden></p>
        <div class="composer-row composer-top">
          <select class="input py-1.5 text-sm" name="session_type" aria-label="세션 종류" data-rec-types="${esc(RENTAL_SESSION_TYPES.join(","))}">${SESSION_TYPES.map((t) => `<option value="${esc(t)}"${t === s.session_type ? " selected" : ""}>${esc(t)}</option>`).join("")}</select>
          ${roomSelect(rooms, s.room_id, { keepEmpty: !!s.id, cls: "input py-1.5 text-sm", label: "장소" })}
          <div class="flex flex-wrap items-start gap-2">
            <div class="flex flex-wrap items-start gap-2" data-engineer-list>${rows}</div>
            <template data-engineer-template>${engineerRow(managers, null, 0, { compact: true })}</template>
            <button type="button" class="btn-ghost btn-sm" data-engineer-add aria-label="엔지니어 추가">+</button>
          </div>
        </div>
        ${externalPlaceField(s, rooms, { label: false })}
        <div class="composer-row composer-grow">
          <div>${personCombo({ idField: "director_contact_id", nameField: "director_name", companyOptionsRef: "pc-company-shared", optionsRef: "pc-shared-contacts", selected: directors, compact: true, multi: true, placeholder: directors.length ? "" : "담당 디렉터" })}</div>
          <input class="input py-1.5 text-sm" name="memo" value="${esc(s.memo || "")}" placeholder="메모" aria-label="메모" autocomplete="off" />
          ${booker ? `<label class="flex items-center gap-2 text-sm text-muted">예약<select class="input min-w-0 flex-1 py-1.5 text-sm" name="booker_id" aria-label="예약 담당자">${booker}</select></label>` : ""}
        </div>
      </fieldset>`;
}

/** last = 방금 추가한 작업 — 종류·담당·단가를 이어받고 곡명 칸에 커서를 둔다(같은 작업의 다음 곡). */
function taskFieldset({ managers, me, last = null, on = false }) {
  return `
      <fieldset data-composer-kind="task"${on ? "" : " disabled hidden"}>
        <div class="composer-row">
          <select class="input py-1.5 text-sm" name="task_type" aria-label="작업 종류">${taskTypeOptions(last ? last.task_type : defaultTaskType())}</select>
          <select class="input py-1.5 text-sm" name="engineer_id" aria-label="담당 엔지니어">${engineerSelect(managers, last || { engineer_id: me })}</select>
          <div data-worker-rate class="hidden"><input class="input w-[8.5rem] py-1.5 text-sm tabular" name="worker_rate" value="${last && last.worker_rate ? Number(last.worker_rate) : ""}" inputmode="numeric" placeholder="외주 지급단가" aria-label="외주 지급단가" /></div>
        </div>
        <div class="composer-row composer-grow">
          <textarea class="input py-1.5 text-sm" name="song_title" rows="1" placeholder="곡명" aria-label="곡명(줄마다 작업 하나)" autocomplete="off" data-composer-songs${last ? " autofocus" : ""}></textarea>
        </div>
      </fieldset>`;
}

/**
 * @param {object} o
 * @param {Array} o.managers 활성 담당자
 * @param {Array} o.rooms 예약 대상 장소
 * @param {number|null} o.me 로그인한 사람의 담당자 번호 — 예약 담당자·작업 담당 기본값
 * @param {object} [o.project] 프로젝트 화면이면 그 프로젝트 — 이름을 묻지 않는다
 * @param {"session"|"task"} [o.kind] 처음 고른 쪽
 * @param {object} [o.lastTask] 방금 추가한 작업 — 다음 곡을 이어서 적는다
 * @param {string} [o.ret] 저장 후 돌아갈 내부 경로
 */
function composer({ managers, rooms, me = null, project = null, kind: first = "session", lastTask = null, ret = "/" }) {
  const kind = (value, label, on) => `<label><input type="radio" name="kind" value="${value}" ${on ? "checked" : ""} /><span>${label}</span></label>`;
  return `
    ${personComboOptionsScript("pc-shared-contacts", contactOptions())}${personComboCompanyScript("pc-company-shared", partyOptions({ role: "company" }))}
    <form method="post" action="/new" class="composer${project ? " composer-untitled" : ""}" data-composer data-new-form data-session-form>
      <input type="hidden" name="return" value="${esc(ret)}" />
      <input type="hidden" name="booker_id" value="${esc(String(me || getDefaultBooker() || ""))}" />
      ${project ? `<input type="hidden" name="project_id" value="${project.id}" />` : `${projectPick()}
      <fieldset data-composer-new>
        <div class="composer-row composer-grow">
          <div>${artistCombo({})}</div>
          <div>${companyCombo("production_company", "", "제작사", "제작/운영", { partyIdField: "production_party_id" })}</div>
        </div>
      </fieldset>`}
      ${sessionFieldset({ managers, rooms, on: first === "session" })}
      ${taskFieldset({ managers, me, last: lastTask, on: first === "task" })}
      <div class="mt-3 flex items-center justify-between gap-3">
        <div class="seg" role="radiogroup" aria-label="종류">${kind("session", "세션", first === "session")}${kind("task", "작업", first === "task")}</div>
        <button class="btn-primary btn-sm" type="submit" data-composer-submit>추가</button>
      </div>
      <!-- 추가 단추 뒤에 둔다: 첫 submit 버튼이 Enter의 기본 동작이다(함정 #22). -->
      <div data-dup-panel hidden></div>
    </form>`;
}

module.exports = { composer, sessionFieldset };
