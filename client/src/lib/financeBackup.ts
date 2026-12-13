import type { Account, Category, FinanceRecords, StoredEntry } from "@/lib/deviceStore";

export const FINANCE_BACKUP_FORMAT = "ledgerly-finance-backup";
export const FINANCE_BACKUP_VERSION = 1;

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function requireString(value: unknown, path: string, allowEmpty = false): string {
  if (typeof value !== "string" || (!allowEmpty && value.trim().length === 0)) {
    throw new Error(`Backup is invalid: ${path} must be ${allowEmpty ? "a string" : "a non-empty string"}.`);
  }
  return value;
}

function requireId(value: unknown, path: string): number {
  if (!Number.isSafeInteger(value) || Number(value) < 1) {
    throw new Error(`Backup is invalid: ${path} must be a positive integer ID.`);
  }
  return Number(value);
}

function requireAmount(value: unknown, path: string, allowZero: boolean): string {
  if (typeof value !== "string" || value.trim() === "") {
    throw new Error(`Backup is invalid: ${path} must be a numeric string.`);
  }
  const amount = Number(value);
  if (!Number.isFinite(amount) || (allowZero ? amount < 0 : amount <= 0)) {
    throw new Error(`Backup is invalid: ${path} must be ${allowZero ? "zero or greater" : "greater than zero"}.`);
  }
  return value;
}

function requireDate(value: unknown, path: string): string {
  const date = requireString(value, path);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error(`Backup is invalid: ${path} must use YYYY-MM-DD.`);
  const parsed = new Date(`${date}T00:00:00.000Z`);
  if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== date) {
    throw new Error(`Backup is invalid: ${path} is not a calendar date.`);
  }
  return date;
}

function uniqueIds<T extends { id: number }>(records: T[], path: string): Set<number> {
  const ids = new Set<number>();
  for (const record of records) {
    if (ids.has(record.id)) throw new Error(`Backup is invalid: ${path} contains duplicate ID ${record.id}.`);
    ids.add(record.id);
  }
  return ids;
}

/** Serialize raw IndexedDB records, retaining IDs and relationships for exact restore. */
export function serializeFinanceBackup(records: FinanceRecords, exportedAt = new Date().toISOString()): string {
  return JSON.stringify({
    format: FINANCE_BACKUP_FORMAT,
    version: FINANCE_BACKUP_VERSION,
    exportedAt,
    data: records,
  }, null, 2) + "\n";
}

/** Parse and fully validate an untrusted backup file before the caller asks to replace local data. */
export function parseFinanceBackup(text: string): FinanceRecords {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error("This file is not valid JSON.");
  }

  if (!isObject(parsed) || parsed.format !== FINANCE_BACKUP_FORMAT || parsed.version !== FINANCE_BACKUP_VERSION) {
    throw new Error("This file is not a supported Ledgerly backup.");
  }
  if (typeof parsed.exportedAt !== "string" || Number.isNaN(Date.parse(parsed.exportedAt))) {
    throw new Error("Backup is invalid: the export date is missing or invalid.");
  }
  if (!isObject(parsed.data) || !Array.isArray(parsed.data.accounts) || !Array.isArray(parsed.data.categories) || !Array.isArray(parsed.data.entries)) {
    throw new Error("Backup is invalid: accounts, categories, and entries must all be present as arrays.");
  }

  const accounts: Account[] = parsed.data.accounts.map((value, index) => {
    const path = `accounts[${index}]`;
    if (!isObject(value)) throw new Error(`Backup is invalid: ${path} must be an object.`);
    const lastFour = value.lastFour;
    if (lastFour !== null && typeof lastFour !== "string") throw new Error(`Backup is invalid: ${path}.lastFour must be a string or null.`);
    return {
      id: requireId(value.id, `${path}.id`),
      name: requireString(value.name, `${path}.name`),
      institution: requireString(value.institution, `${path}.institution`, true),
      lastFour: lastFour as string | null,
      openingBalance: requireAmount(value.openingBalance, `${path}.openingBalance`, true),
    };
  });

  const categories: Category[] = parsed.data.categories.map((value, index) => {
    const path = `categories[${index}]`;
    if (!isObject(value)) throw new Error(`Backup is invalid: ${path} must be an object.`);
    const type = value.type;
    if (type !== "income" && type !== "expense" && type !== "both") throw new Error(`Backup is invalid: ${path}.type is unsupported.`);
    const color = requireString(value.color, `${path}.color`);
    if (!/^#[0-9a-f]{6}$/i.test(color)) throw new Error(`Backup is invalid: ${path}.color must be a six-digit hex color.`);
    return {
      id: requireId(value.id, `${path}.id`),
      name: requireString(value.name, `${path}.name`),
      type,
      color,
    };
  });

  const entries: StoredEntry[] = parsed.data.entries.map((value, index) => {
    const path = `entries[${index}]`;
    if (!isObject(value)) throw new Error(`Backup is invalid: ${path} must be an object.`);
    const entryType = value.entryType;
    const flow = value.flow;
    if (entryType !== "statement" && entryType !== "cash") throw new Error(`Backup is invalid: ${path}.entryType is unsupported.`);
    if (flow !== "in" && flow !== "out") throw new Error(`Backup is invalid: ${path}.flow is unsupported.`);
    const categoryId = value.categoryId;
    if (categoryId !== null && (!Number.isSafeInteger(categoryId) || Number(categoryId) < 1)) {
      throw new Error(`Backup is invalid: ${path}.categoryId must be a positive integer or null.`);
    }
    const remarks = value.remarks;
    if (remarks !== null && typeof remarks !== "string") throw new Error(`Backup is invalid: ${path}.remarks must be a string or null.`);
    return {
      id: requireId(value.id, `${path}.id`),
      accountId: requireId(value.accountId, `${path}.accountId`),
      categoryId: categoryId as number | null,
      entryType,
      flow,
      amount: requireAmount(value.amount, `${path}.amount`, false),
      entryDate: requireDate(value.entryDate, `${path}.entryDate`),
      description: requireString(value.description, `${path}.description`),
      remarks: remarks as string | null,
    };
  });

  const accountIds = uniqueIds(accounts, "accounts");
  const categoryIds = uniqueIds(categories, "categories");
  uniqueIds(entries, "entries");
  for (const entry of entries) {
    if (!accountIds.has(entry.accountId)) throw new Error(`Backup is invalid: entry ${entry.id} refers to a missing account.`);
    if (entry.categoryId !== null && !categoryIds.has(entry.categoryId)) {
      throw new Error(`Backup is invalid: entry ${entry.id} refers to a missing category.`);
    }
  }

  return { accounts, categories, entries };
}
