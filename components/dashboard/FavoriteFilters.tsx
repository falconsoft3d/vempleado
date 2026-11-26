"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { presets } from "@/lib/dashboard";

/**
 * Filtros guardados del dashboard. Si el intervalo era un atajo («Este mes», «Últimos 30 días»…) se guarda el atajo,
 * así el favorito sigue siendo relativo a hoy; si no, las fechas fijas.
 */
type Favorite = { name: string; filters: string; preset: string | null; from: string; to: string };

type Props = {
  /** Clave en el navegador, por empleado (cada uno ve solo sus favoritos). */
  storageKey: string;
  from: string;
  to: string;
  /** Departamento, puestos y empleados aplicados, como query string sin fechas. */
  filters: string;
  /** Atajo de fechas activo, o null si el intervalo es a medida. */
  preset: string | null;
};

function range(favorite: Favorite) {
  const current = favorite.preset ? presets().find((item) => item.label === favorite.preset) : undefined;
  return current ?? { from: favorite.from, to: favorite.to };
}

function href(favorite: Favorite) {
  const { from, to } = range(favorite);
  const dates = new URLSearchParams({ from, to }).toString();
  return `/dashboard?${dates}${favorite.filters ? `&${favorite.filters}` : ""}`;
}

export default function FavoriteFilters({ storageKey, from, to, filters, preset }: Props) {
  const [favorites, setFavorites] = useState<Favorite[]>([]);
  const [naming, setNaming] = useState(false);
  const [name, setName] = useState("");

  useEffect(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(storageKey) ?? "[]");
      if (Array.isArray(saved)) setFavorites(saved);
    } catch {
      // Sin acceso al almacenamiento del navegador: no hay favoritos
    }
  }, [storageKey]);

  function store(next: Favorite[]) {
    setFavorites(next);
    try {
      localStorage.setItem(storageKey, JSON.stringify(next));
    } catch {
      // Navegador sin almacenamiento: el favorito dura hasta recargar
    }
  }

  function save(event: React.FormEvent) {
    event.preventDefault();
    const trimmed = name.trim();
    if (!trimmed) return;
    // Con el mismo nombre se reemplaza el favorito anterior
    const favorite = { name: trimmed, filters, preset, from, to };
    store([...favorites.filter((item) => item.name !== trimmed), favorite]);
    setName("");
    setNaming(false);
  }

  function remove(favorite: Favorite) {
    if (!window.confirm(`¿Eliminar el favorito «${favorite.name}»?`)) return;
    store(favorites.filter((item) => item !== favorite));
  }

  const isActive = (favorite: Favorite) => {
    const { from: favoriteFrom, to: favoriteTo } = range(favorite);
    return favorite.filters === filters && favoriteFrom === from && favoriteTo === to;
  };

  return (
    <div className="favorites" aria-label="Filtros favoritos">
      <span className="favorites-caption">★ Favoritos</span>
      {favorites.map((favorite) => (
        <span key={favorite.name} className={isActive(favorite) ? "favorite active" : "favorite"}>
          <Link href={href(favorite)}>{favorite.name}</Link>
          <button type="button" onClick={() => remove(favorite)} aria-label={`Eliminar ${favorite.name}`}>
            ×
          </button>
        </span>
      ))}
      {naming ? (
        <form className="favorite-form" onSubmit={save}>
          <input
            autoFocus
            value={name}
            onChange={(event) => setName(event.target.value)}
            placeholder="Nombre del favorito"
            maxLength={40}
            onKeyDown={(event) => event.key === "Escape" && setNaming(false)}
          />
          <button type="submit" className="btn btn-secondary" disabled={!name.trim()}>
            Guardar
          </button>
          <button type="button" className="btn btn-secondary" onClick={() => setNaming(false)}>
            Cancelar
          </button>
        </form>
      ) : (
        <button
          type="button"
          className="preset"
          onClick={() => setNaming(true)}
          title="Guarda las fechas, el departamento, los puestos y los empleados aplicados"
        >
          + Guardar filtros actuales
        </button>
      )}
    </div>
  );
}
