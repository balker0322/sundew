"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Button, Spinner } from "@/components/ui/button";
import { Card, CardHeader, ErrorBanner, Field, Input, Select } from "@/components/ui/field";
import { api } from "@/lib/api";
import type { LocationRecord, LocationType } from "@/lib/types";
import { cleanName, cn } from "@/lib/utils";

const typeStyles: Record<LocationType, string> = {
  internal: "bg-slate-100 text-slate-600",
  income: "bg-emerald-50 text-emerald-700",
  expense: "bg-rose-50 text-rose-700",
};

export default function LocationsPage(): JSX.Element {
  const [locations, setLocations] = useState<LocationRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [name, setName] = useState("");
  const [type, setType] = useState<LocationType>("internal");
  const [creating, setCreating] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setLocations(await api.listLocations());
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load locations");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const handleCreate = async (event: FormEvent) => {
    event.preventDefault();
    const cleaned = cleanName(name);
    if (!cleaned) {
      setError("Name contains no valid characters");
      return;
    }
    setCreating(true);
    setError(null);
    try {
      const created = await api.createLocation({ name: cleaned, type, is_active: true });
      setLocations((current) => [...current, created]);
      setName("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to create location");
    } finally {
      setCreating(false);
    }
  };

  const toggleActive = async (location: LocationRecord) => {
    try {
      const updated = await api.updateLocation(location.id, { is_active: !location.is_active });
      setLocations((current) => current.map((entry) => (entry.id === updated.id ? updated : entry)));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to update location");
    }
  };

  const remove = async (location: LocationRecord) => {
    if (!window.confirm(`Delete location "${location.name}"?`)) return;
    try {
      await api.deleteLocation(location.id);
      setLocations((current) => current.filter((entry) => entry.id !== location.id));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to delete location");
    }
  };

  if (loading) {
    return (
      <div className="flex justify-center py-24 text-slate-400">
        <Spinner className="h-6 w-6" />
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-xl font-semibold text-slate-900">Locations</h1>
        <p className="text-sm text-slate-500">
          Bank accounts and cash are <em>internal</em>; income sources and expense sinks are external flow nodes.
        </p>
      </div>

      <ErrorBanner message={error} />

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-3">
        <Card>
          <CardHeader title="Add location" />
          <form className="space-y-4" onSubmit={handleCreate}>
            <Field label="Name" htmlFor="location_name">
              <Input
                id="location_name"
                required
                placeholder="e.g. Checking account"
                value={name}
                onChange={(event) => setName(event.target.value)}
              />
            </Field>
            <Field label="Type" htmlFor="location_type" hint="Internal accounts, income sources or expense sinks">
              <Select id="location_type" value={type} onChange={(event) => setType(event.target.value as LocationType)}>
                <option value="internal">internal</option>
                <option value="income">income</option>
                <option value="expense">expense</option>
              </Select>
            </Field>
            <Button type="submit" loading={creating}>
              Create location
            </Button>
          </form>
        </Card>

        <Card className="lg:col-span-2">
          <CardHeader title="Your locations" />
          {locations.length === 0 ? (
            <p className="py-8 text-center text-sm text-slate-400">No locations yet. Add your first bank account.</p>
          ) : (
            <ul className="divide-y divide-slate-100">
              {locations.map((location) => (
                <li key={location.id} className="flex items-center justify-between gap-3 py-3">
                  <div className="flex items-center gap-2">
                    <span className="font-medium text-slate-800">{location.name}</span>
                    <span className={cn("rounded-full px-2 py-0.5 text-xs font-medium capitalize", typeStyles[location.type])}>
                      {location.type}
                    </span>
                    {!location.is_active ? (
                      <span className="rounded-full bg-amber-50 px-2 py-0.5 text-xs font-medium text-amber-700">excluded</span>
                    ) : null}
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      className="text-xs font-medium text-slate-500 transition hover:text-indigo-600"
                      onClick={() => void toggleActive(location)}
                    >
                      {location.is_active ? "Exclude" : "Include"}
                    </button>
                    <button
                      className="text-xs font-medium text-slate-400 transition hover:text-red-600"
                      onClick={() => void remove(location)}
                    >
                      Delete
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>
    </div>
  );
}
