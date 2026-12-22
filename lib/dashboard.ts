import type { DashboardProject } from "./odoo";

const hoursFormat = new Intl.NumberFormat("es-AR", { maximumFractionDigits: 1 });
const percentFormat = new Intl.NumberFormat("es-AR", { maximumFractionDigits: 1 });

export const formatHours = (hours: number) => hoursFormat.format(hours);
/** Horas Total (ponderadas): "—" si el Odoo conectado todavía no las calcula. */
export const formatWeighted = (hours: number | null | undefined) => (hours == null ? "—" : formatHours(hours));

/** Columnas de horas extra (presencia) que van después de Horas Presencia en las tablas del detalle. */
export const OVERTIME_COLUMNS = [
  { key: "hours_50", label: "Horas al 50%" },
  { key: "hours_100", label: "Horas al 100%" },
] as const;
type SplitRow = { hours: number; hours_50?: number | null; hours_100?: number | null };
/**
 * Horas Normales: Horas Presencia menos las horas al 50% y al 100% (que están incluidas en la presencia);
 * null si el Odoo conectado no envía las horas extra.
 */
export function normalHours(row: SplitRow) {
  if (row.hours_50 == null || row.hours_100 == null) return null;
  return Math.round((row.hours - row.hours_50 - row.hours_100) * 100) / 100;
}
/**
 * Columnas que reparten Horas Presencia y van justo después de ella:
 * Horas Normales, Horas al 50% y Horas al 100%, con el valor de cada una para una fila.
 */
export const SPLIT_COLUMNS: { key: string; label: string; value: (row: SplitRow) => number | null }[] = [
  { key: "normal_hours", label: "Horas Normales", value: normalHours },
  ...OVERTIME_COLUMNS.map((column) => ({ ...column, value: (row: SplitRow) => row[column.key] ?? null })),
];
/** Columna "Plus": tilde si hay horas con Plus Distancia (va antes de Horas Presencia). */
export const PLUS_COLUMN = { key: "plus_distancia", label: "Plus" } as const;
/** Tilde de la columna Plus; vacío si no hay Plus Distancia o el Odoo conectado no lo envía. */
export const formatTick = (value: boolean | null | undefined) => (value ? "✓" : "");
/** Valor de la columna Plus en el Excel. */
export const tickCell = (value: boolean | null | undefined) => (value ? "Sí" : "");

export type OptionalHours = "weighted_hours" | (typeof OVERTIME_COLUMNS)[number]["key"];

/** Suma de una columna de horas opcional, o null si a alguna fila no se la mandó Odoo (versión anterior). */
export function sumOptional(items: Partial<Record<OptionalHours, number | null>>[], key: OptionalHours) {
  let sum = 0;
  for (const item of items) {
    const value = item[key];
    if (value == null) return null;
    sum += value;
  }
  return Math.round(sum * 100) / 100;
}

/** Suma de Horas Total, o null si alguna no vino de Odoo (versión sin horas ponderadas). */
export const sumWeighted = (items: { weighted_hours?: number | null }[]) => sumOptional(items, "weighted_hours");

export const formatPercent = (share: number) => `${percentFormat.format(share * 100)}%`;

/** Ancho de una barra horizontal: la más larga deja lugar al texto con horas y % a su derecha. */
export const barWidth = (value: number, max: number) => `calc((100% - 9rem) * ${Math.max(0.01, value / (max || 1))})`;

/** Código de la obra (campo Código del proyecto, ej. 42805). */
export function projectCode(project: DashboardProject) {
  return project.code;
}

/** " - selección" (sitio Veolia / oportunidad CRM) para poner tras el código; vacío si la obra no tiene. */
export const selectionSuffix = (selection?: string | null) => (selection ? ` - ${selection}` : "");

/**
 * Nombre de la obra seguido del código entre corchetes y de lo elegido en la fila
 * (ej. Eficiencia Coagulantes [45806], Gestión Comercial de Proyectos [954] - Oportunidad X).
 */
export function projectLabel(project: Pick<DashboardProject, "name" | "code" | "selection">) {
  const base = project.name === project.code ? `[${project.code}]` : `${project.name} [${project.code}]`;
  return base + selectionSuffix(project.selection);
}

// Rampa secuencial de #714B67 (claro → oscuro), validada: un tono, luminosidad monótona, extremo claro ≥ 2:1
export const RAMP = ["#c2a5ba", "#a5809b", "#8a6380", "#714b67", "#563850", "#3d2638"];
const DARK_INK_STEPS = 2; // los dos pasos más claros llevan texto oscuro; el resto, blanco

/** Rampa (claro → oscuro, mismo largo que RAMP) y cuántos pasos claros llevan texto oscuro. */
export type Palette = { ramp: string[]; darkInkSteps: number };
export const PROJECT_PALETTE: Palette = { ramp: RAMP, darkInkSteps: DARK_INK_STEPS };
// Naranja para el reparto por empleado; el blanco solo va sobre los dos pasos más oscuros (contraste ≥ 5:1)
export const EMPLOYEE_PALETTE: Palette = {
  ramp: ["#fed7aa", "#fdba74", "#fb923c", "#ea580c", "#c2410c", "#9a3412"],
  darkInkSteps: 4,
};

/** Más horas = paso más oscuro (escala raíz: con una obra dominante, las medianas siguen distinguiéndose). */
export function rampStep(value: number, max: number) {
  return Math.min(RAMP.length - 1, Math.round(Math.sqrt(value / max) * (RAMP.length - 1)));
}
export const inkForStep = (step: number, darkInkSteps = DARK_INK_STEPS) => (step < darkInkSteps ? "#1d2330" : "#ffffff");

/** Un bloque o porción: una obra (con código y cliente) o un empleado (solo nombre). */
export type ChartItem = {
  id: number;
  name: string;
  code?: string;
  selection?: string | null;
  detail?: string | null;
  hours: number;
};

export const chartItemLabel = (item: ChartItem) =>
  !item.code
    ? item.name
    : (item.name === item.code ? `[${item.code}]` : `${item.name} [${item.code}]`) + selectionSuffix(item.selection);

// ------------------------------------------------------- Treemap (squarified)

export type Rect = { x: number; y: number; w: number; h: number };

export function squarify<T extends { hours: number }>(items: T[], bounds: Rect): (T & Rect)[] {
  const total = items.reduce((acc, item) => acc + item.hours, 0);
  if (!total || bounds.w <= 0 || bounds.h <= 0) return [];
  const scale = (bounds.w * bounds.h) / total;
  const nodes = items.filter((item) => item.hours > 0).map((item) => ({ item, area: item.hours * scale }));
  const out: (T & Rect)[] = [];

  const worst = (row: typeof nodes, side: number) => {
    const sum = row.reduce((acc, node) => acc + node.area, 0);
    const max = Math.max(...row.map((node) => node.area));
    const min = Math.min(...row.map((node) => node.area));
    return Math.max((side * side * max) / (sum * sum), (sum * sum) / (side * side * min));
  };

  const layoutRow = (row: typeof nodes, rect: Rect): Rect => {
    const sum = row.reduce((acc, node) => acc + node.area, 0);
    if (rect.w >= rect.h) {
      const width = sum / rect.h;
      let y = rect.y;
      for (const node of row) {
        const height = node.area / width;
        out.push({ ...node.item, x: rect.x, y, w: width, h: height });
        y += height;
      }
      return { x: rect.x + width, y: rect.y, w: rect.w - width, h: rect.h };
    }
    const height = sum / rect.w;
    let x = rect.x;
    for (const node of row) {
      const width = node.area / height;
      out.push({ ...node.item, x, y: rect.y, w: width, h: height });
      x += width;
    }
    return { x: rect.x, y: rect.y + height, w: rect.w, h: rect.h - height };
  };

  let rect = { ...bounds };
  let row: typeof nodes = [];
  let index = 0;
  while (index < nodes.length) {
    const side = Math.min(rect.w, rect.h);
    const candidate = [...row, nodes[index]];
    if (!row.length || worst(candidate, side) <= worst(row, side)) {
      row = candidate;
      index++;
    } else {
      rect = layoutRow(row, rect);
      row = [];
    }
  }
  if (row.length) layoutRow(row, rect);
  return out;
}

// ------------------------------------------------------- Intervalos

const DAY = 86_400_000;
const iso = (time: number) => new Date(time).toISOString().slice(0, 10);

export function presets(now = new Date()) {
  const today = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
  return [
    // Mes y año completos: incluyen horas ya cargadas para días posteriores a hoy
    {
      label: "Este mes",
      from: iso(Date.UTC(now.getFullYear(), now.getMonth(), 1)),
      to: iso(Date.UTC(now.getFullYear(), now.getMonth() + 1, 0)),
    },
    { label: "Últimos 30 días", from: iso(today - 29 * DAY), to: iso(today) },
    { label: "Últimos 90 días", from: iso(today - 89 * DAY), to: iso(today) },
    { label: "Este año", from: iso(Date.UTC(now.getFullYear(), 0, 1)), to: iso(Date.UTC(now.getFullYear(), 11, 31)) },
  ];
}
