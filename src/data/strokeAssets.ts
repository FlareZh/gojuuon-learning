import { STROKE_ASSET_DIR } from "@/constants/product";
import type { ScriptKind } from "./gojuuon";

/**
 * 笔顺 GIF：来自小楠日语官方打包（https://riyutool.com/50yintu-bishun/）。
 * 源站仅有清音。练习对照时非清音显示静态字形；五十音图可回退到对应清音动图。
 */

/** 源站用 `hu` 表示 ふ；入库时改名为 `fu`。 */
const SEION_IDS = [
  "a",
  "i",
  "u",
  "e",
  "o",
  "ka",
  "ki",
  "ku",
  "ke",
  "ko",
  "sa",
  "shi",
  "su",
  "se",
  "so",
  "ta",
  "chi",
  "tsu",
  "te",
  "to",
  "na",
  "ni",
  "nu",
  "ne",
  "no",
  "ha",
  "hi",
  "fu",
  "he",
  "ho",
  "ma",
  "mi",
  "mu",
  "me",
  "mo",
  "ya",
  "yu",
  "yo",
  "ra",
  "ri",
  "ru",
  "re",
  "ro",
  "wa",
  "wo",
  "n",
] as const;

type SeionId = (typeof SEION_IDS)[number];

const SEION_SET = new Set<string>(SEION_IDS);

/** 浊音 / 半浊音 → 对应清音基底 */
const DAKUON_BASE: Record<string, SeionId> = {
  ga: "ka",
  gi: "ki",
  gu: "ku",
  ge: "ke",
  go: "ko",
  za: "sa",
  ji: "shi",
  zu: "su",
  ze: "se",
  zo: "so",
  da: "ta",
  di: "chi",
  du: "tsu",
  de: "te",
  do: "to",
  ba: "ha",
  bi: "hi",
  bu: "fu",
  be: "he",
  bo: "ho",
  pa: "ha",
  pi: "hi",
  pu: "fu",
  pe: "he",
  po: "ho",
};

/** 拗音 → [辅音清音, や/ゆ/よ] */
const YOUON_PARTS: Record<string, [SeionId, SeionId]> = {
  kya: ["ki", "ya"],
  kyu: ["ki", "yu"],
  kyo: ["ki", "yo"],
  sha: ["shi", "ya"],
  shu: ["shi", "yu"],
  sho: ["shi", "yo"],
  cha: ["chi", "ya"],
  chu: ["chi", "yu"],
  cho: ["chi", "yo"],
  nya: ["ni", "ya"],
  nyu: ["ni", "yu"],
  nyo: ["ni", "yo"],
  hya: ["hi", "ya"],
  hyu: ["hi", "yu"],
  hyo: ["hi", "yo"],
  mya: ["mi", "ya"],
  myu: ["mi", "yu"],
  myo: ["mi", "yo"],
  rya: ["ri", "ya"],
  ryu: ["ri", "yu"],
  ryo: ["ri", "yo"],
  gya: ["ki", "ya"],
  gyu: ["ki", "yu"],
  gyo: ["ki", "yo"],
  ja: ["shi", "ya"],
  ju: ["shi", "yu"],
  jo: ["shi", "yo"],
  bya: ["hi", "ya"],
  byu: ["hi", "yu"],
  byo: ["hi", "yo"],
  pya: ["hi", "ya"],
  pyu: ["hi", "yu"],
  pyo: ["hi", "yo"],
};

/**
 * 为相对路径加上 Vite `BASE_URL`（适配 GitHub Pages 子路径）。
 * @param path - 不以或已以 `/` 开头均可
 * @returns 绝对站点路径
 * @副作用 无
 */
function withBase(path: string): string {
  const base = import.meta.env.BASE_URL;
  const normalized = path.replace(/^\//, "");
  return `${base}${normalized}`;
}

/**
 * 拼装单个清音笔顺 GIF 路径。
 * @param script - 字体
 * @param id - 清音罗马音 id（仓库内 `fu` 对应源站 `hu`）
 * @returns 可给 `<img src>` 使用的 URL
 * @副作用 无
 */
function gifPath(script: ScriptKind, id: SeionId): string {
  return withBase(`${STROKE_ASSET_DIR}/${script}/${id}.gif`);
}

/**
 * 按假名 id 与字体解析笔顺 GIF；无动图时返回 `null`。
 * @param entryId - 五十音条目 id
 * @param script - 平 / 片
 * @returns GIF URL，或 `null`（显示静态字形）
 * @副作用 无
 */
export function resolveStrokeUrl(entryId: string, script: ScriptKind): string | null {
  if (!SEION_SET.has(entryId)) return null;
  return gifPath(script, entryId as SeionId);
}

/** 五十音图笔顺预览：自身清音，或回退到对应清音（拗音拆成两段） */
export interface StrokePreview {
  /** 实际播放的清音 id */
  assetIds: SeionId[];
  urls: string[];
  /** 是否借用了其他清音动图 */
  fallback: boolean;
}

/**
 * 解析五十音图中应播放的笔顺动图。
 * 清音用自身 GIF；浊音 / 半浊音用对应清音；拗音用辅音清音 + やゆよ。
 * @param entryId - 五十音条目 id
 * @param script - 平 / 片
 * @returns 预览资源；无法映射时 `null`
 * @副作用 无
 */
export function resolveStrokePreview(entryId: string, script: ScriptKind): StrokePreview | null {
  if (SEION_SET.has(entryId)) {
    const id = entryId as SeionId;
    return { assetIds: [id], urls: [gifPath(script, id)], fallback: false };
  }

  const dakuon = DAKUON_BASE[entryId];
  if (dakuon) {
    return { assetIds: [dakuon], urls: [gifPath(script, dakuon)], fallback: true };
  }

  const youon = YOUON_PARTS[entryId];
  if (youon) {
    return {
      assetIds: [...youon],
      urls: youon.map((id) => gifPath(script, id)),
      fallback: true,
    };
  }

  return null;
}

/**
 * 预取笔顺 GIF，暖热 HTTP / Service Worker 缓存（书写阶段即可调用）。
 * @param urls - 待预取 URL（会忽略空值）
 * @returns 无
 * @副作用 发起 `fetch`；失败静默忽略
 */
export function prefetchStrokeUrls(urls: readonly (string | null | undefined)[]): void {
  for (const url of urls) {
    if (!url) continue;
    void fetch(url, { credentials: "same-origin", mode: "same-origin" }).catch(() => {
      /* 忽略；对照阶段 img 会再试 */
    });
  }
}

/**
 * 列出仓库内全部清音笔顺 GIF 路径（约 820KB），供空闲预热。
 * @returns 平假名 + 片假名全部清音 URL
 * @副作用 无
 */
export function allSeionStrokeUrls(): string[] {
  const scripts: ScriptKind[] = ["hiragana", "katakana"];
  const urls: string[] = [];
  for (const script of scripts) {
    for (const id of SEION_IDS) {
      urls.push(gifPath(script, id));
    }
  }
  return urls;
}
