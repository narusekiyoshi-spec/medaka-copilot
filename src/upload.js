import { columns, labels, required, parse, review } from "./importer.js";
import example from "../data/import_example.csv";
const $ = (id) => document.getElementById(id);
function el(root, tag, text = "") {
  const x = document.createElement(tag);
  x.textContent = text;
  root.append(x);
  return x;
}
function download(name, text, type) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([text], { type }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 3000);
}
export function setup(ids, apply) {
  let source = null,
    rows = [],
    page = 0,
    version = 0;
  const normal = () =>
    rows.filter((r) => r.status === "正常").map((r) => r.data);
  $("listcols").textContent = columns.join(", ");
  $("template").onclick = () =>
    download(
      "NBRP_Medaka_strains.csv",
      "\ufeff" + columns.join(",") + "\r\n",
      "text/csv;charset=utf-8",
    );
  function table(id, head) {
    const root = $(id);
    root.replaceChildren();
    const t = el(root, "table"),
      h = el(el(t, "thead"), "tr");
    for (const title of head) el(h, "th", title);
    return el(t, "tbody");
  }
  function display() {
    let data = rows.filter(
      (r) => !$("status").value || r.status === $("status").value,
    );
    let start = page * 20;
    const body = table("report", [
      "番号",
      "系統番号",
      "系統名",
      "系統区分",
      "判定・理由",
    ]);
    for (const r of data.slice(start, start + 20)) {
      const tr = el(body, "tr");
      if (r.errors.length) tr.className = "bad";
      for (const v of [
        r.number,
        r.data.strain_id,
        r.data.strain_name,
        r.data.strain_type,
        [r.status, ...r.errors].join("・"),
      ])
        el(tr, "td", v ?? "―");
    }
    $("prev").disabled = !page;
    $("more").disabled = start + 20 >= data.length;
    $("range").textContent = data.length
      ? start +
        1 +
        "–" +
        Math.min(data.length, start + 20) +
        " / " +
        data.length +
        " 件"
      : "該当なし";
  }
  $("prev").onclick = () => {
    page--;
    display();
  };
  $("more").onclick = () => {
    page++;
    display();
  };
  $("status").onchange = () => {
    page = 0;
    display();
  };
  function check() {
    if (!source) return;
    $("inspected").hidden = true;
    $("problem").textContent = "";
    const ignored = source.map.filter((k) => !k).length;
    $("mapTitle").textContent =
      "列の対応を確認・変更（対象 " +
      (source.map.length - ignored) +
      " 列 / 対象外 " +
      ignored +
      " 列）";
    try {
      rows = review(source, ids());
    } catch (e) {
      rows = [];
      $("problem").textContent = e.message;
      $("mapDetails").open = true;
      return;
    }
    $("stats").replaceChildren();
    for (const label of ["全件", "正常", "要確認", "重複"]) {
      const item = el($("stats"), "small", label);
      el(
        item,
        "b",
        label === "全件"
          ? rows.length
          : rows.filter((r) => r.status === label).length,
      );
    }
    page = 0;
    $("status").value = "";
    display();
    const n = normal().length;
    $("apply").disabled = $("export").disabled = !n;
    $("apply").textContent = n + " 件をFinderに追加 →";
    $("inspected").hidden = false;
  }
  function mapColumns() {
    const body = table("mapping", ["ファイルの列", "先頭の値", "対応する項目"]);
    source.header.forEach((name, i) => {
      const row = el(body, "tr");
      el(row, "td", name);
      el(row, "td", String(source.rows[0][i] ?? "").slice(0, 55));
      const select = el(el(row, "td"), "select");
      select.setAttribute("aria-label", name + "の対応");
      select.add(new Option("対象外", ""));
      for (const k of columns)
        select.add(
          new Option(labels[k] + (required.includes(k) ? "（必須）" : ""), k),
        );
      select.value = source.map[i];
      select.onchange = () => {
        source.map[i] = select.value;
        check();
      };
    });
    $("mapDetails").open = source.map.includes("");
    $("mappingBox").hidden = false;
    check();
  }
  async function load(file) {
    const v = ++version;
    source = null;
    rows = [];
    $("mappingBox").hidden = $("inspected").hidden = true;
    $("problem").textContent = "";
    $("filename").textContent = file?.name || "架空例：import_example.csv";
    try {
      if (file?.size > 10000000)
        throw Error("10 MB以内のファイルを選択してください。");
      const text = file
        ? new TextDecoder("utf-8", { fatal: true }).decode(
            await file.arrayBuffer(),
          )
        : example;
      if (v !== version) return;
      source = parse(
        text,
        file ? file.name.split(".").pop().toLowerCase() : "csv",
      );
      mapColumns();
    } catch (e) {
      if (v === version)
        $("problem").textContent =
          e instanceof TypeError
            ? "UTF-8形式で保存し直してください。"
            : e.message;
    }
  }
  $("upload").onchange = (e) => {
    const f = e.target.files[0];
    e.target.value = "";
    if (f) load(f);
  };
  $("example").onclick = () => load();
  const zone = $("dropzone");
  zone.ondragover = (e) => {
    e.preventDefault();
    zone.classList.add("over");
  };
  zone.ondragleave = () => zone.classList.remove("over");
  zone.ondrop = (e) => {
    e.preventDefault();
    zone.classList.remove("over");
    if (e.dataTransfer.files.length === 1) load(e.dataTransfer.files[0]);
    else $("problem").textContent = "1ファイルずつ指定してください。";
  };
  $("export").onclick = () =>
    download(
      "medaka-public.json",
      JSON.stringify(normal(), null, 2),
      "application/json",
    );
  $("apply").onclick = () => {
    const list = normal();
    if (list.length) {
      apply(list);
      check();
    }
  };
  return check;
}
