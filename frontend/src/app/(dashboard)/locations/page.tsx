"use client";

import Link from "next/link";
import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Button, Spinner } from "@/components/ui/button";
import { Card, CardHeader, Checkbox, ErrorBanner, Field, Input, Select } from "@/components/ui/field";
import { api } from "@/lib/api";
import type { LocationRecord, LocationType } from "@/lib/types";
import { cleanName, cn } from "@/lib/utils";

const typeStyles: Record<LocationType, string> = {
  internal: "bg-surface-2 text-ink-soft",
  income: "bg-up-soft text-up",
  expense: "bg-down-soft text-down",
  system: "bg-dew-soft text-dew-deep",
};

export default function LocationsPage(): JSX.Element {
  const [locations, setLocations] = useState<LocationRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [name, setName] = useState("");
  const [type, setType] = useState<LocationType>("internal");
  const [liquid, setLiquid] = useState(true);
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
      const created = await api.createLocation({
        name: cleaned,
        type,
        liquid: type === "internal" ? liquid : true,
      });
      setLocations((current) => [...current, created]);
      setName("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to create location");
    } finally {
      setCreating(false);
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
      <div className="flex justify-center py-24 text-ink-muted">
        <Spinner className="h-6 w-6" />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <header>
        <p className="text-[13px] font-medium text-dew-deep">Where the money rests</p>
        <h1 className="mt-1 text-3xl font-semibold tracking-[-0.03em] text-ink sm:text-4xl">Locations</h1>
        <p className="mt-2 max-w-3xl text-sm leading-relaxed text-ink-soft">
          Bank accounts and cash are <em className="font-display italic">internal</em> and count toward
          your net worth; income sources and expense sinks are flow nodes. Mark an internal account{" "}
          <em className="font-display italic">illiquid</em> for locked savings, money you lent or a
          credit card — it still counts toward net worth but is left out of available cash. A{" "}
          <em className="font-display italic">system</em> location is a node you keep off-books —
          nothing parked there counts toward tracked balances.
        </p>
      </header>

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
            <Field label="Type" htmlFor="location_type" hint="Internal, income sources, expense sinks, or system (off-books)">
              <Select id="location_type" value={type} onChange={(event) => setType(event.target.value as LocationType)}>
                <option value="internal">internal</option>
                <option value="income">income</option>
                <option value="expense">expense</option>
                <option value="system">system</option>
              </Select>
            </Field>
            {type === "internal" ? (
              <label className="flex items-center gap-2 text-sm text-ink-soft">
                <Checkbox checked={liquid} onChange={(event) => setLiquid(event.target.checked)} />
                Counts as available cash
              </label>
            ) : null}
            <Button type="submit" loading={creating}>
              Create location
            </Button>
          </form>
        </Card>

        <Card className="lg:col-span-2">
          <CardHeader
            title="Your locations"
            action={
              <Link
                href="/settings#tracking"
                className="text-xs font-medium text-ink-muted transition hover:text-brand"
              >
                Change types in Settings
              </Link>
            }
          />
          {locations.length === 0 ? (
            <p className="py-10 text-center text-sm text-ink-muted">No locations yet. Add your first bank account.</p>
          ) : (
            <ul className="divide-y divide-line">
              {locations.map((location) => (
                <li key={location.id} className="flex items-center justify-between gap-3 py-3.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-medium text-ink">{location.name}</span>
                    <span className={cn("rounded-full px-2.5 py-0.5 text-xs font-medium capitalize", typeStyles[location.type])}>
                      {location.type}
                    </span>
                    {location.type === "internal" && !location.liquid ? (
                      <span className="rounded-full bg-surface-2 px-2.5 py-0.5 text-xs font-medium text-ink-muted">
                        illiquid
                      </span>
                    ) : null}
                  </div>
                  <button
                    className="text-xs font-medium text-ink-muted transition hover:text-down"
                    onClick={() => void remove(location)}
                  >
                    Delete
                  </button>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>
    </div>
  );
}
