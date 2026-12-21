/**
 * 阶段阶梯式间隔重复（非 FSRS）的统计与排程辅助。
 */
import {
  CORRECT_INTERVAL_MS,
  DUE_LABEL_THRESHOLDS,
  MS,
  PROGRESS_TONE,
  SCHEDULE_MIDNIGHT_MIN_MS,
  SCHEDULE_NOON_HOUR,
  SrsStageLevel,
  WRONG_STAGE_PENALTY,
} from "@/constants/product";

/** SRS 阶段字面量类型：0 新卡 … 5 成熟 */
type SrsStage = 0 | 1 | 2 | 3 | 4 | 5;

/** 单个「假名 × 字体」的练习统计与排程字段 */
export interface ItemStats {
  correct: number;
  wrong: number;
  currentCorrect: number;
  currentWrong: number;
  maxCorrect: number;
  maxWrong: number;
  stage: SrsStage;
  /** 下次到期的 epoch 毫秒；null 表示尚未引入的新卡 */
  dueAt: number | null;
  lastReviewedAt: number | null;
}

/** 空统计模板（新卡初始态） */
const EMPTY_STATS: ItemStats = {
  correct: 0,
  wrong: 0,
  currentCorrect: 0,
  currentWrong: 0,
  maxCorrect: 0,
  maxWrong: 0,
  stage: SrsStageLevel.NEW,
  dueAt: null,
  lastReviewedAt: null,
};

/**
 * 复制一份空的统计对象。
 * @param 无
 * @returns 独立的空 {@link ItemStats}
 * @副作用 无
 */
export function emptyStats(): ItemStats {
  return { ...EMPTY_STATS };
}

/**
 * 将阶段编号转为界面展示文案。
 * @param stage - SRS 阶段 0–5
 * @returns 「新卡」/「学习中」/「复习中」/「成熟」
 * @副作用 无
 */
export function stageLabel(stage: SrsStage): string {
  if (stage === SrsStageLevel.NEW) return "新卡";
  if (stage <= SrsStageLevel.LEARNING_MAX) return "学习中";
  if (stage <= SrsStageLevel.REVIEW_MAX) return "复习中";
  return "成熟";
}

/**
 * 将任意数字钳制到合法 SRS 阶段。
 * @param n - 原始数值
 * @returns 0–5 的整数阶段
 * @副作用 无
 */
function clampStage(n: number): SrsStage {
  const v = Math.max(SrsStageLevel.NEW, Math.min(SrsStageLevel.MAX, Math.round(n)));
  return v as SrsStage;
}

/**
 * 判断是否为从未练过的新卡。
 * @param stats - 条目统计
 * @returns 是否为新卡
 * @副作用 无
 */
export function isNewCard(stats: ItemStats): boolean {
  return (
    stats.stage === SrsStageLevel.NEW &&
    stats.dueAt === null &&
    stats.correct === 0 &&
    stats.wrong === 0
  );
}

/**
 * 判断当前时刻是否已到期（含「今日刚引入、待首次作答」的卡）。
 * @param stats - 条目统计
 * @param now - 当前 epoch 毫秒
 * @returns 是否到期
 * @副作用 无
 */
export function isDue(stats: ItemStats, now: number): boolean {
  if (stats.dueAt == null) return false;
  return stats.dueAt <= now;
}

/**
 * 判断是否为今日额度引入、尚未批改的待练卡（计入重建队列，但不算「到期复习」）。
 * @param stats - 条目统计
 * @returns 是否为引入待批改
 * @副作用 无
 */
function isIntroducedPending(stats: ItemStats): boolean {
  return (
    stats.stage === SrsStageLevel.NEW &&
    stats.dueAt != null &&
    stats.correct === 0 &&
    stats.wrong === 0 &&
    stats.lastReviewedAt == null
  );
}

/**
 * 是否应在「到期」计数 / 空状态中展示为复习到期（排除仅占用今日新卡名额者）。
 * @param stats - 条目统计
 * @param now - 当前 epoch 毫秒
 * @returns 是否为复习到期
 * @副作用 无
 */
export function isReviewDue(stats: ItemStats, now: number): boolean {
  return isDue(stats, now) && !isIntroducedPending(stats);
}

/**
 * 进度图色调：未练 / 学习中 / 复习中 / 成熟 / 易错。
 * @param stats - 条目统计
 * @returns 与 CSS `data-tone` 对应的字符串
 * @副作用 无
 */
export function progressTone(stats: ItemStats): string {
  if (stats.currentWrong > 0 || (stats.wrong > stats.correct && stats.wrong > 0)) {
    return PROGRESS_TONE.weak;
  }
  if (
    isNewCard(stats) ||
    (stats.stage === SrsStageLevel.NEW && stats.correct === 0 && stats.wrong === 0)
  ) {
    return PROGRESS_TONE.idle;
  }
  if (stats.stage >= SrsStageLevel.MATURE) return PROGRESS_TONE.mature;
  if (stats.stage >= SrsStageLevel.REVIEW_MIN) return PROGRESS_TONE.review;
  return PROGRESS_TONE.learning;
}

/**
 * 根据自评结果更新统计并计算下次到期时间。
 * @param prev - 答题前的统计
 * @param correct - 是否自评正确
 * @param now - 批改时刻（默认当前时间）
 * @returns 更新后的统计（含新阶段与 dueAt）
 * @副作用 无（调用方负责写回存储）
 */
export function applySrsGrade(prev: ItemStats, correct: boolean, now = Date.now()): ItemStats {
  if (correct) {
    const currentCorrect = prev.currentCorrect + 1;
    const nextStage = clampStage(Math.min(SrsStageLevel.MAX, prev.stage + 1));
    const interval = CORRECT_INTERVAL_MS[prev.stage as keyof typeof CORRECT_INTERVAL_MS];
    return {
      correct: prev.correct + 1,
      wrong: prev.wrong,
      currentCorrect,
      currentWrong: 0,
      maxCorrect: Math.max(prev.maxCorrect, currentCorrect),
      maxWrong: prev.maxWrong,
      stage: nextStage,
      dueAt: scheduleDueAt(now, interval),
      lastReviewedAt: now,
    };
  }

  const currentWrong = prev.currentWrong + 1;
  const nextStage = clampStage(Math.max(SrsStageLevel.NEW, prev.stage - WRONG_STAGE_PENALTY));
  return {
    correct: prev.correct,
    wrong: prev.wrong + 1,
    currentCorrect: 0,
    currentWrong,
    maxCorrect: prev.maxCorrect,
    maxWrong: Math.max(prev.maxWrong, currentWrong),
    stage: nextStage,
    dueAt: now,
    lastReviewedAt: now,
  };
}

/**
 * 规范化单条统计（补全缺省字段；不兼容非 SRS 旧版）。
 * @param raw - 可能不完整的原始对象
 * @returns 完整 {@link ItemStats}
 * @副作用 无
 */
function normalizeItem(raw: Partial<ItemStats> & Record<string, unknown>): ItemStats {
  const base = emptyStats();
  return {
    correct: typeof raw.correct === "number" ? raw.correct : base.correct,
    wrong: typeof raw.wrong === "number" ? raw.wrong : base.wrong,
    currentCorrect:
      typeof raw.currentCorrect === "number" ? raw.currentCorrect : base.currentCorrect,
    currentWrong: typeof raw.currentWrong === "number" ? raw.currentWrong : base.currentWrong,
    maxCorrect: typeof raw.maxCorrect === "number" ? raw.maxCorrect : base.maxCorrect,
    maxWrong: typeof raw.maxWrong === "number" ? raw.maxWrong : base.maxWrong,
    stage: clampStage(typeof raw.stage === "number" ? raw.stage : SrsStageLevel.NEW),
    dueAt: typeof raw.dueAt === "number" ? raw.dueAt : raw.dueAt === null ? null : base.dueAt,
    lastReviewedAt:
      typeof raw.lastReviewedAt === "number"
        ? raw.lastReviewedAt
        : raw.lastReviewedAt === null
          ? null
          : base.lastReviewedAt,
  };
}

/**
 * 规范化整表统计（补全字段）。
 * @param existing - 当前 stats 映射
 * @returns 规范化后的完整映射
 * @副作用 无
 */
export function normalizeStatsMap(
  existing: Record<string, Partial<ItemStats>>,
): Record<string, ItemStats> {
  const next: Record<string, ItemStats> = {};
  for (const [key, value] of Object.entries(existing)) {
    next[key] = normalizeItem(value as Partial<ItemStats> & Record<string, unknown>);
  }
  return next;
}

/**
 * 当前本地时刻是否已过中午 12:00（整点本身不算超过）。
 * @param now - 当前 epoch 毫秒
 * @returns 是否已过中午
 * @副作用 无
 */
function isAfterLocalNoon(now: number): boolean {
  const noon = new Date(now);
  noon.setHours(SCHEDULE_NOON_HOUR, 0, 0, 0);
  return now > noon.getTime();
}

/**
 * 按间隔计算下次到期时刻。
 * 不足一天：从现在起加上间隔。
 * 满一天：按天数往后推；若当前已过中午 12 点，天数再加 1。
 * 间隔满 12 小时：对齐到到期日当地 0:00，便于整天可练。
 * @param now - 批改时刻
 * @param intervalMs - 计划间隔毫秒
 * @returns 到期 epoch 毫秒
 * @副作用 无
 */
export function scheduleDueAt(now: number, intervalMs: number): number {
  let dueMs: number;
  if (intervalMs < MS.DAY) {
    dueMs = now + intervalMs;
  } else {
    let days = Math.round(intervalMs / MS.DAY);
    if (isAfterLocalNoon(now)) days += 1;
    const due = new Date(now);
    due.setDate(due.getDate() + days);
    dueMs = due.getTime();
  }

  if (intervalMs >= SCHEDULE_MIDNIGHT_MIN_MS) {
    const due = new Date(dueMs);
    due.setHours(0, 0, 0, 0);
    return due.getTime();
  }
  return dueMs;
}

/**
 * 将到期时间格式化为简短中文相对时间。
 * @param dueAt - 到期 epoch；null 表示未开始
 * @param now - 当前时间
 * @returns 如「已到期」「3 分钟后」「2 小时后」「5 天后」
 * @副作用 无
 */
export function formatDue(dueAt: number | null, now = Date.now()): string {
  if (dueAt == null) return "未开始";
  const delta = dueAt - now;
  if (delta <= 0) return "已到期";
  return `${formatDuration(delta)}后`;
}

/**
 * 将等待时长格式化为「马上 / N 分钟 / N 小时 / N 天」。
 * @param until - 目标 epoch 毫秒；null 表示未知
 * @param now - 当前时间
 * @returns 等待文案（不含「后」）
 * @副作用 无
 */
function formatWait(until: number | null, now: number): string {
  if (until == null) return "稍后";
  const delta = until - now;
  if (delta <= MS.MINUTE) return "马上";
  return formatDuration(delta);
}

/**
 * 空闲页：已经多久没有练习。
 * @param since - 上次练习时间
 * @param now - 当前时间
 * @returns 一句完整文案
 * @副作用 无
 */
export function formatIdleSince(since: number | null, now = Date.now()): string {
  if (since == null) return "还没有练习记录";
  const delta = Math.max(0, now - since);
  if (delta < MS.MINUTE) return "刚才还在练";
  return `已经 ${formatDuration(delta)}没有练习了`;
}

/**
 * 空闲页：距离下次练习还有多久。
 * @param until - 下次可练时间
 * @param now - 当前时间
 * @returns 一句完整文案
 * @副作用 无
 */
export function formatIdleUntil(until: number | null, now = Date.now()): string {
  if (until == null) return "下一张稍后再来";
  const wait = formatWait(until, now);
  if (wait === "马上") return "下一张马上就可以练";
  return `下一张大约 ${wait}后`;
}

/**
 * 将毫秒差格式化为简短中文时长（分钟 / 小时 / 天）。
 * @param deltaMs - 非负毫秒差
 * @returns 如「3 分钟」「2 小时」「5 天」
 * @副作用 无
 */
function formatDuration(deltaMs: number): string {
  const minutes = Math.round(deltaMs / MS.MINUTE);
  if (minutes < DUE_LABEL_THRESHOLDS.minutesBeforeHours) {
    return `${Math.max(1, minutes)} 分钟`;
  }

  const hours = Math.round(deltaMs / MS.HOUR);
  if (hours < DUE_LABEL_THRESHOLDS.hoursBeforeDays) return `${hours} 小时`;

  const days = Math.round(deltaMs / MS.DAY);
  return `${days} 天`;
}

/**
 * 本地次日 0 点的 epoch 毫秒（新卡额度切日）。
 * @param now - 当前时间
 * @returns 次日 00:00:00.000
 * @副作用 无
 */
export function nextLocalMidnight(now = Date.now()): number {
  const d = new Date(now);
  d.setHours(24, 0, 0, 0);
  return d.getTime();
}

/**
 * 生成本地日历日键（YYYY-MM-DD），用于每日新卡额度切日。
 * @param now - 当前 epoch 毫秒
 * @returns 本地日期字符串
 * @副作用 无
 */
export function localDateKey(now = Date.now()): string {
  const d = new Date(now);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}
