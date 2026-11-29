"use client";

import { useEffect, useMemo, useState, type FormEvent } from "react";
import { SelectField, TextAreaField, TextField } from "@/components/ui/Field";
import { FormProblems } from "@/components/ui/FormProblems";
import { Modal } from "@/components/ui/Modal";
import { Notification } from "@/components/ui/Notification";
import { api, ApiError, errorMessage } from "@/lib/api-client";
import { collect, rules } from "@/lib/validation";
import styles from "./catalog.module.css";

type StockType = "GRN_LOCAL" | "OPENING";
type PostingMode = "POSTED_IMMEDIATELY" | "DISPATCHED_IMMEDIATELY" | "PENDING_VERIFICATION";

interface Warehouse {
  id: string;
  code: string;
  name: string;
  isActive: boolean;
  /** Only from GET /opening-stock/warehouses (inventory FULL). */
  openingLocked?: boolean;
}

export interface AddStockProduct {
  id: string;
  code: string;
  unitCode: string;
  trackSerial: boolean;
  /** BDT purchase cost: the unit cost suggested for the new stock. */
  purchaseCost?: string;
}

const LABELS: Record<string, string> = { warehouseId: "Warehouse", supplierId: "Supplier", qty: "Quantity", unitPrice: "Unit cost", serials: "Serial numbers", notes: "Note" };

const serialList = (text: string) =>
  text
    .split(/[\n,]+/)
    .map((s) => s.trim().toUpperCase())
    .filter(Boolean);

/**
 * "Add stock" on the product page: a one-line stock entry, a purchase receipt (GRN · Local) or
 * opening stock (inventory FULL), posted through the same POST /stock-entries as Stock in / out,
 * so every posting rule applies. The server's preview (calculate) says whether the user may post
 * it directly or must submit it for verification; the button follows it.
 */
export function AddStockModal({
  open,
  onClose,
  onDone,
  product,
  canOpening,
}: {
  open: boolean;
  onClose: () => void;
  /** Called with the entry number and whether it was posted (else submitted for verification). */
  onDone: (result: { id: string; number: string; posted: boolean }) => void;
  product: AddStockProduct;
  /** inventory FULL: may add opening stock. */
  canOpening: boolean;
}) {
  const [type, setType] = useState<StockType>("GRN_LOCAL");
  const [warehouses, setWarehouses] = useState<Warehouse[] | null>(null);
  const [suppliers, setSuppliers] = useState<{ id: string; code: string; name: string }[]>([]);
  const [v, setV] = useState({ warehouseId: "", supplierId: "", qty: "", unitPrice: product.purchaseCost && product.purchaseCost !== "0.00" ? product.purchaseCost : "", serials: "", notes: "" });
  const [attempt, setAttempt] = useState(false);
  const [serverErrors, setServerErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [mode, setMode] = useState<PostingMode | null>(null);
  // One key per opening of the window: a double click or a retry posts once.
  const idempotencyKey = useMemo(() => (open ? `add-stock-${crypto.randomUUID()}` : ""), [open]);

  useEffect(() => {
    if (!open) return;
    setAttempt(false);
    setServerErrors({});
    setFormError(null);
    // Opening stock needs the lock state of each warehouse (FULL only); everyone else gets their own warehouses.
    const load = canOpening
      ? api<{ data: Warehouse[] }>("/opening-stock/warehouses")
      : api<{ data: Warehouse[] }>("/warehouses");
    load
      .then((r) => {
        const usable = r.data.filter((w) => w.isActive);
        setWarehouses(usable);
        setV((prev) => (prev.warehouseId || usable.length !== 1 ? prev : { ...prev, warehouseId: usable[0]!.id }));
      })
      .catch((err) => setFormError(errorMessage(err)));
    api<{ data: { id: string; code: string; name: string }[] }>("/suppliers", { query: { isActive: "true", pageSize: 100 } })
      .then((r) => setSuppliers(r.data))
      .catch(() => setSuppliers([]));
  }, [open, canOpening]);

  const warehouse = warehouses?.find((w) => w.id === v.warehouseId);
  const openingLocked = type === "OPENING" && !!warehouse?.openingLocked;
  const serials = serialList(v.serials);
  const qtyProblem = rules.required(v.qty, "the quantity") ?? rules.qty(v.qty, { positive: true, whole: product.trackSerial });

  // Same rules as the stock entry (LineInputSchema / the posting checks); every problem at once.
  const problems = collect(
    ["warehouseId", rules.chosen(v.warehouseId, "a warehouse") ?? (openingLocked ? "Opening stock is locked for this warehouse. Add a purchase instead." : undefined)],
    ["supplierId", type === "GRN_LOCAL" ? rules.chosen(v.supplierId, "the supplier") : undefined],
    ["qty", qtyProblem],
    ["unitPrice", rules.required(v.unitPrice, "the unit cost") ?? rules.rate(v.unitPrice)],
    [
      "serials",
      product.trackSerial && !qtyProblem
        ? serials.length !== Number(v.qty)
          ? `Enter ${Number(v.qty)} serial number${Number(v.qty) === 1 ? "" : "s"} (${serials.length} entered).`
          : new Set(serials).size !== serials.length
            ? "A serial number is entered twice."
            : undefined
        : undefined,
    ],
    ["notes", rules.maxLength(v.notes, 2000)],
  );
  const shown: Record<string, string | undefined> = { ...serverErrors, ...(attempt ? problems : {}) };

  const body = (action: "post" | "submit" | null) => ({
    ...(action ? { action } : {}),
    type,
    warehouseId: v.warehouseId,
    ...(type === "GRN_LOCAL" ? { supplierId: v.supplierId } : {}),
    notes: v.notes.trim() || "Added from the product page.",
    lines: [{ productId: product.id, qty: v.qty.trim(), unitPrice: v.unitPrice.trim(), ...(product.trackSerial ? { serials } : {}) }],
  });

  // Ask the server whether this can be posted directly (the button says Post or Submit for verification).
  const ready = !Object.keys(problems).length;
  const preview = ready ? JSON.stringify(body(null)) : "";
  useEffect(() => {
    if (!open || !preview) return setMode(null);
    const t = setTimeout(() => {
      api<{ data: { postingMode: PostingMode } }>("/stock-entries/calculate", { method: "POST", body: JSON.parse(preview) })
        .then((r) => setMode(r.data.postingMode))
        .catch(() => setMode(null));
    }, 300);
    return () => clearTimeout(t);
  }, [open, preview]);
  const needsVerification = mode === "PENDING_VERIFICATION";

  const set = (key: keyof typeof v) => (e: { target: { value: string } }) => {
    const value = e.target.value;
    setV((prev) => ({ ...prev, [key]: value }));
    if (serverErrors[key]) setServerErrors((prev) => ({ ...prev, [key]: "" }));
  };

  async function submit(e: FormEvent) {
    e.preventDefault();
    setAttempt(true);
    setFormError(null);
    if (!ready) return;
    setSaving(true);
    try {
      const r = await api<{ data: { id: string; number: string | null; displayNumber?: string; status: string } }>("/stock-entries", {
        method: "POST",
        body: body(needsVerification ? "submit" : "post"),
        headers: { "Idempotency-Key": idempotencyKey },
      });
      onDone({ id: r.data.id, number: r.data.number ?? r.data.displayNumber ?? "", posted: r.data.status === "POSTED" });
    } catch (err) {
      // Line errors come back as lines.0.qty etc.: put them on the matching field.
      const fields = err instanceof ApiError ? Object.fromEntries(Object.entries(err.fieldErrors()).map(([k, m]) => [k.replace(/^lines\.0\./, ""), m])) : {};
      setServerErrors(fields);
      setFormError(Object.keys(fields).some((k) => k in LABELS) ? "Some details need fixing. The fields are marked in red." : errorMessage(err));
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal
      open={open}
      title="Add stock"
      label={product.code}
      onClose={onClose}
      onSubmit={submit}
      submitting={saving}
      primaryText={saving ? "Saving…" : needsVerification ? "Submit for verification" : type === "OPENING" ? "Post opening stock" : "Post receipt"}
    >
      {formError ? (
        <Notification kind="error" onClose={() => setFormError(null)}>
          {formError}
        </Notification>
      ) : null}
      {attempt && !ready ? <FormProblems problems={problems} labels={LABELS} /> : null}
      <div className={styles.addStock}>
        {canOpening ? (
          <div className={styles.currency} role="radiogroup" aria-label="Type of stock">
            {(["GRN_LOCAL", "OPENING"] as const).map((t) => (
              <button key={t} type="button" role="radio" aria-checked={type === t} className={`${styles.currencyOption} ${type === t ? styles.currencySelected : ""}`} onClick={() => setType(t)}>
                {t === "GRN_LOCAL" ? "Purchase" : "Opening stock"}
              </button>
            ))}
          </div>
        ) : null}
        <p className={styles.sectionHelp}>
          {type === "GRN_LOCAL"
            ? "Goods bought locally from a supplier: posts a purchase receipt (GRN · Local). For imports or receipts against a purchase order, use Stock in / out."
            : "Stock you already had before using the system: posts an opening stock entry."}
        </p>
        <SelectField searchable label="Warehouse *" value={v.warehouseId} onChange={set("warehouseId")} error={shown.warehouseId}>
          <option value="">{warehouses === null ? "Loading…" : "Choose a warehouse"}</option>
          {(warehouses ?? []).map((w) => (
            <option key={w.id} value={w.id}>
              {w.name}
              {type === "OPENING" && w.openingLocked ? " (opening locked)" : ""}
            </option>
          ))}
        </SelectField>
        {type === "GRN_LOCAL" ? (
          <SelectField searchable label="Supplier *" value={v.supplierId} onChange={set("supplierId")} error={shown.supplierId}>
            <option value="">Choose the supplier</option>
            {suppliers.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name} ({s.code})
              </option>
            ))}
          </SelectField>
        ) : null}
        <div className={styles.grid}>
          <TextField label={`Quantity (${product.unitCode}) *`} kind="qty" value={v.qty} onChange={set("qty")} error={shown.qty} />
          <TextField label="Unit cost (BDT) *" kind="rate" value={v.unitPrice} onChange={set("unitPrice")} error={shown.unitPrice} placeholder="0.00" helper="Cost of one unit; sets the stock value." />
        </div>
        {product.trackSerial ? (
          <TextAreaField label="Serial numbers *" value={v.serials} onChange={set("serials")} error={shown.serials} rows={3} helper="One per line (or separated by commas): exactly as many as the quantity." />
        ) : null}
        <TextField label="Note" value={v.notes} onChange={set("notes")} error={shown.notes} placeholder="e.g. invoice number" />
        {needsVerification ? <p className={styles.note}>This entry needs verification: an approver posts it, then the stock goes up.</p> : null}
      </div>
    </Modal>
  );
}
