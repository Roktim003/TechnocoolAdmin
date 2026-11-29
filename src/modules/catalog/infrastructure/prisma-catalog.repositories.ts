import { Prisma, type PrismaClient } from "@prisma/client";
import type { Db } from "@/shared/db/prisma";
import { toOrderBy } from "@/shared/pagination/list-query";
import { AuditService } from "@/modules/audit/application/audit.service";
import { prismaAuditRepository } from "@/modules/audit/infrastructure/prisma-audit.repository";
import type {
  CatalogRepos,
  CatalogRepository,
  CatalogUnitOfWork,
  CategoryRepository,
  PhotoRepository,
  ProductRepository,
  UnitRepository,
} from "../application/ports";
import type { ProductFilters } from "../application/dto";
import { DEFAULT_CATALOG_NAME, nameKey } from "../domain/rules";
import type { Product, ProductFields } from "../domain/types";

const dec = (v: string | null | undefined) => (v === null || v === undefined ? v : new Prisma.Decimal(v));
const money = (v: Prisma.Decimal) => v.toFixed(2);
const qty = (v: Prisma.Decimal | null) => (v === null ? null : v.toString());

/* ─────────────── catalogs / categories / units ─────────────── */

/** Counts live products only: deleted (hidden) ones are left out of the cards and lists. */
const withCount = { _count: { select: { products: { where: { deletedAt: null } } } } } as const;

function catalogRepository(db: Db): CatalogRepository {
  const map = ({ _count, nameKey: _k, ...c }: Prisma.CatalogGetPayload<{ include: typeof withCount }>) => ({ ...c, productCount: _count.products });
  return {
    async list() {
      return (await db.catalog.findMany({ include: withCount, orderBy: [{ sortOrder: "asc" }, { name: "asc" }] })).map(map);
    },
    async findById(id) {
      const c = await db.catalog.findUnique({ where: { id }, include: withCount });
      return c ? map(c) : null;
    },
    async findByNameKey(nameKey) {
      const c = await db.catalog.findUnique({ where: { nameKey }, include: withCount });
      return c ? map(c) : null;
    },
    async nameExists(nameKey, exceptId) {
      return (await db.catalog.count({ where: { nameKey, ...(exceptId ? { id: { not: exceptId } } : {}) } })) > 0;
    },
    async create(data) {
      return map(await db.catalog.create({ data, include: withCount }));
    },
    async update(id, data) {
      return map(await db.catalog.update({ where: { id }, data, include: withCount }));
    },
    async delete(id) {
      await db.catalog.delete({ where: { id } });
    },
    deletedProductCount(id) {
      return db.product.count({ where: { catalogId: id, deletedAt: { not: null } } });
    },
    async nextSortOrder() {
      // The default "Other" brand stays last: new brands go after the real ones.
      const max = await db.catalog.aggregate({ _max: { sortOrder: true }, where: { nameKey: { not: nameKey(DEFAULT_CATALOG_NAME) } } });
      return (max._max.sortOrder ?? 0) + 1;
    },
  };
}

function categoryRepository(db: Db): CategoryRepository {
  const map = ({ _count, nameKey: _k, ...c }: Prisma.CategoryGetPayload<{ include: typeof withCount }>) => ({ ...c, productCount: _count.products });
  return {
    async list() {
      return (await db.category.findMany({ include: withCount, orderBy: { name: "asc" } })).map(map);
    },
    async findById(id) {
      const c = await db.category.findUnique({ where: { id }, include: withCount });
      return c ? map(c) : null;
    },
    async findByNameKey(nameKey) {
      const c = await db.category.findUnique({ where: { nameKey }, include: withCount });
      return c ? map(c) : null;
    },
    async nameExists(nameKey, exceptId) {
      return (await db.category.count({ where: { nameKey, ...(exceptId ? { id: { not: exceptId } } : {}) } })) > 0;
    },
    async create(data) {
      return map(await db.category.create({ data, include: withCount }));
    },
    async update(id, data) {
      return map(await db.category.update({ where: { id }, data, include: withCount }));
    },
    async delete(id) {
      await db.category.delete({ where: { id } });
    },
    deletedProductCount(id) {
      return db.product.count({ where: { categoryId: id, deletedAt: { not: null } } });
    },
  };
}

function unitRepository(db: Db): UnitRepository {
  return {
    list: () => db.unit.findMany({ orderBy: { code: "asc" } }),
    findById: (id) => db.unit.findUnique({ where: { id } }),
    findByCode: (code) => db.unit.findUnique({ where: { code } }),
    async codeExists(code) {
      return (await db.unit.count({ where: { code } })) > 0;
    },
    create: (data) => db.unit.create({ data }),
    update: (id, data) => db.unit.update({ where: { id }, data }),
  };
}

/* ─────────────── products ─────────────── */

const productInclude = {
  catalog: { select: { id: true, name: true, isActive: true } },
  category: { select: { id: true, name: true, isActive: true } },
  unit: { select: { id: true, code: true, name: true } },
  purchaseUnit: { select: { id: true, code: true, name: true } },
  defaultSupplier: { select: { id: true, name: true } },
  createdBy: { select: { id: true, name: true } },
  updatedBy: { select: { id: true, name: true } },
  deletedBy: { select: { id: true, name: true } },
  photos: { orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }] },
} satisfies Prisma.ProductInclude;

type ProductRow = Prisma.ProductGetPayload<{ include: typeof productInclude }>;

function toProduct(row: ProductRow): Product {
  const { createdById: _c, updatedById: _u, deletedById: _d, ...rest } = row;
  return {
    ...rest,
    purchaseCost: money(row.purchaseCost),
    sellingPrice: money(row.sellingPrice),
    priceCurrency: row.priceCurrency === "USD" ? "USD" : "BDT",
    usdRate: row.usdRate ? row.usdRate.toFixed(4) : null,
    purchaseCostUsd: row.purchaseCostUsd ? money(row.purchaseCostUsd) : null,
    sellingPriceUsd: row.sellingPriceUsd ? money(row.sellingPriceUsd) : null,
    purchaseUnitFactor: qty(row.purchaseUnitFactor),
    minStockLevel: qty(row.minStockLevel),
  };
}

function toData(f: Partial<ProductFields>) {
  return {
    ...f,
    ...(f.purchaseCost !== undefined ? { purchaseCost: dec(f.purchaseCost) } : {}),
    ...(f.sellingPrice !== undefined ? { sellingPrice: dec(f.sellingPrice) } : {}),
    ...(f.usdRate !== undefined ? { usdRate: dec(f.usdRate) } : {}),
    ...(f.purchaseCostUsd !== undefined ? { purchaseCostUsd: dec(f.purchaseCostUsd) } : {}),
    ...(f.sellingPriceUsd !== undefined ? { sellingPriceUsd: dec(f.sellingPriceUsd) } : {}),
    ...(f.purchaseUnitFactor !== undefined ? { purchaseUnitFactor: dec(f.purchaseUnitFactor) } : {}),
    ...(f.minStockLevel !== undefined ? { minStockLevel: dec(f.minStockLevel) } : {}),
  } as Prisma.ProductUncheckedUpdateInput;
}

function productWhere(filters: ProductFilters, q?: string): Prisma.ProductWhereInput {
  return {
    ...(filters.catalogId ? { catalogId: filters.catalogId } : {}),
    ...(filters.categoryId ? { categoryId: filters.categoryId } : {}),
    ...(filters.status ? { status: filters.status } : {}),
    ...(filters.source ? { source: filters.source } : {}),
    ...(filters.trackSerial !== undefined ? { trackSerial: filters.trackSerial } : {}),
    deletedAt: filters.deleted ? { not: null } : null,
    ...(q
      ? {
          OR: [
            { name: { contains: q, mode: "insensitive" } },
            { code: { contains: q, mode: "insensitive" } },
            { model: { contains: q, mode: "insensitive" } },
            { barcode: { contains: q, mode: "insensitive" } },
          ],
        }
      : {}),
  };
}

function productRepository(db: Db): ProductRepository {
  return {
    async findById(id) {
      const r = await db.product.findUnique({ where: { id }, include: productInclude });
      return r ? toProduct(r) : null;
    },
    // Scanning / typing a code finds only products that aren't deleted.
    async findByCode(code) {
      const r = await db.product.findFirst({ where: { code, deletedAt: null }, include: productInclude });
      return r ? toProduct(r) : null;
    },
    async findByBarcode(barcode) {
      const r = await db.product.findFirst({ where: { barcode, deletedAt: null }, include: productInclude });
      return r ? toProduct(r) : null;
    },
    async codeExists(code) {
      return (await db.product.count({ where: { code } })) > 0;
    },
    async barcodeExists(barcode, exceptId) {
      return (await db.product.count({ where: { barcode, ...(exceptId ? { id: { not: exceptId } } : {}) } })) > 0;
    },
    async existingCodes(codes) {
      if (!codes.length) return [];
      return (await db.product.findMany({ where: { code: { in: codes } }, select: { code: true } })).map((p) => p.code);
    },
    async existingBarcodes(barcodes) {
      if (!barcodes.length) return [];
      return (await db.product.findMany({ where: { barcode: { in: barcodes } }, select: { barcode: true } })).map((p) => p.barcode!);
    },
    async list(query) {
      const where = productWhere(query.filters, query.q);
      const [rows, total] = await Promise.all([
        db.product.findMany({ where, include: productInclude, orderBy: [...toOrderBy(query.sort), { id: "asc" }], skip: query.skip, take: query.take }),
        db.product.count({ where }),
      ]);
      return { items: rows.map(toProduct), total };
    },
    async listAll({ filters, q, sort, limit }) {
      const rows = await db.product.findMany({ where: productWhere(filters, q), include: productInclude, orderBy: [...toOrderBy(sort), { id: "asc" }], take: limit });
      return rows.map(toProduct);
    },
    async create(data) {
      const r = await db.product.create({ data: toData(data) as Prisma.ProductUncheckedCreateInput, include: productInclude });
      return toProduct(r);
    },
    async update(id, data) {
      return toProduct(await db.product.update({ where: { id }, data: toData(data), include: productInclude }));
    },
    async setStatus(id, status, actorId) {
      return toProduct(
        await db.product.update({
          where: { id },
          data: { status, discontinuedAt: status === "DISCONTINUED" ? new Date() : null, updatedById: actorId },
          include: productInclude,
        }),
      );
    },
    async usage(id) {
      const where = { productId: id };
      const [lines, moves, serials, countLines, poLines, reservations, transit, balances] = await Promise.all([
        db.stockEntryLine.count({ where }),
        db.stockMovement.count({ where }),
        db.serialNumber.count({ where }),
        db.stockCountLine.count({ where }),
        db.purchaseOrderLine.count({ where }),
        db.stockReservation.count({ where }),
        db.stockInTransit.count({ where: { productId: id, qty: { gt: 0 } } }),
        db.stockBalance.findMany({ where, select: { qtyOnHand: true, qtyReserved: true } }),
      ]);
      return {
        used: lines + moves + serials + countLines + poLines + reservations > 0 || transit > 0,
        onHand: balances.some((b) => !b.qtyOnHand.isZero()),
        reserved: reservations > 0 || balances.some((b) => !b.qtyReserved.isZero()),
        inTransit: transit > 0,
      };
    },
    async removeUnused(id) {
      const photos = await db.productPhoto.findMany({ where: { productId: id }, select: { storageKey: true, thumbnailKey: true } });
      await db.productPhoto.deleteMany({ where: { productId: id } });
      await db.productCost.deleteMany({ where: { productId: id } });
      await db.stockBalance.deleteMany({ where: { productId: id } });
      await db.stockInTransit.deleteMany({ where: { productId: id } });
      await db.product.delete({ where: { id } });
      return { fileKeys: photos.flatMap((p) => [p.storageKey, p.thumbnailKey]) };
    },
    async setDeleted(id, deletedById, actorId) {
      const now = new Date();
      return toProduct(
        await db.product.update({
          where: { id },
          data: deletedById
            ? { deletedAt: now, deletedById, status: "DISCONTINUED", discontinuedAt: now, updatedById: actorId }
            : { deletedAt: null, deletedById: null, status: "ACTIVE", discontinuedAt: null, updatedById: actorId },
          include: productInclude,
        }),
      );
    },
  };
}

/* ─────────────── photos ─────────────── */

function photoRepository(db: Db): PhotoRepository {
  return {
    listForProduct: (productId) => db.productPhoto.findMany({ where: { productId }, orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }] }),
    findById: (productId, photoId) => db.productPhoto.findFirst({ where: { id: photoId, productId } }),
    create: (data) => db.productPhoto.create({ data }),
    async delete(photoId) {
      await db.productPhoto.delete({ where: { id: photoId } });
    },
    async arrange(productId, orderedIds, primaryId) {
      for (const [i, id] of orderedIds.entries()) {
        await db.productPhoto.update({ where: { id }, data: { sortOrder: i, isPrimary: id === primaryId } });
      }
    },
  };
}

export function createCatalogRepos(db: Db): CatalogRepos {
  return {
    catalogs: catalogRepository(db),
    categories: categoryRepository(db),
    units: unitRepository(db),
    products: productRepository(db),
    photos: photoRepository(db),
    suppliers: {
      findById: (id) => db.supplier.findUnique({ where: { id }, select: { id: true, name: true, isActive: true } }),
      findByNameKey: (nameKey) => db.supplier.findUnique({ where: { nameKey }, select: { id: true, name: true, isActive: true } }),
    },
    audit: new AuditService(prismaAuditRepository(db)),
  };
}

export function prismaCatalogUnitOfWork(client: PrismaClient): CatalogUnitOfWork {
  return {
    repos: createCatalogRepos(client),
    transaction: (fn, opts) => client.$transaction((tx) => fn(createCatalogRepos(tx)), { timeout: opts?.timeoutMs ?? 10_000, maxWait: 10_000 }),
  };
}
