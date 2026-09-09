"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Button, Spinner } from "@/components/ui/button";
import { Card, ErrorBanner, Field, Input, Label, SuccessBanner } from "@/components/ui/field";
import { useAuth } from "@/hooks/useAuth";
import { useTheme } from "@/components/theme-provider";
import { api, getStoredToken } from "@/lib/api";
import type {
  ApiTokenIssued,
  ApiTokenRecord,
  BudgetRecord,
  LocationRecord,
  LocationType,
} from "@/lib/types";
import { THEME_LABELS, type ThemePreference } from "@/lib/theme";
import { cn } from "@/lib/utils";

function SectionTitle({ title, hint }: { title: string; hint?: string }): JSX.Element {
  return (
    <div className="mb-4">
      <h2 className="text-lg font-semibold text-slate-900 dark:text-slate-100">{title}</h2>
      {hint ? <p className="text-sm text-slate-500 dark:text-slate-400">{hint}</p> : null}
    </div>
  );
}

const locationTypeStyles: Record<LocationType, string> = {
  internal: "bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300",
  income: "bg-emerald-50 text-emerald-700 dark:bg-emerald-500/10 dark:text-emerald-300",
  expense: "bg-rose-50 text-rose-700 dark:bg-rose-500/10 dark:text-rose-300",
};

function Switch({
  active,
  onClick,
  label,
}: {
  active: boolean;
  onClick: () => void;
  label: string;
}): JSX.Element {
  return (
    <button
      onClick={onClick}
      className={cn(
        "relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-500",
        active ? "bg-indigo-600" : "bg-slate-300 dark:bg-slate-700",
      )}
      role="switch"
      aria-checked={active}
      aria-label={label}
    >
      <span
        className={cn(
          "inline-block h-4 w-4 transform rounded-full bg-white shadow transition",
          active ? "translate-x-6" : "translate-x-1",
        )}
      />
    </button>
  );
}

function formatDate(value: string | null): string {
  if (!value) return "never";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleDateString("en-US", { year: "numeric", month: "short", day: "numeric" });
}

export default function SettingsPage(): JSX.Element {
  const { user, updateSession } = useAuth();
  const { theme, setTheme } = useTheme();

  const [locations, setLocations] = useState<LocationRecord[]>([]);
  const [budgets, setBudgets] = useState<BudgetRecord[]>([]);
  const [loadingNodes, setLoadingNodes] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [trackingError, setTrackingError] = useState<string | null>(null);

  const [username, setUsername] = useState(user?.username ?? "");
  const [savingProfile, setSavingProfile] = useState(false);
  const [profileMsg, setProfileMsg] = useState<{ type: "ok" | "err"; text: string } | null>(null);

  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [changingPassword, setChangingPassword] = useState(false);
  const [passwordMsg, setPasswordMsg] = useState<{ type: "ok" | "err"; text: string } | null>(null);

  const [tokens, setTokens] = useState<ApiTokenRecord[]>([]);
  const [loadingTokens, setLoadingTokens] = useState(true);
  const [tokenLabel, setTokenLabel] = useState("");
  const [creatingToken, setCreatingToken] = useState(false);
  const [issuedToken, setIssuedToken] = useState<ApiTokenIssued | null>(null);
  const [tokensError, setTokensError] = useState<string | null>(null);

  const loadNodes = useCallback(async () => {
    setLoadingNodes(true);
    try {
      const [locationList, budgetList] = await Promise.all([api.listLocations(), api.listBudgets()]);
      setLocations(locationList);
      setBudgets(budgetList);
    } catch (err) {
      setTrackingError(err instanceof Error ? err.message : "Failed to load locations and budgets");
    } finally {
      setLoadingNodes(false);
    }
  }, []);

  const loadTokens = useCallback(async () => {
    setLoadingTokens(true);
    try {
      setTokens(await api.listApiTokens());
    } catch (err) {
      setTokensError(err instanceof Error ? err.message : "Failed to load API keys");
    } finally {
      setLoadingTokens(false);
    }
  }, []);

  useEffect(() => {
    void loadNodes();
    void loadTokens();
  }, [loadNodes, loadTokens]);

  useEffect(() => {
    setUsername(user?.username ?? "");
  }, [user]);

  const saveProfile = async (event: FormEvent) => {
    event.preventDefault();
    setSavingProfile(true);
    setProfileMsg(null);
    try {
      const updated = await api.updateProfile({ username: username.trim() || null });
      updateSession({ token: getStoredToken() ?? "", user: updated });
      setProfileMsg({ type: "ok", text: "Profile saved." });
    } catch (err) {
      setProfileMsg({ type: "err", text: err instanceof Error ? err.message : "Failed to save profile" });
    } finally {
      setSavingProfile(false);
    }
  };

  const changePassword = async (event: FormEvent) => {
    event.preventDefault();
    if (newPassword !== confirmPassword) {
      setPasswordMsg({ type: "err", text: "New passwords do not match." });
      return;
    }
    setChangingPassword(true);
    setPasswordMsg(null);
    try {
      const session = await api.changePassword({
        current_password: currentPassword,
        new_password: newPassword,
        password_confirm: confirmPassword,
      });
      updateSession(session);
      setCurrentPassword("");
      setNewPassword("");
      setConfirmPassword("");
      setPasswordMsg({ type: "ok", text: "Password updated. You are still signed in on this device." });
    } catch (err) {
      setPasswordMsg({ type: "err", text: err instanceof Error ? err.message : "Failed to change password" });
    } finally {
      setChangingPassword(false);
    }
  };

  const toggleLocation = async (location: LocationRecord) => {
    setBusyId(location.id);
    setTrackingError(null);
    try {
      const updated = await api.updateLocation(location.id, { is_active: !location.is_active });
      setLocations((current) => current.map((entry) => (entry.id === updated.id ? updated : entry)));
    } catch (err) {
      setTrackingError(err instanceof Error ? err.message : "Failed to update location");
    } finally {
      setBusyId(null);
    }
  };

  const toggleBudget = async (budget: BudgetRecord) => {
    setBusyId(budget.id);
    setTrackingError(null);
    try {
      const updated = await api.updateBudget(budget.id, { is_active: !(budget.is_active ?? true) });
      setBudgets((current) => current.map((entry) => (entry.id === updated.id ? updated : entry)));
    } catch (err) {
      setTrackingError(err instanceof Error ? err.message : "Failed to update budget");
    } finally {
      setBusyId(null);
    }
  };

  const createToken = async (event: FormEvent) => {
    event.preventDefault();
    if (!tokenLabel.trim()) return;
    setCreatingToken(true);
    setTokensError(null);
    try {
      const issued = await api.createApiToken(tokenLabel.trim());
      setIssuedToken(issued);
      setTokens((current) => [issued, ...current]);
      setTokenLabel("");
    } catch (err) {
      setTokensError(err instanceof Error ? err.message : "Failed to create API key");
    } finally {
      setCreatingToken(false);
    }
  };

  const revokeToken = async (token: ApiTokenRecord) => {
    if (!window.confirm(`Revoke API key "${token.label}"? Requests using it will stop working immediately.`)) return;
    setTokensError(null);
    try {
      await api.revokeApiToken(token.id);
      setTokens((current) => current.filter((entry) => entry.id !== token.id));
    } catch (err) {
      setTokensError(err instanceof Error ? err.message : "Failed to revoke API key");
    }
  };

  const copyToken = async () => {
    if (!issuedToken) return;
    try {
      await navigator.clipboard.writeText(issuedToken.token);
    } catch {
      // clipboard unavailable; the key is visible to copy manually
    }
  };

  const toggleTheme = (option: ThemePreference) => () => setTheme(option);

  return (
    <div className="mx-auto max-w-3xl space-y-8">
      <div>
        <h1 className="text-xl font-semibold text-slate-900 dark:text-slate-100">Settings</h1>
        <p className="text-sm text-slate-500 dark:text-slate-400">
          Your profile, preferences and account security.
        </p>
      </div>

      {/* Profile */}
      <Card>
        <SectionTitle title="Profile" hint="Your account identity and how you appear across the app." />
        <form className="space-y-4" onSubmit={saveProfile}>
          <Field label="Email" htmlFor="profile_email">
            <Input id="profile_email" type="email" value={user?.email ?? ""} readOnly disabled />
          </Field>
          <Field label="Username" htmlFor="profile_username" hint="Shown in reports and exports.">
            <Input
              id="profile_username"
              value={username}
              onChange={(event) => setUsername(event.target.value)}
            />
          </Field>
          <div className="flex items-center justify-end gap-3">
            {profileMsg ? <SuccessBanner message={profileMsg.type === "ok" ? profileMsg.text : null} /> : null}
            {profileMsg?.type === "err" ? <ErrorBanner message={profileMsg.text} /> : null}
            <Button type="submit" loading={savingProfile}>
              Save profile
            </Button>
          </div>
        </form>
      </Card>

      {/* Tracking: which locations & budgets count toward tracked balances */}
      <Card>
        <div id="tracking" className="scroll-mt-24">
          <SectionTitle
            title="Tracking"
            hint="Included locations and budgets count toward your tracked balance; excluded ones move off-books. Old movements are never changed."
          />
        </div>
        {trackingError ? <ErrorBanner message={trackingError} /> : null}
        {loadingNodes ? (
          <div className="flex justify-center py-10 text-slate-400">
            <Spinner className="h-5 w-5" />
          </div>
        ) : (
          <div className="space-y-6">
            <div>
              <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                Locations
              </h3>
              {locations.length === 0 ? (
                <p className="text-sm text-slate-400">No locations yet.</p>
              ) : (
                <ul className="divide-y divide-slate-100 dark:divide-slate-800">
                  {locations.map((location) => (
                    <li key={location.id} className="flex items-center justify-between gap-3 py-2.5">
                      <div className="flex min-w-0 items-center gap-2">
                        <span className="truncate font-medium text-slate-800 dark:text-slate-200">
                          {location.name}
                        </span>
                        <span
                          className={cn(
                            "rounded-full px-2 py-0.5 text-xs font-medium capitalize",
                            locationTypeStyles[location.type],
                          )}
                        >
                          {location.type}
                        </span>
                      </div>
                      <div className="flex shrink-0 items-center gap-2">
                        <span
                          className={cn(
                            "text-xs",
                            location.is_active
                              ? "text-slate-400 dark:text-slate-500"
                              : "font-medium text-amber-600 dark:text-amber-400",
                          )}
                        >
                          {location.is_active ? "Included" : "Excluded"}
                        </span>
                        <Switch
                          active={location.is_active}
                          label={`${location.is_active ? "Exclude" : "Include"} ${location.name}`}
                          onClick={() => {
                            if (!busyId) void toggleLocation(location);
                          }}
                        />
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </div>

            <div>
              <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                Budgets
              </h3>
              {budgets.length === 0 ? (
                <p className="text-sm text-slate-400">No budgets yet.</p>
              ) : (
                <ul className="divide-y divide-slate-100 dark:divide-slate-800">
                  {budgets.map((budget) => {
                    const parentName = budget.parent
                      ? budgets.find((entry) => entry.id === budget.parent)?.name
                      : null;
                    return (
                      <li key={budget.id} className="flex items-center justify-between gap-3 py-2.5">
                        <div className="min-w-0">
                          <p className="truncate font-medium text-slate-800 dark:text-slate-200">
                            {budget.name}
                          </p>
                          {parentName ? (
                            <p className="text-xs text-slate-400 dark:text-slate-500">under {parentName}</p>
                          ) : null}
                        </div>
                        <div className="flex shrink-0 items-center gap-2">
                          <span
                            className={cn(
                              "text-xs",
                              budget.is_active !== false
                                ? "text-slate-400 dark:text-slate-500"
                                : "font-medium text-amber-600 dark:text-amber-400",
                            )}
                          >
                            {budget.is_active !== false ? "Included" : "Excluded"}
                          </span>
                          <Switch
                            active={budget.is_active !== false}
                            label={`${budget.is_active !== false ? "Exclude" : "Include"} ${budget.name}`}
                            onClick={() => {
                              if (!busyId) void toggleBudget(budget);
                            }}
                          />
                        </div>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          </div>
        )}
      </Card>

      {/* Security: change password */}
      <Card>
        <SectionTitle title="Password" hint="Use a strong password you don't reuse elsewhere." />
        <form className="space-y-4" onSubmit={changePassword}>
          <Field label="Current password" htmlFor="pw_current">
            <Input
              id="pw_current"
              type="password"
              autoComplete="current-password"
              required
              value={currentPassword}
              onChange={(event) => setCurrentPassword(event.target.value)}
            />
          </Field>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Field label="New password" htmlFor="pw_new">
              <Input
                id="pw_new"
                type="password"
                autoComplete="new-password"
                required
                minLength={8}
                value={newPassword}
                onChange={(event) => setNewPassword(event.target.value)}
              />
            </Field>
            <Field label="Confirm new password" htmlFor="pw_confirm">
              <Input
                id="pw_confirm"
                type="password"
                autoComplete="new-password"
                required
                minLength={8}
                value={confirmPassword}
                onChange={(event) => setConfirmPassword(event.target.value)}
              />
            </Field>
          </div>
          {passwordMsg?.type === "err" ? <ErrorBanner message={passwordMsg.text} /> : null}
          {passwordMsg?.type === "ok" ? <SuccessBanner message={passwordMsg.text} /> : null}
          <div className="flex justify-end">
            <Button type="submit" loading={changingPassword}>
              Change password
            </Button>
          </div>
        </form>
      </Card>

      {/* Appearance */}
      <Card>
        <SectionTitle title="Appearance" hint="Choose how Ledger looks. System follows your device setting." />
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          {(["light", "dark", "system"] as const).map((option) => (
            <button
              key={option}
              type="button"
              onClick={toggleTheme(option)}
              className={cn(
                "rounded-lg border p-4 text-left transition",
                theme === option
                  ? "border-indigo-500 bg-indigo-50 ring-1 ring-indigo-500 dark:bg-indigo-500/10"
                  : "border-slate-200 bg-white hover:border-slate-300 dark:border-slate-700 dark:bg-slate-800 dark:hover:border-slate-600",
              )}
            >
              <p
                className={cn(
                  "text-sm font-medium",
                  theme === option
                    ? "text-indigo-700 dark:text-indigo-300"
                    : "text-slate-800 dark:text-slate-200",
                )}
              >
                {THEME_LABELS[option]}
              </p>
              <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                {option === "light" ? "Bright surfaces" : option === "dark" ? "Low-light surfaces" : "Match your OS"}
              </p>
            </button>
          ))}
        </div>
      </Card>

      {/* API keys */}
      <Card>
        <SectionTitle
          title="API keys"
          hint="Personal access tokens let scripts and tools read and write your ledger over the API. Store them somewhere safe."
        />
        {tokensError ? <ErrorBanner message={tokensError} /> : null}

        {issuedToken ? (
          <div className="mb-4 rounded-lg border border-emerald-200 bg-emerald-50 p-3 dark:border-emerald-500/30 dark:bg-emerald-500/10">
            <p className="text-sm font-medium text-emerald-800 dark:text-emerald-300">
              Your new API key — shown once.
            </p>
            <div className="mt-2 flex items-center gap-2">
              <code className="min-w-0 flex-1 truncate rounded bg-white px-2 py-1.5 text-xs text-slate-800 ring-1 ring-inset ring-emerald-200 dark:bg-slate-900 dark:text-slate-100 dark:ring-emerald-500/30">
                {issuedToken.token}
              </code>
              <Button variant="secondary" size="sm" onClick={() => void copyToken()}>
                Copy
              </Button>
            </div>
            <p className="mt-2 text-xs text-emerald-700 dark:text-emerald-400">
              You won&apos;t be able to see it again. If you lose it, revoke it and create a new one.
            </p>
            <button
              onClick={() => setIssuedToken(null)}
              className="mt-1 text-xs font-medium text-emerald-700 underline dark:text-emerald-400"
            >
              Done
            </button>
          </div>
        ) : null}

        <form onSubmit={createToken} className="mb-4 flex flex-wrap items-end gap-3">
          <div className="min-w-[12rem] flex-1">
            <Label htmlFor="token_label">Label</Label>
            <Input
              id="token_label"
              placeholder="e.g. Sync script"
              value={tokenLabel}
              onChange={(event) => setTokenLabel(event.target.value)}
            />
          </div>
          <Button type="submit" loading={creatingToken} disabled={!tokenLabel.trim()}>
            Create API key
          </Button>
        </form>

        {loadingTokens ? (
          <div className="flex justify-center py-6 text-slate-400">
            <Spinner className="h-5 w-5" />
          </div>
        ) : tokens.length === 0 ? (
          <p className="text-sm text-slate-400">No API keys yet.</p>
        ) : (
          <ul className="divide-y divide-slate-100 dark:divide-slate-800">
            {tokens.map((token) => (
              <li key={token.id} className="flex items-center justify-between gap-3 py-2.5">
                <div className="min-w-0">
                  <p className="truncate font-medium text-slate-800 dark:text-slate-200">{token.label}</p>
                  <p className="text-xs text-slate-400 dark:text-slate-500">
                    Created {formatDate(token.created)} · last used {formatDate(token.last_used_at)}
                  </p>
                </div>
                <button
                  className="shrink-0 text-xs font-medium text-slate-400 transition hover:text-red-600 dark:text-slate-500 dark:hover:text-red-400"
                  onClick={() => void revokeToken(token)}
                >
                  Revoke
                </button>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}
