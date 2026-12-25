import test from "node:test";
import assert from "node:assert/strict";
import { chromium } from "@playwright/test";
import {
  defaultConfig,
  parseStrainSearchPlan,
  filterAndScoreStrains,
  parseStrainRecommendations,
  searchStrainsWithAI,
} from "../src/llm.js";

test("parseStrainSearchPlan normalizes categories, keywords, and flags", () => {
  const plan = parseStrainSearchPlan(
    '```json\n{"intent":"血管蛍光TGを探す","categories":["トランスジェニック系統","存在しない区分"],"keywords":["vascular","GFP","GFP","血管"],"exclude_keywords":["albino"],"live_only":true,"frozen_sperm_only":false,"require_paper":true}\n```',
  );
  assert.equal(plan.intent, "血管蛍光TGを探す");
  assert.deepEqual(plan.categories, ["トランスジェニック系統"]);
  assert.deepEqual(plan.keywords, ["vascular", "GFP", "血管"]);
  assert.deepEqual(plan.excludeKeywords, ["albino"]);
  assert.equal(plan.liveOnly, true);
  assert.equal(plan.frozenSpermOnly, false);
  assert.equal(plan.requirePaper, true);
  assert.throws(() => parseStrainSearchPlan("not json"), /JSON/);
});

test("filterAndScoreStrains applies live/paper/exclude filters and scores matches", () => {
  const catalog = [
    {
      entryId: "1",
      name: "TG001 fli1-EGFP",
      category: "トランスジェニック系統",
      classification: "Transgenic strains",
      symbol: "fli1",
      liveAvailability: "提供可",
      frozenSpermAvailability: "提供不可",
      hasPaper: true,
      summary: "EGFP fluorescence in blood vessel endothelial cells",
      specialAffairs: "",
      images: "",
    },
    {
      entryId: "2",
      name: "TG002 fli1-RFP",
      category: "トランスジェニック系統",
      classification: "Transgenic strains",
      symbol: "fli1",
      liveAvailability: "提供不可",
      frozenSpermAvailability: "提供可",
      hasPaper: true,
      summary: "RFP in vascular cells",
      specialAffairs: "",
      images: "",
    },
    {
      entryId: "3",
      name: "MT003 albino-vessel",
      category: "変異体系統",
      classification: "Mutants",
      symbol: "alb",
      liveAvailability: "提供可",
      frozenSpermAvailability: "提供可",
      hasPaper: false,
      summary: "albino mutant with vascular defect",
      specialAffairs: "",
      images: "",
    },
  ];
  const hits = filterAndScoreStrains(
    {
      categories: ["トランスジェニック系統"],
      keywords: ["vascular", "blood vessel", "EGFP"],
      excludeKeywords: ["albino"],
      liveOnly: true,
      frozenSpermOnly: false,
      requirePaper: true,
    },
    catalog,
  );
  assert.equal(hits.length, 1);
  assert.equal(hits[0].item.entryId, "1");
  assert.ok(hits[0].hitTerms.includes("blood vessel"));
});

test("parseStrainRecommendations filters hallucinated IDs", () => {
  const res = parseStrainRecommendations(
    JSON.stringify({
      overview: "該当系統を選定しました。",
      matches: [
        { entry_id: "1", relevance: "高", reason: "血管蛍光を発現", caution: "事前連絡要" },
        { entry_id: "999", relevance: "高", reason: "架空ID" },
        { entry_id: "1", relevance: "低", reason: "重複ID" },
      ],
      limitations: "最新状況は公式ページで確認してください。",
    }),
    ["1", "2"],
  );
  assert.equal(res.matches.length, 1);
  assert.equal(res.matches[0].entryId, "1");
  assert.equal(res.matches[0].caution, "事前連絡要");
});

test("searchStrainsWithAI runs 2-stage plan + local filter + rerank", async () => {
  const cfg = { ...defaultConfig("gemini"), apiKey: "AIza-test-key" };
  const catalog = [
    {
      entryId: "1",
      name: "TG010 fli1-EGFP",
      category: "トランスジェニック系統",
      classification: "Transgenic strains",
      symbol: "fli1",
      liveAvailability: "提供可",
      frozenSpermAvailability: "提供可",
      hasPaper: true,
      summary: "EGFP expressed in blood vessels",
      specialAffairs: "Prior contact required",
      images: "",
    },
    {
      entryId: "2",
      name: "IB020 Hd-rR",
      category: "近交系",
      classification: "Inbred strains",
      symbol: "",
      liveAvailability: "提供可",
      frozenSpermAvailability: "提供可",
      hasPaper: true,
      summary: "Standard inbred strain",
      specialAffairs: "",
      images: "",
    },
  ];

  let calls = 0;
  const mockFetch = async (_url, init) => {
    calls++;
    const body = JSON.parse(init.body);
    if (calls === 1) {
      return {
        ok: true,
        status: 200,
        text: async () =>
          JSON.stringify({
            candidates: [
              {
                content: {
                  parts: [
                    {
                      text: JSON.stringify({
                        intent: "血管を蛍光観察できるTG系統を探す",
                        categories: ["トランスジェニック系統"],
                        keywords: ["blood vessel", "EGFP", "fli1"],
                        exclude_keywords: [],
                        live_only: true,
                        frozen_sperm_only: false,
                        require_paper: false,
                      }),
                    },
                  ],
                },
              },
            ],
          }),
      };
    }
    // Step 2 must receive only locally matched candidate #1, not #2
    const promptText = body.contents[0].parts[0].text;
    assert.ok(promptText.includes("TG010 fli1-EGFP"));
    assert.ok(!promptText.includes("IB020 Hd-rR"));
    return {
      ok: true,
      status: 200,
      text: async () =>
        JSON.stringify({
          candidates: [
            {
              content: {
                parts: [
                  {
                    text: JSON.stringify({
                      overview: "血管の蛍光観察に適した生体提供可能な系統を1件選定しました。",
                      matches: [
                        {
                          entry_id: "1",
                          relevance: "高",
                          reason: "血管で EGFP を発現し、生体提供が可能です。",
                          caution: "利用前に事前連絡が必要です。",
                        },
                        {
                          entry_id: "777",
                          relevance: "高",
                          reason: "存在しないID（除外されるべき）",
                        },
                      ],
                      limitations: "提供状況は公式ページで再確認してください。",
                    }),
                  },
                ],
              },
            },
          ],
        }),
    };
  };

  const res = await searchStrainsWithAI(
    cfg,
    { query: "血管を蛍光観察できて生体提供可能な系統", catalog },
    mockFetch,
  );
  assert.equal(calls, 2);
  assert.equal(res.candidateCount, 1);
  assert.equal(res.matches.length, 1);
  assert.equal(res.matches[0].item.name, "TG010 fli1-EGFP");
  assert.equal(res.matches[0].relevance, "高");
});

test("browser: AI-assisted flexible strain search with consent, links, and mobile layout", async (t) => {
  const b = await chromium.launch();
  t.after(() => b.close());
  const p = await b.newPage({ viewport: { width: 375, height: 840 } });
  p.setDefaultTimeout(4500);
  const errors = [];
  p.on("pageerror", (e) => errors.push(e.message));

  let geminiCalls = 0;
  await p.route("https://generativelanguage.googleapis.com/**", async (route) => {
    geminiCalls++;
    const req = route.request();
    assert.equal(req.headers()["x-goog-api-key"], "demo-ai-finder-key");
    assert.ok(!req.url().includes("demo-ai-finder-key"));
    const payload =
      geminiCalls === 1
        ? {
            intent: "血管を蛍光観察できるTG系統を探す",
            categories: ["トランスジェニック系統"],
            keywords: ["blood vessel", "EGFP", "vascular"],
            exclude_keywords: [],
            live_only: true,
            frozen_sperm_only: false,
            require_paper: false,
          }
        : {
            overview: "血管の蛍光観察に適した1系統を提案します。",
            matches: [
              {
                entry_id: "1",
                relevance: "高",
                reason: "血管内皮で EGFP を発現し生体提供が可能です。",
                caution: "MTA の確認が必要です。",
              },
              {
                entry_id: "9999",
                relevance: "高",
                reason: "存在しない系統",
              },
            ],
            limitations: "最新の提供状況は公式ページでご確認ください。",
          };
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        candidates: [{ content: { parts: [{ text: JSON.stringify(payload) }] } }],
      }),
    });
  });

  await p.addInitScript(() => {
    window.MEDAKA_PRELOAD_STRAINS = [
      {
        strain_id: "TG901",
        strain_name: "fli1-EGFP-demo",
        strain_type: "Transgenics",
        symbol: "fli1",
        classification: "Transgenic strains",
        characteristics: "EGFP fluorescence in blood vessels for live imaging.",
        live_availability: "提供可",
        frozen_sperm_availability: "提供不可",
        pmid: "12345678,23456789",
        doi: "10.1000/demo-vessel",
        source_url: "https://example.org/strain/TG901",
      },
      {
        strain_id: "MT902",
        strain_name: "non-matching-demo",
        strain_type: "Mutants",
        characteristics: "Different phenotype",
        live_availability: "提供不可",
        frozen_sperm_availability: "提供可",
      },
    ];
  });

  await p.goto(new URL("../index.html", import.meta.url).href);

  // Configure Gemini key via Finder card AI settings button
  await p.click("#finderAiConfig");
  await p.fill("#aiKey", "demo-ai-finder-key");
  await p.click("#aiSave");

  // Use example prompt chip and execute search
  await p.locator("#aiFinderCard .promptChip").nth(1).click();
  assert.ok((await p.locator("#aiFinderQuery").inputValue()).includes("血管"));
  await p.click("#aiFinderRun");
  await p.waitForSelector("#ask[open]");
  await p.click("#yes");

  await p.waitForSelector("#aiFinderResult:not([hidden])");
  assert.equal(geminiCalls, 2);
  assert.equal(await p.locator("#aiFinderMatches .matchCard").count(), 1);
  assert.match(
    await p.locator("#aiFinderMatches .matchCard").textContent(),
    /TG901 fli1-EGFP-demo/,
  );
  assert.match(
    await p.locator("#aiFinderMatches .matchCard").textContent(),
    /生体: 提供可/,
  );

  // Open details inside AI card and check clickable PMID/DOI/source_url links
  await p.click("#aiFinderMatches .aiMatchDetails summary");
  assert.equal(
    await p.locator("#aiFinderMatches .aiMatchDetails a.refLink").count(),
    3,
  );
  assert.equal(
    await p.locator("#aiFinderMatches .aiMatchDetails a.extInline").count(),
    1,
  );

  // Jump to Finder below
  await p.locator("#aiFinderMatches .matchCard button", { hasText: "下のFinderで表示" }).click();
  assert.equal(await p.locator("#q").inputValue(), "TG901");
  assert.equal(await p.locator("#results details").count(), 1);

  // Verify no horizontal overflow on 375px mobile viewport
  assert.ok(await p.evaluate(() => document.body.scrollWidth <= innerWidth));
  assert.deepEqual(errors, []);
});
