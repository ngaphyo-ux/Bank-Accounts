// Builds a downloadable PDF of the activity statement without any third-party library.
//
// Each page is drawn on a canvas using the device's own fonts (so Burmese and other scripts
// render correctly), then embedded as a JPEG image inside a minimal PDF file. The result is a
// normal PDF that can be saved, shared, printed or emailed. Text inside it is part of the page
// image, so it is not selectable or searchable.

export type StatementPdfRow = {
  date: string;
  description: string;
  account: string;
  category: string;
  recordType: string;
  direction: string;
  flow: "in" | "out";
  amount: string;
  remarks: string;
};

export type StatementPdfData = {
  title: string;
  disclaimer: string;
  generatedAt: string;
  filterSummary: string;
  summary: { records: string; cashIn: string; cashOut: string; net: string; netNegative: boolean };
  rows: StatementPdfRow[];
  footerNote: string;
};

export type PdfJpegPage = { data: Uint8Array; width: number; height: number };

// A4 landscape in PDF points.
const PAGE_W = 842;
const PAGE_H = 595;
const MARGIN = 36;
const CONTENT_W = PAGE_W - MARGIN * 2;
const SCALE = 2; // canvas pixels per point, for sharp text
const FOOTER_Y = PAGE_H - 22;
const BODY_LIMIT = PAGE_H - 40;
const LINE_H = 12;
const ROW_PAD = 5;
const CELL_PAD = 5;
const HEADER_H = 22;
const MAX_CELL_LINES = 25;

const FONT_STACK =
  '-apple-system, "SF Pro Text", "Segoe UI", Roboto, Arial, "Myanmar Sangam MN", "Myanmar Text", "Noto Sans Myanmar", sans-serif';

const INK = "#20302b";
const GREEN = "#174c3d";
const MUTED = "#65736e";
const RED = "#a63c4b";
const IN_GREEN = "#14734f";
const BORDER = "#dce5e0";
const BOX_BG = "#f8faf7";
const FILTER_BG = "#f5f8f4";
const HEAD_BG = "#f3f6f2";
const HEAD_INK = "#43554e";
const ROW_LINE = "#e2e8e0";

type Ctx = CanvasRenderingContext2D;
type Column = { label: string; width: number; align: "left" | "right"; value: (row: StatementPdfRow) => string };

const COLUMNS: Column[] = [
  { label: "Date", width: 68, align: "left", value: row => row.date },
  { label: "Description", width: 144, align: "left", value: row => row.description },
  { label: "Account", width: 100, align: "left", value: row => row.account },
  { label: "Category", width: 85, align: "left", value: row => row.category },
  { label: "Record type", width: 78, align: "left", value: row => row.recordType },
  { label: "Direction", width: 58, align: "left", value: row => row.direction },
  { label: "Amount", width: 112, align: "right", value: row => row.amount },
  { label: "Remarks", width: 125, align: "left", value: row => row.remarks },
];

type LaidOutRow = { row: StatementPdfRow; cells: string[][]; height: number };

type GraphemeSegmenter = { segment(text: string): Iterable<{ segment: string }> };
type SegmenterConstructor = new (locale?: string, options?: { granularity: "grapheme" }) => GraphemeSegmenter;

function setFont(ctx: Ctx, size: number, bold = false) {
  ctx.font = `${bold ? "700" : "400"} ${size}px ${FONT_STACK}`;
}

function splitGraphemes(text: string): string[] {
  const Segmenter = (Intl as unknown as { Segmenter?: SegmenterConstructor }).Segmenter;
  if (Segmenter) return Array.from(new Segmenter(undefined, { granularity: "grapheme" }).segment(text), part => part.segment);
  return Array.from(text);
}

// Wraps text to a pixel width. Words are kept whole when they fit; text without spaces
// (for example Burmese) or very long words are broken between characters instead.
function wrapText(ctx: Ctx, text: string, maxWidth: number): string[] {
  const clean = String(text ?? "").replace(/\s+/g, " ").trim();
  if (!clean) return [""];
  const lines: string[] = [];
  let line = "";
  for (const word of clean.split(" ")) {
    const candidate = line ? `${line} ${word}` : word;
    if (ctx.measureText(candidate).width <= maxWidth) {
      line = candidate;
      continue;
    }
    if (line) {
      lines.push(line);
      line = "";
    }
    if (ctx.measureText(word).width <= maxWidth) {
      line = word;
      continue;
    }
    let chunk = "";
    for (const grapheme of splitGraphemes(word)) {
      if (chunk && ctx.measureText(chunk + grapheme).width > maxWidth) {
        lines.push(chunk);
        chunk = grapheme;
      } else {
        chunk += grapheme;
      }
    }
    line = chunk;
  }
  if (line) lines.push(line);
  if (lines.length > MAX_CELL_LINES) {
    const kept = lines.slice(0, MAX_CELL_LINES);
    kept[MAX_CELL_LINES - 1] = `${kept[MAX_CELL_LINES - 1].replace(/.$/, "")}…`;
    return kept;
  }
  return lines;
}

function roundedRect(ctx: Ctx, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function measureHeader(ctx: Ctx, data: StatementPdfData) {
  setFont(ctx, 10);
  const filterLines = wrapText(ctx, data.filterSummary, CONTENT_W - 24);
  const filterBoxTop = MARGIN + 62;
  const filterBoxHeight = filterLines.length * 14 + 14;
  const summaryTop = filterBoxTop + filterBoxHeight + 14;
  const tableTop = summaryTop + 56 + 18;
  return { filterLines, filterBoxTop, filterBoxHeight, summaryTop, tableTop };
}

function layoutRows(ctx: Ctx, data: StatementPdfData, firstTableTop: number): LaidOutRow[][] {
  setFont(ctx, 9);
  const pages: LaidOutRow[][] = [[]];
  let y = firstTableTop + HEADER_H;
  for (const row of data.rows) {
    const cells = COLUMNS.map(column => wrapText(ctx, column.value(row), column.width - CELL_PAD * 2));
    const height = Math.max(...cells.map(lines => lines.length)) * LINE_H + ROW_PAD * 2;
    const current = pages[pages.length - 1];
    if (y + height > BODY_LIMIT && current.length > 0) {
      pages.push([]);
      y = MARGIN + HEADER_H;
    }
    pages[pages.length - 1].push({ row, cells, height });
    y += height;
  }
  return pages;
}

function drawFirstPageHeader(ctx: Ctx, data: StatementPdfData, header: ReturnType<typeof measureHeader>) {
  ctx.textAlign = "left";
  ctx.fillStyle = MUTED;
  setFont(ctx, 8.5, true);
  ctx.fillText(data.disclaimer.toUpperCase(), MARGIN, MARGIN + 9);
  ctx.fillStyle = GREEN;
  setFont(ctx, 22, true);
  ctx.fillText(data.title, MARGIN, MARGIN + 34);
  ctx.fillStyle = MUTED;
  setFont(ctx, 10);
  ctx.fillText(data.generatedAt, MARGIN, MARGIN + 52);

  roundedRect(ctx, MARGIN, header.filterBoxTop, CONTENT_W, header.filterBoxHeight, 6);
  ctx.fillStyle = FILTER_BG;
  ctx.fill();
  ctx.strokeStyle = BORDER;
  ctx.lineWidth = 0.7;
  ctx.stroke();
  ctx.fillStyle = INK;
  setFont(ctx, 10);
  header.filterLines.forEach((line, index) => ctx.fillText(line, MARGIN + 12, header.filterBoxTop + 17 + index * 14));

  const gap = 12;
  const boxW = (CONTENT_W - gap * 3) / 4;
  const items: Array<[string, string, boolean]> = [
    ["Records", data.summary.records, false],
    ["Cash in", data.summary.cashIn, false],
    ["Cash out", data.summary.cashOut, false],
    ["Net movement", data.summary.net, data.summary.netNegative],
  ];
  items.forEach(([label, value, negative], index) => {
    const x = MARGIN + index * (boxW + gap);
    roundedRect(ctx, x, header.summaryTop, boxW, 56, 6);
    ctx.fillStyle = BOX_BG;
    ctx.fill();
    ctx.strokeStyle = BORDER;
    ctx.stroke();
    ctx.fillStyle = MUTED;
    setFont(ctx, 9);
    ctx.fillText(label, x + 12, header.summaryTop + 19);
    ctx.fillStyle = negative ? RED : GREEN;
    setFont(ctx, 15, true);
    ctx.fillText(value, x + 12, header.summaryTop + 42);
  });
}

function drawTableHeader(ctx: Ctx, y: number) {
  ctx.fillStyle = HEAD_BG;
  ctx.fillRect(MARGIN, y, CONTENT_W, HEADER_H);
  ctx.fillStyle = HEAD_INK;
  setFont(ctx, 8.5, true);
  let x = MARGIN;
  for (const column of COLUMNS) {
    if (column.align === "right") {
      ctx.textAlign = "right";
      ctx.fillText(column.label, x + column.width - CELL_PAD, y + 14);
    } else {
      ctx.textAlign = "left";
      ctx.fillText(column.label, x + CELL_PAD, y + 14);
    }
    x += column.width;
  }
  ctx.textAlign = "left";
  ctx.strokeStyle = BORDER;
  ctx.lineWidth = 0.8;
  ctx.beginPath();
  ctx.moveTo(MARGIN, y + HEADER_H);
  ctx.lineTo(MARGIN + CONTENT_W, y + HEADER_H);
  ctx.stroke();
}

function drawRow(ctx: Ctx, laid: LaidOutRow, y: number) {
  let x = MARGIN;
  COLUMNS.forEach((column, columnIndex) => {
    const isAmount = column.align === "right";
    const isFlow = isAmount || column.label === "Direction";
    ctx.fillStyle = isFlow ? (laid.row.flow === "in" ? IN_GREEN : RED) : INK;
    setFont(ctx, 9, isAmount);
    ctx.textAlign = isAmount ? "right" : "left";
    const textX = isAmount ? x + column.width - CELL_PAD : x + CELL_PAD;
    laid.cells[columnIndex].forEach((line, lineIndex) => ctx.fillText(line, textX, y + ROW_PAD + 9 + lineIndex * LINE_H));
    x += column.width;
  });
  ctx.textAlign = "left";
  ctx.strokeStyle = ROW_LINE;
  ctx.lineWidth = 0.6;
  ctx.beginPath();
  ctx.moveTo(MARGIN, y + laid.height);
  ctx.lineTo(MARGIN + CONTENT_W, y + laid.height);
  ctx.stroke();
}

function drawFooter(ctx: Ctx, note: string, pageNumber: number, pageCount: number) {
  ctx.fillStyle = MUTED;
  setFont(ctx, 8);
  ctx.textAlign = "left";
  ctx.fillText(note, MARGIN, FOOTER_Y);
  ctx.textAlign = "right";
  ctx.fillText(`Page ${pageNumber} of ${pageCount}`, PAGE_W - MARGIN, FOOTER_Y);
  ctx.textAlign = "left";
}

// Assembles a minimal, valid PDF from full-page JPEG images (one per page).
export function buildPdfFromJpegs(pages: PdfJpegPage[], pageWidth: number, pageHeight: number): Blob {
  const encoder = new TextEncoder();
  const chunks: Uint8Array[] = [];
  const offsets: number[] = [];
  let offset = 0;
  const push = (part: string | Uint8Array) => {
    const bytes = typeof part === "string" ? encoder.encode(part) : part;
    chunks.push(bytes);
    offset += bytes.length;
  };
  const beginObject = (id: number) => {
    offsets[id] = offset;
    push(`${id} 0 obj\n`);
  };

  push("%PDF-1.4\n");
  push(new Uint8Array([0x25, 0xe2, 0xe3, 0xcf, 0xd3, 0x0a]));
  beginObject(1);
  push("<< /Type /Catalog /Pages 2 0 R >>\nendobj\n");
  beginObject(2);
  push(`<< /Type /Pages /Kids [${pages.map((_, index) => `${3 + index * 3} 0 R`).join(" ")}] /Count ${pages.length} >>\nendobj\n`);

  pages.forEach((page, index) => {
    const pageId = 3 + index * 3;
    const contentId = pageId + 1;
    const imageId = pageId + 2;
    beginObject(pageId);
    push(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pageWidth} ${pageHeight}] ` +
        `/Resources << /XObject << /Im0 ${imageId} 0 R >> >> /Contents ${contentId} 0 R >>\nendobj\n`,
    );
    const content = `q ${pageWidth} 0 0 ${pageHeight} 0 0 cm /Im0 Do Q`;
    beginObject(contentId);
    push(`<< /Length ${content.length} >>\nstream\n${content}\nendstream\nendobj\n`);
    beginObject(imageId);
    push(
      `<< /Type /XObject /Subtype /Image /Width ${page.width} /Height ${page.height} ` +
        `/ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${page.data.length} >>\nstream\n`,
    );
    push(page.data);
    push("\nendstream\nendobj\n");
  });

  const objectCount = 2 + pages.length * 3;
  const xrefOffset = offset;
  push(`xref\n0 ${objectCount + 1}\n`);
  push("0000000000 65535 f \n");
  for (let id = 1; id <= objectCount; id += 1) push(`${String(offsets[id]).padStart(10, "0")} 00000 n \n`);
  push(`trailer\n<< /Size ${objectCount + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`);
  return new Blob(chunks as unknown as BlobPart[], { type: "application/pdf" });
}

function defaultCreateCanvas(): HTMLCanvasElement {
  return document.createElement("canvas");
}

export async function createStatementPdf(
  data: StatementPdfData,
  createCanvas: () => HTMLCanvasElement = defaultCreateCanvas,
): Promise<Blob> {
  const canvas = createCanvas();
  canvas.width = PAGE_W * SCALE;
  canvas.height = PAGE_H * SCALE;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Canvas is not available in this browser.");

  const header = measureHeader(ctx, data);
  const pages = layoutRows(ctx, data, header.tableTop);

  const rendered: PdfJpegPage[] = [];
  for (let pageIndex = 0; pageIndex < pages.length; pageIndex += 1) {
    ctx.setTransform(SCALE, 0, 0, SCALE, 0, 0);
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, PAGE_W, PAGE_H);
    ctx.textBaseline = "alphabetic";

    let y = MARGIN;
    if (pageIndex === 0) {
      drawFirstPageHeader(ctx, data, header);
      y = header.tableTop;
    }
    drawTableHeader(ctx, y);
    y += HEADER_H;
    if (pages[pageIndex].length === 0) {
      ctx.fillStyle = MUTED;
      setFont(ctx, 10);
      ctx.fillText("No records match these filters.", MARGIN + CELL_PAD, y + 20);
    }
    for (const laid of pages[pageIndex]) {
      drawRow(ctx, laid, y);
      y += laid.height;
    }
    drawFooter(ctx, data.footerNote, pageIndex + 1, pages.length);

    const blob = await new Promise<Blob>((resolve, reject) =>
      canvas.toBlob(result => (result ? resolve(result) : reject(new Error("Could not render the PDF page."))), "image/jpeg", 0.92),
    );
    rendered.push({ data: new Uint8Array(await blob.arrayBuffer()), width: canvas.width, height: canvas.height });
  }
  return buildPdfFromJpegs(rendered, PAGE_W, PAGE_H);
}
