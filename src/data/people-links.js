"use strict";

/**
 * 사람 연결(개편 8단계, 2026-12-27 — 설계 docs/redesign/08-people-links.md).
 * 🔒 세션·작업에서 사람을 **찾는 것은 번호**(`engineer_id`·`booker_id`)다. `*_name` 칸은 표시·검색용 사본.
 * 🔒 이름은 여기 `renameStaff` 하나로만 바꾼다 — 화면마다 따로 바꾸다 매출 연결이 끊기고 이름이 갈렸다.
 * 의존은 db·korean-name뿐(auth가 바로 쓸 수 있게).
 */

const { db } = require("../db");
const { splitKoreanName } = require("../lib/korean-name");
const { withTx } = require("../lib/tx");

/**
 * 담당자 이름 변경 — 담당자·로그인 계정·연락처·세션·작업에 보이는 이름을 함께 바꾼다.
 * `skipParty` = 연락처 편집에서 온 경우(연락처는 이미 성·이름까지 저장됐다).
 */
function renameStaff(managerId, newName, { skipParty = false } = {}) {
  const name = String(newName || "").trim();
  const m = db().prepare("SELECT * FROM project_managers WHERE id = ?").get(Number(managerId));
  if (!m || !name) return false;
  withTx(() => {
    const d = db();
    d.prepare("UPDATE project_managers SET name = ? WHERE id = ?").run(name, m.id);
    if (m.user_id) d.prepare("UPDATE users SET name = ? WHERE id = ?").run(name, m.user_id);
    if (m.party_id && !skipParty) {
      const p = d.prepare("SELECT name FROM parties WHERE id = ?").get(m.party_id);
      if (p && p.name !== name) {
        const { family, given } = splitKoreanName(name);
        d.prepare("UPDATE parties SET name = ?, family_name = ?, given_name = ? WHERE id = ?").run(name, family || null, given || null, m.party_id);
      }
    }
    d.prepare("UPDATE track_tasks SET engineer_name = ? WHERE engineer_id = ?").run(name, m.id);
    d.prepare("UPDATE sessions SET engineer_name = ? WHERE engineer_id = ?").run(name, m.id);
    d.prepare("UPDATE sessions SET booker_name = ? WHERE booker_id = ?").run(name, m.id);
  });
  return true;
}

/** 연락처 이름이 이번 저장으로 바뀌었으면 같은 사람인 담당자에게도 반영. */
function renameStaffForParty(partyId, prevName, newName) {
  if (!newName || prevName === newName) return false;
  const m = db().prepare("SELECT id FROM project_managers WHERE party_id = ?").get(Number(partyId));
  return m ? renameStaff(m.id, newName, { skipParty: true }) : false;
}

/**
 * 예약 담당자 선택값 — 번호 문자열, 누구인지 모르는 옛 기록은 `name:이름`(저장해도 이름이 사라지지 않게).
 * 환경설정의 '기본 예약 담당자'도 같은 형식으로 저장한다.
 */
function bookerRef(row) {
  if (!row) return "";
  return row.booker_id ? String(row.booker_id) : row.booker_name ? `name:${row.booker_name}` : "";
}
function resolveBookerRef(ref) {
  const v = String(ref || "").trim();
  if (v.startsWith("name:")) return { booker_id: null, booker_name: v.slice(5).trim() || null };
  const m = /^\d+$/.test(v) ? db().prepare("SELECT id, name FROM project_managers WHERE id = ?").get(Number(v)) : null;
  return { booker_id: m ? m.id : null, booker_name: m ? m.name : null };
}

module.exports = { renameStaff, renameStaffForParty, bookerRef, resolveBookerRef };
