"use client";

import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import { loadImputationAction, saveImputationAction } from "@/app/actions";
import {
  buildGrid,
  formatDate,
  newSubrow,
  rowHasHours,
  toImputationRows,
  WEEKDAYS,
  zeroHourType,
  type Filter,
  type Grid,
  type GridRow,
} from "@/lib/imputation";
import type { ImputationOptions, Named } from "@/lib/odoo";

// Columnas ocultas: ids de tipos de hora y claves de las columnas fijas (FLAGS, "note" y "multi")
const HIDDEN_COLUMNS_KEY = "vempleado.hiddenHourTypes";

/** Marcas del día (booleanos en Odoo), después de los tipos de hora. */
const FLAGS = [
  { key: "plusDistancia", name: "Plus Distancia" },
  { key: "hsNocturna", name: "HS Nocturna" },
] as const;

type Props = {
  options: ImputationOptions;
  filter: Filter;
  grid: Grid;
  onBack: () => void;
  /** Tras guardar se vuelve al filtro con el mensaje de confirmación. */
  onSaved: (message: string) => void;
};

export default function GridStep({ options, filter, grid, onBack, onSaved }: Props) {
  const [rows, setRows] = useState(grid.rows);
  const [projects, setProjects] = useState(grid.projects);
  // Empleados cuya grilla ya se cargó; se guardan todos juntos
  const [loaded, setLoaded] = useState<Named[]>(grid.employees);
  const [view, setView] = useState(grid.employees.length > 1 ? "all" : String(grid.employees[0].id));
  const [loading, startLoading] = useTransition();
  const [hidden, setHidden] = useState<(number | string)[]>([]);
  const [invalid, setInvalid] = useState<Set<string>>(new Set());
  const [status, setStatus] = useState<{ error?: string }>({});
  const [pending, startTransition] = useTransition();
  const columns = options.hour_types.filter((type) => !hidden.includes(type.id));
  const flags = FLAGS.filter((flag) => !hidden.includes(flag.key));
  const showNote = !hidden.includes("note");
  const showMulti = !hidden.includes("multi");
  const zeroType = zeroHourType(options.hour_types);

  // El supervisor y los integrantes de los grupos que supervisa
  const allEmployees = useMemo(() => {
    const employees = new Map<number, Named>([[options.me.id, options.me]]);
    for (const subgroup of options.subgroups) for (const member of subgroup.members) employees.set(member.id, member);
    return [...employees.values()];
  }, [options]);
  const visibleEmployees = view === "all" ? loaded : loaded.filter((employee) => String(employee.id) === view);
  const visibleIds = new Set(visibleEmployees.map((employee) => employee.id));
  // Los selectores de la cabecera no tocan los días Multi-Proyectos (cada fila lleva su proyecto)
  const visibleRows = rows.filter((row) => visibleIds.has(row.employeeId) && !row.multi);
  const commonProject = visibleRows.every((row) => row.projectId === visibleRows[0]?.projectId)
    ? visibleRows[0]?.projectId ?? null
    : null;
  const commonSite = visibleRows.every((row) => row.siteId === visibleRows[0]?.siteId)
    ? visibleRows[0]?.siteId ?? null
    : null;
  const commonOpportunity = visibleRows.every((row) => row.opportunityId === visibleRows[0]?.opportunityId)
    ? visibleRows[0]?.opportunityId ?? null
    : null;
  const siteRequired = (projectId: number | null) =>
    projects.some((project) => project.id === projectId && project.site_required);
  const opportunityRequired = (projectId: number | null) =>
    projects.some((project) => project.id === projectId && project.opportunity_required);
  const zeroHours = (projectId: number | null) =>
    projects.some((project) => project.id === projectId && project.zero_hours);
  /** La fila graba al menos una línea: tiene horas, o es una ausencia (se registra con 0 horas). */
  const hasLine = (row: GridRow) => rowHasHours(row) || zeroHours(row.projectId);

  const zeroOnSelect = (projectId: number | null) =>
    projects.some((project) => project.id === projectId && project.zero_on_select);

  /**
   * Cambia el proyecto de una fila. "Ausente sin aviso" (zero_on_select) pone las horas en 0; "Ausente con aviso"
   * mantiene las del día y el usuario puede poner 0.
   */
  function withProject(row: GridRow, projectId: number | null): GridRow {
    if (!zeroOnSelect(projectId)) return { ...row, projectId };
    return { ...row, projectId, hours: zeroType ? { [zeroType.id]: "0" } : {} };
  }

  useEffect(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(HIDDEN_COLUMNS_KEY) ?? "[]");
      if (Array.isArray(saved)) setHidden(saved);
    } catch {}
  }, []);

  function toggleColumn(id: number | string) {
    setHidden((previous) => {
      const next = previous.includes(id) ? previous.filter((column) => column !== id) : [...previous, id];
      try {
        localStorage.setItem(HIDDEN_COLUMNS_KEY, JSON.stringify(next));
      } catch {}
      return next;
    });
  }

  function update(key: string, change: (row: GridRow) => GridRow) {
    setRows((previous) => previous.map((row) => (row.key === key ? change(row) : row)));
    setStatus({});
  }

  /** El proyecto elegido en la cabecera se aplica a todas las líneas visibles (las ausencias, solo a días hábiles). */
  function setProjectForAll(projectId: number | null) {
    const absence = zeroHours(projectId);
    setRows((previous) =>
      previous.map((row) =>
        visibleIds.has(row.employeeId) && !row.multi && !(absence && row.nonWorking) ? withProject(row, projectId) : row,
      ),
    );
    setInvalid(new Set());
    setStatus({});
  }

  /** El sitio elegido en la cabecera se aplica a las líneas visibles cuyo proyecto lo pide. */
  function setSiteForAll(siteId: number | null) {
    setRows((previous) =>
      previous.map((row) =>
        visibleIds.has(row.employeeId) && !row.multi && siteRequired(row.projectId) ? { ...row, siteId } : row,
      ),
    );
    setInvalid(new Set());
    setStatus({});
  }

  /** La oportunidad elegida en la cabecera se aplica a las líneas visibles cuyo proyecto la pide. */
  function setOpportunityForAll(opportunityId: number | null) {
    setRows((previous) =>
      previous.map((row) =>
        visibleIds.has(row.employeeId) && !row.multi && opportunityRequired(row.projectId)
          ? { ...row, opportunityId }
          : row,
      ),
    );
    setInvalid(new Set());
    setStatus({});
  }

  /** Cambia el empleado de la grilla; si aún no se cargó, trae sus horas del intervalo. */
  function changeEmployee(value: string) {
    setStatus({});
    if (value === "all" || loaded.some((employee) => String(employee.id) === value)) {
      setView(value);
      return;
    }
    const employee = allEmployees.find((candidate) => String(candidate.id) === value);
    if (!employee) return;
    startLoading(async () => {
      const result = await loadImputationAction([employee.id], filter.dateFrom, filter.dateTo);
      if (!result.ok) {
        setStatus({ error: result.error });
        return;
      }
      const extra = buildGrid(options, filter, [employee], result);
      setRows((previous) => [...previous, ...extra.rows]);
      setProjects((previous) => [...previous, ...extra.projects.filter((p) => !previous.some((q) => q.id === p.id))]);
      setLoaded((previous) => [...previous, employee]);
      setView(value);
    });
  }

  function setHours(key: string, typeId: number, value: string) {
    update(key, (row) => ({
      ...row,
      // Al cargar horas en un día sin proyecto (ej. sábado) se propone el preferido; en las subfilas, no
      projectId: row.projectId ?? (!row.sub && Number(value) > 0 ? grid.defaultProjectId : null),
      hours: { ...row.hours, [typeId]: value },
    }));
  }

  const sameDay = (a: GridRow, b: GridRow) => a.employeeId === b.employeeId && a.date === b.date;

  /** Agrega una subfila al final del día de la fila dada (y marca el día como Multi-Proyectos). */
  function addSubrow(row: GridRow) {
    setRows((previous) => {
      const last = previous.findLastIndex((candidate) => sameDay(candidate, row));
      const next = previous.map((candidate) => (sameDay(candidate, row) ? { ...candidate, multi: true } : candidate));
      next.splice(last + 1, 0, newSubrow(row));
      return next;
    });
    setStatus({});
  }

  /** Tilde Multi-Proyectos de la fila principal: al marcarlo crea una subfila; al desmarcarlo quita las subfilas. */
  function toggleMulti(row: GridRow, checked: boolean) {
    if (checked) {
      addSubrow(row);
      return;
    }
    const subrows = rows.filter((candidate) => sameDay(candidate, row) && candidate.sub);
    const filled = subrows.filter((candidate) => candidate.projectId || rowHasHours(candidate) || candidate.note.trim());
    if (filled.length && !window.confirm(`Se quitarán las ${subrows.length} subfila(s) del ${formatDate(row.date)}.`)) return;
    setRows((previous) =>
      previous
        .filter((candidate) => !(sameDay(candidate, row) && candidate.sub))
        .map((candidate) => (candidate.key === row.key ? { ...candidate, multi: false } : candidate)),
    );
    setInvalid(new Set());
    setStatus({});
  }

  /** Quita una subfila; si era la última, el día deja de ser Multi-Proyectos. */
  function removeSubrow(row: GridRow) {
    setRows((previous) => {
      const next = previous.filter((candidate) => candidate.key !== row.key);
      const left = next.some((candidate) => sameDay(candidate, row) && candidate.sub);
      return left ? next : next.map((candidate) => (sameDay(candidate, row) ? { ...candidate, multi: false } : candidate));
    });
    setStatus({});
  }

  function save() {
    const missing = rows.filter((row) => rowHasHours(row) && !row.projectId);
    const missingSite = rows.filter((row) => hasLine(row) && siteRequired(row.projectId) && !row.siteId);
    const missingOpportunity = rows.filter(
      (row) => hasLine(row) && opportunityRequired(row.projectId) && !row.opportunityId,
    );
    // Las marcas y notas se graban en las líneas de horas: sin horas (ni ausencia) no hay dónde guardarlas
    const unflaggable = rows.filter(
      (row) => (row.plusDistancia || row.hsNocturna || row.note.trim()) && !hasLine(row),
    );
    // Un día no puede pasar de 24 horas sumando todas sus filas (Multi-Proyectos)
    const dayHours = new Map<string, number>();
    for (const row of rows) {
      const day = `${row.employeeId}|${row.date}`;
      const hours = options.hour_types
        .filter((type) => type.input === "hours")
        .reduce((acc, type) => acc + (Number(row.hours[type.id]) || 0), 0);
      dayHours.set(day, (dayHours.get(day) ?? 0) + hours);
    }
    const overflow = rows.filter((row) => (dayHours.get(`${row.employeeId}|${row.date}`) ?? 0) > 24);
    const wrong = overflow.length
      ? overflow
      : missing.length
      ? missing
      : missingSite.length
      ? missingSite
      : missingOpportunity.length
      ? missingOpportunity
      : unflaggable;
    setInvalid(new Set(wrong.map((row) => row.key)));
    if (wrong.length) {
      if (!wrong.some((row) => visibleIds.has(row.employeeId))) setView(String(wrong[0].employeeId));
      setStatus({
        error: overflow.length
          ? `Hay días que superan las 24 horas sumando sus filas (${formatDate(overflow[0].date)}).`
          : missing.length
          ? `Selecciona el proyecto en ${missing.length} día(s) con horas cargadas.`
          : missingSite.length
          ? `Selecciona el sitio Veolia en ${missingSite.length} día(s).`
          : missingOpportunity.length
          ? `Selecciona la oportunidad CRM en ${missingOpportunity.length} día(s).`
          : `Carga horas en ${unflaggable.length} día(s) con Plus Distancia, HS Nocturna o notas.`,
      });
      return;
    }
    startTransition(async () => {
      const result = await saveImputationAction(toImputationRows(rows, options.hour_types));
      if (result.ok) onSaved(`Imputación guardada: ${result.count} registro(s).`);
      else setStatus({ error: result.error });
    });
  }

  // Alto real de la barra de herramientas fija: la cabecera de la tabla se pega justo debajo
  const sectionRef = useRef<HTMLElement>(null);
  const toolbarRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const section = sectionRef.current;
    const toolbar = toolbarRef.current;
    if (!section || !toolbar) return;
    const update = () => section.style.setProperty("--grid-toolbar-h", `${toolbar.offsetHeight}px`);
    update();
    const observer = new ResizeObserver(update);
    observer.observe(toolbar);
    return () => observer.disconnect();
  }, []);

  function total(employeeRows: GridRow[], typeId: number) {
    const sum = employeeRows.reduce((acc, row) => acc + (Number(row.hours[typeId]) || 0), 0);
    return Number.isInteger(sum) ? String(sum) : sum.toFixed(2);
  }

  return (
    <section className="card" ref={sectionRef}>
      <div className="grid-toolbar" ref={toolbarRef}>
        <button type="button" className="btn btn-secondary" onClick={onBack} disabled={pending}>
          ← Volver
        </button>
        <details className="column-picker">
          <summary className="btn btn-secondary">Columnas visibles</summary>
          <div className="column-menu">
            {options.hour_types.map((type) => (
              <label key={type.id}>
                <input type="checkbox" checked={!hidden.includes(type.id)} onChange={() => toggleColumn(type.id)} />
                {type.name}
              </label>
            ))}
            <label>
              <input type="checkbox" checked={showNote} onChange={() => toggleColumn("note")} />
              Notas
            </label>
            <label>
              <input type="checkbox" checked={showMulti} onChange={() => toggleColumn("multi")} />
              Multi-Proyectos
            </label>
            {FLAGS.map((flag) => (
              <label key={flag.key}>
                <input type="checkbox" checked={!hidden.includes(flag.key)} onChange={() => toggleColumn(flag.key)} />
                {flag.name}
              </label>
            ))}
          </div>
        </details>
        {allEmployees.length > 1 && (
          <label className="employee-picker">
            Empleado
            <select value={view} onChange={(event) => changeEmployee(event.target.value)} disabled={loading || pending}>
              {loaded.length > 1 && <option value="all">Todos los cargados ({loaded.length})</option>}
              {allEmployees.map((employee) => (
                <option key={employee.id} value={employee.id}>
                  {employee.name}
                  {employee.id === options.me.id ? " (yo)" : ""}
                </option>
              ))}
            </select>
          </label>
        )}
      </div>
      {loaded.length > 1 && (
        <p className="muted small">
          Al guardar se graban las horas de todos los empleados cargados ({loaded.map((e) => e.name).join(", ")}).
        </p>
      )}
      {!options.hour_types.some((type) => type.default_qty > 0) && (
        <p className="alert alert-info">
          Ningún tipo de hora tiene «Horas por defecto en portal» configuradas en Odoo, por eso no se precargan horas
          (BIM → Datos → Costes → Horas extras).
        </p>
      )}
      {/* Scroll propio de la grilla para que la cabecera quede fija */}
      <div className="table-wrap grid-scroll">
        <table className="grid-table">
          <thead>
            <tr>
              <th>Día</th>
              <th>Fecha</th>
              <th>
                <select
                  className="header-select"
                  value={commonProject ?? ""}
                  aria-label="Proyecto para todas las líneas"
                  title="Aplicar a todas las líneas"
                  onChange={(event) => setProjectForAll(event.target.value ? Number(event.target.value) : null)}
                >
                  <option value="">Proyecto (todas las líneas)</option>
                  {projects.map((project) => (
                    <option key={project.id} value={project.id}>
                      {project.name}
                    </option>
                  ))}
                </select>
                {siteRequired(commonProject) && (
                  <select
                    className="header-select site-select"
                    value={commonSite ?? ""}
                    aria-label="Sitio Veolia para todas las líneas"
                    title="Aplicar a todas las líneas"
                    onChange={(event) => setSiteForAll(event.target.value ? Number(event.target.value) : null)}
                  >
                    <option value="">Sitio (todas las líneas)</option>
                    {options.sites.map((site) => (
                      <option key={site.id} value={site.id}>
                        {site.name}
                      </option>
                    ))}
                  </select>
                )}
                {opportunityRequired(commonProject) && (
                  <select
                    className="header-select site-select"
                    value={commonOpportunity ?? ""}
                    aria-label="Oportunidad CRM para todas las líneas"
                    title="Aplicar a todas las líneas"
                    onChange={(event) => setOpportunityForAll(event.target.value ? Number(event.target.value) : null)}
                  >
                    <option value="">Oportunidad (todas las líneas)</option>
                    {options.opportunities.map((opportunity) => (
                      <option key={opportunity.id} value={opportunity.id}>
                        {opportunity.name}
                      </option>
                    ))}
                  </select>
                )}
              </th>
              {columns.map((type) => (
                <th key={type.id} className="num">
                  {type.name}
                </th>
              ))}
              {showNote && <th>Notas</th>}
              {showMulti && (
                <th className="num" title="Varios proyectos el mismo día: crea subfilas para ese día">
                  Multi-Proy
                </th>
              )}
              {flags.map((flag) => (
                <th key={flag.key} className="num">
                  {flag.name}
                </th>
              ))}
            </tr>
          </thead>
          {visibleEmployees.map((employee) => {
            const employeeRows = rows.filter((row) => row.employeeId === employee.id);
            return (
              <tbody key={employee.id}>
                {visibleEmployees.length > 1 && (
                  <tr className="group-row">
                    <th colSpan={3 + columns.length + flags.length + (showNote ? 1 : 0) + (showMulti ? 1 : 0)}>
                      {employee.name}
                    </th>
                  </tr>
                )}
                {employeeRows.map((row) => (
                  <tr
                    key={row.key}
                    className={[
                      row.nonWorking && "row-off",
                      row.sub && "row-sub",
                      invalid.has(row.key) && "row-invalid",
                    ]
                      .filter(Boolean)
                      .join(" ")}
                  >
                    {row.sub ? (
                      <td className="sub-mark" aria-label={`Otro proyecto del ${formatDate(row.date)}`}>
                        ↳
                      </td>
                    ) : (
                      <td>
                        {WEEKDAYS[row.weekday]}
                        {row.holiday && <span className="holiday">{row.holiday}</span>}
                      </td>
                    )}
                    <td>{formatDate(row.date)}</td>
                    <td>
                      <select
                        value={row.projectId ?? ""}
                        aria-label={`Proyecto del ${formatDate(row.date)}`}
                        onChange={(event) =>
                          update(row.key, (current) =>
                            withProject(current, event.target.value ? Number(event.target.value) : null),
                          )
                        }
                      >
                        <option value="">—</option>
                        {projects.map((project) => (
                          <option key={project.id} value={project.id}>
                            {project.name}
                          </option>
                        ))}
                      </select>
                      {siteRequired(row.projectId) && (
                        <select
                          className="site-select"
                          value={row.siteId ?? ""}
                          aria-label={`Sitio Veolia del ${formatDate(row.date)}`}
                          onChange={(event) =>
                            update(row.key, (current) => ({
                              ...current,
                              siteId: event.target.value ? Number(event.target.value) : null,
                            }))
                          }
                        >
                          <option value="">Sitio Veolia…</option>
                          {options.sites.map((site) => (
                            <option key={site.id} value={site.id}>
                              {site.name}
                            </option>
                          ))}
                        </select>
                      )}
                      {opportunityRequired(row.projectId) && (
                        <select
                          className="site-select"
                          value={row.opportunityId ?? ""}
                          aria-label={`Oportunidad CRM del ${formatDate(row.date)}`}
                          onChange={(event) =>
                            update(row.key, (current) => ({
                              ...current,
                              opportunityId: event.target.value ? Number(event.target.value) : null,
                            }))
                          }
                        >
                          <option value="">Oportunidad CRM…</option>
                          {options.opportunities.map((opportunity) => (
                            <option key={opportunity.id} value={opportunity.id}>
                              {opportunity.name}
                            </option>
                          ))}
                        </select>
                      )}
                    </td>
                    {columns.map((type) => (
                      <td
                        key={type.id}
                        className={
                          Number(row.hours[type.id]) > 0 || (zeroHours(row.projectId) && row.hours[type.id] === "0")
                            ? "num filled"
                            : "num"
                        }
                      >
                        {type.input === "check" ? (
                          <input
                            type="checkbox"
                            aria-label={`${type.name} ${formatDate(row.date)}`}
                            checked={Number(row.hours[type.id] || 0) > 0}
                            onChange={(event) => setHours(row.key, type.id, event.target.checked ? "1" : "")}
                          />
                        ) : (
                          <input
                            type="number"
                            min={0}
                            max={24}
                            step={0.5}
                            inputMode="decimal"
                            placeholder="0"
                            aria-label={`${type.name} ${formatDate(row.date)}`}
                            value={row.hours[type.id] ?? ""}
                            onChange={(event) => setHours(row.key, type.id, event.target.value)}
                          />
                        )}
                      </td>
                    ))}
                    {showNote && (
                      <td>
                        <input
                          type="text"
                          className="note-input"
                          maxLength={250}
                          aria-label={`Notas ${formatDate(row.date)}`}
                          value={row.note}
                          onChange={(event) => update(row.key, (current) => ({ ...current, note: event.target.value }))}
                        />
                      </td>
                    )}
                    {showMulti && (
                      <td className={row.multi ? "num filled multi-cell" : "num multi-cell"}>
                        {row.sub ? (
                          <button
                            type="button"
                            className="row-action"
                            title="Quitar esta subfila"
                            aria-label={`Quitar subfila del ${formatDate(row.date)}`}
                            onClick={() => removeSubrow(row)}
                          >
                            ×
                          </button>
                        ) : (
                          <>
                            <input
                              type="checkbox"
                              aria-label={`Multi-Proyectos ${formatDate(row.date)}`}
                              checked={row.multi}
                              onChange={(event) => toggleMulti(row, event.target.checked)}
                            />
                            {row.multi && (
                              <button
                                type="button"
                                className="row-action"
                                title="Agregar otro proyecto este día"
                                aria-label={`Agregar proyecto el ${formatDate(row.date)}`}
                                onClick={() => addSubrow(row)}
                              >
                                +
                              </button>
                            )}
                          </>
                        )}
                      </td>
                    )}
                    {flags.map((flag) => (
                      <td key={flag.key} className={row[flag.key] ? "num filled" : "num"}>
                        <input
                          type="checkbox"
                          aria-label={`${flag.name} ${formatDate(row.date)}`}
                          checked={row[flag.key]}
                          onChange={(event) => update(row.key, (current) => ({ ...current, [flag.key]: event.target.checked }))}
                        />
                      </td>
                    ))}
                  </tr>
                ))}
                <tr className="total-row">
                  <td colSpan={3}>Total{visibleEmployees.length > 1 ? ` · ${employee.name}` : ""}</td>
                  {columns.map((type) => (
                    <td key={type.id} className="num">
                      {total(employeeRows, type.id)}
                    </td>
                  ))}
                  {showNote && <td />}
                  {showMulti && <td className="num">{new Set(employeeRows.filter((row) => row.sub).map((row) => row.date)).size || ""}</td>}
                  {flags.map((flag) => (
                    <td key={flag.key} className="num">
                      {/* Días con la marca (un día Multi-Proyectos cuenta una vez) */}
                      {new Set(employeeRows.filter((row) => row[flag.key]).map((row) => row.date)).size}
                    </td>
                  ))}
                </tr>
              </tbody>
            );
          })}
        </table>
      </div>
      <div className="step-actions">
        {status.error && <p className="alert alert-error">{status.error}</p>}
        <button type="button" className="btn btn-primary" onClick={save} disabled={pending || loading}>
          {pending ? "Guardando…" : "Guardar y volver"}
        </button>
      </div>
    </section>
  );
}
