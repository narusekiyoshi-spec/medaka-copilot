import test from "node:test";
import assert from "node:assert/strict";
import { chromium } from "@playwright/test";
import {
  stripMarkup,
  buildEuropePmcQuery,
  searchEuropePmc,
} from "../src/papers.js";
import {
  defaultConfig,
  suggestSearchQuery,
  answerWithPapers,
  parseLiteratureAnswer,
} from "../src/llm.js";

const mockFetch = (handler) => async (url, init) => {
  const { status = 200, body } = await handler(url, init);
  return {
    ok: status >= 200 && status < 300,
    status,
    text: async () => (typeof body === "string" ? body : JSON.stringify(body)),
  };
};

test("buildEuropePmcQuery scopes medaka & OA and strips HTML markup", () => {
  assert.equal(
    buildEuropePmcQuery("retinal pigment", { medakaOnly: true, oaOnly: true }),
    '("Oryzias latipes" OR "Oryzias" OR medaka) AND (retinal pigment) AND OPEN_ACCESS:y',
  );
  assert.equal(
    buildEuropePmcQuery("Oryzias latipes CRISPR", { medakaOnly: true }),
    "(Oryzias latipes CRISPR)",
  );
  assert.equal(
    stripMarkup("<h4>Background</h4><i>Oryzias latipes</i> &amp; mutants."),
    "Background Oryzias latipes & mutants.",
  );
});

test("searchEuropePmc normalizes papers and handles errors", async () => {
  const res = await searchEuropePmc(
    "pigmentation",
    { medakaOnly: true, sort: "CITED desc", pageSize: 5 },
    mockFetch((url) => {
      assert.match(
        url,
        /www\.ebi\.ac\.uk\/europepmc\/webservices\/rest\/search/,
      );
      assert.match(url, /resultType=core/);
      assert.match(url, /pageSize=5/);
      return {
        body: {
          hitCount: 42,
          resultList: {
            result: [
              {
                title: "Pigment genes in <i>Oryzias latipes</i>",
                authorString: "Test A, Sample B.",
                journalTitle: "Medaka Research",
                pubYear: "2024",
                pmid: "12345678",
                doi: "10.1234/medaka.1",
                isOpenAccess: "Y",
                citedByCount: 15,
                abstractText: "<p>Synthetic abstract about body color.</p>",
              },
            ],
          },
        },
      };
    }),
  );
  assert.equal(res.hitCount, 42);
  assert.equal(res.papers.length, 1);
  assert.equal(res.papers[0].title, "Pigment genes in Oryzias latipes");
  assert.equal(res.papers[0].url, "https://doi.org/10.1234/medaka.1");
  assert.equal(res.papers[0].isOpenAccess, true);

  await assert.rejects(
    () =>
      searchEuropePmc(
        "pigmentation",
        {},
        mockFetch(() => ({ status: 503, body: "" })),
      ),
    /HTTP 503/,
  );
});

test("parseLiteratureAnswer filters hallucinated citation IDs", () => {
  const parsed = parseLiteratureAnswer(
    JSON.stringify({
      answer: "体色変異は関連遺伝子 [1] に依存すると報告されています。",
      cited_ids: ["1", "99", "1"],
      limitations: "抄録のみのため実験条件の詳細は原著を確認してください。",
    }),
    ["1", "2"],
  );
  assert.deepEqual(parsed.citedIds, ["1"]);
  assert.match(parsed.limitations, /原著/);
});

test("suggestSearchQuery and answerWithPapers work across Gemini & OpenAI", async () => {
  const geminiCfg = { ...defaultConfig("gemini"), apiKey: "TEST_KEY" };
  const suggested = await suggestSearchQuery(
    geminiCfg,
    "メダカの体色変異遺伝子",
    mockFetch(() => ({
      body: {
        candidates: [
          {
            content: {
              parts: [
                {
                  text: JSON.stringify({
                    query: "pigmentation mutant gene",
                    note: "体色変異の英語表現",
                  }),
                },
              ],
            },
          },
        ],
      },
    })),
  );
  assert.equal(suggested.query, "pigmentation mutant gene");

  const openaiCfg = { ...defaultConfig("openai"), apiKey: "TEST_OPENAI" };
  const answered = await answerWithPapers(
    openaiCfg,
    {
      question: "体色変異の特徴は？",
      papers: [
        {
          refId: "1",
          title: "Synthetic Medaka Pigment Study",
          authors: "Demo T.",
          journal: "Demo J",
          year: "2025",
          pmid: "99999",
          doi: "10.1000/demo",
          abstract: "Homozygous mutants showed pale body color.",
        },
      ],
    },
    mockFetch((url, init) => {
      assert.equal(url, "https://api.openai.com/v1/chat/completions");
      assert.equal(init.headers.Authorization, "Bearer TEST_OPENAI");
      return {
        body: {
          choices: [
            {
              message: {
                content: JSON.stringify({
                  answer: "ホモ接合体で体色が薄くなると報告されています [1]。",
                  cited_ids: ["1"],
                  limitations: "抄録のみに基づく要約です。",
                }),
              },
            },
          ],
        },
      };
    }),
  );
  assert.match(answered.answer, /\[1\]/);
  assert.deepEqual(answered.citedIds, ["1"]);
});

test("browser: Europe PMC search, AI query suggestion, grounded cited answer, and mobile layout", async (t) => {
  const b = await chromium.launch();
  t.after(() => b.close());
  const p = await b.newPage({ viewport: { width: 1100, height: 860 } });
  p.setDefaultTimeout(4000);
  const errors = [];
  const urls = [];
  p.on("pageerror", (e) => errors.push(e.message));

  await p.route(/^https?:/, (route) => {
    const url = route.request().url();
    urls.push(url);
    if (url.includes("ebi.ac.uk/europepmc")) {
      return route.fulfill({
        contentType: "application/json",
        body: JSON.stringify({
          hitCount: 2,
          resultList: {
            result: [
              {
                title:
                  "Synthetic <i>Oryzias latipes</i> retinal transcription factor study",
                authorString: "Hanako T, Taro S.",
                journalTitle: "Development Demo",
                pubYear: "2025",
                pmid: "39000001",
                doi: "10.1000/medaka.retinal",
                isOpenAccess: "Y",
                citedByCount: 8,
                abstractText:
                  "Retinal transcription factors regulate photoreceptor differentiation in medaka.",
              },
              {
                title: "Secondary pigmentation review",
                authorString: "Kenji M.",
                journalTitle: "Fish Biology",
                pubYear: "2023",
                pmid: "39000002",
                isOpenAccess: "N",
                citedByCount: 3,
                abstractText: "Summary of pigment cell lineages.",
              },
            ],
          },
        }),
      });
    }
    if (url.includes("generativelanguage.googleapis.com")) {
      const body = route.request().postDataJSON();
      const promptText = body?.contents?.[0]?.parts?.[0]?.text || "";
      const responseObj = promptText.includes("根拠論文一覧")
        ? {
            answer:
              "メダカの網膜発生では、特定の転写因子が視細胞分化を制御することが報告されています [1]。",
            cited_ids: ["1"],
            limitations:
              "抄録のみのため詳細な実験プロトコールは原著を確認してください。",
          }
        : {
            query: "retinal transcription factor",
            note: "網膜発生と転写因子の英語語句",
          };
      return route.fulfill({
        contentType: "application/json",
        body: JSON.stringify({
          candidates: [
            { content: { parts: [{ text: JSON.stringify(responseObj) }] } },
          ],
        }),
      });
    }
    return route.abort();
  });

  await p.goto(new URL("../index.html", import.meta.url).href);
  assert.equal(urls.length, 0);

  // Jump from Finder to Literature Search
  await p.click("#results summary");
  await p.click(".litJump");
  await p.waitForSelector("#literature:not([hidden])");
  assert.ok((await p.inputValue("#litQuery")).length > 0);
  assert.equal(urls.length, 0);

  // Configure Gemini in AI settings
  await p.click("#aiOpen");
  await p.fill("#aiKey", "DUMMY_GEMINI_LIT_KEY");
  await p.click("#aiSave");

  // AI query suggestion
  await p.fill("#litQuestion", "メダカの網膜発生に関わる転写因子は？");
  await p.click("#litBuildQuery");
  await p.click("#yes");
  await p.waitForFunction(
    () =>
      document.querySelector("#litQuery").value ===
      "retinal transcription factor",
  );

  // Search Europe PMC
  await p.click("#litSearch");
  await p.waitForSelector(".paperCard");
  assert.equal(await p.locator(".paperCard").count(), 2);
  assert.match(await p.innerText("#litMeta"), /該当 2 件/);

  // Generate cited answer
  await p.click("#litAnswer");
  await p.click("#yes");
  await p.waitForSelector("#litAnswerBox:not([hidden])");
  assert.match(await p.innerText("#litAnswerText"), /\[1\]/);
  assert.match(await p.innerText("#litLimitations"), /原著/);
  assert.equal(
    await p.locator("#litCitations a").first().getAttribute("href"),
    "https://doi.org/10.1000/medaka.retinal",
  );

  // Mobile overflow check
  await p.setViewportSize({ width: 375, height: 812 });
  assert.ok(await p.evaluate(() => document.body.scrollWidth <= innerWidth));
  assert.deepEqual(errors, []);
});
