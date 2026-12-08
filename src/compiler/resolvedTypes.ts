import type { TeamWorkspaceResource, TrainingDeclaration, TrainingTarget } from "../manifest/index.js";

/** Resolved compile-model shapes shared by the plan types and the resolvers that build them. */
export interface ResolvedOrganizationAgentMember {
  readonly authoredMemberKey: string;
  readonly kind: "agent";
  readonly memberId: string;
  readonly principalId: string;
}

export interface ResolvedExternalParticipant {
  readonly authoredParticipantKey: string;
  readonly kind: "service";
  readonly memberId: string;
  readonly principalId: string;
}

export interface ResolvedOrganizationIdentity {
  readonly agentMembers: readonly ResolvedOrganizationAgentMember[];
  readonly externalParticipants: readonly ResolvedExternalParticipant[];
}

export interface ResolvedTrainingGrader {
  sourcePath: string;
  /** A source key during traversal; a stable node ID in the finished compile plan. */
  declaredBy: string;
}

export interface ResolvedTraining {
  deadlines?: TrainingDeclaration["deadlines"];
  preparation?: { hook: string; history?: string };
  record?: TrainingDeclaration["record"];
  optimizer?: TrainingDeclaration["optimizer"];
  judges?: NonNullable<TrainingDeclaration["judges"]>;
  /** Guide documents as absolute paths. */
  critic?: NonNullable<TrainingDeclaration["critic"]>;
  budget?: NonNullable<TrainingDeclaration["budget"]>;
  selection?: NonNullable<TrainingDeclaration["selection"]>;
  scoring?: NonNullable<TrainingDeclaration["scoring"]>;
  /** Calibration set files as absolute paths. */
  calibration?: string[];
  graders: Record<string, ResolvedTrainingGrader>;
  /** Only this node's targets, with absolute file and dataset paths. */
  targets: TrainingTarget[];
}

export type WorkspaceResourceSharing = "per_agent" | "team";

export interface WorkspaceResourceScope {
  kind: "agent" | "team";
  key: string;
  name: string;
}

export type ResolvedWorkspaceResource = TeamWorkspaceResource & {
  scope: WorkspaceResourceScope;
  sharing: WorkspaceResourceSharing;
};
