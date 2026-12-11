export interface SyEventRecord {
  tag: string;
  event: string;
  sid: string;
  quiz?: string;
  src?: string;
  post?: string;
  lang?: string;
  vp?: string;
  targetKind?: string;
  firstExplore?: boolean;
}

export interface QuizAggregateRow {
  quiz: string;
  src: string;
  post: string;
  opens: number;
  explored: number;
  exploreRatePct: number;
  zoomOuts: number;
  nextQuizzes: number;
  shares: number;
  targets: Record<string, number>;
}

export function extractSyEventsFromLogs(lines: readonly string[]): SyEventRecord[];
export function aggregateQuizEvents(
  events: readonly (SyEventRecord | Record<string, unknown>)[],
): QuizAggregateRow[];
