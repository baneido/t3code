import { CommandId, MessageId, type RunId, type ThreadId } from "@t3tools/contracts";
import * as KeyedLock from "@t3tools/shared/KeyedLock";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";

import { forkParked } from "../serverActivation.ts";
import { GOAL_TURN_LIMIT_NOTE, goalContinuationText, goalStep } from "./GoalLoop.ts";
import * as Orchestrator from "./Orchestrator.ts";

/**
 * Keeps a thread working toward the goal T3 Code runs for it: when a turn ends with the goal
 * still active and nothing else pending, sends the next turn. Events are read live, so a turn
 * that ended while the server was down is not followed up; `/goal resume` restarts the loop.
 */
export const make = Effect.gen(function* () {
  const orchestrator = yield* Orchestrator.OrchestratorV2;

  const step = Effect.fn("GoalLoopService.step")(
    function* (threadId: ThreadId, endedRunId: RunId) {
      // Most threads have no goal, so read the thread row alone first.
      const { thread } = yield* orchestrator.getThreadRecords(threadId, []);
      if (thread.goal?.status !== "active") return;
      const records = yield* orchestrator.getThreadRecords(
        threadId,
        ["runs", "providerThreads", "runtimeRequests", "turnItems"],
        {
          runStatuses: ["preparing", "queued", "starting", "running", "waiting"],
          includeLatestExecutedRun: true,
          runtimeRequestStatuses: ["pending"],
          turnItemStatuses: ["pending", "running", "waiting"],
        },
      );
      const goal = records.thread.goal;
      const next = goalStep(records);
      if (goal == null || next === null) return;
      // One follow-up per ended run, even across duplicate events.
      const key = `${threadId}:${endedRunId}`;
      if (next === "limit") {
        yield* orchestrator.dispatch({
          type: "thread.metadata.update",
          commandId: CommandId.make(`server:goal-limit:${key}`),
          threadId,
          goal: { status: "blocked", lastCheck: GOAL_TURN_LIMIT_NOTE },
        });
        return;
      }
      yield* orchestrator.dispatch({
        type: "message.dispatch",
        commandId: CommandId.make(`server:goal-continue:${key}`),
        messageId: MessageId.make(`goal-continue:${key}`),
        threadId,
        text: goalContinuationText(goal),
        notification: {
          source: { kind: "system" },
          outcome: "updated",
          summary: "Continuing toward the goal",
        },
        attachments: [],
        createdBy: "agent",
        creationSource: "server",
        goalContinuation: true,
        dispatchMode: { type: "queue_after_active" },
      });
    },
    (effect, threadId) =>
      effect.pipe(
        Effect.catch((cause) => Effect.logWarning("goal follow-up skipped", { threadId, cause })),
      ),
  );

  const start = Effect.fn("GoalLoopService.start")(function* () {
    // A thread's ended runs are followed up in order; other threads do not wait on it.
    const threads = yield* KeyedLock.makeRunner<ThreadId>();
    yield* forkParked(
      Stream.runForEach(orchestrator.streamDomainEvents, (event) =>
        event.type === "run.updated" &&
        (event.payload.status === "completed" || event.payload.status === "cancelled")
          ? threads.run(event.threadId, step(event.threadId, event.payload.id))
          : Effect.void,
      ),
    );
  });
  return { start, step };
});
