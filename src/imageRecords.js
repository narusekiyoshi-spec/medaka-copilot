import { parse } from "./importer.js";
import Ajv from "ajv/dist/2020.js";
import schema from "../schemas/image.json" with { type: "json" };
const check = new Ajv({ strictRequired: false }).compile(schema);
export const keys = Object.keys(schema.properties);
const jp = [
  "画像ID",
  "系統番号",
  "画像URL",
  "画像ファイル名",
  "画像説明",
  "画像の種類",
  "掲載元URL",
  "利用条件",
];
const base = (name) => name.split(/[\\/]/).pop();
const norm = (s) =>
  s
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[\s_-]/g, "");
export function metadata(raw, ext) {
  const { header, rows } = parse(raw, ext);
  const mapped = header.map((h) =>
    keys.find(
      (k, i) =>
        norm(h) === norm(k) ||
        norm(h) === norm(jp[i]) ||
        (i === 1 && norm(h) === "系統id"),
    ),
  );
  const used = mapped.filter(Boolean);
  if (new Set(used).size !== used.length)
    throw Error("同じ画像項目の列が複数あります。");
  if (!used.includes("image_id") || !used.includes("strain_id"))
    throw Error("画像台帳には image_id と strain_id の列が必要です。");
  return {
    ignored: header.filter((_, i) => !mapped[i]),
    list: rows.map((row) => {
      const data = {};
      let issue = row.length === header.length ? "" : "列数不一致";
      mapped.forEach((k, i) => {
        if (!k || row[i] == null) return;
        if (typeof row[i] !== "string") {
          issue = k + " は文字列で指定";
          return;
        }
        const text = row[i].trim();
        if (text) data[k] = text;
      });
      return { data, issue };
    }),
  };
}
export function match(list, files, ids, taken) {
  const byName = new Map(),
    counts = new Map();
  for (const f of files) byName.set(f.name, byName.has(f.name) ? null : f);
  const rows =
    list ??
    files.map((f) => {
      const stem = f.name.replace(/\.[^.]+$/, "");
      const matches = [...ids].filter(
        (id) => id === stem || stem.startsWith(id + "_"),
      );
      return {
        data: {
          image_id: f.name,
          strain_id: matches[0] || "",
          image_filename: f.name,
        },
        issue:
          matches.length === 1
            ? ""
            : matches.length
              ? "番号が曖昧です。台帳を指定"
              : "系統番号を特定できません",
      };
    });
  for (const { data: d } of rows)
    counts.set(d.image_id, (counts.get(d.image_id) || 0) + 1);
  return rows.map(({ data: d, issue }) => {
    const name = base(d.image_filename || "");
    const file = byName.get(name);
    if (!issue && !check(d))
      issue = "画像ID・系統番号・ファイル名またはURLが必要です";
    if (!issue && !ids.has(d.strain_id)) issue = "未登録の系統番号";
    if (!issue && (taken.has(d.image_id) || counts.get(d.image_id) > 1))
      issue = "画像ID重複";
    if (!issue && d.image_url) {
      try {
        const u = new URL(d.image_url);
        if (u.protocol !== "https:" || u.username || u.password) throw Error();
      } catch {
        issue = "画像URLは認証情報のないHTTPSのみ";
      }
    }
    if (!issue && file === null) issue = "同名ファイルが複数あります";
    if (!issue && !file && !d.image_url) issue = "画像ファイル未選択";
    if (
      !issue &&
      file &&
      (!/\.(jpe?g|png|webp)$/i.test(name) || file.size > 20000000)
    )
      issue = "非対応の形式または20 MB超";
    return { data: d, file, issue };
  });
}
