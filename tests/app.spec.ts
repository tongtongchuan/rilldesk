import { expect, test, type Page } from "@playwright/test";
import { mockCodex } from "./mock-codex";

function providerWrites(page: Page) {
  return page.evaluate(() => window.codex.calls
    .filter(({ method }) => method === "modelProvider/config/write")
    .map(({ params }) => params?.settings));
}

test.beforeEach(async ({ page }) => {
  await page.addInitScript(mockCodex);
  await page.goto("/");
  await expect(page.getByText("历史消息", { exact: true })).toBeVisible();
});

test("restores a workspace, merges overlapping pages and keeps drafts and session choices separate", async ({ page }) => {
  const prompt = page.getByLabel("输入任务");
  await expect(prompt).toHaveValue("草稿");
  await expect(page.getByLabel("会话模式")).toHaveValue("default");
  await page.getByText("加载更早的消息").click();
  await expect(page.getByText("更早的消息", { exact: true })).toBeVisible();
  await expect(page.getByText("历史消息", { exact: true })).toHaveCount(1);
  await expect(page.getByText("加载更早的消息")).toHaveCount(0);

  await page.getByRole("button", { name: "加载更多会话" }).click();
  await expect(page.getByRole("button", { name: "旧会话" })).toBeVisible();
  await expect(page.getByRole("button", { name: "进行中的会话" })).toHaveCount(1);
  await expect(page.getByRole("button", { name: "加载更多会话" })).toHaveCount(0);

  await page.locator(".workspace-select").click();
  await expect(prompt).toHaveValue("");
  await prompt.fill("另一个工作区");
  await page.evaluate(() => { window.codex.folder = "/project"; });
  await page.locator(".workspace-select").click();
  await expect(prompt).toHaveValue("草稿");
  await expect(page.getByText("历史消息", { exact: true })).toBeVisible();

  await page.getByRole("button", { name: "新会话" }).click();
  await expect(prompt).toBeFocused();
  await page.reload();
  await expect(page.getByText("Codex 0.1.0")).toBeVisible();
  await expect(page.getByRole("heading", { name: "新会话" })).toBeVisible();
  await expect(prompt).toHaveValue("草稿");
  expect(await page.evaluate(() => window.codex.calls.some(({ method }) => method === "thread/resume"))).toBe(false);
});

test("a first-page refresh keeps the next page in flight when the cursor is unchanged", async ({ page }) => {
  await page.getByRole("button", { name: "发送" }).click();
  await expect(page.getByRole("button", { name: "停止" })).toBeVisible();
  await page.evaluate(() => { window.codex.deferNext = "thread/list"; });
  await page.getByRole("button", { name: "加载更多会话" }).click();
  await page.evaluate(() => window.codex.emit({
    method: "turn/completed", params: { threadId: "saved", turn: { id: "turn", status: "completed" } },
  }));
  await expect(page.getByText("本轮已完成")).toBeVisible();
  await expect(page.getByRole("button", { name: "加载更多会话" })).toBeDisabled();
  expect(await page.evaluate(() => window.codex.calls.filter(({ method }) => method === "thread/list")
    .map(({ params }) => params?.cursor))).toEqual([null, "more", null]);
  await page.evaluate(() => window.codex.release!());
  await expect(page.getByRole("button", { name: "旧会话" })).toBeVisible();
  await expect(page.getByRole("button", { name: "进行中的会话" })).toHaveCount(1);
});

test("a refreshed first page retains loaded sessions only while its cursor matches", async ({ page }) => {
  const old = page.getByRole("button", { name: "旧会话" });
  await page.getByRole("button", { name: "加载更多会话" }).click();
  await expect(old).toBeVisible();
  for (const nextCursor of ["more", null]) {
    const name = nextCursor ? "会话更新" : "最后一页";
    await page.evaluate(({ name, nextCursor }) => {
      window.codex.deferNext = "thread/list";
      window.codex.emit({ method: "turn/completed", params: {
        threadId: "saved", turn: { id: "turn", status: "completed" },
      } });
      window.codex.release!({ result: { data: [{ id: "saved", name }], nextCursor } });
    }, { name, nextCursor });
    await expect(page.getByRole("button", { name })).toBeVisible();
    await expect(old).toHaveCount(nextCursor ? 1 : 0);
  }
});

test("reopening a thread ignores errors from its previous history request", async ({ page }) => {
  await page.evaluate(() => { window.codex.deferNext = "thread/turns/list"; });
  const older = page.getByRole("button", { name: "加载更早的消息" });
  await older.click();
  await page.getByRole("button", { name: "新会话" }).click();
  await page.getByRole("button", { name: "已保存的会话" }).click();
  await expect(older).toBeEnabled();
  await page.evaluate(() => window.codex.release!({ error: { message: "旧分页错误" } }));
  await older.click();
  await expect(page.getByText("更早的消息", { exact: true })).toBeVisible();
  await expect(page.getByText("旧分页错误")).toHaveCount(0);
});

test("preserves live updates during resume and interrupts the restored turn", async ({ page }) => {
  await page.getByRole("button", { name: "进行中的会话" }).click();
  await expect(page.getByText("实时消息")).toBeVisible();
  await expect(page.getByText("历史消息")).toHaveCount(0);
  await page.evaluate(() => {
    window.codex.emit({ method: "thread/settings/updated", params: {
      threadId: "live", threadSettings: { model: "updated", effort: "high", collaborationMode: { mode: "plan" } },
    } });
    window.codex.emit({ method: "item/agentMessage/delta", params: {
      threadId: "saved", turnId: "turn", itemId: "agent", delta: "其他会话",
    } });
  });
  await expect(page.locator(".composer-model")).toContainText("updated");
  await expect(page.getByLabel("会话模式")).toHaveValue("plan");
  await expect(page.getByText("实时消息", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "停止" }).click();
  await expect(page.getByText("本轮已停止")).toBeVisible();
  expect(await page.evaluate(() => window.codex.calls.find(({ method }) => method === "turn/interrupt")?.params))
    .toEqual({ threadId: "live", turnId: "turn" });
});

test("uses provider and mode preferences for a new thread", async ({ page }) => {
  await page.getByRole("button", { name: "新会话" }).click();
  await page.getByRole("button", { name: "工作区设置" }).click();
  await page.getByRole("button", { name: "添加" }).click();
  await page.getByLabel("Ollama").check();
  await page.getByRole("button", { name: "保存到 Codex 配置" }).click();
  await expect(page.getByLabel("模型供应商")).toHaveValue("local");
  await page.getByLabel("模型 ID", { exact: true }).fill("local-model");
  await page.getByRole("button", { name: "关闭" }).click();
  await page.getByLabel("输入任务").press("Control+Enter");
  await expect(page.getByRole("button", { name: "停止" })).toBeVisible();
  await expect(page.getByLabel("输入任务")).toHaveValue("");
  const calls = await page.evaluate(() => window.codex.calls);
  expect(calls.find(({ method }) => method === "thread/start")?.params).toMatchObject({
    cwd: "/project", modelProvider: "local", model: "local-model", sandbox: "read-only", approvalPolicy: "on-request",
  });
  expect(calls.find(({ method }) => method === "turn/start")?.params).toMatchObject({
    threadId: "new", collaborationMode: { mode: "plan", settings: { model: "local-model" } },
  });
});

test("keeps the provider draft and disables saving until Codex reconnects", async ({ page }) => {
  await page.getByRole("button", { name: "工作区设置" }).click();
  await page.getByRole("button", { name: "添加" }).click();
  const form = page.getByRole("form", { name: "添加供应商" });
  await form.getByLabel("Ollama").check();
  const url = form.getByLabel("Base URL");
  await url.fill("http://localhost:11435/v1");
  const save = form.getByRole("button", { name: "保存到 Codex 配置" });
  await expect(save).toBeEnabled();
  await page.evaluate(() => window.codex.disconnect());
  await expect(save).toBeDisabled();
  await expect(form.getByRole("alert")).toContainText("重新连接");
  await url.press("Enter");
  expect(await providerWrites(page)).toEqual([]);

  await page.getByRole("button", { name: "重新连接" }).click();
  await expect(save).toBeEnabled();
  await expect(form.getByRole("alert")).toHaveCount(0);
  await expect(url).toHaveValue("http://localhost:11435/v1");
  await save.click();
  await expect(page.getByLabel("模型供应商")).toHaveValue("local");
  expect(await providerWrites(page)).toEqual([
    { type: "customGateway", name: "Ollama", baseUrl: "http://localhost:11435/v1" },
  ]);
});

test("disconnect during initialized skips startup requests and leaves provider saving disabled", async ({ page }) => {
  await page.getByRole("button", { name: "工作区设置" }).click();
  await page.getByRole("button", { name: "添加" }).click();
  await page.getByLabel("Ollama").check();
  await page.evaluate(() => {
    window.codex.disconnect();
    window.codex.calls.length = 0;
    window.codex.deferNext = "initialized";
  });
  const reconnect = page.getByRole("button", { name: "重新连接" });
  await reconnect.click();
  await page.waitForFunction(() => Boolean(window.codex.release));
  await page.evaluate(() => {
    window.codex.disconnect();
    window.codex.release!();
  });
  await expect(reconnect).toBeEnabled();
  await expect(page.getByRole("button", { name: "保存到 Codex 配置" })).toBeDisabled();
  await expect(page.getByRole("form", { name: "添加供应商" }).getByRole("alert")).toContainText("重新连接");
  expect(await page.evaluate(() => window.codex.calls.map(({ method }) => method))).toEqual(["initialize", "initialized"]);
  await reconnect.click();
  await expect(page.getByRole("button", { name: "保存到 Codex 配置" })).toBeEnabled();
});

test("skips unchanged provider edits and writes only the fields that changed", async ({ page }) => {
  await page.getByRole("button", { name: "工作区设置" }).click();
  await page.getByRole("button", { name: "添加" }).click();
  await page.getByLabel("OpenRouter").check();
  const save = page.getByRole("button", { name: "保存到 Codex 配置" });
  const edit = page.getByRole("button", { name: "编辑" });
  await save.click();
  await edit.click();
  await save.click();
  await expect(save).toHaveCount(0);
  await edit.click();
  await page.getByLabel("API Key 环境变量名").fill("");
  await save.click();
  await expect(save).toHaveCount(0);
  expect(await providerWrites(page)).toEqual([
    { type: "customGateway", name: "OpenRouter", baseUrl: "https://openrouter.ai/api/v1", envKey: "OPENROUTER_API_KEY" },
    { type: "customGateway", providerId: "local", envKey: null },
  ]);
});

test("queues questions behind a diff and routes answers and approvals to the right requests", async ({ page }) => {
  await page.getByRole("button", { name: "发送" }).click();
  await page.evaluate(() => {
    window.codex.emit({ method: "turn/diff/updated", params: {
      threadId: "saved", diff: "diff --git a/app.ts b/app.ts\n@@ -1 +1 @@\n-before\n+after",
    } });
  });
  await page.getByRole("button", { name: "查看变更" }).click();
  await expect(page.getByRole("region", { name: "统一差异" })).toContainText("+after");
  await page.evaluate(() => {
    const params = { threadId: "saved", turnId: "turn" };
    window.codex.emit({ id: 100, method: "item/commandExecution/requestApproval", params: { ...params, command: "pwd" } });
    window.codex.emit({ id: "q", method: "item/tool/requestUserInput", params: {
      ...params, questions: [{ id: "location", question: "放在哪里？" }],
    } });
  });
  await expect(page.getByRole("dialog", { name: "Codex 的问题" })).toHaveCount(0);
  await page.getByRole("button", { name: "关闭" }).click();
  await expect(page.getByText("等待回答", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "回答 Codex 的问题" }).click();
  await page.getByLabel("你的回答").fill("这里");
  await page.getByRole("button", { name: "稍后回答" }).click();
  await page.getByRole("button", { name: "回答 Codex 的问题" }).click();
  await expect(page.getByLabel("你的回答")).toHaveValue("这里");
  await page.getByRole("button", { name: "提交回答" }).click();
  await expect(page.getByText("等待审批")).toBeVisible();
  await page.getByRole("button", { name: "批准一次" }).click();
  await expect(page.getByText("已批准")).toBeVisible();
  await expect(page.getByText("正在工作", { exact: true })).toBeVisible();
  const calls = await page.evaluate(() => window.codex.calls);
  expect(calls.find(({ id }) => id === "q")?.result).toEqual({ answers: { location: { answers: ["user_note: 这里"] } } });
  expect(calls.find(({ id }) => id === 100)?.result).toEqual({ decision: "accept" });
});

test("answering a message steers the active turn without consuming the draft", async ({ page }) => {
  await page.getByRole("button", { name: "发送" }).click();
  await page.getByRole("button", { name: "停止" }).waitFor();
  await page.getByLabel("输入任务").fill("保留这条草稿");
  await page.evaluate(() => {
    window.codex.emit({ method: "item/completed", params: {
      threadId: "saved", turnId: "turn",
      item: { id: "followup", type: "agentMessage", text: "请选择", questions: [{ title: "下一步", options: ["继续"] }] },
    } });
  });
  await page.getByRole("button", { name: "回答问题" }).click();
  await page.getByLabel("继续").check();
  await page.getByRole("button", { name: "提交回答" }).click();
  await expect(page.getByText("回答已提交")).toBeVisible();
  await expect(page.getByLabel("输入任务")).toHaveValue("保留这条草稿");
  expect(await page.evaluate(() => window.codex.calls.find(({ method }) => method === "turn/steer")?.params))
    .toMatchObject({ threadId: "saved", expectedTurnId: "turn", input: [{ text: "下一步\n继续" }] });
});

test("disconnect closes requests and reconnect restores the previous thread only once", async ({ page }) => {
  await page.getByRole("button", { name: "发送" }).click();
  await page.evaluate(() => {
    window.codex.emit({ id: "q", method: "item/tool/requestUserInput", params: {
      threadId: "saved", turnId: "turn", questions: [{ id: "q", question: "还要继续吗？" }],
    } });
  });
  await expect(page.getByRole("dialog", { name: "Codex 的问题" })).toBeVisible();
  await page.evaluate(() => window.codex.disconnect());
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await page.getByRole("button", { name: "检查连接" }).click();
  const binary = page.getByLabel("Codex 可执行文件");
  const providers = page.locator("#provider option");
  await expect(providers).toHaveCount(2);
  await binary.fill("missing");
  await page.getByRole("button", { name: "重新连接" }).click();
  await expect(page.getByRole("dialog").getByText("找不到 Codex")).toBeVisible();
  await expect(providers).toHaveCount(1);
  await binary.fill("codex");
  await page.getByRole("button", { name: "重新连接" }).click();
  await page.getByRole("button", { name: "关闭" }).click();
  await expect(page.getByText("本轮已完成")).toBeVisible();
  await expect(page.getByText("历史消息")).toHaveCount(1);
  await expect(page.getByText("回答 Codex 的问题")).toHaveCount(0);
  expect(await page.evaluate(() => window.codex.calls.filter(({ method }) => method === "thread/resume"))).toHaveLength(2);
});
