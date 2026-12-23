import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { chromium } from "@playwright/test";
import { valid } from "../src/schema.js";
const samples = JSON.parse(await readFile("data/sample_strains.json", "utf8"));
test("five schemas and rejection of invalid records", () => {
  assert.equal(samples.length, 5);
  for (const r of samples) {
    assert.ok(valid(r));
    for (const patch of [
      { 学名: " " },
      { カテゴリー: "unknown" },
      { unknown: true },
      { 状態: "承認済み" },
    ])
      assert.ok(!valid({ ...r, ...patch }));
  }
});
test("offline UI", async (t) => {
  const b = await chromium.launch();
  t.after(() => b.close());
  const p = await b.newPage();
  p.setDefaultTimeout(3500);
  const errors = [];
  p.on("pageerror", (e) => errors.push(e.message));
  p.on("request", (r) => {
    if (/^https?:/.test(r.url())) errors.push(r.url());
  });
  for (let i = 0; i < 5; i++)
    await t.test(samples[i].カテゴリー, async () => {
      await p.goto(new URL("../index.html", import.meta.url).href);
      await p.reload();
      await p.click("#reg");
      await p.selectOption("#kind", { index: i + 1 });
      await p.click("#sample");
      await p.click("#next");
      await p.fill("#person", "PrivateName");
      await p.selectOption("#release", { index: 1 });
      await p.click("#next");
      const [download] = await Promise.all([
        p.waitForEvent("download"),
        p.click("#next"),
      ]);
      const path = await download.path();
      const record = JSON.parse(await readFile(path, "utf8"));
      assert.ok(valid(record));
      assert.equal(record.カテゴリー, samples[i].カテゴリー);
      await p.click("#add");
      await p.fill("#q", record.系統名);
      assert.equal(await p.locator("#results details").count(), 1);
      await p.fill("#q", "PrivateName");
      assert.equal(await p.locator("#results details").count(), 0);
      await p.reload();
      await p.setInputFiles("#load", path);
      await p.waitForSelector("#results details:nth-child(6)");
      await p.setInputFiles("#load", {
        name: "bad.json",
        mimeType: "application/json",
        buffer: Buffer.from("{}"),
      });
      await p.waitForFunction(() =>
        document.querySelector("#msg").textContent.includes("読み込めません"),
      );
    });
  await p.setViewportSize({ width: 375, height: 812 });
  assert.ok(await p.evaluate(() => document.body.scrollWidth <= innerWidth));
  const nb = p.locator("#notebookLink");
  assert.equal(
    await nb.getAttribute("href"),
    "https://notebook.google.com/notebook/8d7d71e6-830d-465a-b2c4-de544b3348bf?authuser=1",
  );
  assert.equal(await nb.getAttribute("target"), "_blank");
  assert.equal(await nb.getAttribute("rel"), "noopener noreferrer");
  assert.deepEqual(errors, []);
});
