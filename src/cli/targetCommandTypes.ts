import type { TargetPublicArtifactSnapshotRequest, TargetPublicArtifactSnapshotResult } from "../target/publicArtifactSnapshot.js";
import type { TargetTopologyActivationResult } from "../target/topologyActivation.js";
import type { SelectedTargetReceipt, TargetResourceRequest, TargetTopologyAttestationRequest } from "../target/contracts.js";
import type { TargetTopologyAttestationResult } from "../target/topologyAttestation.js";
import type { TargetOperation } from "./targetOperationDispatch.js";
import type { TargetMutationResult } from "./targetReceiptOutput.js";
import type { TargetWorldClockSession } from "./targetWorldClockCommand.js";
import type { TargetWorldReadinessSession } from "./targetWorldReadinessCommand.js";

type RequestFor<Operation extends TargetOperation> =
  Extract<TargetResourceRequest, { operation: Operation }>;

export type TargetCommandHandlers = {
  [Operation in TargetOperation]: (
    request: RequestFor<Operation>
  ) => Promise<Operation extends "select_target" ? SelectedTargetReceipt : TargetMutationResult>;
};

export type TargetCommandSessionLoader = (configInput: unknown) => Promise<TargetCommandHandlerSession>;

export interface TargetCommandHandlerSession extends TargetWorldReadinessSession, TargetWorldClockSession {
  run<Result>(invoke: (handlers: TargetCommandHandlers) => Promise<Result>): Promise<Result>;
  activateTopology?(request: TargetTopologyAttestationRequest): Promise<TargetTopologyActivationResult>;
  attestTopology?(request: TargetTopologyAttestationRequest): Promise<TargetTopologyAttestationResult>;
  snapshotPublicArtifact?(
    request: TargetPublicArtifactSnapshotRequest
  ): Promise<TargetPublicArtifactSnapshotResult>;
}

export interface TargetCommandStreams {
  stderr(message: string): void;
  stdout(message: string): void;
}
