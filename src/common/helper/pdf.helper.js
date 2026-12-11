import { createRequire } from "module";

// pdfmake is a CommonJS package. It draws the PDF itself, so no browser is needed.
const require = createRequire(import.meta.url);
const PdfPrinter = require("pdfmake/src/printer");
const vfs = require("pdfmake/build/vfs_fonts.js"); // Roboto, base64 encoded

const font = (name) => Buffer.from(vfs[name], "base64");

const printer = new PdfPrinter({
  Roboto: {
    normal: font("Roboto-Regular.ttf"),
    bold: font("Roboto-Medium.ttf"),
    italics: font("Roboto-Italic.ttf"),
    bolditalics: font("Roboto-MediumItalic.ttf"),
  },
});

// Same colours as the old HTML reports.
export const COLORS = {
  green: "#38a169",
  greenBg: "#f0fff4",
  red: "#c51a1a",
  redBg: "#fff5f5",
  amount: "#268132",
  link: "#3498db",
};

// A status "badge": coloured bold text on a light tinted cell.
export const badge = (text, ok) => ({
  text: String(text),
  bold: true,
  alignment: "center",
  color: ok ? COLORS.green : COLORS.red,
  fillColor: ok ? COLORS.greenBg : COLORS.redBg,
});

export const formatDate = (value) => {
  if (!value) return "N/A";
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return "N/A";
  return d.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
};

const generatedAt = () =>
  new Date().toLocaleString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });

/**
 * Builds a table report and resolves with the PDF as a Buffer.
 *
 * columns: [{ header, width?, key? }]  width is a number (pt), "*" or "auto"
 * rows:    arrays of cells, one cell per column. A cell is a string or a pdfmake
 *          cell object such as { text, color, bold }.
 * footerLines: strings shown under the table.
 */
export const buildTablePdf = ({
  title,
  subtitle,
  columns,
  rows,
  footerLines = [],
  headerColor = "#4299e1",
  centerTitle = false,
}) =>
  new Promise((resolve, reject) => {
    try {
      const docDefinition = {
        pageSize: "A3",
        pageOrientation: "landscape",
        pageMargins: [24, 28, 24, 36],
        defaultStyle: { font: "Roboto", fontSize: 10, color: "#2d3748" },
        content: [
          centerTitle
            ? [
                { text: title, fontSize: 22, bold: true, color: "#2c3e50", alignment: "center" },
                { text: `Generated on: ${generatedAt()}`, alignment: "right", fontSize: 9, color: "#7f8c8d", margin: [0, 8, 0, 0] },
              ]
            : {
                columns: [
                  [
                    { text: title, fontSize: 18, bold: true, color: "#1a365d" },
                    subtitle ? { text: subtitle, fontSize: 10, color: "#718096", margin: [0, 2, 0, 0] } : "",
                  ],
                  { text: `Generated: ${generatedAt()}`, alignment: "right", fontSize: 9, color: "#718096" },
                ],
              },
          // line under the heading
          {
            canvas: [{ type: "line", x1: 0, y1: 0, x2: 1138, y2: 0, lineWidth: centerTitle ? 2 : 1, lineColor: centerTitle ? headerColor : "#e2e8f0" }],
            margin: [0, 6, 0, 12],
          },
          {
            table: {
              headerRows: 1, // repeated at the top of every page
              widths: columns.map((c) => c.width ?? "*"),
              body: [
                columns.map((c) => ({
                  text: c.header,
                  bold: true,
                  color: "#ffffff",
                  fillColor: headerColor,
                })),
                ...rows.map((row) =>
                  row.map((cell) => (typeof cell === "object" && cell !== null ? cell : { text: String(cell ?? "") })),
                ),
              ],
            },
            layout: {
              hLineWidth: () => 0.5,
              vLineWidth: () => 0,
              hLineColor: () => "#e2e8f0",
              paddingTop: () => 5,
              paddingBottom: () => 5,
              fillColor: (rowIndex) => (rowIndex > 0 && rowIndex % 2 === 0 ? "#f8fafc" : null),
            },
          },
          ...footerLines.map((text, i) => ({
            text,
            fontSize: 9,
            color: "#718096",
            margin: [0, i === 0 ? 12 : 2, 0, 0],
          })),
        ],
        footer: (currentPage, pageCount) => ({
          text: `Page ${currentPage} of ${pageCount}`,
          alignment: "center",
          fontSize: 8,
          color: "#a0aec0",
        }),
      };

      const doc = printer.createPdfKitDocument(docDefinition);
      const chunks = [];
      doc.on("data", (chunk) => chunks.push(chunk));
      doc.on("end", () => resolve(Buffer.concat(chunks)));
      doc.on("error", reject);
      doc.end();
    } catch (error) {
      reject(error);
    }
  });
