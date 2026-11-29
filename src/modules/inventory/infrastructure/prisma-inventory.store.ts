import { Prisma, type PrismaClient } from "@prisma/client";
import { publishDataChange } from "@/shared/events/change-events";
import type { Db } from "@/shared/db/prisma";
import { toOrderBy, type ListQuery } from "@/shared/pagination/list-query";
import { dateRangeWhere } from "@/shared/time/dates";
import { AuditService } from "@/modules/audit/application/audit.service";
import { prismaAuditRepository } from "@/modules/audit/infrastructure/prisma-audit.repository";
import type { EntryFilters, MasterFilters } from "../application/dto";
import { normalizeContainers, type AttachmentDocType, type DuplicateDoc, type ImportShipmentData } from "../domain/import-docs";
import { balanceKey, sortKeys, type BalanceKey, type BalanceRow, type EntryRecord, type InventoryStore, type InventoryUnitOfWork, type MovementRecord, type StockLevelRow } from "../application/ports";
import { prismaCountStore } from "./prisma-count.store";
import { prismaOpeningStore } from "./prisma-opening.store";

type Dec = Prisma.Decimal | null | undefined;
const q3 = (v: Dec) => (v ? v.toFixed(3) : "0.000");
const m2 = (v: Dec) => (v ? v.toFixed(2) : "0.00");
const c4 = (v: Dec) => (v ? v.toFixed(4) : "0.0000");
const dateOnly = (v: Date) => v.toISOString().slice(0, 10);
const asDate = (s: string) => new Date(`${s}T00:00:00Z`);
const uuids = (ids: string[]) => Prisma.join(ids.map((id) => Prisma.sql`${id}::uuid`));
const like = (q: string) => `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;

/* ─────────────── entry mapping ─────────────── */

const short = { select: { id: true, number: true, type: true, status: true } } as const;
const entryInclude = {
  warehouse: { select: { id: true, code: true, name: true, isActive: true } },
  toWarehouse: { select: { id: true, code: true, name: true, isActive: true } },
  supplier: { select: { id: true, name: true, isActive: true } },
  customer: { select: { id: true, name: true, isActive: true } },
  project: { select: { id: true, name: true, code: true, status: true, isActive: true } },
  originalEntry: { select: { id: true, number: true, type: true, status: true, projectId: true, supplierId: true } },
  reversalOf: { select: { id: true, number: true } },
  reversedBy: { select: { id: true, number: true } },
  relatedEntry: { select: { id: true, number: true, type: true } },
  relatedFrom: short,
  referencedBy: short,
  createdBy: { select: { id: true, name: true } },
  verifiedBy: { select: { id: true, name: true } },
  receivedByUser: { select: { id: true, name: true } },
  deletedBy: { select: { id: true, name: true } },
  purchaseOrder: { select: { id: true, number: true } },
  lines: {
    orderBy: { lineNo: "asc" },
    include: {
      product: { select: { id: true, code: true, name: true, trackSerial: true, status: true, sellingPrice: true, unit: { select: { code: true } } } },
      serials: { orderBy: { serial: "asc" } },
    },
  },
  charges: { orderBy: { sortOrder: "asc" } },
  importShipment: true,
} satisfies Prisma.StockEntryInclude;

type EntryRow = Prisma.StockEntryGetPayload<{ include: typeof entryInclude }>;

type ShipmentRow = NonNullable<EntryRow["importShipment"]>;
const optDate = (v: Date | null) => (v ? dateOnly(v) : null);

export function toShipment(s: ShipmentRow | null): ImportShipmentData | null {
  if (!s) return null;
  return {
    blNo: s.blNo,
    blDate: optDate(s.blDate),
    shippingLine: s.shippingLine,
    vesselVoyage: s.vesselVoyage,
    portOfLoading: s.portOfLoading,
    portOfDischarge: s.portOfDischarge,
    containerNumbers: s.containerNumbers,
    coNo: s.coNo,
    coDate: optDate(s.coDate),
    countryOfOrigin: s.countryOfOrigin,
    coIssuingAuthority: s.coIssuingAuthority,
    plNo: s.plNo,
    plDate: optDate(s.plDate),
    packageCount: s.packageCount,
    grossWeightKg: s.grossWeightKg ? q3(s.grossWeightKg) : null,
    netWeightKg: s.netWeightKg ? q3(s.netWeightKg) : null,
    ciNo: s.ciNo,
    ciDate: optDate(s.ciDate),
    ciCurrency: s.ciCurrency,
    ciValue: s.ciValue ? m2(s.ciValue) : null,
    incoterm: s.incoterm,
    boeNo: s.boeNo,
    boeDate: optDate(s.boeDate),
    customsStation: s.customsStation,
  };
}

const shipmentData = (d: ImportShipmentData) => ({
  ...d,
  containerNumbers: normalizeContainers(d.containerNumbers),
  blDate: d.blDate ? asDate(d.blDate) : null,
  coDate: d.coDate ? asDate(d.coDate) : null,
  plDate: d.plDate ? asDate(d.plDate) : null,
  ciDate: d.ciDate ? asDate(d.ciDate) : null,
  boeDate: d.boeDate ? asDate(d.boeDate) : null,
});

type DocCounts = Partial<Record<AttachmentDocType, number>>;

function toEntry(r: EntryRow, attachmentCount: number, docFileCounts: DocCounts = {}): EntryRecord {
  return {
    id: r.id,
    number: r.number,
    draftRef: r.draftRef,
    type: r.type,
    status: r.status,
    entryDate: dateOnly(r.entryDate),
    warehouse: r.warehouse,
    toWarehouse: r.toWarehouse,
    supplier: r.supplier,
    customer: r.customer,
    project: r.project,
    originalEntry: r.originalEntry,
    reversalOf: r.reversalOf,
    reversedBy: r.reversedBy,
    deletedAt: r.deletedAt,
    deletedBy: r.deletedBy,
    deleteReason: r.deleteReason,
    relatedEntry: r.relatedEntry,
    relatedFrom: r.relatedFrom,
    referencedBy: r.referencedBy,
    purchaseOrder: r.purchaseOrder,
    poNumberText: r.poNumberText,
    supplierInvoiceNo: r.supplierInvoiceNo,
    lcNo: r.lcNo,
    billOfEntryNo: r.importShipment?.boeNo ?? null,
    challanNo: r.challanNo,
    siteAddress: r.siteAddress,
    receivedBy: r.receivedBy,
    vehicle: r.vehicle,
    reason: r.reason,
    description: r.description,
    customerPhone: r.customerPhone,
    customerAddress: r.customerAddress,
    notes: r.notes,
    currency: r.currency,
    exchangeRate: c4(r.exchangeRate),
    discountAmount: m2(r.discountAmount),
    vatPercent: r.vatPercent.toFixed(2),
    subtotal: m2(r.subtotal),
    vatAmount: m2(r.vatAmount),
    grandTotal: m2(r.grandTotal),
    costTotal: m2(r.costTotal),
    belowCostConfirmed: r.belowCostConfirmed,
    createdBy: r.createdBy,
    verifiedBy: r.verifiedBy,
    receivedByUser: r.receivedByUser,
    submittedAt: r.submittedAt,
    verifiedAt: r.verifiedAt,
    rejectionReason: r.rejectionReason,
    postedAt: r.postedAt,
    dispatchedAt: r.dispatchedAt,
    receivedAt: r.receivedAt,
    cancelledAt: r.cancelledAt,
    reversedAt: r.reversedAt,
    reversalReason: r.reversalReason,
    createdAt: r.createdAt,
    updatedAt: r.updatedAt,
    attachmentCount,
    importShipment: toShipment(r.importShipment),
    docFileCounts,
    lines: r.lines.map((l) => ({
      id: l.id,
      lineNo: l.lineNo,
      productId: l.productId,
      product: { id: l.product.id, code: l.product.code, name: l.product.name, unitCode: l.product.unit.code, trackSerial: l.product.trackSerial, status: l.product.status, sellingPrice: m2(l.product.sellingPrice) },
      qty: q3(l.qty),
      unitPrice: c4(l.unitPrice),
      unitCostBdt: c4(l.unitCostBdt),
      landedUnitCost: l.landedUnitCost ? c4(l.landedUnitCost) : null,
      amount: m2(l.amount),
      costAmount: m2(l.costAmount),
      condition: l.condition,
      originalLineId: l.originalLineId,
      receivedQty: l.receivedQty ? q3(l.receivedQty) : null,
      adjustDirection: l.adjustDirection,
      purchaseOrderLineId: l.purchaseOrderLineId,
      countryOfOrigin: l.countryOfOrigin,
      note: l.note,
      serials: l.serials.map((s) => ({ serial: s.serial, serialId: s.serialId, received: s.received })),
    })),
    charges: r.charges.map((c) => ({ id: c.id, type: c.type, mode: c.mode, value: c4(c.value), includeInCost: c.includeInCost, label: c.label, amountBdt: m2(c.amountBdt) })),
  };
}

function entryData(w: Parameters<InventoryStore["replaceEntry"]>[1]) {
  const { lines: _l, charges: _c, entryDate, billOfEntryNo: _b, importShipment: _s, ...rest } = w;
  return { ...rest, entryDate: asDate(entryDate) };
}

const linesCreate = (lines: Parameters<InventoryStore["replaceEntry"]>[1]["lines"]) =>
  lines.map((l, i) => ({
    lineNo: i + 1,
    productId: l.productId,
    qty: l.qty,
    unitPrice: l.unitPrice,
    condition: l.condition,
    originalLineId: l.originalLineId,
    adjustDirection: l.adjustDirection ?? null,
    purchaseOrderLineId: l.purchaseOrderLineId ?? null,
    countryOfOrigin: l.countryOfOrigin ?? null,
    note: l.note,
    serials: { create: [...new Set(l.serials)].map((serial) => ({ serial })) },
  }));

const chargesCreate = (charges: Parameters<InventoryStore["replaceEntry"]>[1]["charges"]) => charges.map((c, i) => ({ ...c, sortOrder: i }));

function masterWhere(q: ListQuery<MasterFilters>, searchFields: string[]) {
  return {
    ...(q.filters.active !== undefined ? { isActive: q.filters.active } : {}),
    ...(q.q ? { OR: searchFields.map((f) => ({ [f]: { contains: q.q, mode: "insensitive" } })) } : {}),
  };
}

/* ─────────────── the store ─────────────── */

export function prismaInventoryStore(db: Db): InventoryStore {
  /** Attachment counts per entry: total and per import document type. */
  const fileCounts = async (ids: string[]) => {
    const out = new Map<string, { total: number; byDoc: DocCounts }>();
    if (!ids.length) return out;
    const rows = await db.attachment.groupBy({ by: ["entityId", "docType"], where: { entityType: "StockEntry", entityId: { in: ids } }, _count: { _all: true } });
    for (const r of rows) {
      const c = out.get(r.entityId) ?? { total: 0, byDoc: {} };
      c.total += r._count._all;
      if (r.docType) c.byDoc[r.docType] = r._count._all;
      out.set(r.entityId, c);
    }
    return out;
  };
  const loadEntry = async (id: string) => {
    const r = await db.stockEntry.findUnique({ where: { id }, include: entryInclude });
    if (!r) return null;
    const c = (await fileCounts([id])).get(id);
    return toEntry(r, c?.total ?? 0, c?.byDoc ?? {});
  };
  /** Shipment documents of a create / replace; a legacy billOfEntryNo fills an empty boeNo. */
  const writeShipment = async (entryId: string, w: Parameters<InventoryStore["replaceEntry"]>[1]) => {
    if (w.importShipment) {
      await store.saveImportShipment(entryId, { ...w.importShipment, boeNo: w.importShipment.boeNo ?? w.billOfEntryNo ?? null });
    } else if (w.billOfEntryNo) {
      await db.importShipment.upsert({ where: { entryId }, create: { entryId, boeNo: w.billOfEntryNo }, update: { boeNo: w.billOfEntryNo } });
    }
  };

  const store: InventoryStore = {
    tx: db,
    audit: new AuditService(prismaAuditRepository(db)),
    counts: prismaCountStore(db),
    openings: prismaOpeningStore(db),

    /* ── reference data ── */
    async settings() {
      const s = await db.inventorySettings.upsert({ where: { id: 1 }, create: { id: 1 }, update: {} });
      return {
        defaultSalesVatPercent: s.defaultSalesVatPercent.toFixed(2),
        adminWriteOffNeedsApproval: s.adminWriteOffNeedsApproval,
        entriesNeedApproval: s.entriesNeedApproval,
        countsNeedApproval: s.countsNeedApproval,
        allowAdminBelowCostSale: s.allowAdminBelowCostSale,
        fiscalYearStartMonth: s.fiscalYearStartMonth,
        importDocsRequiredToPost: s.importDocsRequiredToPost.filter((t): t is Exclude<typeof t, "OTHER"> => t !== "OTHER"),
      };
    },
    async updateSettings(data) {
      await db.inventorySettings.upsert({ where: { id: 1 }, create: { id: 1, ...data }, update: data });
      return store.settings();
    },
    warehouse: (id) => db.warehouse.findUnique({ where: { id }, select: { id: true, code: true, name: true, isActive: true } }),
    warehouses: (ids) => db.warehouse.findMany({ where: ids ? { id: { in: ids } } : {}, select: { id: true, code: true, name: true, isActive: true }, orderBy: { code: "asc" } }),
    async products(ids) {
      if (!ids.length) return [];
      const rows = await db.product.findMany({ where: { id: { in: [...new Set(ids)] } }, select: { id: true, code: true, name: true, trackSerial: true, status: true, sellingPrice: true, countryOfOrigin: true } });
      return rows.map((p) => ({ ...p, sellingPrice: m2(p.sellingPrice) }));
    },

    /* ── masters ── */
    async listCustomers(q) {
      const where = masterWhere(q, ["name", "contactPerson", "phone", "email"]) as Prisma.CustomerWhereInput;
      const [items, total] = await Promise.all([db.customer.findMany({ where, orderBy: [...toOrderBy(q.sort), { id: "asc" }], skip: q.skip, take: q.take }), db.customer.count({ where })]);
      return { items: items.map(({ nameKey: _k, ...c }) => c), total };
    },
    async customer(id) {
      const c = await db.customer.findUnique({ where: { id } });
      if (!c) return null;
      const { nameKey: _k, ...rest } = c;
      return rest;
    },
    async createCustomer(data) {
      const { nameKey: _k, ...c } = await db.customer.create({ data });
      return c;
    },
    async updateCustomer(id, data) {
      const { nameKey: _k, ...c } = await db.customer.update({ where: { id }, data });
      return c;
    },
    async customerNameExists(nameKey, exceptId) {
      return (await db.customer.count({ where: { nameKey, ...(exceptId ? { id: { not: exceptId } } : {}) } })) > 0;
    },
    /* ── entries ── */
    entry: loadEntry,
    async lockEntry(id) {
      const rows = await db.$queryRaw<{ id: string }[]>`SELECT id FROM "StockEntry" WHERE id = ${id}::uuid FOR UPDATE`;
      return rows.length ? loadEntry(id) : null;
    },
    async listEntries(q, scope) {
      const f = q.filters as EntryFilters;
      const and: Prisma.StockEntryWhereInput[] = [{ OR: [{ warehouseId: { in: scope.warehouseIds } }, { toWarehouseId: { in: scope.warehouseIds } }] }];
      // Deleted entries (and the hidden reversals of deleted posted ones) only on request.
      and.push(f.deleted ? { deletedAt: { not: null } } : { deletedAt: null });
      if (f.type) and.push({ type: f.type as never });
      if (f.status) and.push({ status: f.status as never });
      if (f.warehouseId) and.push({ OR: [{ warehouseId: f.warehouseId }, { toWarehouseId: f.warehouseId }] });
      if (f.projectId) and.push({ projectId: f.projectId });
      if (f.customerId) and.push({ customerId: f.customerId });
      if (f.supplierId) and.push({ supplierId: f.supplierId });
      if (f.createdById) and.push({ createdById: f.createdById });
      if (f.purchaseOrderId) and.push({ purchaseOrderId: f.purchaseOrderId });
      if (f.productId) and.push({ lines: { some: { productId: f.productId } } });
      const range = dateRangeWhere(f.dateFrom, f.dateTo);
      if (range) and.push({ entryDate: range });
      if (f.awaitingMyApproval) and.push(scope.awaitingApprovalFor ? { status: "PENDING", createdById: { not: scope.awaitingApprovalFor }, warehouseId: { in: scope.warehouseIds } } : { id: { in: [] } });
      if (scope.awaitingReceiptFor) and.push({ status: "DISPATCHED", toWarehouseId: { in: scope.awaitingReceiptFor } });
      const ci = (v: string) => ({ contains: v, mode: "insensitive" as const });
      if (f.blNo) and.push({ importShipment: { is: { blNo: ci(f.blNo) } } });
      if (f.ciNo) and.push({ importShipment: { is: { ciNo: ci(f.ciNo) } } });
      if (f.boeNo) and.push({ importShipment: { is: { boeNo: ci(f.boeNo) } } });
      if (f.containerNo) and.push({ importShipment: { is: { containerNumbers: { has: normalizeContainers([f.containerNo])[0] ?? "" } } } });
      if (f.countryOfOrigin) {
        const eq = { equals: f.countryOfOrigin, mode: "insensitive" as const };
        and.push({ OR: [{ importShipment: { is: { countryOfOrigin: eq } } }, { lines: { some: { countryOfOrigin: eq } } }] });
      }
      if (q.q) {
        const text = q.q;
        and.push({
          OR: [
            ...["number", "draftRef", "poNumberText", "supplierInvoiceNo", "challanNo", "lcNo"].map((k) => ({ [k]: ci(text) })),
            // import documents: BL, CI, B/E (and CO / PL) numbers, container numbers
            ...["blNo", "ciNo", "boeNo", "coNo", "plNo"].map((k) => ({ importShipment: { is: { [k]: ci(text) } } })),
            { importShipment: { is: { containerNumbers: { has: normalizeContainers([text])[0] ?? "" } } } },
          ] as Prisma.StockEntryWhereInput[],
        });
      }
      const where: Prisma.StockEntryWhereInput = { AND: and };
      const [rows, total] = await Promise.all([
        db.stockEntry.findMany({ where, include: entryInclude, orderBy: [...toOrderBy(q.sort), { id: "asc" }] as Prisma.StockEntryOrderByWithRelationInput[], skip: q.skip, take: q.take }),
        db.stockEntry.count({ where }),
      ]);
      const counts = await fileCounts(rows.map((r) => r.id));
      return { items: rows.map((r) => toEntry(r, counts.get(r.id)?.total ?? 0, counts.get(r.id)?.byDoc ?? {})), total };
    },
    async createEntry(data) {
      const { lines, charges, draftRef, status, createdById, reversalOfId, relatedEntryId } = data;
      const created = await db.stockEntry.create({
        data: {
          ...entryData(data),
          draftRef,
          status,
          createdById,
          reversalOfId: reversalOfId ?? null,
          relatedEntryId: relatedEntryId ?? null,
          lines: { create: linesCreate(lines) },
          charges: { create: chargesCreate(charges) },
        } as Prisma.StockEntryUncheckedCreateInput,
        select: { id: true },
      });
      await writeShipment(created.id, data);
      return created.id;
    },
    async replaceEntry(id, data) {
      await db.stockEntryLine.deleteMany({ where: { entryId: id } });
      await db.landedCostCharge.deleteMany({ where: { entryId: id } });
      await db.stockEntry.update({
        where: { id },
        data: { ...entryData(data), lines: { create: linesCreate(data.lines) }, charges: { create: chargesCreate(data.charges) } } as Prisma.StockEntryUncheckedUpdateInput,
      });
      await writeShipment(id, data);
    },
    async updateEntry(id, data) {
      await db.stockEntry.update({ where: { id }, data: data as Prisma.StockEntryUncheckedUpdateInput });
    },
    async removeDraft(id) {
      // Lines (and their serials), charges, the import shipment and reservations go with the entry (cascade).
      await db.attachment.deleteMany({ where: { entityType: "StockEntry", entityId: id } });
      await db.stockEntry.delete({ where: { id } });
    },
    async updateLine(lineId, data) {
      await db.stockEntryLine.update({ where: { id: lineId }, data });
    },
    async updateCharge(chargeId, amountBdt) {
      await db.landedCostCharge.update({ where: { id: chargeId }, data: { amountBdt } });
    },
    async replaceCharges(entryId, charges) {
      await db.landedCostCharge.deleteMany({ where: { entryId } });
      if (charges.length) await db.landedCostCharge.createMany({ data: chargesCreate(charges).map((c) => ({ ...c, entryId })) });
    },
    async linkLineSerial(lineId, serial, serialId, received = true) {
      await db.entryLineSerial.upsert({ where: { lineId_serial: { lineId, serial } }, create: { lineId, serial, serialId, received }, update: { serialId, received } });
    },
    async returnedQty(originalLineId, exceptEntryId) {
      const r = await db.stockEntryLine.aggregate({
        _sum: { qty: true },
        where: { originalLineId, entryId: { not: exceptEntryId }, entry: { status: { in: ["POSTED", "PENDING"] } } },
      });
      return q3(r._sum.qty);
    },
    async nextNumber(docType, fiscalYear) {
      await db.$executeRaw`INSERT INTO "DocumentSequence" ("docType", "fiscalYear", "lastNumber") VALUES (${docType}, ${fiscalYear}, 0) ON CONFLICT DO NOTHING`;
      const [row] = await db.$queryRaw<{ lastNumber: number }[]>`SELECT "lastNumber" FROM "DocumentSequence" WHERE "docType" = ${docType} AND "fiscalYear" = ${fiscalYear} FOR UPDATE`;
      const next = row!.lastNumber + 1;
      await db.$executeRaw`UPDATE "DocumentSequence" SET "lastNumber" = ${next} WHERE "docType" = ${docType} AND "fiscalYear" = ${fiscalYear}`;
      return next;
    },
    async peekNumber(docType, fiscalYear) {
      const row = await db.documentSequence.findUnique({ where: { docType_fiscalYear: { docType, fiscalYear } } });
      return (row?.lastNumber ?? 0) + 1;
    },

    /* ── count freeze / go-live lock ── */
    async lockWarehouses(ids, mode) {
      for (const id of [...new Set(ids)].sort()) {
        const key = `stock-count:${id}`;
        if (mode === "shared") await db.$queryRaw`SELECT pg_advisory_xact_lock_shared(hashtext(${key}))::text`;
        else await db.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${key}))::text`;
      }
    },
    async activeCount(warehouseId, productIds) {
      if (!productIds.length) return null;
      const c = await db.stockCount.findFirst({
        where: { warehouseId, status: { in: ["COUNTING", "SUBMITTED"] }, lines: { some: { productId: { in: [...new Set(productIds)] } } } },
        select: { id: true, number: true, lines: { where: { productId: { in: [...new Set(productIds)] } }, select: { productId: true } } },
        orderBy: { createdAt: "asc" },
      });
      return c ? { id: c.id, number: c.number, productIds: [...new Set(c.lines.map((l) => l.productId))] } : null;
    },
    async openingLocked(warehouseId) {
      const w = await db.warehouse.findUnique({ where: { id: warehouseId }, select: { openingLockedAt: true } });
      return !!w?.openingLockedAt;
    },

    /* ── stock (locking) ── */
    async lockCosts(productIds) {
      const ids = [...new Set(productIds)].sort();
      await db.productCost.createMany({ data: ids.map((productId) => ({ productId })), skipDuplicates: true });
      const out = new Map<string, { totalQty: string; totalValue: string; avgCost: string }>();
      for (const id of ids) {
        const [r] = await db.$queryRaw<{ totalQty: Prisma.Decimal; totalValue: Prisma.Decimal; avgCost: Prisma.Decimal }[]>`
          SELECT "totalQty", "totalValue", "avgCost" FROM "ProductCost" WHERE "productId" = ${id}::uuid FOR UPDATE`;
        out.set(id, { totalQty: q3(r!.totalQty), totalValue: m2(r!.totalValue), avgCost: c4(r!.avgCost) });
      }
      return out;
    },
    async saveCost(productId, s) {
      await db.productCost.update({ where: { productId }, data: { totalQty: s.totalQty, totalValue: s.totalValue, avgCost: s.avgCost } });
    },
    async costs(productIds) {
      const rows = await db.productCost.findMany({ where: { productId: { in: [...new Set(productIds)] } } });
      return new Map(rows.map((r) => [r.productId, { totalQty: q3(r.totalQty), totalValue: m2(r.totalValue), avgCost: c4(r.avgCost) }]));
    },
    async lockBalances(keys) {
      const sorted = sortKeys(keys);
      if (!sorted.length) return new Map();
      await db.stockBalance.createMany({ data: sorted.map((k) => ({ productId: k.productId, warehouseId: k.warehouseId, condition: k.condition })), skipDuplicates: true });
      const out = new Map<string, BalanceRow>();
      for (const k of sorted) {
        const [r] = await db.$queryRaw<{ qtyOnHand: Prisma.Decimal; qtyReserved: Prisma.Decimal }[]>`
          SELECT "qtyOnHand", "qtyReserved" FROM "StockBalance"
          WHERE "productId" = ${k.productId}::uuid AND "warehouseId" = ${k.warehouseId}::uuid AND "condition" = ${k.condition}::"StockCondition"
          FOR UPDATE`;
        out.set(balanceKey(k), { ...k, qtyOnHand: q3(r!.qtyOnHand), qtyReserved: q3(r!.qtyReserved) });
      }
      return out;
    },
    async balances(keys: BalanceKey[]) {
      if (!keys.length) return new Map();
      const rows = await db.stockBalance.findMany({ where: { OR: keys.map((k) => ({ productId: k.productId, warehouseId: k.warehouseId, condition: k.condition })) } });
      return new Map(rows.map((r) => [balanceKey(r), { productId: r.productId, warehouseId: r.warehouseId, condition: r.condition, qtyOnHand: q3(r.qtyOnHand), qtyReserved: q3(r.qtyReserved) }]));
    },
    async saveBalance(row) {
      await db.stockBalance.update({
        where: { productId_warehouseId_condition: { productId: row.productId, warehouseId: row.warehouseId, condition: row.condition } },
        data: { qtyOnHand: row.qtyOnHand, qtyReserved: row.qtyReserved },
      });
    },
    async reservations(entryId) {
      const rows = await db.stockReservation.findMany({ where: { entryId } });
      return rows.map((r) => ({ productId: r.productId, warehouseId: r.warehouseId, condition: r.condition, qty: q3(r.qty) }));
    },
    async addReservations(entryId, rows) {
      if (rows.length) await db.stockReservation.createMany({ data: rows.map((r) => ({ entryId, ...r })) });
    },
    async deleteReservations(entryId) {
      await db.stockReservation.deleteMany({ where: { entryId } });
    },
    async inTransit(transferEntryId) {
      const rows = await db.stockInTransit.findMany({ where: { transferEntryId } });
      return rows.map((r) => ({ productId: r.productId, qty: q3(r.qty), value: m2(r.value) }));
    },
    async addInTransit(transferEntryId, productId, qty, value) {
      await db.stockInTransit.upsert({
        where: { transferEntryId_productId: { transferEntryId, productId } },
        create: { transferEntryId, productId, qty, value },
        update: { qty: { increment: qty }, value: { increment: value } },
      });
    },
    async clearInTransit(transferEntryId) {
      await db.stockInTransit.updateMany({ where: { transferEntryId }, data: { qty: 0, value: 0 } });
    },
    async insertMovements(rows) {
      if (rows.length) await db.stockMovement.createMany({ data: rows });
    },
    async entryMovements(entryId) {
      const rows = await db.stockMovement.findMany({
        where: { entryId },
        orderBy: { seq: "asc" },
        include: { entry: { select: { id: true, number: true, type: true, deletedAt: true } }, product: { select: { id: true, code: true, name: true } }, warehouse: { select: { id: true, code: true, name: true } } },
      });
      return rows.map(toMovement);
    },

    /* ── serials ── */
    async serialsByText(productId, serials) {
      if (!serials.length) return [];
      return db.serialNumber.findMany({ where: { productId, serial: { in: serials } }, select: serialSelect });
    },
    async serialsById(ids) {
      if (!ids.length) return [];
      return db.serialNumber.findMany({ where: { id: { in: ids } }, select: serialSelect });
    },
    createSerial: (data) => db.serialNumber.create({ data, select: serialSelect }),
    async updateSerial(id, data) {
      await db.serialNumber.update({ where: { id }, data });
    },
    async addSerialMovement(row) {
      await db.serialMovement.create({ data: row });
    },
    async serialMovementsOfEntry(entryId) {
      const rows = await db.serialMovement.findMany({ where: { entryId }, orderBy: { seq: "asc" } });
      if (!rows.length) return [];
      const serialIds = [...new Set(rows.map((r) => r.serialId))];
      const latest = await db.$queryRaw<{ serialId: string; entryId: string }[]>`
        SELECT DISTINCT ON ("serialId") "serialId", "entryId" FROM "SerialMovement"
        WHERE "serialId" IN (${uuids(serialIds)}) ORDER BY "serialId", seq DESC`;
      const latestBy = new Map(latest.map((l) => [l.serialId, l.entryId]));
      return rows.map((r) => ({ serialId: r.serialId, fromStatus: r.fromStatus, toStatus: r.toStatus, fromWarehouseId: r.fromWarehouseId, toWarehouseId: r.toWarehouseId, latestEntryId: latestBy.get(r.serialId)! }));
    },
    serialsReservedBy: (entryId) => db.serialNumber.findMany({ where: { reservedEntryId: entryId }, select: serialSelect }),

    /* ── reads ── */
    async stockLevels(q, warehouseIds) {
      if (!warehouseIds.length) return { items: [], total: 0 };
      const f = q.filters;
      // Deleted products hold no stock and are left out.
      const conds: Prisma.Sql[] = [Prisma.sql`p."deletedAt" IS NULL`];
      if (f.productId) conds.push(Prisma.sql`p.id = ${f.productId}::uuid`);
      if (f.catalogId) conds.push(Prisma.sql`p."catalogId" = ${f.catalogId}::uuid`);
      if (f.categoryId) conds.push(Prisma.sql`p."categoryId" = ${f.categoryId}::uuid`);
      if (q.q) conds.push(Prisma.sql`(p.code ILIKE ${like(q.q)} OR p.name ILIKE ${like(q.q)} OR p.model ILIKE ${like(q.q)} OR p.barcode ILIKE ${like(q.q)})`);
      if (f.inStock) conds.push(Prisma.sql`(COALESCE(b.good, 0) + COALESCE(b.damaged, 0) + COALESCE(t.qty, 0)) > 0`);
      if (f.condition === "GOOD") conds.push(Prisma.sql`COALESCE(b.good, 0) > 0`);
      if (f.condition === "DAMAGED") conds.push(Prisma.sql`COALESCE(b.damaged, 0) > 0`);
      if (f.belowMinimum) conds.push(Prisma.sql`p."minStockLevel" IS NOT NULL AND (COALESCE(b.good, 0) - COALESCE(b.reserved, 0)) < p."minStockLevel"`);
      const where = Prisma.join(conds, " AND ");
      const sortSql = q.sort
        .map((s) => {
          const col = s.field === "name" ? Prisma.sql`p.name` : s.field === "total" ? Prisma.sql`(COALESCE(b.good, 0) + COALESCE(b.damaged, 0) + COALESCE(t.qty, 0))` : Prisma.sql`p.code`;
          return s.direction === "desc" ? Prisma.sql`${col} DESC` : Prisma.sql`${col} ASC`;
        })
        .concat(Prisma.sql`p.id ASC`);
      const wh = uuids(warehouseIds);
      const base = Prisma.sql`
        WITH b AS (
          SELECT "productId",
                 SUM(CASE WHEN condition = 'GOOD' THEN "qtyOnHand" ELSE 0 END) AS good,
                 SUM(CASE WHEN condition = 'DAMAGED' THEN "qtyOnHand" ELSE 0 END) AS damaged,
                 SUM(CASE WHEN condition = 'GOOD' THEN "qtyReserved" ELSE 0 END) AS reserved
          FROM "StockBalance" WHERE "warehouseId" IN (${wh}) GROUP BY "productId"
        ), t AS (
          SELECT it."productId", SUM(it.qty) AS qty FROM "StockInTransit" it
          JOIN "StockEntry" e ON e.id = it."transferEntryId"
          WHERE it.qty > 0 AND (e."warehouseId" IN (${wh}) OR e."toWarehouseId" IN (${wh}))
          GROUP BY it."productId"
        )
        SELECT p.id, p.code, p.name, p."minStockLevel", p."trackSerial", p.status::text AS status, u.code AS "unitCode",
               c.name AS "catalogName", cat.name AS "categoryName",
               COALESCE(b.good, 0) AS good, COALESCE(b.damaged, 0) AS damaged, COALESCE(b.reserved, 0) AS reserved,
               COALESCE(t.qty, 0) AS "inTransit", COALESCE(pc."avgCost", 0) AS "avgCost"
        FROM "Product" p
        JOIN "Unit" u ON u.id = p."unitId"
        JOIN "Catalog" c ON c.id = p."catalogId"
        JOIN "Category" cat ON cat.id = p."categoryId"
        LEFT JOIN b ON b."productId" = p.id
        LEFT JOIN t ON t."productId" = p.id
        LEFT JOIN "ProductCost" pc ON pc."productId" = p.id
        WHERE ${where}`;
      type Row = { id: string; code: string; name: string; minStockLevel: Prisma.Decimal | null; trackSerial: boolean; status: string; unitCode: string; catalogName: string; categoryName: string; good: Prisma.Decimal; damaged: Prisma.Decimal; reserved: Prisma.Decimal; inTransit: Prisma.Decimal; avgCost: Prisma.Decimal };
      const [rows, countRows] = await Promise.all([
        db.$queryRaw<Row[]>`${base} ORDER BY ${Prisma.join(sortSql, ", ")} LIMIT ${q.take} OFFSET ${q.skip}`,
        db.$queryRaw<{ n: bigint }[]>`SELECT COUNT(*) AS n FROM (${base}) x`,
      ]);
      const ids = rows.map((r) => r.id);
      const [whs, detail] = await Promise.all([
        store.warehouses(warehouseIds),
        ids.length ? db.stockBalance.findMany({ where: { productId: { in: ids }, warehouseId: { in: warehouseIds } } }) : Promise.resolve([]),
      ]);
      const items: StockLevelRow[] = rows.map((r) => ({
        product: { id: r.id, code: r.code, name: r.name, unitCode: r.unitCode, minStockLevel: r.minStockLevel ? r.minStockLevel.toString() : null, trackSerial: r.trackSerial, status: r.status, catalogName: r.catalogName, categoryName: r.categoryName },
        warehouses: whs.map((w) => {
          const good = detail.find((x) => x.productId === r.id && x.warehouseId === w.id && x.condition === "GOOD");
          const dmg = detail.find((x) => x.productId === r.id && x.warehouseId === w.id && x.condition === "DAMAGED");
          return { warehouseId: w.id, code: w.code, good: q3(good?.qtyOnHand), damaged: q3(dmg?.qtyOnHand), reserved: q3(good?.qtyReserved) };
        }),
        good: q3(new Prisma.Decimal(r.good)),
        damaged: q3(new Prisma.Decimal(r.damaged)),
        reserved: q3(new Prisma.Decimal(r.reserved)),
        inTransit: q3(new Prisma.Decimal(r.inTransit)),
        avgCost: c4(new Prisma.Decimal(r.avgCost)),
      }));
      return { items, total: Number(countRows[0]?.n ?? 0) };
    },
    async movements(q, warehouseIds) {
      const f = q.filters;
      const where: Prisma.StockMovementWhereInput = {
        warehouseId: f.warehouseId ? f.warehouseId : { in: warehouseIds },
        ...(f.productId ? { productId: f.productId } : {}),
        ...(f.entryId ? { entryId: f.entryId } : {}),
        ...(f.type ? { entry: { type: f.type as never } } : {}),
        ...(dateRangeWhere(f.dateFrom, f.dateTo) ? { postedAt: dateRangeWhere(f.dateFrom, f.dateTo) } : {}),
      };
      const dir = q.sort[0]?.direction ?? "desc";
      const [rows, total] = await Promise.all([
        db.stockMovement.findMany({
          where,
          orderBy: { seq: dir },
          skip: q.skip,
          take: q.take,
          include: { entry: { select: { id: true, number: true, type: true, deletedAt: true } }, product: { select: { id: true, code: true, name: true } }, warehouse: { select: { id: true, code: true, name: true } } },
        }),
        db.stockMovement.count({ where }),
      ]);
      return { items: rows.map(toMovement), total };
    },
    async inTransitForProduct(productId, warehouseIds) {
      const rows = await db.stockInTransit.findMany({
        where: { productId, qty: { gt: 0 }, transfer: { OR: [{ warehouseId: { in: warehouseIds } }, { toWarehouseId: { in: warehouseIds } }] } },
        include: { transfer: { select: { id: true, number: true, warehouse: { select: { code: true } }, toWarehouse: { select: { code: true } } } } },
      });
      return rows.map((r) => ({ entryId: r.transfer.id, number: r.transfer.number, fromCode: r.transfer.warehouse.code, toCode: r.transfer.toWarehouse?.code ?? "", qty: q3(r.qty) }));
    },
    async listSerials(q) {
      const f = q.filters;
      const where: Prisma.SerialNumberWhereInput = {
        ...(f.productId ? { productId: f.productId } : {}),
        ...(f.warehouseId ? { warehouseId: f.warehouseId } : {}),
        ...(f.status ? { status: f.status as never } : {}),
        ...(q.q ? { serial: { contains: q.q.trim().toUpperCase() } } : {}),
      };
      const [rows, total] = await Promise.all([
        db.serialNumber.findMany({
          where,
          orderBy: [...toOrderBy(q.sort), { id: "asc" }] as Prisma.SerialNumberOrderByWithRelationInput[],
          skip: q.skip,
          take: q.take,
          include: { product: { select: { code: true, name: true } }, warehouse: { select: { code: true } }, project: { select: { code: true } }, customer: { select: { name: true } } },
        }),
        db.serialNumber.count({ where }),
      ]);
      return {
        total,
        items: rows.map((r) => ({
          id: r.id,
          productId: r.productId,
          serial: r.serial,
          status: r.status,
          warehouseId: r.warehouseId,
          projectId: r.projectId,
          customerId: r.customerId,
          supplierId: r.supplierId,
          reservedEntryId: r.reservedEntryId,
          productCode: r.product.code,
          productName: r.product.name,
          warehouseCode: r.warehouse?.code ?? null,
          projectCode: r.project?.code ?? null,
          customerName: r.customer?.name ?? null,
        })),
      };
    },
    async serialHistory(id) {
      const rows = await db.serialMovement.findMany({ where: { serialId: id }, orderBy: { seq: "asc" }, include: { entry: { select: { id: true, number: true, type: true } } } });
      const whIds = [...new Set(rows.flatMap((r) => [r.fromWarehouseId, r.toWarehouseId]).filter((x): x is string => !!x))];
      const whs = new Map((await store.warehouses(whIds)).map((w) => [w.id, w.code]));
      return rows.map((r) => ({ id: r.id, at: r.at, fromStatus: r.fromStatus, toStatus: r.toStatus, entry: r.entry, fromWarehouse: r.fromWarehouseId ? (whs.get(r.fromWarehouseId) ?? null) : null, toWarehouse: r.toWarehouseId ? (whs.get(r.toWarehouseId) ?? null) : null }));
    },
    async serialArrival(id) {
      const link = await db.entryLineSerial.findFirst({
        where: { serialId: id, line: { entry: { type: { in: ["GRN_IMPORT", "GRN_LOCAL", "OPENING"] }, status: "POSTED" } } },
        orderBy: [{ line: { entry: { postedAt: "desc" } } }, { id: "desc" }],
        select: {
          line: {
            select: {
              countryOfOrigin: true,
              entry: {
                select: {
                  id: true,
                  number: true,
                  type: true,
                  entryDate: true,
                  warehouse: { select: { code: true } },
                  supplier: { select: { name: true } },
                  importShipment: { select: { blNo: true, boeNo: true, boeDate: true, countryOfOrigin: true } },
                },
              },
            },
          },
        },
      });
      if (!link) return null;
      const { entry, countryOfOrigin } = link.line;
      const ship = entry.importShipment;
      return {
        entry: { id: entry.id, number: entry.number, type: entry.type },
        entryDate: entry.entryDate.toISOString().slice(0, 10),
        warehouseCode: entry.warehouse.code,
        supplierName: entry.supplier?.name ?? null,
        countryOfOrigin: countryOfOrigin ?? ship?.countryOfOrigin ?? null,
        blNo: ship?.blNo ?? null,
        boeNo: ship?.boeNo ?? null,
        boeDate: ship?.boeDate ? ship.boeDate.toISOString().slice(0, 10) : null,
      };
    },

    /* ── attachments ── */
    attachments: (entityType, entityId) => db.attachment.findMany({ where: { entityType, entityId }, include: { uploadedBy: { select: { id: true, name: true } } }, orderBy: { createdAt: "asc" } }),
    attachment: (id) => db.attachment.findUnique({ where: { id }, include: { uploadedBy: { select: { id: true, name: true } } } }),
    addAttachment: (data) => db.attachment.create({ data, include: { uploadedBy: { select: { id: true, name: true } } } }),
    async saveImportShipment(entryId, data) {
      const row = shipmentData(data);
      await db.importShipment.upsert({ where: { entryId }, create: { entryId, ...row }, update: row });
    },
    async importDuplicates(values, exceptEntryId) {
      const out: DuplicateDoc[] = [];
      for (const field of ["blNo", "ciNo", "boeNo"] as const) {
        const value = values[field]?.trim();
        if (!value) continue;
        const rows = await db.importShipment.findMany({
          where: {
            [field]: { equals: value, mode: "insensitive" },
            entry: { type: "GRN_IMPORT", status: { not: "CANCELLED" }, ...(exceptEntryId ? { id: { not: exceptEntryId } } : {}) },
          },
          select: { entry: { select: { id: true, number: true, draftRef: true } } },
          orderBy: { createdAt: "asc" },
          take: 5,
        });
        for (const r of rows) out.push({ field, value, entryId: r.entry.id, number: r.entry.number ?? r.entry.draftRef });
      }
      return out;
    },
    async deleteAttachment(id) {
      await db.attachment.delete({ where: { id } });
    },
  };
  return store;
}

const serialSelect = { id: true, productId: true, serial: true, status: true, warehouseId: true, projectId: true, customerId: true, supplierId: true, reservedEntryId: true } as const;

type MovementRow = Prisma.StockMovementGetPayload<{ include: { entry: { select: { id: true; number: true; type: true; deletedAt: true } }; product: { select: { id: true; code: true; name: true } }; warehouse: { select: { id: true; code: true; name: true } } } }>;

function toMovement(r: MovementRow): MovementRecord {
  return {
    id: r.id,
    seq: r.seq.toString(),
    entryId: r.entryId,
    lineId: r.lineId,
    productId: r.productId,
    warehouseId: r.warehouseId,
    condition: r.condition,
    qtyChange: q3(r.qtyChange),
    unitCost: c4(r.unitCost),
    valueChange: m2(r.valueChange),
    balanceAfter: q3(r.balanceAfter),
    avgCostAfter: c4(r.avgCostAfter),
    postedAt: r.postedAt,
    entry: r.entry,
    product: r.product,
    warehouse: r.warehouse,
  };
}

export function prismaInventoryUnitOfWork(client: PrismaClient): InventoryUnitOfWork {
  return {
    store: prismaInventoryStore(client),
    // Generous timeouts: postings wait on row locks under concurrency rather than fail.
    // After every commit: tell readers of derived data (the dashboard cache) that stock changed.
    transaction: async (fn, opts) => {
      const result = await client.$transaction((tx) => fn(prismaInventoryStore(tx)), { timeout: opts?.timeoutMs ?? 30_000, maxWait: 15_000 });
      await publishDataChange("stock");
      return result;
    },
  };
}

