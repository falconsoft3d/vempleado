"use client";

import { Fragment, useMemo, useState, useTransition } from "react";
import { dashboardDetailAction } from "@/app/actions";
import BreakdownTable, {
  BY_DEPARTMENT,
  BY_EMPLOYEE,
  departmentGroups,
  employeeGroups,
  employeesWithoutHours,
  groupingColumns,
  groupSheets,
} from "@/components/dashboard/BreakdownTable";
import ColumnPicker, { useHiddenColumns, type Column } from "@/components/dashboard/ColumnPicker";
import EmployeeLines, { yesNo } from "@/components/dashboard/EmployeeLines";
import {
  formatHours,
  formatPercent,
  formatTick,
  formatWeighted,
  PLUS_COLUMN,
  projectLabel,
  selectionSuffix,
  SPLIT_COLUMNS,
  sumOptional,
  sumWeighted,
  tickCell,
} from "@/lib/dashboard";
import { formatDate } from "@/lib/imputation";
import type { DashboardEmployee, DashboardLine, DashboardProject, Named } from "@/lib/odoo";
import { downloadXlsx, type Cell } from "@/lib/xlsx";

type Props = {
  projects: DashboardProject[];
  total: number;
  from: string;
  to: string;
  employeeIds: number[];
  departmentId: number | null;
  jobIds: number[];
  employees: DashboardEmployee[];
  departments: Named[];
};

type View = "project" | "employee" | "department";
/** Filtro rápido del detalle por empleado. */
type EmployeeFilter = "all" | "below" | "none";
const VIEWS: { key: View; label: string }[] = [
  { key: "project", label: "Por obra" },
  { key: "employee", label: "Por empleado" },
  { key: "department", label: "Por departamento" },
];
/** Columnas de cada vista que se pueden ocultar, y el nombre de la primera (fija). */
const COLUMNS: Record<View, { fixed: string; columns: Column[] }> = {
  project: {
    fixed: "Obra",
    columns: [
      { key: "client", label: "Cliente" },
      { key: "cost_center", label: "Centro de costos" },
      PLUS_COLUMN,
      { key: "hours", label: "Horas Presencia" },
      ...SPLIT_COLUMNS.map(({ key, label }) => ({ key, label })),
      { key: "weighted_hours", label: "Horas Total" },
      { key: "share", label: "%" },
    ],
  },
  employee: {
    fixed: BY_EMPLOYEE.header,
    columns: groupingColumns(BY_EMPLOYEE),
  },
  department: {
    fixed: BY_DEPARTMENT.header,
    columns: groupingColumns(BY_DEPARTMENT),
  },
};

const DETAIL_HEADER = [
  "Fecha",
  "Empleado",
  "Tipo hora",
  "Horas Presencia",
  "Horas Total",
  "Sitio Veolia",
  "Oportunidad CRM",
  "Plus Distancia",
  "HS Nocturna",
  "Notas",
  "Imputado por",
];
const detailRow = (line: DashboardLine): Cell[] => [
  formatDate(line.date),
  line.employee,
  line.hour_type,
  line.hours,
  line.weighted_hours ?? null,
  line.site,
  line.opportunity,
  yesNo(line.plus_distancia),
  yesNo(line.hs_nocturna),
  line.note,
  line.imputed_by,
];

/**
 * Detalle por obra, empleado o departamento, exportable a Excel.
 * Al hacer clic en una obra se despliegan sus horas por empleado (y en cada empleado, sus líneas); en un empleado, sus obras; en un departamento, sus empleados.
 */
export default function ProjectTable(props: Props) {
  const { projects, total, from, to, employeeIds, departmentId, jobIds, employees, departments } = props;
  const [view, setView] = useState<View>("project");
  const [hiddenColumns, toggleColumn] = useHiddenColumns();
  const hidden = hiddenColumns[view] ?? [];
  const shows = (key: string) => !hidden.includes(key);
  const byEmployee = useMemo(
    () => employeeGroups(projects, employees, departments),
    [projects, employees, departments],
  );
  const [employeeFilter, setEmployeeFilter] = useState<EmployeeFilter>("all");
  // Promedio de horas de presencia entre los empleados que cargaron horas en el intervalo
  const average = byEmployee.length ? byEmployee.reduce((acc, group) => acc + group.hours, 0) / byEmployee.length : 0;
  const belowAverage = useMemo(() => byEmployee.filter((group) => group.hours < average), [byEmployee, average]);
  const withoutHours = useMemo(
    () => employeesWithoutHours(byEmployee, employees, departments, employeeIds),
    [byEmployee, employees, departments, employeeIds],
  );
  const employeeRows =
    employeeFilter === "below" ? belowAverage : employeeFilter === "none" ? withoutHours : byEmployee;
  const employeeFilters: { key: EmployeeFilter; label: string }[] = [
    { key: "all", label: `Con horas (${byEmployee.length})` },
    { key: "below", label: `Debajo del promedio (${belowAverage.length})` },
    { key: "none", label: `Sin horas cargadas (${withoutHours.length})` },
  ];
  const byDepartment = useMemo(
    () => departmentGroups(byEmployee, employees, departments),
    [byEmployee, employees, departments],
  );
  const [openId, setOpenId] = useState<number | null>(null);
  const [lines, setLines] = useState<Record<number, DashboardLine[]>>({});
  const [error, setError] = useState<string | null>(null);
  const [loading, startLoading] = useTransition();
  const period = `${from}_${to}`;
  const totalWeighted = useMemo(() => sumWeighted(projects), [projects]);

  // Al cambiar el filtro (fechas, departamento, puesto o empleados) el detalle cargado ya no vale
  const scope = `${period}|${departmentId ?? ""}|${jobIds.join(",")}|${employeeIds.join(",")}`;
  const [loadedScope, setLoadedScope] = useState(scope);
  if (loadedScope !== scope) {
    setLoadedScope(scope);
    setLines({});
    setOpenId(null);
  }

  function toggle(project: DashboardProject) {
    setError(null);
    if (openId === project.id) {
      setOpenId(null);
      return;
    }
    setOpenId(project.id);
    if (lines[project.id]) return;
    startLoading(async () => {
      // Filas "Obra - selección": solo las líneas con ese sitio / oportunidad
      const selection =
        project.project_id != null
          ? { site_id: project.site_id ?? null, opportunity_id: project.opportunity_id ?? null }
          : null;
      const result = await dashboardDetailAction(
        project.project_id ?? project.id,
        selection,
        from,
        to,
        employeeIds,
        departmentId,
        jobIds,
      );
      if (!result.ok) {
        setError(result.error);
        return;
      }
      setLines((previous) => ({ ...previous, [project.id]: result.lines }));
    });
  }

  function exportView() {
    if (view === "employee")
      return downloadXlsx(
        `detalle-empleados${employeeFilter === "below" ? "-debajo-promedio" : employeeFilter === "none" ? "-sin-horas" : ""}_${period}`,
        groupSheets(BY_EMPLOYEE, employeeRows, total),
      );
    if (view === "department") {
      return downloadXlsx(`detalle-departamentos_${period}`, groupSheets(BY_DEPARTMENT, byDepartment, total));
    }
    downloadXlsx(`detalle-obras_${period}`, [
      {
        name: "Detalle por obra",
        widths: [12, 40, 30, 20, 8, 12, 12, 12, 12, 12, 8],
        rows: [
          [
            "Código",
            "Obra",
            "Cliente",
            "Centro de costos",
            PLUS_COLUMN.label,
            "Horas Presencia",
            ...SPLIT_COLUMNS.map((column) => column.label),
            "Horas Total",
            "%",
          ],
          ...projects.map((project) => [
            project.code,
            project.name + selectionSuffix(project.selection),
            project.client,
            project.cost_center,
            tickCell(project.plus_distancia),
            project.hours,
            ...SPLIT_COLUMNS.map((column) => column.value(project)),
            project.weighted_hours ?? null,
            Math.round((project.hours / total) * 1000) / 10,
          ]),
          [
            "",
            "Total",
            "",
            "",
            "",
            total,
            ...SPLIT_COLUMNS.map((column) =>
              column.value({
                hours: total,
                hours_50: sumOptional(projects, "hours_50"),
                hours_100: sumOptional(projects, "hours_100"),
              }),
            ),
            totalWeighted,
            100,
          ],
        ],
      },
    ]);
  }

  function exportDetail(project: DashboardProject) {
    const projectLines = lines[project.id] ?? [];
    downloadXlsx(`horas_${project.code}_${period}`, [
      {
        name: `${project.code} ${project.name}${selectionSuffix(project.selection)}`,
        widths: [12, 28, 14, 12, 12, 28, 28, 12, 12, 40, 24],
        rows: [DETAIL_HEADER, ...projectLines.map(detailRow)],
      },
    ]);
  }

  return (
    <section className="card chart-card">
      <div className="chart-head">
        <h2>
          {view === "employee" ? BY_EMPLOYEE.title : view === "department" ? BY_DEPARTMENT.title : "Detalle por obra"}
        </h2>
        <div className="chart-actions">
          <div className="presets" role="group" aria-label="Agrupar el detalle">
            {VIEWS.map((option) => (
              <button
                key={option.key}
                type="button"
                className={view === option.key ? "preset active" : "preset"}
                aria-pressed={view === option.key}
                onClick={() => setView(option.key)}
              >
                {option.label}
              </button>
            ))}
          </div>
          <ColumnPicker
            key={view}
            fixed={COLUMNS[view].fixed}
            columns={COLUMNS[view].columns}
            hidden={hidden}
            onToggle={(column) => toggleColumn(view, column)}
          />
          <button type="button" className="btn btn-secondary" onClick={exportView}>
            Exportar a Excel
          </button>
        </div>
      </div>
      {view === "employee" ? (
        <>
          <div className="detail-filters">
            <p className="muted small">{BY_EMPLOYEE.hint}</p>
            <div className="presets" role="group" aria-label="Filtrar empleados">
              {employeeFilters.map((option) => (
                <button
                  key={option.key}
                  type="button"
                  className={employeeFilter === option.key ? "preset active" : "preset"}
                  aria-pressed={employeeFilter === option.key}
                  onClick={() => setEmployeeFilter(option.key)}
                >
                  {option.label}
                </button>
              ))}
            </div>
          </div>
          {employeeFilter === "below" && (
            <p className="muted small">
              Promedio: {formatHours(average)} h presencia por empleado (entre los {byEmployee.length} que cargaron horas).
            </p>
          )}
          {employeeFilter === "none" && (
            <p className="muted small">Empleados del filtro actual sin horas imputadas a obras en el intervalo.</p>
          )}
          {employeeRows.length ? (
            <BreakdownTable grouping={BY_EMPLOYEE} groups={employeeRows} total={total} hidden={hidden} />
          ) : (
            <p className="alert alert-info">
              {employeeFilter === "none" ? "Todos los empleados cargaron horas." : "No hay empleados en este filtro."}
            </p>
          )}
        </>
      ) : view === "department" ? (
        <>
          <p className="muted small">{BY_DEPARTMENT.hint}</p>
          <BreakdownTable grouping={BY_DEPARTMENT} groups={byDepartment} total={total} hidden={hidden} />
        </>
      ) : (
        <>
          <p className="muted small">
            Haz clic en una obra para ver sus horas por empleado, y en un empleado para ver sus líneas.
          </p>
          {error && <p className="alert alert-error">{error}</p>}
          <div className="table-wrap">
            <table className="grid-table data-table">
              <thead>
                <tr>
                  <th>Obra</th>
                  {shows("client") && <th>Cliente</th>}
                  {shows("cost_center") && <th>Centro de costos</th>}
                  {shows(PLUS_COLUMN.key) && <th className="num">{PLUS_COLUMN.label}</th>}
                  {shows("hours") && <th className="num">Horas Presencia</th>}
                  {SPLIT_COLUMNS.filter((column) => shows(column.key)).map((column) => (
                    <th key={column.key} className="num">
                      {column.label}
                    </th>
                  ))}
                  {shows("weighted_hours") && <th className="num">Horas Total</th>}
                  {shows("share") && <th className="num">%</th>}
                </tr>
              </thead>
              <tbody>
                {projects.map((project) => {
                  const open = openId === project.id;
                  const projectLines = lines[project.id];
                  return (
                    <Fragment key={project.id}>
                      <tr
                        className={open ? "project-row open" : "project-row"}
                        tabIndex={0}
                        aria-expanded={open}
                        onClick={() => toggle(project)}
                        onKeyDown={(event) => {
                          if (event.key === "Enter" || event.key === " ") {
                            event.preventDefault();
                            toggle(project);
                          }
                        }}
                      >
                        <td>
                          <span className="caret" aria-hidden="true">
                            {open ? "▾" : "▸"}
                          </span>
                          {projectLabel(project)}
                        </td>
                        {shows("client") && <td>{project.client ?? "—"}</td>}
                        {shows("cost_center") && <td>{project.cost_center ?? "—"}</td>}
                        {shows(PLUS_COLUMN.key) && (
                          <td className="num" aria-label={project.plus_distancia ? "Con Plus Distancia" : undefined}>
                            {formatTick(project.plus_distancia)}
                          </td>
                        )}
                        {shows("hours") && <td className="num">{formatHours(project.hours)}</td>}
                        {SPLIT_COLUMNS.filter((column) => shows(column.key)).map((column) => (
                          <td key={column.key} className="num">
                            {formatWeighted(column.value(project))}
                          </td>
                        ))}
                        {shows("weighted_hours") && <td className="num">{formatWeighted(project.weighted_hours)}</td>}
                        {shows("share") && <td className="num">{formatPercent(project.hours / total)}</td>}
                      </tr>
                      {open && (
                        <tr className="detail-row">
                          <td colSpan={1 + COLUMNS.project.columns.filter((column) => shows(column.key)).length}>
                            {!projectLines ? (
                              <p className="muted small">{loading ? "Cargando horas…" : ""}</p>
                            ) : !projectLines.length ? (
                              <p className="muted small">No hay líneas de horas para esta obra.</p>
                            ) : (
                              <>
                                <div className="detail-head">
                                  <span className="muted small">
                                    {projectLines.length} líneas ·{" "}
                                    {formatHours(projectLines.reduce((acc, line) => acc + line.hours, 0))} h presencia
                                    {sumWeighted(projectLines) != null &&
                                      ` · ${formatHours(sumWeighted(projectLines) ?? 0)} h total`}
                                  </span>
                                  <button
                                    type="button"
                                    className="btn btn-secondary"
                                    onClick={() => exportDetail(project)}
                                  >
                                    Exportar horas a Excel
                                  </button>
                                </div>
                                <EmployeeLines lines={projectLines} />
                              </>
                            )}
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
        </>
      )}
    </section>
  );
}
