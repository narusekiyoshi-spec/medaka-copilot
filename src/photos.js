import { keys, metadata, match } from "./imageRecords.js";
const $ = (id) => document.getElementById(id);
const norm = (s) => s.normalize("NFKC").toLowerCase();
const text = (d) =>
  norm(
    [d.image_id, d.strain_id, d.image_filename, d.caption, d.image_type].join(
      " ",
    ),
  );
function add(root, tag, value = "") {
  const n = document.createElement(tag);
  n.textContent = value;
  root.append(n);
  return n;
}
function save(name, body, type) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([body], { type }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 3000);
}
async function thumbnailBlob(file) {
  const bitmap = await createImageBitmap(file, {
    resizeWidth: 420,
    resizeQuality: "medium",
  });
  try {
    if (bitmap.height > 4000) throw Error();
    const c = document.createElement("canvas");
    c.width = bitmap.width;
    c.height = bitmap.height;
    c.getContext("2d").drawImage(bitmap, 0, 0);
    const blob = await new Promise((resolve) =>
      c.toBlob(resolve, "image/webp", 0.87),
    );
    if (!blob) throw Error();
    return blob;
  } finally {
    bitmap.close();
  }
}
export function initPhotos(records, confirmIt, renderFinder) {
  const all = new Map(),
    group = new Map();
  let pending = [],
    version = 0,
    limit = 36,
    full = null;
  function preview(row) {
    const d = row.data;
    $("zoomName").textContent = d.strain_id + "　" + d.image_id;
    $("zoomText").textContent = [
      d.caption,
      d.image_type,
      d.image_filename,
      d.source_url && "出典：" + d.source_url,
      "利用条件：" + (d.license || "未確認"),
    ]
      .filter(Boolean)
      .join("\n");
    const root = $("zoomBody");
    root.replaceChildren();
    function load(url) {
      root.replaceChildren();
      const im = add(root, "img");
      im.alt = d.caption || d.image_id;
      im.referrerPolicy = "no-referrer";
      im.onerror = () => {
        root.replaceChildren();
        add(
          root,
          "p",
          "画像を表示できません。ファイルまたはURLを確認してください。",
        );
      };
      im.src = url;
    }
    if (row.file) {
      full = URL.createObjectURL(row.file);
      load(full);
    } else {
      add(
        root,
        "p",
        "外部サイトに画像のリクエストを送信します。送信先を確認してください。",
      );
      add(root, "small", d.image_url);
      const go = add(root, "button", "このURLの画像を表示");
      go.className = "outline";
      go.onclick = () => {
        load(d.image_url);
      };
    }
    $("zoom").showModal();
  }
  $("zoom").onclose = () => {
    $("zoomBody").replaceChildren();
    if (full) URL.revokeObjectURL(full);
    full = null;
  };
  function button(root, r, mini = false) {
    const b = add(root, "button");
    if (mini) b.className = "previewPhoto";
    b.setAttribute("aria-label", "画像を拡大 " + r.data.image_id);
    if (r.thumb) {
      const image = add(b, "img");
      image.loading = "lazy";
      image.alt = r.data.caption || r.data.image_id;
      image.src = r.thumb;
    } else b.textContent = "外部画像を確認";
    b.onclick = () => preview(r);
  }
  function gallery() {
    const terms = norm($("picQuery").value).trim().split(/\s+/);
    const filter = $("picFilter").value;
    const names = new Map(records().map((r) => [r.strain_id, r.strain_name]));
    const root = $("gallery");
    root.replaceChildren();
    let count = 0;
    for (const r of all.values()) {
      const d = r.data;
      if (filter && d.image_type !== filter) continue;
      const title = d.strain_id + "　" + names.get(d.strain_id);
      const haystack = norm(title) + " " + text(d);
      if (!terms.every((t) => haystack.includes(t))) continue;
      if (++count > limit) continue;
      const fig = add(root, "figure");
      button(fig, r);
      const caption = add(fig, "figcaption");
      add(caption, "b", title);
      add(
        caption,
        "small",
        [d.image_id, d.image_type].filter(Boolean).join(" / "),
      );
      add(caption, "div", d.caption || "説明なし");
      add(caption, "small", "利用条件：" + (d.license || "未確認"));
    }
    $("picCount").textContent = count + " 枚 / 全 " + all.size + " 枚";
    $("picMore").hidden = count <= limit;
    $("picSave").disabled = !all.size;
    $("picRemove").hidden = !all.size;
  }
  function update() {
    $("picQuery").value = "";
    const filter = $("picFilter");
    filter.replaceChildren(new Option("すべて", ""));
    for (const t of new Set(
      [...all.values()].map((r) => r.data.image_type).filter(Boolean),
    ))
      filter.add(new Option(t, t));
    limit = 36;
    gallery();
    renderFinder();
  }
  function reset() {
    $("picApply").textContent = "正常な画像を追加";
    version++;
    pending = [];
    $("picLocal").value = "";
    $("picMeta").value = "";
    $("picApply").disabled = true;
    $("picReport").replaceChildren();
    $("picStatus").textContent = "";
    $("picError").textContent = "";
  }
  async function inspect() {
    $("picApply").textContent = "正常な画像を追加";
    const v = ++version;
    pending = [];
    $("picApply").disabled = true;
    $("picError").textContent = "";
    $("picReport").replaceChildren();
    const file = $("picMeta").files[0],
      files = [...$("picLocal").files];
    $("picStatus").textContent = "";
    if (!file && !files.length) return;
    try {
      if (file?.size > 10000000 || files.length > 1000)
        throw Error("台帳は10 MB、画像は一度に1,000枚までです。");
      let meta;
      if (file)
        meta = metadata(
          new TextDecoder("utf-8", { fatal: true }).decode(
            await file.arrayBuffer(),
          ),
          file.name.split(".").pop().toLowerCase(),
        );
      if (v !== version) return;
      const rows = match(
        meta?.list,
        files,
        new Set(records().map((r) => r.strain_id)),
        all,
      );
      const used = new Set(rows.map((r) => r.file));
      const unused = files.filter((f) => !used.has(f)).length;
      if (rows.length > 1000)
        throw Error("1回の上限は1,000件です。台帳を分割してください。");
      const good = [];
      for (const [i, r] of rows.entries()) {
        if (v !== version) return;
        $("picStatus").textContent =
          "画像を確認中 " + (i + 1) + " / " + rows.length;
        if (!r.issue && r.file) {
          try {
            r.blob = await thumbnailBlob(r.file);
          } catch {
            r.issue = "画像を読み込めません";
          }
        }
        if (v !== version) return;
        if (!r.issue) good.push(r);
        const d = r.data;
        const line = add(
          $("picReport"),
          "p",
          [
            i + 1,
            d.strain_id || "番号なし",
            d.image_id,
            d.image_filename,
            d.caption,
            r.issue || (r.file ? "正常" : "URLのみ・未取得"),
          ]
            .filter(Boolean)
            .join("　"),
        );
        if (r.issue) line.className = "bad";
      }
      pending = good;
      $("picStatus").textContent =
        "追加可能 " +
        good.length +
        " 件 / 要確認 " +
        (rows.length - good.length) +
        " 件 / 台帳外のファイル " +
        unused +
        " 件" +
        (meta?.ignored.length
          ? "　対象外の列：" + meta.ignored.join("、")
          : "");
      $("picApply").textContent = good.length + " 件を追加";
      $("picApply").disabled = !good.length;
    } catch (e) {
      if (v === version)
        $("picError").textContent =
          e instanceof TypeError
            ? "文字コードをUTF-8にしてください。"
            : e.message;
    }
  }
  $("picMeta").onchange = $("picLocal").onchange = inspect;
  $("picReset").onclick = reset;
  $("picApply").onclick = () => {
    const n = pending.length;
    for (const r of pending) {
      if (r.blob) {
        r.thumb = URL.createObjectURL(r.blob);
        delete r.blob;
      }
      const d = r.data;
      all.set(d.image_id, r);
      if (!group.has(d.strain_id)) group.set(d.strain_id, []);
      group.get(d.strain_id).push(r);
    }
    reset();
    update();
    $("picStatus").textContent =
      n + " 件を追加しました。系統検索にも反映済みです。";
    $("gallery").parentElement.scrollIntoView({ block: "start" });
  };
  function clear() {
    reset();
    for (const r of all.values()) if (r.thumb) URL.revokeObjectURL(r.thumb);
    all.clear();
    group.clear();
    update();
  }
  $("picRemove").onclick = () =>
    confirmIt(
      "全画像の紐付けを解除しますか？ 元ファイルには影響しません。",
      clear,
    );
  $("picTemplate").onclick = () =>
    save(
      "NBRP_Medaka_images.csv",
      "\uFEFF" + keys.join(",") + "\r\n",
      "text/csv;charset=utf-8",
    );
  $("picSave").onclick = () =>
    save(
      "medaka-images.json",
      JSON.stringify(
        [...all.values()].map((r) => r.data),
        null,
        2,
      ),
      "application/json",
    );
  $("picQuery").oninput = $("picFilter").onchange = () => {
    limit = 36;
    gallery();
  };
  $("picMore").onclick = () => {
    limit += 36;
    gallery();
  };
  return {
    clear,
    refresh() {
      $("strainCount").textContent = records().length + " 件";
      gallery();
      inspect();
    },
    text(id) {
      return (group.get(id) || []).map((r) => text(r.data)).join(" ");
    },
    thumbnail(item, id, terms) {
      const rows = group.get(id);
      if (!rows) return;
      const first =
        rows.find((r) => terms.some((t) => t && text(r.data).includes(t))) ||
        rows[0];
      const summary = item.querySelector("summary");
      if (first.thumb) {
        const img = add(summary, "img");
        img.alt = first.data.image_id;
        img.loading = "lazy";
        img.src = first.thumb;
        img.style.cssText =
          "width:95px;height:60px;object-fit:contain;vertical-align:middle;margin-left:15px;background:#eef5f5";
      }
      add(summary, "small", "画像 " + rows.length + " 枚　詳細を開いて拡大");
      const strip = add(item, "div");
      for (const r of rows) {
        button(strip, r, true);
        add(
          strip,
          "small",
          [r.data.image_id, r.data.caption, r.data.image_type]
            .filter(Boolean)
            .join(" / "),
        );
      }
    },
  };
}
