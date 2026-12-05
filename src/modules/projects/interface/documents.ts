import { randomUUID } from "node:crypto";
import type { Job } from "bullmq";
import { APP_NAME } from "@/shared/config/constants";
import type { Logger } from "@/shared/logger/logger";
import { getQueue, QUEUES } from "@/shared/queue/queue";
import { storage } from "@/shared/storage/storage";
import { formatDateTime } from "@/shared/time/format";
import type { CostStatementQueue } from "../application/ports";
import { renderCostStatementExcel } from "../infrastructure/cost-statement-excel";
import { renderCostStatementHtml } from "../infrastructure/cost-statement-template";
import { isOverhead } from "../domain/types";

/** Job on the shared `documents` queue (inventory's status / download endpoint serves it). */
export interface CostStatementJob {
  kind: "PROJECT_COST_STATEMENT";
  projectId: string;
  userId: string;
  userName: string;
  showMargin: boolean;
  /** Overhead section and full cost (overheads ≥ VIEW + seeCost). Older queued jobs: false. */
  showOverheads?: boolean;
  fileKey: string;
}

export const COST_STATEMENT_JOB = "project-cost-statement";

export const costStatementQueue: CostStatementQueue = {
  async enqueue(job) {
    const jobId = randomUUID();
    const data: CostStatementJob = { kind: "PROJECT_COST_STATEMENT", ...job, fileKey: `documents/${jobId}.pdf` };
    await getQueue(QUEUES.documents).add(COST_STATEMENT_JOB, data, { jobId, attempts: 2, removeOnComplete: { age: 24 * 3600 }, removeOnFail: { age: 24 * 3600 } });
    return { jobId };
  },
};

async function loadCostStatementData(data: Pick<CostStatementJob, "projectId" | "showOverheads">) {
  const { projects } = await import("./container");
  const p = await projects().projects.get(data.projectId);
  const [summary, material, all] = await Promise.all([projects().costing.summary(p), projects().costing.material(p.id), projects().uow.store.costs(p.id, { includeVoided: false })]);
  const showOverheads = data.showOverheads ?? false;
  // Without overhead access the statement is on direct cost only: no overhead lines at all.
  const costs = showOverheads ? all : all.filter((c) => !isOverhead(c.category));
  return { project: p, summary, material, costs, showOverheads };
}

/** The statement's HTML (also used by tests to check what a role sees). */
export async function costStatementHtml(data: Pick<CostStatementJob, "projectId" | "userName" | "showMargin" | "showOverheads">) {
  const { project: p, summary, material, costs, showOverheads } = await loadCostStatementData(data);
  return {
    project: p,
    html: renderCostStatementHtml(p, { summary, material, costs }, { showMargin: data.showMargin, showOverheads, companyName: process.env.COMPANY_NAME ?? APP_NAME, companyAddress: process.env.COMPANY_ADDRESS ?? null, printedBy: data.userName, printedAt: formatDateTime(new Date()) }),
  };
}

/** The statement as an Excel (.xlsx) workbook, with the same role visibility rules as the PDF. */
export async function costStatementExcel(data: Pick<CostStatementJob, "projectId" | "userName" | "showMargin" | "showOverheads">) {
  const { project: p, summary, material, costs, showOverheads } = await loadCostStatementData(data);
  const bytes = await renderCostStatementExcel(p, { summary, material, costs }, { showMargin: data.showMargin, showOverheads, companyName: process.env.COMPANY_NAME ?? APP_NAME, printedBy: data.userName, printedAt: formatDateTime(new Date()) });
  return { project: p, bytes, fileName: `${p.code}-cost-statement.xlsx` };
}

/** Worker: project → HTML → PDF → private storage. */
export async function processCostStatementJob(job: Job, log: Logger) {
  const data = job.data as CostStatementJob;
  const { project, html } = await costStatementHtml(data);
  const { htmlToPdf } = await import("@/modules/inventory/infrastructure/pdf");
  const pdf = await htmlToPdf(html);
  await storage().put(data.fileKey, pdf, "application/pdf");
  const fileName = `${project.code}-cost-statement.pdf`;
  log.info({ jobId: job.id, projectId: project.id, bytes: pdf.byteLength }, "cost statement rendered");
  return { fileName, bytes: pdf.byteLength };
}
