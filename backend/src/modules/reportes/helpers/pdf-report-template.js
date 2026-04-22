const fs = require("fs");
const path = require("path");

const DEFAULT_BRAND = "FINCA LA MAGDALENA";
const DEFAULT_FOOTER = "Documento generado automáticamente por el Sistema de Gestión Agronómica.";
const HEADER_LINE_COLOR = "#111827";
const TABLE_HEADER_BG = "#d9d9d9";
const RULE_LINE_WIDTH = 0.8;
const TABLE_LINE_WIDTH = 0.8;

function resolveLogoPath() {
  const logoPath = path.join(__dirname, "../../../assets/Logo-FM.png");
  return fs.existsSync(logoPath) ? logoPath : null;
}

function getPageMetrics(doc) {
  const margin = doc.page.margins.left;
  const right = doc.page.width - doc.page.margins.right;
  const bottom = doc.page.height - doc.page.margins.bottom;

  return {
    margin,
    right,
    bottom,
    contentWidth: right - margin,
    footerY: doc.page.height - doc.page.margins.bottom - 25,
  };
}

function drawRule(doc, y) {
  const { margin, right } = getPageMetrics(doc);
  doc.save();
  // Ajuste global de separadores horizontales.
  // Si en el futuro quieres más grosor o más ligereza, cambia RULE_LINE_WIDTH.
  doc.strokeColor(HEADER_LINE_COLOR).lineWidth(RULE_LINE_WIDTH);
  doc.moveTo(margin, y).lineTo(right, y).stroke();
  doc.restore();
}

function drawFooter(doc, footerText = DEFAULT_FOOTER) {
  const { margin, right, footerY, contentWidth } = getPageMetrics(doc);

  doc.save();
  // El footer comparte el mismo grosor de línea del sistema.
  // Modifica RULE_LINE_WIDTH si quieres afectar todos los reportes.
  doc.strokeColor(HEADER_LINE_COLOR).lineWidth(RULE_LINE_WIDTH);
  doc.moveTo(margin, footerY).lineTo(right, footerY).stroke();
  doc.restore();

  doc
    .font("Helvetica")
    .fontSize(8)
    .fillColor("#000")
    .text(footerText, margin, footerY + 8, { width: contentWidth, align: "left" });
}

function setupReportPage(doc, options = {}) {
  const {
    brand = DEFAULT_BRAND,
    title,
    subtitle = null,
    footerText = DEFAULT_FOOTER,
    logoWidth = 30,
  } = options;

  const render = () => {
    const { margin, contentWidth } = getPageMetrics(doc);
    const topY = 20;
    const logoPath = resolveLogoPath();

    if (logoPath) {
      doc.image(logoPath, margin, topY, { width: logoWidth });
    }

    doc
      .font("Helvetica")
      .fontSize(12)
      .fillColor("#6b7280")
      .text(brand, margin, topY + 22, { width: contentWidth, align: "center" });

    doc
      .font("Helvetica-Bold")
      .fontSize(15)
      .fillColor("#000")
      .text(title || "", margin, topY + 55, {
        width: contentWidth,
        align: "center",
      });

    let lineY = topY + 80;

    if (subtitle) {
      doc
        .font("Helvetica")
        .fontSize(9)
        .fillColor("#374151")
        .text(subtitle, margin, topY + 75, { width: contentWidth, align: "center" });
      lineY = topY + 95;
    }

    drawRule(doc, lineY);
    drawFooter(doc, footerText);
    doc.y = lineY + 20;
  };

  render();
  doc.on("pageAdded", render);

  return {
    getPageMetrics: () => getPageMetrics(doc),
    drawRule: (y) => drawRule(doc, y),
    drawFooter: () => drawFooter(doc, footerText),
  };
}

function ensureSpace(doc, needed, onNewPage) {
  const { bottom } = getPageMetrics(doc);
  if (doc.y + needed <= bottom - 8) return;
  doc.addPage();
  if (typeof onNewPage === "function") onNewPage();
}

function drawMetaGrid(doc, rows = [], options = {}) {
  const { margin, contentWidth } = getPageMetrics(doc);
  // Esta función controla la ficha superior de metadatos.
  // Ajusta gapCols, labelWidth, rowHeight o fontSize para compactar o expandir.
  const gapCols = options.gapCols ?? 20;
  const leftWidth = options.leftWidth ?? Math.floor((contentWidth - gapCols) * 0.58);
  const rightWidth = contentWidth - gapCols - leftWidth;
  const labelWidth = options.labelWidth ?? 82;
  const rowHeight = options.rowHeight ?? 16;
  const fontSize = options.fontSize ?? 9;
  const leftX = margin;
  const rightX = margin + leftWidth + gapCols;

  for (const row of rows) {
    ensureSpace(doc, rowHeight + 6);
    const y = doc.y;

    const drawPair = (x, colWidth, pair, yRow) => {
      if (!pair) return;

      doc
        .font("Helvetica-Bold")
        .fontSize(fontSize)
        .fillColor("#000")
        .text(pair.label, x, yRow, { width: labelWidth, lineBreak: false });

      const valueWidth = colWidth - labelWidth;
      doc.font("Helvetica").fontSize(fontSize).fillColor("#000");
      if (doc.widthOfString(String(pair.value || "-")) > valueWidth) {
        doc.fontSize(Math.max(9, fontSize - 1));
      }
      doc.text(pair.value || "-", x + labelWidth, yRow, {
        width: valueWidth,
        lineBreak: false,
      });
    };

    drawPair(leftX, leftWidth, row.left, y);
    drawPair(rightX, rightWidth, row.right, y);
    doc.y = y + rowHeight;
  }
}

function drawLabeledRows(doc, title, rows = [], options = {}) {
  const { margin, contentWidth } = getPageMetrics(doc);
  // Esta función controla bloques tipo "Trabajador".
  // Para igualar el ritmo visual con la ficha superior, usa rowHeight y fontSize parecidos.
  const labelWidth = options.labelWidth ?? 112;
  const rowHeight = options.rowHeight ?? 16;
  const fontSize = options.fontSize ?? 9;

  ensureSpace(doc, 28 + rows.length * rowHeight);
  doc.font("Helvetica-Bold").fontSize(11).fillColor("#000").text(title, margin, doc.y);
  doc.y += 10;

  for (const row of rows) {
    ensureSpace(doc, rowHeight + 4);
    const y = doc.y;
    doc
      .font("Helvetica-Bold")
      .fontSize(fontSize)
      .text(row.label, margin, y, { width: labelWidth, lineBreak: false });
    doc
      .font("Helvetica")
      .fontSize(fontSize)
      .text(row.value || "-", margin + labelWidth, y, {
        width: contentWidth - labelWidth,
        lineBreak: false,
      });
    doc.y = y + rowHeight;
  }
}

function drawSummaryBlock(doc, title, rows = [], options = {}) {
  const { margin } = getPageMetrics(doc);
  // Bloques de resumen para reportes generales.
  // Cambia rowHeight/fontSize si quieres un resumen más denso o más aireado.
  const labelWidth = options.labelWidth ?? 170;
  const rowHeight = options.rowHeight ?? 14;
  const fontSize = options.fontSize ?? 9;

  ensureSpace(doc, 24 + rows.length * rowHeight);
  doc.font("Helvetica-Bold").fontSize(11).fillColor("#000").text(title, margin, doc.y);
  doc.y += 10;

  for (const row of rows) {
    ensureSpace(doc, rowHeight + 4);
    const y = doc.y;
    doc
      .font("Helvetica-Bold")
      .fontSize(fontSize)
      .text(row.label, margin, y, { width: labelWidth, lineBreak: false });
    doc.font("Helvetica").fontSize(fontSize).text(row.value || "-", margin + labelWidth, y, {
      lineBreak: false,
    });
    doc.y = y + rowHeight;
  }
}

function drawTable(doc, { title = null, columns = [], rows = [], fontSize = 9, headerBg = TABLE_HEADER_BG }) {
  const { margin, contentWidth } = getPageMetrics(doc);
  // Tabla documental estándar.
  // Para futuras variaciones:
  // - headerBg cambia el gris del encabezado
  // - fontSize controla texto de cabecera y filas
  // - TABLE_LINE_WIDTH controla el grosor de bordes y divisiones
  const rowPadX = 4;
  const rowPadY = 3;
  const minRowH = 18;
  const tableX = margin;
  const tableW = contentWidth;
  const colXs = [tableX];

  for (const column of columns) {
    colXs.push(colXs[colXs.length - 1] + column.width);
  }

  if (title) {
    ensureSpace(doc, 26);
    doc.font("Helvetica-Bold").fontSize(11).fillColor("#000").text(title, margin, doc.y);
    doc.y += 10;
  }

  const drawHeader = () => {
    ensureSpace(doc, minRowH + 8);
    const y = doc.y;

    doc.save();
    doc.rect(tableX, y, tableW, minRowH).fill(headerBg);
    doc.restore();

    doc.rect(tableX, y, tableW, minRowH).strokeColor("#000").lineWidth(TABLE_LINE_WIDTH).stroke();
    for (let i = 1; i < colXs.length - 1; i += 1) {
      doc.moveTo(colXs[i], y).lineTo(colXs[i], y + minRowH).stroke();
    }

    doc.font("Helvetica-Bold").fontSize(fontSize).fillColor("#000");
    columns.forEach((column, index) => {
      doc.text(String(column.label), colXs[index] + rowPadX, y + rowPadY, {
        width: column.width - rowPadX * 2,
        align: column.align || "left",
        lineBreak: false,
      });
    });

    doc.y = y + minRowH;
  };

  const calcRowHeight = (row) => {
    doc.font("Helvetica").fontSize(fontSize);
    let maxH = minRowH;

    columns.forEach((column) => {
      const value = row[column.key] === null || row[column.key] === undefined || row[column.key] === ""
        ? "-"
        : String(row[column.key]);
      const h = doc.heightOfString(value, {
        width: column.width - rowPadX * 2,
        align: column.align || "left",
      });
      maxH = Math.max(maxH, h + rowPadY * 2);
    });

    return maxH;
  };

  const drawRow = (row) => {
    const y = doc.y;
    const rowH = calcRowHeight(row);
    ensureSpace(doc, rowH + 8, drawHeader);

    doc.rect(tableX, y, tableW, rowH).strokeColor("#000").lineWidth(TABLE_LINE_WIDTH).stroke();
    for (let i = 1; i < colXs.length - 1; i += 1) {
      doc.moveTo(colXs[i], y).lineTo(colXs[i], y + rowH).stroke();
    }

    doc.font("Helvetica").fontSize(fontSize).fillColor("#000");
    columns.forEach((column, index) => {
      const value = row[column.key] === null || row[column.key] === undefined || row[column.key] === ""
        ? "-"
        : String(row[column.key]);
      doc.text(value, colXs[index] + rowPadX, y + rowPadY, {
        width: column.width - rowPadX * 2,
        align: column.align || "left",
      });
    });

    doc.y = y + rowH;
  };

  drawHeader();

  if (!rows.length) {
    drawRow(Object.fromEntries(columns.map((column) => [column.key, "—"])));
  } else {
    rows.forEach(drawRow);
  }
}

function money(value) {
  return Number(value || 0).toLocaleString("en-US", {
    style: "currency",
    currency: "USD",
  });
}

module.exports = {
  DEFAULT_BRAND,
  DEFAULT_FOOTER,
  TABLE_HEADER_BG,
  getPageMetrics,
  drawRule,
  drawFooter,
  setupReportPage,
  ensureSpace,
  drawMetaGrid,
  drawLabeledRows,
  drawSummaryBlock,
  drawTable,
  money,
};
