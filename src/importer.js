import Papa from "papaparse";
import Ajv from "ajv/dist/2020.js";
import schema from "../schemas/nbrp_public.json" with { type: "json" };
export const columns = Object.keys(schema.properties);
export const labels = Object.fromEntries(
  columns.map((k) => [k, schema.properties[k].title]),
);
export const required = schema.required;
const validate = new Ajv().compile(schema);
const aliases = [
  ["系統ID", "NBRP系統番号", "NBRP ID", "resource_id"],
  ["name", "strain"],
  ["系統型", "系統の種類", "カテゴリー", "category", "type"],
  ["遺伝子シンボル"],
  ["species", "生物種"],
  ["詳細分類"],
  ["説明", "系統の特徴", "特徴全文", "description", "characteristics_en"],
  ["remark", "notes"],
  ["背景系統", "background"],
  ["references", "journal", "論文"],
  ["pubmed_id"],
  [],
  ["提供元", "provider"],
  ["live", "生体"],
  ["frozen sperm", "凍結精子", "FS"],
  ["SA"],
  ["url", "詳細URL"],
  ["更新日", "last updated"],
];
const norm = (s) =>
  s
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[\s._-]/g, "");
const htmlTagRe = /<\/?(?:a|i|b|u|em|strong|sup|sub|pre|span|p|br)\b[^>]*>/i;
const emailRe = /(?:mailto:)?[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/i;
export function sanitizeText(value, key = "") {
  let s = String(value ?? "");
  if (key === "source_url") return s;
  const hasTag = htmlTagRe.test(s);
  const hasEmail = emailRe.test(s);
  if (!hasTag && !hasEmail) return s;
  if (hasTag) {
    s = s
      .replace(/<br\s*\/?>/gi, "\n")
      .replace(/<\/?(?:a|i|b|u|em|strong|sup|sub|pre|span|p)\b[^>]*>/gi, "");
  }
  if (hasEmail) {
    s = s
      .replace(
        /\s*[（(]\s*(?:mailto:)?[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\s*[）)]/gi,
        "",
      )
      .replace(
        /\s*[（(]\s*(?:mailto:)?[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/gi,
        "",
      )
      .replace(
        /(?:mailto:)?[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/gi,
        "",
      );
  }
  return s
    .replace(/[ \t]{2,}/g, " ")
    .replace(/[ \t]+([,.;:!?）)])/g, "$1")
    .replace(/[ \t]*\n[ \t]*/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}
export function autoMap(header) {
  return header.map(
    (h) =>
      columns.find((k, i) =>
        [k, labels[k], ...aliases[i]].some((name) => norm(h) === norm(name)),
      ) || "",
  );
}
function fail(message) {
  throw new Error(message);
}
export function parse(raw, ext) {
  raw = raw.replace(/^\uFEFF/, "");
  if (!raw.trim()) fail("ファイルが空です。");
  let header, rows;
  if (ext === "json") {
    let obj;
    try {
      obj = JSON.parse(raw);
    } catch {
      fail("JSONの構文を確認してください。");
    }
    const list = Array.isArray(obj)
      ? obj
      : Array.isArray(obj?.strains)
        ? obj.strains
        : [obj];
    if (list.some((r) => !r || typeof r !== "object" || Array.isArray(r)))
      fail("JSONは系統オブジェクトまたはその配列を指定してください。");
    if (
      list.some((r) => Object.hasOwn(r, "寄託者") || Object.hasOwn(r, "メール"))
    )
      fail(
        "登録案や個人情報を含むデータは対象外です。単独の登録案はFinder下部から読み込めます。",
      );
    header = [...new Set(list.flatMap(Object.keys))];
    if (header.length > 100 || list.length > 10000)
      fail("上限は100列・10,000件です。");
    rows = list.map((r) =>
      header.map((k) => (Object.hasOwn(r, k) ? r[k] : null)),
    );
  } else {
    if (!["csv", "tsv"].includes(ext))
      fail("CSV・TSV・JSONを選択してください。");
    const parsed = Papa.parse(raw, {
      delimiter: ext === "csv" ? "," : "\t",
      skipEmptyLines: "greedy",
      preview: 10002,
    });
    if (parsed.errors.length)
      fail("引用符などの形式を確認してください：" + parsed.errors[0].message);
    [header, ...rows] = parsed.data;
  }
  if (!rows.length) fail("データ行がありません。");
  if (header.length > 100 || rows.length > 10000)
    fail("上限は100列・10,000件です。");
  header = header.map((h) => h.trim());
  if (header.some((h) => !h) || new Set(header).size !== header.length)
    fail("空欄または同名の列見出しがあります。");
  return { header, rows, map: autoMap(header) };
}
export function review({ rows, header, map }, existing = new Set()) {
  const used = map.filter(Boolean);
  if (new Set(used).size !== used.length)
    fail(
      "同じ項目に複数の列が対応しています。不要な列は対象外にしてください。",
    );
  const missing = required.filter((k) => !used.includes(k));
  if (missing.length)
    fail("列を指定してください：" + missing.map((k) => labels[k]).join("、"));
  const counts = new Map();
  const records = rows.map((row, i) => {
    const data = {},
      errors = [];
    if (row.length !== header.length) errors.push("列数不一致");
    map.forEach((k, j) => {
      if (!k) return;
      const v = row[j];
      if (v != null && typeof v === "object") {
        errors.push(labels[k] + "が配列・オブジェクト");
        return;
      }
      if (typeof v === "number" && !Number.isSafeInteger(v)) {
        errors.push(labels[k] + "は文字列で指定");
        return;
      }
      const text = sanitizeText(v, k);
      if (text.trim()) data[k] = required.includes(k) ? text.trim() : text;
    });
    if (!validate(data))
      errors.push(
        ...required.filter((k) => !data[k]).map((k) => labels[k] + "なし"),
      );
    if (data.source_url) {
      try {
        if (!["https:", "http:"].includes(new URL(data.source_url).protocol))
          throw Error();
      } catch {
        errors.push("URL不正");
      }
    }
    const id = data.strain_id;
    if (id) counts.set(id, (counts.get(id) || 0) + 1);
    return { number: i + 1, data, errors };
  });
  for (const rec of records) {
    const id = rec.data.strain_id;
    rec.duplicate = counts.get(id) > 1 || existing.has(id);
    if (counts.get(id) > 1) rec.errors.push("ファイル内で重複");
    if (existing.has(id)) rec.errors.push("取込済みID");
    rec.status = rec.duplicate ? "重複" : rec.errors.length ? "要確認" : "正常";
  }
  return records;
}
export function category(type) {
  const s = norm(type);
  if (/transgenic|トランスジェニック|遺伝子導入/.test(s))
    return "トランスジェニック系統";
  if (/mutant|変異体/.test(s)) return "変異体系統";
  if (/inbred|近交/.test(s)) return "近交系";
  if (/wild|野生/.test(s)) return "野生由来系統";
  return "その他・未分類";
}
export function parsePmids(value) {
  const seen = new Set();
  const items = [];
  for (const raw of String(value ?? "").split(/[\s,;、|]+/)) {
    if (!raw) continue;
    const cleaned = raw.replace(/^pmid\s*[:：]?\s*/i, "");
    if (/^\d{4,10}$/.test(cleaned)) {
      if (seen.has(cleaned)) continue;
      seen.add(cleaned);
      items.push({
        label: cleaned,
        url: "https://pubmed.ncbi.nlm.nih.gov/" + cleaned + "/",
      });
    } else {
      items.push({ label: raw, url: null });
    }
  }
  return items;
}
export function parseDois(value) {
  const seen = new Set();
  const items = [];
  for (const raw of String(value ?? "").split(/[\s,;、|]+/)) {
    if (!raw) continue;
    const cleaned = raw
      .replace(/^https?:\/\/(?:dx\.)?doi\.org\//i, "")
      .replace(/^doi\s*[:：]?\s*/i, "");
    if (/^10\.\d{4,9}\/[^\s<>"']+$/.test(cleaned)) {
      const key = cleaned.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      items.push({
        label: cleaned,
        url: "https://doi.org/" + encodeURI(cleaned),
      });
    } else {
      items.push({ label: raw, url: null });
    }
  }
  return items;
}
