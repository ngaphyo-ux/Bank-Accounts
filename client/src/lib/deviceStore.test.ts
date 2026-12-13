import "fake-indexeddb/auto";
import { beforeEach, describe, expect, it } from "vitest";
import {
  createAccount,
  createCategory,
  createEntry,
  deleteAccount,
  deleteCategory,
  loadFinanceOverview,
  loadFinanceRecords,
  replaceFinanceRecords,
  updateEntry,
} from "@/lib/deviceStore";
import { parseFinanceBackup, serializeFinanceBackup } from "@/lib/financeBackup";

const DATABASE_NAME = "ledgerly-device-data";

function resetDatabase(): Promise<void> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.deleteDatabase(DATABASE_NAME);
    request.onsuccess = () => resolve();
    request.onerror = () => reject(request.error);
    request.onblocked = () => reject(new Error("Test database reset was blocked."));
  });
}

describe("local finance database", () => {
  beforeEach(async () => resetDatabase());

  it("keeps records when a new database connection reloads them", async () => {
    await createAccount({ name: "Daily", institution: "Example Bank", lastFour: "4821", openingBalance: "1000.00" });
    await createCategory({ name: "Food", type: "expense", color: "#F4B942" });
    let records = await loadFinanceRecords();
    const account = records.accounts[0];
    const category = records.categories[0];
    await createEntry({ accountId: account.id, categoryId: category.id, entryType: "cash", flow: "out", amount: "25.50", entryDate: "2026-11-20", description: "Lunch", remarks: null });

    // Each store operation closes its IDB connection; loading again simulates closing/reopening the PWA.
    const reopened = await loadFinanceOverview();
    expect(reopened.accounts[0]).toMatchObject({ id: account.id, name: "Daily", openingBalance: "1000.00" });
    expect(reopened.entries).toHaveLength(1);
    expect(reopened.entries[0]).toMatchObject({ accountId: account.id, amount: "25.50", description: "Lunch" });

    await updateEntry({ id: reopened.entries[0].id, data: { accountId: account.id, categoryId: category.id, entryType: "statement", flow: "in", amount: "50.00", entryDate: "2026-11-21", description: "Refund", remarks: "updated" } });
    records = await loadFinanceRecords();
    expect(records.entries[0]).toMatchObject({ flow: "in", amount: "50.00", description: "Refund" });
  });

  it("restores a validated backup with original IDs and leaves exact records in IndexedDB", async () => {
    await createAccount({ name: "Primary", institution: "Example Bank", lastFour: null, openingBalance: "500" });
    const initial = await loadFinanceRecords();
    await createEntry({ accountId: initial.accounts[0].id, categoryId: null, entryType: "cash", flow: "in", amount: "75", entryDate: "2026-11-20", description: "Gift", remarks: null });
    const backupText = serializeFinanceBackup(await loadFinanceRecords());
    const restoredRecords = parseFinanceBackup(backupText);

    await createAccount({ name: "Temporary", institution: "Local", lastFour: null, openingBalance: "0" });
    await replaceFinanceRecords(restoredRecords);
    expect(await loadFinanceRecords()).toEqual(restoredRecords);
  });

  it("deletes a category without deleting its historical entry and cascades an explicitly deleted account", async () => {
    await createAccount({ name: "Daily", institution: "Example Bank", lastFour: null, openingBalance: "0" });
    await createCategory({ name: "Food", type: "expense", color: "#F4B942" });
    const records = await loadFinanceRecords();
    const category = records.categories[0];
    const account = records.accounts[0];
    await createEntry({ accountId: account.id, categoryId: category.id, entryType: "cash", flow: "out", amount: "10", entryDate: "2026-11-20", description: "Coffee", remarks: null });

    await deleteCategory(category.id);
    let afterCategoryDelete = await loadFinanceRecords();
    expect(afterCategoryDelete.entries).toHaveLength(1);
    expect(afterCategoryDelete.entries[0].categoryId).toBeNull();

    await deleteAccount(account.id);
    afterCategoryDelete = await loadFinanceRecords();
    expect(afterCategoryDelete.accounts).toHaveLength(0);
    expect(afterCategoryDelete.entries).toHaveLength(0);
  });
});
