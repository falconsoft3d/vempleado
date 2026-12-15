import type { ExistingImputation, HourType, ImputationData, ImputationOptions, ImputationRow, Named, Project } from "./odoo";

// Igual que PORTAL_MAX_DAYS en Odoo
export const MAX_DAYS = 62;
const DAY = 86_400_000;
export const WEEKDAYS = ["Domingo", "Lunes", "Martes", "Miércoles", "Jueves", "Viernes", "Sábado"];

// Las fechas se manejan como "YYYY-MM-DD" en UTC para no depender de la zona horaria
export function parseISO(value: string) {
  const [year, month, day] = value.split("-").map(Number);
  return new Date(Date.UTC(year, month - 1, day));
}

export function toISO(date: Date) {
  return date.toISOString().slice(0, 10);
}

export function eachDay(from: string, to: string) {
  const days: string[] = [];
  for (let time = parseISO(from).getTime(); time <= parseISO(to).getTime(); time += DAY) days.push(toISO(new Date(time)));
  return days;
}

export function formatDate(value: string) {
  const [year, month, day] = value.split("-");
  return `${day}/${month}/${year}`;
}

/** Primer y último día del mes actual. */
export function currentMonth(now = new Date()): [string, string] {
  return [
    toISO(new Date(Date.UTC(now.getFullYear(), now.getMonth(), 1))),
    toISO(new Date(Date.UTC(now.getFullYear(), now.getMonth() + 1, 0))),
  ];
}

// ------------------------------------------------------------------ Filtro (pantalla 1)

export type Filter = {
  target: string; // "me" o "g<id del subgrupo>"
  excluded: number[];
  projectIds: number[];
  favoriteId: number | null;
  dateFrom: string;
  dateTo: string;
};

export function selectedEmployees(options: ImputationOptions, filter: Filter): Named[] {
  if (filter.target === "me") return [options.me];
  const group = options.subgroups.find((subgroup) => `g${subgroup.id}` === filter.target);
  return group ? group.members.filter((member) => !filter.excluded.includes(member.id)) : [];
}

export function validateFilter(filter: Filter, employees: Named[]): string | null {
  if (!employees.length) return "Selecciona al menos un empleado.";
  if (!filter.projectIds.length) return "Selecciona al menos un proyecto.";
  if (!filter.dateFrom || !filter.dateTo) return "Indica el intervalo de fechas.";
  if (filter.dateFrom > filter.dateTo) return "La fecha «Desde» debe ser anterior a «Hasta».";
  if (eachDay(filter.dateFrom, filter.dateTo).length > MAX_DAYS) return `El intervalo no puede superar ${MAX_DAYS} días.`;
  return null;
}

// ------------------------------------------------------------------ Grilla (pantalla 2)

export type GridRow = {
  key: string;
  employeeId: number;
  date: string;
  weekday: number;
  holiday: string | null;
  nonWorking: boolean;
  /** Día con varias filas (Multi-Proyectos): va en todas las filas del día. */
  multi: boolean;
  /** Subfila de un día Multi-Proyectos (la primera fila del día es la principal). */
  sub: boolean;
  projectId: number | null;
  siteId: number | null;
  opportunityId: number | null;
  hours: Record<number, string>;
  plusDistancia: boolean;
  hsNocturna: boolean;
  note: string;
};

export type Grid = {
  employees: Named[];
  projects: Project[];
  defaultProjectId: number | null;
  rows: GridRow[];
};

export function buildGrid(options: ImputationOptions, filter: Filter, employees: Named[], data: ImputationData): Grid {
  const typeIds = new Set(options.hour_types.map((type) => type.id));
  const holidays = new Map(data.holidays.map((holiday) => [holiday.date, holiday.name]));
  const existing = new Map<string, ExistingImputation[]>();
  for (const imputation of data.imputations) {
    const key = `${imputation.employee_id}|${imputation.date}`;
    existing.set(key, [...(existing.get(key) ?? []), imputation]);
  }

  // Proyectos elegidos + los que ya tenían imputados esos días
  const projects = options.projects.filter((project) => filter.projectIds.includes(project.id));
  for (const imputation of data.imputations) {
    if (imputation.project_id && !projects.some((project) => project.id === imputation.project_id)) {
      projects.push({
        id: imputation.project_id,
        name: imputation.project_name ?? `#${imputation.project_id}`,
        site_required: imputation.project_site_required,
        opportunity_required: imputation.project_opportunity_required,
        zero_hours: imputation.project_zero_hours ?? false,
        zero_on_select: imputation.project_zero_on_select ?? false,
      });
    }
  }

  const defaultProjectId = filter.favoriteId ?? (filter.projectIds.length === 1 ? filter.projectIds[0] : null);
  const rows: GridRow[] = [];
  for (const employee of employees) {
    for (const date of eachDay(filter.dateFrom, filter.dateTo)) {
      const key = `${employee.id}|${date}`;
      const weekday = parseISO(date).getUTCDay();
      const holiday = holidays.get(date) ?? null;
      const nonWorking = weekday === 0 || weekday === 6 || holiday !== null;
      const previous = existing.get(key);
      const day = { employeeId: employee.id, date, weekday, holiday, nonWorking };

      if (previous) {
        // Una fila por proyecto (con su sitio, oportunidad, marcas y notas); con más de una, el día es Multi-Proyectos
        const lines = new Map<string, ExistingImputation[]>();
        for (const imputation of previous) {
          const group = [
            imputation.project_id,
            imputation.site_id,
            imputation.opportunity_id,
            imputation.plus_distancia,
            imputation.hs_nocturna,
            imputation.note,
          ].join("|");
          lines.set(group, [...(lines.get(group) ?? []), imputation]);
        }
        const multi = lines.size > 1;
        [...lines.values()].forEach((group, index) => {
          const hours: Record<number, string> = {};
          for (const imputation of group) {
            if (!typeIds.has(imputation.extra_hour_id)) continue;
            hours[imputation.extra_hour_id] = String(Number(hours[imputation.extra_hour_id] ?? 0) + imputation.quantity);
          }
          const [first] = group;
          rows.push({
            ...day,
            key: index ? `${key}|${index}` : key,
            multi,
            sub: index > 0,
            projectId: first.project_id,
            siteId: first.site_id,
            opportunityId: first.opportunity_id,
            hours,
            plusDistancia: first.plus_distancia,
            hsNocturna: first.hs_nocturna,
            note: first.note ?? "",
          });
        });
        continue;
      }
      const hours: Record<number, string> = {};
      if (!nonWorking) {
        for (const type of options.hour_types) if (type.default_qty > 0) hours[type.id] = String(type.default_qty);
      }
      rows.push({
        ...day,
        key,
        multi: false,
        sub: false,
        projectId: nonWorking ? null : defaultProjectId,
        siteId: null,
        opportunityId: null,
        hours,
        plusDistancia: false,
        hsNocturna: false,
        note: "",
      });
    }
  }
  return { employees, projects, defaultProjectId, rows };
}

export function rowHasHours(row: GridRow) {
  return Object.values(row.hours).some((value) => Number(value) > 0);
}

/** Tipo de hora en el que se ve el 0 de una ausencia (el mismo que usa Odoo al grabarla). */
export function zeroHourType(hourTypes: HourType[]) {
  const hours = hourTypes.filter((type) => type.input === "hours");
  return hours.find((type) => type.default_qty > 0) ?? hours[0] ?? null;
}

let subrowCount = 0;

/** Nueva subfila (vacía) para el mismo empleado y día que la fila dada. */
export function newSubrow(row: GridRow): GridRow {
  subrowCount += 1;
  return {
    ...row,
    key: `${row.employeeId}|${row.date}|+${subrowCount}`,
    multi: true,
    sub: true,
    projectId: null,
    siteId: null,
    opportunityId: null,
    hours: {},
    plusDistancia: false,
    hsNocturna: false,
    note: "",
  };
}

const isEmptySubrow = (row: GridRow) =>
  row.sub && !row.projectId && !rowHasHours(row) && !row.plusDistancia && !row.hsNocturna && !row.note.trim();

export function toImputationRows(rows: GridRow[], hourTypes: HourType[]): ImputationRow[] {
  // Las subfilas que quedaron vacías no se envían (la fila principal sí: vacía, borra lo que tenía el día)
  return rows.filter((row) => !isEmptySubrow(row)).map((row) => ({
    employee_id: row.employeeId,
    date: row.date,
    project_id: row.projectId,
    site_id: row.siteId,
    opportunity_id: row.opportunityId,
    hours: Object.fromEntries(
      hourTypes.map((type) => [type.id, Number(row.hours[type.id] || 0)]).filter(([, qty]) => qty > 0),
    ),
    plus_distancia: row.plusDistancia,
    hs_nocturna: row.hsNocturna,
    note: row.note.trim(),
  }));
}
