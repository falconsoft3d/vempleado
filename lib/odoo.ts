import "server-only";

export type Employee = {
  id: number;
  name: string;
  bim_user: string;
  job_title: string | null;
  department: string | null;
  parent: string | null;
  company: string | null;
  work_email: string | null;
  work_phone: string | null;
  mobile_phone: string | null;
  image: string | null;
};

type PortalResult<T> = ({ status: "ok" } & T) | { status: "error"; message: string };

export class OdooError extends Error {}
export class SessionExpiredError extends OdooError {}

/** Acepta "veolia.odoo.com", "https://veolia.odoo.com/web#..." etc. y devuelve el origen. */
export function normalizeOdooUrl(raw: string): string {
  const value = raw.trim();
  const url = new URL(/^https?:\/\//i.test(value) ? value : `https://${value}`);
  return url.origin;
}

/** Llama a una ruta JSON (type='json') del módulo base_bim_2. */
async function call<T>(baseUrl: string, path: string, params: Record<string, unknown>): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`${baseUrl}${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", method: "call", params }),
      cache: "no-store",
      signal: AbortSignal.timeout(20000),
    });
  } catch {
    throw new OdooError(`No se pudo conectar con ${baseUrl}`);
  }
  if (!response.ok) {
    throw new OdooError(
      response.status === 404
        ? "La URL no corresponde a un Odoo con el portal BIM instalado."
        : `Odoo respondió con un error (${response.status}).`,
    );
  }
  const data = await response.json().catch(() => null);
  if (!data) throw new OdooError("Respuesta no válida de Odoo.");
  if (data.error) throw new OdooError(data.error.data?.message || data.error.message || "Error de Odoo.");

  const result = data.result as PortalResult<T>;
  if (result.status === "error") {
    if (result.message === "session_expired") throw new SessionExpiredError("La sesión ha caducado.");
    throw new OdooError(result.message);
  }
  return result;
}

export function login(baseUrl: string, login: string, password: string) {
  return call<{ token: string; employee: Employee }>(baseUrl, "/bim/portal/login", { login, password });
}

export function getEmployee(baseUrl: string, token: string) {
  return call<{ employee: Employee }>(baseUrl, "/bim/portal/me", { token });
}

export function changePassword(baseUrl: string, token: string, oldPassword: string, newPassword: string) {
  return call<{ token: string }>(baseUrl, "/bim/portal/change-password", {
    token,
    old_password: oldPassword,
    new_password: newPassword,
  });
}

// ------------------------------------------------------- Imputación de horas

export type HourType = { id: number; name: string; input: "hours" | "check"; default_qty: number };
export type Named = { id: number; name: string };
/**
 * site_required: al imputar en el proyecto se elige el sitio Veolia.
 * opportunity_required: al imputar en el proyecto se elige la oportunidad del CRM.
 * zero_hours: ausencia, se puede registrar el día con 0 horas; Odoo lo envía desde esa versión.
 * zero_on_select: al elegirla las horas del día pasan a 0 (ej. "Ausente sin aviso"); sin ella se mantienen
 * y el usuario puede poner 0 (ej. "Ausente con aviso").
 */
export type Project = Named & {
  site_required: boolean;
  opportunity_required: boolean;
  zero_hours?: boolean;
  zero_on_select?: boolean;
};
export type ImputationOptions = {
  me: Named;
  subgroups: (Named & { members: Named[] })[];
  projects: Project[];
  sites: Named[];
  opportunities: Named[];
  hour_types: HourType[];
};
export type ExistingImputation = {
  employee_id: number;
  date: string;
  project_id: number | null;
  project_name: string | null;
  project_site_required: boolean;
  site_id: number | null;
  project_opportunity_required: boolean;
  project_zero_hours?: boolean;
  project_zero_on_select?: boolean;
  opportunity_id: number | null;
  extra_hour_id: number;
  quantity: number;
  plus_distancia: boolean;
  hs_nocturna: boolean;
  note: string;
};
export type ImputationData = { holidays: { date: string; name: string }[]; imputations: ExistingImputation[] };
export type ImputationRow = {
  employee_id: number;
  date: string;
  project_id: number | null;
  site_id: number | null;
  opportunity_id: number | null;
  hours: Record<number, number>;
  plus_distancia: boolean;
  hs_nocturna: boolean;
  note: string;
};

export function getImputationOptions(baseUrl: string, token: string) {
  return call<ImputationOptions>(baseUrl, "/bim/portal/imputation/options", { token });
}

export function loadImputations(baseUrl: string, token: string, employeeIds: number[], dateFrom: string, dateTo: string) {
  return call<ImputationData>(baseUrl, "/bim/portal/imputation/load", {
    token,
    employee_ids: employeeIds,
    date_from: dateFrom,
    date_to: dateTo,
  });
}

export function saveImputations(baseUrl: string, token: string, rows: ImputationRow[]) {
  return call<{ count: number }>(baseUrl, "/bim/portal/imputation/save", { token, rows });
}

// ------------------------------------------------------- Dashboard

export type DashboardProject = {
  /**
   * Id de la fila. Las obras con sitio Veolia u oportunidad CRM se separan por lo elegido ("Obra [código] - selección"):
   * esas filas traen un id propio y project_id/site_id/opportunity_id (Odoo los envía desde esa versión).
   */
  id: number;
  project_id?: number;
  site_id?: number | null;
  opportunity_id?: number | null;
  code: string;
  name: string;
  /** Sitio Veolia / oportunidad CRM elegidos en la fila; se muestra tras el código. Odoo lo envía desde esa versión. */
  selection?: string | null;
  cost_center: string | null;
  client: string | null;
  hours: number;
  /** Horas Total (ponderadas por tipo de hora, Plus Distancia y HS Nocturna); Odoo las envía desde esa versión. */
  weighted_hours?: number;
  /** Horas de presencia cargadas como HS 50% / HS 100%; Odoo las envía desde esa versión. */
  hours_50?: number;
  hours_100?: number;
  /** Alguna hora con Plus Distancia en la obra; Odoo lo envía desde esa versión. */
  plus_distancia?: boolean;
  /** Horas de cada empleado en la obra, de mayor a menor. */
  employees: (Named & {
    hours: number;
    weighted_hours?: number;
    hours_50?: number;
    hours_100?: number;
    plus_distancia?: boolean;
  })[];
};
export type DashboardData = {
  date_from: string;
  date_to: string;
  total_hours: number;
  total_weighted_hours?: number;
  projects: DashboardProject[];
  /** Empleados visibles: los del departamento filtrado o, sin filtro, todos los de la compañía. */
  employees: DashboardEmployee[];
  employee_ids: number[];
  // Opcionales: Odoo los envía desde la versión con el filtro por departamento
  departments?: Named[];
  department_id?: number | null;
  // Opcionales: Odoo los envía desde la versión con el filtro por puesto de trabajo
  jobs?: Named[];
  job_id?: number | null;
  // Opcional: Odoo lo envía desde la versión con selección múltiple de puestos
  job_ids?: number[];
  // Opcionales: Odoo los envía desde la versión con el KPI de horas extra
  overtime_50?: number;
  overtime_100?: number;
  overtime_employees?: OvertimeEmployee[];
  plus_distancia_days?: number;
  hs_nocturna_days?: number;
  day_flag_employees?: DayFlagEmployee[];
};
/** Empleado visible en el dashboard; department_id y job llegan desde las versiones con esos detalles. */
export type DashboardEmployee = Named & { department_id?: number | null; job?: string | null };
/** Días con Plus Distancia y con HS Nocturna de un empleado en el intervalo. */
export type DayFlagEmployee = Named & { plus_distancia: number; hs_nocturna: number };
/** Horas al 50% y al 100% de un empleado en el intervalo. */
export type OvertimeEmployee = Named & { hours_50: number; hours_100: number };

/** Una línea de horas cargada en una obra (detalle del dashboard). */
export type DashboardLine = {
  id: number;
  date: string;
  employee: string;
  hour_type: string;
  hours: number;
  weighted_hours?: number;
  site: string | null;
  opportunity: string | null;
  plus_distancia: boolean;
  hs_nocturna: boolean;
  note: string | null;
  imputed_by: string | null;
};

/** Puestos elegidos; job_id solo con uno, para que un Odoo sin selección múltiple siga filtrando bien. */
function jobParams(jobIds: number[]) {
  return { job_ids: jobIds, job_id: jobIds.length === 1 ? jobIds[0] : null };
}

/** Puestos que Odoo aplicó (job_ids desde la versión con selección múltiple; antes, job_id). */
export function selectedJobIds(data: DashboardData | null) {
  return data?.job_ids ?? (data?.job_id ? [data.job_id] : []);
}

/** Filas "Obra - selección": el detalle trae solo las líneas con ese sitio y esa oportunidad. */
export type DetailSelection = { site_id: number | null; opportunity_id: number | null } | null;

export function getDashboardDetail(
  baseUrl: string,
  token: string,
  projectId: number,
  selection: DetailSelection,
  dateFrom: string,
  dateTo: string,
  employeeIds: number[],
  departmentId: number | null,
  jobIds: number[],
) {
  return call<{ lines: DashboardLine[] }>(baseUrl, "/bim/portal/dashboard/detail", {
    token,
    project_id: projectId,
    ...(selection ? { by_selection: true, ...selection } : {}),
    date_from: dateFrom,
    date_to: dateTo,
    employee_ids: employeeIds,
    department_id: departmentId,
    ...jobParams(jobIds),
  });
}

export function getDashboard(
  baseUrl: string,
  token: string,
  dateFrom: string,
  dateTo: string,
  employeeIds: number[],
  departmentId: number | null,
  jobIds: number[],
) {
  return call<DashboardData>(baseUrl, "/bim/portal/dashboard", {
    token,
    date_from: dateFrom,
    date_to: dateTo,
    employee_ids: employeeIds,
    department_id: departmentId,
    ...jobParams(jobIds),
  });
}
