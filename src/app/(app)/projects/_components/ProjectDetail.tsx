"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/Button";
import { SelectField, TextAreaField } from "@/components/ui/Field";
import { FormProblems } from "@/components/ui/FormProblems";
import { Modal } from "@/components/ui/Modal";
import { Notification } from "@/components/ui/Notification";
import { Tabs } from "@/components/ui/Tabs";
import { Tag } from "@/components/ui/Tag";
import { api, ApiError, errorMessage } from "@/lib/api-client";
import { PdfViewer, type PdfRequest } from "@/components/ui/PdfViewer";
import { waitForDocument } from "@/lib/documents";
import { collect, revealProblems, rules } from "@/lib/validation";
import { formatMoney } from "@/shared/time/format";
import { newKey } from "../../stock/_components/types";
import { ActivityTab, CostsTab, DocumentsTab, MaterialTab, MovementsTab, reasonProblem } from "./ProjectTabs";
import { PROJECT_STATUS_LABEL, PROJECT_STATUS_TAG, type ProjectDto, type ProjectsCaps } from "./types";
import styles from "./projects.module.css";

type TabKey = "material" | "movements" | "costs" | "documents" | "activity";
const TABS: TabKey[] = ["material", "movements", "costs", "documents", "activity"];

export function ProjectDetail({ caps, initial, saved, initialTab }: { caps: ProjectsCaps; initial: ProjectDto; saved: boolean; initialTab: string | null }) {
  const router = useRouter();
  const [p, setP] = useState(initial);
  const [tab, setTab] = useState<TabKey>(TABS.includes(initialTab as TabKey) ? (initialTab as TabKey) : "material");
  const [notice, setNotice] = useState<{ kind: "success" | "error" | "info"; title?: string; message: string } | null>(saved ? { kind: "success", message: "Project saved." } : null);
  const [pdfReq, setPdfReq] = useState<PdfRequest | null>(null);
  const closePdf = useCallback(() => setPdfReq(null), []);
  const [costCount, setCostCount] = useState<number | null>(null);
  const [statusOpen, setStatusOpen] = useState(false);
  const [toStatus, setToStatus] = useState("");
  const [reason, setReason] = useState("");
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [statusAttempt, setStatusAttempt] = useState(false);
  const statusRef = useRef<HTMLDivElement>(null);
  const keyRef = useRef(newKey());

  useEffect(() => {
    if (saved) {
      const url = new URL(window.location.href);
      url.searchParams.delete("saved");
      window.history.replaceState(null, "", url);
    }
  }, [saved]);

  /** Re-reads the project (tiles) after a cost is added / voided. */
  const refresh = useCallback(async () => {
    try {
      setP((await api<{ data: ProjectDto }>(`/projects/${initial.id}`)).data);
    } catch {
      /* keep the old figures */
    }
  }, [initial.id]);

  const change = (k: TabKey) => {
    setTab(k);
    const url = new URL(window.location.href);
    url.searchParams.set("tab", k);
    window.history.replaceState(null, "", url);
  };

  const transitions = p.actions.transitions;
  const chosen = transitions.find((t) => t.toStatus === toStatus);

  // Browser-side checks (same rules as the server's ChangeStatusSchema + required-reason transitions).
  const statusProblems = collect(["toStatus", rules.chosen(toStatus, "the new status")], ["reason", reasonProblem(reason, !!chosen?.reasonRequired)]);
  const statusErrors = { ...fieldErrors, ...(statusAttempt ? statusProblems : {}) };

  async function changeStatus() {
    setStatusAttempt(true);
    if (Object.keys(statusProblems).length) return revealProblems(statusRef.current?.parentElement);
    setBusy("status");
    setFieldErrors({});
    try {
      const r = await api<{ data: ProjectDto }>(`/projects/${p.id}/status`, { method: "POST", body: { toStatus, ...(reason.trim() ? { reason: reason.trim() } : {}) }, headers: { "Idempotency-Key": keyRef.current } });
      setP(r.data);
      setStatusOpen(false);
      setReason("");
      setNotice({ kind: "success", message: `Status changed to ${PROJECT_STATUS_LABEL[r.data.status].toLowerCase()}.` });
      router.refresh();
    } catch (err) {
      if (err instanceof ApiError && Object.keys(err.fieldErrors()).length) setFieldErrors(err.fieldErrors());
      else {
        setStatusOpen(false);
        setNotice({ kind: "error", title: "Status not changed", message: errorMessage(err) });
      }
    } finally {
      keyRef.current = newKey();
      setBusy(null);
    }
  }

  /** Opens the PDF viewer; it shows a loader while the worker renders the document. */
  function pdf() {
    setPdfReq({
      title: "Cost statement",
      subtitle: p.code,
      load: async (signal) => {
        const job = (await api<{ data: { jobId: string } }>(`/projects/${p.id}/documents`, { method: "POST" })).data;
        return waitForDocument(job.jobId, `${p.code}-cost-statement.pdf`, signal);
      },
    });
  }

  /** Opens the spreadsheet viewer with the Excel (.xlsx) cost statement and a download action. */
  function excel() {
    setPdfReq({
      title: "Cost statement",
      subtitle: p.code,
      format: "xlsx",
      load: async () => ({
        url: `/api/v1/projects/${p.id}/cost-statement/export`,
        fileName: `${p.code}-cost-statement.xlsx`,
      }),
    });
  }

  const s = p.summary;
  // Overhead access: the API sends fullCost (and margin on full cost); otherwise today's direct-cost tiles.
  const full = s.fullCost !== undefined;
  const used = s.costUsedPercent ? Number(s.costUsedPercent) : null;
  const engineer = p.siteEngineer?.name ?? p.siteEngineerName;
  const stockLink = (type: string) => `/stock?tab=new&type=${type}&project=${p.id}${p.defaultWarehouse ? `&warehouse=${p.defaultWarehouse.id}` : ""}`;

  return (
    <>
      <Link href="/projects" className={styles.back}>
        ← All projects
      </Link>

      <div className={styles.headerTile}>
        <div className={styles.headerTop}>
          <div>
            <div className={styles.cardTop} style={{ justifyContent: "flex-start" }}>
              <span className={styles.code}>{p.code}</span>
              <Tag kind={PROJECT_STATUS_TAG[p.status]}>{PROJECT_STATUS_LABEL[p.status]}</Tag>
              {p.isActive ? null : <Tag kind="gray">Inactive</Tag>}
            </div>
            <h1 className={styles.title}>{p.name}</h1>
            <div className={styles.meta}>
              {p.clientName ?? "—"}
              {p.siteAddress ? ` · ${p.siteAddress}` : ""}
            </div>
          </div>
          <div className={styles.actions}>
            {p.actions.issueMaterial ? (
              <Link href={stockLink("ISSUE_TO_PROJECT")}>
                <Button>Issue material</Button>
              </Link>
            ) : null}
            {p.actions.returnMaterial ? (
              <Link href={stockLink("RETURN_FROM_SITE")}>
                <Button kind="secondary">Return from site</Button>
              </Link>
            ) : null}
            {transitions.length ? (
              <Button
                kind="secondary"
                onClick={() => {
                  setToStatus(transitions[0]!.toStatus);
                  setReason("");
                  setFieldErrors({});
                  setStatusAttempt(false);
                  setStatusOpen(true);
                }}
              >
                Change status
              </Button>
            ) : null}
            {p.actions.edit ? (
              <Link href={`/projects/${p.id}/edit`}>
                <Button kind="secondary">Edit project</Button>
              </Link>
            ) : null}
            {p.actions.costStatement ? (
              <>
                <Button kind="secondary" onClick={pdf} disabled={!!pdfReq}>
                  Cost statement PDF
                </Button>
                <Button kind="secondary" onClick={excel} disabled={!!pdfReq}>
                  Cost statement Excel
                </Button>
              </>
            ) : null}
            <PdfViewer request={pdfReq} onClose={closePdf} />
          </div>
        </div>
        <dl className={styles.info}>
          <Info label="Client contact">{p.clientContactPerson}</Info>
          <Info label="Phone">{p.clientPhone}</Info>
          <Info label="Project type">{p.projectTypeLabel}</Info>
          <Info label="Site engineer">{engineer}</Info>
          <Info label="Supplying warehouse">{p.defaultWarehouse?.name}</Info>
          <Info label="Start → expected end">{p.startDate || p.expectedEndDate ? `${p.startDate ?? "—"} → ${p.expectedEndDate ?? "—"}` : null}</Info>
          {p.actualEndDate ? <Info label="Completed on">{p.actualEndDate}</Info> : null}
          {p.status === "CLOSED" ? <Info label="Closed">{`${p.closedBy?.name ?? ""} · ${p.closeReason ?? ""}`}</Info> : null}
        </dl>
      </div>

      <div style={{ display: "grid", gap: "var(--space-4)", marginBottom: "var(--space-5)" }}>
        {notice ? (
          <Notification kind={notice.kind} title={notice.title} onClose={() => setNotice(null)}>
            {notice.message}
          </Notification>
        ) : null}
        {!p.actions.issueMaterial && caps.canIssue ? (
          <Notification kind="info">
            {p.status === "PLANNING" || p.status === "RUNNING"
              ? "This project is inactive, so material can't be issued to it."
              : `Material can't be issued to a project that is ${PROJECT_STATUS_LABEL[p.status].toLowerCase()}. ${p.status === "CLOSED" ? "Returns from site aren't accepted either." : "Returns from site are still allowed until it is Closed."}`}
          </Notification>
        ) : null}
      </div>

      {caps.seeCost && s.totalCost !== undefined ? (
        <div className={styles.tiles}>
          <Tile label="Material cost" value={s.netMaterialCost} />
          <Tile label="Labour" value={s.labourCost} />
          <Tile label="Transport" value={s.transportCost} />
          <Tile label="Other" value={s.otherCost} />
          {full ? (
            <>
              <Tile label="Store charge" value={s.storeChargeCost} />
              <Tile label="Holding cost" value={s.holdingCost} />
              <Tile label="Established cost" value={s.establishmentCost} />
              <Tile label="Direct cost" value={s.directCost} />
              <Tile label="Overheads" value={s.overheadCost} />
              <Tile label="Full cost" value={s.fullCost} total full />
            </>
          ) : (
            <Tile label="Total cost" value={s.totalCost} total />
          )}
          {s.contractValue !== undefined ? (
            <>
              <Tile label="Contract value" value={s.contractValue} />
              <div className={styles.tile}>
                <div className={styles.figLabel}>{full ? "Margin (full cost)" : "Margin"}</div>
                <div className={`${styles.tileValue} ${s.margin?.startsWith("-") ? styles.negative : ""}`}>{s.margin === null || s.margin === undefined ? "—" : formatMoney(s.margin)}</div>
                <div className={styles.meta}>{s.marginPercent ? `${s.marginPercent}% of contract` : "No contract value"}</div>
                {full && s.directMargin !== undefined && s.directMargin !== null ? (
                  <div className={styles.meta}>
                    Direct margin <span className={s.directMargin.startsWith("-") ? styles.negative : undefined}>{formatMoney(s.directMargin)}</span>
                    {s.directMarginPercent ? ` (${s.directMarginPercent}%)` : ""}
                  </div>
                ) : null}
              </div>
            </>
          ) : null}
        </div>
      ) : null}
      {used !== null ? (
        <div className={styles.usage} aria-label="Cost used versus contract value">
          <div className={styles.usageHead}>
            <span>{full ? "Full cost used vs contract" : "Cost used vs contract"}</span>
            <strong>{s.costUsedPercent}%</strong>
          </div>
          <div className={styles.track}>
            <div className={`${styles.fill} ${used >= 100 ? styles.fillOver : used >= 90 ? styles.fillWarn : ""}`} style={{ width: `${Math.min(100, Math.max(0, used))}%` }} />
          </div>
        </div>
      ) : null}

      <Tabs
        label="Project sections"
        selected={tab}
        onChange={change}
        items={[
          { key: "material", label: "Material used" },
          { key: "movements", label: "Issue / return history" },
          { key: "costs", label: `${p.actions.seeOverheads ? "Other costs & overheads" : "Labour, transport & other"}${costCount !== null ? ` (${costCount})` : ""}` },
          { key: "documents", label: "Documents" },
          { key: "activity", label: "Activity" },
        ]}
      />
      <div style={{ marginTop: "var(--space-5)" }}>
        {tab === "material" ? <MaterialTab project={p} caps={caps} issueLink={p.actions.issueMaterial ? stockLink("ISSUE_TO_PROJECT") : null} /> : null}
        {tab === "movements" ? <MovementsTab project={p} caps={caps} /> : null}
        <div hidden={tab !== "costs"}>
          <CostsTab project={p} caps={caps} onCount={setCostCount} onChanged={refresh} />
        </div>
        {tab === "documents" ? <DocumentsTab project={p} caps={caps} /> : null}
        {tab === "activity" ? <ActivityTab project={p} /> : null}
      </div>

      <Modal open={statusOpen} title="Change status" label={`${p.code} · now ${PROJECT_STATUS_LABEL[p.status].toLowerCase()}`} primaryText="Change status" submitting={busy === "status"} onClose={() => setStatusOpen(false)} onSubmit={() => void changeStatus()}>
        <FormProblems problems={statusAttempt ? statusProblems : {}} labels={{ toStatus: "New status", reason: "Reason" }} />
        <div ref={statusRef} style={{ display: "grid", gap: "var(--space-5)" }}>
          <SelectField label="New status" value={toStatus} onChange={(e) => (setToStatus(e.target.value), setFieldErrors({}))} error={statusErrors.toStatus}>
            {transitions.map((t) => (
              <option key={t.toStatus} value={t.toStatus}>
                {t.label} → {PROJECT_STATUS_LABEL[t.toStatus]}
              </option>
            ))}
          </SelectField>
          {toStatus === "COMPLETED" && p.status === "RUNNING" ? <p className={styles.meta}>Sets the completion date to today. Material can&apos;t be issued to a completed project; returns are still accepted.</p> : null}
          {toStatus === "CLOSED" ? <p className={styles.meta}>Closing is refused while stock entries for this project are pending or a transfer hasn&apos;t been received. A closed project can&apos;t take returns or costs.</p> : null}
          <TextAreaField label={chosen?.reasonRequired ? "Reason *" : "Reason (optional)"} rows={3} value={reason} onChange={(e) => (setReason(e.target.value), setFieldErrors({}))} error={statusErrors.reason} />
        </div>
      </Modal>
    </>
  );
}

function Info({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <dt>{label}</dt>
      <dd>{children || "—"}</dd>
    </div>
  );
}

function Tile({ label, value, total, full }: { label: string; value: string | null | undefined; total?: boolean; full?: boolean }) {
  return (
    <div className={[styles.tile, total ? styles.tileTotal : "", full ? styles.tileFull : ""].filter(Boolean).join(" ")}>
      <div className={styles.figLabel}>{label}</div>
      <div className={styles.tileValue}>{value === null || value === undefined ? "—" : formatMoney(value)}</div>
    </div>
  );
}
