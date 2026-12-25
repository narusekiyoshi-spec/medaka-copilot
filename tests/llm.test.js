import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { chromium } from "@playwright/test";
import {
  defaultConfig,
  validateEndpoint,
  parseExtractionResponse,
  extractWithLLM,
  testLLMConnection,
} from "../src/llm.js";
import { valid } from "../src/schema.js";

const mockFetch = (handler) => async (url, init) => {
  const { status = 200, body } = await handler(url, init);
  return {
    ok: status >= 200 && status < 300,
    status,
    text: async () => (typeof body === "string" ? body : JSON.stringify(body)),
  };
};

test("validateEndpoint accepts HTTPS and localhost HTTP only", () => {
  assert.match(
    validateEndpoint(
      "https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent",
    ),
    /^https:/,
  );
  assert.equal(
    validateEndpoint("http://localhost:11434/v1/chat/completions"),
    "http://localhost:11434/v1/chat/completions",
  );
  assert.equal(
    validateEndpoint("http://127.0.0.1:8787/api/extract"),
    "http://127.0.0.1:8787/api/extract",
  );
  assert.throws(() => validateEndpoint("http://example.org/api"), /https/);
  assert.throws(() => validateEndpoint("javascript:alert(1)"), /https/);
});

test("parseExtractionResponse filters unknown fields and handles fenced JSON", () => {
  const raw =
    '```json\n{"candidates":[{"field":"学名","value":"Oryzias latipes","quote":"Oryzias latipes"},{"field":"存在しない項目","value":"bad"},{"field":"表現型","value":"体色が薄い","reason":"ホモ接合体のみ"}],"questions":["世代数は？"],"unmapped":["試験メモ"]}\n```';
  const parsed = parseExtractionResponse(raw, ["学名", "表現型"]);
  assert.deepEqual(parsed, {
    candidates: [
      {
        field: "学名",
        value: "Oryzias latipes",
        quote: "Oryzias latipes",
        reason: "",
      },
      {
        field: "表現型",
        value: "体色が薄い",
        quote: "",
        reason: "ホモ接合体のみ",
      },
    ],
    questions: ["世代数は？"],
    unmapped: ["試験メモ"],
  });
});

test("provider adapters: gemini, openai, anthropic and custom", async () => {
  const input = {
    category: "変異体系統",
    strainName: "ABC1-mutant",
    description: "学名：Oryzias latipes\nHD-rR背景でABC1遺伝子に変異。",
    fields: ["学名", "遺伝的背景", "遺伝子名"],
  };
  const payload = {
    candidates: [
      {
        field: "学名",
        value: "Oryzias latipes",
        quote: "学名：Oryzias latipes",
        reason: "",
      },
      {
        field: "遺伝子名",
        value: "ABC1",
        quote: "ABC1遺伝子に変異",
        reason: "変異の種類は未記載",
      },
    ],
    questions: ["変異の種類を教えてください。"],
    unmapped: [],
  };

  // 1. Google Gemini
  const geminiCfg = { ...defaultConfig("gemini"), apiKey: "TEST_GEMINI_KEY" };
  const gRes = await extractWithLLM(
    geminiCfg,
    input,
    mockFetch((url, init) => {
      assert.equal(
        url,
        "https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent",
      );
      assert.ok(!url.includes("TEST_GEMINI_KEY"));
      assert.equal(init.headers["x-goog-api-key"], "TEST_GEMINI_KEY");
      return {
        body: {
          candidates: [
            { content: { parts: [{ text: JSON.stringify(payload) }] } },
          ],
        },
      };
    }),
  );
  assert.equal(gRes.candidates.length, 2);
  assert.equal(gRes.candidates[1].value, "ABC1");

  // 2. OpenAI-compatible
  const openaiCfg = {
    ...defaultConfig("openai"),
    endpoint: "https://openrouter.ai/api/v1/chat/completions",
    model: "openai/gpt-4o-mini",
    apiKey: "TEST_OPENAI_KEY",
  };
  const oRes = await extractWithLLM(
    openaiCfg,
    input,
    mockFetch((url, init) => {
      assert.equal(url, "https://openrouter.ai/api/v1/chat/completions");
      assert.equal(init.headers.Authorization, "Bearer TEST_OPENAI_KEY");
      return {
        body: {
          choices: [{ message: { content: JSON.stringify(payload) } }],
        },
      };
    }),
  );
  assert.equal(oRes.candidates[0].value, "Oryzias latipes");

  // 3. Anthropic Claude
  const claudeCfg = {
    ...defaultConfig("anthropic"),
    apiKey: "TEST_CLAUDE_KEY",
  };
  const aRes = await extractWithLLM(
    claudeCfg,
    input,
    mockFetch((url, init) => {
      assert.equal(url, "https://api.anthropic.com/v1/messages");
      assert.equal(init.headers["x-api-key"], "TEST_CLAUDE_KEY");
      return {
        body: {
          content: [{ type: "text", text: JSON.stringify(payload) }],
        },
      };
    }),
  );
  assert.equal(aRes.questions[0], "変異の種類を教えてください。");

  // 4. Custom proxy endpoint
  const customCfg = { ...defaultConfig("custom"), apiKey: "" };
  const cRes = await extractWithLLM(
    customCfg,
    input,
    mockFetch((url, init) => {
      assert.equal(url, "http://localhost:8787/api/extract");
      assert.equal(init.headers.Authorization, undefined);
      return { body: payload };
    }),
  );
  assert.equal(cRes.candidates.length, 2);

  // Error handling (401)
  await assert.rejects(
    () =>
      testLLMConnection(
        geminiCfg,
        mockFetch(() => ({
          status: 401,
          body: { error: { message: "API key not valid" } },
        })),
      ),
    /認証エラー/,
  );
});

test("browser: explicit opt-in Gemini & OpenAI extraction without leaking API key", async (t) => {
  const b = await chromium.launch();
  t.after(() => b.close());
  const p = await b.newPage({ viewport: { width: 1100, height: 860 } });
  p.setDefaultTimeout(4000);
  const errors = [];
  const calls = [];
  p.on("pageerror", (e) => errors.push(e.message));
  await p.route(/^https?:/, (route) => {
    const req = route.request();
    calls.push({ url: req.url(), headers: req.headers() });
    if (req.url().includes("generativelanguage.googleapis.com")) {
      const text = JSON.stringify({
        candidates: [
          {
            field: "学名",
            value: "Oryzias latipes",
            quote: "学名：Oryzias latipes",
          },
          {
            field: "遺伝子名",
            value: "ABC1",
            quote: "ABC1遺伝子に変異",
            reason: "変異の種類は未記載",
          },
          {
            field: "表現型",
            value: "ホモ接合体で体色が薄い",
            quote: "ホモ接合体では体色が薄くなります",
          },
        ],
        questions: ["変異アレル名を教えてください。"],
        unmapped: ["追加メモなし"],
      });
      return route.fulfill({
        contentType: "application/json",
        body: JSON.stringify({
          candidates: [{ content: { parts: [{ text }] } }],
        }),
      });
    }
    if (req.url().includes("api.openai.com")) {
      const text = JSON.stringify({
        candidates: [
          {
            field: "遺伝的背景",
            value: "HD-rR",
            quote: "HD-rRを遺伝的背景とする",
          },
        ],
        questions: [],
        unmapped: [],
      });
      return route.fulfill({
        contentType: "application/json",
        body: JSON.stringify({
          choices: [{ message: { content: text } }],
        }),
      });
    }
    return route.abort();
  });

  await p.goto(new URL("../index.html#register", import.meta.url).href);
  assert.equal(calls.length, 0);

  // Configure Gemini & run connection test
  await p.click("#aiOpen");
  await p.fill("#aiKey", "DUMMY_GEMINI_SECRET");
  await p.click("#aiTest");
  await p.waitForFunction(() =>
    document.querySelector("#aiDialogStatus").textContent.includes("成功"),
  );
  assert.equal(calls.length, 1);
  assert.equal(calls[0].headers["x-goog-api-key"], "DUMMY_GEMINI_SECRET");
  await p.click("#aiClose");

  // Fill synthetic example and run Gemini extraction in Step 2
  await p.selectOption("#kind", { index: 1 });
  await p.click("#sample");
  await p.click("#next");
  assert.equal(calls.length, 1);

  await p.click("#aiExtract");
  await p.click("#yes");
  await p.waitForFunction(() =>
    document
      .querySelector("#aiStatus")
      .textContent.includes("抽出候補を反映しました"),
  );
  assert.equal(calls.length, 2);
  assert.equal(
    await p.locator('#fields input[data-key="表現型"]').inputValue(),
    "ホモ接合体で体色が薄い",
  );
  assert.match(await p.innerText("#aiNotes"), /変異アレル名/);

  // Switch provider to OpenAI-compatible and re-extract
  await p.click("#aiConfigBtn");
  await p.selectOption("#aiProvider", "openai");
  await p.fill("#aiKey", "DUMMY_OPENAI_SECRET");
  await p.click("#aiSave");
  await p.click("#aiExtract");
  await p.click("#yes");
  await p.waitForFunction(() =>
    document.querySelector("#aiStatus").textContent.includes("OpenAI 互換"),
  );
  assert.equal(calls.length, 3);
  assert.equal(calls[2].headers.authorization, "Bearer DUMMY_OPENAI_SECRET");

  // Export draft JSON and verify schema compliance + zero secret leakage
  await p.fill("#person", "試験 太郎");
  await p.selectOption("#release", { index: 1 });
  await p.click("#next");
  const [download] = await Promise.all([
    p.waitForEvent("download"),
    p.click("#next"),
  ]);
  const rawJson = await readFile(await download.path(), "utf8");
  assert.ok(!rawJson.includes("DUMMY_GEMINI_SECRET"));
  assert.ok(!rawJson.includes("DUMMY_OPENAI_SECRET"));
  assert.ok(valid(JSON.parse(rawJson)));

  // Check mobile viewport layout
  await p.setViewportSize({ width: 375, height: 812 });
  assert.ok(await p.evaluate(() => document.body.scrollWidth <= innerWidth));
  assert.deepEqual(errors, []);
});
