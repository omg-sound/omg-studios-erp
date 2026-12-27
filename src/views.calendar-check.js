"use strict";

/** 캘린더 확인 화면(개편 7단계 — docs/redesign/07-calendar-check.md §3). 구글 캘린더와 다른 일정을 보여 주고 고르게 한다. */

const { esc, pageHeader, emptyState } = require("./views");
const { formatYmdShort, kstDateTime } = require("./lib/date");
const { sessionTimesFromKey } = require("./calendar");

const WD = ["일", "월", "화", "수", "목", "금", "토"];
const day = (ymd) => `${formatYmdShort(ymd)}(${WD[new Date(`${ymd}T00:00:00Z`).getUTCDay()]})`;

/** timesKey → "1월 5일(화) 14:00–18:00". ERP가 표현 못 하는 긴 일정도 그대로 읽어 보여 준다. */
function timesLabel(key) {
  const [kind, a, b] = String(key || "").split("|");
  if (kind === "D") {
    const t = sessionTimesFromKey(key);
    return t ? `${day(t.session_date)}${t.end_date ? ` – ${day(t.end_date)}` : ""} 종일` : "";
  }
  if (kind !== "T") return "";
  const [d1, t1] = a.split("T"), [d2, t2] = b.split("T");
  return `${day(d1)} ${t1}–${d1 === d2 ? "" : `${day(d2)} `}${t2}`;
}

/** 일정 화면·대시보드 위의 알림 줄. 0건이면 아무것도 그리지 않는다. */
function calendarCheckBanner(count) {
  if (!count) return "";
  return `<a href="/sessions/calendar-check" data-calendar-check class="mb-4 flex items-center justify-between gap-3 rounded-lg border border-warning/40 bg-warning/5 px-3 py-2 text-sm font-medium text-warning hover:bg-warning/10"><span>구글 캘린더와 다른 일정 ${count}건</span><span aria-hidden="true">→</span></a>`;
}

const NOTE = {
  unsent: "ERP에서 고친 시간이 캘린더에 전송되지 않았습니다.",
  unknown: "언제 달라졌는지 기록이 없어 어느 쪽이 맞는지 확인이 필요합니다.",
};

function checkRow({ session: s, kind, erpKey, googleKey }, conflictId) {
  const seen = kind === "deleted" ? "gone" : googleKey;
  const button = (action, label, cls = "btn-ghost", extra = "", attrs = "") =>
    `<form method="post" action="/sessions/${s.id}/${action}" ${attrs}><input type="hidden" name="seen" value="${esc(seen)}" />${extra}<button type="submit" class="${cls} btn-sm">${label}</button></form>`;
  const buttons = [];
  if (kind === "deleted") {
    if (!s.invoiced) buttons.push(button("calendar-cancel", "세션 취소", "btn-ghost", "", 'data-confirm="이 세션을 취소할까요? 세션 기록은 남습니다."'));
    buttons.push(button("calendar-push", "캘린더에 다시 올리기"));
  } else if (kind === "unsent") {
    buttons.push(button("calendar-push", "다시 보내기"));
  } else {
    if (!s.invoiced && sessionTimesFromKey(googleKey)) {
      buttons.push(conflictId === s.id
        ? button("calendar-apply", "겹쳐도 캘린더 시간으로 변경", "btn-ghost text-warning", '<input type="hidden" name="override_conflict" value="1" />')
        : button("calendar-apply", "캘린더 시간으로 변경"));
    }
    buttons.push(button("calendar-push", "ERP 시간으로 되돌리기"));
  }
  const title = [s.artist || s.project_title, s.production_company || s.artist_company].filter(Boolean).join(" · ");
  const notes = [
    NOTE[kind] || "",
    s.invoiced ? `청구된 세션이라 ERP에서 바꿀 수 없습니다${s.invoice_number ? ` (${esc(s.invoice_number)})` : ""}.` : "",
    googleKey && kind !== "unsent" && !sessionTimesFromKey(googleKey) ? "24시간 이상 이어지는 일정은 ERP에 저장할 수 없습니다." : "",
  ].filter(Boolean);
  return `
    <div class="card" data-check-row="${s.id}" data-check-kind="${kind}">
      <div class="flex flex-wrap items-baseline justify-between gap-x-3">
        <a href="/projects/${s.project_id}?tab=sessions&open=${s.id}" class="min-w-0 truncate font-medium hover:text-primary">${esc(title)}</a>
        <span class="text-xs text-muted">${esc([s.session_type, s.room_name || "장소 미지정"].filter(Boolean).join(" · "))}</span>
      </div>
      <dl class="mt-2 grid grid-cols-[4rem_1fr] gap-y-1 text-sm">
        <dt class="text-muted">ERP</dt><dd class="tabular">${esc(timesLabel(erpKey))}</dd>
        <dt class="text-muted">캘린더</dt><dd class="font-medium tabular text-warning">${kind === "deleted" ? "삭제됨" : esc(timesLabel(googleKey))}</dd>
      </dl>
      ${notes.map((n) => `<p class="mt-2 text-xs text-muted">${n}</p>`).join("")}
      <div class="mt-3 flex flex-wrap gap-2">${buttons.join("")}</div>
    </div>`;
}

function calendarCheckPage({ items, status, conflictId = null }) {
  const at = status.at ? `마지막 확인 ${esc(kstDateTime(status.at))}` : "아직 확인하지 않았습니다";
  const run = `<form method="post" action="/sessions/calendar-check/run"><button type="submit" class="btn-ghost btn-sm">지금 확인</button></form>`;
  return `
    ${pageHeader({ title: "캘린더 확인", desc: "구글 캘린더에서 옮기거나 지운 일정입니다. 어느 쪽에 맞출지 고르세요.", back: { href: "/sessions", label: "일정" }, action: run })}
    <p class="mb-3 text-xs text-muted">${at} · 10분마다 자동으로 확인합니다(지난 31일 ~ 앞으로 180일).</p>
    ${status.error ? `<p class="mb-3 rounded-lg bg-warning/10 px-3 py-2 text-sm text-warning">${esc(status.error)}</p>` : ""}
    ${items.length ? `<div class="space-y-3">${items.map((it) => checkRow(it, conflictId)).join("")}</div>` : status.at && !status.error ? emptyState("구글 캘린더와 다른 일정이 없습니다.", { card: true }) : ""}`;
}

module.exports = { calendarCheckPage, calendarCheckBanner, timesLabel };
