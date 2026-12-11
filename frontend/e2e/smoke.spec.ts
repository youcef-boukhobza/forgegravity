import { test, expect } from "@playwright/test";

test("onboarding and app shell load", async ({ page }) => {
  await page.route("**/api/onboarding", async (route) => {
    await route.fulfill({
      json: {
        onboarding_completed: true,
        ollama_url: "http://localhost:11434",
        selected_model: "stub-model",
        context_length: 4096,
        language: "en",
        smart_forge_enabled: false,
        approval_mode: "ask",
        mascot: { first_visit_done: true, enabled: false, sounds: false, intensity: "low" },
      },
    });
  });
  await page.route("**/api/projects", (route) => route.fulfill({ json: [] }));
  await page.route("**/api/hardware*", (route) => route.fulfill({ json: {} }));
  await page.route("**/api/chats*", (route) => route.fulfill({ json: [] }));
  await page.route("**/api/models*", (route) => route.fulfill({ json: { models: [], hardware: {}, pull_suggestions: [] } }));

  await page.goto("/");
  await expect(page.locator("body")).toBeVisible();
  await expect(page.locator("#root")).not.toBeEmpty();
});
