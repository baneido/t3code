import type {
  OrchestrationV2GoalCommand,
  OrchestrationV2ProviderGoal,
  OrchestrationV2ThreadProjection,
} from "@t3tools/contracts";
import { derivePendingBackgroundWork } from "@t3tools/shared/orchestrationV2PendingBackgroundWork";
import { latestExecutedRun } from "@t3tools/shared/orchestrationV2ThreadError";

type Goal = OrchestrationV2ProviderGoal;

// An agent that never reports the goal met would otherwise run, and bill, forever.
export const MAX_GOAL_TURNS = 50;

// The goal rides on every thread row sent to clients; Codex caps its own at the same length.
export const MAX_GOAL_OBJECTIVE_CHARS = 4000;

export const GOAL_TURN_LIMIT_NOTE = `Stopped after ${MAX_GOAL_TURNS} turns without the goal being reported met. Send /goal resume to keep going.`;

/** The thread's own goal after a `/goal` command, for a provider with no native goals. */
export function nextThreadGoal(
  current: Goal | null,
  command: OrchestrationV2GoalCommand,
): Goal | null {
  switch (command.type) {
    case "set":
      return { objective: command.objective, status: "active", checks: 0, runBy: "t3" };
    case "clear":
      return null;
    case "pause":
      return current?.status === "active" ? { ...current, status: "paused" } : current;
    case "resume":
      return current === null || current.status === "active" || current.status === "complete"
        ? current
        : { objective: current.objective, status: "active", checks: 0, runBy: "t3" };
    case "show":
      return current;
  }
}

const GOAL_RULES =
  "When the goal is met and you have checked that it is, call the `t3_goal_update` tool with status `complete`. If you cannot go on without the user, call it with status `blocked` and say what you need. If you cannot see that tool, search your tools for it. Do not call it to report partial progress.";

const NO_GOAL =
  "[T3 Code: the user sent a /goal command, but this thread has no goal it applies to. Tell them in one sentence, and that `/goal` followed by what done means sets one. Do no other work in this turn.]";

/** What the provider reads in place of a `/goal` command it does not run itself. */
export function goalCommandPrompt(command: OrchestrationV2GoalCommand, goal: Goal | null): string {
  switch (command.type) {
    case "set":
      return `[T3 Code: the user set a goal for this thread. T3 Code sends you another turn each time you stop, until you report the goal met or blocked.]\n\nGoal: ${command.objective}\n\nWork toward the goal now. ${GOAL_RULES}`;
    case "resume":
      return goal?.status === "active"
        ? `[T3 Code: the user resumed this thread's goal.]\n\nGoal: ${goal.objective}\n\nContinue from where you stopped. ${GOAL_RULES}`
        : NO_GOAL;
    case "pause":
      return goal?.status === "paused"
        ? "[T3 Code: the user paused this thread's goal. Stop working on it and say in a sentence or two where things stand.]"
        : NO_GOAL;
    case "clear":
      return "[T3 Code: the user cleared this thread's goal. Stop working toward it and reply in one sentence.]";
    case "show":
      return goal === null
        ? NO_GOAL
        : `[T3 Code: the user asked about this thread's goal.]\n\nGoal: ${goal.objective}\nStatus: ${goal.status}\n\nSay briefly how far along it is. Do no other work in this turn.`;
  }
}

/** The turn T3 Code sends when a turn ends with the goal still open. */
export function goalContinuationText(goal: Goal): string {
  return `[T3 Code: this thread's goal has not been reported met, so T3 Code sent this turn, not the user.]\n\nGoal: ${goal.objective}\n\nContinue from where you stopped. If the goal is already met, check that first. ${GOAL_RULES}`;
}

export type GoalLoopRecords = Pick<
  OrchestrationV2ThreadProjection,
  "thread" | "runs" | "providerThreads" | "runtimeRequests" | "turnItems"
>;

/**
 * What the goal loop does once a turn has ended: send another turn, stop at the turn limit, or
 * nothing (null). Whatever still holds the thread ends in a later completed run, which asks again.
 */
export function goalStep({
  thread,
  runs,
  providerThreads,
  runtimeRequests,
  turnItems,
}: GoalLoopRecords): "continue" | "limit" | null {
  const goal = thread.goal;
  if (goal?.status !== "active") return null;
  if (thread.deletedAt !== null || thread.archivedAt !== null) return null;
  // A provider running its own goal continues by itself.
  if (
    providerThreads.some(
      (candidate) => candidate.id === thread.activeProviderThreadId && candidate.goal != null,
    )
  )
    return null;
  const latestRun = latestExecutedRun(runs);
  // A stopped or failed turn waits for the user; a queued or running one is not the last yet.
  if (latestRun?.status !== "completed") return null;
  if (runs.some((run) => run.status === "queued")) return null;
  if (runtimeRequests.some((request) => request.status === "pending")) return null;
  if (
    derivePendingBackgroundWork({
      latestRun,
      runs,
      providerThreads,
      turnItems,
      activeProviderThreadId: thread.activeProviderThreadId,
    }).length > 0
  )
    return null;
  return (goal.checks ?? 0) >= MAX_GOAL_TURNS ? "limit" : "continue";
}
