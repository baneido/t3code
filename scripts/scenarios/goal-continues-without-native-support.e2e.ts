import { expect } from "e2e";

import { test, WEB } from "./t3.ts";

test(
  "A goal on a provider with no /goal of its own keeps the agent working until it is stopped",
  WEB,
  async ({ t3, app, screen }) => {
    await t3.project("demo", { "src/math.ts": "export const sum = 1 + 1;\n" });
    await t3.open();

    await screen.getByRole("textbox").fill("/goal the tour covers every module");
    await screen.getByRole("textbox").press("Enter");
    // The replay agent never reports the goal met, so T3 Code sends turn after turn.
    await expect(screen.getByText("2 checks", { exact: false })).toBeVisible();
    await app.screenshot("continuing");

    await screen.getByRole("button", "Stop generation").tap();
    await expect(screen.getByText("Goal paused", { exact: false })).toBeVisible();
    await app.screenshot("paused");

    await screen.getByRole("button", "Resume").tap();
    await expect(screen.getByText("Pursuing goal", { exact: false })).toBeVisible();
    await screen.getByRole("button", "Clear").tap();
    await expect(screen.getByText("the tour covers every module").first()).toBeVisible();
    await expect(screen.getByText("Pursuing goal", { exact: false })).toBeHidden();
    await app.screenshot("cleared");
  },
);
