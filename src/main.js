import { groups, validators, valid } from "./schema.js";
import samples from "../data/sample_strains.json";
import { initPhotos } from "./photos.js";
import { labels, category, parsePmids, parseDois } from "./importer.js";
import { setup } from "./upload.js";
import {
  PROVIDERS,
  defaultConfig,
  validateEndpoint,
  resolveEndpoint,
  extractWithLLM,
  testLLMConnection,
  suggestSearchQuery,
  answerWithPapers,
  analyzeImageForStrains,
  rankImageMatches,
  searchStrainsWithAI,
  loadLLMConfig,
  saveLLMConfig,
  clearLLMConfig,
} from "./llm.js";
import { searchEuropePmc } from "./papers.js";

const $ = (id) => document.getElementById(id);
for (let i = 0; i < 6; i++)
  $("waves").innerHTML +=
    '<path d="M-20 ' +
    (96 + i * 11) +
    " Q110 " +
    (148 + i * 7) +
    " 255 " +
    (92 + i * 9) +
    " T510 " +
    (52 + i * 10) +
    '"/>';
const examples = [
  [
    "ABC1-mutant",
    "HD-rRを遺伝的背景とする変異体系統です。ABC1遺伝子に変異を持ち、ホモ接合体では体色が薄くなります。",
  ],
  [
    "Sample-W01",
    "採集地：岡崎市（架空の地点）\n採集年月日：2025-05-06\n採集者：試験 太郎",
  ],
  ["Sample-I01", "由来集団：Sample-W01\n世代情報：F24"],
  ["Sample-T01", "導入遺伝子：ExampleFP\n発現組織：網膜\n発現時期：成魚"],
  ["Sample-01", "特徴：体色に個体差がある。"],
];

const pages = ["first", "second", "third"];
let step = 0,
  last = "",
  draft = {};
function show(n) {
  step = n;
  pages.forEach((id, i) => {
    $(id).hidden = i !== n;
    $(id)
      .querySelectorAll("input,textarea,select")
      .forEach((x) => (x.disabled = i !== n));
    let a = document.querySelectorAll("nav span")[i];
    a.classList.toggle("current", i <= n);
    a.querySelector("b").textContent = i < n ? "✓" : i + 1;
  });
  $("back").textContent = n ? "← 戻る" : "入力をクリア";
  $("next").textContent = [
    "登録項目を確認する　→",
    "申請内容を確認する　→",
    "JSONを保存 ↓",
  ][n];
  window.scrollTo(0, 0);
}
function update() {
  $("count").textContent = $("desc").value.length + " / 3000";
  $("desc").setCustomValidity("");
}
$("desc").oninput = update;
$("files").onchange = () => {
  $("names").textContent =
    Array.from($("files").files, (x) => x.name).join("、") ||
    "論文・系統写真を選択（PDF / JPG / PNG）";
};
function confirmIt(q, fn) {
  $("question").textContent = q;
  $("yes").onclick = () => {
    $("ask").close();
    fn();
  };
  $("ask").showModal();
}
function clearAll() {
  $("app").reset();
  $("fields").replaceChildren();
  $("aiStatus").textContent = "";
  $("aiStatus").className = "aiStatus";
  $("aiNotes").hidden = true;
  $("aiNotes").replaceChildren();
  last = "";
  update();
  $("files").onchange();
  show(0);
}
$("sample").onclick = () => {
  let i = Math.max(0, $("kind").selectedIndex - 1);
  function fill() {
    clearAll();
    $("kind").selectedIndex = i + 1;
    $("strain").value = examples[i][0];
    $("desc").value = "学名：Oryzias latipes\n" + examples[i][1];
    update();
  }
  if (
    last ||
    $("strain").value ||
    $("desc").value ||
    $("doi").value ||
    $("files").files.length
  )
    confirmIt("現在の入力内容をすべて架空の入力例に置き換えますか？", fill);
  else fill();
};
$("back").onclick = () =>
  step
    ? show(step - 1)
    : confirmIt("すべての入力内容を消去しますか？", clearAll);
function extract() {
  const t = $("desc").value,
    k = $("kind").selectedIndex - 1,
    key = JSON.stringify([k, t]);
  if (key === last) return;
  last = key;
  $("fields").replaceChildren();
  $("aiStatus").textContent = "";
  $("aiStatus").className = "aiStatus";
  $("aiNotes").hidden = true;
  $("aiNotes").replaceChildren();
  $("original").textContent = t;
  let found = 0;
  const rules = {
    学名: /Oryzias\s+[a-z]+/i,
    遺伝的背景: /([A-Za-z0-9-]+)を遺伝的背景|\bHD-rR\b/i,
    遺伝子名: /([a-z0-9_-]+)遺伝子/i,
    表現型: /[^。\n]*体色[^。\n]*/,
    遺伝様式: /常染色体劣性|常染色体優性/,
  };
  for (const name of ["学名", ...groups[k]]) {
    let match =
      t.match(
        new RegExp("(?:^|[。\\n])\\s*" + name + "[：:]\\s*([^。\\n]+)"),
      ) ||
      (rules[name] && t.match(rules[name]));
    let value = match ? (match[1] || match[0]).trim() : "";
    let label = document.createElement("label"),
      x = document.createElement("input");
    label.textContent = name;
    let tag = document.createElement("small");
    tag.textContent = value ? "　抽出候補・要確認" : "　未抽出";
    tag.style.color = value ? "#007872" : "#896438";
    if (value) found++;
    if (name === "学名") {
      x.required = true;
      x.pattern = ".*\\S.*";
      let e = document.createElement("em");
      e.textContent = "必須";
      label.append(e);
    }
    x.dataset.key = name;
    x.value = value;
    x.placeholder =
      name === "学名" ? "例：Oryzias latipes" : "不明な場合は空欄";
    x.oninput = () => (tag.textContent = x.value ? "　編集済み" : "　未入力");
    label.append(tag, x);
    $("fields").append(label);
  }
  $("hint").textContent =
    "「" +
    $("kind").value +
    "」の項目から" +
    found +
    "件の候補を抽出しました。簡易ルールによる候補を原文と照合し、不足分を入力してください。";
}
function preview() {
  draft = {
    状態: "未申請・試作版",
    系統名: $("strain").value.trim(),
    カテゴリー: $("kind").value,
    説明: $("desc").value,
  };
  document
    .querySelectorAll("#fields input")
    .forEach((x) => (draft[x.dataset.key] = x.value.trim() || null));
  for (let [name, id] of Object.entries({
    寄託者: "person",
    所属: "org",
    メール: "mail",
    公開希望: "release",
    DOI: "doi",
  }))
    draft[name] = $(id).value.trim() || null;
  draft["添付ファイル名"] = Array.from($("files").files, (x) => x.name);
  $("review").replaceChildren();
  for (let [key, v] of Object.entries(draft)) {
    let a = document.createElement("dt"),
      b = document.createElement("dd");
    a.textContent = key;
    b.textContent = (Array.isArray(v) ? v.join("、") : v) || "未入力";
    $("review").append(a, b);
  }
}
$("app").onsubmit = (e) => {
  e.preventDefault();
  if (!step) {
    if (!$("desc").value.trim()) {
      $("desc").setCustomValidity("系統の説明を入力してください");
      $("desc").reportValidity();
      return;
    }
    let go = () => {
      extract();
      show(1);
    };
    if (
      last &&
      last !== JSON.stringify([$("kind").selectedIndex - 1, $("desc").value])
    )
      confirmIt(
        "カテゴリーまたは説明が変更されました。学名とカテゴリー別項目の編集内容を破棄して再抽出しますか？",
        go,
      );
    else go();
  } else if (step === 1) {
    preview();
    if (!valid(draft)) {
      alert("入力形式を確認してください");
      return;
    }
    show(2);
  } else {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(
      new Blob([JSON.stringify(draft, null, 2)], { type: "application/json" }),
    );
    a.download = "medaka-draft.json";
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 3000);
  }
};
show(0);

const preloaded = Array.isArray(globalThis.MEDAKA_PRELOAD_STRAINS)
  ? globalThis.MEDAKA_PRELOAD_STRAINS.filter(
      (r) => r && typeof r === "object" && r.strain_id && r.strain_name && r.strain_type,
    ).map((record) => ({ record, publicData: true }))
  : [];
let entries = [
  ...preloaded,
  ...samples.map((record) => ({ record, sample: true })),
];
const originalTitle = $("title").textContent,
  originalLead = $("lead").textContent;
function route() {
  const photos = location.hash === "#images";
  $("pictures").hidden = !photos;
  $("photos").classList.toggle("active", photos);
  const papers = location.hash === "#papers";
  $("literature").hidden = !papers;
  $("lit").classList.toggle("active", papers);
  const r = location.hash === "#register";
  const importing = location.hash === "#import";
  $("importer").hidden = !importing;
  $("bulk").classList.toggle("active", importing);
  $("finder").hidden = r || importing || photos || papers;
  $("registrar").hidden = !r;
  $("home").classList.toggle("active", !r && !importing && !photos && !papers);
  $("reg").classList.toggle("active", r);
  $("title").textContent = r ? originalTitle : "Medaka Finder";
  $("lead").textContent = r
    ? originalLead
    : "系統番号や特徴を検索できます。提供状況は公式情報でご確認ください。";
  if (photos) {
    $("title").textContent = "画像管理";
    $("lead").textContent =
      "系統番号で画像をまとめ、説明文や撮影方法から探せます。";
    pictures.refresh();
  } else if (papers) {
    $("title").textContent = "メダカ論文検索";
    $("lead").textContent =
      "Europe PMC の公開論文を検索し、取得した抄録を根拠にクラウドAIで引用付き回答を作成できます。";
  } else if (importing) {
    $("title").textContent = "系統データの取込";
    $("lead").textContent =
      "列の対応と重複を確認し、正常な行だけをFinderに追加します。";
  } else if (!r) render();
  window.scrollTo(0, 0);
}
$("home").onclick = () => (location.hash = "finder");
$("bulk").onclick = () => (location.hash = "import");
$("photos").onclick = () => (location.hash = "images");
$("lit").onclick = () => (location.hash = "papers");
$("reg").onclick = () => (location.hash = "register");
window.addEventListener("hashchange", route);
for (const kind of validators.keys()) $("filter").add(new Option(kind, kind));
function node(parent, tag, text) {
  const el = document.createElement(tag);
  el.textContent = text;
  parent.append(el);
  return el;
}
const normalize = (s) => s.normalize("NFKC").toLowerCase();
function renderFieldValue(dd, key, value) {
  if (key === "pmid" || key === "doi") {
    const items = key === "pmid" ? parsePmids(value) : parseDois(value);
    if (items.length) {
      dd.className = "linkList";
      for (const item of items) {
        if (item.url) {
          const a = document.createElement("a");
          a.className = "refLink";
          a.href = item.url;
          a.target = "_blank";
          a.rel = "noopener noreferrer";
          a.textContent = item.label;
          dd.append(a);
        } else {
          const span = document.createElement("span");
          span.className = "refPlain";
          span.textContent = item.label;
          dd.append(span);
        }
      }
      return;
    }
  }
  if (key === "source_url") {
    try {
      const u = new URL(value);
      if (["https:", "http:"].includes(u.protocol)) {
        const a = document.createElement("a");
        a.className = "extInline";
        a.href = u.href;
        a.target = "_blank";
        a.rel = "noopener noreferrer";
        a.textContent = value;
        dd.append(a);
        return;
      }
    } catch {}
  }
  dd.textContent = value;
}
function render() {
  const root = $("results");
  root.replaceChildren();
  const terms = normalize($("q").value).trim().split(/\s+/);
  let count = 0;
  $("remove").hidden = !entries.some((e) => e.publicData);
  for (const { record: r, sample, publicData } of entries) {
    const type = publicData ? "import" : sample ? "sample" : "draft";
    if ($("source").value && $("source").value !== type) continue;
    if (publicData) {
      if ($("filter").value && $("filter").value !== category(r.strain_type))
        continue;
      const text = normalize(
        Object.values(r).join(" ") + " " + pictures.text(r.strain_id),
      );
      if (!terms.every((t) => text.includes(t))) continue;
      count++;
      if (count > limit) continue;
      const item = node(root, "details", "");
      node(
        item,
        "summary",
        r.strain_id + "　" + r.strain_name + "　" + r.strain_type,
      );
      pictures.thumbnail(item, r.strain_id, terms);
      node(
        item,
        "small",
        (r.scientific_name || "学名未記載") + " / 取込データ（未照合）",
      );
      node(item, "p", r.characteristics || "特徴の記載なし");
      const fields = node(item, "dl", "");
      for (const [k, v] of Object.entries(r)) {
        if (
          [
            "strain_id",
            "strain_type",
            "strain_name",
            "scientific_name",
            "characteristics",
          ].includes(k)
        )
          continue;
        node(fields, "dt", labels[k]);
        renderFieldValue(node(fields, "dd", ""), k, v);
      }
      const jump = node(item, "button", "この系統を論文検索 →");
      jump.type = "button";
      jump.className = "outline litJump";
      jump.onclick = () =>
        openLiteratureFor(
          r.gene_name || r.strain_name || r.strain_id,
          "「" +
            (r.strain_name || r.strain_id) +
            "」に関連するメダカ論文の知見を要約してください。",
        );
      continue;
    }
    if ($("filter").value && $("filter").value !== r.カテゴリー) continue;
    const draftLabels = [
      "系統名",
      "学名",
      "カテゴリー",
      "説明",
      ...groups[[...validators.keys()].indexOf(r.カテゴリー)],
    ];
    const fields = draftLabels.filter((k) => r[k]);
    if (!terms.every((t) => fields.some((k) => normalize(r[k]).includes(t))))
      continue;
    count++;
    if (count > limit) continue;
    const row = node(root, "details", "");
    node(row, "summary", r.系統名 + "　" + r.カテゴリー);
    node(
      row,
      "small",
      r.学名 + "  /  " + (sample ? "架空の例" : "未申請の登録案"),
    );
    node(row, "p", r.説明);
    const dl = node(row, "dl", "");
    for (const k of fields.slice(4)) {
      node(dl, "dt", k);
      node(dl, "dd", r[k]);
    }
    const jump = node(row, "button", "この系統を論文検索 →");
    jump.type = "button";
    jump.className = "outline litJump";
    jump.onclick = () =>
      openLiteratureFor(
        r["遺伝子名"] || r["系統名"],
        "「" + r["系統名"] + "」に関連するメダカ論文の知見を要約してください。",
      );
  }
  $("total").textContent = count + " 件 / 全 " + entries.length + " 件";
  if (count > limit)
    node(
      root,
      "button",
      "さらに表示（残り " + (count - limit) + " 件）",
    ).onclick = () => {
      limit += 100;
      render();
    };
  if (!root.childElementCount)
    node(root, "p", "該当する系統がありません。検索語を減らしてください。");
}
function reset() {
  limit = 100;
  $("source").value = "";
  $("q").value = "";
  $("filter").value = "";
  render();
}
let limit = 100;
$("q").oninput =
  $("source").onchange =
  $("filter").onchange =
    () => {
      limit = 100;
      render();
    };
$("reset").onclick = reset;
function addRecord(record) {
  if (!valid(record)) throw Error();
  if (!entries.some((x) => JSON.stringify(x.record) === JSON.stringify(record)))
    entries.unshift({ record, sample: false });
  reset();
  $("msg").textContent = "登録案を読み込みました。外部への送信はありません。";
}
$("add").onclick = () => {
  addRecord(draft);
  location.hash = "finder";
};
$("load").onchange = async (e) => {
  const file = e.target.files[0];
  if (!file) return;
  try {
    if (file.size > 1000000) throw Error();
    addRecord(JSON.parse(await file.text()));
  } catch {
    $("msg").textContent =
      "読み込めません。v0.1形式のJSON（1 MB以内）を選択してください。";
  }
  e.target.value = "";
};
const refresh = setup(
  () =>
    new Set(entries.filter((e) => e.publicData).map((e) => e.record.strain_id)),
  (records) => {
    entries = [
      ...records.map((record) => ({ record, publicData: true })),
      ...entries,
    ];
    reset();
    $("source").value = "import";
    $("msg").textContent =
      records.length + " 件を追加しました。再読み込みで消えます。";
    location.hash = "finder";
  },
);
$("remove").onclick = () =>
  confirmIt(
    "取込データと画像の紐付けをすべて消去しますか？ 元ファイルは変更されません。",
    () => {
      entries = entries.filter((e) => !e.publicData);
      pictures.clear();
      reset();
      refresh();
      $("msg").textContent = "取込データを消去しました。";
    },
  );
const pictures = initPhotos(
  () => entries.filter((e) => e.publicData).map((e) => e.record),
  confirmIt,
  render,
);

let llmConfig = loadLLMConfig();
for (const spec of Object.values(PROVIDERS)) {
  $("aiProvider").add(new Option(spec.label, spec.id));
}

function isLLMReady(cfg = llmConfig) {
  const spec = PROVIDERS[cfg.provider];
  if (!spec) return false;
  return Boolean(
    cfg.model.trim() &&
    cfg.endpoint.trim() &&
    (!spec.requiresApiKey || cfg.apiKey.trim()),
  );
}

function setStatus(id, message, isError = false) {
  $(id).textContent = message;
  $(id).className = isError ? "aiStatus err" : "aiStatus";
}

function syncLLMSummary() {
  const ready = isLLMReady();
  $("aiDot").classList.toggle("on", ready);
  const spec = PROVIDERS[llmConfig.provider] || PROVIDERS.gemini;
  const text = ready
    ? "クラウドAI: " + spec.label + "（" + llmConfig.model + "）"
    : "クラウドAI: 未設定（既定はオフライン簡易ルール）";
  $("aiSummary").textContent = text;
  $("litAiSummary").textContent = ready
    ? "回答AI: " + spec.label + "（" + llmConfig.model + "）"
    : "回答AI: 未設定（論文検索のみは設定不要で利用できます）";
  $("imgAiSummary").textContent = ready
    ? "解析AI: " + spec.label + "（" + llmConfig.model + "）"
    : "解析AI: 未設定（AI設定からキーを登録してください）";
  $("finderAiSummary").textContent = ready
    ? "検索AI: " + spec.label + "（" + llmConfig.model + "）"
    : "検索AI: 未設定（AI設定からキーを登録してください）";
}

function fillAIDialog(cfg) {
  const spec = PROVIDERS[cfg.provider] || PROVIDERS.gemini;
  $("aiProvider").value = spec.id;
  $("aiProviderNote").textContent = spec.note;
  $("aiModel").value = cfg.model;
  $("aiEndpoint").value = cfg.endpoint;
  $("aiKey").value = cfg.apiKey;
  $("aiRemember").checked = Boolean(cfg.rememberKeyInSession);
  setStatus("aiDialogStatus", "");
}

function readAIDialog() {
  return {
    provider: $("aiProvider").value,
    model: $("aiModel").value.trim(),
    endpoint: $("aiEndpoint").value.trim(),
    apiKey: $("aiKey").value.trim(),
    rememberKeyInSession: $("aiRemember").checked,
  };
}

function openAIDialog() {
  fillAIDialog(llmConfig);
  $("aiDialog").showModal();
}

$("aiOpen").onclick = openAIDialog;
$("aiConfigBtn").onclick = openAIDialog;
$("litAiConfig").onclick = openAIDialog;
$("imgSearchAiConfig").onclick = openAIDialog;
$("finderImgSearch").onclick = () => {
  location.hash = "images";
  $("imgSearchFile").focus();
};
$("aiClose").onclick = () => $("aiDialog").close();
$("aiProvider").onchange = () => {
  const next = defaultConfig($("aiProvider").value);
  next.apiKey = "";
  next.rememberKeyInSession = $("aiRemember").checked;
  fillAIDialog(next);
};

$("aiClear").onclick = () => {
  clearLLMConfig();
  llmConfig = defaultConfig("gemini");
  fillAIDialog(llmConfig);
  syncLLMSummary();
  setStatus("aiDialogStatus", "設定と API キーを消去しました。");
};

$("aiSave").onclick = () => {
  const next = readAIDialog();
  try {
    validateEndpoint(next.endpoint);
    if (!next.model) throw Error("モデル名を入力してください。");
    llmConfig = next;
    saveLLMConfig(llmConfig);
    syncLLMSummary();
    $("aiDialog").close();
  } catch (err) {
    setStatus("aiDialogStatus", err.message, true);
  }
};

$("aiTest").onclick = async () => {
  const next = readAIDialog();
  $("aiTest").disabled = true;
  setStatus("aiDialogStatus", "接続を確認しています...");
  try {
    await testLLMConnection(next);
    llmConfig = next;
    saveLLMConfig(llmConfig);
    syncLLMSummary();
    const spec = PROVIDERS[next.provider];
    setStatus(
      "aiDialogStatus",
      spec.label +
        "（" +
        next.model +
        "）への接続に成功し、設定を保存しました。",
    );
  } catch (err) {
    setStatus("aiDialogStatus", err.message, true);
  } finally {
    $("aiTest").disabled = false;
  }
};

function applyLLMResult(result) {
  const byField = new Map(result.candidates.map((c) => [c.field, c]));
  document.querySelectorAll("#fields label").forEach((label) => {
    const input = label.querySelector("input");
    if (!input) return;
    label.querySelectorAll(".aiEvidence").forEach((el) => el.remove());
    const cand = byField.get(input.dataset.key);
    const tag = label.querySelector("small");
    if (!cand) return;
    input.value = cand.value;
    if (tag) {
      tag.textContent = "　AI抽出候補・要確認";
      tag.style.color = "#007872";
    }
    const details = [
      cand.quote ? "引用：「" + cand.quote + "」" : "",
      cand.reason ? "要確認：" + cand.reason : "",
    ]
      .filter(Boolean)
      .join(" / ");
    if (details) {
      const note = document.createElement("small");
      note.className = "aiEvidence";
      note.textContent = details;
      label.append(note);
    }
  });

  $("aiNotes").replaceChildren();
  const hasNotes = result.questions.length || result.unmapped.length;
  $("aiNotes").hidden = !hasNotes;
  if (result.questions.length) {
    node($("aiNotes"), "h3", "AI からの確認事項");
    const ul = node($("aiNotes"), "ul", "");
    for (const q of result.questions) node(ul, "li", q);
  }
  if (result.unmapped.length) {
    node($("aiNotes"), "h3", "既存項目に当てはまらない記述");
    const ul = node($("aiNotes"), "ul", "");
    for (const u of result.unmapped) node(ul, "li", u);
  }

  const spec = PROVIDERS[llmConfig.provider];
  $("hint").textContent =
    spec.label +
    "（" +
    llmConfig.model +
    "）から " +
    result.candidates.length +
    " 件の候補を取得しました。必ず原文と照合し、不足・修正点を編集してください。";
}

$("aiExtract").onclick = () => {
  if (!isLLMReady()) {
    openAIDialog();
    setStatus(
      "aiDialogStatus",
      "先にプロバイダーと API キーを設定して保存してください。",
    );
    return;
  }
  let targetUrl;
  try {
    targetUrl = resolveEndpoint(llmConfig);
  } catch (err) {
    setStatus("aiStatus", err.message, true);
    return;
  }
  const spec = PROVIDERS[llmConfig.provider];
  const host = new URL(targetUrl).origin;
  confirmIt(
    "入力された系統の説明を外部 LLM（" +
      spec.label +
      " / " +
      host +
      "）に送信して項目候補を抽出しますか？ 個人情報や未公開の実データが含まれていないことを確認してください。",
    async () => {
      const k = $("kind").selectedIndex - 1;
      const fields = ["学名", ...groups[k]];
      $("aiExtract").disabled = true;
      setStatus("aiStatus", spec.label + " に問い合わせています...");
      try {
        const result = await extractWithLLM(llmConfig, {
          category: $("kind").value,
          strainName: $("strain").value.trim(),
          description: $("desc").value,
          fields,
        });
        applyLLMResult(result);
        setStatus(
          "aiStatus",
          spec.label +
            "（" +
            llmConfig.model +
            "）から抽出候補を反映しました。",
        );
      } catch (err) {
        setStatus("aiStatus", err.message, true);
      } finally {
        $("aiExtract").disabled = false;
      }
    },
  );
};

let foundPapers = [];

function openLiteratureFor(query, question) {
  $("litQuery").value = String(query || "").trim();
  $("litQuestion").value = String(question || "").trim();
  location.hash = "papers";
}

function renderPapers(papers) {
  const list = $("litList");
  list.replaceChildren();
  if (!papers.length) {
    node(
      list,
      "p",
      "該当する論文が見つかりませんでした。英語キーワードを短くするか、「OA論文のみ」を外して再検索してください。",
    );
    return;
  }
  let autoSelected = 0;
  for (const p of papers) {
    const card = document.createElement("div");
    card.className = "paperCard";
    const head = document.createElement("div");
    head.className = "paperHead";
    const cb = document.createElement("input");
    cb.type = "checkbox";
    cb.dataset.refId = p.refId;
    cb.setAttribute("aria-label", "根拠に含める [" + p.refId + "] " + p.title);
    if (p.abstract && autoSelected < 6) {
      cb.checked = true;
      autoSelected++;
    }
    const titleWrap = document.createElement("div");
    titleWrap.className = "paperTitle";
    const num = document.createElement("span");
    num.textContent = "[" + p.refId + "] ";
    titleWrap.append(num);
    if (p.url) {
      const link = document.createElement("a");
      link.href = p.url;
      link.target = "_blank";
      link.rel = "noopener noreferrer";
      link.textContent = p.title;
      titleWrap.append(link);
    } else {
      titleWrap.append(p.title);
    }
    head.append(cb, titleWrap);
    card.append(head);

    const meta = document.createElement("div");
    meta.className = "paperMeta";
    if (p.year) node(meta, "span", p.year);
    if (p.journal) node(meta, "span", p.journal);
    if (p.authors) node(meta, "span", p.authors);
    if (p.pmid) node(meta, "span", "PMID: " + p.pmid);
    if (p.doi) node(meta, "span", "DOI: " + p.doi);
    if (p.citedByCount) node(meta, "span", "被引用 " + p.citedByCount + " 件");
    if (p.isOpenAccess) {
      const oa = node(meta, "span", "Open Access");
      oa.className = "oaBadge";
    }
    card.append(meta);

    const details = document.createElement("details");
    node(details, "summary", p.abstract ? "抄録を表示" : "抄録なし");
    node(
      details,
      "p",
      p.abstract || "この論文には Europe PMC 上の抄録テキストがありません。",
    );
    card.append(details);
    list.append(card);
  }
}

$("litBuildQuery").onclick = () => {
  const question = $("litQuestion").value.trim();
  if (!question) {
    setStatus(
      "litStatus",
      "先に「質問・調べたいこと」を入力してください。",
      true,
    );
    return;
  }
  if (!isLLMReady()) {
    openAIDialog();
    setStatus(
      "aiDialogStatus",
      "英語検索語の AI 生成には、先にプロバイダーと API キーを設定してください。",
    );
    return;
  }
  let targetUrl;
  try {
    targetUrl = resolveEndpoint(llmConfig);
  } catch (err) {
    setStatus("litStatus", err.message, true);
    return;
  }
  const spec = PROVIDERS[llmConfig.provider];
  const host = new URL(targetUrl).origin;
  confirmIt(
    "入力した質問を外部 LLM（" +
      spec.label +
      " / " +
      host +
      "）に送信して Europe PMC 用の英語検索語を生成しますか？",
    async () => {
      $("litBuildQuery").disabled = true;
      setStatus("litStatus", spec.label + " で英語検索語を生成しています...");
      try {
        const res = await suggestSearchQuery(llmConfig, question);
        $("litQuery").value = res.query;
        setStatus(
          "litStatus",
          "英語検索語を生成しました。" +
            (res.note ? "（" + res.note + "）" : ""),
        );
      } catch (err) {
        setStatus("litStatus", err.message, true);
      } finally {
        $("litBuildQuery").disabled = false;
      }
    },
  );
};

async function runLiteratureSearch() {
  const query = $("litQuery").value.trim() || $("litQuestion").value.trim();
  if (!query) {
    setStatus(
      "litStatus",
      "検索キーワードまたは質問を入力してください。",
      true,
    );
    return;
  }
  $("litSearch").disabled = true;
  setStatus("litStatus", "Europe PMC で論文を検索しています...");
  setStatus("litAnswerStatus", "");
  $("litAnswerBox").hidden = true;
  try {
    const res = await searchEuropePmc(query, {
      medakaOnly: $("litMedakaOnly").checked,
      oaOnly: $("litOaOnly").checked,
      sort: $("litSort").value,
      pageSize: 8,
    });
    foundPapers = res.papers;
    $("litResultsBox").hidden = false;
    $("litMeta").textContent =
      "表示 " +
      res.papers.length +
      " 件 / 該当 " +
      res.hitCount +
      " 件（検索式: " +
      res.queryUsed +
      "）";
    renderPapers(res.papers);
    setStatus(
      "litStatus",
      res.papers.length
        ? "Europe PMC から " + res.papers.length + " 件の論文を取得しました。"
        : "該当する論文が見つかりませんでした。",
    );
  } catch (err) {
    setStatus("litStatus", err.message, true);
  } finally {
    $("litSearch").disabled = false;
  }
}

$("litSearch").onclick = runLiteratureSearch;
$("litQuery").onkeydown = (e) => {
  if (e.key === "Enter") {
    e.preventDefault();
    runLiteratureSearch();
  }
};

$("litAnswer").onclick = () => {
  const selectedIds = new Set(
    Array.from(
      document.querySelectorAll('#litList input[type="checkbox"]:checked'),
      (cb) => cb.dataset.refId,
    ),
  );
  const selected = foundPapers.filter((p) => selectedIds.has(p.refId));
  if (!selected.length) {
    setStatus(
      "litAnswerStatus",
      "根拠として使用する論文にチェックを入れてください。",
      true,
    );
    return;
  }
  const question =
    $("litQuestion").value.trim() ||
    "「" +
      $("litQuery").value.trim() +
      "」について、選択した論文の要点を日本語でまとめてください。";
  if (!isLLMReady()) {
    openAIDialog();
    setStatus(
      "aiDialogStatus",
      "論文に基づく AI 回答には、先にプロバイダーと API キーを設定してください。",
    );
    return;
  }
  let targetUrl;
  try {
    targetUrl = resolveEndpoint(llmConfig);
  } catch (err) {
    setStatus("litAnswerStatus", err.message, true);
    return;
  }
  const spec = PROVIDERS[llmConfig.provider];
  const host = new URL(targetUrl).origin;
  confirmIt(
    "質問と選択した " +
      selected.length +
      " 件の公開論文抄録を外部 LLM（" +
      spec.label +
      " / " +
      host +
      "）に送信して引用付き回答を作成しますか？",
    async () => {
      $("litAnswer").disabled = true;
      setStatus(
        "litAnswerStatus",
        spec.label + " で論文抄録を読み取り、回答を作成しています...",
      );
      try {
        const res = await answerWithPapers(llmConfig, {
          question,
          papers: selected,
        });
        $("litAnswerText").textContent = res.answer;
        $("litLimitations").hidden = !res.limitations;
        $("litLimitations").textContent = res.limitations
          ? "注意点・抄録の限界：" + res.limitations
          : "";
        const citedPapers = res.citedIds
          .map((id) => foundPapers.find((p) => p.refId === id))
          .filter(Boolean);
        const citeBox = $("litCitations");
        citeBox.replaceChildren();
        citeBox.hidden = !citedPapers.length;
        if (citedPapers.length) {
          node(citeBox, "strong", "引用された論文（原著で確認してください）");
          const ul = node(citeBox, "ul", "");
          for (const p of citedPapers) {
            const li = document.createElement("li");
            li.append("[" + p.refId + "] ");
            if (p.url) {
              const a = document.createElement("a");
              a.href = p.url;
              a.target = "_blank";
              a.rel = "noopener noreferrer";
              a.textContent = p.title;
              li.append(a);
            } else {
              li.append(p.title);
            }
            const suffix = [
              p.year,
              p.pmid ? "PMID:" + p.pmid : "",
              p.doi ? "DOI:" + p.doi : "",
            ]
              .filter(Boolean)
              .join(" / ");
            if (suffix) li.append("（" + suffix + "）");
            ul.append(li);
          }
        }
        $("litAnswerBox").hidden = false;
        setStatus(
          "litAnswerStatus",
          spec.label +
            "（" +
            llmConfig.model +
            "）が " +
            selected.length +
            " 件の論文をもとに回答を作成しました。",
        );
      } catch (err) {
        setStatus("litAnswerStatus", err.message, true);
      } finally {
        $("litAnswer").disabled = false;
      }
    },
  );
};

let queryImage = null;
let lastImageAnalysis = null;

function clearQueryImage() {
  if (queryImage?.previewUrl) URL.revokeObjectURL(queryImage.previewUrl);
  queryImage = null;
  lastImageAnalysis = null;
  $("imgSearchFile").value = "";
  $("imgSearchPreview").removeAttribute("src");
  $("imgSearchPreviewWrap").hidden = true;
  $("imgSearchRun").disabled = true;
  $("imgSearchResult").hidden = true;
  setStatus("imgSearchStatus", "");
}

function readBlobAsBase64(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const s = String(reader.result || "");
      const idx = s.indexOf(",");
      resolve(idx >= 0 ? s.slice(idx + 1) : s);
    };
    reader.onerror = () =>
      reject(Error("画像ファイルの読み込みに失敗しました。"));
    reader.readAsDataURL(blob);
  });
}

async function prepareImagePayload(file) {
  const allowed = ["image/jpeg", "image/png", "image/webp"];
  const mime =
    file.type ||
    (file.name.toLowerCase().endsWith(".png")
      ? "image/png"
      : file.name.toLowerCase().endsWith(".webp")
        ? "image/webp"
        : "image/jpeg");
  if (!allowed.includes(mime)) {
    throw Error("JPEG・PNG・WebP 形式の画像を選択してください。");
  }
  if (file.size > 20 * 1024 * 1024) {
    throw Error("20 MB 以内の画像を選択してください。");
  }
  const previewUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () =>
        reject(
          Error("画像を開けませんでした。破損していないか確認してください。"),
        );
      el.src = previewUrl;
    });
    const maxDim = 1024;
    const scale = Math.min(
      1,
      maxDim / Math.max(img.naturalWidth || 1, img.naturalHeight || 1),
    );
    const width = Math.max(1, Math.round((img.naturalWidth || 1) * scale));
    const height = Math.max(1, Math.round((img.naturalHeight || 1) * scale));
    let outMime = mime === "image/png" ? "image/png" : "image/jpeg";
    let base64 = "";
    try {
      const canvas = document.createElement("canvas");
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext("2d");
      if (ctx) {
        ctx.drawImage(img, 0, 0, width, height);
        const dataUrl = canvas.toDataURL(outMime, 0.85);
        const idx = dataUrl.indexOf(",");
        if (idx >= 0) base64 = dataUrl.slice(idx + 1);
      }
    } catch {
      base64 = "";
    }
    if (!base64) {
      outMime = mime;
      base64 = await readBlobAsBase64(file);
    }
    return {
      name: file.name,
      mimeType: outMime,
      base64,
      width: img.naturalWidth,
      height: img.naturalHeight,
      previewUrl,
    };
  } catch (err) {
    URL.revokeObjectURL(previewUrl);
    throw err;
  }
}

function buildStrainCatalog() {
  return entries.map(({ record: r, sample, publicData }, idx) => {
    if (publicData) {
      const cat = category(r.strain_type);
      const summary = [
        r.strain_id,
        r.scientific_name,
        r.strain_type,
        r.classification,
        r.symbol,
        r.gene_name,
        r.characteristics,
        r.remarks,
      ]
        .filter(Boolean)
        .join(" / ");
      return {
        entryId: String(idx + 1),
        name: r.strain_id + " " + r.strain_name,
        searchKey: r.strain_id || r.strain_name,
        paperKey: r.symbol || r.gene_name || r.strain_name || r.strain_id,
        category: cat,
        classification: r.classification || "",
        symbol: r.symbol || "",
        scientificName: r.scientific_name || "",
        liveAvailability: r.live_availability || "",
        frozenSpermAvailability: r.frozen_sperm_availability || "",
        hasPaper: Boolean(r.pmid || r.doi || r.reference),
        specialAffairs: r.special_affairs || "",
        originLabel: "取込データ",
        summary,
        images: pictures.text(r.strain_id),
        record: r,
        publicData: true,
      };
    }
    const extra = groups[[...validators.keys()].indexOf(r.カテゴリー)] || [];
    const summary = [
      r.学名,
      r.説明,
      ...extra.map((k) => (r[k] ? k + ":" + r[k] : "")),
    ]
      .filter(Boolean)
      .join(" / ");
    return {
      entryId: String(idx + 1),
      name: r.系統名,
      searchKey: r.系統名,
      paperKey: r["遺伝子名"] || r["導入遺伝子"] || r.系統名,
      category: r.カテゴリー,
      classification: "",
      symbol: r["遺伝子名"] || r["導入遺伝子"] || "",
      scientificName: r.学名 || "",
      liveAvailability: "",
      frozenSpermAvailability: "",
      hasPaper: Boolean(r.DOI),
      specialAffairs: "",
      originLabel: sample ? "架空の例" : "登録案",
      summary,
      images: "",
      record: r,
      publicData: false,
    };
  });
}

function renderImageSearchResult(analysis, ranked) {
  lastImageAnalysis = analysis;
  $("imgSearchSummary").textContent = analysis.summary;

  const chips = $("imgSearchChips");
  chips.replaceChildren();
  for (const cat of analysis.suspectedCategories) {
    const c = node(chips, "span", "推定区分: " + cat);
    c.className = "chip cat";
  }
  for (const kw of [...analysis.phenotypes, ...analysis.searchKeywords].slice(
    0,
    12,
  )) {
    const c = node(chips, "span", kw);
    c.className = "chip";
  }

  $("imgSearchLimitations").hidden = !analysis.limitations;
  $("imgSearchLimitations").textContent = analysis.limitations
    ? "注意点・画像解析の限界：" + analysis.limitations
    : "";

  const box = $("imgSearchMatches");
  box.replaceChildren();
  if (!ranked.length) {
    node(
      box,
      "p",
      "現在読み込まれている系統の中に強く一致する候補が見つかりませんでした。「データ取込」で系統データを追加するか、上のボタンから論文検索（Europe PMC）をお試しください。",
    );
  } else {
    for (const m of ranked.slice(0, 10)) {
      const card = document.createElement("div");
      card.className = "matchCard";
      const head = document.createElement("div");
      head.className = "matchHead";
      const badge = node(head, "span", "類似度：" + m.similarity);
      badge.className =
        "simBadge" +
        (m.similarity === "中" ? " mid" : m.similarity === "低" ? " low" : "");
      const srcTag = node(head, "span", m.source);
      srcTag.className = "tag";
      node(head, "strong", m.item.name);
      node(head, "small", m.item.category + " / " + m.item.originLabel);
      card.append(head);

      node(card, "p", m.reason);
      const actions = document.createElement("div");
      actions.className = "aiActions";
      actions.style.marginTop = "8px";
      const toFinder = node(actions, "button", "Finder で表示");
      toFinder.type = "button";
      toFinder.className = "outline";
      toFinder.onclick = () => {
        reset();
        $("q").value = m.item.searchKey;
        render();
        location.hash = "finder";
      };
      const toPaper = node(actions, "button", "この系統を論文検索 →");
      toPaper.type = "button";
      toPaper.className = "outline";
      toPaper.onclick = () =>
        openLiteratureFor(
          m.item.paperKey,
          "「" +
            m.item.name +
            "」および観察特徴（" +
            analysis.phenotypes.slice(0, 3).join("・") +
            "）に関連するメダカ論文の知見を要約してください。",
        );
      card.append(actions);
      box.append(card);
    }
  }
  $("imgSearchResult").hidden = false;
}

$("imgSearchFile").onchange = async (e) => {
  const file = e.target.files?.[0];
  if (!file) return;
  setStatus("imgSearchStatus", "画像を読み込んでいます...");
  try {
    const prepared = await prepareImagePayload(file);
    if (queryImage?.previewUrl) URL.revokeObjectURL(queryImage.previewUrl);
    queryImage = prepared;
    $("imgSearchPreview").src = prepared.previewUrl;
    $("imgSearchInfo").textContent =
      prepared.name + "（" + prepared.width + " × " + prepared.height + " px）";
    $("imgSearchPreviewWrap").hidden = false;
    $("imgSearchRun").disabled = false;
    $("imgSearchResult").hidden = true;
    setStatus(
      "imgSearchStatus",
      "画像を選択しました。「クラウドAIで類似系統を検索」を押して解析できます。",
    );
  } catch (err) {
    setStatus("imgSearchStatus", err.message, true);
  }
};

$("imgSearchClear").onclick = clearQueryImage;

$("imgSearchToFinder").onclick = () => {
  if (!lastImageAnalysis) return;
  reset();
  const kw =
    lastImageAnalysis.searchKeywords[0] ||
    lastImageAnalysis.phenotypes[0] ||
    "";
  $("q").value = kw;
  if (
    $("imgSearchFocus").checked &&
    lastImageAnalysis.suspectedCategories.length === 1
  ) {
    $("filter").value = lastImageAnalysis.suspectedCategories[0];
  }
  render();
  location.hash = "finder";
};

$("imgSearchToPapers").onclick = () => {
  if (!lastImageAnalysis) return;
  const q =
    lastImageAnalysis.englishQuery ||
    lastImageAnalysis.searchKeywords.slice(0, 3).join(" ");
  openLiteratureFor(
    q,
    "画像から観察された特徴（" +
      lastImageAnalysis.summary.slice(0, 120) +
      "）に類似するメダカの変異体またはトランスジェニック系統の報告を教えてください。",
  );
};

$("imgSearchRun").onclick = () => {
  if (!queryImage) {
    setStatus(
      "imgSearchStatus",
      "先に検索したいメダカ画像を選択してください。",
      true,
    );
    return;
  }
  if (!isLLMReady()) {
    openAIDialog();
    setStatus(
      "aiDialogStatus",
      "画像解析による類似系統検索には、先にプロバイダーと API キーを設定してください。",
    );
    return;
  }
  let targetUrl;
  try {
    targetUrl = resolveEndpoint(llmConfig);
  } catch (err) {
    setStatus("imgSearchStatus", err.message, true);
    return;
  }
  const spec = PROVIDERS[llmConfig.provider];
  const host = new URL(targetUrl).origin;
  const focus = $("imgSearchFocus").checked;
  const fullCatalog = buildStrainCatalog();
  const targetCategories = new Set(["変異体系統", "トランスジェニック系統"]);
  const catalogForAI = focus
    ? [
        ...fullCatalog.filter((c) => targetCategories.has(c.category)),
        ...fullCatalog.filter((c) => !targetCategories.has(c.category)),
      ]
    : fullCatalog;

  confirmIt(
    "選択した画像（最大 1024px に縮小）と登録済み系統候補一覧を外部 LLM（" +
      spec.label +
      " / " +
      host +
      "）に送信して類似系統を検索しますか？ 未公開の研究画像や個人情報が含まれていないことを確認してください。",
    async () => {
      $("imgSearchRun").disabled = true;
      setStatus(
        "imgSearchStatus",
        spec.label + " で画像を解析し、類似する系統を検索しています...",
      );
      try {
        const analysis = await analyzeImageForStrains(llmConfig, {
          image: { mimeType: queryImage.mimeType, base64: queryImage.base64 },
          note: $("imgSearchNote").value,
          focusMutantTransgenic: focus,
          candidates: catalogForAI,
        });
        const ranked = rankImageMatches(analysis, fullCatalog, {
          focusMutantTransgenic: focus,
        });
        renderImageSearchResult(analysis, ranked);
        setStatus(
          "imgSearchStatus",
          spec.label +
            "（" +
            llmConfig.model +
            "）による画像解析が完了しました（候補 " +
            ranked.length +
            " 件）。",
        );
      } catch (err) {
        setStatus("imgSearchStatus", err.message, true);
      } finally {
        $("imgSearchRun").disabled = !queryImage;
      }
    },
  );
};

function renderAIFinderResult(res) {
  $("aiFinderOverview").textContent = res.overview;

  const chips = $("aiFinderChips");
  chips.replaceChildren();
  for (const cat of res.plan.categories || []) {
    const c = node(chips, "span", "区分: " + cat);
    c.className = "chip cat";
  }
  if (res.plan.liveOnly) {
    const c = node(chips, "span", "条件: 生体提供可のみ");
    c.className = "chip cat";
  }
  if (res.plan.frozenSpermOnly) {
    const c = node(chips, "span", "条件: 凍結精子可のみ");
    c.className = "chip cat";
  }
  if (res.plan.requirePaper) {
    const c = node(chips, "span", "条件: 論文あり");
    c.className = "chip cat";
  }
  for (const kw of (res.plan.keywords || []).slice(0, 12)) {
    const c = node(chips, "span", kw);
    c.className = "chip";
  }

  $("aiFinderLimitations").hidden = !res.limitations;
  $("aiFinderLimitations").textContent = res.limitations
    ? "注意点・確認事項：" + res.limitations
    : "";

  const box = $("aiFinderMatches");
  box.replaceChildren();
  if (!res.matches.length) {
    node(
      box,
      "p",
      "該当する候補系統が見つかりませんでした。条件を少し広げるか、下のキーワード検索もお試しください。",
    );
  } else {
    for (const m of res.matches) {
      const card = document.createElement("div");
      card.className = "matchCard";
      const head = document.createElement("div");
      head.className = "matchHead";
      const badge = node(head, "span", "適合度：" + m.relevance);
      badge.className =
        "simBadge" +
        (m.relevance === "中" ? " mid" : m.relevance === "低" ? " low" : "");
      const srcTag = node(head, "span", m.source);
      srcTag.className = "tag";
      node(head, "strong", m.item.name);
      node(head, "small", m.item.category + " / " + m.item.originLabel);
      if (m.item.liveAvailability) {
        const live = node(head, "span", "生体: " + m.item.liveAvailability);
        live.className =
          "availBadge" + (m.item.liveAvailability === "提供可" ? "" : " no");
      }
      if (m.item.frozenSpermAvailability) {
        const fs = node(
          head,
          "span",
          "凍結精子: " + m.item.frozenSpermAvailability,
        );
        fs.className =
          "availBadge" +
          (m.item.frozenSpermAvailability === "提供可" ? "" : " no");
      }
      card.append(head);

      node(card, "p", m.reason);
      if (m.caution) {
        const warn = node(card, "p", "注意：" + m.caution);
        warn.className = "cautionNote";
      }

      if (m.item.publicData && m.item.record) {
        const r = m.item.record;
        const det = document.createElement("details");
        det.className = "aiMatchDetails";
        node(det, "summary", "系統詳細・PMID / DOI リンクを表示");
        node(det, "p", r.characteristics || "特徴の記載なし");
        const dl = node(det, "dl", "");
        for (const [k, v] of Object.entries(r)) {
          if (
            [
              "strain_id",
              "strain_type",
              "strain_name",
              "scientific_name",
              "characteristics",
            ].includes(k)
          )
            continue;
          node(dl, "dt", labels[k]);
          renderFieldValue(node(dl, "dd", ""), k, v);
        }
        card.append(det);
      }

      const actions = document.createElement("div");
      actions.className = "aiActions";
      actions.style.marginTop = "8px";
      const toFinder = node(actions, "button", "下のFinderで表示");
      toFinder.type = "button";
      toFinder.className = "outline";
      toFinder.onclick = () => {
        $("filter").value = "";
        $("q").value = m.item.searchKey;
        limit = 100;
        render();
        $("results").scrollIntoView({ behavior: "smooth", block: "start" });
      };
      const toPaper = node(actions, "button", "この系統を論文検索 →");
      toPaper.type = "button";
      toPaper.className = "outline";
      toPaper.onclick = () =>
        openLiteratureFor(
          m.item.paperKey,
          "「" +
            m.item.name +
            "」に関連するメダカ論文の知見を要約してください。",
        );
      card.append(actions);
      box.append(card);
    }
  }
  $("aiFinderResult").hidden = false;
}

document.querySelectorAll("#aiFinderCard .promptChip").forEach((btn) => {
  btn.onclick = () => {
    $("aiFinderQuery").value = btn.dataset.prompt || "";
    $("aiFinderQuery").focus();
  };
});

$("finderAiConfig").onclick = openAIDialog;

$("aiFinderClear").onclick = () => {
  $("aiFinderQuery").value = "";
  $("aiFinderResult").hidden = true;
  setStatus("aiFinderStatus", "");
};

$("aiFinderQuery").onkeydown = (e) => {
  if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
    e.preventDefault();
    $("aiFinderRun").click();
  }
};

$("aiFinderRun").onclick = () => {
  const query = $("aiFinderQuery").value.trim();
  if (!query) {
    setStatus(
      "aiFinderStatus",
      "探したい系統の条件や研究目的を入力してください。",
      true,
    );
    $("aiFinderQuery").focus();
    return;
  }
  if (!isLLMReady()) {
    openAIDialog();
    setStatus(
      "aiDialogStatus",
      "AI による柔軟な系統検索を使うには、先にプロバイダーと API キーを設定してください。",
    );
    return;
  }
  let targetUrl;
  try {
    targetUrl = resolveEndpoint(llmConfig);
  } catch (err) {
    setStatus("aiFinderStatus", err.message, true);
    return;
  }
  const spec = PROVIDERS[llmConfig.provider];
  const host = new URL(targetUrl).origin;
  const srcFilter = $("source").value;
  const scopedEntries = entries.filter(({ sample, publicData }) => {
    if (!srcFilter) return true;
    const type = publicData ? "import" : sample ? "sample" : "draft";
    return type === srcFilter;
  });
  const catalog = buildStrainCatalog().filter((_, idx) =>
    scopedEntries.includes(entries[idx]),
  );
  if (!catalog.length) {
    setStatus(
      "aiFinderStatus",
      "現在の表示対象に検索可能な系統がありません。「表示対象」または「データ取込」を確認してください。",
      true,
    );
    return;
  }
  confirmIt(
    "検索要望とローカルで絞り込んだ上位候補（最大 30 件）を外部 LLM（" +
      spec.label +
      " / " +
      host +
      "）に送信して系統を提案しますか？ 未公開データや個人情報が含まれていないことを確認してください。",
    async () => {
      $("aiFinderRun").disabled = true;
      setStatus(
        "aiFinderStatus",
        "Step 1/2: " + spec.label + " で検索条件と日英キーワードを展開しています...",
      );
      try {
        const res = await searchStrainsWithAI(llmConfig, {
          query,
          catalog,
          onProgress: (stage, info) => {
            if (stage === "rerank") {
              setStatus(
                "aiFinderStatus",
                "Step 2/2: ローカルで候補 " +
                  info.candidateCount +
                  " 件を抽出し、" +
                  spec.label +
                  " で推薦理由を作成しています...",
              );
            }
          },
        });
        renderAIFinderResult(res);
        setStatus(
          "aiFinderStatus",
          spec.label +
            "（" +
            llmConfig.model +
            "）が候補 " +
            res.candidateCount +
            " 件から " +
            res.matches.length +
            " 件を提案しました。",
        );
      } catch (err) {
        setStatus("aiFinderStatus", err.message, true);
      } finally {
        $("aiFinderRun").disabled = false;
      }
    },
  );
};

if (preloaded.length) {
  $("source").value = "import";
  $("msg").textContent =
    preloaded.length + " 件の系統データを初期読み込み済みです。";
}
syncLLMSummary();
route();
