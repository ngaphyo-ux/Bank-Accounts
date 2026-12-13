export function formatGroupedAmount(value: string | number): string {
  const sanitized = String(value ?? "").replace(/,/g, "").replace(/[^\d.]/g, "");
  if (!sanitized) return "";
  const decimalIndex = sanitized.indexOf(".");
  const rawIntegerPart = decimalIndex < 0 ? sanitized : sanitized.slice(0, decimalIndex);
  const integerPart = rawIntegerPart.replace(/^0+(?=\d)/, "");
  const fractionPart = decimalIndex < 0 ? "" : sanitized.slice(decimalIndex + 1).replace(/\./g, "").slice(0, 2);
  const groupedInteger = integerPart.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return decimalIndex < 0 ? groupedInteger : `${groupedInteger}.${fractionPart}`;
}

export function normalizeAmountInput(value: string): string {
  return value.replace(/,/g, "").trim();
}

export function formattedAmountCursor(value: string, cursor: number): number {
  const charactersBeforeCursor = value.slice(0, cursor).replace(/,/g, "").replace(/[^\d.]/g, "").length;
  if (charactersBeforeCursor === 0) return 0;
  const formatted = formatGroupedAmount(value);
  let charactersSeen = 0;
  for (let index = 0; index < formatted.length; index++) {
    if (/[\d.]/.test(formatted[index])) charactersSeen++;
    if (charactersSeen === charactersBeforeCursor) return index + 1;
  }
  return formatted.length;
}
