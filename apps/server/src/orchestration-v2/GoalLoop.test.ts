import { describe, expect, it } from "@effect/vitest";
import {
  MessageId,
  NodeId,
  type OrchestrationV2ProviderGoal,
  type OrchestrationV2Run,
  ProjectId,
  ProviderDriverKind,
  ProviderInstanceId,
  ProviderThreadId,
  RunId,
  RuntimeRequestId,
  ThreadId,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";

import { type GoalLoopRecords, goalStep, MAX_GOAL_TURNS, nextThreadGoal } from "./GoalLoop.ts";

const at = DateTime.makeUnsafe(Date.parse("2026-11-23T12:00:00.000Z"));
const threadId = ThreadId.make("goal-thread");
const instanceId = ProviderInstanceId.make("antigravity");
const providerThreadId = ProviderThreadId.make("provider-thread");
const modelSelection = { instanceId, model: "test-model" };
const nodeId = NodeId.make("root-node");
const active: OrchestrationV2ProviderGoal = { objective: "all tests pass", status: "active" };

const run = (ordinal: number, status: OrchestrationV2Run["status"]): OrchestrationV2Run => ({
  id: RunId.make(`run-${ordinal}`),
  threadId,
  ordinal,
  providerInstanceId: instanceId,
  modelSelection,
  providerThreadId,
  userMessageId: MessageId.make(`message-${ordinal}`),
  rootNodeId: nodeId,
  activeAttemptId: null,
  status,
  requestedAt: at,
  startedAt: status === "queued" ? null : at,
  completedAt: status === "completed" ? at : null,
  checkpointId: null,
  contextHandoffId: null,
});

function records(input: {
  readonly goal?: OrchestrationV2ProviderGoal | null;
  readonly nativeGoal?: OrchestrationV2ProviderGoal;
  readonly runs?: ReadonlyArray<OrchestrationV2Run>;
  readonly pendingRequest?: boolean;
  readonly archived?: boolean;
}): GoalLoopRecords {
  return {
    thread: {
      id: threadId,
      projectId: ProjectId.make("project"),
      title: "Goal thread",
      createdBy: "user",
      creationSource: "web",
      providerInstanceId: instanceId,
      modelSelection,
      runtimeMode: "full-access",
      interactionMode: "default",
      branch: null,
      worktreePath: null,
      activeProviderThreadId: providerThreadId,
      lineage: { rootThreadId: threadId, parentThreadId: null, relationshipToParent: null },
      forkedFrom: null,
      createdAt: at,
      updatedAt: at,
      archivedAt: input.archived === true ? at : null,
      settledOverride: null,
      settledAt: null,
      lastVisitedAt: at,
      deletedAt: null,
      goal: input.goal === undefined ? active : input.goal,
    },
    runs: input.runs ?? [run(1, "completed")],
    providerThreads: [
      {
        id: providerThreadId,
        driver: ProviderDriverKind.make("antigravity"),
        providerInstanceId: instanceId,
        providerSessionId: null,
        appThreadId: threadId,
        ownerNodeId: null,
        nativeThreadRef: null,
        nativeConversationHeadRef: null,
        status: "idle",
        firstRunOrdinal: 1,
        lastRunOrdinal: 1,
        handoffIds: [],
        forkedFrom: null,
        pendingBackgroundTasks: [],
        contextUsage: null,
        nativeMetadata: null,
        goal: input.nativeGoal ?? null,
        createdAt: at,
        updatedAt: at,
      },
    ],
    runtimeRequests:
      input.pendingRequest === true
        ? [
            {
              id: RuntimeRequestId.make("request-1"),
              nodeId,
              providerTurnId: null,
              nativeRequestRef: null,
              kind: "user_input",
              status: "pending",
              responseCapability: { type: "message" },
              createdAt: at,
              resolvedAt: null,
            },
          ]
        : [],
    turnItems: [],
  };
}

describe("goalStep", () => {
  it.each([
    ["a turn that ended with the goal open", {}, "continue"],
    ["a goal at the turn limit", { goal: { ...active, checks: MAX_GOAL_TURNS } }, "limit"],
    ["no goal", { goal: null }, null],
    ["a paused goal", { goal: { ...active, status: "paused" } }, null],
    ["a goal the agent reported met", { goal: { ...active, status: "complete" } }, null],
    ["a provider running its own goal", { nativeGoal: active }, null],
    ["a stopped turn", { runs: [run(1, "interrupted")] }, null],
    ["a failed turn", { runs: [run(1, "failed")] }, null],
    ["a turn still running", { runs: [run(1, "completed"), run(2, "running")] }, null],
    ["a message waiting in the queue", { runs: [run(1, "completed"), run(2, "queued")] }, null],
    ["a question waiting for the user", { pendingRequest: true }, null],
    ["an archived thread", { archived: true }, null],
  ] as const)("%s", (_name, input, expected) => {
    expect(goalStep(records(input))).toBe(expected);
  });
});

describe("nextThreadGoal", () => {
  it("resume restarts the turn count, and leaves a met goal as it is", () => {
    const limited: OrchestrationV2ProviderGoal = { ...active, status: "blocked", checks: 50 };
    expect(nextThreadGoal(limited, { type: "resume" })).toEqual({
      ...active,
      checks: 0,
      runBy: "t3",
    });
    const met: OrchestrationV2ProviderGoal = { ...active, status: "complete" };
    expect(nextThreadGoal(met, { type: "resume" })).toBe(met);
    expect(nextThreadGoal(null, { type: "pause" })).toBeNull();
  });
});
