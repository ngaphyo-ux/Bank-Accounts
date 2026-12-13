import { describe, expect, it } from "vitest";
import type { FinanceRecords } from "@/lib/deviceStore";
import { FINANCE_BACKUP_FORMAT, parseFinanceBackup, serializeFinanceBackup } from "@/lib/financeBackup";

const sampleRecords: FinanceRecords = {
  accounts: [{ id: 7, name: "Daily", institution: "Example Bank", lastFour: "4821", openingBalance: "1000.00" }],
  categories: [{ id: 4, name: "Food", type: "expense", color: "#F4B942" }],
  entries: [{
    id: 13,
    accountId: 7,
    categoryId: 4,
    entryType: "cash",
    flow: "out",
    amount: "25.50",
    entryDate: "2026-11-20",
    description: "Lunch",
    remarks: "with colleagues",
  }],
};

describe("finance backup format", () => {
  it("round-trips all local records with IDs and references", () => {
    const text = serializeFinanceBackup(sampleRecords, "2026-11-20T08:00:00.000Z");
    const backup = JSON.parse(text) as { format: string; version: number };
    expect(backup.format).toBe(FINANCE_BACKUP_FORMAT);
    expect(backup.version).toBe(1);
    expect(parseFinanceBackup(text)).toEqual(sampleRecords);
  });

  it("rejects malformed JSON and unsupported versions", () => {
    expect(() => parseFinanceBackup("not JSON")).toThrow("not valid JSON");
    expect(() => parseFinanceBackup(JSON.stringify({ format: FINANCE_BACKUP_FORMAT, version: 99 }))).toThrow("not a supported Ledgerly backup");
  });

  it("rejects invalid references and duplicate IDs before restore", () => {
    const missingAccount = structuredClone(sampleRecords);
    missingAccount.entries[0].accountId = 999;
    expect(() => parseFinanceBackup(serializeFinanceBackup(missingAccount))).toThrow("missing account");

    const duplicateId = structuredClone(sampleRecords);
    duplicateId.accounts.push({ ...duplicateId.accounts[0] });
    expect(() => parseFinanceBackup(serializeFinanceBackup(duplicateId))).toThrow("duplicate ID");
  });

  it("rejects invalid calendar dates and unsafe amounts", () => {
    const invalidDate = structuredClone(sampleRecords);
    invalidDate.entries[0].entryDate = "2026-02-30";
    expect(() => parseFinanceBackup(serializeFinanceBackup(invalidDate))).toThrow("not a calendar date");

    const invalidAmount = structuredClone(sampleRecords);
    invalidAmount.entries[0].amount = "Infinity";
    expect(() => parseFinanceBackup(serializeFinanceBackup(invalidAmount))).toThrow("greater than zero");
  });
});
