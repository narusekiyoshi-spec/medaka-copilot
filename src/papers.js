export const EUROPE_PMC_ENDPOINT =
  "https://www.ebi.ac.uk/europepmc/webservices/rest/search";

export function stripMarkup(text) {
  return String(text || "")
    .replace(/<[^>]+>/g, " ")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\s+/g, " ")
    .trim();
}

export function buildEuropePmcQuery(
  rawQuery,
  { medakaOnly = true, oaOnly = false } = {},
) {
  const q = String(rawQuery || "").trim();
  if (!q) throw Error("検索キーワードを入力してください。");
  const parts = ["(" + q + ")"];
  if (medakaOnly && !/\b(medaka|oryzias)\b/i.test(q)) {
    parts.unshift('("Oryzias latipes" OR "Oryzias" OR medaka)');
  }
  if (oaOnly) parts.push("OPEN_ACCESS:y");
  return parts.join(" AND ");
}

export function paperUrl(raw) {
  const doi = String(raw?.doi || "").trim();
  if (doi) return "https://doi.org/" + encodeURI(doi);
  const pmid = String(raw?.pmid || "").trim();
  if (pmid)
    return "https://europepmc.org/article/MED/" + encodeURIComponent(pmid);
  const pmcid = String(raw?.pmcid || "").trim();
  if (pmcid)
    return "https://europepmc.org/article/PMC/" + encodeURIComponent(pmcid);
  const id = String(raw?.id || "").trim();
  const src = String(raw?.source || "MED").trim();
  return id
    ? "https://europepmc.org/article/" +
        encodeURIComponent(src) +
        "/" +
        encodeURIComponent(id)
    : "";
}

export function normalizePaper(raw, index) {
  return {
    refId: String(index + 1),
    title: stripMarkup(raw?.title || "（無題）"),
    authors: stripMarkup(raw?.authorString || ""),
    journal: stripMarkup(
      raw?.journalTitle || raw?.bookOrReportDetails?.publisher || "",
    ),
    year: String(raw?.pubYear || "").trim(),
    pmid: String(raw?.pmid || "").trim(),
    pmcid: String(raw?.pmcid || "").trim(),
    doi: String(raw?.doi || "").trim(),
    url: paperUrl(raw),
    isOpenAccess: raw?.isOpenAccess === "Y",
    citedByCount: Number(raw?.citedByCount || 0),
    abstract: stripMarkup(raw?.abstractText || ""),
  };
}

export async function searchEuropePmc(
  rawQuery,
  { medakaOnly = true, oaOnly = false, sort = "", pageSize = 8 } = {},
  fetchImpl = fetch,
) {
  const queryUsed = buildEuropePmcQuery(rawQuery, { medakaOnly, oaOnly });
  const params = new URLSearchParams({
    query: queryUsed,
    resultType: "core",
    format: "json",
    pageSize: String(Math.min(Math.max(Number(pageSize) || 8, 1), 20)),
  });
  if (sort) params.set("sort", sort);
  const url = EUROPE_PMC_ENDPOINT + "?" + params.toString();

  let res;
  try {
    res = await fetchImpl(url, {
      method: "GET",
      headers: { Accept: "application/json" },
    });
  } catch {
    throw Error(
      "Europe PMC に接続できませんでした。ネットワーク接続を確認してください。",
    );
  }
  const text = await res.text();
  if (!res.ok) {
    throw Error("Europe PMC 検索に失敗しました（HTTP " + res.status + "）。");
  }
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    throw Error("Europe PMC から有効な JSON 応答を受け取れませんでした。");
  }
  const list = Array.isArray(data?.resultList?.result)
    ? data.resultList.result
    : [];
  return {
    hitCount: Number(data?.hitCount || list.length),
    queryUsed,
    papers: list.map(normalizePaper),
  };
}
