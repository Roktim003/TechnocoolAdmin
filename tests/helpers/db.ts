import { prisma } from "@/shared/db/prisma";
import { deleteKeys } from "@/shared/redis/redis";
import { seed } from "../../prisma/seed";
import { TEST_ENV } from "../setup/test-env";

const TABLES = [
  "ReportScheduleRun",
  "ReportSchedule",
  "PurchaseOrderRevision",
  "PurchaseOrderLine",
  "PurchaseOrder",
  "PurchasingSettings",
  "StockCountSerial",
  "StockCountLine",
  "StockCount",
  "OpeningImport",
  "AlertSettings",
  "LowStockState",
  "Notification",
  "NotificationPreference",
  "NotificationType",
  "PushDevice",
  "EmailLog",
  "StockMovement",
  "SerialMovement",
  "EntryLineSerial",
  "SerialNumber",
  "StockReservation",
  "StockInTransit",
  "LandedCostCharge",
  "StockEntryLine",
  "StockEntry",
  "StockBalance",
  "ProductCost",
  "DocumentSequence",
  "InventorySettings",
  "Attachment",
  "ProjectCost",
  "ProjectStatusHistory",
  "Project",
  "Supplier",
  "Customer",
  "ProductPhoto", "Product", "Catalog", "Category", "Unit", "AuditLog", "LoginHistory", "RefreshToken", "IdempotencyKey", "UserWarehouse", "User", "RolePermission", "Role", "Warehouse"];

/**
 * A test-only role with what Accounts had before it became a full-access role: cost and profit
 * but no margin, approves stock, full reports and overheads. Tests that check permission limits use it.
 */
export const FINANCE_ROLE = {
  name: "Finance",
  permissions: { dashboard: "VIEW", catalog: "VIEW", inventory: "APPROVE", purchasing: "VIEW", projects: "VIEW", reports: "FULL", users: "NONE", overheads: "FULL" },
  flags: { seeCost: true, seeProfit: true, seeMargin: false },
} as const;

/** Empties every table and Redis key, then runs the real seed (warehouses, 4 roles, admin) and adds the Finance test role. */
export async function resetDatabase(): Promise<void> {
  await prisma.$executeRawUnsafe(`TRUNCATE TABLE ${TABLES.map((t) => `"${t}"`).join(", ")} RESTART IDENTITY CASCADE`);
  await deleteKeys("*");
  await seed(prisma, {
    adminUsername: TEST_ENV.ADMIN_USERNAME!,
    adminPassword: TEST_ENV.ADMIN_PASSWORD!,
    adminName: TEST_ENV.ADMIN_NAME!,
    bcryptRounds: Number(TEST_ENV.BCRYPT_ROUNDS),
  });
  await prisma.role.create({
    data: {
      name: FINANCE_ROLE.name,
      nameKey: FINANCE_ROLE.name.toLowerCase(),
      description: "Test role: the limits Accounts had before it got full access.",
      ...FINANCE_ROLE.flags,
      permissions: { create: Object.entries(FINANCE_ROLE.permissions).map(([module, level]) => ({ module: module as never, level: level as never })) },
    },
  });
}

export async function roleId(name: string): Promise<string> {
  return (await prisma.role.findFirstOrThrow({ where: { name } })).id;
}

export async function warehouseId(code: string): Promise<string> {
  return (await prisma.warehouse.findUniqueOrThrow({ where: { code } })).id;
}

export { prisma };
