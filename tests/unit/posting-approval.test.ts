import { describe, expect, it } from "vitest";
import { canPostDirectly } from "@/modules/inventory/domain/rules";

const admin = { full: true, canCreate: true, canSeeCost: true };
const storeManager = { full: false, canCreate: true, canSeeCost: false };
const manager = { full: false, canCreate: true, canSeeCost: true };
const viewer = { full: false, canCreate: false, canSeeCost: true };
const off = { entriesNeedApproval: false, adminWriteOffNeedsApproval: false };
const on = { entriesNeedApproval: true, adminWriteOffNeedsApproval: false };

describe("canPostDirectly", () => {
  it("approval off: everyone who can create entries posts them", () => {
    for (const t of ["ISSUE_TO_PROJECT", "SALE", "RETURN_FROM_SITE", "RETURN_TO_SUPPLIER", "DAMAGE_WRITE_OFF", "TRANSFER"] as const) {
      expect(canPostDirectly(storeManager, t, off, false)).toBe(true);
      expect(canPostDirectly(manager, t, off, false)).toBe(true);
    }
    expect(canPostDirectly(viewer, "SALE", off, false)).toBe(false);
  });

  it("approval on: only inventory FULL posts directly", () => {
    expect(canPostDirectly(admin, "SALE", on, false)).toBe(true);
    expect(canPostDirectly(manager, "SALE", on, false)).toBe(false);
    expect(canPostDirectly(storeManager, "ISSUE_TO_PROJECT", on, false)).toBe(false);
  });

  it("GRNs whose cost the user can't see still go to an approver", () => {
    expect(canPostDirectly(storeManager, "GRN_IMPORT", off, true)).toBe(false);
    expect(canPostDirectly(storeManager, "GRN_LOCAL", off, false)).toBe(false);
    expect(canPostDirectly(storeManager, "GRN_LOCAL", off, true)).toBe(true); // prices come from the PO
    expect(canPostDirectly(manager, "GRN_IMPORT", off, false)).toBe(true);
  });

  it("write-offs need verification while that setting is on, even for an Admin", () => {
    const writeOffs = { ...off, adminWriteOffNeedsApproval: true };
    expect(canPostDirectly(admin, "DAMAGE_WRITE_OFF", writeOffs, false)).toBe(false);
    expect(canPostDirectly(storeManager, "DAMAGE_WRITE_OFF", writeOffs, false)).toBe(false);
    expect(canPostDirectly(storeManager, "SALE", writeOffs, false)).toBe(true);
  });
});
