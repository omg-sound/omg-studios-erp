"use strict";

const express = require("express");
const { requireAuth, canEdit } = require("../auth");
const { weekSessions, todoList } = require("../data");
const { layout } = require("../views");
const { todayPage } = require("../views.today");
const { calendarCheckBanner } = require("../views.calendar-check");
const calendarCheck = require("../calendar-check");

const router = express.Router();

// 첫 화면 '오늘' — 이번 주 일정 + 처리할 일(개편 9단계, docs/redesign/09-today.md).
router.get("/", requireAuth, (req, res) => {
  const user = req.user;
  const body = todayPage({
    sessions: weekSessions(user),
    todos: todoList(user),
    canCreate: canEdit(user),
    banner: canEdit(user) ? calendarCheckBanner(calendarCheck.pending().length) : "",
  });
  res.send(layout({ title: "오늘", user, current: "/", body }));
});

module.exports = router;
