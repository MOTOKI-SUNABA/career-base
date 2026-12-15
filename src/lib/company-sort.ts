import { interestLevels, type Company } from "@/types";

export type CompanySortOrder = "default" | "deadline" | "interest" | "upcoming";
export function companyInterestScore(level: Company["interestLevel"]): number {
  const index = interestLevels.indexOf(level);
  return index < 0 ? 0 : interestLevels.length - 1 - index;
}

const companyNameCollator = new Intl.Collator("ja", { sensitivity: "base", numeric: true });

function companyNameKey(name: string): string {
  return name.normalize("NFKC").trim()
    .replace(/^(?:株式会社|有限会社|合同会社|合資会社|合名会社|\(株\)|\(有\))\s*/u, "")
    .replace(/\s*(?:株式会社|有限会社|合同会社|合資会社|合名会社|\(株\)|\(有\))$/u, "")
    .replace(/[ァ-ヶ]/gu, (character) => String.fromCharCode(character.charCodeAt(0) - 0x60));
}

function nextCompanyDate(company: Company, today: string): string {
  return [company.entryDeadline, company.nextSelectionDate]
    .filter((date): date is string => Boolean(date && date >= today))
    .sort()[0] ?? "9999-12-31";
}

export function sortCompanies(companies: Company[], order: CompanySortOrder, today = ""): Company[] {
  return [...companies].sort((a, b) => {
    if (order === "interest") {
      const interestOrder = companyInterestScore(b.interestLevel) - companyInterestScore(a.interestLevel);
      if (interestOrder) return interestOrder;
    }
    if (order === "upcoming") {
      const dateOrder = nextCompanyDate(a, today).localeCompare(nextCompanyDate(b, today));
      if (dateOrder) return dateOrder;
    }
    if (order === "deadline") {
      const deadlineOrder = (a.entryDeadline || "9999-12-31").localeCompare(b.entryDeadline || "9999-12-31");
      if (deadlineOrder) return deadlineOrder;
    }
    // Without readings, kanji use Japanese collation to keep similar names together.
    return companyNameCollator.compare(companyNameKey(a.name), companyNameKey(b.name));
  });
}
