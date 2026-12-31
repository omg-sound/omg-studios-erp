"use strict";

const express = require("express");
const { requireAuth, canEdit, isOwner } = require("../auth");
const { weekSessions, todoList, listProjectManagers, listRooms, getRoom, getManagerByUserId, getSessionForUser, getProjectForUser } = require("../data");
const { layout, flashBanner } = require("../views");
const { todayPage, madeSession } = require("../views.today");
const { composer } = require("../views.composer");
const { calendarCheckBanner } = require("../views.calendar-check");
const calendarCheck = require("../calendar-check");

const router = express.Router();

/** `?made=s12` — 입력 상자로 방금 추가한 세션(작업은 프로젝트로 간다). 지워졌거나 모르는 값이면 아무것도 보이지 않는다. */
function madeFrom(user, raw) {
  const m = /^s(\d+)$/.exec(String(raw || ""));
  const s = m ? getSessionForUser(user, Number(m[1])) : null;
  const project = s ? getProjectForUser(user, s.project_id) : null;
  if (!project) return null;
  const room = s.room_id ? getRoom(s.room_id) : null;
  return madeSession(s, project.title, s.location_label || (room && room.name) || "");
}

// 첫 화면 '오늘' — 이번 주 일정 + 처리할 일(개편 9단계, docs/redesign/09-today.md).
router.get("/", requireAuth, (req, res) => {
  const user = req.user;
  const body = todayPage({
    sessions: weekSessions(user),
    todos: todoList(user),
    todoFirst: isOwner(user), // 대표는 예약을 넣지 않고 계산서·입금·지급을 처리한다
    composer: canEdit(user) && !isOwner(user)
      ? composer({ managers: listProjectManagers(), rooms: listRooms({ bookableOnly: true }), me: (getManagerByUserId(user.id) || {}).id || null })
      : "",
    made: madeFrom(user, req.query.made),
    banner: canEdit(user) ? calendarCheckBanner(calendarCheck.pending().length) : "",
  });
  res.send(layout({ title: "오늘", user, current: "/", body: flashBanner(req.query) + body }));
});

module.exports = router;
