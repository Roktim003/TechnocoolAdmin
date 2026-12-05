import { d } from "./decimal";
import { InventoryErrors } from "./errors";
import type { Condition, EntryStatus, EntryType, ProjectStatus } from "./types";

export const EDITABLE: EntryStatus[] = ["DRAFT", "REJECTED"];
export const CANCELLABLE: EntryStatus[] = ["DRAFT", "PENDING", "REJECTED"];

/** Inventory settings that decide whether an entry can be posted without verification. */
export interface PostingSettings {
  entriesNeedApproval: boolean;
  adminWriteOffNeedsApproval: boolean;
}

/**
 * May this user post (or dispatch) an entry of this type directly, without verification?
 * - With "entries need approval" on, only inventory FULL; off, everyone who can create entries.
 * - A GRN whose cost the user can't enter (no seeCost) still goes to an approver: an imported one
 *   needs its duties / customs rate, a local one without a PO would have no price. A local GRN
 *   against a PO takes its prices from the PO.
 * - Write-offs go to an approver while "write-offs need verification" is on.
 * Opening stock (FULL only) is checked separately.
 */
export function canPostDirectly(user: { full: boolean; canCreate: boolean; canSeeCost: boolean }, type: EntryType, settings: PostingSettings, againstPo: boolean): boolean {
  if (type === "DAMAGE_WRITE_OFF" && settings.adminWriteOffNeedsApproval) return false;
  if (user.full) return true;
  if (settings.entriesNeedApproval || !user.canCreate) return false;
  if (!user.canSeeCost && (type === "GRN_IMPORT" || (type === "GRN_LOCAL" && !againstPo))) return false;
  return true;
}

/**
 * May this user review a submitted stock count (approve it, or send lines back for a recount)?
 * - Inventory FULL (Admin / Accounts) can always review and approve, even their own count.
 * - With "counts need approval" on: inventory APPROVE and not the person who submitted it.
 * - Off: everyone who can count (inventory CREATE), the submitter included.
 */
export function canReviewCount(user: { canCreate: boolean; canApprove: boolean; full?: boolean }, needsApproval: boolean, isSubmitter: boolean): boolean {
  if (user.full) return true;
  return needsApproval ? user.canApprove && !isSubmitter : user.canCreate;
}

/**
 * May this user finish and auto-approve a stock count in one step on submit (no separate verification)?
 * Inventory FULL (Admin / Accounts) posts counts directly without waiting for approval.
 */
export function canAutoApproveCount(user: { full: boolean }): boolean {
  return user.full;
}

export function assertEditable(status: EntryStatus): void {
  if (!EDITABLE.includes(status)) throw InventoryErrors.notEditable(status);
}

/** Issues need a project that is still being planned or built; returns only need it not closed. */
export function assertProjectStatus(type: EntryType, project: { code: string; status: ProjectStatus; isActive: boolean }): void {
  if (type === "ISSUE_TO_PROJECT" && !["PLANNING", "RUNNING"].includes(project.status)) {
    const why: Record<string, string> = {
      ON_HOLD: "materials can't be issued while it is on hold (resume it first)",
      COMPLETED: "materials can't be issued to a completed project (reopen it first)",
      CLOSED: "materials can't be issued to a closed project",
    };
    throw InventoryErrors.projectStatus(project.code, project.status, why[project.status] ?? "materials can only be issued to planning or running projects");
  }
  if (type === "RETURN_FROM_SITE" && project.status === "CLOSED") {
    throw InventoryErrors.projectStatus(project.code, project.status, "returns are not accepted for closed projects");
  }
  if (type === "ISSUE_TO_PROJECT" && !project.isActive) throw InventoryErrors.inactive("Project", project.code);
}

/** DAMAGED lines: only returns from site (goods coming back damaged) and outs that clear damaged stock. */
export function assertCondition(type: EntryType, condition: Condition): void {
  if (condition === "GOOD") return;
  if (["ISSUE_TO_PROJECT", "SALE", "TRANSFER"].includes(type)) throw InventoryErrors.damagedNotAllowed();
  if (!["RETURN_FROM_SITE", "DAMAGE_WRITE_OFF", "RETURN_TO_SUPPLIER"].includes(type)) throw InventoryErrors.conditionNotAllowed();
}

/** Discontinued products can still be returned, written off or sent back; nothing else. */
export function allowsDiscontinued(type: EntryType): boolean {
  return ["RETURN_FROM_SITE", "RETURN_TO_SUPPLIER", "DAMAGE_WRITE_OFF", "REVERSAL"].includes(type);
}

/** Serial-tracked lines need a whole quantity and exactly that many serials. */
export function assertSerialCount(code: string, qty: string, serials: string[]): void {
  const q = d(qty);
  if (!q.isInteger()) throw InventoryErrors.serialFractional(code);
  if (!q.eq(serials.length)) throw InventoryErrors.serialCount(code, q.toFixed(0), serials.length);
}

export function normalizeSerial(s: string): string {
  return s.trim().toUpperCase();
}

/** Available = on hand − reserved by others. */
export function available(onHand: string, reserved: string, ownReservation = "0"): string {
  return d(onHand).minus(d(reserved)).plus(d(ownReservation)).toFixed(3);
}
