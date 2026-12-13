import type { Entry } from "@/lib/deviceStore";

export type ActivityDirectionFilter = "all" | "in" | "out";

export type ActivityFilters = {
  accountId: string;
  categoryId: string;
  direction: ActivityDirectionFilter;
  fromDate: string;
  toDate: string;
};

export const EMPTY_ACTIVITY_FILTERS: ActivityFilters = {
  accountId: "",
  categoryId: "",
  direction: "all",
  fromDate: "",
  toDate: "",
};

export function filterActivityEntries(entries: Entry[], filters: ActivityFilters): Entry[] {
  if (filters.fromDate && filters.toDate && filters.fromDate > filters.toDate) return [];

  return entries.filter(entry => {
    if (filters.accountId && String(entry.accountId) !== filters.accountId) return false;
    if (filters.categoryId === "uncategorized" && entry.categoryId !== null) return false;
    if (filters.categoryId && filters.categoryId !== "uncategorized" && String(entry.categoryId ?? "") !== filters.categoryId) return false;
    if (filters.direction !== "all" && entry.flow !== filters.direction) return false;
    if (filters.fromDate && entry.entryDate < filters.fromDate) return false;
    if (filters.toDate && entry.entryDate > filters.toDate) return false;
    return true;
  });
}

function csvCell(value: unknown): string {
  let text = String(value ?? "");
  // Avoid spreadsheet formula execution from user-entered descriptions or remarks.
  if (/^[\t\r ]*[=+\-@]/.test(text)) text = `'${text}`;
  return `"${text.replace(/"/g, '""')}"`;
}

export function createActivityCsv(entries: Entry[]): string {
  const rows: unknown[][] = [
    ["Date", "Description", "Account", "Category", "Record type", "Direction", "Amount", "Remarks"],
    ...entries.map(entry => [
      entry.entryDate,
      entry.description,
      entry.accountName || "Unassigned account",
      entry.categoryName || "Uncategorized",
      entry.entryType === "statement" ? "Bank statement" : "Cash movement",
      entry.flow === "in" ? "Cash in" : "Cash out",
      entry.amount,
      entry.remarks || "",
    ]),
  ];
  return `\uFEFF${rows.map(row => row.map(csvCell).join(",")).join("\r\n")}`;
}
