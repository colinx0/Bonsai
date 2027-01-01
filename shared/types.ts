export type ProjectType = "exam" | "skill";
export type Phase = "test" | "learn" | "gaps" | "practice";
export const PHASES: Phase[] = ["test", "learn", "gaps", "practice"];

export type User = { id: string; email: string; name: string };

export type Source = {
  id: string;
  kind: "file" | "text" | "web" | "youtube" | "drive" | "wikipedia";
  title: string;
  origin: string | null;
  chars: number;
  status: "processing" | "ready" | "error";
  error: string | null;
  createdAt: number;
};

export type Topic = {
  id: string;
  parentId: string | null;
  name: string;
  summary: string;
  weight: number;
  hue: number;
  mastery: number;
  evidence: number;
};

export type Level = {
  /** 0 to 100. Predicted exam percent, or mastery score. */
  value: number;
  letter: string | null;
  confidence: "none" | "low" | "medium" | "high";
};

export type ProjectCard = {
  id: string;
  name: string;
  type: ProjectType;
  sample: boolean;
  updatedAt: number;
  phase: Phase;
  sourceCount: number;
  level: Level;
  pillars: { name: string; mastery: number; hue: number }[];
};

export type Project = {
  id: string;
  name: string;
  type: ProjectType;
  sample: boolean;
  phase: Phase;
  cycle: number;
  mapStale: boolean;
  mapStatus: "idle" | "building" | "error";
  mapError: string | null;
  mapProgress: Progress | null;
  focus: string[];
  level: Level;
  sources: Source[];
  topics: Topic[];
  history: { id: string; kind: string; topic: string | null; score: number; note: string; createdAt: number }[];
  notes: { id: string; text: string; createdAt: number }[];
  canExam: boolean;
};

export type AiStatus = {
  provider: "gemini" | "groq" | "ollama" | "none";
  vision: boolean;
  label: string;
};

/* ---------- visuals ---------- */

export type Mark = "idle" | "active" | "queued" | "done" | "path" | "muted" | "swap";

export type Frame = {
  note: string;
  /** Ids of the node, cell, or grid square this step acts on. */
  focus: string[];
  /** Set when "what happens next" has one clear answer: the focus of this frame. */
  ask?: string;
  graph?: {
    nodes: { id: string; label: string; x: number; y: number; state: Mark; badge?: string }[];
    edges: { from: string; to: string; label?: string; state: Mark; directed: boolean }[];
  };
  array?: { cells: { label: string; state: Mark }[]; pointers: { index: number; label: string }[] };
  grid?: { cols: string[]; rows: { label: string; cells: { label: string; state: Mark }[] }[] };
  aux?: { label: string; items: string[] }[];
};

export type TraceStep = { line: number; depth: number; fn: string; vars: Record<string, string>; out: string };

export type DiagramPart = { name: string; x: number; y: number };

export type Visual =
  | { id: string; type: "algorithm"; title: string; frames: Frame[] }
  | { id: string; type: "code"; title: string; code: string; steps: TraceStep[]; stdout: string }
  | {
      id: string;
      type: "diagram";
      title: string;
      mediaId: string;
      width: number;
      height: number;
      parts: DiagramPart[];
      credit: { author: string; license: string; url: string };
    };

export type Segment = {
  say: string;
  /** Which visual is on screen, and the frame, step or part being discussed. */
  visual: string | null;
  at: number | null;
};

/* ---------- activities ---------- */

export type Question =
  | { id: string; type: "flashcard"; topicId: string; prompt: string; answer: string }
  | { id: string; type: "mcq"; topicId: string; prompt: string; code: string | null; options: string[] }
  | { id: string; type: "blank"; topicId: string; prompt: string; code: string | null }
  | { id: string; type: "short"; topicId: string; prompt: string; code: string | null };

export type QuestionResult = {
  id: string;
  score: number;
  answer: string;
  given: string;
  explanation: string;
};

export type TestView = {
  kind: "quick" | "exam";
  format: "flashcards" | "mcq" | "blanks" | "mixed";
  reason: string;
  minutes: number;
  questions: Question[];
};

/** Gemini voice names, with the word people see. */
export const VOICES = { Sulafat: "Warm", Charon: "Calm", Achird: "Friendly", Puck: "Upbeat" } as const;
export type VoiceId = keyof typeof VOICES;
/** `marks` holds the second at which each segment starts. `limited` means the last try to record did not work. */
export type LessonAudio = { status: "recording" | "ready" | "none"; voice: VoiceId; mediaId: string | null; marks: number[]; seconds: number; limited?: boolean };

export type LearnView = {
  kind: "lecture";
  title: string;
  visualsOn: boolean;
  visuals: Visual[];
  segments: Segment[];
  dropped: string[];
  audio: LessonAudio;
};

export type GapsView = {
  kind: "chat";
  messages: { role: "user" | "tutor"; text: string }[];
  starters: string[];
};

export type PracticeKind = "explain" | "blanks" | "bug" | "trace";

export type BlankPiece = { text: string } | { blank: number; width: number };

export type PracticeView =
  | { kind: "explain"; reason: string; topic: string; prompt: string; hints: string[] }
  | { kind: "blanks"; reason: string; topic: string; title: string; isCode: boolean; round: number; rounds: number; pieces: BlankPiece[]; full: boolean; last: { answer: string; given: string; ok: boolean }[] | null }
  | { kind: "bug"; reason: string; topic: string; task: string; code: string; expected: string; actual: string }
  | {
      kind: "trace";
      reason: string;
      topic: string;
      title: string;
      mode: "algorithm" | "code";
      question: string;
      /** How the learner answers: click a node or cell, click a line, or type a value. */
      answerWith: "click" | "line" | "value";
      index: number;
      total: number;
      frame: Frame | null;
      code: string | null;
      step: TraceStep | null;
      log: { question: string; correct: boolean; given: string; answer: string }[];
    };

export type ActivityView = TestView | LearnView | GapsView | PracticeView;

export type Activity = {
  id: string;
  phase: Phase;
  status: "generating" | "ready" | "done" | "error";
  progress: Progress | null;
  error: string | null;
  topics: string[];
  view: ActivityView | null;
  result: ActivityResult | null;
};

export type ActivityResult = {
  score: number;
  summary: string;
  questions?: QuestionResult[];
  good?: string[];
  fix?: string[];
  answer?: string;
  changes: { topic: string; before: number; after: number; hue: number }[];
};

/** How far along a job is. `from` and `to` are where the current step starts and ends on the bar, from 0 to 1. */
export type Progress = {
  steps: string[];
  at: number;
  note: string;
  from: number;
  to: number;
  /** How much of this step is done, or null when only time can tell. */
  part: number | null;
  /** Seconds this step usually takes. */
  expect: number;
  age: number;
  stepAge: number;
};
