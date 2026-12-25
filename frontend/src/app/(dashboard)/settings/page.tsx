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
  McpEndpointRecord,
} from "@/lib/types";
import { THEME_LABELS, type ThemePreference } from "@/lib/theme";
import { cn } from "@/lib/utils";

function SectionTitle({ title, hint }: { title: string; hint?: string }): JSX.Element {
  return (
    <div className="mb-5">
      <h2 className="font-display text-2xl font-semibold tracking-[-0.02em] text-ink">{title}</h2>
      {hint ? <p className="mt-1 text-sm leading-relaxed text-ink-muted">{hint}</p> : null}
    </div>
  );
}

const locationTypeStyles: Record<LocationType, string> = {
  internal: "bg-surface-2 text-ink-soft",
  income: "bg-up-soft text-up",
  expense: "bg-down-soft text-down",
  system: "bg-dew-soft text-dew-deep",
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

  const [mcpEndpoints, setMcpEndpoints] = useState<McpEndpointRecord[]>([]);
  const [loadingMcp, setLoadingMcp] = useState(true);
  const [mcpLabel, setMcpLabel] = useState("");
  const [mcpAllowWrite, setMcpAllowWrite] = useState(false);
  const [creatingMcp, setCreatingMcp] = useState(false);
  const [mcpBusyId, setMcpBusyId] = useState<string | null>(null);
  const [mcpError, setMcpError] = useState<string | null>(null);
  const [mcpMsg, setMcpMsg] = useState<{ type: "ok" | "err"; text: string } | null>(null);
  const [copiedMcpId, setCopiedMcpId] = useState<string | null>(null);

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

  const loadMcp = useCallback(async () => {
    setLoadingMcp(true);
    try {
      setMcpEndpoints(await api.listMcpEndpoints());
    } catch (err) {
      setMcpError(err instanceof Error ? err.message : "Failed to load MCP endpoints");
    } finally {
      setLoadingMcp(false);
    }
  }, []);

  useEffect(() => {
    void loadNodes();
    void loadBudgets();
    void loadTokens();
    void loadCommodities();
    void loadMcp();
  }, [loadNodes, loadBudgets, loadTokens, loadCommodities, loadMcp]);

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

  const createMcp = async (event: FormEvent) => {
    event.preventDefault();
    if (!mcpLabel.trim()) return;
    setCreatingMcp(true);
    setMcpError(null);
    setMcpMsg(null);
    try {
      const created = await api.createMcpEndpoint({
        label: mcpLabel.trim(),
        allow_write: mcpAllowWrite,
      });
      setMcpEndpoints((current) => [created, ...current]);
      setMcpLabel("");
      setMcpAllowWrite(false);
      setMcpMsg({
        type: "ok",
        text: created.allow_write
          ? "MCP endpoint created with write access. Copy its URL into your MCP client."
          : "MCP endpoint created (read-only). Copy its URL into your MCP client.",
      });
    } catch (err) {
      setMcpError(err instanceof Error ? err.message : "Failed to create MCP endpoint");
    } finally {
      setCreatingMcp(false);
    }
  };

  const toggleMcpWrite = async (endpoint: McpEndpointRecord, allowWrite: boolean) => {
    if (allowWrite === endpoint.allow_write) return;
    if (
      allowWrite &&
      !window.confirm(
        `Allow MCP endpoint "${endpoint.label}" to modify your ledger? It will be able to create, update and delete data.`,
      )
    ) {
      return;
    }
    setMcpBusyId(endpoint.id);
    setMcpError(null);
    setMcpMsg(null);
    try {
      const updated = await api.updateMcpEndpoint(endpoint.id, { allow_write: allowWrite });
      setMcpEndpoints((current) =>
        current.map((entry) => (entry.id === updated.id ? updated : entry)),
      );
      setMcpMsg({
        type: "ok",
        text: allowWrite
          ? "Write access enabled for this MCP endpoint."
          : "This MCP endpoint is read-only again.",
      });
    } catch (err) {
      setMcpError(err instanceof Error ? err.message : "Failed to update MCP endpoint");
    } finally {
      setMcpBusyId(null);
    }
  };

  const revokeMcp = async (endpoint: McpEndpointRecord) => {
    if (!window.confirm(`Revoke MCP endpoint "${endpoint.label}"? Its URL will stop working immediately.`)) {
      return;
    }
    setMcpBusyId(endpoint.id);
    setMcpError(null);
    setMcpMsg(null);
    try {
      await api.deleteMcpEndpoint(endpoint.id);
      setMcpEndpoints((current) => current.filter((entry) => entry.id !== endpoint.id));
    } catch (err) {
      setMcpError(err instanceof Error ? err.message : "Failed to revoke MCP endpoint");
    } finally {
      setMcpBusyId(null);
    }
  };

  const copyMcpUrl = async (endpoint: McpEndpointRecord) => {
    try {
      await navigator.clipboard.writeText(endpoint.url);
      setCopiedMcpId(endpoint.id);
    } catch {
      // clipboard unavailable; the URL stays visible to copy manually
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
      anchor.download = `sundew_backup_${new Date().toISOString().slice(0, 10)}.json.gz`;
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
      <header>
        <p className="text-[13px] font-medium text-dew-deep">Tend the ground you stand on</p>
        <h1 className="mt-1 text-3xl font-semibold tracking-[-0.03em] text-ink sm:text-4xl">Settings</h1>
        <p className="mt-2 max-w-2xl text-sm leading-relaxed text-ink-soft">
          Your profile, preferences and account security.
        </p>
      </header>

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
        <p className="mt-4 text-xs text-ink-muted">
          Your base currency is one of your{" "}
          <Link href="/settings/commodities" className="font-medium text-brand hover:underline dark:text-brand">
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
            <p className="text-xs text-ink-muted">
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
          <div className="flex justify-center py-10 text-ink-muted">
            <Spinner className="h-5 w-5" />
          </div>
        ) : (
          <div>
            {locations.length === 0 ? (
              <p className="text-sm text-ink-muted">No locations yet.</p>
            ) : (
              <ul className="divide-y divide-line">
                {locations.map((location) => (
                  <li key={location.id} className="flex items-center justify-between gap-3 py-2.5">
                    <div className="flex min-w-0 items-center gap-2">
                      <span className="truncate font-medium text-ink">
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
                        <span className="hidden rounded-full bg-surface-2 px-2 py-0.5 text-xs font-medium text-ink-muted dark:bg-surface-2 dark:text-ink-muted sm:inline-block">
                          illiquid
                        </span>
                      ) : null}
                    </div>
                    <div className="flex shrink-0 items-center gap-3">
                      {location.type === "internal" ? (
                        <label className="flex items-center gap-1.5 text-xs font-medium text-ink-muted">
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
                        className="shrink-0 rounded-md border border-line bg-surface px-2 py-1 text-xs font-medium capitalize text-ink-soft focus:border-brand focus:outline-none focus:ring-1 focus:ring-brand disabled:opacity-50 dark:border-line dark:bg-surface-2 dark:text-ink"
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
            <p className="mt-4 text-xs text-ink-muted">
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

        <hr className="my-6 border-line" />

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
          hint="Download a portable copy of your whole account — settings, feed API keys, locations, budgets, entries and prices — as a single .json.gz file. Restoring replaces everything currently in your account with the file's contents."
        />
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-sm text-ink-muted">
              Export the full account to one file you can keep anywhere.
            </p>
            <Button type="button" variant="secondary" loading={exportingBackup} onClick={() => void downloadBackup()}>
              Download backup
            </Button>
          </div>

          <hr className="border-line" />

          <div className="space-y-3">
            <div>
              <Label htmlFor="restore_file">Restore from a backup</Label>
              <input
                id="restore_file"
                type="file"
                accept=".gz,application/gzip"
                disabled={restoringBackup}
                onChange={(event) => void chooseBackupFile(event)}
                className="mt-1 block w-full text-sm text-ink-soft file:mr-3 file:rounded-md file:border-0 file:bg-surface-2 file:px-3 file:py-1.5 file:text-sm file:font-medium file:text-ink-soft hover:file:bg-surface-2/80 dark:text-ink-muted"
              />
              <p className="mt-1 text-xs text-ink-muted">
                A Sundew backup (.json.gz). Restoring replaces your current data and cannot be undone.
              </p>
            </div>

            {backupPreview ? (
              <div className="rounded-lg border border-line p-3 text-sm">
                <p className="font-medium text-ink">
                  This backup holds {backupPreview.backup.entries.toLocaleString()} entries,{" "}
                  {backupPreview.backup.locations} locations, {backupPreview.backup.budgets} budgets and{" "}
                  {backupPreview.backup.prices} prices.
                </p>
                <p className="mt-1 text-ink-muted">
                  Restoring replaces your current {backupPreview.current.entries.toLocaleString()} entries,{" "}
                  {backupPreview.current.locations} locations and {backupPreview.current.budgets} budgets.
                  {backupPreview.base_currency ? ` Base currency: ${backupPreview.base_currency}.` : ""}
                </p>
                {backupPreview.feed_api_keys.length > 0 ? (
                  <p className="mt-1 text-ink-muted">
                    Includes API keys for: {backupPreview.feed_api_keys.join(", ")}.
                  </p>
                ) : null}
                {backupPreview.missing_commodities.length > 0 ? (
                  <p className="mt-1 text-down">
                    Missing commodities: {backupPreview.missing_commodities.join(", ")}. Restore will be refused.
                  </p>
                ) : null}
              </div>
            ) : null}

            {restoringBackup && backupProgress ? (
              <div className="space-y-1.5" aria-live="polite">
                <div className="flex items-center justify-between text-xs text-ink-muted">
                  <span>Restoring backup…</span>
                  <span className="tabular-nums">
                    {backupProgress.done.toLocaleString()} / {backupProgress.total.toLocaleString()}
                    {backupProgress.total > 0 ? ` (${backupPercent}%)` : ""}
                  </span>
                </div>
                <div className="h-2 w-full overflow-hidden rounded-full bg-surface-2">
                  <div
                    className="h-full rounded-full bg-brand transition-all duration-200"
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
        <SectionTitle title="Appearance" hint="Choose how Sundew looks. System follows your device setting." />
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          {(["light", "dark", "system"] as const).map((option) => (
            <button
              key={option}
              type="button"
              onClick={toggleTheme(option)}
              className={cn(
                "rounded-xl border p-4 text-left transition focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-dew",
                theme === option
                  ? "border-brand bg-brand-soft ring-1 ring-brand"
                  : "border-line bg-surface hover:border-ink-muted/50 hover:bg-surface-2/60",
              )}
            >
              <p
                className={cn(
                  "text-sm font-medium",
                  theme === option
                    ? "text-brand"
                    : "text-ink",
                )}
              >
                {THEME_LABELS[option]}
              </p>
              <p className="mt-0.5 text-xs text-ink-muted">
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
          hint="Personal access tokens let scripts and tools read and write your data over the API. Store them somewhere safe."
        />
        {tokensError ? <ErrorBanner message={tokensError} /> : null}

        {issuedToken ? (
          <div className="mb-4 rounded-xl border border-up/20 bg-up-soft p-3">
            <p className="text-sm font-medium text-up">
              Your new API key — shown once.
            </p>
            <div className="mt-2 flex items-center gap-2">
              <code className="min-w-0 flex-1 truncate rounded bg-surface-2 px-2 py-1.5 text-xs text-ink ring-1 ring-inset ring-up/20">
                {issuedToken.token}
              </code>
              <Button variant="secondary" size="sm" onClick={() => void copyToken()}>
                Copy
              </Button>
            </div>
            <p className="mt-2 text-xs text-up dark:text-up">
              You won&apos;t be able to see it again. If you lose it, revoke it and create a new one.
            </p>
            <button
              onClick={() => setIssuedToken(null)}
              className="mt-1 text-xs font-medium text-up underline dark:text-up"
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
          <div className="flex justify-center py-6 text-ink-muted">
            <Spinner className="h-5 w-5" />
          </div>
        ) : tokens.length === 0 ? (
          <p className="text-sm text-ink-muted">No API keys yet.</p>
        ) : (
          <ul className="divide-y divide-line">
            {tokens.map((token) => (
              <li key={token.id} className="flex items-center justify-between gap-3 py-2.5">
                <div className="min-w-0">
                  <p className="truncate font-medium text-ink">{token.label}</p>
                  <p className="text-xs text-ink-muted">
                    Created {formatDate(token.created)} · last used {formatDate(token.last_used_at)}
                  </p>
                </div>
                <button
                  className="shrink-0 text-xs font-medium text-ink-muted transition hover:text-down dark:text-ink-muted dark:hover:text-down"
                  onClick={() => void revokeToken(token)}
                >
                  Revoke
                </button>
              </li>
            ))}
          </ul>
        )}
      </Card>

      {/* MCP endpoints */}
      <Card>
        <SectionTitle
          title="MCP"
          hint="Connect AI clients to your ledger over the Model Context Protocol. Each endpoint gets its own full URL with an unguessable slug. Endpoints are read-only by default; enable write access only when an assistant should be able to modify your ledger."
        />
        {mcpError ? <ErrorBanner message={mcpError} /> : null}
        {mcpMsg ? <SuccessBanner message={mcpMsg.type === "ok" ? mcpMsg.text : null} /> : null}
        {mcpMsg?.type === "err" ? <ErrorBanner message={mcpMsg.text} /> : null}

        <form onSubmit={createMcp} className="mb-4 space-y-3">
          <div className="flex flex-wrap items-end gap-3">
            <div className="min-w-[12rem] flex-1">
              <Label htmlFor="mcp_label">Label</Label>
              <Input
                id="mcp_label"
                placeholder="e.g. Claude Desktop"
                value={mcpLabel}
                onChange={(event) => setMcpLabel(event.target.value)}
              />
            </div>
            <Button type="submit" loading={creatingMcp} disabled={!mcpLabel.trim()}>
              Create MCP endpoint
            </Button>
          </div>
          <label className="flex items-start gap-2 text-sm text-ink-soft">
            <Checkbox
              checked={mcpAllowWrite}
              onChange={(event) => setMcpAllowWrite(event.target.checked)}
            />
            <span>
              Allow write access
              <span className="block text-xs text-ink-muted">
                Off by default. When enabled, clients can also create, update and delete ledger data.
              </span>
            </span>
          </label>
        </form>

        {loadingMcp ? (
          <div className="flex justify-center py-6 text-ink-muted">
            <Spinner className="h-5 w-5" />
          </div>
        ) : mcpEndpoints.length === 0 ? (
          <p className="text-sm text-ink-muted">No MCP endpoints yet.</p>
        ) : (
          <ul className="divide-y divide-line">
            {mcpEndpoints.map((endpoint) => (
              <li key={endpoint.id} className="space-y-2 py-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex min-w-0 items-center gap-2">
                    <p className="truncate font-medium text-ink">{endpoint.label}</p>
                    <span
                      className={cn(
                        "rounded-full px-2 py-0.5 text-xs font-medium",
                        endpoint.allow_write
                          ? "bg-down-soft text-down"
                          : "bg-up-soft text-up",
                      )}
                    >
                      {endpoint.allow_write ? "Write access" : "Read-only"}
                    </span>
                  </div>
                  <div className="flex items-center gap-3">
                    <label className="flex items-center gap-1.5 text-xs font-medium text-ink-muted">
                      <Checkbox
                        checked={endpoint.allow_write}
                        aria-label={`Allow write access for ${endpoint.label}`}
                        disabled={mcpBusyId !== null}
                        onChange={(event) => void toggleMcpWrite(endpoint, event.target.checked)}
                      />
                      allow writes
                    </label>
                    <button
                      type="button"
                      className="shrink-0 text-xs font-medium text-ink-muted transition hover:text-ink"
                      onClick={() => void copyMcpUrl(endpoint)}
                    >
                      {copiedMcpId === endpoint.id ? "Copied" : "Copy URL"}
                    </button>
                    <button
                      type="button"
                      disabled={mcpBusyId === endpoint.id}
                      className="shrink-0 text-xs font-medium text-ink-muted transition hover:text-down disabled:opacity-50 dark:text-ink-muted dark:hover:text-down"
                      onClick={() => void revokeMcp(endpoint)}
                    >
                      Revoke
                    </button>
                  </div>
                </div>
                <code className="block break-all rounded bg-surface-2 px-2 py-1.5 text-xs text-ink-soft ring-1 ring-inset ring-line">
                  {endpoint.url}
                </code>
                <p className="text-xs text-ink-muted">
                  Created {formatDate(endpoint.created)} · last used {formatDate(endpoint.last_used_at)}
                </p>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}
