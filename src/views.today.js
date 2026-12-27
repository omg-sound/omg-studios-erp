"use strict";

/**
 * '오늘' 화면(첫 화면, 개편 9단계 — docs/redesign/09-today.md). 일정과 처리할 일만 있다.
 * 설명 문구·숫자 카드·이중 테두리를 두지 않는다 — 줄 하나가 할 일 하나이고, 누르면 처리하는 화면이다.
 */

const { esc, pageHeader, formatKRW } = require("./views");
const { formatYmdShort, todayYmd } = require("./lib/date");

const WD = ["일", "월", "화", "수", "목", "금", "토"];
const dayLabel = (ymd) => `${formatYmdShort(ymd)} (${WD[new Date(`${ymd}T00:00:00Z`).getUTCDay()]})`;

const TODO_LABEL = {
  bill: "청구할 일",
  postprod: "작업을 안 적은 믹싱·마스터링",
  tax: "계산서 발행",
  collect: "입금 확인",
  payout: "외주 지급",
};

function sessionLine(s) {
  const time = s.all_day ? "종일" : [s.start_time, s.end_time].filter(Boolean).join("–") || "시간 미정";
  const who = s.unassigned ? `<span class="text-warning">담당 없음</span>` : esc(s.engineer_name || "");
  return `
      <a href="/projects/${s.project_id}?tab=sessions&open=${s.id}" class="row-link flex flex-wrap items-baseline gap-x-4 rounded px-2 py-2 sm:flex-nowrap" data-today-session>
        <span class="w-24 shrink-0 text-sm tabular text-muted">${esc(time)}</span>
        <span class="min-w-0 flex-1 truncate text-sm font-medium">${esc(s.project_title)}</span>
        <span class="shrink-0 basis-full text-sm text-muted sm:basis-auto">${esc(s.session_type || "")}${who ? ` · ${who}` : ""}${s.mine ? ` <span class="badge badge-primary">내 담당</span>` : ""}</span>
      </a>`;
}

function scheduleSection(sessions) {
  const today = todayYmd();
  const days = new Map([[today, []]]);
  for (const s of sessions) days.set(s.session_date, [...(days.get(s.session_date) || []), s]);
  return [...days].map(([ymd, rows]) => `
    <section class="mb-5">
      <h2 class="mb-1 px-2 text-sm font-semibold ${ymd === today ? "" : "text-muted"}">${ymd === today ? "오늘" : esc(dayLabel(ymd))}</h2>
      ${rows.length ? rows.map(sessionLine).join("") : `<p class="px-2 py-2 text-sm text-muted">일정이 없습니다.</p>`}
    </section>`).join("");
}

function todoItem(it) {
  const right = [it.count ? `${it.count}건` : "", it.date ? formatYmdShort(it.date) : "", it.amount ? formatKRW(it.amount) : ""].filter(Boolean).join(" · ");
  return `
        <a href="${esc(it.href)}" class="row-link flex items-baseline justify-between gap-4 rounded px-2 py-1.5 text-sm">
          <span class="min-w-0 truncate">${esc(it.title)}${it.sub ? ` <span class="text-muted">${esc(it.sub)}</span>` : ""}${it.noRate ? ` <span class="text-warning">단가 없음 ${it.noRate}건</span>` : ""}</span>
          <span class="shrink-0 tabular text-muted">${esc(right)}</span>
        </a>`;
}

function todoBlock(t) {
  const note = t.noRate ? ` <span class="font-normal text-warning">단가 없음 ${t.noRate}건</span>` : "";
  return `
      <div class="border-t border-border py-3" data-todo="${esc(t.key)}">
        <a href="${esc(t.href)}" class="row-link flex items-baseline justify-between gap-4 rounded px-2 py-1.5">
          <span class="font-semibold">${esc(TODO_LABEL[t.key])} <span data-todo-count class="tabular text-primary">${t.count}</span>${note}</span>
          <span class="shrink-0 text-sm font-medium tabular">${t.amount ? formatKRW(t.amount) : ""} <span class="text-muted" aria-hidden="true">→</span></span>
        </a>${t.items.map(todoItem).join("")}
      </div>`;
}

/** 방금 추가한 것 한 줄 — 이번 주 밖의 일정은 아래 목록에 없으므로 여기서 확인하고 연다. */
function madeLine(m) {
  if (!m) return "";
  return `
    <a href="${esc(m.href)}" class="row-link mt-2 flex flex-wrap items-baseline gap-x-3 rounded-lg px-3 py-2 text-sm" data-made>
      <span class="text-success" aria-hidden="true">✓</span>
      <span class="font-medium">${esc(m.title)}</span>
      <span class="text-muted">${esc(m.detail)}</span>
    </a>`;
}

/** 추가한 세션·작업 → 확인 줄 내용. */
function madeSession(s, projectTitle, roomName) {
  const time = s.all_day ? (s.end_date ? `~ ${dayLabel(s.end_date)} 종일` : "종일") : [s.start_time, s.end_time].filter(Boolean).join("–");
  return { href: `/projects/${s.project_id}?tab=sessions&open=${s.id}`, title: projectTitle, detail: [`${dayLabel(s.session_date)} ${time}`.trim(), s.session_type, roomName].filter(Boolean).join(" · ") };
}
function madeTasks(tasks, projectTitle, typeLabel) {
  const songs = tasks.map((t) => t.song_title).filter(Boolean);
  return { href: `/projects/${tasks[0].project_id}?tab=tracks`, title: projectTitle, detail: [typeLabel, songs.join(", ")].filter(Boolean).join(" · ") };
}

/** `todoFirst` = 처리할 일을 일정보다 위에(대표). */
function todayPage({ sessions, todos, banner = "", composer = "", made = null, todoFirst = false }) {
  const todo = `
    <section class="${todoFirst ? "mb-8" : "mt-8"}">
      <h2 class="mb-2 px-2 text-sm font-semibold">처리할 일</h2>
      ${todos.length ? todos.map(todoBlock).join("") : `<p class="border-t border-border px-2 py-4 text-sm text-muted">처리할 일이 없습니다.</p>`}
    </section>`;
  return `
    ${pageHeader({ title: dayLabel(todayYmd()) })}
    ${composer ? `<div class="mb-8">${composer}${madeLine(made)}</div>` : ""}
    ${todoFirst ? todo : ""}
    ${banner}
    ${scheduleSection(sessions)}
    ${todoFirst ? "" : todo}`;
}

module.exports = { todayPage, madeSession, madeTasks };
