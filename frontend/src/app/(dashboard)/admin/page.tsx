"use client";

import Link from "next/link";
import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Button, Spinner } from "@/components/ui/button";
import { Card, ErrorBanner, Field, Input, SuccessBanner } from "@/components/ui/field";
import { useAuth } from "@/hooks/useAuth";
import { api } from "@/lib/api";

interface VariableRow {
  id: string;
  key: string;
  value: string;
}

let rowSequence = 0;
function makeRow(key = "", value = ""): VariableRow {
  rowSequence += 1;
  return { id: `config-var-${rowSequence}`, key, value };
}

const VARIABLE_KEY_RE = /^[A-Za-z][A-Za-z0-9_.-]{0,63}$/;

export default function AdminPage(): JSX.Element {
  const { user } = useAuth();
  const isAdmin = Boolean(user?.is_admin);

  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [publicUrl, setPublicUrl] = useState("");
  const [rows, setRows] = useState<VariableRow[]>([]);
  const [saving, setSaving] = useState(false);
  const [saveMsg, setSaveMsg] = useState<{ type: "ok" | "err"; text: string } | null>(null);

  const loadConfig = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const config = await api.getAdminConfig();
      setPublicUrl(config.public_url);
      setRows(Object.entries(config.variables).map(([key, value]) => makeRow(key, value)));
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : "Failed to load configuration");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (isAdmin) void loadConfig();
  }, [isAdmin, loadConfig]);

  const saveConfig = async (event: FormEvent) => {
    event.preventDefault();
    setSaveMsg(null);

    const variables: Record<string, string> = {};
    for (const row of rows) {
      const key = row.key.trim();
      if (!key && !row.value) continue;
      if (!key) {
        setSaveMsg({ type: "err", text: "Each config variable needs a name." });
        return;
      }
      if (!VARIABLE_KEY_RE.test(key)) {
        setSaveMsg({
          type: "err",
          text: "Variable names must start with a letter and contain only letters, digits, '_', '-' or '.'",
        });
        return;
      }
      if (Object.prototype.hasOwnProperty.call(variables, key)) {
        setSaveMsg({ type: "err", text: `Duplicate variable name: ${key}` });
        return;
      }
      variables[key] = row.value;
    }

    setSaving(true);
    try {
      const saved = await api.updateAdminConfig({
        public_url: publicUrl.trim(),
        variables,
      });
      setPublicUrl(saved.public_url);
      setRows(Object.entries(saved.variables).map(([key, value]) => makeRow(key, value)));
      setSaveMsg({ type: "ok", text: "Configuration saved." });
    } catch (err) {
      setSaveMsg({ type: "err", text: err instanceof Error ? err.message : "Failed to save configuration" });
    } finally {
      setSaving(false);
    }
  };

  if (!isAdmin) {
    return (
      <div className="mx-auto max-w-2xl">
        <Card>
          <p className="text-[13px] font-medium text-dew-deep">Restricted ground</p>
          <h1 className="mt-1 font-display text-3xl font-semibold tracking-[-0.03em] text-ink">
            Admin access required
          </h1>
          <p className="mt-3 text-sm leading-relaxed text-ink-soft">
            Configuration variables are only available to the admin account. Your account can keep
            using every ledger, settings and reporting feature as usual.
          </p>
          <Link
            href="/"
            className="mt-5 inline-flex items-center rounded-full bg-brand px-4 py-2 text-sm font-medium text-white transition hover:bg-brand-hover"
          >
            Back to overview
          </Link>
        </Card>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-3xl space-y-8">
      <header>
        <p className="text-[13px] font-medium text-dew-deep">Shape the whole garden</p>
        <h1 className="mt-1 text-3xl font-semibold tracking-[-0.03em] text-ink sm:text-4xl">
          Admin configuration
        </h1>
        <p className="mt-2 max-w-2xl text-sm leading-relaxed text-ink-soft">
          Install-wide variables for this Sundew deployment. Only the admin account can view or
          change them.
        </p>
      </header>

      <Card>
        <div className="mb-5">
          <h2 className="font-display text-2xl font-semibold tracking-[-0.02em] text-ink">
            Configuration variables
          </h2>
          <p className="mt-1 text-sm leading-relaxed text-ink-muted">
            Set the public URL people use to reach this deployment and any extra variables your
            setup needs.
          </p>
        </div>

        {loading ? (
          <div className="flex justify-center py-10 text-ink-muted">
            <Spinner className="h-5 w-5" />
          </div>
        ) : loadError ? (
          <div className="space-y-4">
            <ErrorBanner message={loadError} />
            <Button type="button" variant="secondary" onClick={() => void loadConfig()}>
              Try again
            </Button>
          </div>
        ) : (
          <form className="space-y-6" onSubmit={saveConfig}>
            <Field
              label="Public URL"
              htmlFor="admin_public_url"
              hint="The canonical http(s) address used to reach this Sundew instance, e.g. https://finance.example.com."
            >
              <Input
                id="admin_public_url"
                type="url"
                inputMode="url"
                placeholder="https://finance.example.com"
                value={publicUrl}
                onChange={(event) => setPublicUrl(event.target.value)}
              />
            </Field>

            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <p className="text-[13px] font-medium text-ink-soft">Additional variables</p>
                  <p className="mt-0.5 text-xs text-ink-muted">
                    Name/value pairs stored with the deployment configuration.
                  </p>
                </div>
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  onClick={() => setRows((current) => [...current, makeRow()])}
                >
                  Add variable
                </Button>
              </div>

              {rows.length === 0 ? (
                <p className="rounded-xl border border-dashed border-line px-3.5 py-4 text-sm text-ink-muted">
                  No extra variables yet.
                </p>
              ) : (
                <ul className="space-y-2">
                  {rows.map((row, index) => (
                    <li key={row.id} className="grid grid-cols-1 gap-2 sm:grid-cols-[1fr_1.4fr_auto]">
                      <Input
                        aria-label={`Variable ${index + 1} name`}
                        placeholder="variable_name"
                        value={row.key}
                        onChange={(event) =>
                          setRows((current) =>
                            current.map((item) =>
                              item.id === row.id ? { ...item, key: event.target.value } : item,
                            ),
                          )
                        }
                      />
                      <Input
                        aria-label={`Variable ${index + 1} value`}
                        placeholder="value"
                        value={row.value}
                        onChange={(event) =>
                          setRows((current) =>
                            current.map((item) =>
                              item.id === row.id ? { ...item, value: event.target.value } : item,
                            ),
                          )
                        }
                      />
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        aria-label={`Remove variable ${index + 1}`}
                        onClick={() => setRows((current) => current.filter((item) => item.id !== row.id))}
                      >
                        Remove
                      </Button>
                    </li>
                  ))}
                </ul>
              )}
            </div>

            <div className="flex items-center justify-end gap-3">
              {saveMsg ? (
                <SuccessBanner message={saveMsg.type === "ok" ? saveMsg.text : null} />
              ) : null}
              {saveMsg?.type === "err" ? <ErrorBanner message={saveMsg.text} /> : null}
              <Button type="submit" loading={saving}>
                Save configuration
              </Button>
            </div>
          </form>
        )}
      </Card>
    </div>
  );
}
