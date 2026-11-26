"use client";

import type { Named } from "@/lib/odoo";

type Props = {
  label: string;
  name: string;
  options: Named[];
  value: number[];
  /** Casillas que dependen de esta (ej. los empleados dependen del puesto): se desmarcan al cambiarla. */
  resets?: string[];
};

/** Filtro de selección múltiple del dashboard (puestos de trabajo): sin marcar = todos; se aplica con «Aplicar». */
export default function FilterChecklist({ label, name, options, value, resets = [] }: Props) {
  const names = options.filter((option) => value.includes(option.id)).map((option) => option.name);
  const summary = !names.length ? "Todos" : names.length === 1 ? names[0] : `${names.length} de ${options.length}`;

  return (
    <details className="employee-filter">
      <summary>
        <span className="filter-caption">{label}</span>
        <span className="filter-value" title={names.join(", ")}>
          {summary}
        </span>
      </summary>
      <div className="employee-menu">
        <p className="muted small">Marca uno o varios. Sin marcar = todos.</p>
        {options.map((option) => (
          <label key={option.id}>
            <input
              type="checkbox"
              name={name}
              value={option.id}
              defaultChecked={value.includes(option.id)}
              onChange={(event) => {
                // Los empleados marcados corresponden a los puestos anteriores
                const form = event.currentTarget.form;
                for (const reset of resets) {
                  form
                    ?.querySelectorAll<HTMLInputElement>(`input[name="${reset}"]`)
                    .forEach((input) => (input.checked = false));
                }
              }}
            />
            {option.name}
          </label>
        ))}
      </div>
    </details>
  );
}
