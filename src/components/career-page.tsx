"use client";

import { useEffect, useMemo, useState, type FormEvent } from "react";
import { ListFilter, MoreHorizontal, Pencil, Plus, Search, Trash2, X } from "lucide-react";
import { EmptyState, FormField, Modal, PageHeader, confirmDelete } from "./ui";
import { CompanyForm } from "./company-form";
import { useCompanyWorkspace } from "@/hooks/use-company-workspace";
import { useCloudSync } from "./cloud-sync-provider";
import { STORAGE_RESTORED_EVENT } from "@/lib/cloud-sync";
import { formatDate, toDateKey } from "@/lib/date";
import { companyInterestScore } from "@/lib/company-sort";
import type { Company, CompanyList } from "@/types";
import { interestLevels, selectionStatuses } from "@/types";

function InterestPicker({ company, onChange, disabled }: { company: Company; onChange?: (level: Company["interestLevel"]) => void; disabled?: boolean }) {
  const score = companyInterestScore(company.interestLevel);
  const label = `${company.name}の志望度`;
  return <span className="company-interest" data-interest={score} title={`志望度：${company.interestLevel}`}>
    <span aria-hidden="true">{"★".repeat(score) || "—"}</span>
    {onChange ? <select aria-label={label} value={company.interestLevel} disabled={disabled} onClick={(event) => event.stopPropagation()} onMouseDown={(event) => event.stopPropagation()} onTouchStart={(event) => event.stopPropagation()} onKeyDown={(event) => event.stopPropagation()} onChange={(event) => onChange(event.target.value as Company["interestLevel"])}>
      {interestLevels.map((level) => <option key={level} value={level}>{companyInterestScore(level) ? `${"★".repeat(companyInterestScore(level))} ${level}` : "未設定"}</option>)}
    </select> : <span className="sr-only">{label}：{company.interestLevel}</span>}
  </span>;
}

const selectionStatusColors = {
  "検討中": "neutral",
  "応募準備中": "amber",
  "選考中": "blue",
  "合格": "green",
  "イベント参加": "purple",
  "不合格": "red",
  "辞退": "neutral",
} as const;

const selectionStatusPalette = {
  neutral: { backgroundColor: "#edf0ee", color: "#526159" },
  amber: { backgroundColor: "#fff0c2", color: "#775000" },
  blue: { backgroundColor: "#e0eefc", color: "#235a8f" },
  purple: { backgroundColor: "#eee5fa", color: "#694095" },
  green: { backgroundColor: "#d8efdf", color: "#17613c" },
  red: { backgroundColor: "#fae5e2", color: "#993d34" },
} as const;

function SelectionStatusBadge({ status, onChange, label, disabled }: { status: keyof typeof selectionStatusColors; onChange?: (status: Company["selectionStatus"]) => void; label?: string; disabled?: boolean }) {
  const style = selectionStatusPalette[selectionStatusColors[status] ?? "neutral"];
  return onChange ? <select className="badge selection-status selection-status-input" aria-label={label ?? "選考状況を変更"} value={status} disabled={disabled} style={style} onClick={(event) => event.stopPropagation()} onMouseDown={(event) => event.stopPropagation()} onTouchStart={(event) => event.stopPropagation()} onKeyDown={(event) => event.stopPropagation()} onChange={(event) => onChange(event.target.value as Company["selectionStatus"])}>{selectionStatuses.map((value) => <option key={value} value={value}>{value}</option>)}</select> : <span className="badge selection-status" style={style}>{status}</span>;
}

const ALL = "__all";
const UNFILED = "__unfiled";
const CANDIDATE_LIST_NAME = "応募候補";
const COMPANY_DATE_FIELDS = [
  { key: "entryDeadline", label: "エントリー締切", shortLabel: "締切" },
  { key: "nextSelectionDate", label: "次回選考", shortLabel: "次回選考" },
] as const;
const SECTION_ORDER: Company["selectionStatus"][] = ["選考中", "応募準備中", "イベント参加", "検討中", "合格", "不合格", "辞退"];

function shortDate(value: string) {
  const [, month, day] = value.split("-");
  return `${Number(month)}/${Number(day)}`;
}

function daysUntil(date: string, today: string) {
  return Math.round((Date.parse(`${date}T00:00:00`) - Date.parse(`${today}T00:00:00`)) / 86400000);
}

function remainingLabel(date: string, today: string) {
  const days = daysUntil(date, today);
  if (days === 0) return "今日";
  if (days === 1) return "明日";
  return days > 0 ? `あと${days}日` : "期限切れ";
}

type CompanyDate = { date: string; label: string; shortLabel: string };

function nearestCompanyDate(company: Company, today: string): CompanyDate | null {
  const future = COMPANY_DATE_FIELDS
    .flatMap((field) => {
      const date = company[field.key];
      return date && date >= today ? [{ date, label: field.label, shortLabel: field.shortLabel }] : [];
    })
    .sort((a, b) => a.date.localeCompare(b.date));
  if (future.length) return future[0];
  if (company.entryDeadline && company.entryDeadline < today && !["合格", "不合格", "辞退"].includes(company.selectionStatus)) {
    return { date: company.entryDeadline, label: "エントリー締切", shortLabel: "締切" };
  }
  return null;
}

function nextActionText(company: Company): string | null {
  const firstLine = (company.companyResearch ?? "").split("\n").map((line) => line.trim()).find((line) => line.startsWith("【次】"));
  if (firstLine) return firstLine.replace(/^【次】\s*/, "");
  const fallback = [company.industry, company.desiredRole].filter(Boolean).join(" ・ ");
  return fallback || null;
}

const companyNameCollator = new Intl.Collator("ja", { sensitivity: "base", numeric: true });

function sortSectionCompanies(companies: Company[], today: string): Company[] {
  return [...companies].sort((a, b) => {
    const aDate = nearestCompanyDate(a, today)?.date ?? "9999-12-31";
    const bDate = nearestCompanyDate(b, today)?.date ?? "9999-12-31";
    const dateOrder = aDate.localeCompare(bDate);
    if (dateOrder) return dateOrder;
    const interestOrder = companyInterestScore(b.interestLevel) - companyInterestScore(a.interestLevel);
    if (interestOrder) return interestOrder;
    return companyNameCollator.compare(a.name, b.name);
  });
}

type Dialog = { kind: "add" } | { kind: "detail" | "edit" | "list-settings" | "list-delete"; id: string } | { kind: "new-list" } | { kind: "move" | "bulk-delete"; ids: string[] } | null;

export function CareerPage() {
  const { companies, lists, hydrated, update } = useCompanyWorkspace();
  const cloud = useCloudSync();
  const [chosenList, setChosenList] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [searchOpen, setSearchOpen] = useState(false);
  const [selecting, setSelecting] = useState(false);
  const [checked, setChecked] = useState<Set<string>>(new Set());
  const [dialog, setDialog] = useState<Dialog>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const ready = hydrated && !cloud.loading;
  const today = toDateKey(new Date());
  const knownListIds = useMemo(() => new Set(lists.map((list) => list.id)), [lists]);
  const membership = (company: Company) => company.listId && knownListIds.has(company.listId) ? company.listId : UNFILED;
  const candidateList = lists.find((list) => list.name === CANDIDATE_LIST_NAME);
  const activeList = chosenList ?? candidateList?.id ?? ALL;
  const activeName = activeList === ALL ? "すべて" : activeList === UNFILED ? "未分類" : lists.find((list) => list.id === activeList)?.name ?? "すべて";
  const inList = companies.filter((company) => activeList === ALL || membership(company) === activeList);
  const filtered = inList.filter((company) => company.name.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()));
  const sections = SECTION_ORDER
    .map((status) => ({ status, companies: sortSectionCompanies(filtered.filter((company) => company.selectionStatus === status), today) }))
    .filter((section) => section.companies.length > 0);
  const heroEntries = inList
    .flatMap((company) => COMPANY_DATE_FIELDS.flatMap((field) => {
      const date = company[field.key];
      return date && date >= today ? [{ company, date, label: field.label }] : [];
    }))
    .sort((a, b) => a.date.localeCompare(b.date));
  const heroDate = heroEntries[0]?.date;
  const heroItems = heroDate ? heroEntries.filter((entry) => entry.date === heroDate) : [];
  const heroLabel = heroItems.length && heroItems.every((entry) => entry.label === heroItems[0].label) ? heroItems[0].label : "締切・次回選考";
  const unfiledCount = companies.filter((company) => membership(company) === UNFILED).length;
  const chips = [
    ...(candidateList ? [{ id: candidateList.id, name: candidateList.name, count: companies.filter((company) => membership(company) === candidateList.id).length }] : []),
    { id: ALL, name: "すべて", count: companies.length },
    ...lists.filter((list) => list.id !== candidateList?.id).map((list) => ({ id: list.id, name: list.name, count: companies.filter((company) => membership(company) === list.id).length })),
    ...(unfiledCount > 0 || activeList === UNFILED ? [{ id: UNFILED, name: "未分類", count: unfiledCount }] : []),
  ];
  const selectedVisible = filtered.filter((company) => checked.has(company.id));
  const company = dialog && "id" in dialog && ["detail", "edit"].includes(dialog.kind) ? companies.find((company) => company.id === dialog.id) : undefined;
  const currentList = dialog && "id" in dialog && dialog.kind.startsWith("list-") ? lists.find((list) => list.id === dialog.id) : undefined;
  const batch = dialog && "ids" in dialog ? companies.filter((company) => dialog.ids.includes(company.id)) : [];

  useEffect(() => {
    const refresh = () => { setDialog(null); setChecked(new Set()); setSelecting(false); setChosenList(null); setQuery(""); setSearchOpen(false); setError(""); setNotice(""); };
    window.addEventListener(STORAGE_RESTORED_EVENT, refresh);
    return () => window.removeEventListener(STORAGE_RESTORED_EVENT, refresh);
  }, []);

  function openDialog(value: Dialog) { setError(""); setNotice(""); setDialog(value); }
  function closeDialog() { setDialog(null); setError(""); }
  function chooseList(id: string) { setChosenList(id); setChecked(new Set()); setNotice(""); }
  function finish(message: string) { closeDialog(); setChecked(new Set()); setSelecting(false); setNotice(message); }
  function failed() { setError("保存できませんでした。端末の保存領域を確認して再度お試しください。"); }

  function changeSelectionStatus(id: string, selectionStatus: Company["selectionStatus"]) {
    if (!ready || !selectionStatuses.includes(selectionStatus)) return;
    setError(""); setNotice("");
    const saved = update((workspace) => ({ ...workspace, companies: workspace.companies.map((item) => item.id === id ? { ...item, selectionStatus, updatedAt: new Date().toISOString() } : item) }));
    if (!saved) failed();
  }

  function changeInterestLevel(id: string, interestLevel: Company["interestLevel"]) {
    if (!ready || !interestLevels.includes(interestLevel)) return;
    setError(""); setNotice("");
    const saved = update((workspace) => ({ ...workspace, companies: workspace.companies.map((item) => item.id === id ? { ...item, interestLevel, updatedAt: new Date().toISOString() } : item) }));
    if (!saved) failed();
  }

  function saveCompany(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const name = String(form.get("name") ?? "").trim();
    if (!name) { setError("企業名を入力してください。"); return; }
    const listId = String(form.get("listId") ?? "");
    if (listId && !knownListIds.has(listId)) { setError("所属リストを選び直してください。"); return; }
    const stamp = new Date().toISOString();
    const value: Company = {
      ...company, id: company?.id ?? crypto.randomUUID(), name, listId: listId || undefined,
      industry: String(form.get("industry") ?? "") || undefined,
      desiredRole: String(form.get("desiredRole") ?? "").trim() || undefined,
      interestLevel: String(form.get("interestLevel") ?? "未設定") as Company["interestLevel"],
      selectionStatus: String(form.get("selectionStatus") ?? "検討中") as Company["selectionStatus"],
      entryDeadline: String(form.get("entryDeadline") ?? "") || undefined,
      nextSelectionDate: String(form.get("nextSelectionDate") ?? "") || undefined,
      location: String(form.get("location") ?? "").trim() || undefined,
      companyResearch: String(form.get("companyResearch") ?? "").trim() || undefined,
      createdAt: company?.createdAt ?? stamp, updatedAt: stamp,
    };
    const saved = update((workspace) => ({ ...workspace, companies: company ? workspace.companies.map((item) => item.id === company.id ? { ...item, ...value } : item) : [value, ...workspace.companies] }));
    if (!saved) { failed(); return; }
    closeDialog();
  }

  function saveList(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const name = String(new FormData(event.currentTarget).get("name") ?? "").trim();
    if (!name || name.length > 40 || ["すべて", "未分類"].includes(name) || lists.some((list) => list.id !== currentList?.id && list.name === name)) {
      setError("重複しないリスト名を40文字以内で入力してください。「すべて」「未分類」は使用できません。"); return;
    }
    const stamp = new Date().toISOString();
    const value: CompanyList = { id: currentList?.id ?? crypto.randomUUID(), name, createdAt: currentList?.createdAt ?? stamp, updatedAt: stamp };
    const saved = update((workspace) => ({ ...workspace, lists: currentList ? workspace.lists.map((list) => list.id === currentList.id ? value : list) : [...workspace.lists, value] }));
    if (!saved) { failed(); return; }
    setChosenList(value.id); finish(currentList ? "リスト名を変更しました。" : "リストを作成しました。");
  }

  function deleteList() {
    if (!currentList) return;
    const stamp = new Date().toISOString();
    const saved = update((workspace) => ({ ...workspace,
      lists: workspace.lists.filter((list) => list.id !== currentList.id),
      companies: workspace.companies.map((company) => company.listId === currentList.id ? { ...company, listId: undefined, updatedAt: stamp } : company),
    }));
    if (!saved) { failed(); return; }
    setChosenList(UNFILED); finish("リストを削除し、所属企業を未分類に戻しました。");
  }

  function moveCompanies(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!dialog || dialog.kind !== "move" || !batch.length) return;
    const listId = String(new FormData(event.currentTarget).get("listId") ?? "");
    if (listId && !knownListIds.has(listId)) { setError("移動先を選び直してください。"); return; }
    const ids = new Set(dialog.ids); const stamp = new Date().toISOString();
    const saved = update((workspace) => ({ ...workspace, companies: workspace.companies.map((company) => ids.has(company.id) ? { ...company, listId: listId || undefined, updatedAt: stamp } : company) }));
    if (!saved) { failed(); return; }
    finish(`${batch.length}社を「${lists.find((list) => list.id === listId)?.name ?? "未分類"}」に移動しました。`);
  }

  function deleteCompanies(ids: string[]) {
    const targets = new Set(ids);
    const saved = update((workspace) => ({ ...workspace, companies: workspace.companies.filter((company) => !targets.has(company.id)) }));
    if (!saved) { failed(); return; }
    finish(`${ids.length}社を削除しました。`);
  }

  function cardContent(value: Company) {
    const date = nearestCompanyDate(value, today);
    const nextAction = nextActionText(value);
    const score = companyInterestScore(value.interestLevel);
    return <>
      <span className="company-card-main">
        {selecting
          ? <span className="company-list-name" title={value.name}>{value.name}</span>
          : <button type="button" className="company-list-name company-detail-open" title={value.name} aria-haspopup="dialog" disabled={!ready} onClick={(event) => { event.stopPropagation(); openDialog({ kind: "detail", id: value.id }); }}>{value.name}</button>}
        {nextAction && <span className="company-card-next">{nextAction}</span>}
      </span>
      <span className="company-card-side">
        {date
          ? <span className={`company-list-date${date.date < today ? " is-overdue" : ""}`}>
              <span className="company-card-date-label">{date.shortLabel}</span>
              <time dateTime={date.date} title={`${date.label} ${date.date}`}>{shortDate(date.date)}</time>
              <span className="company-card-remaining">{remainingLabel(date.date, today)}</span>
            </span>
          : <span className="company-list-date" />}
        {score > 0 && <span className="company-card-stars" title={`志望度：${value.interestLevel}`} aria-label={`志望度 ${value.interestLevel}`}>{"★".repeat(score)}</span>}
      </span>
    </>;
  }

  return <>
    <PageHeader title="企業情報" description={ready ? `${activeName}・${inList.length}社` : undefined} onAdd={ready ? () => openDialog({ kind: "add" }) : undefined} />
    {cloud.loading && <p className="muted" role="status">保存済みの企業情報を確認しています…</p>}
    {ready && <div className="career-board">
      {heroDate && <section className="career-hero" aria-label={`次の${heroLabel}`}>
        <p className="career-hero-when">次の{heroLabel}<span className="career-hero-remaining">{remainingLabel(heroDate, today)}</span></p>
        <p className="career-hero-date"><time dateTime={heroDate}>{formatDate(heroDate)}</time></p>
        <ul className="career-hero-companies">
          {heroItems.map(({ company: heroCompany, label }) => (
            <li key={`${heroCompany.id}-${label}`}>
              <button type="button" aria-haspopup="dialog" onClick={() => openDialog({ kind: "detail", id: heroCompany.id })}>{heroCompany.name}</button>
              {heroItems.length > 1 && heroLabel === "締切・次回選考" && <span className="career-hero-type">{label}</span>}
            </li>
          ))}
        </ul>
      </section>}

      <div className="career-board-toolbar">
        <nav className="career-chips" aria-label="企業リストの切り替え">
          {chips.map((chip) => (
            <button key={chip.id} type="button" className={`career-chip career-list-link${activeList === chip.id ? " active" : ""}`} onClick={() => chooseList(chip.id)} aria-pressed={activeList === chip.id}>
              <span>{chip.name}</span><span className="career-chip-count career-list-count">{chip.count}</span>
            </button>
          ))}
        </nav>
        <div className="career-board-actions">
          {![ALL, UNFILED].includes(activeList) && <button type="button" className="career-board-icon-button" aria-label={`${activeName}の設定`} title="リストの設定" onClick={() => openDialog({ kind: "list-settings", id: activeList })}><MoreHorizontal size={17} /></button>}
          <button type="button" className="career-board-icon-button" aria-label="リスト" title="リストを追加" onClick={() => openDialog({ kind: "new-list" })}><Plus size={16} /></button>
          <button type="button" className="career-board-icon-button" aria-label={searchOpen ? "検索を閉じる" : "企業名を検索"} title="検索" aria-expanded={searchOpen} onClick={() => { setSearchOpen(!searchOpen); if (searchOpen) { setQuery(""); setChecked(new Set()); } }}>{searchOpen ? <X size={16} /> : <Search size={16} />}</button>
          <button type="button" className="secondary-button career-select-button" aria-pressed={selecting} onClick={() => { setSelecting(!selecting); setChecked(new Set()); setNotice(""); }}><ListFilter size={15} />{selecting ? "完了" : "選択"}</button>
        </div>
      </div>

      {searchOpen && <label className="search-box career-search"><Search size={18} /><span className="sr-only">企業名を検索</span><input autoFocus value={query} onChange={(event) => { setQuery(event.target.value); setChecked(new Set()); }} placeholder="企業名を検索" /></label>}

      {notice && <p className="career-notice" role="status">{notice}</p>}
      {error && !dialog && <p className="error-message" role="alert">{error}</p>}
      {selecting && <div className="company-bulk-toolbar"><span>{selectedVisible.length}社を選択中</span><div>
        <button type="button" className="secondary-button bulk-select-all" disabled={!filtered.length} onClick={() => setChecked(selectedVisible.length === filtered.length ? new Set() : new Set(filtered.map((company) => company.id)))}>{selectedVisible.length === filtered.length && filtered.length ? "選択をすべて解除" : "表示中をすべて選択"}</button>
        <button type="button" className="secondary-button" disabled={!selectedVisible.length} onClick={() => openDialog({ kind: "move", ids: selectedVisible.map((company) => company.id) })}>リスト移動</button>
        <button type="button" className="danger-button" disabled={!selectedVisible.length} onClick={() => openDialog({ kind: "bulk-delete", ids: selectedVisible.map((company) => company.id) })}>企業削除</button>
      </div></div>}

      {sections.length ? sections.map((section) => (
        <section key={section.status} className="career-section" aria-label={`${section.status}の企業`}>
          <h2 className="career-section-title">
            <span className="career-section-dot" style={{ backgroundColor: selectionStatusPalette[selectionStatusColors[section.status]].color }} aria-hidden="true" />
            {section.status}<span className="career-section-count">{section.companies.length}社</span>
          </h2>
          <ul className="career-cards">
            {section.companies.map((value) => (
              <li key={value.id}>
                {selecting
                  ? <label className={`company-card company-list-row company-selection-row${checked.has(value.id) ? " checked" : ""}`}>
                      <input type="checkbox" className="selection-circle" aria-label={`${value.name}を選択`} checked={checked.has(value.id)} onChange={(event) => { const next = new Set(checked); if (event.target.checked) next.add(value.id); else next.delete(value.id); setChecked(next); }} />
                      {cardContent(value)}
                    </label>
                  : <div className="company-card company-list-row" onClick={() => openDialog({ kind: "detail", id: value.id })}>{cardContent(value)}</div>}
              </li>
            ))}
          </ul>
        </section>
      )) : <EmptyState title={companies.length ? "該当する企業はありません" : "企業を登録しましょう"} description={query ? "検索条件を変更するか、企業を追加してください。" : "このリストにはまだ企業がありません。"} />}
    </div>}

    {(dialog?.kind === "add" || (dialog?.kind === "edit" && company)) && <Modal title={company ? "企業情報を編集" : "企業を追加"} onClose={closeDialog}><CompanyForm key={company?.id ?? "new"} company={company} lists={lists} defaultListId={knownListIds.has(activeList) ? activeList : ""} error={error} onSubmit={saveCompany} onClose={closeDialog} /></Modal>}

    {dialog?.kind === "detail" && company && <Modal title={company.name} onClose={closeDialog}><div className="detail-stack">
      {error && <p className="error-message" role="alert">{error}</p>}
      <div className="detail-header"><div className="meta-row"><SelectionStatusBadge status={company.selectionStatus} onChange={(status) => changeSelectionStatus(company.id, status)} disabled={!ready} /><InterestPicker company={company} onChange={(level) => changeInterestLevel(company.id, level)} disabled={!ready} /></div><button className="secondary-button" onClick={() => openDialog({ kind: "edit", id: company.id })}><Pencil size={16} />編集する</button></div>
      <dl className="detail-list"><div><dt>所属リスト</dt><dd>{lists.find((list) => list.id === company.listId)?.name ?? "未分類"}</dd></div><div><dt>業界</dt><dd>{company.industry || "未設定"}</dd></div><div><dt>希望職種</dt><dd>{company.desiredRole || "未設定"}</dd></div><div><dt>エントリー締切</dt><dd>{formatDate(company.entryDeadline)}</dd></div><div><dt>次回選考日</dt><dd>{formatDate(company.nextSelectionDate)}</dd></div>{company.location && <div><dt>所在地</dt><dd>{company.location}</dd></div>}</dl>
      <section><h3>企業研究メモ</h3><p>{company.companyResearch || "まだメモはありません。"}</p></section><div className="company-detail-delete"><button type="button" className="danger-button" onClick={() => { if (confirmDelete("この企業")) deleteCompanies([company.id]); }}><Trash2 size={16} />この企業を削除</button></div>
    </div></Modal>}

    {(dialog?.kind === "new-list" || (dialog?.kind === "list-settings" && currentList)) && <Modal title={currentList ? "リストの設定" : "リストを作成"} onClose={closeDialog}><form className="company-form" onSubmit={saveList} key={currentList?.id ?? "new-list"}>
      {error && <p className="error-message" role="alert">{error}</p>}
      <FormField label="リスト名" htmlFor="list-name"><input id="list-name" name="name" defaultValue={currentList?.name} maxLength={40} placeholder="例：エントリー予定" required autoFocus /></FormField>
      <div className="company-form-actions"><button type="button" className="secondary-button" onClick={closeDialog}>キャンセル</button><button className="primary-button">{currentList ? "変更を保存" : "作成する"}</button></div>
      {currentList && <button type="button" className="danger-button" onClick={() => openDialog({ kind: "list-delete", id: currentList.id })}>このリストを削除</button>}
    </form></Modal>}

    {dialog?.kind === "list-delete" && currentList && <Modal title="リストを削除" onClose={closeDialog}><div className="company-form">
      {error && <p className="error-message" role="alert">{error}</p>}
      <p>「{currentList.name}」を削除します。所属する{companies.filter((company) => company.listId === currentList.id).length}社は未分類に戻ります。</p><div className="company-form-actions"><button type="button" className="secondary-button" onClick={closeDialog}>キャンセル</button><button type="button" className="danger-button" onClick={deleteList}>リストを削除する</button></div>
    </div></Modal>}

    {(dialog?.kind === "move" || dialog?.kind === "bulk-delete") && <Modal title={dialog.kind === "move" ? "リスト移動" : `${batch.length}社を削除しますか？`} onClose={closeDialog}><form className="company-form" onSubmit={(event) => { if (dialog.kind === "move") moveCompanies(event); else { event.preventDefault(); deleteCompanies(batch.map((company) => company.id)); } }}>
      {error && <p className="error-message" role="alert">{error}</p>}
      <ul className="company-batch-names">{batch.map((company) => <li key={company.id}>{company.name}</li>)}</ul>
      {dialog.kind === "move" ? <FormField label="移動先" htmlFor="move-list"><select id="move-list" name="listId" defaultValue={lists.find((list) => list.id !== activeList)?.id ?? ""}><option value="">未分類</option>{lists.map((list) => <option key={list.id} value={list.id}>{list.name}</option>)}</select></FormField> : <p className="muted">企業情報と企業研究メモを削除します。この操作は取り消せません。</p>}
      <div className="company-form-actions"><button type="button" className="secondary-button" onClick={closeDialog}>キャンセル</button><button disabled={!batch.length} className={dialog.kind === "move" ? "primary-button" : "danger-button"}>{dialog.kind === "move" ? "移動する" : "企業を削除する"}</button></div>
    </form></Modal>}
  </>;
}
