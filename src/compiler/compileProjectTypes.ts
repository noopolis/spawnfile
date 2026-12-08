import type { CompileReport } from "../report/index.js";
import type { OrganizationReadinessEvidence } from "./organizationReadyEvidence.js";

export interface CompileProjectResult {
  organizationReadinessEvidence: OrganizationReadinessEvidence;
  outputDirectory: string;
  report: CompileReport;
  reportPath: string;
}
