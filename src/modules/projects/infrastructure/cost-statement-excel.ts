import ExcelJS from "exceljs";
import { d } from "@/modules/inventory/domain/decimal";
import type { MaterialProduct } from "../application/costing.service";
import type { CostRecord, ProjectRecord } from "../application/ports";
import type { ProjectSummary } from "../domain/rules";
import { COST_CATEGORY_LABEL, isOverhead, PROJECT_STATUS_LABEL, PROJECT_TYPE_LABEL } from "../domain/types";

const HEADER_FILL: ExcelJS.Fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFE0E0E0" } };
const SUBHEADER_FILL: ExcelJS.Fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFF4F4F4" } };
const BOLD: Partial<ExcelJS.Font> = { bold: true, color: { argb: "FF161616" } };
const MUTED: Partial<ExcelJS.Font> = { color: { argb: "FF525252" }, size: 9 };
const TOTAL_BORDER: Partial<ExcelJS.Borders> = { top: { style: "medium", color: { argb: "FF161616" } }, bottom: { style: "thin", color: { argb: "FF161616" } } };
const MONEY_FMT = "#,##0.00";
const QTY_FMT = "#,##0.###";

const num = (v: string | null | undefined): number | null => {
  if (v === null || v === undefined || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};

function styleHeaderRow(row: ExcelJS.Row, colCount: number) {
  for (let c = 1; c <= colCount; c++) {
    const cell = row.getCell(c);
    cell.fill = HEADER_FILL;
    cell.font = BOLD;
  }
}

function styleTotalRow(row: ExcelJS.Row, colCount: number) {
  for (let c = 1; c <= colCount; c++) {
    const cell = row.getCell(c);
    cell.font = BOLD;
    cell.border = TOTAL_BORDER;
  }
}

/**
 * Excel workbook mirror of the "Project cost statement" PDF:
 * - Summary sheet: project metadata, cost totals, and (when showMargin) contract & margin.
 * - Material sheet: issued − returned at stock ledger cost.
 * - Other costs sheet: non-voided labour, transport, and other direct costs.
 * - Overheads sheet (only when showOverheads): store charge, holding, established cost.
 */
export async function renderCostStatementExcel(
  p: ProjectRecord,
  x: { summary: ProjectSummary; material: MaterialProduct[]; costs: CostRecord[] },
  opts: { showMargin: boolean; showOverheads?: boolean; companyName: string; printedBy: string; printedAt: string },
): Promise<Uint8Array> {
  const s = x.summary;
  const oh = opts.showOverheads ?? false;
  const directCosts = x.costs.filter((c) => !c.voidedAt && !isOverhead(c.category));
  const overheadCosts = oh ? x.costs.filter((c) => !c.voidedAt && isOverhead(c.category)) : [];

  const wb = new ExcelJS.Workbook();
  wb.creator = "TechnoCool Inventory";
  wb.created = new Date();

  /* ── Sheet 1: Summary ── */
  const sw = wb.addWorksheet("Summary");
  sw.columns = [{ width: 32 }, { width: 42 }, { width: 20 }];

  const titleRow = sw.addRow([opts.companyName]);
  titleRow.getCell(1).font = { bold: true, size: 14, color: { argb: "FF161616" } };
  sw.mergeCells("A1:C1");

  const subRow = sw.addRow([`Project Cost Statement — ${p.code}`]);
  subRow.getCell(1).font = { bold: true, size: 12, color: { argb: "FF161616" } };
  sw.mergeCells("A2:C2");

  const nameRow = sw.addRow([p.name]);
  nameRow.getCell(1).font = { size: 11, color: { argb: "FF525252" } };
  sw.mergeCells("A3:C3");

  sw.addRow([]);

  const detailsHead = sw.addRow(["Project details", ""]);
  detailsHead.getCell(1).fill = SUBHEADER_FILL;
  detailsHead.getCell(2).fill = SUBHEADER_FILL;
  detailsHead.getCell(1).font = BOLD;
  sw.mergeCells(`A${detailsHead.number}:B${detailsHead.number}`);

  const meta: [string, string | null][] = [
    ["Project code", p.code],
    ["Client", p.clientName],
    ["Site", p.siteAddress],
    ["Type", PROJECT_TYPE_LABEL[p.projectType]],
    ["Status", PROJECT_STATUS_LABEL[p.status]],
    ["Start → expected end", [p.startDate ?? "—", p.expectedEndDate ?? "—"].join(" → ")],
    ["Completed", p.actualEndDate],
    ["Site engineer", p.siteEngineer?.name ?? p.siteEngineerName],
    ["Supplying warehouse", p.defaultWarehouse ? `${p.defaultWarehouse.name} (${p.defaultWarehouse.code})` : null],
  ];
  for (const [k, v] of meta) {
    if (!v) continue;
    const r = sw.addRow([k, v]);
    r.getCell(1).font = { color: { argb: "FF525252" } };
  }

  sw.addRow([]);

  const costHead = sw.addRow(["Cost breakdown", "Amount (BDT)"]);
  styleHeaderRow(costHead, 2);
  costHead.getCell(2).alignment = { horizontal: "right" };

  const addMoneyRow = (label: string, val: string | null, total = false, muted = false) => {
    const r = sw.addRow([label, num(val)]);
    r.getCell(2).numFmt = MONEY_FMT;
    r.getCell(2).alignment = { horizontal: "right" };
    if (total) styleTotalRow(r, 2);
    else if (muted) {
      r.getCell(1).font = MUTED;
      r.getCell(2).font = MUTED;
    }
    if (val?.startsWith("-")) r.getCell(2).font = { ...(total ? BOLD : {}), color: { argb: "FFDA1E28" } };
    return r;
  };

  addMoneyRow("Material (net)", s.netMaterialCost);
  addMoneyRow("Labour", s.labourCost);
  addMoneyRow("Transport", s.transportCost);
  addMoneyRow("Other", s.otherCost);
  addMoneyRow(oh ? "Direct cost (BDT)" : "Total cost (BDT)", s.directCost, true);

  if (oh) {
    addMoneyRow("Store charge", s.storeChargeCost);
    addMoneyRow("Holding cost", s.holdingCost);
    addMoneyRow("Established cost", s.establishmentCost);
    addMoneyRow("Full cost (BDT)", s.fullCost, true);
  }

  if (opts.showMargin && s.contractValue !== null) {
    sw.addRow([]);
    const marginHead = sw.addRow(["Contract & margin", "Amount (BDT)"]);
    styleHeaderRow(marginHead, 2);
    marginHead.getCell(2).alignment = { horizontal: "right" };

    const m = oh
      ? { cost: s.fullCost, costLabel: "Full cost (incl. overheads)", margin: s.margin, pct: s.marginPercent, used: s.costUsedPercent }
      : { cost: s.directCost, costLabel: "Total cost", margin: s.directMargin, pct: s.directMarginPercent, used: s.directCostUsedPercent };

    addMoneyRow("Contract value", s.contractValue);
    addMoneyRow(m.costLabel, m.cost);
    addMoneyRow(`Margin${m.pct ? ` (${m.pct}%)` : ""}`, m.margin, true);
    if (oh) addMoneyRow(`Direct margin${s.directMarginPercent ? ` (${s.directMarginPercent}%)` : ""}`, s.directMargin, false, true);
    const usedRow = sw.addRow(["Cost used", m.used !== null ? `${m.used}%` : "—"]);
    usedRow.getCell(1).font = MUTED;
    usedRow.getCell(2).font = MUTED;
    usedRow.getCell(2).alignment = { horizontal: "right" };
  }

  sw.addRow([]);
  const foot = sw.addRow([`TechnoCool Inventory · generated by ${opts.printedBy} · ${opts.printedAt}`]);
  foot.getCell(1).font = MUTED;
  sw.mergeCells(`A${foot.number}:C${foot.number}`);

  /* ── Sheet 2: Material ── */
  const mw = wb.addWorksheet("Material", { views: [{ state: "frozen", ySplit: 1 }] });
  mw.columns = [
    { header: "Code", width: 20 },
    { header: "Product", width: 42 },
    { header: "Issued", width: 12 },
    { header: "Returned", width: 12 },
    { header: "Net used", width: 12 },
    { header: "Unit", width: 10 },
    { header: "Cost (BDT)", width: 18 },
  ];
  styleHeaderRow(mw.getRow(1), 7);
  for (const col of [3, 4, 5]) mw.getColumn(col).numFmt = QTY_FMT;
  mw.getColumn(7).numFmt = MONEY_FMT;

  for (const m of x.material) {
    mw.addRow([m.product.code, m.product.name, num(m.issuedQty), num(m.returnedQty), num(m.netQty), m.product.unitCode, num(m.netCost)]);
  }
  const matTotal = mw.addRow(["Total", "", "", "", "", "", num(s.netMaterialCost)]);
  styleTotalRow(matTotal, 7);

  /* ── Sheet 3: Other costs (direct) ── */
  const cw = wb.addWorksheet("Other costs", { views: [{ state: "frozen", ySplit: 1 }] });
  cw.columns = [
    { header: "Date", width: 14 },
    { header: "Category", width: 18 },
    { header: "Description", width: 42 },
    { header: "Reference", width: 18 },
    { header: "Payee / vendor", width: 26 },
    { header: "Amount (BDT)", width: 18 },
  ];
  styleHeaderRow(cw.getRow(1), 6);
  cw.getColumn(6).numFmt = MONEY_FMT;

  for (const c of directCosts) {
    cw.addRow([c.date, COST_CATEGORY_LABEL[c.category], c.description, c.referenceNo ?? "", c.vendorOrPayee ?? "", num(c.amount)]);
  }
  const directOtherTotal = d(s.labourCost).plus(d(s.transportCost)).plus(d(s.otherCost)).toFixed(2);
  const costTotal = cw.addRow(["Total", "", "", "", "", num(directOtherTotal)]);
  styleTotalRow(costTotal, 6);

  /* ── Sheet 4: Overheads (only with overhead access) ── */
  if (oh) {
    const ow = wb.addWorksheet("Overheads", { views: [{ state: "frozen", ySplit: 1 }] });
    ow.columns = [
      { header: "Date", width: 14 },
      { header: "Category", width: 18 },
      { header: "Description", width: 38 },
      { header: "Period", width: 20 },
      { header: "Reference", width: 18 },
      { header: "Basis / note", width: 28 },
      { header: "Payee / vendor", width: 24 },
      { header: "Amount (BDT)", width: 18 },
    ];
    styleHeaderRow(ow.getRow(1), 8);
    ow.getColumn(8).numFmt = MONEY_FMT;

    for (const c of overheadCosts) {
      const period = c.periodFrom ? `${c.periodFrom.slice(0, 7)} → ${(c.periodTo ?? c.periodFrom).slice(0, 7)}` : "";
      ow.addRow([c.date, COST_CATEGORY_LABEL[c.category], c.description, period, c.referenceNo ?? "", c.basisNote ?? "", c.vendorOrPayee ?? "", num(c.amount)]);
    }
    const ohTotal = ow.addRow(["Total", "", "", "", "", "", "", num(s.overheadCost)]);
    styleTotalRow(ohTotal, 8);
  }

  return new Uint8Array(await wb.xlsx.writeBuffer());
}
