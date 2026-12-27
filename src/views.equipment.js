"use strict";

/**
 * 장비 대장 렌더 — 종류별 그룹 목록 + 추가/편집 폼.
 * 마스터데이터 CRUD(연락처·단가표) 결. 장소·종류는 제안 칩(클릭 시 입력칸에 채움, app.js).
 */

const { esc, formatKRW, searchBox, listGroup, emptyState, dateCombo, dirtyActionRow } = require("./views");
const { fieldRow } = require("./views.party");
const { formatYmdShort } = require("./lib/date");

/** 제안 칩 묶음 — 클릭하면 대상 입력칸(sel)에 값을 채운다(app.js [data-fill-target]). */
function suggestChips(values, targetSelector) {
  const chips = (values || []).filter(Boolean).map((v) =>
    `<button type="button" class="badge bg-elevated text-muted hover:bg-fg/5" data-fill-value="${esc(v)}" data-fill-target="${esc(targetSelector)}">${esc(v)}</button>`
  ).join("");
  return chips ? `<div class="mt-1 flex flex-wrap gap-1">${chips}</div>` : "";
}

/** 한 장비 행(목록). 종류는 그룹 헤더에 있으니 행엔 생략, 장소·매입가·구매일. */
function equipmentRow(e) {
  const loc = e.location ? esc(e.location) : `장소 미지정`;
  const price = e.purchase_price != null ? formatKRW(e.purchase_price) : "";
  const bought = e.purchased_on ? esc(formatYmdShort(e.purchased_on)) : "";
  const meta = [bought].filter(Boolean).join("");
  return `<a href="/equipment/${e.id}/edit" class="row-link block px-2 py-2.5">
      <span class="sr-only">${esc(e.category || "미분류")}</span>
      <div class="flex items-center justify-between gap-4">
        <div class="min-w-0">
          <div class="truncate font-medium">${esc(e.name)}</div>
          <div class="truncate text-xs text-muted">${loc}${e.serial_no ? ` · ${esc(e.serial_no)}` : ""}</div>
        </div>
        <div class="shrink-0 text-right">
          <div class="tabular text-sm font-semibold">${price}</div>
          <div class="text-xs text-muted tabular">${meta}</div>
        </div>
      </div>
    </a>`;
}

function equipmentList(rows, { q = "" } = {}) {
  const search = searchBox({ action: "/equipment", q, placeholder: "장비명 · 종류 · 시리얼 · 장소 검색", label: "장비 검색", liveFilter: true, noButton: true });
  if (!rows.length) {
    return `${search}${emptyState("등록된 장비가 없습니다.")}`;
  }
  // 종류별 그룹 — **단일 [data-filter-list] 컨테이너** 안에 헤더 + 행을 형제로(연락처 contactNameList 패턴).
  // app.js 실시간 필터는 첫 [data-filter-list]의 직접 자식만 훑으므로, 그룹마다 컨테이너를 나누면 첫 그룹만 필터된다.
  // 하나로 합치면 전 행이 필터되고, 검색 중엔 헤더도 텍스트 불일치로 함께 숨어 평면 결과가 된다(iCloud식·연락처와 동일).
  // listEquipment가 이미 종류 순 정렬 — 연속 그룹핑. 빈 종류 = '미분류'.
  const counts = new Map();
  for (const e of rows) {
    const key = e.category && e.category.trim() ? e.category : "미분류";
    counts.set(key, (counts.get(key) || 0) + 1);
  }
  const items = [];
  let curKey = null;
  for (const e of rows) {
    const key = e.category && e.category.trim() ? e.category : "미분류";
    if (key !== curKey) {
      curKey = key;
      items.push(`<div class="px-2 pb-1 pt-5 text-xs font-semibold text-muted" data-equip-group-head>${esc(key)} <span class="font-normal">${counts.get(key)}</span></div>`);
    }
    items.push(equipmentRow(e));
  }
  return `${search}<div class="cl-listwrap">${listGroup({ rows: items, filterList: true })}</div>`;
}

function equipmentForm(item, { rooms = [], categories = [], locations = [] } = {}) {
  const e = item || {};
  const isEdit = Boolean(item);
  const action = isEdit ? `/equipment/${e.id}` : "/equipment";
  const val = (v) => (v == null ? "" : esc(String(v)));
  // 장소 제안 = 룸 이름 + 기존 장소값(중복 제거는 데이터 레이어가 하지만 뷰도 방어적으로 Set).
  const roomNames = rooms.map((r) => r.name);
  const locSeen = new Set();
  const locSuggest = [...roomNames, ...locations].filter((v) => v && !locSeen.has(v) && locSeen.add(v));
  // 삭제 폼은 편집 폼과 형제(sibling) — HTML은 <form> 중첩을 허용하지 않아 안에 넣으면
  // 브라우저가 내부 폼을 버리고 삭제 버튼 클릭이 바깥 수정 폼(POST /equipment/:id)으로 새어나간다.
  // dirtyActionRow(공용, contacts.routes.js와 동일 패턴)로 버튼만 폼 안에 두고 form=ID로 연결.
  const text = (name, value, attrs = "") => `<input class="input" name="${name}" value="${val(value)}" autocomplete="off"${attrs} />`;
  return `<form method="post" action="${action}" class="composer composer-flat" data-dirty-form>
      ${fieldRow("장비명", text("equipment_name", e.name, " required"))}
      ${fieldRow("종류", text("category", e.category, " data-equip-category aria-label=\"종류\"") + suggestChips(categories, "[data-equip-category]"), { wrap: false })}
      ${fieldRow("시리얼", text("serial_no", e.serial_no))}
      ${fieldRow("매입가", `<input class="input tabular" type="text" inputmode="numeric" name="purchase_price" value="${val(e.purchase_price)}" />`)}
      ${fieldRow("구매일", dateCombo("purchased_on", e.purchased_on || "", { label: "구매일", inputCls: "input w-full" }), { wrap: false })}
      ${fieldRow("장소", text("location", e.location, " data-equip-location aria-label=\"장소\"") + suggestChips(locSuggest, "[data-equip-location]"), { wrap: false })}
      ${fieldRow("메모", `<textarea class="input" name="memo" rows="2">${val(e.memo)}</textarea>`)}
      ${isEdit
        ? dirtyActionRow({ deleteFormId: `equip-del-${e.id}`, deleteLabel: "삭제", saveLabel: "저장" })
        : dirtyActionRow({ cancelHref: "/equipment", saveLabel: "추가", dirty: false })}
    </form>
    ${isEdit ? `<form id="equip-del-${e.id}" method="post" action="/equipment/${e.id}/delete" data-confirm="이 장비를 대장에서 삭제할까요?" class="hidden"></form>` : ""}`;
}

module.exports = { equipmentList, equipmentForm };
