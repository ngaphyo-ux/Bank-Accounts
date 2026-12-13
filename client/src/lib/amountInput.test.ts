import { describe, expect, it } from "vitest";
import { formattedAmountCursor, formatGroupedAmount, normalizeAmountInput } from "@/lib/amountInput";

describe("formatGroupedAmount", () => {
  it("groups each three digits without altering decimals", () => {
    expect(formatGroupedAmount("1234567.89")).toBe("1,234,567.89");
    expect(formatGroupedAmount("1000")).toBe("1,000");
    expect(formatGroupedAmount("12.5")).toBe("12.5");
    expect(formatGroupedAmount("0001")).toBe("1");
  });

  it("preserves a trailing decimal and limits fractional precision to cents", () => {
    expect(formatGroupedAmount("1234.")).toBe("1,234.");
    expect(formatGroupedAmount("1234.567")).toBe("1,234.56");
  });

  it("keeps the insertion point stable when a separator is added before the caret", () => {
    expect(formattedAmountCursor("1234", 4)).toBe(5);
    expect(formattedAmountCursor("12345.67", 3)).toBe(4);
  });
});

describe("normalizeAmountInput", () => {
  it("removes presentation separators before saving a numeric value", () => {
    expect(normalizeAmountInput("1,234,567.89")).toBe("1234567.89");
  });
});
