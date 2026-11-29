import { beforeEach, describe, expect, it } from "vitest";
import * as catalogsRoute from "@/app/api/v1/catalogs/route";
import * as catalogRoute from "@/app/api/v1/catalogs/[id]/route";
import * as productsRoute from "@/app/api/v1/products/route";
import * as productRoute from "@/app/api/v1/products/[id]/route";
import * as restoreRoute from "@/app/api/v1/products/[id]/restore/route";
import * as byCodeRoute from "@/app/api/v1/products/by-code/[code]/route";
import * as entriesRoute from "@/app/api/v1/stock-entries/route";
import * as deleteEntryRoute from "@/app/api/v1/stock-entries/[id]/delete/route";
import { fiscalYear } from "@/modules/inventory/domain/numbering";
import { call } from "../helpers/http";
import { resetDatabase } from "../helpers/db";
import { adminToken } from "../helpers/fixtures";
import { action, balance, createEntry, grn, key, post, prisma, product, userToken, wh } from "../helpers/inventory";

let token: string;
let A: string;
const FY = fiscalYear(new Date(`${new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Dhaka" }).format(new Date())}T00:00:00Z`));

beforeEach(async () => {
  await resetDatabase();
  token = await adminToken();
  A = await wh("A");
});

const deleteProduct = (id: string, t = token) => call(productRoute.DELETE, "DELETE", `/products/${id}`, { token: t, params: { id }, headers: { "Idempotency-Key": key() } });
const restoreProduct = (id: string, t = token) => call(restoreRoute.POST, "POST", `/products/${id}/restore`, { token: t, params: { id }, headers: { "Idempotency-Key": key() } });
const listProducts = (query: Record<string, string> = {}, t = token) => call(productsRoute.GET, "GET", "/products", { token: t, query: { pageSize: 100, ...query } });
const deleteEntry = (id: string, reason?: string, t = token) => action(deleteEntryRoute, id, t, reason === undefined ? {} : { reason });
const listEntries = (query: Record<string, string> = {}, t = token) => call(entriesRoute.GET, "GET", "/stock-entries", { token: t, query: { pageSize: 100, ...query } });
const writeOff = (productId: string, qty: number) => post(token, { type: "DAMAGE_WRITE_OFF", warehouseId: A, reason: "Broken", lines: [{ productId, qty }] });

describe("deleting a product", () => {
  it("removes a product no record uses, for good", async () => {
    const p = await product(token);
    const res = await deleteProduct(p.id);
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual({ mode: "REMOVED", code: p.code });
    expect(await prisma.product.findUnique({ where: { id: p.id } })).toBeNull();
    expect(await prisma.auditLog.count({ where: { action: "product.delete", entityId: p.id } })).toBe(1);
  });

  it("refuses while the product has stock", async () => {
    const p = await product(token);
    await grn(token, A, [{ productId: p.id, qty: 2, unitPrice: "100" }]);
    const res = await deleteProduct(p.id);
    expect(res.status).toBe(422);
    expect(res.body.error.details[0].code).toBe("PRODUCT_HAS_STOCK");
  });

  it("hides a used product with no stock, lists it under deleted, and restores it", async () => {
    const p = await product(token);
    await grn(token, A, [{ productId: p.id, qty: 2, unitPrice: "100" }]);
    await writeOff(p.id, 2);

    const res = await deleteProduct(p.id);
    expect(res.status).toBe(200);
    expect(res.body.data.mode).toBe("HIDDEN");
    const row = await prisma.product.findUniqueOrThrow({ where: { id: p.id } });
    expect(row.deletedAt).not.toBeNull();
    expect(row.status).toBe("DISCONTINUED");

    expect((await listProducts()).body.data.map((x: { id: string }) => x.id)).not.toContain(p.id);
    // Brand / category cards count live products only, but a hidden product still blocks removing them.
    const brand = await prisma.catalog.findUniqueOrThrow({ where: { id: row.catalogId } });
    const brands = (await call(catalogsRoute.GET, "GET", "/catalogs", { token })).body.data;
    expect(brands.find((c: { id: string }) => c.id === brand.id).productCount).toBe(0);
    const removeBrand = await call(catalogRoute.DELETE, "DELETE", `/catalogs/${brand.id}`, { token, params: { id: brand.id } });
    expect(removeBrand.status).toBe(422);
    const deleted = await listProducts({ deleted: "true" });
    expect(deleted.body.data.map((x: { id: string }) => x.id)).toEqual([p.id]);
    expect(deleted.body.data[0].deleted.at).toBeTruthy();
    expect((await call(byCodeRoute.GET, "GET", `/products/by-code/${p.code}`, { token, params: { code: p.code } })).status).toBe(404);
    // The product page still opens (its history is kept).
    expect((await call(productRoute.GET, "GET", `/products/${p.id}`, { token, params: { id: p.id } })).body.data.deleted).not.toBeNull();

    expect((await deleteProduct(p.id)).status).toBe(422);
    const back = await restoreProduct(p.id);
    expect(back.status).toBe(200);
    expect(back.body.data).toMatchObject({ status: "ACTIVE", deleted: null });
    expect((await listProducts()).body.data.map((x: { id: string }) => x.id)).toContain(p.id);
    expect((await restoreProduct(p.id)).status).toBe(422);
  });

  it("is for catalog FULL only", async () => {
    const p = await product(token);
    const store = await userToken(token, "Store Manager");
    expect((await deleteProduct(p.id, store.token)).status).toBe(403);
    expect((await listProducts({ deleted: "true" }, store.token)).status).toBe(403);
    expect(await prisma.product.findUnique({ where: { id: p.id } })).not.toBeNull();
  });
});

describe("deleting a stock entry", () => {
  it("removes a draft that never got a number", async () => {
    const p = await product(token);
    const res = await createEntry(token, { action: "draft", type: "GRN_LOCAL", warehouseId: A, supplierId: (await prisma.supplier.findFirstOrThrow()).id, lines: [{ productId: p.id, qty: 1, unitPrice: 10 }] });
    expect(res.status).toBe(201);
    const del = await deleteEntry(res.body.data.id);
    expect(del.status).toBe(200);
    expect(del.body.data.mode).toBe("REMOVED");
    expect(await prisma.stockEntry.findUnique({ where: { id: res.body.data.id } })).toBeNull();
  });

  it("reverses and hides a posted GRN; the number is not reused", async () => {
    const p = await product(token);
    const e = await grn(token, A, [{ productId: p.id, qty: 5, unitPrice: "100" }]);
    expect(e.number).toBe(`GRN-L-${FY}-0001`);

    const noReason = await deleteEntry(e.id);
    expect(noReason.status).toBe(400);

    const del = await deleteEntry(e.id, "Entered twice");
    expect(del.status).toBe(200);
    expect(del.body.data).toEqual({ mode: "HIDDEN", number: e.number });
    expect(await balance(p.id, "A")).toMatchObject({ onHand: "0.000" });

    const row = await prisma.stockEntry.findUniqueOrThrow({ where: { id: e.id }, include: { reversedBy: true } });
    expect(row.status).toBe("REVERSED");
    expect(row.deletedAt).not.toBeNull();
    expect(row.deleteReason).toBe("Entered twice");
    expect(row.reversedBy?.deletedAt).not.toBeNull();

    const visible = (await listEntries()).body.data.map((x: { id: string }) => x.id);
    expect(visible).not.toContain(e.id);
    expect(visible).not.toContain(row.reversedBy!.id);
    const deleted = (await listEntries({ deleted: "true" })).body.data;
    expect(deleted.map((x: { id: string }) => x.id).sort()).toEqual([e.id, row.reversedBy!.id].sort());
    expect(deleted.find((x: { id: string }) => x.id === e.id).actions.delete).toBe(false);

    const next = await grn(token, A, [{ productId: p.id, qty: 1, unitPrice: "100" }]);
    expect(next.number).toBe(`GRN-L-${FY}-0002`);
    expect((await deleteEntry(e.id, "Again")).status).toBe(422);
  });

  it("refuses when the stock has already been used", async () => {
    const p = await product(token);
    const e = await grn(token, A, [{ productId: p.id, qty: 5, unitPrice: "100" }]);
    await writeOff(p.id, 3);
    const del = await deleteEntry(e.id, "Wrong supplier");
    expect(del.status).toBe(422);
    expect(await balance(p.id, "A")).toMatchObject({ onHand: "2.000" });
    expect((await prisma.stockEntry.findUniqueOrThrow({ where: { id: e.id } })).deletedAt).toBeNull();
  });

  it("releases and hides a pending entry", async () => {
    const p = await product(token);
    await grn(token, A, [{ productId: p.id, qty: 5, unitPrice: "100" }]);
    const res = await createEntry(token, { action: "submit", type: "DAMAGE_WRITE_OFF", warehouseId: A, reason: "Broken", lines: [{ productId: p.id, qty: 2 }] });
    expect(res.status).toBe(201);
    expect(res.body.data.status).toBe("PENDING");
    expect(await balance(p.id, "A")).toMatchObject({ reserved: "2.000" });

    const del = await deleteEntry(res.body.data.id, "Not needed");
    expect(del.status).toBe(200);
    expect(del.body.data.mode).toBe("HIDDEN");
    expect(await balance(p.id, "A")).toEqual({ onHand: "5.000", reserved: "0.000" });
    const row = await prisma.stockEntry.findUniqueOrThrow({ where: { id: res.body.data.id } });
    expect(row.status).toBe("CANCELLED");
    expect(row.deletedAt).not.toBeNull();
  });

  it("is for inventory FULL only, and the reversal itself can't be deleted", async () => {
    const p = await product(token);
    const e = await grn(token, A, [{ productId: p.id, qty: 5, unitPrice: "100" }]);
    const store = await userToken(token, "Store Manager");
    expect((await deleteEntry(e.id, "Mistake", store.token)).status).toBe(403);
    expect((await listEntries({ deleted: "true" }, store.token)).status).toBe(403);

    await deleteEntry(e.id, "Mistake");
    const rev = await prisma.stockEntry.findFirstOrThrow({ where: { reversalOfId: e.id } });
    expect((await deleteEntry(rev.id, "Mistake")).status).toBe(422);
  });
});
