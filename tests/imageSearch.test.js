import test from "node:test";
import assert from "node:assert/strict";
import { chromium } from "@playwright/test";
import {
  defaultConfig,
  buildRequest,
  parseImageSearchResponse,
  analyzeImageForStrains,
  rankImageMatches,
} from "../src/llm.js";

const mockFetch = (handler) => async (url, init) => {
  const { status = 200, body } = await handler(url, init);
  return {
    ok: status >= 200 && status < 300,
    status,
    text: async () => (typeof body === "string" ? body : JSON.stringify(body)),
  };
};

test("buildRequest attaches multimodal image payload for all 4 providers", () => {
  const image = { mimeType: "image/jpeg", base64: "AAAA" };
  const basePayload = {
    systemPrompt: "sys",
    userPrompt: "usr",
    input: { a: 1 },
    image,
  };

  const gBody = JSON.parse(
    buildRequest({ ...defaultConfig("gemini"), apiKey: "K" }, basePayload).init
      .body,
  );
  assert.deepEqual(gBody.contents[0].parts[1], {
    inline_data: { mime_type: "image/jpeg", data: "AAAA" },
  });

  const oBody = JSON.parse(
    buildRequest({ ...defaultConfig("openai"), apiKey: "K" }, basePayload).init
      .body,
  );
  assert.equal(
    oBody.messages[1].content[1].image_url.url,
    "data:image/jpeg;base64,AAAA",
  );

  const aBody = JSON.parse(
    buildRequest({ ...defaultConfig("anthropic"), apiKey: "K" }, basePayload)
      .init.body,
  );
  assert.deepEqual(aBody.messages[0].content[0], {
    type: "image",
    source: { type: "base64", media_type: "image/jpeg", data: "AAAA" },
  });

  const cBody = JSON.parse(
    buildRequest({ ...defaultConfig("custom") }, basePayload).init.body,
  );
  assert.deepEqual(cBody.image, image);
});

test("parseImageSearchResponse filters hallucinated IDs and rankImageMatches combines AI & keyword scores", () => {
  const raw = JSON.stringify({
    summary: "体色が薄く色素胞が減少している個体に見える。",
    suspected_categories: ["変異体系統", "存在しない区分"],
    phenotypes: ["体色薄い", "色素減少"],
    search_keywords: ["体色", "pigment"],
    english_query: "pale body color pigment mutant",
    matches: [
      { entry_id: "1", similarity: "高", reason: "体色が薄い記述と一致" },
      { entry_id: "999", similarity: "高", reason: "架空ID" },
    ],
    limitations: "照明条件により見え方が変わるため原著・実系統で確認が必要。",
  });
  const parsed = parseImageSearchResponse(raw, ["1", "2", "3"]);
  assert.deepEqual(parsed.suspectedCategories, ["変異体系統"]);
  assert.equal(parsed.matches.length, 1);
  assert.equal(parsed.matches[0].entryId, "1");

  const catalog = [
    {
      entryId: "1",
      name: "ABC1-mutant",
      category: "変異体系統",
      summary: "ホモ接合体で体色が薄くなる",
      images: "",
    },
    {
      entryId: "2",
      name: "Sample-T01",
      category: "トランスジェニック系統",
      summary: "網膜に GFP 蛍光を発現",
      images: "",
    },
    {
      entryId: "3",
      name: "Wild-01",
      category: "野生由来系統",
      summary: "体色に地域差がある野生集団",
      images: "",
    },
  ];

  const focused = rankImageMatches(parsed, catalog, {
    focusMutantTransgenic: true,
  });
  assert.equal(focused.length, 1);
  assert.equal(focused[0].item.entryId, "1");
  assert.equal(focused[0].source, "AI推定");

  const allCats = rankImageMatches(parsed, catalog, {
    focusMutantTransgenic: false,
  });
  assert.equal(allCats.length, 2);
  assert.equal(allCats[1].item.entryId, "3");
  assert.equal(allCats[1].source, "キーワード一致");
});

test("analyzeImageForStrains sends inline image to Gemini and parses response", async () => {
  const res = await analyzeImageForStrains(
    { ...defaultConfig("gemini"), apiKey: "TEST_VISION_KEY" },
    {
      image: { mimeType: "image/jpeg", base64: "JVBERg==" },
      note: "GFP 蛍光観察",
      focusMutantTransgenic: true,
      candidates: [
        {
          entryId: "1",
          name: "Sample-T01",
          category: "トランスジェニック系統",
          summary: "網膜に蛍光タンパク質を発現",
          images: "",
        },
      ],
    },
    mockFetch((url, init) => {
      assert.match(url, /generativelanguage\.googleapis\.com/);
      const body = JSON.parse(init.body);
      assert.equal(body.contents[0].parts[1].inline_data.data, "JVBERg==");
      return {
        body: {
          candidates: [
            {
              content: {
                parts: [
                  {
                    text: JSON.stringify({
                      summary: "眼（網膜）に緑色蛍光シグナルが認められる。",
                      suspected_categories: ["トランスジェニック系統"],
                      phenotypes: ["網膜蛍光", "GFP"],
                      search_keywords: ["網膜", "蛍光"],
                      english_query: "retinal GFP transgenic",
                      matches: [
                        {
                          entry_id: "1",
                          similarity: "高",
                          reason: "網膜での蛍光発現という記述と一致",
                        },
                      ],
                      limitations: "1枚の画像では蛍光波長を確定できません。",
                    }),
                  },
                ],
              },
            },
          ],
        },
      };
    }),
  );
  assert.equal(res.matches[0].entryId, "1");
  assert.equal(res.englishQuery, "retinal GFP transgenic");
});

test("browser: upload image, run Gemini visual strain search, jump to Finder & Literature", async (t) => {
  const b = await chromium.launch();
  t.after(() => b.close());
  const p = await b.newPage({ viewport: { width: 1100, height: 900 } });
  p.setDefaultTimeout(4000);
  const errors = [];
  const calls = [];
  p.on("pageerror", (e) => errors.push(e.message));

  await p.route(/^https?:/, (route) => {
    const req = route.request();
    calls.push({ url: req.url(), body: req.postDataJSON() });
    if (req.url().includes("generativelanguage.googleapis.com")) {
      return route.fulfill({
        contentType: "application/json",
        body: JSON.stringify({
          candidates: [
            {
              content: {
                parts: [
                  {
                    text: JSON.stringify({
                      summary:
                        "体色が淡いオレンジ〜薄色で、色素胞が減少した変異体に類似した外観です。",
                      suspected_categories: ["変異体系統"],
                      phenotypes: ["体色が薄い", "色素胞減少"],
                      search_keywords: ["体色", "ABC1", "pigment"],
                      english_query: "pale body color pigmentation mutant",
                      matches: [
                        {
                          entry_id: "1",
                          similarity: "高",
                          reason:
                            "ホモ接合体で体色が薄くなる特徴と一致します。",
                        },
                      ],
                      limitations:
                        "撮影照明や背景色の影響を受けるため、遺伝的背景と併せて確認してください。",
                    }),
                  },
                ],
              },
            },
          ],
        }),
      });
    }
    return route.abort();
  });

  await p.goto(new URL("../index.html", import.meta.url).href);
  const jpeg = await p.locator("#fish").screenshot({ type: "jpeg" });
  assert.equal(calls.length, 0);

  // Jump from Finder to Image Search
  await p.click("#finderImgSearch");
  await p.waitForSelector("#imageSearchCard:visible");

  // Upload query image locally (must not send any external request yet)
  await p.setInputFiles("#imgSearchFile", {
    name: "query_mutant.jpg",
    mimeType: "image/jpeg",
    buffer: jpeg,
  });
  await p.waitForSelector("#imgSearchPreviewWrap:not([hidden])");
  assert.equal(calls.length, 0);

  // Configure Gemini API key and run visual search
  await p.click("#imgSearchAiConfig");
  await p.fill("#aiKey", "DUMMY_VISION_KEY");
  await p.click("#aiSave");

  await p.fill("#imgSearchNote", "明視野・体色が薄い");
  await p.click("#imgSearchRun");
  await p.click("#yes");
  await p.waitForSelector("#imgSearchResult:not([hidden])");

  assert.equal(calls.length, 1);
  assert.ok(calls[0].body.contents[0].parts[1].inline_data.data.length > 100);
  assert.match(await p.innerText("#imgSearchSummary"), /体色が淡い/);
  assert.match(await p.innerText("#imgSearchMatches"), /Demo-M/);

  // Jump to Literature Search with generated English query
  await p.click("#imgSearchToPapers");
  await p.waitForSelector("#literature:not([hidden])");
  assert.equal(
    await p.inputValue("#litQuery"),
    "pale body color pigmentation mutant",
  );

  // Mobile layout check on image search screen
  await p.click("#photos");
  await p.setViewportSize({ width: 375, height: 812 });
  assert.ok(await p.evaluate(() => document.body.scrollWidth <= innerWidth));
  assert.deepEqual(errors, []);
});
