import { describe, expect, it } from "vitest";
import type { Entry } from "@/lib/deviceStore";
import { createActivityCsv, EMPTY_ACTIVITY_FILTERS, filterActivityEntries } from "@/lib/activityStatement";

const entries: Entry[] = [
  {
    id: 1, accountId: 7, accountName: "Daily", categoryId: 2, categoryName: "Salary", categoryColor: "#00aa88",
    entryType: "statement", flow: "in", amount: "1200.00", entryDate: "2026-05-01", description: "Monthly salary", remarks: null,
  },
  {
    id: 2, accountId: 7, accountName: "Daily", categoryId: null, categoryName: null, categoryColor: null,
    entryType: "cash", flow: "out", amount: "25.50", entryDate: "2026-05-31", description: '=IMPORTXML("bad")', remarks: "Lunch, with team",
  },
  {
    id: 3, accountId: 8, accountName: "Savings", categoryId: 3, categoryName: "Bills", categoryColor: "#ee6677",
    entryType: "cash", flow: "out", amount: "40.00", entryDate: "2026-06-01", description: "Electricity", remarks: null,
  },
];

describe("filterActivityEntries", () => {
  it("applies account, category, direction, and inclusive calendar date filters together", () => {
    const filtered = filterActivityEntries(entries, {
      ...EMPTY_ACTIVITY_FILTERS,
      accountId: "7",
      categoryId: "2",
      direction: "in",
      fromDate: "2026-05-01",
      toDate: "2026-05-01",
    });
    expect(filtered.map(entry => entry.id)).toEqual([1]);
  });

  it("supports uncategorized activity and returns no rows for a reversed date range", () => {
    expect(filterActivityEntries(entries, { ...EMPTY_ACTIVITY_FILTERS, categoryId: "uncategorized" }).map(entry => entry.id)).toEqual([2]);
    expect(filterActivityEntries(entries, { ...EMPTY_ACTIVITY_FILTERS, fromDate: "2026-06-02", toDate: "2026-06-01" })).toEqual([]);
  });
});

describe("createActivityCsv", () => {
  it("includes record metadata and safely quotes user-entered CSV values", () => {
    const csv = createActivityCsv(entries.slice(1, 2));
    expect(csv).toContain("\uFEFF\"Date\",\"Description\",\"Account\",\"Category\",\"Record type\",\"Direction\",\"Amount\",\"Remarks\"");
    expect(csv).toContain(`"'=IMPORTXML(""bad"")"`);
    expect(csv).toContain("\"Lunch, with team\"");
    expect(csv).toContain("\"Cash movement\",\"Cash out\",\"25.50\"");
  });
});
