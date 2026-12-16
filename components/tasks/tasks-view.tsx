"use client";

import { Columns3, List, ListChecks, Plus, Search } from "lucide-react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useEffect, useMemo, useState, useTransition } from "react";
import { toast } from "sonner";
import { LiveRefresh } from "@/components/layout/live-refresh";
import { EmptyState, PageHeader } from "@/components/layout/page-header";
import * as T from "@/components/reports/table-styles";
import type { EntryEmployee } from "@/components/requests/employee-combobox";
import { Button } from "@/components/ui/button";
import { showMoment } from "@/components/moments/moment-host";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { moveTask } from "@/lib/actions/tasks";
import { taskStageMoment } from "@/lib/moments";
import type { DeletedTaskRow, RecurrenceRow, TaskDetail, TaskRow, TaskSetup } from "@/lib/tasks/queries";
import { cn } from "@/lib/utils";
import { fieldsForType, type TaskListParams, type TaskView } from "@/lib/validations/tasks";
import { DeletedPanel } from "./deleted-panel";
import { fieldSummary } from "./field-inputs";
import { RecurringPanel } from "./recurring-panel";
import { SetupPanel } from "./setup-panel";
import { DueText, PriorityChip, StageChip } from "./task-chips";
import { TaskDetailSheet } from "./task-detail-sheet";
import { TaskSheet } from "./task-sheet";

type Tab = TaskView | "deleted";
const TAB_LABEL: Record<Tab, string> = { mine: "My tasks", given: "Given by me", team: "Team", recurring: "Recurring", setup: "Setup", deleted: "Deleted" };
const ANY = "any";

export function TasksView({
  view,
  tabs,
  params,
  counts,
  rows,
  setup,
  people,
  meId,
  canCreate,
  recurrences,
  deleted = null,
  detail,
  openNew,
}: {
  view: Tab;
  tabs: Tab[];
  params: TaskListParams;
  counts: Partial<Record<Tab, number>>;
  rows: TaskRow[] | null;
  setup: TaskSetup;
  people: EntryEmployee[];
  meId: number | null;
  canCreate: boolean;
  recurrences: RecurrenceRow[] | null;
  /** Task admins' Deleted tab */
  deleted?: DeletedTaskRow[] | null;
  detail: TaskDetail | null;
  openNew: boolean;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const [navPending, startNav] = useTransition();
  const [newOpen, setNewOpen] = useState(openNew);
  const [editing, setEditing] = useState<TaskRow | null>(null);
  const [openId, setOpenId] = useState<number | null>(detail?.id ?? null);
  const [q, setQ] = useState(params.q ?? "");

  const replace = (next: URLSearchParams) => startNav(() => router.replace(`${pathname}${next.size ? `?${next}` : ""}`, { scroll: false }));
  const go = (patch: Record<string, string | undefined>) => {
    const next = new URLSearchParams(searchParams.toString());
    for (const [k, v] of Object.entries(patch)) {
      if (v) next.set(k, v);
      else next.delete(k);
    }
    replace(next);
  };

  // The task's comments and history come from the server (?id=…), so links from notifications work too.
  const openTask = (id: number | null) => {
    setOpenId(id);
    go({ id: id ? String(id) : undefined });
  };
  useEffect(() => {
    if (detail) setOpenId(detail.id);
  }, [detail]);

  // Search as you type, a moment after the last key.
  useEffect(() => {
    if (q === (params.q ?? "")) return;
    const t = window.setTimeout(() => go({ q: q.trim() || undefined }), 350);
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q]);

  const list = rows ?? [];
  const openRow = openId ? (detail?.id === openId ? detail : (list.find((r) => r.id === openId) ?? null)) : null;
  const activity = openId && detail?.id === openId ? detail.activity : null;

  const isList = view === "mine" || view === "given" || view === "team";
  const filtered = !!(params.stage || params.priority || params.type || params.due || params.q);

  const description =
    view === "setup"
      ? "Stages, task types, priorities and extra fields for everyone's tasks"
      : view === "deleted"
        ? "Deleted tasks: bring one back, or remove it for good"
        : view === "recurring"
        ? "Tasks given again and again: every day, every week or every month"
        : view === "given"
          ? "Tasks you gave to other people"
          : view === "team"
            ? "Tasks of the people you give work to"
            : "What you need to do, most urgent first";

  return (
    <div className="space-y-6">
      <LiveRefresh />
      <PageHeader
        eyebrow="Work"
        title="Tasks"
        description={description}
        actions={
          canCreate &&
          isList && (
            <Button className="h-11 sm:h-10" onClick={() => setNewOpen(true)}>
              <Plus /> New task
            </Button>
          )
        }
      />

      {tabs.length > 1 && (
        <Tabs value={view} onValueChange={(v) => go({ view: v === tabs[0] ? undefined : v, stage: undefined, priority: undefined, type: undefined, due: undefined, q: undefined, id: undefined })}>
          <TabsList className="max-w-full overflow-x-auto">
            {tabs.map((t) => (
              <TabsTrigger key={t} value={t} className="px-3">
                {TAB_LABEL[t]}
                {counts[t] ? <span className="ml-1.5 rounded-full bg-sunken px-1.5 text-caption tabular-nums">{counts[t]}</span> : null}
              </TabsTrigger>
            ))}
          </TabsList>
        </Tabs>
      )}

      {view === "setup" && <SetupPanel setup={setup} />}
      {view === "deleted" && deleted && <DeletedPanel rows={deleted} q={params.q} />}
      {view === "recurring" && recurrences && <RecurringPanel rows={recurrences} setup={setup} people={people} meId={meId} />}

      {isList && (
        <section className={T.tablePanel}>
          <div className={T.toolbar}>
            <div className={T.searchBox}>
              <Search aria-hidden className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-ink-3" />
              <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search by title" className="pl-9" aria-label="Search tasks by title" />
            </div>
            <FilterSelect
              label="Stage"
              value={params.stage === undefined ? ANY : String(params.stage)}
              onChange={(v) => go({ stage: v === ANY ? undefined : v })}
              options={[
                { value: ANY, label: "Open and recently done" },
                ...setup.stages.map((s) => ({ value: String(s.id), label: s.isActive ? s.name : `${s.name} (off)` })),
                { value: "all", label: "Everything" },
              ]}
            />
            <FilterSelect
              label="Priority"
              value={params.priority ? String(params.priority) : ANY}
              onChange={(v) => go({ priority: v === ANY ? undefined : v })}
              options={[{ value: ANY, label: "Any priority" }, ...setup.priorities.map((p) => ({ value: String(p.id), label: p.name }))]}
            />
            {setup.types.length > 1 && (
              <FilterSelect
                label="Task type"
                value={params.type ? String(params.type) : ANY}
                onChange={(v) => go({ type: v === ANY ? undefined : v })}
                options={[{ value: ANY, label: "Any type" }, ...setup.types.map((t) => ({ value: String(t.id), label: t.name }))]}
              />
            )}
            <FilterSelect
              label="Due"
              value={params.due ?? ANY}
              onChange={(v) => go({ due: v === ANY ? undefined : v })}
              options={[
                { value: ANY, label: "Any due date" },
                { value: "overdue", label: "Overdue" },
                { value: "today", label: "Due today" },
                { value: "week", label: "Due this week" },
              ]}
            />
            <div className="ml-auto flex gap-1.5" role="group" aria-label="Layout">
              {(
                [
                  ["list", "List", List],
                  ["board", "Board", Columns3],
                ] as const
              ).map(([key, label, Icon]) => (
                <Button
                  key={key}
                  variant="outline"
                  size="sm"
                  aria-pressed={params.layout === key}
                  className={cn("rounded-full max-md:h-11", params.layout === key && "border-brand bg-brand-subtle text-brand-ink hover:bg-brand-subtle")}
                  onClick={() => go({ layout: key === "list" ? undefined : key })}
                >
                  <Icon /> {label}
                </Button>
              ))}
            </div>
          </div>

          {list.length === 0 && params.layout === "list" ? (
            <EmptyState
              icon={ListChecks}
              art={filtered ? undefined : view === "mine" ? "thumbs" : "clipboard"}
              title={filtered ? "No tasks match" : view === "mine" ? "Nothing on your plate" : "No tasks yet"}
              action={
                filtered ? (
                  <Button variant="outline" onClick={() => (setQ(""), go({ stage: undefined, priority: undefined, type: undefined, due: undefined, q: undefined }))}>
                    Clear filters
                  </Button>
                ) : (
                  canCreate && (
                    <Button variant="outline" onClick={() => setNewOpen(true)}>
                      <Plus /> New task
                    </Button>
                  )
                )
              }
            >
              {filtered
                ? "Try another stage, priority or due date."
                : view === "mine"
                  ? "Tasks given to you show up here, most urgent first."
                  : view === "given"
                    ? "Tasks you give to other people show up here so you can follow them up."
                    : "Tasks of the people you give work to show up here."}
            </EmptyState>
          ) : (
            <div className={cn("transition-opacity duration-[180ms]", navPending && "opacity-60")} aria-busy={navPending || undefined}>
              {params.layout === "board" ? (
                <Board rows={list} setup={setup} showAssignee={view !== "mine"} onOpen={openTask} />
              ) : (
                <TaskList rows={list} setup={setup} showAssignee={view !== "mine"} onOpen={openTask} />
              )}
              <div className={T.footer}>
                <span>
                  <span className="tabular-nums">{list.length}</span> task{list.length === 1 ? "" : "s"}
                  {list.length >= 500 && " (the first 500; filter to see others)"}
                </span>
                {params.stage === undefined && <span>Finished tasks show for 14 days. Pick &ldquo;Everything&rdquo; to see older ones.</span>}
              </div>
            </div>
          )}
        </section>
      )}

      {(canCreate || editing) && (
        <TaskSheet
          open={newOpen || !!editing}
          onOpenChange={(o) => {
            if (!o) {
              setNewOpen(false);
              setEditing(null);
            }
          }}
          task={editing}
          setup={setup}
          people={people}
          meId={meId}
          onSaved={(id) => editing && openTask(id)}
        />
      )}
      <TaskDetailSheet
        task={openRow}
        activity={activity}
        setup={setup}
        onClose={() => openTask(null)}
        onEdit={(t) => {
          openTask(null);
          setEditing(t);
        }}
      />
    </div>
  );
}

function FilterSelect({ label, value, onChange, options }: { label: string; value: string; onChange: (v: string) => void; options: { value: string; label: string }[] }) {
  return (
    <Select value={value} onValueChange={onChange}>
      <SelectTrigger aria-label={label} className="w-full sm:w-auto sm:min-w-36">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {options.map((o) => (
          <SelectItem key={o.value} value={o.value}>
            {o.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

function useSummary(setup: TaskSetup) {
  return useMemo(() => {
    const cache = new Map<number | null, ReturnType<typeof fieldsForType>>();
    return (r: TaskRow) => {
      const key = r.type?.id ?? null;
      if (!cache.has(key)) cache.set(key, fieldsForType(setup.fields, key));
      return fieldSummary(cache.get(key)!, r.values);
    };
  }, [setup.fields]);
}

function TaskList({ rows, setup, showAssignee, onOpen }: { rows: TaskRow[]; setup: TaskSetup; showAssignee: boolean; onOpen: (id: number) => void }) {
  const summary = useSummary(setup);
  return (
    <>
      <Table className="hidden md:table">
        <TableHeader>
          <TableRow className={T.headRow}>
            <TableHead className={T.th}>Task</TableHead>
            <TableHead className={T.th}>Priority</TableHead>
            <TableHead className={T.th}>Stage</TableHead>
            {showAssignee && <TableHead className={T.th}>Who does it</TableHead>}
            <TableHead className={cn(T.th, "text-right")}>Due</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((r) => {
            const s = summary(r);
            return (
              <TableRow key={r.id} className={cn(T.row, "cursor-pointer")} onClick={() => onOpen(r.id)}>
                <TableCell className={cn(T.td, "max-w-96")}>
                  <button type="button" className="block max-w-full truncate text-left font-medium text-ink outline-none hover:underline focus-visible:underline" onClick={(e) => (e.stopPropagation(), onOpen(r.id))}>
                    {r.title}
                  </button>
                  {(r.type || s) && (
                    <span className="block truncate text-caption text-ink-3 tabular-nums">
                      {[r.type?.name, s].filter(Boolean).join(" · ")}
                    </span>
                  )}
                </TableCell>
                <TableCell className={T.td}>{r.priority ? <PriorityChip priority={r.priority} /> : <span className={T.empty}>—</span>}</TableCell>
                <TableCell className={T.td}>
                  <StageChip stage={r.stage} />
                </TableCell>
                {showAssignee && (
                  <TableCell className={T.td}>
                    <span className="block text-ink">{r.assignee.name}</span>
                    <span className="block text-caption text-ink-3 tabular-nums">{r.assignee.code}</span>
                  </TableCell>
                )}
                <TableCell className={cn(T.td, T.num, "whitespace-nowrap")}>
                  <DueText dueDate={r.dueDate} due={r.due} />
                </TableCell>
              </TableRow>
            );
          })}
        </TableBody>
      </Table>

      {/* Phones */}
      <ul className="divide-y divide-line md:hidden">
        {rows.map((r) => {
          const s = summary(r);
          return (
            <li key={r.id}>
              <button type="button" className="block w-full px-4 py-3 text-left outline-none focus-visible:bg-sunken" onClick={() => onOpen(r.id)}>
                <span className="block text-body font-medium break-words text-ink">{r.title}</span>
                <span className="mt-0.5 block truncate text-caption text-ink-3 tabular-nums">
                  {[showAssignee ? r.assignee.name : null, r.type?.name, s].filter(Boolean).join(" · ")}
                </span>
                <span className="mt-1.5 flex flex-wrap items-center gap-1.5 text-caption">
                  <StageChip stage={r.stage} />
                  <PriorityChip priority={r.priority} />
                  <DueText dueDate={r.dueDate} due={r.due} className="ml-1" />
                </span>
              </button>
            </li>
          );
        })}
      </ul>
    </>
  );
}

/** A column per stage in use (and any turned-off stage that still holds tasks). Cards move with a "Move to" menu. */
function Board({ rows, setup, showAssignee, onOpen }: { rows: TaskRow[]; setup: TaskSetup; showAssignee: boolean; onOpen: (id: number) => void }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [movingId, setMovingId] = useState<number | null>(null);
  const summary = useSummary(setup);
  const columns = setup.stages.filter((s) => s.isActive || rows.some((r) => r.stage.id === s.id));

  const move = (id: number, stageId: number) => {
    setMovingId(id);
    start(async () => {
      const res = await moveTask(id, stageId);
      setMovingId(null);
      if (!res.ok) return void toast.error(res.error);
      const to = setup.stages.find((s) => s.id === stageId);
      if (to) showMoment(taskStageMoment(to.name, to.isDone));
      else toast.success(res.message);
      router.refresh();
    });
  };

  return (
    <div className="flex snap-x gap-3 overflow-x-auto p-3 sm:p-4">
      {columns.map((col) => {
        const cards = rows.filter((r) => r.stage.id === col.id);
        return (
          <section key={col.id} aria-labelledby={`stage-${col.id}`} className="flex w-72 shrink-0 snap-start flex-col rounded-lg bg-sunken p-2">
            <h3 id={`stage-${col.id}`} className="flex items-center justify-between gap-2 px-2 py-1.5 text-body font-semibold text-ink">
              <span className="truncate">
                {col.name}
                {!col.isActive && <span className="font-normal text-ink-3"> (off)</span>}
              </span>
              <span className="rounded-full bg-glass px-2 text-caption text-ink-2 tabular-nums">{cards.length}</span>
            </h3>
            <ul className="flex flex-col gap-2">
              {cards.length === 0 && <li className="rounded-lg border border-dashed border-line px-3 py-4 text-center text-caption text-ink-3">No tasks</li>}
              {cards.map((r) => {
                const s = summary(r);
                return (
                  <li key={r.id} className={cn("rounded-lg bg-glass p-3 shadow-card", movingId === r.id && pending && "opacity-60")}>
                    <button type="button" className="block w-full text-left text-body font-medium break-words text-ink outline-none hover:underline focus-visible:underline" onClick={() => onOpen(r.id)}>
                      {r.title}
                    </button>
                    {(showAssignee || s) && <p className="mt-0.5 truncate text-caption text-ink-3 tabular-nums">{[showAssignee ? r.assignee.name : null, s].filter(Boolean).join(" · ")}</p>}
                    <div className="mt-2 flex flex-wrap items-center gap-1.5 text-caption">
                      <PriorityChip priority={r.priority} />
                      <DueText dueDate={r.dueDate} due={r.due} />
                    </div>
                    {r.rights.work && (
                      <Select value={String(r.stage.id)} onValueChange={(v) => move(r.id, Number(v))} disabled={pending}>
                        <SelectTrigger size="sm" className="mt-2 w-full" aria-label={`Move "${r.title}" to another stage`}>
                          <span className="text-ink-3">Move to</span>
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          {setup.stages
                            .filter((st) => st.isActive || st.id === r.stage.id)
                            .map((st) => (
                            <SelectItem key={st.id} value={String(st.id)} disabled={!st.isActive}>
                              {st.name}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    )}
                  </li>
                );
              })}
            </ul>
          </section>
        );
      })}
    </div>
  );
}

