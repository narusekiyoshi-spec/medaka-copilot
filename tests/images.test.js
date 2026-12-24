import test from "node:test";
import assert from "node:assert/strict";
import { chromium } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { keys, match, metadata } from "../src/imageRecords.js";
const ids = new Set(["EX001"]);
const files = [{ name: "EX001_01.jpg" }, { name: "EX001_02.jpg" }];
test("template and example: two files, one strain", async () => {
  assert.equal(
    (await readFile("data/images_template.csv", "utf8")).trim(),
    keys.join(","),
  );
  const { list } = metadata(
    await readFile("data/images_example.csv", "utf8"),
    "csv",
  );
  assert.deepEqual(
    match(list, files, ids, new Set()).map((r) => r.issue),
    ["", ""],
  );
  assert.ok(match(list, [], ids, new Set()).every((r) => r.issue));
});
test("automatic assignment must be unambiguous", () => {
  assert.equal(match(null, files, ids, new Set())[0].data.strain_id, "EX001");
  assert.match(
    match(null, files, new Set(["EX001", "EX001_01"]), new Set())[0].issue,
    /曖昧/,
  );
  assert.match(
    match(null, files, ids, new Set(["EX001_01.jpg"]))[0].issue,
    /重複/,
  );
});
test("reject duplicates, unknown IDs and non-HTTPS links", () => {
  const { list } = metadata(
    "画像ID\t系統番号\t画像URL\nA\tEX001\thttps://example.org/a\nA\tEX001\thttps://example.org/b\nB\tEX002\thttps://example.org/c\nC\tEX001\thttp://example.org/d",
    "tsv",
  );
  const errors = match(list, [], ids, new Set()).map((r) => r.issue);
  assert.deepEqual(errors.slice(0, 3), [
    "画像ID重複",
    "画像ID重複",
    "未登録の系統番号",
  ]);
  assert.match(errors[3], /HTTPS/);
});
test("gallery, Finder, metadata export, reset and explicit URL consent", async (t) => {
  const b = await chromium.launch();
  t.after(() => b.close());
  const p = await b.newPage({ viewport: { width: 1100, height: 860 } });
  p.setDefaultTimeout(4000);
  const errors = [],
    requests = [];
  p.on("pageerror", (e) => errors.push(e.message));
  await p.goto(new URL("../index.html#import", import.meta.url).href);
  const jpeg = await p.locator("#fish").screenshot({ type: "jpeg" });
  await p.route(/^https?:/, (route) => {
    requests.push(route.request().url());
    return route.fulfill({ contentType: "image/jpeg", body: jpeg });
  });
  await p.click("#example");
  await p.click("#apply");
  await p.click("#photos");
  const local = files.map((f) => ({
    ...f,
    mimeType: "image/jpeg",
    buffer: jpeg,
  }));
  const input = (name, data) => ({
    name,
    mimeType: "text/plain",
    buffer: Buffer.from(data),
  });
  await p.setInputFiles("#picLocal", [
    ...local,
    input("EX001_bad.jpg", "broken"),
  ]);
  await p.waitForSelector("#picApply:enabled");
  assert.match(await p.innerText("#picStatus"), /要確認 1/);
  await p.setInputFiles(
    "#picMeta",
    fileURLToPath(new URL("../data/images_example.csv", import.meta.url)),
  );
  await p.waitForSelector("#picApply:enabled");
  await p.click("#picApply");
  assert.equal(await p.locator("#gallery img").count(), 2);
  await p.fill("#picQuery", "背面");
  assert.equal(await p.locator("#gallery img").count(), 1);
  await p.click("#gallery button");
  await p.waitForFunction(
    () => document.querySelector("#zoom img")?.naturalWidth > 0,
  );
  await p.keyboard.press("Escape");
  await p.fill("#picQuery", "");
  await p.screenshot({
    path: join(tmpdir(), "mc-gallery.jpg"),
    fullPage: true,
  });
  await p.click("#home");
  await p.fill("#q", "背面");
  assert.equal(await p.locator("#results summary img").count(), 1);
  await p.click("#results summary");
  assert.equal(await p.locator(".previewPhoto").count(), 2);
  await p.click("#photos");
  const [download] = await Promise.all([
    p.waitForEvent("download"),
    p.click("#picSave"),
  ]);
  const data = await readFile(await download.path(), "utf8");
  assert.equal(JSON.parse(data).length, 2);
  assert.ok(!data.includes("blob:"));
  await p.click("#picRemove");
  await p.click("#yes");
  await p.setInputFiles("#picMeta", input("image.json", data));
  await p.setInputFiles("#picLocal", local);
  await p.click("#picApply");
  assert.equal(await p.locator("#gallery img").count(), 2);
  const image_url = "https://example.org/photo.jpg";
  await p.setInputFiles(
    "#picMeta",
    input(
      "url.json",
      JSON.stringify([{ image_id: "net", strain_id: "EX001", image_url }]),
    ),
  );
  await p.click("#picApply");
  await p.click('[aria-label="画像を拡大 net"]');
  assert.deepEqual(requests, []);
  await p.click("#zoomBody button");
  await p.waitForFunction(
    () => document.querySelector("#zoom img")?.naturalWidth > 0,
  );
  assert.deepEqual(requests, [image_url]);
  await p.keyboard.press("Escape");
  await p.setViewportSize({ width: 375, height: 800 });
  assert.ok(await p.evaluate(() => document.body.scrollWidth <= innerWidth));
  await p.click("#home");
  await p.click("#remove");
  await p.click("#yes");
  await p.click("#photos");
  assert.equal(await p.locator("#gallery figure").count(), 0);
  assert.deepEqual(errors, []);
});
