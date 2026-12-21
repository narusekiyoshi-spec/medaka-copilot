import test from "node:test";
import assert from "node:assert/strict";
import { chromium } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { parse, review, columns, category } from "../src/importer.js";

test("template and sample agree with 18 columns", async () => {
  assert.equal(columns.length, 18);
  assert.equal(
    (await readFile("data/template.csv", "utf8")).trim(),
    columns.join(","),
  );
  assert.deepEqual(
    review(parse(await readFile("data/import_example.csv", "utf8"), "csv")).map(
      (r) => r.status,
    ),
    ["正常", "正常", "正常"],
  );
});
test("BOM, CRLF, quotes, comma, leading zeros and multiline", () => {
  const t = parse(
    '\ufeffStrain ID,系統名,系統型,特徴,備考\r\n001,"A,B",Mutants,"1行目\r\n""2行目""",\r\n',
    "csv",
  );
  assert.deepEqual(review(t)[0].data, {
    strain_id: "001",
    strain_name: "A,B",
    strain_type: "Mutants",
    characteristics: '1行目\r\n"2行目"',
  });
});
test("exclude both duplicate rows, existing IDs and broken columns", () => {
  const t = parse(
    "系統ID\t系統名\t種類\n01\tA\tOther\n01\tB\tOther\n02\tC\tOther\n03\tD\n04\t\tOther",
    "tsv",
  );
  assert.throws(() => review(t), /系統区分/);
  t.map[2] = "strain_type";
  assert.deepEqual(
    review(t, new Set(["02"])).map((r) => r.status),
    ["重複", "重複", "重複", "要確認", "要確認"],
  );
  assert.equal(category("Inbred strains"), "近交系");
});
test("JSON: array, wrapper, single, unknown key and invalid nested data", () => {
  const row = { strain_id: "A", strain_name: "B", strain_type: "Other" };
  for (const input of [row, [row], { strains: [{ ...row, unknown: 1 }] }])
    assert.deepEqual(review(parse(JSON.stringify(input), "json"))[0].data, row);
  for (const extra of [
    { reference: ["abc"] },
    { source_url: "oops" },
    { strain_id: " " },
  ])
    assert.equal(
      review(parse(JSON.stringify({ ...row, ...extra }), "json"))[0].status,
      "要確認",
    );
});
test("invalid files do not silently pass", () => {
  for (const [raw, ext] of [
    ["", "csv"],
    ["a,a\nx,y", "csv"],
    ['a,b\nx,"y', "csv"],
    ["[1]", "json"],
    ["{}xx", "json"],
    ['{"寄託者":"demo"}', "json"],
  ])
    assert.throws(() => parse(raw, ext));
  assert.throws(
    () => review(parse("系統番号,系統ID,系統名,系統型\nx,x,y,z", "csv")),
    /複数/,
  );
});
test("1000 synthetic public records", () => {
  const rows = Array.from({ length: 1000 }, (_, i) => ({
    strain_id: "TEST" + i,
    strain_name: "sample",
    strain_type: "wild",
  }));
  assert.equal(
    review(parse(JSON.stringify(rows), "json")).filter(
      (r) => r.status === "正常",
    ).length,
    1000,
  );
});
test("browser: map, export, reload, search, deduplicate, remove and recover", async (t) => {
  const b = await chromium.launch();
  t.after(() => b.close());
  const p = await b.newPage({ viewport: { width: 375, height: 840 } });
  p.setDefaultTimeout(3500);
  const errors = [];
  p.on("pageerror", (e) => errors.push(e.message));
  p.on("request", (r) => {
    if (/^https?:/.test(r.url())) errors.push(r.url());
  });
  await p.goto(new URL("../import.html", import.meta.url).href);
  await p.click("#example");
  await p.waitForSelector("#apply:enabled");
  assert.equal(await p.locator("#report tbody tr").count(), 3);
  const upload = (name, value) =>
    p.setInputFiles("#upload", {
      name,
      mimeType: "text/plain",
      buffer: Buffer.from(value),
    });
  await upload(
    "input.tsv",
    "コード\t系統名\t系統区分\t特徴\n001\tblue\tMutants\t体色\n002\t\tOther\tnote",
  );
  await p.waitForSelector("#problem:not(:empty)");
  await p.locator("#mapping select").first().selectOption("strain_id");
  assert.equal(await p.locator("#report .bad").count(), 1);
  assert.ok(await p.evaluate(() => document.body.scrollWidth <= innerWidth));
  const [file] = await Promise.all([
    p.waitForEvent("download"),
    p.click("#export"),
  ]);
  const path = await file.path();
  const data = JSON.parse(await readFile(path, "utf8"));
  assert.equal(data.length, 1);
  assert.equal(data[0].strain_id, "001");
  await p.click("#apply");
  await p.fill("#q", "001 体色");
  assert.equal(await p.locator("#results details").count(), 1);
  await p.click("#bulk");
  await upload(file.suggestedFilename(), await readFile(path));
  await p.waitForSelector("#report tbody tr:only-child.bad");
  assert.ok(await p.isDisabled("#apply"));
  await p.click("#home");
  await p.click("#remove");
  await p.click("#yes");
  await p.click("#bulk");
  await p.click("#apply");
  await p.waitForSelector("#results details:only-child");
  await p.click("#bulk");
  await upload("wrong.json", "[");
  await p.waitForSelector("#problem:not(:empty)");
  assert.ok(await p.isHidden("#inspected"));
  await upload("file.csv", "strain_id,strain_name,strain_type\nB,Beta,Other");
  await p.waitForSelector("#apply:enabled");
  assert.deepEqual(errors, []);
});
