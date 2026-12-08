"use client";

import { useEffect, useMemo, useState } from "react";
import {
  ArrowRight,
  CalendarClock,
  ChevronLeft,
  ChevronRight,
  Filter,
  Globe,
  Monitor,
  RefreshCw,
  Search,
  ShieldCheck,
  User,
  X,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { useAdminAuditLogs, type AuditLogEntry } from "@/hooks/use-admin";

/* -------------------------------------------------------------------------- */
/*                                   Labels                                   */
/* -------------------------------------------------------------------------- */

const MODULE_LABELS: Record<string, string> = {
  availability: "Doctor Availability",
  appointments: "Appointments",
  auth: "Sign-in",
  practitioners: "Doctors",
  patients: "Patients",
  family_members: "Family Members",
  assistants: "Assistants",
  prescriptions: "Prescriptions",
  health_records: "Health Records",
  consents: "Consents",
  profiles: "Profiles",
  medicines: "Medicines",
  clinics: "Clinics",
  orders: "Orders",
  ai_assistant: "AI Assistant",
  ai_chat: "AI Chat",
  learning: "Learning",
};

const ROLE_LABELS: Record<string, string> = {
  doctor: "Doctor",
  practitioner: "Doctor",
  assistant: "Assistant",
  patient: "Patient",
  super_admin: "Admin",
  admin: "Admin",
};

const ROLE_OPTIONS = [
  { value: "", label: "All roles" },
  { value: "doctor", label: "Doctor" },
  { value: "assistant", label: "Assistant" },
  { value: "patient", label: "Patient" },
  { value: "super_admin", label: "Admin" },
];

const PAGE_SIZES = [25, 50, 100];

/** Friendlier names for actions whose raw key reads awkwardly. */
const ACTION_LABELS: Record<string, string> = {
  create_availability: "Created availability",
  update_availability: "Updated availability",
  remove_availability: "Removed availability",
  update_practitioner_settings: "Updated slot & fee settings",
  start_accepting_bookings: "Started accepting bookings",
  stop_accepting_bookings: "Stopped accepting bookings",
  open_video_consultation: "Opened video consultation",
  login: "Signed in",
};

function humanize(value: string): string {
  const text = value.replace(/[._-]+/g, " ").trim();
  return text.charAt(0).toUpperCase() + text.slice(1);
}

function actionLabel(action: string): string {
  return ACTION_LABELS[action] ?? humanize(action);
}

function moduleLabel(module: string): string {
  return MODULE_LABELS[module] ?? humanize(module);
}

function roleLabel(role: string | undefined | null): string {
  if (!role) return "System";
  return ROLE_LABELS[role] ?? humanize(role);
}

type Tone = "green" | "blue" | "red" | "amber" | "slate";

function actionTone(action: string): Tone {
  const a = action.toLowerCase();
  if (/(remove|delete|cancel|reject|revoke|stop|close|deactivat|disable)/.test(a)) return "red";
  if (/(create|add|book|start|verify|approve|grant|onboard|activat|enable)/.test(a)) return "green";
  if (/(update|edit|change|toggle|mark|set)/.test(a)) return "blue";
  if (/(login|logout|sign|view|open|download)/.test(a)) return "slate";
  return "amber";
}

const TONE_CLASSES: Record<Tone, string> = {
  green: "bg-emerald-50 text-emerald-700 ring-emerald-600/15",
  blue: "bg-blue-50 text-blue-700 ring-blue-600/15",
  red: "bg-red-50 text-red-700 ring-red-600/15",
  amber: "bg-amber-50 text-amber-700 ring-amber-600/15",
  slate: "bg-slate-100 text-slate-700 ring-slate-600/10",
};

/* -------------------------------------------------------------------------- */
/*                                  Helpers                                   */
/* -------------------------------------------------------------------------- */

type ChangeItem = {
  scope?: string;
  target: string;
  action?: string;
  previous: string | null;
  updated: string | null;
};

function getChanges(log: AuditLogEntry): ChangeItem[] {
  const changes = log.metadata?.changes;
  return Array.isArray(changes) ? (changes as ChangeItem[]).filter((c) => c && typeof c.target === "string") : [];
}

function formatDate(iso: string) {
  return new Date(iso).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" });
}

function formatTime(iso: string) {
  return new Date(iso).toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit", second: "2-digit" });
}

function actorName(log: AuditLogEntry): string {
  if (!log.actor_user_id) return "System";
  return log.actor_name || log.actor?.email || log.actor?.mobile || "Unknown user";
}

function actorSecondary(log: AuditLogEntry): string | null {
  const contact = log.actor?.email || log.actor?.mobile || null;
  return contact && contact !== actorName(log) ? contact : null;
}

function actorRole(log: AuditLogEntry): string | null {
  return (log.metadata?.role as string | undefined) || log.actor?.role || null;
}

/** One-line description of what the event was about, for the table. */
function summary(log: AuditLogEntry): string | null {
  const meta = log.metadata ?? {};
  const changes = getChanges(log);
  const subject = meta.doctorName && log.entity_type === "availability" ? String(meta.doctorName) : null;
  if (changes.length > 0) {
    const first = changes[0];
    const more = changes.length > 1 ? ` (+${changes.length - 1} more)` : "";
    return `${first.target}: ${first.previous ?? "—"} → ${first.updated ?? "—"}${more}`;
  }
  if (subject) return `Doctor: ${subject}`;
  if (typeof meta.reason === "string" && meta.reason) return `Reason: ${meta.reason}`;
  return null;
}

/** Metadata keys already shown elsewhere in the details panel. */
const HIDDEN_META_KEYS = new Set(["changes", "role", "module", "doctorName", "doctorId", "changeType"]);

function formatMetaValue(value: unknown): string {
  if (value === null || value === undefined || value === "") return "—";
  if (typeof value === "boolean") return value ? "Yes" : "No";
  if (typeof value === "object") return JSON.stringify(value);
  return String(value);
}

function toIsoStart(date: string): string | undefined {
  return date ? new Date(`${date}T00:00:00`).toISOString() : undefined;
}

function toIsoEnd(date: string): string | undefined {
  return date ? new Date(`${date}T23:59:59.999`).toISOString() : undefined;
}

function initials(name: string): string {
  return name
    .split(/[\s@.]+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase())
    .join("") || "?";
}

/* -------------------------------------------------------------------------- */
/*                                    Page                                    */
/* -------------------------------------------------------------------------- */

export default function AdminAuditLogsPage() {
  const [module, setModule] = useState("");
  const [role, setRole] = useState("");
  const [searchInput, setSearchInput] = useState("");
  const [search, setSearch] = useState("");
  const [fromDate, setFromDate] = useState("");
  const [toDate, setToDate] = useState("");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);
  const [selected, setSelected] = useState<AuditLogEntry | null>(null);

  // Search as the admin types, without a request per keystroke.
  useEffect(() => {
    const id = setTimeout(() => {
      setSearch(searchInput.trim());
      setPage(1);
    }, 350);
    return () => clearTimeout(id);
  }, [searchInput]);

  const { data, loading, error, refetch } = useAdminAuditLogs({
    module: module || undefined,
    role: role || undefined,
    search: search || undefined,
    from: toIsoStart(fromDate),
    to: toIsoEnd(toDate),
    page,
    pageSize,
  });

  const rows = data?.rows ?? [];
  const total = data?.total ?? 0;
  const pageCount = Math.max(1, Math.ceil(total / pageSize));
  const firstRow = total === 0 ? 0 : (page - 1) * pageSize + 1;
  const lastRow = Math.min(page * pageSize, total);
  const hasFilters = Boolean(module || role || search || fromDate || toDate);

  const moduleOptions = useMemo(
    () => Object.entries(MODULE_LABELS).sort((a, b) => a[1].localeCompare(b[1])),
    [],
  );

  const resetFilters = () => {
    setModule("");
    setRole("");
    setSearchInput("");
    setSearch("");
    setFromDate("");
    setToDate("");
    setPage(1);
  };

  return (
    <div className="p-4 sm:p-6 lg:p-8 space-y-6 max-w-[1400px]">
      {/* Header */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div className="flex items-start gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-herb-green/10 text-herb-green">
            <ShieldCheck className="h-5 w-5" />
          </div>
          <div>
            <h1 className="text-xl font-bold text-foreground">Audit Logs</h1>
            <p className="text-sm text-muted-foreground">
              Who did what, and when, across doctors, assistants, patients and admins.
            </p>
          </div>
        </div>
        <button
          onClick={() => refetch()}
          disabled={loading}
          className="inline-flex items-center gap-2 self-start rounded-lg border border-border bg-white px-3.5 py-2 text-sm font-medium text-foreground shadow-sm transition-colors hover:bg-muted disabled:opacity-60 sm:self-auto"
        >
          <RefreshCw className={cn("h-4 w-4", loading && "animate-spin")} />
          Refresh
        </button>
      </div>

      {/* Filters */}
      <div className="rounded-xl border border-border bg-white p-4 shadow-sm">
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-[minmax(240px,2fr)_1fr_1fr_1fr_1fr_auto]">
          <label className="relative block">
            <span className="sr-only">Search</span>
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <input
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              placeholder="Search name, email or action…"
              className="h-10 w-full rounded-lg border border-border bg-background pl-9 pr-3 text-sm outline-none transition focus:border-herb-green focus:ring-2 focus:ring-herb-green/20"
            />
          </label>

          <FilterSelect
            label="Module"
            value={module}
            onChange={(v) => { setModule(v); setPage(1); }}
            options={[{ value: "", label: "All modules" }, ...moduleOptions.map(([value, label]) => ({ value, label }))]}
          />

          <FilterSelect
            label="Role"
            value={role}
            onChange={(v) => { setRole(v); setPage(1); }}
            options={ROLE_OPTIONS}
          />

          <DateInput label="From" value={fromDate} max={toDate || undefined} onChange={(v) => { setFromDate(v); setPage(1); }} />
          <DateInput label="To" value={toDate} min={fromDate || undefined} onChange={(v) => { setToDate(v); setPage(1); }} />

          <button
            onClick={resetFilters}
            disabled={!hasFilters}
            className="inline-flex h-10 items-center justify-center gap-1.5 rounded-lg px-3 text-sm font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground disabled:pointer-events-none disabled:opacity-40"
          >
            <X className="h-4 w-4" />
            Clear
          </button>
        </div>
      </div>

      {/* Results */}
      <div className="overflow-hidden rounded-xl border border-border bg-white shadow-sm">
        <div className="flex items-center justify-between border-b border-border px-4 py-3">
          <p className="text-sm text-muted-foreground">
            {loading ? "Loading events…" : (
              <>
                <span className="font-semibold text-foreground">{total.toLocaleString("en-IN")}</span>{" "}
                {total === 1 ? "event" : "events"}
                {hasFilters && <span className="inline-flex items-center gap-1 pl-2"><Filter className="h-3.5 w-3.5" />filtered</span>}
              </>
            )}
          </p>
        </div>

        {error ? (
          <div className="px-4 py-16 text-center">
            <p className="text-sm font-medium text-red-600">Couldn&apos;t load audit logs.</p>
            <p className="mt-1 text-xs text-muted-foreground">{error}</p>
            <button onClick={() => refetch()} className="mt-4 text-sm font-medium text-herb-green hover:underline">
              Try again
            </button>
          </div>
        ) : loading && rows.length === 0 ? (
          <div className="divide-y divide-border">
            {Array.from({ length: 8 }).map((_, i) => (
              <div key={i} className="flex animate-pulse items-center gap-4 px-4 py-4">
                <div className="h-4 w-24 rounded bg-muted" />
                <div className="h-8 w-8 rounded-full bg-muted" />
                <div className="h-4 w-40 rounded bg-muted" />
                <div className="h-5 w-32 rounded-full bg-muted" />
                <div className="hidden h-4 flex-1 rounded bg-muted md:block" />
              </div>
            ))}
          </div>
        ) : rows.length === 0 ? (
          <div className="px-4 py-16 text-center">
            <ShieldCheck className="mx-auto h-8 w-8 text-muted-foreground/50" />
            <p className="mt-3 text-sm font-medium text-foreground">No audit events found</p>
            <p className="mt-1 text-xs text-muted-foreground">
              {hasFilters ? "Try a different search or clear the filters." : "Activity will appear here as it happens."}
            </p>
          </div>
        ) : (
          <div className={cn("overflow-x-auto", loading && "opacity-60 transition-opacity")}>
            <table className="w-full min-w-[860px] text-sm">
              <thead>
                <tr className="bg-muted/50 text-left text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                  <th className="px-4 py-3">Date &amp; time</th>
                  <th className="px-4 py-3">Performed by</th>
                  <th className="px-4 py-3">Action</th>
                  <th className="px-4 py-3">Module</th>
                  <th className="px-4 py-3">What changed</th>
                  <th className="px-4 py-3"><span className="sr-only">Details</span></th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {rows.map((log) => {
                  const name = actorName(log);
                  const secondary = actorSecondary(log);
                  const role = actorRole(log);
                  const text = summary(log);
                  return (
                    <tr
                      key={log.id}
                      onClick={() => setSelected(log)}
                      className="cursor-pointer align-top transition-colors hover:bg-muted/40"
                    >
                      <td className="whitespace-nowrap px-4 py-3.5">
                        <p className="font-medium text-foreground">{formatDate(log.created_at)}</p>
                        <p className="text-xs text-muted-foreground">{formatTime(log.created_at)}</p>
                      </td>
                      <td className="px-4 py-3.5">
                        <div className="flex items-center gap-2.5">
                          <div className="flex h-8 w-8 flex-shrink-0 items-center justify-center rounded-full bg-herb-green/10 text-xs font-semibold text-herb-green">
                            {initials(name)}
                          </div>
                          <div className="min-w-0">
                            <p className="truncate font-medium text-foreground max-w-[200px]">{name}</p>
                            <p className="truncate text-xs text-muted-foreground max-w-[200px]">
                              {roleLabel(role)}{secondary ? ` · ${secondary}` : ""}
                            </p>
                          </div>
                        </div>
                      </td>
                      <td className="px-4 py-3.5">
                        <ActionBadge action={log.action} />
                      </td>
                      <td className="whitespace-nowrap px-4 py-3.5 text-muted-foreground">{moduleLabel(log.entity_type)}</td>
                      <td className="px-4 py-3.5">
                        <p className="line-clamp-2 max-w-[360px] text-xs leading-relaxed text-muted-foreground">{text ?? "—"}</p>
                      </td>
                      <td className="px-4 py-3.5 text-right">
                        <span className="inline-flex items-center gap-1 text-xs font-medium text-herb-green">
                          View <ChevronRight className="h-3.5 w-3.5" />
                        </span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        {/* Pagination */}
        {!error && total > 0 && (
          <div className="flex flex-col gap-3 border-t border-border px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
            <p className="text-xs text-muted-foreground">
              Showing <span className="font-medium text-foreground">{firstRow}–{lastRow}</span> of{" "}
              <span className="font-medium text-foreground">{total.toLocaleString("en-IN")}</span>
            </p>
            <div className="flex items-center gap-3">
              <label className="flex items-center gap-2 text-xs text-muted-foreground">
                Rows
                <select
                  value={pageSize}
                  onChange={(e) => { setPageSize(Number(e.target.value)); setPage(1); }}
                  className="h-8 rounded-md border border-border bg-background px-2 text-xs outline-none focus:ring-2 focus:ring-herb-green/20"
                >
                  {PAGE_SIZES.map((size) => <option key={size} value={size}>{size}</option>)}
                </select>
              </label>
              <div className="flex items-center gap-1">
                <button
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                  disabled={page <= 1 || loading}
                  aria-label="Previous page"
                  className="inline-flex h-8 w-8 items-center justify-center rounded-md border border-border transition-colors hover:bg-muted disabled:opacity-40"
                >
                  <ChevronLeft className="h-4 w-4" />
                </button>
                <span className="px-2 text-xs text-muted-foreground">
                  Page <span className="font-medium text-foreground">{page}</span> of {pageCount}
                </span>
                <button
                  onClick={() => setPage((p) => Math.min(pageCount, p + 1))}
                  disabled={page >= pageCount || loading}
                  aria-label="Next page"
                  className="inline-flex h-8 w-8 items-center justify-center rounded-md border border-border transition-colors hover:bg-muted disabled:opacity-40"
                >
                  <ChevronRight className="h-4 w-4" />
                </button>
              </div>
            </div>
          </div>
        )}
      </div>

      {selected && <AuditDetails log={selected} onClose={() => setSelected(null)} />}
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/*                               Sub-components                               */
/* -------------------------------------------------------------------------- */

function ActionBadge({ action }: { action: string }) {
  return (
    <span className={cn("inline-flex whitespace-nowrap rounded-full px-2.5 py-1 text-xs font-medium ring-1 ring-inset", TONE_CLASSES[actionTone(action)])}>
      {actionLabel(action)}
    </span>
  );
}

function FilterSelect(props: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  options: { value: string; label: string }[];
}) {
  return (
    <label className="block">
      <span className="sr-only">{props.label}</span>
      <select
        value={props.value}
        onChange={(e) => props.onChange(e.target.value)}
        className="h-10 w-full rounded-lg border border-border bg-background px-3 text-sm outline-none transition focus:border-herb-green focus:ring-2 focus:ring-herb-green/20"
      >
        {props.options.map((o) => <option key={o.value || "all"} value={o.value}>{o.label}</option>)}
      </select>
    </label>
  );
}

function DateInput(props: { label: string; value: string; min?: string; max?: string; onChange: (value: string) => void }) {
  return (
    <label className="relative block">
      <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
        {props.label}
      </span>
      <input
        type="date"
        value={props.value}
        min={props.min}
        max={props.max}
        onChange={(e) => props.onChange(e.target.value)}
        aria-label={`${props.label} date`}
        className="h-10 w-full rounded-lg border border-border bg-background pl-12 pr-2 text-sm outline-none transition focus:border-herb-green focus:ring-2 focus:ring-herb-green/20"
      />
    </label>
  );
}

function DetailRow({ icon: Icon, label, children }: { icon: React.ElementType; label: string; children: React.ReactNode }) {
  return (
    <div className="flex items-start gap-3 py-2.5">
      <Icon className="mt-0.5 h-4 w-4 flex-shrink-0 text-muted-foreground" />
      <div className="min-w-0 flex-1">
        <p className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">{label}</p>
        <div className="mt-0.5 break-words text-sm text-foreground">{children}</div>
      </div>
    </div>
  );
}

function AuditDetails({ log, onClose }: { log: AuditLogEntry; onClose: () => void }) {
  const changes = getChanges(log);
  const meta = log.metadata ?? {};
  const extraMeta = Object.entries(meta).filter(([key]) => !HIDDEN_META_KEYS.has(key));
  const [showRaw, setShowRaw] = useState(false);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-black/30" onClick={onClose} role="dialog" aria-modal="true" aria-label="Audit event details">
      <div className="flex h-full w-full max-w-xl flex-col bg-white shadow-2xl" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-start justify-between gap-4 border-b border-border px-6 py-5">
          <div className="min-w-0">
            <ActionBadge action={log.action} />
            <h2 className="mt-2 text-lg font-semibold text-foreground">{actionLabel(log.action)}</h2>
            <p className="text-sm text-muted-foreground">
              {moduleLabel(log.entity_type)} · {formatDate(log.created_at)}, {formatTime(log.created_at)}
            </p>
          </div>
          <button onClick={onClose} aria-label="Close" className="rounded-lg p-1.5 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground">
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="flex-1 space-y-6 overflow-y-auto px-6 py-5">
          <section>
            <h3 className="mb-1 text-xs font-semibold uppercase tracking-wider text-muted-foreground">Who</h3>
            <div className="divide-y divide-border rounded-lg border border-border px-4">
              <DetailRow icon={User} label="Performed by">
                <span className="font-medium">{actorName(log)}</span>
                <span className="text-muted-foreground"> · {roleLabel(actorRole(log))}</span>
                {actorSecondary(log) && <p className="text-xs text-muted-foreground">{actorSecondary(log)}</p>}
                {meta.actedOnBehalf === true && <p className="text-xs text-amber-700">Acting on the doctor&apos;s behalf</p>}
              </DetailRow>
              {meta.doctorName && (
                <DetailRow icon={User} label="Doctor">
                  {String(meta.doctorName)}
                </DetailRow>
              )}
              <DetailRow icon={CalendarClock} label="When">
                {new Date(log.created_at).toLocaleString("en-IN", { dateStyle: "full", timeStyle: "medium" })}
              </DetailRow>
              <DetailRow icon={Globe} label="IP address">{log.ip_address || "—"}</DetailRow>
              <DetailRow icon={Monitor} label="Device">
                <span className="text-xs text-muted-foreground">{log.user_agent || "—"}</span>
              </DetailRow>
            </div>
          </section>

          {changes.length > 0 && (
            <section>
              <h3 className="mb-2 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                What changed ({changes.length})
              </h3>
              <div className="space-y-2">
                {changes.map((change, i) => (
                  <div key={`${change.target}-${i}`} className="rounded-lg border border-border p-3">
                    <div className="flex items-center justify-between gap-2">
                      <p className="text-sm font-semibold text-foreground">{change.target}</p>
                      {change.action && (
                        <span className={cn("rounded-full px-2 py-0.5 text-[11px] font-medium ring-1 ring-inset", TONE_CLASSES[actionTone(change.action)])}>
                          {humanize(change.action)}
                        </span>
                      )}
                    </div>
                    <div className="mt-2 grid grid-cols-[1fr_auto_1fr] items-start gap-2 text-xs">
                      <div className="rounded-md bg-red-50/60 px-2.5 py-2">
                        <p className="mb-0.5 text-[10px] font-semibold uppercase tracking-wide text-red-700/70">Previous</p>
                        <p className="text-foreground/80">{change.previous ?? "Not set"}</p>
                      </div>
                      <ArrowRight className="mt-5 h-3.5 w-3.5 text-muted-foreground" />
                      <div className="rounded-md bg-emerald-50/70 px-2.5 py-2">
                        <p className="mb-0.5 text-[10px] font-semibold uppercase tracking-wide text-emerald-700/70">Updated</p>
                        <p className="text-foreground">{change.updated ?? "Not set"}</p>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </section>
          )}

          {(extraMeta.length > 0 || log.entity_id || log.patient_id) && (
            <section>
              <h3 className="mb-2 text-xs font-semibold uppercase tracking-wider text-muted-foreground">Additional details</h3>
              <dl className="divide-y divide-border rounded-lg border border-border text-sm">
                {log.entity_id && (
                  <div className="flex justify-between gap-4 px-4 py-2.5">
                    <dt className="text-muted-foreground">Record ID</dt>
                    <dd className="break-all text-right font-mono text-xs">{log.entity_id}</dd>
                  </div>
                )}
                {log.patient_id && (
                  <div className="flex justify-between gap-4 px-4 py-2.5">
                    <dt className="text-muted-foreground">Patient ID</dt>
                    <dd className="break-all text-right font-mono text-xs">{log.patient_id}</dd>
                  </div>
                )}
                {extraMeta.map(([key, value]) => (
                  <div key={key} className="flex justify-between gap-4 px-4 py-2.5">
                    <dt className="text-muted-foreground">{humanize(key.replace(/([a-z])([A-Z])/g, "$1 $2").toLowerCase())}</dt>
                    <dd className="max-w-[60%] break-words text-right">{formatMetaValue(value)}</dd>
                  </div>
                ))}
              </dl>
            </section>
          )}

          <section>
            <button
              onClick={() => setShowRaw((v) => !v)}
              className="text-xs font-medium text-muted-foreground hover:text-foreground"
            >
              {showRaw ? "Hide" : "Show"} raw record
            </button>
            {showRaw && (
              <pre className="mt-2 max-h-80 overflow-auto whitespace-pre-wrap rounded-lg bg-muted p-3 text-xs">
                {JSON.stringify(log, null, 2)}
              </pre>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}
