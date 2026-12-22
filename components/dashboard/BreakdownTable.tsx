"use client";

import { Fragment, useState } from "react";
import {
  formatHours,
  formatPercent,
  formatTick,
  formatWeighted,
  PLUS_COLUMN,
  projectLabel,
  SPLIT_COLUMNS,
  sumOptional,
  sumWeighted,
  tickCell,
} from "@/lib/dashboard";
import type { DashboardEmployee, DashboardProject, Named } from "@/lib/odoo";
import type { Sheet } from "@/lib/xlsx";
import type { Column } from "./ColumnPicker";

/** Una fila del detalle (empleado o departamento) con el reparto de sus horas que se despliega al hacer clic. */
export type Group = {
  id: number;
  name: string;
  /** Valores de las columnas propias de la agrupación (ver Grouping.columns). */
  columns: (string | number | null)[];
  hours: number;
  /** Horas Total (ponderadas); null si el Odoo conectado no las envía. */
  weighted_hours: number | null;
  /** Horas de presencia al 50% y al 100%; null si el Odoo conectado no las envía. */
  hours_50: number | null;
  hours_100: number | null;
  /** Alguna hora con Plus Distancia (columna Plus). */
  plus_distancia: boolean;
  items: (Named & {
    hours: number;
    weighted_hours: number | null;
    hours_50: number | null;
    hours_100: number | null;
    plus_distancia: boolean;
  })[];
};

/** Cómo se muestra cada agrupación: encabezados de la tabla, del desplegable y del Excel. */
export type Grouping = {
  title: string;
  header: string;
  columns: { header: string; num?: boolean; width: number }[];
  itemHeader: string;
  hint: string;
};

export const BY_EMPLOYEE: Grouping = {
  title: "Detalle por empleado",
  header: "Empleado",
  columns: [
    { header: "Departamento", width: 28 },
    { header: "Puesto de trabajo", width: 28 },
  ],
  itemHeader: "Obra",
  hint: "Haz clic en un empleado para ver sus horas por obra.",
};
export const BY_DEPARTMENT: Grouping = {
  title: "Detalle por departamento",
  header: "Departamento",
  columns: [{ header: "Empleados", num: true, width: 12 }],
  itemHeader: "Empleado",
  hint: "Haz clic en un departamento para ver sus horas por empleado.",
};

/** Columnas que se pueden ocultar (todas menos la primera). */
export const groupingColumns = (grouping: Grouping): Column[] => [
  ...grouping.columns.map((column) => ({
    key: column.header,
    label: column.header,
  })),
  PLUS_COLUMN,
  { key: "hours", label: "Horas Presencia" },
  ...SPLIT_COLUMNS.map(({ key, label }) => ({ key, label })),
  { key: "weighted_hours", label: "Horas Total" },
  { key: "share", label: "%" },
];

const NO_DEPARTMENT = "Sin departamento";

/** Horas Total y horas al 50% / 100% de un grupo, sumando su reparto. */
const optionalSums = (items: Group["items"]) => ({
  plus_distancia: items.some((item) => item.plus_distancia),
  weighted_hours: sumWeighted(items),
  hours_50: sumOptional(items, "hours_50"),
  hours_100: sumOptional(items, "hours_100"),
});
const splitHeaders = SPLIT_COLUMNS.map((column) => column.label);
const splitValues = (row: Pick<Group, "hours" | "hours_50" | "hours_100">) =>
  SPLIT_COLUMNS.map((column) => column.value(row));
const byHours = <T extends { hours: number }>(items: T[]) => items.sort((a, b) => b.hours - a.hours);

/**
 * Empleados sin horas en el intervalo: los visibles con el filtro actual (o solo los marcados en «Empleados»)
 * que no aparecen en el detalle por empleado.
 */
export function employeesWithoutHours(
  withHours: Group[],
  employees: DashboardEmployee[],
  departments: Named[],
  employeeIds: number[],
): Group[] {
  const departmentName = new Map(departments.map((department) => [department.id, department.name]));
  const loaded = new Set(withHours.map((group) => group.id));
  return employees
    .filter((employee) => !loaded.has(employee.id) && (!employeeIds.length || employeeIds.includes(employee.id)))
    .map((employee) => ({
      id: employee.id,
      name: employee.name,
      columns: [
        (employee.department_id && departmentName.get(employee.department_id)) || NO_DEPARTMENT,
        employee.job ?? null,
      ],
      hours: 0,
      weighted_hours: 0,
      hours_50: 0,
      hours_100: 0,
      plus_distancia: false,
      items: [],
    }))
    .sort((a, b) => a.name.localeCompare(b.name, "es"));
}

/** Horas de cada empleado y su reparto por obra, de mayor a menor. */
export function employeeGroups(projects: DashboardProject[], employees: DashboardEmployee[], departments: Named[]) {
  const departmentName = new Map(departments.map((department) => [department.id, department.name]));
  const employeeDepartment = new Map(employees.map((employee) => [employee.id, employee.department_id ?? null]));
  const jobs = new Map(employees.map((employee) => [employee.id, employee.job]));
  const groups = new Map<number, Group>();
  for (const project of projects) {
    for (const employee of project.employees) {
      const departmentId = employeeDepartment.get(employee.id);
      const group = groups.get(employee.id) ?? {
        id: employee.id,
        name: employee.name,
        columns: [(departmentId && departmentName.get(departmentId)) || NO_DEPARTMENT, jobs.get(employee.id) ?? null],
        hours: 0,
        weighted_hours: null,
        hours_50: null,
        hours_100: null,
        plus_distancia: false,
        items: [],
      };
      group.hours += employee.hours;
      group.items.push({
        id: project.id,
        name: projectLabel(project),
        hours: employee.hours,
        weighted_hours: employee.weighted_hours ?? null,
        hours_50: employee.hours_50 ?? null,
        hours_100: employee.hours_100 ?? null,
        plus_distancia: employee.plus_distancia ?? false,
      });
      groups.set(employee.id, group);
    }
  }
  return byHours([...groups.values()]).map((group) => ({
    ...group,
    ...optionalSums(group.items),
    items: byHours(group.items),
  }));
}

/** Horas de cada departamento y su reparto por empleado (los sin departamento van juntos, id 0). */
export function departmentGroups(employeeRows: Group[], employees: DashboardEmployee[], departments: Named[]) {
  const departmentName = new Map(departments.map((department) => [department.id, department.name]));
  const employeeDepartment = new Map(employees.map((employee) => [employee.id, employee.department_id ?? 0]));
  const groups = new Map<number, Group>();
  for (const row of employeeRows) {
    const departmentId = employeeDepartment.get(row.id) ?? 0;
    const group = groups.get(departmentId) ?? {
      id: departmentId,
      name: departmentName.get(departmentId) ?? NO_DEPARTMENT,
      columns: [],
      hours: 0,
      weighted_hours: null,
      hours_50: null,
      hours_100: null,
      plus_distancia: false,
      items: [],
    };
    group.hours += row.hours;
    group.items.push({
      id: row.id,
      name: row.name,
      hours: row.hours,
      weighted_hours: row.weighted_hours,
      hours_50: row.hours_50,
      hours_100: row.hours_100,
      plus_distancia: row.plus_distancia,
    });
    groups.set(departmentId, group);
  }
  return byHours([...groups.values()]).map((group) => ({
    ...group,
    columns: [group.items.length],
    ...optionalSums(group.items),
  }));
}

const share = (hours: number, total: number) => Math.round((hours / (total || 1)) * 1000) / 10;

/** Hojas del Excel: el resumen por grupo y el reparto de cada grupo. */
export function groupSheets(grouping: Grouping, groups: Group[], total: number): Sheet[] {
  return [
    {
      name: grouping.title,
      widths: [36, ...grouping.columns.map((column) => column.width), 8, 12, 12, 12, 12, 12, 8],
      rows: [
        [
          grouping.header,
          ...grouping.columns.map((column) => column.header),
          PLUS_COLUMN.label,
          "Horas Presencia",
          ...splitHeaders,
          "Horas Total",
          "%",
        ],
        ...groups.map((group) => [
          group.name,
          ...group.columns,
          tickCell(group.plus_distancia),
          group.hours,
          ...splitValues(group),
          group.weighted_hours,
          share(group.hours, total),
        ]),
        [
          "Total",
          ...grouping.columns.map(() => ""),
          "",
          total,
          ...splitValues({
            hours: total,
            hours_50: sumOptional(groups, "hours_50"),
            hours_100: sumOptional(groups, "hours_100"),
          }),
          sumWeighted(groups),
          100,
        ],
      ],
    },
    {
      name: "Reparto",
      widths: [36, 44, 8, 12, 12, 12, 12, 12, 12],
      rows: [
        [
          grouping.header,
          grouping.itemHeader,
          PLUS_COLUMN.label,
          "Horas Presencia",
          ...splitHeaders,
          "Horas Total",
          `% del ${grouping.header.toLowerCase()}`,
        ],
        ...groups.flatMap((group) =>
          group.items.map((item) => [
            group.name,
            item.name,
            tickCell(item.plus_distancia),
            item.hours,
            ...splitValues(item),
            item.weighted_hours,
            share(item.hours, group.hours),
          ]),
        ),
      ],
    },
  ];
}

/** Tabla de empleados o departamentos; cada fila despliega su reparto. */
export default function BreakdownTable({
  grouping,
  groups,
  total,
  hidden,
}: {
  grouping: Grouping;
  groups: Group[];
  total: number;
  hidden: string[];
}) {
  const [openId, setOpenId] = useState<number | null>(null);
  const toggle = (id: number) => setOpenId((current) => (current === id ? null : id));
  const shows = (key: string) => !hidden.includes(key);
  const columns = grouping.columns
    .map((column, index) => ({ ...column, index }))
    .filter((column) => shows(column.header));
  const splitColumns = SPLIT_COLUMNS.filter((column) => shows(column.key));

  return (
    <div className="table-wrap">
      <table className="grid-table data-table">
        <thead>
          <tr>
            <th>{grouping.header}</th>
            {columns.map((column) => (
              <th key={column.header} className={column.num ? "num" : undefined}>
                {column.header}
              </th>
            ))}
            {shows(PLUS_COLUMN.key) && <th className="num">{PLUS_COLUMN.label}</th>}
            {shows("hours") && <th className="num">Horas Presencia</th>}
            {splitColumns.map((column) => (
              <th key={column.key} className="num">
                {column.label}
              </th>
            ))}
            {shows("weighted_hours") && <th className="num">Horas Total</th>}
            {shows("share") && <th className="num">%</th>}
          </tr>
        </thead>
        <tbody>
          {groups.map((group) => {
            const open = openId === group.id;
            return (
              <Fragment key={group.id}>
                <tr
                  className={open ? "project-row open" : "project-row"}
                  tabIndex={0}
                  aria-expanded={open}
                  onClick={() => toggle(group.id)}
                  onKeyDown={(event) => {
                    if (event.key === "Enter" || event.key === " ") {
                      event.preventDefault();
                      toggle(group.id);
                    }
                  }}
                >
                  <td>
                    <span className="caret" aria-hidden="true">
                      {open ? "▾" : "▸"}
                    </span>
                    {group.name}
                  </td>
                  {columns.map((column) => (
                    <td key={column.header} className={column.num ? "num" : undefined}>
                      {group.columns[column.index] ?? "—"}
                    </td>
                  ))}
                  {shows(PLUS_COLUMN.key) && <td className="num">{formatTick(group.plus_distancia)}</td>}
                  {shows("hours") && <td className="num">{formatHours(group.hours)}</td>}
                  {splitColumns.map((column) => (
                    <td key={column.key} className="num">
                      {formatWeighted(column.value(group))}
                    </td>
                  ))}
                  {shows("weighted_hours") && <td className="num">{formatWeighted(group.weighted_hours)}</td>}
                  {shows("share") && <td className="num">{formatPercent(group.hours / (total || 1))}</td>}
                </tr>
                {open && (
                  <tr className="detail-row">
                    <td
                      colSpan={
                        columns.length +
                        1 +
                        Number(shows(PLUS_COLUMN.key)) +
                        Number(shows("hours")) +
                        splitColumns.length +
                        Number(shows("weighted_hours")) +
                        Number(shows("share"))
                      }
                    >
                      {!group.items.length ? (
                        <p className="muted small">Sin horas cargadas en el intervalo.</p>
                      ) : (
                        <div className="table-wrap detail-wrap">
                          <table className="grid-table data-table">
                            <thead>
                              <tr>
                                <th>{grouping.itemHeader}</th>
                                <th className="num">{PLUS_COLUMN.label}</th>
                                <th className="num">Horas Presencia</th>
                                {SPLIT_COLUMNS.map((column) => (
                                  <th key={column.key} className="num">
                                    {column.label}
                                  </th>
                                ))}
                                <th className="num">Horas Total</th>
                                <th className="num">% del {grouping.header.toLowerCase()}</th>
                              </tr>
                            </thead>
                            <tbody>
                              {group.items.map((item) => (
                                <tr key={item.id}>
                                  <td>{item.name}</td>
                                  <td className="num">{formatTick(item.plus_distancia)}</td>
                                  <td className="num">{formatHours(item.hours)}</td>
                                  {SPLIT_COLUMNS.map((column) => (
                                    <td key={column.key} className="num">
                                      {formatWeighted(column.value(item))}
                                    </td>
                                  ))}
                                  <td className="num">{formatWeighted(item.weighted_hours)}</td>
                                  <td className="num">{formatPercent(item.hours / (group.hours || 1))}</td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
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
  );
}
