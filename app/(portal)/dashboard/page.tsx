import Link from "next/link";
import ConcentrationBars from "@/components/dashboard/ConcentrationBars";
import EffortSection from "@/components/dashboard/EffortSection";
import FavoriteFilters from "@/components/dashboard/FavoriteFilters";
import FilterChecklist from "@/components/dashboard/FilterChecklist";
import FilterSelect from "@/components/dashboard/FilterSelect";
import KpiRow from "@/components/dashboard/KpiRow";
import ProjectTable from "@/components/dashboard/ProjectTable";
import TopProjects from "@/components/dashboard/TopProjects";
import { formatHours, formatPercent, presets } from "@/lib/dashboard";
import { formatDate } from "@/lib/imputation";
import { getDashboard, OdooError, selectedJobIds, type DashboardData } from "@/lib/odoo";
import { requireEmployee } from "@/lib/session";

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

type Params = { from?: string; to?: string; dept?: string; job?: string | string[]; emp?: string | string[] };
type Filters = { departmentId: number | null; jobIds: number[] };

/** Filtros sin las fechas (departamento, puestos y empleados); vacío = todos. */
function filterQuery(filters: Filters, employeeIds: number[]) {
  const query = new URLSearchParams();
  if (filters.departmentId) query.set("dept", String(filters.departmentId));
  for (const id of filters.jobIds) query.append("job", String(id));
  for (const id of employeeIds) query.append("emp", String(id));
  return query.toString();
}

/** Query string del dashboard; sin departamento, puestos ni empleados = todos. */
function dashboardHref(from: string, to: string, filters: Filters, employeeIds: number[]) {
  const rest = filterQuery(filters, employeeIds);
  return `/dashboard?${new URLSearchParams({ from, to })}${rest ? `&${rest}` : ""}`;
}

/** Id positivo de un parámetro de la URL, o null. */
function idParam(value: string | undefined) {
  const id = Number(value);
  return Number.isInteger(id) && id > 0 ? id : null;
}

/** Ids positivos de un parámetro repetible de la URL. */
function idsParam(value: string | string[] | undefined) {
  return [value ?? []].flat().map(Number).filter((id) => Number.isInteger(id) && id > 0);
}

export default async function DashboardPage({ searchParams }: { searchParams: Promise<Params> }) {
  const { session, employee } = await requireEmployee();
  const params = await searchParams;
  const ranges = presets();
  const yearRange = ranges[ranges.length - 1];
  const from = params.from && ISO_DATE.test(params.from) ? params.from : yearRange.from;
  const to = params.to && ISO_DATE.test(params.to) ? params.to : yearRange.to;
  const requestedIds = idsParam(params.emp);

  let data: DashboardData | null = null;
  let error: string | null = null;
  try {
    data = await getDashboard(
      session.url,
      session.token,
      from,
      to,
      requestedIds,
      idParam(params.dept),
      idsParam(params.job),
    );
  } catch (e) {
    if (!(e instanceof OdooError)) throw e;
    error = e.message;
  }

  const departments = data?.departments ?? [];
  const departmentId = data?.department_id ?? null;
  const departmentName = departments.find((department) => department.id === departmentId)?.name;
  const jobs = data?.jobs ?? [];
  const jobIds = selectedJobIds(data);
  const jobNames = jobs.filter((job) => jobIds.includes(job.id)).map((job) => job.name);
  const jobScope = jobNames.length <= 2 ? jobNames.join(", ") : `${jobNames.length} puestos`;
  const filters = { departmentId, jobIds };
  const employees = data?.employees ?? [];
  const selectedIds = data?.employee_ids ?? [];
  const selectedNames = employees.filter((employee) => selectedIds.includes(employee.id)).map((employee) => employee.name);
  const employeeScope = !selectedIds.length
    ? employees.length > 1
      ? "todos los empleados"
      : employees[0]?.name ?? ""
    : selectedNames.length <= 3
      ? selectedNames.join(", ")
      : `${selectedNames.length} empleados`;
  const scope = [departmentName, jobScope, employeeScope].filter(Boolean).join(" · ");
  const projects = data?.projects ?? [];
  const total = data?.total_hours ?? 0;
  const topShare = projects.slice(0, 3).reduce((acc, project) => acc + project.hours, 0) / (total || 1);

  return (
    <>
      <header className="page-header">
        <h1>Dashboard</h1>
        <p className="muted">
          Horas imputadas a obras · {scope} · {formatDate(from)} – {formatDate(to)}
        </p>
      </header>

      <div className="filter-row">
        <form className="range-form" method="get">
          <label>
            Desde
            <input type="date" name="from" defaultValue={from} required />
          </label>
          <label>
            Hasta
            <input type="date" name="to" defaultValue={to} required />
          </label>
          {(departments.length > 1 || departmentId) && (
            <FilterSelect label="Departamento" name="dept" options={departments} value={departmentId} resets={["job"]} />
          )}
          {(jobs.length > 1 || jobIds.length > 0) && (
            <FilterChecklist label="Puesto de trabajo" name="job" options={jobs} value={jobIds} resets={["emp"]} />
          )}
          {employees.length > 1 && (
            <details className="employee-filter">
              <summary>
                <span className="filter-caption">Empleados</span>
                <span className="filter-value">
                  {selectedIds.length ? `${selectedIds.length} de ${employees.length}` : "Todos"}
                </span>
              </summary>
              <div className="employee-menu">
                <p className="muted small">Marca uno o varios. Sin marcar = todos.</p>
                {employees.map((employee) => (
                  <label key={employee.id}>
                    <input type="checkbox" name="emp" value={employee.id} defaultChecked={selectedIds.includes(employee.id)} />
                    {employee.name}
                  </label>
                ))}
                {selectedIds.length > 0 && (
                  <Link href={dashboardHref(from, to, filters, [])} className="small">
                    Ver todos los empleados
                  </Link>
                )}
              </div>
            </details>
          )}
          <button type="submit" className="btn btn-secondary">
            Aplicar
          </button>
        </form>
        <nav className="presets" aria-label="Intervalos rápidos">
          {ranges.map((range) => (
            <Link
              key={range.label}
              href={dashboardHref(range.from, range.to, filters, selectedIds)}
              className={range.from === from && range.to === to ? "preset active" : "preset"}
            >
              {range.label}
            </Link>
          ))}
        </nav>
        <FavoriteFilters
          storageKey={`dashboard-favorites:${employee.id}`}
          from={from}
          to={to}
          filters={filterQuery(filters, selectedIds)}
          preset={ranges.find((range) => range.from === from && range.to === to)?.label ?? null}
        />
      </div>

      {error ? (
        <p className="alert alert-error">{error}</p>
      ) : !projects.length ? (
        <p className="alert alert-info">No hay horas imputadas a obras en este intervalo.</p>
      ) : (
        <>
          <KpiRow
            total={total}
            projectCount={projects.length}
            topShare={topShare}
            overtime50={data?.overtime_50 ?? 0}
            overtime100={data?.overtime_100 ?? 0}
            overtimeEmployees={data?.overtime_employees ?? []}
            plusDistanciaDays={data?.plus_distancia_days ?? 0}
            hsNocturnaDays={data?.hs_nocturna_days ?? 0}
            dayFlagEmployees={data?.day_flag_employees ?? []}
            period={`${from}_${to}`}
          />

          <EffortSection projects={projects} total={total} />

          <TopProjects projects={projects} total={total} />

          <section className="card chart-card">
            <h2>Concentración del esfuerzo por centro de costos</h2>
            <p className="muted small">Distribución de las {formatHours(total)} horas netas de ejecución en obras clave.</p>
            <ConcentrationBars projects={projects} total={total} />
          </section>

          <ProjectTable
            projects={projects}
            total={total}
            from={from}
            to={to}
            employeeIds={selectedIds}
            departmentId={departmentId}
            jobIds={jobIds}
            employees={employees}
            departments={departments}
          />
        </>
      )}
    </>
  );
}
