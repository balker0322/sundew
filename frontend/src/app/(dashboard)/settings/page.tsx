"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import Link from "next/link";
import { Button, Spinner } from "@/components/ui/button";
import { Card, Checkbox, ErrorBanner, Field, Input, Label, Select, SuccessBanner } from "@/components/ui/field";
import { useAuth } from "@/hooks/useAuth";
import { useTheme } from "@/components/theme-provider";
import { api, getStoredToken } from "@/lib/api";
import type {
  ApiTokenIssued,
  ApiTokenRecord,
  BackupPreview,
  BudgetRecord,
  CommodityRecord,
  ImportProgress,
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
  system: "bg-amber-50 text-amber-700 dark:bg-amber-500/10 dark:text-amber-300",
};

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

  const [commodities, setCommodities] = useState<CommodityRecord[]>([]);
  const [baseCurrency, setBaseCurrency] = useState(user?.base_currency ?? "USD");
  const [savingCurrency, setSavingCurrency] = useState(false);
  const [currencyMsg, setCurrencyMsg] = useState<{ type: "ok" | "err"; text: string } | null>(null);

  const [coingeckoKey, setCoingeckoKey] = useState("");
  const [savingFeed, setSavingFeed] = useState(false);
  const [feedMsg, setFeedMsg] = useState<{ type: "ok" | "err"; text: string } | null>(null);
  const [testingFeed, setTestingFeed] = useState(false);
  const [feedTestMsg, setFeedTestMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const [reconcileLocation, setReconcileLocation] = useState(user?.reconcile_location ?? "");
  const [reconcileBudget, setReconcileBudget] = useState(user?.reconcile_budget ?? "");
  const [reconcileDate, setReconcileDate] = useState((user?.reconcile_date ?? "").slice(0, 10));
  const [savingReconcile, setSavingReconcile] = useState(false);
  const [reconcileMsg, setReconcileMsg] = useState<{ type: "ok" | "err"; text: string } | null>(null);
  const [reconcileError, setReconcileError] = useState<string | null>(null);

  const [adjustLocation, setAdjustLocation] = useState("");
  const [adjustCommodity, setAdjustCommodity] = useState(user?.base_currency ?? "USD");
  const [adjustTarget, setAdjustTarget] = useState("");
  const [adjusting, setAdjusting] = useState(false);
  const [adjustMsg, setAdjustMsg] = useState<{ type: "ok" | "err"; text: string } | null>(null);

  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [changingPassword, setChangingPassword] = useState(false);
  const [passwordMsg, setPasswordMsg] = useState<{ type: "ok" | "err"; text: string } | null>(null);

  const [exportingBackup, setExportingBackup] = useState(false);
  const [backupFile, setBackupFile] = useState<File | null>(null);
  const [backupPreview, setBackupPreview] = useState<BackupPreview | null>(null);
  const [restoringBackup, setRestoringBackup] = useState(false);
  const [backupProgress, setBackupProgress] = useState<ImportProgress | null>(null);
  const [backupMsg, setBackupMsg] = useState<{ type: "ok" | "err"; text: string } | null>(null);

  const [tokens, setTokens] = useState<ApiTokenRecord[]>([]);
  const [loadingTokens, setLoadingTokens] = useState(true);
  const [tokenLabel, setTokenLabel] = useState("");
  const [creatingToken, setCreatingToken] = useState(false);
  const [issuedToken, setIssuedToken] = useState<ApiTokenIssued | null>(null);
  const [tokensError, setTokensError] = useState<string | null>(null);

  const loadNodes = useCallback(async () => {
    setLoadingNodes(true);
    try {
      const list = await api.listLocations();
      setLocations(list);
      setAdjustLocation((current) => current || list.find((location) => location.type === "internal")?.id || "");
    } catch (err) {
      setTrackingError(err instanceof Error ? err.message : "Failed to load locations");
    } finally {
      setLoadingNodes(false);
    }
  }, []);

  const loadBudgets = useCallback(async () => {
    try {
      setBudgets(await api.listBudgets());
    } catch (err) {
      setReconcileError(err instanceof Error ? err.message : "Failed to load budgets");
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

  const loadCommodities = useCallback(async () => {
    try {
      setCommodities(await api.listCommodities());
    } catch (err) {
      setCurrencyMsg({
        type: "err",
        text: err instanceof Error ? err.message : "Failed to load commodities",
      });
    }
  }, []);

  useEffect(() => {
    void loadNodes();
    void loadBudgets();
    void loadTokens();
    void loadCommodities();
  }, [loadNodes, loadBudgets, loadTokens, loadCommodities]);

  useEffect(() => {
    setUsername(user?.username ?? "");
    setBaseCurrency(user?.base_currency ?? "USD");
    setReconcileLocation(user?.reconcile_location ?? "");
    setReconcileBudget(user?.reconcile_budget ?? "");
    setReconcileDate((user?.reconcile_date ?? "").slice(0, 10));
    setAdjustCommodity(user?.base_currency ?? "USD");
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

  const saveBaseCurrency = async (event: FormEvent) => {
    event.preventDefault();
    setSavingCurrency(true);
    setCurrencyMsg(null);
    try {
      const updated = await api.updateProfile({ base_currency: baseCurrency });
      updateSession({ token: getStoredToken() ?? "", user: updated });
      setCurrencyMsg({ type: "ok", text: "Base currency saved." });
    } catch (err) {
      setCurrencyMsg({ type: "err", text: err instanceof Error ? err.message : "Failed to save base currency" });
    } finally {
      setSavingCurrency(false);
    }
  };

  const saveFeedKey = async (event: FormEvent) => {
    event.preventDefault();
    setSavingFeed(true);
    setFeedMsg(null);
    const key = coingeckoKey.trim();
    try {
      const updated = await api.updateProfile({ coingecko_api_key: key });
      updateSession({ token: getStoredToken() ?? "", user: updated });
      setCoingeckoKey("");
      setFeedMsg({ type: "ok", text: key ? "CoinGecko API key saved." : "CoinGecko API key removed." });
    } catch (err) {
      setFeedMsg({ type: "err", text: err instanceof Error ? err.message : "Failed to save the API key" });
    } finally {
      setSavingFeed(false);
    }
  };

  const testFeed = async () => {
    setTestingFeed(true);
    setFeedTestMsg(null);
    try {
      const result = await api.testCoinGeckoConnection(coingeckoKey.trim() || null);
      setFeedTestMsg({ ok: result.ok, text: result.detail });
    } catch (err) {
      setFeedTestMsg({
        ok: false,
        text: err instanceof Error ? err.message : "Failed to test the connection",
      });
    } finally {
      setTestingFeed(false);
    }
  };

  const saveReconcile = async (event: FormEvent) => {
    event.preventDefault();
    setSavingReconcile(true);
    setReconcileMsg(null);
    try {
      const updated = await api.updateProfile({
        reconcile_location: reconcileLocation || "",
        reconcile_budget: reconcileBudget || "",
        reconcile_date: reconcileDate || "",
      });
      updateSession({ token: getStoredToken() ?? "", user: updated });
      setReconcileMsg({ type: "ok", text: "Reconciliation settings saved." });
    } catch (err) {
      setReconcileMsg({ type: "err", text: err instanceof Error ? err.message : "Failed to save settings" });
    } finally {
      setSavingReconcile(false);
    }
  };

  const runAdjust = async (event: FormEvent) => {
    event.preventDefault();
    if (!adjustLocation) {
      setAdjustMsg({ type: "err", text: "Choose a location to reconcile." });
      return;
    }
    setAdjusting(true);
    setAdjustMsg(null);
    try {
      const result = await api.adjustSlot({
        location: adjustLocation,
        commodity: adjustCommodity || null,
        target_amount: adjustTarget.trim(),
      });
      setAdjustMsg({
        type: "ok",
        text: result.adjusted
          ? `Reconciled ${result.previous} → ${result.target}.`
          : `Already at ${result.target}.`,
      });
    } catch (err) {
      setAdjustMsg({ type: "err", text: err instanceof Error ? err.message : "Failed to adjust" });
    } finally {
      setAdjusting(false);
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

  const changeLocationType = async (location: LocationRecord, type: LocationType) => {
    if (type === location.type) return;
    setBusyId(location.id);
    setTrackingError(null);
    try {
      const updated = await api.updateLocation(location.id, { type });
      setLocations((current) => current.map((entry) => (entry.id === updated.id ? updated : entry)));
    } catch (err) {
      setTrackingError(err instanceof Error ? err.message : "Failed to update location type");
    } finally {
      setBusyId(null);
    }
  };

  const changeLocationLiquidity = async (location: LocationRecord, liquid: boolean) => {
    if (liquid === location.liquid) return;
    setBusyId(location.id);
    setTrackingError(null);
    try {
      const updated = await api.updateLocation(location.id, { liquid });
      setLocations((current) => current.map((entry) => (entry.id === updated.id ? updated : entry)));
    } catch (err) {
      setTrackingError(err instanceof Error ? err.message : "Failed to update location");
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

  const downloadBackup = async () => {
    setExportingBackup(true);
    setBackupMsg(null);
    try {
      const blob = await api.exportBackup();
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = `finance_backup_${new Date().toISOString().slice(0, 10)}.json.gz`;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      URL.revokeObjectURL(url);
    } catch (err) {
      setBackupMsg({ type: "err", text: err instanceof Error ? err.message : "Failed to export backup" });
    } finally {
      setExportingBackup(false);
    }
  };

  const chooseBackupFile = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const selected = event.target.files?.[0] ?? null;
    event.target.value = "";
    setBackupMsg(null);
    setBackupFile(null);
    setBackupPreview(null);
    if (!selected) return;
    try {
      setBackupPreview(await api.previewBackupRestore(selected));
      setBackupFile(selected);
    } catch (err) {
      setBackupMsg({ type: "err", text: err instanceof Error ? err.message : "Failed to read the backup" });
    }
  };

  const runRestore = async () => {
    if (!backupFile || !backupPreview) return;
    if (
      !window.confirm(
        "Restoring replaces everything in your account with this backup. This cannot be undone. Continue?",
      )
    ) {
      return;
    }
    setRestoringBackup(true);
    setBackupMsg(null);
    setBackupProgress({ done: 0, total: 0 });
    try {
      const result = await api.restoreBackupStream(backupFile, setBackupProgress);
      const parts = [`Restored ${result.created_entries.toLocaleString()} entr${result.created_entries === 1 ? "y" : "ies"}`];
      if (result.created_locations > 0) parts.push(`${result.created_locations} locations`);
      if (result.created_budgets > 0) parts.push(`${result.created_budgets} budgets`);
      if (result.created_prices > 0) parts.push(`${result.created_prices} prices`);
      if (result.failed.length > 0) parts.push(`${result.failed.length} failed`);
      setBackupMsg({ type: result.failed.length > 0 ? "err" : "ok", text: `${parts.join(" · ")}.` });
      setBackupFile(null);
      setBackupPreview(null);
      try {
        updateSession(await api.me());
        await Promise.all([loadNodes(), loadBudgets(), loadCommodities()]);
      } catch {
        // Restore already succeeded; a stale profile view only needs a reload.
      }
    } catch (err) {
      setBackupMsg({ type: "err", text: err instanceof Error ? err.message : "Failed to restore backup" });
    } finally {
      setRestoringBackup(false);
      setBackupProgress(null);
    }
  };

  const toggleTheme = (option: ThemePreference) => () => setTheme(option);

  const backupPercent =
    backupProgress && backupProgress.total > 0
      ? Math.min(100, Math.round((backupProgress.done / backupProgress.total) * 100))
      : 0;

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

      {/* Base currency */}
      <Card>
        <SectionTitle
          title="Base currency"
          hint="Your reporting currency. Holdings in other commodities stay in their own unit and are valued in this one once prices are available."
        />
        <form className="space-y-4" onSubmit={saveBaseCurrency}>
          <Field label="Base currency" htmlFor="base_currency">
            <Select
              id="base_currency"
              value={baseCurrency}
              onChange={(event) => setBaseCurrency(event.target.value)}
            >
              {commodities.map((commodity) => (
                <option key={commodity.id} value={commodity.symbol}>
                  {commodity.symbol} — {commodity.name}
                </option>
              ))}
            </Select>
          </Field>
          <div className="flex items-center justify-end gap-3">
            {currencyMsg ? (
              <SuccessBanner message={currencyMsg.type === "ok" ? currencyMsg.text : null} />
            ) : null}
            {currencyMsg?.type === "err" ? <ErrorBanner message={currencyMsg.text} /> : null}
            <Button type="submit" loading={savingCurrency} disabled={commodities.length === 0}>
              Save
            </Button>
          </div>
        </form>
        <p className="mt-4 text-xs text-slate-400 dark:text-slate-500">
          Your base currency is one of your{" "}
          <Link href="/settings/commodities" className="font-medium text-indigo-600 hover:underline dark:text-indigo-400">
            commodities
          </Link>
          . Add or remove the commodities this account uses there.
        </p>
      </Card>

      {/* Price feeds: optional per-user API keys for live feeds */}
      <Card>
        <SectionTitle
          title="Price feeds"
          hint="Live prices come from public feeds. CoinGecko's no-key access shares a small request pool, so a free Demo API key raises your own limit."
        />
        <form className="space-y-4" onSubmit={saveFeedKey}>
          <Field
            label="CoinGecko API key"
            htmlFor="coingecko_api_key"
            hint="Optional. A free Demo key is sent as x-cg-demo-api-key. Leave blank and save to remove the stored key."
          >
            <Input
              id="coingecko_api_key"
              type="password"
              autoComplete="off"
              placeholder={user?.coingecko_api_key_set ? "•••••••• (saved)" : "CG-…"}
              value={coingeckoKey}
              onChange={(event) => {
                setCoingeckoKey(event.target.value);
                setFeedTestMsg(null);
              }}
            />
          </Field>
          <div className="flex items-center justify-between gap-3">
            <p className="text-xs text-slate-400 dark:text-slate-500">
              {user?.coingecko_api_key_set
                ? "A key is currently saved."
                : "No key saved — using the shared keyless pool."}
            </p>
            <div className="flex items-center gap-3">
              {feedMsg ? <SuccessBanner message={feedMsg.type === "ok" ? feedMsg.text : null} /> : null}
              {feedMsg?.type === "err" ? <ErrorBanner message={feedMsg.text} /> : null}
              <Button
                type="button"
                variant="secondary"
                loading={testingFeed}
                onClick={() => void testFeed()}
              >
                Test connection
              </Button>
              <Button type="submit" loading={savingFeed}>
                Save
              </Button>
            </div>
          </div>
          {feedTestMsg ? (
            feedTestMsg.ok ? (
              <SuccessBanner message={feedTestMsg.text} />
            ) : (
              <ErrorBanner message={feedTestMsg.text} />
            )
          ) : null}
        </form>
      </Card>

      {/* Tracking: which locations count toward tracked balances */}
      <Card>
        <div id="tracking" className="scroll-mt-24">
          <SectionTitle
            title="Tracking"
            hint="Internal locations count toward your net worth and balances; mark one illiquid (a lock-up, a loan, a credit card) to keep it out of available cash. Income and expense nodes feed the income/expense charts. System locations stay off-books. Budgets are always included."
          />
        </div>
        {trackingError ? <ErrorBanner message={trackingError} /> : null}
        {loadingNodes ? (
          <div className="flex justify-center py-10 text-slate-400">
            <Spinner className="h-5 w-5" />
          </div>
        ) : (
          <div>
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
                          "hidden rounded-full px-2 py-0.5 text-xs font-medium capitalize sm:inline-block",
                          locationTypeStyles[location.type],
                        )}
                      >
                        {location.type}
                      </span>
                      {location.type === "internal" && !location.liquid ? (
                        <span className="hidden rounded-full bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-500 dark:bg-slate-800 dark:text-slate-400 sm:inline-block">
                          illiquid
                        </span>
                      ) : null}
                    </div>
                    <div className="flex shrink-0 items-center gap-3">
                      {location.type === "internal" ? (
                        <label className="flex items-center gap-1.5 text-xs font-medium text-slate-500 dark:text-slate-400">
                          <Checkbox
                            checked={location.liquid}
                            aria-label={`Available cash for ${location.name}`}
                            disabled={busyId !== null}
                            onChange={(event) => void changeLocationLiquidity(location, event.target.checked)}
                          />
                          available
                        </label>
                      ) : null}
                      <select
                        value={location.type}
                        aria-label={`Type for ${location.name}`}
                        onChange={(event) => void changeLocationType(location, event.target.value as LocationType)}
                        disabled={busyId !== null}
                        className="shrink-0 rounded-md border border-slate-200 bg-white px-2 py-1 text-xs font-medium capitalize text-slate-700 focus:border-indigo-500 focus:outline-none focus:ring-1 focus:ring-indigo-500 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                      >
                        <option value="internal">internal</option>
                        <option value="income">income</option>
                        <option value="expense">expense</option>
                        <option value="system">system</option>
                      </select>
                    </div>
                  </li>
                ))}
              </ul>
            )}
            <p className="mt-4 text-xs text-slate-400 dark:text-slate-500">
              Marking a location as system moves its money off your tracked books — movements
              into and out of it are never shown as income or expenses. Illiquid internal accounts
              stay in your net worth but are left out of available cash.
            </p>
          </div>
        )}
      </Card>

      {/* Reconciliation: force-adjust a commodity slot */}
      <Card>
        <SectionTitle
          title="Reconciliation"
          hint="Force a location's total balance for one commodity to a known truth. The difference is booked on the reconciler budget through a system reconciler, so it never counts as income or expense."
        />
        {reconcileError ? <ErrorBanner message={reconcileError} /> : null}
        <form className="space-y-4" onSubmit={saveReconcile}>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Field label="Reconciler location" htmlFor="reconcile_location" hint="Must be a system location.">
              <Select
                id="reconcile_location"
                value={reconcileLocation}
                onChange={(event) => setReconcileLocation(event.target.value)}
              >
                <option value="">Select a location…</option>
                {locations
                  .filter((location) => location.type === "system")
                  .map((location) => (
                    <option key={location.id} value={location.id}>
                      {location.name}
                    </option>
                  ))}
              </Select>
            </Field>
            <Field label="Reconciler budget" htmlFor="reconcile_budget">
              <Select
                id="reconcile_budget"
                value={reconcileBudget}
                onChange={(event) => setReconcileBudget(event.target.value)}
              >
                <option value="">Select a budget…</option>
                {budgets.map((budget) => (
                  <option key={budget.id} value={budget.id}>
                    {budget.name}
                  </option>
                ))}
              </Select>
            </Field>
          </div>
          <Field label="Reconcile date" htmlFor="reconcile_date" hint="Adjustments are logged on this date.">
            <Input
              id="reconcile_date"
              type="date"
              value={reconcileDate}
              onChange={(event) => setReconcileDate(event.target.value)}
            />
          </Field>
          <div className="flex items-center justify-end gap-3">
            {reconcileMsg ? (
              <SuccessBanner message={reconcileMsg.type === "ok" ? reconcileMsg.text : null} />
            ) : null}
            {reconcileMsg?.type === "err" ? <ErrorBanner message={reconcileMsg.text} /> : null}
            <Button type="submit" loading={savingReconcile}>
              Save settings
            </Button>
          </div>
        </form>

        <hr className="my-6 border-slate-100 dark:border-slate-800" />

        <form className="space-y-4" onSubmit={runAdjust}>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <Field label="Location" htmlFor="adjust_location">
              <Select
                id="adjust_location"
                value={adjustLocation}
                onChange={(event) => setAdjustLocation(event.target.value)}
              >
                <option value="">Select a location…</option>
                {locations
                  .filter((location) => location.type === "internal")
                  .map((location) => (
                    <option key={location.id} value={location.id}>
                      {location.name}
                    </option>
                  ))}
              </Select>
            </Field>
            <Field label="Commodity" htmlFor="adjust_commodity">
              <Select
                id="adjust_commodity"
                value={adjustCommodity}
                onChange={(event) => setAdjustCommodity(event.target.value)}
              >
                {commodities.length === 0 ? (
                  <option value={adjustCommodity}>{adjustCommodity}</option>
                ) : null}
                {commodities.map((commodity) => (
                  <option key={commodity.id} value={commodity.symbol}>
                    {commodity.symbol} — {commodity.name}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Target amount" htmlFor="adjust_target">
              <Input
                id="adjust_target"
                type="number"
                step="any"
                inputMode="decimal"
                placeholder="0"
                value={adjustTarget}
                onChange={(event) => setAdjustTarget(event.target.value)}
              />
            </Field>
          </div>
          <div className="flex items-center justify-end gap-3">
            {adjustMsg ? <SuccessBanner message={adjustMsg.type === "ok" ? adjustMsg.text : null} /> : null}
            {adjustMsg?.type === "err" ? <ErrorBanner message={adjustMsg.text} /> : null}
            <Button type="submit" loading={adjusting} disabled={!adjustTarget.trim()}>
              Adjust slot
            </Button>
          </div>
        </form>
      </Card>

      {/* Backup: export / restore the whole account */}
      <Card>
        <SectionTitle
          title="Backup"
          hint="Download a portable copy of your whole account — settings, locations, budgets, entries and prices — as a single .json.gz file. Restoring replaces everything currently in your account with the file's contents."
        />
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-sm text-slate-500 dark:text-slate-400">
              Export the full account to one file you can keep anywhere.
            </p>
            <Button type="button" variant="secondary" loading={exportingBackup} onClick={() => void downloadBackup()}>
              Download backup
            </Button>
          </div>

          <hr className="border-slate-100 dark:border-slate-800" />

          <div className="space-y-3">
            <div>
              <Label htmlFor="restore_file">Restore from a backup</Label>
              <input
                id="restore_file"
                type="file"
                accept=".gz,application/gzip"
                disabled={restoringBackup}
                onChange={(event) => void chooseBackupFile(event)}
                className="mt-1 block w-full text-sm text-slate-600 file:mr-3 file:rounded-md file:border-0 file:bg-slate-100 file:px-3 file:py-1.5 file:text-sm file:font-medium file:text-slate-700 hover:file:bg-slate-200 dark:text-slate-300 dark:file:bg-slate-800 dark:file:text-slate-200"
              />
              <p className="mt-1 text-xs text-slate-400 dark:text-slate-500">
                A finance-manager backup (.json.gz). Restoring replaces your current data and cannot be undone.
              </p>
            </div>

            {backupPreview ? (
              <div className="rounded-lg border border-slate-200 dark:border-slate-700 p-3 text-sm">
                <p className="font-medium text-slate-700 dark:text-slate-200">
                  This backup holds {backupPreview.backup.entries.toLocaleString()} entries,{" "}
                  {backupPreview.backup.locations} locations, {backupPreview.backup.budgets} budgets and{" "}
                  {backupPreview.backup.prices} prices.
                </p>
                <p className="mt-1 text-slate-500 dark:text-slate-400">
                  Restoring replaces your current {backupPreview.current.entries.toLocaleString()} entries,{" "}
                  {backupPreview.current.locations} locations and {backupPreview.current.budgets} budgets.
                  {backupPreview.base_currency ? ` Base currency: ${backupPreview.base_currency}.` : ""}
                </p>
                {backupPreview.missing_commodities.length > 0 ? (
                  <p className="mt-1 text-red-600 dark:text-red-400">
                    Missing commodities: {backupPreview.missing_commodities.join(", ")}. Restore will be refused.
                  </p>
                ) : null}
              </div>
            ) : null}

            {restoringBackup && backupProgress ? (
              <div className="space-y-1.5" aria-live="polite">
                <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
                  <span>Restoring backup…</span>
                  <span className="tabular-nums">
                    {backupProgress.done.toLocaleString()} / {backupProgress.total.toLocaleString()}
                    {backupProgress.total > 0 ? ` (${backupPercent}%)` : ""}
                  </span>
                </div>
                <div className="h-2 w-full overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
                  <div
                    className="h-full rounded-full bg-indigo-600 transition-all duration-200"
                    style={{ width: backupProgress.total > 0 ? `${Math.max(backupPercent, 2)}%` : "30%" }}
                  />
                </div>
              </div>
            ) : null}

            <div className="flex items-center justify-end gap-3">
              {backupMsg ? (
                <SuccessBanner message={backupMsg.type === "ok" ? backupMsg.text : null} />
              ) : null}
              {backupMsg?.type === "err" ? <ErrorBanner message={backupMsg.text} /> : null}
              <Button
                type="button"
                variant="danger"
                loading={restoringBackup}
                disabled={
                  !backupFile || !backupPreview || backupPreview.missing_commodities.length > 0
                }
                onClick={() => void runRestore()}
              >
                Restore backup
              </Button>
            </div>
          </div>
        </div>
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
