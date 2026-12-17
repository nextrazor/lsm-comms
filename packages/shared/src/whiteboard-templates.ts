import type { WhiteboardElementRecord, WhiteboardTemplateId } from "./whiteboard-types.js";

export interface WhiteboardTemplateMeta {
  id: WhiteboardTemplateId;
  title: string;
  description: string;
}

export const WHITEBOARD_TEMPLATES_META: readonly WhiteboardTemplateMeta[] = [
  { id: "blank", title: "Чистый лист", description: "Свободный холст для рисования и схем" },
  {
    id: "kanban",
    title: "Канбан-доска",
    description: "Колонки «Бэклог», «В работе» и «Готово» со стикерами",
  },
  {
    id: "retro",
    title: "Ретроспектива",
    description: "Что прошло хорошо, что улучшить и следующие шаги",
  },
  {
    id: "flowchart",
    title: "Блок-схема",
    description: "Процесс: Старт → Проверка → Разветвление → Финал",
  },
  {
    id: "mindmap",
    title: "Mind Map",
    description: "Центральная идея и ветви по направлениям",
  },
] as const;

class IdCounter {
  private seq = 0;
  private readonly prefix: string;
  constructor(prefix: string) {
    this.prefix = prefix;
  }
  next(tag: string): string {
    this.seq += 1;
    return `${this.prefix}-${tag}-${this.seq}`;
  }
  nonce(): number {
    this.seq += 1;
    return Math.abs((this.seq * 2654435761) % 2_000_000_000) || 1;
  }
}

function makeBaseElement(
  id: string,
  nonce: number,
  now: number,
  type: string,
  x: number,
  y: number,
  width: number,
  height: number,
  extra: Record<string, unknown>,
): WhiteboardElementRecord {
  return {
    id,
    type,
    x,
    y,
    width,
    height,
    angle: 0,
    strokeColor: "#1e293b",
    backgroundColor: "transparent",
    fillStyle: "solid",
    strokeWidth: 2,
    strokeStyle: "solid",
    roughness: 0,
    opacity: 100,
    groupIds: [],
    frameId: null,
    roundness: { type: 3 },
    seed: nonce,
    version: 1,
    versionNonce: nonce,
    isDeleted: false,
    boundElements: null,
    updated: now,
    link: null,
    locked: false,
    ...extra,
  };
}

function makeLabeledBox(
  counter: IdCounter,
  now: number,
  opts: {
    type?: "rectangle" | "diamond" | "ellipse";
    x: number;
    y: number;
    width: number;
    height: number;
    text: string;
    backgroundColor: string;
    strokeColor: string;
    fontSize?: number;
    textColor?: string;
    extraBoundArrowId?: string;
  },
): WhiteboardElementRecord[] {
  const boxId = counter.next("box");
  const textId = counter.next("txt");
  const fontSize = opts.fontSize ?? 16;
  const lineCount = Math.max(1, opts.text.split("\n").length);
  const textHeight = Math.round(fontSize * 1.25 * lineCount);
  const textWidth = Math.max(40, opts.width - 24);
  const bound: Array<{ id: string; type: "text" | "arrow" }> = [{ id: textId, type: "text" }];
  if (opts.extraBoundArrowId) bound.push({ id: opts.extraBoundArrowId, type: "arrow" });

  const shape = makeBaseElement(
    boxId,
    counter.nonce(),
    now,
    opts.type ?? "rectangle",
    opts.x,
    opts.y,
    opts.width,
    opts.height,
    {
      backgroundColor: opts.backgroundColor,
      strokeColor: opts.strokeColor,
      boundElements: bound,
    },
  );
  const label = makeBaseElement(
    textId,
    counter.nonce(),
    now,
    "text",
    opts.x + 12,
    opts.y + Math.round((opts.height - textHeight) / 2),
    textWidth,
    textHeight,
    {
      strokeColor: opts.textColor ?? "#0f172a",
      backgroundColor: "transparent",
      roundness: null,
      text: opts.text,
      originalText: opts.text,
      fontSize,
      fontFamily: 5,
      textAlign: "center",
      verticalAlign: "middle",
      containerId: boxId,
      autoResize: true,
      lineHeight: 1.25,
    },
  );
  return [shape, label];
}

function makeArrow(
  counter: IdCounter,
  now: number,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  strokeColor = "#64748b",
): WhiteboardElementRecord {
  const dx = x2 - x1;
  const dy = y2 - y1;
  return makeBaseElement(
    counter.next("arr"),
    counter.nonce(),
    now,
    "arrow",
    x1,
    y1,
    Math.abs(dx),
    Math.abs(dy),
    {
      strokeColor,
      roundness: { type: 2 },
      points: [
        [0, 0],
        [dx, dy],
      ],
      lastCommittedPoint: null,
      startBinding: null,
      endBinding: null,
      startArrowhead: null,
      endArrowhead: "arrow",
    },
  );
}

export function createStickyNoteElements(opts: {
  idPrefix?: string;
  x: number;
  y: number;
  backgroundColor?: string;
  strokeColor?: string;
  text?: string;
  now?: number;
}): WhiteboardElementRecord[] {
  const now = opts.now ?? Date.now();
  const counter = new IdCounter(
    opts.idPrefix ?? `st-${now.toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
  );
  return makeLabeledBox(counter, now, {
    x: opts.x,
    y: opts.y,
    width: 190,
    height: 150,
    text: opts.text ?? "Новый стикер",
    backgroundColor: opts.backgroundColor ?? "#fef08a",
    strokeColor: opts.strokeColor ?? "#ca8a04",
    fontSize: 18,
  });
}

export function createWhiteboardTemplateElements(
  templateId: WhiteboardTemplateId,
  opts?: { originX?: number; originY?: number; idPrefix?: string; now?: number },
): WhiteboardElementRecord[] {
  if (templateId === "blank") return [];
  const now = opts?.now ?? Date.now();
  const ox = opts?.originX ?? 80;
  const oy = opts?.originY ?? 80;
  const counter = new IdCounter(
    opts?.idPrefix ??
      `tpl-${templateId}-${now.toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
  );
  const out: WhiteboardElementRecord[] = [];

  if (templateId === "kanban") {
    const cols = [
      { title: "Бэклог", bg: "#f1f5f9", border: "#64748b", note: "Собрать требования" },
      { title: "В работе", bg: "#dbeafe", border: "#2563eb", note: "Спроектировать API" },
      { title: "Готово", bg: "#dcfce7", border: "#16a34a", note: "Согласовать макет" },
    ];
    cols.forEach((col, i) => {
      const cx = ox + i * 270;
      out.push(
        ...makeLabeledBox(counter, now, {
          x: cx,
          y: oy,
          width: 240,
          height: 56,
          text: col.title,
          backgroundColor: col.bg,
          strokeColor: col.border,
          fontSize: 18,
        }),
      );
      out.push(
        ...makeLabeledBox(counter, now, {
          x: cx + 15,
          y: oy + 80,
          width: 210,
          height: 120,
          text: col.note,
          backgroundColor: "#fef08a",
          strokeColor: "#ca8a04",
          fontSize: 16,
        }),
      );
    });
    return out;
  }

  if (templateId === "retro") {
    const cols = [
      { title: "Что прошло хорошо", bg: "#dcfce7", border: "#16a34a", note: "Быстрый релиз" },
      { title: "Что можно улучшить", bg: "#fee2e2", border: "#dc2626", note: "Ускорить код-ревью" },
      { title: "Идеи и шаги", bg: "#fef9c3", border: "#ca8a04", note: "Добавить чек-лист" },
    ];
    cols.forEach((col, i) => {
      const cx = ox + i * 270;
      out.push(
        ...makeLabeledBox(counter, now, {
          x: cx,
          y: oy,
          width: 240,
          height: 56,
          text: col.title,
          backgroundColor: col.bg,
          strokeColor: col.border,
          fontSize: 17,
        }),
      );
      out.push(
        ...makeLabeledBox(counter, now, {
          x: cx + 15,
          y: oy + 80,
          width: 210,
          height: 120,
          text: col.note,
          backgroundColor: "#ffffff",
          strokeColor: col.border,
          fontSize: 15,
        }),
      );
    });
    return out;
  }

  if (templateId === "flowchart") {
    out.push(
      ...makeLabeledBox(counter, now, {
        type: "ellipse",
        x: ox,
        y: oy + 60,
        width: 150,
        height: 70,
        text: "Старт",
        backgroundColor: "#dcfce7",
        strokeColor: "#16a34a",
      }),
      makeArrow(counter, now, ox + 155, oy + 95, ox + 215, oy + 95),
      ...makeLabeledBox(counter, now, {
        x: ox + 220,
        y: oy + 55,
        width: 170,
        height: 80,
        text: "Анализ задачи",
        backgroundColor: "#dbeafe",
        strokeColor: "#2563eb",
      }),
      makeArrow(counter, now, ox + 395, oy + 95, ox + 455, oy + 95),
      ...makeLabeledBox(counter, now, {
        type: "diamond",
        x: ox + 460,
        y: oy + 35,
        width: 170,
        height: 120,
        text: "Готово?",
        backgroundColor: "#fef08a",
        strokeColor: "#ca8a04",
      }),
      makeArrow(counter, now, ox + 635, oy + 95, ox + 695, oy + 95),
      ...makeLabeledBox(counter, now, {
        type: "ellipse",
        x: ox + 700,
        y: oy + 60,
        width: 150,
        height: 70,
        text: "Релиз",
        backgroundColor: "#e9d5ff",
        strokeColor: "#9333ea",
      }),
    );
    return out;
  }

  // mindmap
  const cx = ox + 260;
  const cy = oy + 140;
  const branches = [
    { dx: -250, dy: -110, text: "Цели", bg: "#dbeafe", border: "#2563eb" },
    { dx: 270, dy: -110, text: "Риски", bg: "#fee2e2", border: "#dc2626" },
    { dx: -250, dy: 120, text: "Команда", bg: "#dcfce7", border: "#16a34a" },
    { dx: 270, dy: 120, text: "Сроки", bg: "#fef08a", border: "#ca8a04" },
  ];
  out.push(
    ...makeLabeledBox(counter, now, {
      type: "ellipse",
      x: cx,
      y: cy,
      width: 200,
      height: 86,
      text: "Главная тема",
      backgroundColor: "#e9d5ff",
      strokeColor: "#9333ea",
      fontSize: 18,
    }),
  );
  for (const b of branches) {
    const bx = cx + b.dx;
    const by = cy + b.dy;
    const fromX = b.dx < 0 ? cx : cx + 200;
    const fromY = cy + 43;
    const toX = b.dx < 0 ? bx + 170 : bx;
    const toY = by + 35;
    out.push(
      makeArrow(counter, now, fromX, fromY, toX, toY, b.border),
      ...makeLabeledBox(counter, now, {
        x: bx,
        y: by,
        width: 170,
        height: 70,
        text: b.text,
        backgroundColor: b.bg,
        strokeColor: b.border,
      }),
    );
  }
  return out;
}
