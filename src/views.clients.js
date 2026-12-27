"use strict";
/** 업체·그룹 상세(읽기)와 편집 폼. 조각은 views.party.js, 연락처(views.contacts.js)와 같은 모양(docs/redesign/10-one-sheet.md §7-2). */
const { COMPANY_ROLES } = require("./config");
const { esc, pageHeader, dirtyActionRow, personCombo, companyCombo, personName, personLabel, copyable } = require("./views");
const { MISSING, outLink, partyHead, facts, fieldRow, projectRows, invoiceRows, fileRow } = require("./views.party");
const { contactOptions, listOrgContacts, listCompanyOwners } = require("./data");

/** 첨부 서류 종류 목록(화이트리스트). 라우트(업로드·뷰어 검증)도 이 배열을 import해 공유(중복 정의 금지). */
const FILE_KINDS = [
  { key: "biz_license", label: "사업자등록증" },
  // 통장사본 폐기(2026-07-01): 스튜디오가 업체에 입금할 일이 없어 불필요. 과거 업로드분은 raw 열람만 가능(업로드 UI 없음).
];

function fileKindLabel(key) {
  const f = FILE_KINDS.find((k) => k.key === key);
  return f ? f.label : key;
}

/** 업체 역할 표시 라벨 — 저장값은 원본 유지(프로젝트·마이그레이션 호환). */
function companyRoleLabel(role) { return role === "제작사" ? "제작/운영" : role === "소속사/레이블" ? "소속/레이블" : role; }
/** 업체 역할 배열(roles CSV·겸업). 편집 오류 재렌더에서는 폼이 보낸 배열이 온다. */
function clientRoleList(c) {
  return String(c.roles || "").split(",").map((x) => x.trim()).filter(Boolean);
}

/** 읽기 화면 — 값이 있는 줄만. 업체는 청구에 필요한 값(사업자번호·계산서 이메일·사업자등록증)이 비면 '없음'으로 남긴다. */
function clientReadView(c, { owners = [], contacts = [], artists = [], members = [], agencyName = "", agencyId = null, groupContact = null, bizLicenseOk = false, projects = [], invoices = [], editHref } = {}) {
  const isCompany = c.kind === "company";
  const person = (p) => outLink(`/contacts/${p.id}`, personName(p));
  const rows = isCompany
    ? [
        ["사업자번호", copyable(c.biz_no) || MISSING],
        ["계산서 이메일", copyable(c.email) || MISSING],
        ["사업자등록증", bizLicenseOk ? `<a href="/clients/${c.id}/files/biz_license/view" target="_blank" rel="noopener" data-popup-view class="underline">보기</a>` : MISSING],
        ["대표", owners.map(person).join(", ")],
        ["담당자", contacts.map(person).join(", ")],
        ["주소", copyable(c.address)],
        ["업태", esc(c.biz_type || "")],
        ["종목", esc(c.biz_item || "")],
        ["소속 아티스트", artists.map((a) => outLink(`/contacts/${a.id}`, personLabel(a.name, a.real_name))).join(", ")],
      ]
    : [
        ["소속사", agencyId ? `<a href="/clients/${agencyId}" class="hover:underline">${esc(agencyName)}</a>` : esc(agencyName || "")], // 업체·그룹 안이라 같은 탭
        ["담당자", groupContact ? person(groupContact) : ""],
        ["멤버", members.map((m) => outLink(`/contacts/${m.id}`, personLabel(m.display_name || m.name, m.name))).join(", ")],
        ["이메일", copyable(c.email)],
      ];
  return `${partyHead({
      title: isCompany ? c.name : c.activity_name || c.name,
      roles: isCompany ? (clientRoleList(c).length ? clientRoleList(c).map(companyRoleLabel) : ["업체"]) : ["그룹"],
      editHref,
    })}
    ${facts([...rows, ["메모", c.memo ? `<span class="whitespace-pre-wrap">${esc(c.memo)}</span>` : ""]])}
    ${projectRows(projects)}
    ${invoiceRows(invoices)}`;
}

/**
 * 업체·그룹 폼(추가·수정). 유형은 party.kind로 정해지고 바꿀 수 없다.
 * @param {{type?:"company"|"group", isEdit?:boolean, companies?:object[]}} o
 */
function clientForm(c = {}, { type = c.kind === "company" ? "company" : "group", isEdit = false, companies = [] } = {}) {
  const typeLabel = type === "company" ? "업체" : "그룹";
  const input = (name, value, attrs = "") => `<input class="input" name="${name}" value="${esc(value || "")}" autocomplete="off" ${attrs}/>`;
  const combo = { wrap: false };
  const own = type === "company" && isEdit;
  const owners = own ? listCompanyOwners(c.id) : [];
  const contacts = own ? listOrgContacts(c.id) : [];
  const rows = type === "company"
    ? [
        fieldRow("업체명", input("party_name", c.name, "required ")),
        fieldRow("역할", `<div class="flex flex-wrap gap-x-4 gap-y-1 text-fg">${COMPANY_ROLES.map((r) => `<label class="flex items-center gap-1.5"><input type="checkbox" name="roles" value="${esc(r)}" ${clientRoleList(c).includes(r) ? "checked" : ""} /> ${esc(companyRoleLabel(r))}</label>`).join("")}</div>`, combo),
        fieldRow("사업자번호", input("biz_no", c.biz_no, 'placeholder="000-00-00000" ')),
        fieldRow("계산서 이메일", input("email", c.email, 'type="email" ')),
        fieldRow("대표", personCombo({ idField: "owner_id", nameField: "owner_name", selected: owners, options: contactOptions(), entityLabel: "대표자", placeholder: owners.length ? "" : "검색 또는 새로 등록", simpleModal: true, multi: true }), combo),
        // 담당자(is_contact)는 재직과 별개 — 칩을 빼도 담당자 지정만 풀린다(setOrgContacts).
        fieldRow("담당자", personCombo({ idField: "contact_id", nameField: "contact_name", selected: contacts, options: contactOptions(), companyOptions: companies, multi: true, placeholder: contacts.length ? "" : "검색 또는 새로 등록" }), combo),
        fieldRow("주소", input("biz_address", c.address)),
        fieldRow("업태", input("biz_type", c.biz_type)),
        fieldRow("종목", input("biz_item", c.biz_item)),
      ]
    : [
        fieldRow("그룹명", input("party_name", c.name, "required ")),
        fieldRow("소속사", companyCombo("agency_company", c.agency_name || "", "소속사/레이블", "소속사"), combo),
        fieldRow("담당자", personCombo({ idField: "contact_party_id", nameField: "contact_name", selectedId: c.contact_party_id || null, options: contactOptions(), companyOptions: companies, placeholder: "검색 또는 새로 등록" }), combo),
        fieldRow("이메일", input("email", c.email, 'type="email" ')),
      ];
  return `
    <form method="post" action="${isEdit ? `/clients/${c.id}` : "/clients"}" class="composer composer-flat"${isEdit ? " data-dirty-form" : ""}>
      ${c._err ? `<p class="mb-2 text-sm text-danger">${esc(c._err)}</p>` : ""}
      <input type="hidden" name="type" value="${type}" />
      ${rows.join("")}
      ${fieldRow("메모", `<textarea class="input" name="memo" rows="2">${esc(c.memo || "")}</textarea>`)}
      <div class="mt-3">${isEdit ? dirtyActionRow({ deleteFormId: `del-client-${c.id}` }) : dirtyActionRow({ cancelHref: "/clients", saveLabel: "추가", dirty: false })}</div>
    </form>
    ${isEdit ? `<form id="del-client-${c.id}" method="post" action="/clients/${c.id}/delete" data-confirm="${esc(`${c.name || typeLabel} — 삭제할까요? 연결된 프로젝트에서는 미지정이 됩니다.`)}" class="hidden"></form>` : ""}`;
}

/** 새 업체·그룹 화면. */
function clientNewPage(c, { type, companies }) {
  return `${pageHeader({ title: type === "company" ? "새 업체" : "새 그룹", back: { href: `/clients?group=${type}`, label: "연락처" } })}
    ${clientForm(c, { type, companies })}`;
}

/** 편집 화면 — 폼 + (업체)서류 + (그룹)멤버. */
function clientEditPane(c, { files = [], fileErr = "", fileOk = {}, companies = [], members = [], memberCandidates = [], cancelHref } = {}) {
  const filesSec = () => `
    <h3 class="mt-8 border-b border-border pb-2 text-sm font-semibold">서류</h3>
    ${fileErr ? `<p class="mt-2 text-sm text-danger">${esc(fileErr)}</p>` : ""}
    ${FILE_KINDS.map(({ key, label }) => {
      const file = files.find((f) => f.kind === key) || null;
      // Drive에 못 올리고 서버 디스크에 남은 파일은 표시한다(환경설정에서 옮긴다).
      return fileRow(`/clients/${c.id}`, { key, label, file, ok: Boolean(file) && fileOk[key] !== false, note: file && file.storage_backend !== "drive" ? "로컬 저장" : "" });
    }).join("")}`;
  const membersSec = () => `
    <h3 class="mt-8 border-b border-border pb-2 text-sm font-semibold">멤버${members.length ? ` ${members.length}` : ""}</h3>
    ${members.map((m) => `<div class="flex items-center justify-between gap-3 border-b border-border py-2 text-sm">
        <a href="/contacts/${m.id}" class="min-w-0 truncate hover:underline">${esc(personLabel(m.display_name, m.name))}</a>
        <form method="post" action="/clients/${c.id}/members/${m.id}/remove" data-confirm="${esc(`${m.display_name} — 이 그룹에서 뺄까요? 연락처는 남습니다.`)}"><button class="btn-ghost btn-xs" type="submit">빼기</button></form>
      </div>`).join("")}
    <form method="post" action="/clients/${c.id}/members" class="composer composer-flat mt-3 flex items-start gap-2">
      <div class="min-w-0 flex-1">${personCombo({ idField: "member_id", nameField: "member_name", options: memberCandidates, companyOptions: companies, entityLabel: "멤버", placeholder: "멤버 검색 또는 새로 등록" })}</div>
      <button class="btn-ghost shrink-0" type="submit">추가</button>
    </form>`;
  return `<a href="${esc(cancelHref)}" class="mb-3 inline-block text-sm text-muted hover:text-fg" data-no-guard>← 취소</a>
    ${clientForm(c, { isEdit: true, companies })}
    ${c.kind === "company" ? filesSec() : membersSec()}`;
}

module.exports = { FILE_KINDS, fileKindLabel, clientNewPage, clientReadView, clientEditPane };
