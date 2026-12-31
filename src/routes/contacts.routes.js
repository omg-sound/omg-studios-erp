"use strict";

const express = require("express");
const { requireEditor, canBill, canPayout } = require("../auth");
const {
  listContacts, peopleCounts,
  getParty,
  createPerson,
  updateParty,
  deleteParty,
  setPartyGoogleRef,
  listAffiliations,
  addAffiliation,
  ensureCompanyParty,
  syncCompanyAffiliation,
  setCurrentAffiliations,
  updateAffiliation,
  deleteAffiliation,
  listProjectsForParty,
  listSessionsForParty,
  listInvoicesForParty,
  partyHasIssuedInvoice,
  getManagerByPartyId,
  syncPartyToManager,
  renameStaffForParty,
  listGroupsForPicker,
  setPartyGroup,
  groupOfParty,
  orgsWithOwnerParty,
} = require("../data");
const people = require("../people");
const { asyncHandler } = require("../lib/async");
const { logAudit } = require("../lib/audit"); // 파괴적·재무 액션 기록(fail-safe)
const { safePath } = require("../lib/nav"); // ?return= 복귀 경로 검증(open-redirect 차단, 공용)
const { layout, pageHeader, esc, personName, flashBanner, errorPage, dirtyActionRow, searchBox, companyCombo, groupCombo, dateCombo, detailsChevron } = require("../views");
const { contactPanes, contactNameList, contactReadView, listNote, peopleTabs } = require("../views.contacts");
const { fieldRow } = require("../views.party");

const router = express.Router();

// 연락처(클라이언트 측 담당자) 라우트는 편집자(치프·스태프) 전용 — 대표 차단
router.use(requireEditor);

// ── 구글 연락처 역방향 동기화(수동 트리거) ──
router.post("/sync", asyncHandler(async (req, res) => {
  const r = await people.syncFromGoogle();
  let notice, warn = false;
  if (r.skipped) {
    notice = "미연동(구글 계정 연결 후 재시도)"; warn = true;
  } else if (r.error) {
    notice = `동기화 오류: ${r.error}`; warn = true;
  } else {
    notice = `동기화 완료 — 생성 ${r.created} · 수정 ${r.updated} · 삭제 ${r.deleted}`;
  }
  res.redirect(`/contacts?notice=${encodeURIComponent(notice)}${warn ? "&notice_warn=1" : ""}`);
}));

// ── 목록(2단: 왼쪽 이름 목록 + 오른쪽 빈 패널) ──
router.get("/", (req, res) => {
  res.send(renderContacts(req, null)); // 선택 없음 = 빈 패널
});

// ── 검색 제안(typeahead JSON) — 반드시 /:id 앞에 등록. listContacts가 이름/활동명/전화 LIKE 필터 ──
router.get("/suggest", (req, res) => {
  const q = String(req.query.q || "").trim();
  if (!q) return res.json([]);
  const rows = listContacts({ q }).slice(0, 8);
  res.json(rows.map((c) => ({
    label: personName(c), // 본명 호칭 (활동명) — 목록과 동일 헬퍼
    sub: c.phone || "",
    href: `/contacts/${c.id}`,
  })));
});

// ── 새 연락처 ──
router.get("/new", (req, res) => {
  res.send(layout({ title: "새 연락처", user: req.user, current: "/contacts", body: contactNewPage({}) }));
});

router.post("/", asyncHandler(async (req, res) => {
  const b = req.body;
  try {
    const id = createPerson({
      name: b.name, phone: b.phone, email: b.email, memo: b.memo,
      family_name: b.family_name, given_name: b.given_name, honorific: b.honorific,
      activity_name: b.activity_name, company: b.company, job_title: b.job_title, department: b.department,
      cash_receipt_no: b.tax_type === "biz" ? null : b.cash_receipt_no, // 개인 청구처 → 현금영수증 발행 정보
      biz_no: b.tax_type === "cash" ? null : b.biz_no, // 개인 사업자 → 세금계산서용 사업자등록번호
    });
    // 생성 폼에서 현재 소속(회사/직함)을 같이 받았으면 첫 소속으로 등록.
    if (b.client_id || (b.title && String(b.title).trim())) {
      addAffiliation(id, { client_id: b.client_id || null, title: b.title, started_on: b.started_on, closeCurrent: false });
    }
    if (!b.client_id) {
      const companies = (Array.isArray(b.company) ? b.company : (b.company ? [b.company] : []));
      const company_ids = (Array.isArray(b.company_id) ? b.company_id : (b.company_id ? [b.company_id] : []));
      const resolvedIds = companies.map((name, i) => {
        let orgId = Number(company_ids[i]);
        if (!orgId) orgId = ensureCompanyParty(name, "소속사/레이블");
        return orgId;
      }).filter(Boolean);
      setCurrentAffiliations(id, resolvedIds, { title: b.job_title });
    }
    if (b.group_id !== undefined) setPartyGroup(id, b.group_id); // 소속 그룹(밴드·아이돌) 연결
    // 활동명(activity_name)은 createPerson가 party에 저장하며 is_artist를 자동 세팅(별도 아티스트 셸 없음).
    // Google People push — fail-safe: 실패해도 앱 정상.
    try {
      const contact = getParty(id);
      const ref = await people.createPerson(contact);
      if (ref) setPartyGoogleRef(id, ref.resourceName, ref.etag);
    } catch (e) {
      // 완전 무음 catch는 함정 #21⑨(People API 무음 사망) 사고와 같은 모양이라(2026-08-22 감사) 사유를 남긴다.
      console.warn("[contacts] People push 실패(무시, 앱은 정상 진행):", e && e.message);
    }
    if (req.get("X-Requested-With") === "fetch") { // 간이 등록(프로젝트 폼 모달) — 리다이렉트 대신 JSON
      const pp = getParty(id);
      return res.json({ ok: true, id, name: pp.name });
    }
    res.redirect(`/contacts/${id}?flash=created`);
  } catch (e) {
    if (e.message !== "PARTY_NAME_REQUIRED") throw e; // 이름 누락만 폼 재렌더, 그 외(DB 오류 등)는 전역 핸들러(500+로깅)로
    if (req.get("X-Requested-With") === "fetch") return res.status(400).json({ ok: false, error: "이름을 입력하세요." });
    res.send(layout({ title: "새 연락처", user: req.user, current: "/contacts", body: contactNewPage({ ...b, _err: "이름을 입력하세요." }) }));
  }
}));

// 편집(2026-07-17 마스터-디테일): 읽기 뷰의 [편집]이 여기로. 왼쪽 목록은 유지하고 오른쪽만 폼.
// (옛 '상세=바로 편집'은 연락처에서만 '읽기 후 편집'으로 바뀜 — 클라이언트 상세는 인라인 편집 유지.)
router.get("/:id/edit", (req, res) => {
  const c = getParty(Number(req.params.id));
  if (!c || c.kind !== "person") return res.status(404).send(errorPage({ code: 404, title: "연락처를 찾을 수 없습니다", message: "삭제되었거나 주소가 잘못되었습니다.", user: req.user })); // 연락처는 사람 전용(조직 id는 404)
  const returnTo = safePath(req.query.return); // 백링크 규약(CLAUDE.md) — 내부 절대경로만(open-redirect 차단)
  res.send(renderContacts(req, c, editPaneFor(c, returnTo)));
});

router.post("/:id", asyncHandler(async (req, res) => {
  const id = Number(req.params.id);
  const c = getParty(id);
  if (!c) return res.status(404).send(errorPage({ code: 404, title: "연락처를 찾을 수 없습니다", message: "삭제되었거나 주소가 잘못되었습니다.", user: req.user }));
  // 로그인 계정 연락처면 이메일은 기존값 유지(users.email 보호) — 판정은 emailLocked 하나로(아래 정의).
  const linkedManager = getManagerByPartyId(id);
  const locked = emailLocked(c, linkedManager);
  const b = req.body;
  try {
    const companies = (Array.isArray(b.company) ? b.company : (b.company ? [b.company] : []));
    const company_ids = (Array.isArray(b.company_id) ? b.company_id : (b.company_id ? [b.company_id] : []));
    const resolvedIds = companies.map((name, i) => {
      let orgId = Number(company_ids[i]);
      if (!orgId) orgId = ensureCompanyParty(name, "소속사/레이블");
      return orgId;
    }).filter(Boolean);

    updateParty(id, {
      name: b.name, phone: b.phone,
      email: locked ? c.email : b.email,  // 로그인 계정: 기존 이메일 유지(폼도 readonly)
      memo: b.memo,
      family_name: b.family_name, given_name: b.given_name, honorific: b.honorific,
      activity_name: b.activity_name, company: companies.length ? companies[0] : "", job_title: b.job_title, department: b.department,
      cash_receipt_no: b.tax_type === "biz" ? null : b.cash_receipt_no, // 개인 청구처 → 현금영수증 발행 정보
      biz_no: b.tax_type === "cash" ? null : b.biz_no, // 개인 사업자 → 세금계산서용 사업자등록번호
    });
    setCurrentAffiliations(id, resolvedIds, { title: b.job_title });
    if (b.group_id !== undefined) setPartyGroup(id, b.group_id); // 소속 그룹(밴드·아이돌) 연결
    // 담당자(project_managers) 동기화: 전화(항상) + 이메일(외주만)
    syncPartyToManager(id);
    renameStaffForParty(id, c.name, getParty(id).name); // 이름을 바꿨으면 담당자·로그인 계정·세션·작업에도
    // 활동명 변경은 updateParty가 party activity_name·is_artist에 반영(별도 아티스트 셸 없음).
    // Google People push — fail-safe: 실패해도 앱 정상.
    try {
      const updated = getParty(id);
      if (updated.google_resource_name) {
        const ref = await people.updatePerson(updated.google_resource_name, updated.google_etag, updated);
        if (ref) setPartyGoogleRef(id, updated.google_resource_name, ref.etag);
      } else {
        const ref = await people.createPerson(updated);
        if (ref) setPartyGoogleRef(id, ref.resourceName, ref.etag);
      }
    } catch (e) {
      console.warn("[contacts] People push 실패(무시, 앱은 정상 진행):", e && e.message);
    }
    // 백링크 규약(CLAUDE.md): return이 있으면 그 화면(예: 클라이언트 관계자 탭)으로, 없으면 읽기 뷰로.
    const ret = safePath(b.return);
    res.redirect(ret || `/contacts/${id}?flash=saved`);
  } catch (e) {
    if (e.message !== "PARTY_NAME_REQUIRED") throw e; // 이름 누락만 폼 재렌더, 그 외(DB 오류 등)는 전역 핸들러(500+로깅)로
    res.send(renderContacts(req, c, editPaneFor({ ...c, ...b, _err: "이름을 입력하세요." }, safePath(b.return))));
  }
}));

// ── 삭제(하드: affiliations CASCADE, projects.contact_id SET NULL) ──
router.post("/:id/delete", asyncHandler(async (req, res) => {
  const id = Number(req.params.id);
  // 발행·진행된 청구의 청구재(payer)면 삭제 거부 — 개인 청구처(현금영수증 발행 대상)를 여기서 지우면
  // payer_id NULL화로 그 사람 기준 미수 추적이 끊기고 payer_kind 소실로 현금영수증이 '계산서'로 오표시된다.
  // /clients와 같은 헬퍼(partyHasIssuedInvoice)로 판정 — 삭제 문이 어디냐에 따라 결과가 갈리지 않게(2026-07-23).
  if (partyHasIssuedInvoice(id)) return res.status(409).send(errorPage({ code: 409, title: "청구처로 발행된 청구가 있어 삭제할 수 없습니다", message: "발행·입금완료된 청구의 청구처(현금영수증 포함)입니다. 관련 청구를 먼저 정리하세요(매출 추적 보존).", user: req.user }));
  // DB 삭제 전 resourceName 확보 — 삭제 후에는 조회 불가.
  const contact = getParty(id);
  const resourceName = contact && contact.google_resource_name;
  logAudit(req.user, "party.delete", `#${id} ${(getParty(id) || {}).name || ""}`.trim());
  deleteParty(id);
  // DB 삭제 후 People 삭제 — fail-safe: 실패해도 앱 정상.
  if (resourceName) {
    try { await people.deletePerson(resourceName); } catch (e) {
      console.warn("[contacts] People 삭제 실패(무시, 앱은 정상 진행):", e && e.message);
    }
  }
  res.redirect("/contacts?flash=deleted");
}));

// ── 소속 이력: 추가/이직 · 수정(종료일 포함) · 삭제 ──
// 소속 이력 폼은 편집 패널(/contacts/:id/edit)에 있으므로 처리 후에도 **편집 화면에 머문다**(읽기 뷰로 튕기면 편집 흐름이 끊긴다).
// 폼이 return(관계자 탭 등 외부 복귀 경로)을 실어왔으면 safePath 검증 후 그대로 이어붙여 백링크 체인을 보존한다.
function editRedirect(id, body, flash) {
  const ret = safePath(body && body.return);
  return `/contacts/${id}/edit?flash=${flash}${ret ? `&return=${encodeURIComponent(ret)}` : ""}`;
}

router.post("/:id/affiliations", (req, res) => {
  const id = Number(req.params.id);
  if (!getParty(id)) return res.status(404).send(errorPage({ code: 404, title: "연락처를 찾을 수 없습니다", message: "삭제되었거나 주소가 잘못되었습니다.", user: req.user }));
  const b = req.body;
  addAffiliation(id, {
    client_id: ensureCompanyParty(b.affiliation_company, "소속사/레이블"), // 콤보 이름 → 업체 party(없으면 생성), 빈값=무소속
    title: b.title,
    started_on: b.started_on,
    memo: b.memo,
    closeCurrent: b.closeCurrent === "1",
  });
  res.redirect(editRedirect(id, b, "added"));
});

// 소속 이력 행 수정(회사·직함·기간·메모). ended_on 비우면 현재 소속.
router.post("/:id/affiliations/:aid", (req, res) => {
  const b = req.body;
  updateAffiliation(Number(req.params.aid), {
    client_id: ensureCompanyParty(b.affiliation_company, "소속사/레이블"), // 콤보 이름 → 업체 party(없으면 생성), 빈값=무소속
    title: b.title,
    started_on: b.started_on,
    ended_on: b.ended_on,
    memo: b.memo,
  });
  res.redirect(editRedirect(Number(req.params.id), b, "saved"));
});

router.post("/:id/affiliations/:aid/delete", (req, res) => {
  deleteAffiliation(Number(req.params.aid));
  res.redirect(editRedirect(Number(req.params.id), req.body, "deleted"));
});

// ── 상세(2단: 왼쪽 이름 목록[선택 강조] + 오른쪽 읽기 뷰) ──
// 주의: GET /:id 는 GET /new·GET /:id/edit 보다 뒤에 등록해 경로 충돌을 피한다.
// 옛 2탭·인라인 편집 폼·소속 이력 폼은 편집 패널(/contacts/:id/edit)로 옮겨갔다.
router.get("/:id", (req, res) => {
  const c = getParty(Number(req.params.id));
  if (!c || c.kind !== "person") return res.status(404).send(errorPage({ code: 404, title: "연락처를 찾을 수 없습니다", message: "삭제되었거나 주소가 잘못되었습니다.", user: req.user })); // 연락처는 사람 전용(조직 id는 404 — 조직은 /clients)
  res.send(renderContacts(req, c));
});

/**
 * 🔒 이메일 잠금 판정 — **이메일의 주인은 로그인 계정이다**(2026-08-02 사용자 결정).
 * 폼(readonly)과 저장(기존값 유지)이 **이 함수 하나**를 봐야 한다 — 갈리면 화면은 막는데 서버는 저장하거나
 * 그 반대가 되고, 둘 다 조용히 어긋난다(청구처 세무 증빙 판정 3곳을 한 규칙으로 묶은 것과 같은 이유).
 * ⚠️`parties.user_id`를 먼저 본다: 대표(owner)는 `getManagerByPartyId`가 일부러 제외하므로 담당자 연동만
 * 보던 옛 판정에 안 걸렸고, 그래서 **대표 연락처에서만 이메일이 편집됐다**(2026-08-02 실측으로 발견).
 * 담당자 조건도 남긴다 — 아직 로그인한 적 없어 `parties.user_id`가 안 붙은 하우스 엔지니어를 놓치지 않으려고.
 */
function emailLocked(party, manager) {
  return Boolean(party && party.user_id) || Boolean(manager && manager.user_id != null);
}

// ── 폼(추가/수정 공용) — 읽기 화면과 같은 순서·자리 ──
// returnTo: 편집 진입 시 실어온 복귀 경로(safePath 검증된 값만) — 저장 시 그리로 돌아가기 위해 hidden으로 함께 제출.
function contactForm(c = {}, { isEdit = false, manager = null, currentAffs = [], returnTo = null } = {}) {
  const groups = listGroupsForPicker();
  const lockEmail = emailLocked(c, manager);
  const input = (name, value, attrs = "") => `<input class="input" name="${name}" value="${esc(value || "")}" autocomplete="off" ${attrs}/>`;
  const combo = { wrap: false };
  const biz = Boolean(c.biz_no);
  return `
    <form method="post" action="${isEdit ? `/contacts/${c.id}` : "/contacts"}" class="composer composer-flat"${isEdit ? " data-dirty-form" : ""}>
      ${isEdit && returnTo ? `<input type="hidden" name="return" value="${esc(returnTo)}" />` : ""}
      ${c._err ? `<p class="mb-2 text-sm text-danger">${esc(c._err)}</p>` : ""}
      ${fieldRow("이름", `<div class="grid grid-cols-[4rem_minmax(0,1fr)_minmax(0,1fr)] gap-2">
          ${input("family_name", c.family_name, 'placeholder="성" aria-label="성" ')}
          ${input("given_name", c.given_name, 'placeholder="이름" aria-label="이름" ')}
          ${input("honorific", c.honorific, 'placeholder="호칭" aria-label="호칭" ')}
        </div>`, combo)}
      ${fieldRow("아티스트명", input("activity_name", c.activity_name))}
      ${fieldRow("전화", input("phone", c.phone, 'placeholder="010-0000-0000" '))}
      ${fieldRow("이메일", `${input("email", c.email, `type="email" ${lockEmail ? "readonly " : ""}`)}${lockEmail ? `<p class="mt-1 text-xs">로그인 계정이라 바꿀 수 없습니다</p>` : ""}`)}
      ${fieldRow("소속", companyCombo("company", "", "소속사/레이블", "소속", { multi: true, selected: currentAffs.map((a) => ({ id: a.org_id, name: a.client_name })) }), combo)}
      ${fieldRow("직책", input("job_title", c.job_title))}
      ${fieldRow("부서", input("department", c.department))}
      ${fieldRow("소속 그룹", groupCombo("group_id", c.group_id || "", (groups.find((g) => Number(g.id) === Number(c.group_id)) || {}).name || "", groups), combo)}
      ${fieldRow("증빙", `<div class="flex flex-wrap items-center gap-2">
          <div class="seg">
            <label><input type="radio" name="tax_type" value="cash" ${biz ? "" : "checked"} data-tax-toggle /><span>현금영수증</span></label>
            <label><input type="radio" name="tax_type" value="biz" ${biz ? "checked" : ""} data-tax-toggle /><span>계산서</span></label>
          </div>
          <div data-tax-wrap="cash" class="min-w-[10rem] flex-1${biz ? " hidden" : ""}">${input("cash_receipt_no", c.cash_receipt_no, 'placeholder="010-0000-0000" aria-label="현금영수증 번호" ')}</div>
          <div data-tax-wrap="biz" class="min-w-[10rem] flex-1${biz ? "" : " hidden"}">${input("biz_no", c.biz_no, 'placeholder="000-00-00000" aria-label="사업자번호" ')}</div>
        </div>`, combo)}
      ${fieldRow("메모", `<textarea class="input" name="memo" rows="2">${esc(c.memo || "")}</textarea>`)}
      <div class="mt-3">${isEdit ? dirtyActionRow({ deleteFormId: `del-contact-${c.id}` }) : dirtyActionRow({ cancelHref: "/contacts", saveLabel: "추가", dirty: false })}</div>
    </form>
    ${isEdit ? `<form id="del-contact-${c.id}" method="post" action="/contacts/${c.id}/delete" data-confirm="${esc(c.name)} 연락처를 삭제할까요? 소속 이력도 함께 삭제됩니다." class="hidden"></form>` : ""}`;
}

/** 새 연락처 화면. */
function contactNewPage(c) {
  return `${pageHeader({ title: "새 연락처", back: { href: "/contacts", label: "연락처" } })}
    ${contactForm(c)}`;
}

/**
 * 연락처 2단 렌더(2026-07-17) — 목록·읽기·편집이 같은 왼쪽 목록을 공유한다.
 * @param {object} req
 * @param {object|null} sel 선택된 party(없으면 빈 패널)
 * @param {string} [rightHtml] 오른쪽 패널 HTML(미지정 시 읽기 뷰)
 */
function renderContacts(req, sel, rightHtml) {
  const q = String(req.query.q || "").trim();
  const TABS = ["all", "artist", "associate", "worker", "staff"];
  const tab = TABS.includes(req.query.tab) ? req.query.tab : "all"; // 전체 기본 — 모르는 값(옛 external 포함)도 전체
  const rows = listContacts({ q: q || undefined, tab }); // 상한 없음(2026-07-17) — 이름만 렌더라 전 명단도 수십 KB
  const keep = `?tab=${tab}${q ? "&q=" + encodeURIComponent(q) : ""}`;

  // 탭 = 역할 **필터**(상호배타 아님): 전체 ⊇ 아티스트·관계자, 아티스트 겸 디렉터는 양쪽에 나온다.
  const tabs = peopleTabs({ active: tab, q, counts: peopleCounts(q) });
  const searchBar = searchBox({
    action: "/contacts", q, placeholder: "이름 검색", label: "연락처 검색", liveFilter: true, noButton: true,
    hidden: `<input type="hidden" name="tab" value="${esc(tab)}" />`,
  });
  // 검색 결과 건수 + 전체 보기(클라이언트 목록과 동일 문구·형식).
  const resultNote = q
    ? `<div class="mb-3 text-sm text-muted">"${esc(q)}" 결과 ${rows.length}건 · <a href="/contacts?tab=${tab}" class="text-primary hover:underline">전체 보기</a></div>`
    : "";
  const list = rows.length
    ? contactNameList({ rows, selectedId: sel ? sel.id : null, hrefFn: (c) => `/contacts/${c.id}${keep}`, scrollKey: `contacts:${tab}` })
    : q
      ? listNote(`"${esc(q)}" 검색 결과가 없습니다.`)
      : listNote("없음");

  const left = `${searchBar}${resultNote}${list}`;
  const right = rightHtml || (sel ? readPaneFor(sel, req.user) : "");

  // 백링크 규약(CLAUDE.md): 청구·프로젝트·클라이언트에서 ?return=(내부 절대경로)로 들어오면 그 화면으로 복귀.
  // 목록 행 링크의 return은 2단이라 불필요해졌지만, **외부 유입 return은 유지**한다(스펙 '제거·정리' 표).
  // ?from=(클라이언트 목록 필터 쿼리스트링·안전문자만)은 관계자 리다이렉트 경로가 아직 실어보내므로 폴백으로 유지.
  const retQ = String(req.query.return || "");
  const ret = safePath(retQ);
  const from = String(req.query.from || "");
  const fromOk = Boolean(from) && /^[\w=&%.\-]*$/.test(from);
  const back = ret
    ? { href: ret, label: ret.startsWith("/invoices") ? "청구" : ret.startsWith("/projects") ? "프로젝트" : ret.startsWith("/clients") ? "업체·그룹" : "돌아가기" }
    : fromOk
      ? { href: `/clients?${from}`, label: "업체·그룹" }
      : undefined;
  const body = `
    ${flashBanner(req.query)}
    ${pageHeader({ title: "연락처", back, action: `<a href="/contacts/new" class="btn-primary">+ 새 연락처</a>` })}
    ${tabs}
    ${contactPanes({ left, right, hasSelection: !!sel, backHref: rightHtml ? "" : `/contacts${keep}`, backLabel: "연락처" })}`;
  return layout({ title: sel ? sel.name : "연락처", user: req.user, current: "/contacts", body, wide: true, recent: sel ? { cat: "연락처", label: sel.name, href: `/contacts/${sel.id}` } : null });
}

/** 읽기 패널 — 상세 데이터 조회. 정산 링크는 볼 수 있는 사람에게만. */
function readPaneFor(c, user) {
  const manager = getManagerByPartyId(c.id);
  return contactReadView(c, {
    affs: listAffiliations(c.id),
    group: c.group_id ? groupOfParty(c.id) : null,
    projects: listProjectsForParty(c.id),
    sessions: listSessionsForParty(c.id),
    invoices: canBill(user) ? listInvoicesForParty(c.id) : [], // 이 사람이 청구처인 청구서(개인 현금영수증 결제 확인)
    ownedOrgs: orgsWithOwnerParty(c.id),
    workerHref: manager && manager.user_id == null && canPayout(user) ? `/workers/${manager.id}` : "",
    editHref: `/contacts/${c.id}/edit`,
  });
}

/** 소속 이력 칸(추가·수정 공용) — 소속·직함·기간. */
function affFields(a = {}, { ended = false } = {}) {
  const combo = { wrap: false };
  return `${fieldRow("소속", companyCombo("affiliation_company", a.client_name || "", "소속사/레이블", "소속"), combo)}
    ${fieldRow("직함", `<input class="input" name="title" value="${esc(a.title || "")}" autocomplete="off" />`)}
    ${fieldRow("시작일", dateCombo("started_on", a.started_on || "", { label: "시작일", inputCls: "input w-full" }), combo)}
    ${ended ? fieldRow("종료일", dateCombo("ended_on", a.ended_on || "", { label: "종료일", inputCls: "input w-full" }), combo) : ""}`;
}

/** 편집 패널 — 폼 + 소속 이력(줄을 누르면 그 자리에서 고친다) + [+ 소속]. */
function editPaneFor(c, returnTo = null) {
  const affs = listAffiliations(c.id);
  // 취소 = 저장하지 않고 읽기 뷰(또는 return 경로)로. data-no-guard + app.js가 bypass도 세워 beforeunload까지 통과(함정 #24).
  const cancel = `<a href="${esc(returnTo || `/contacts/${c.id}`)}" class="mb-3 inline-block text-sm text-muted hover:text-fg" data-no-guard>← 취소</a>`;
  // 소속 이력 폼도 복귀 경로를 함께 실어보낸다 — 처리 후 편집 화면으로 돌아올 때 백링크 체인이 끊기지 않게.
  const retInput = returnTo ? `<input type="hidden" name="return" value="${esc(returnTo)}" />` : "";
  const history = affs.map((a) => `
    <details class="group">
      <summary class="row-link sheet-fold justify-between gap-3 !pl-2">
        <span class="flex min-w-0 items-center gap-1 text-fg"><span class="truncate">${esc(a.client_name || "무소속")}${a.title ? ` <span class="text-muted">${esc(a.title)}</span>` : ""}</span> ${detailsChevron()}</span>
        <span class="shrink-0 tabular">${esc(a.started_on || "")}–${esc(a.ended_on || "현재")}</span>
      </summary>
      <div class="px-2 pb-4 pt-2">
        <form method="post" action="/contacts/${c.id}/affiliations/${a.id}" class="composer composer-flat" data-dirty-form>
          ${retInput}
          ${affFields(a, { ended: true })}
          ${fieldRow("메모", `<input class="input" name="memo" value="${esc(a.memo || "")}" autocomplete="off" />`)}
          <div class="mt-2">${dirtyActionRow({ deleteFormId: `del-aff-${a.id}` })}</div>
        </form>
        <form id="del-aff-${a.id}" method="post" action="/contacts/${c.id}/affiliations/${a.id}/delete" data-confirm="이 소속 이력을 삭제할까요?" class="hidden">${retInput}</form>
      </div>
    </details>`).join("");

  return `${cancel}
    ${contactForm(c, { isEdit: true, manager: getManagerByPartyId(c.id), currentAffs: affs.filter((a) => !a.ended_on), returnTo })}
    <h3 class="mt-8 border-b border-border pb-2 text-sm font-semibold">소속 이력</h3>
    ${history}
    <details class="mt-3">
      <summary class="btn-ghost btn-sm inline-flex cursor-pointer list-none">+ 소속</summary>
      <form method="post" action="/contacts/${c.id}/affiliations" class="composer composer-flat mt-3">
        ${retInput}
        ${affFields()}
        <div class="mt-2 flex items-center justify-between gap-3">
          <label class="flex items-center gap-2 text-sm"><input type="checkbox" name="closeCurrent" value="1" checked /> 지금 소속은 종료</label>
          <button class="btn-primary" type="submit">추가</button>
        </div>
      </form>
    </details>`;
}

module.exports = router;
module.exports.emailLocked = emailLocked; // 회귀 테스트·재사용(sessions.routes의 eventInputForSession과 같은 패턴)
