import { ListChecks } from "lucide-react";
import { EmptyState, PageHeader, Panel } from "@/components/layout/page-header";
import { TasksView } from "@/components/tasks/tasks-view";
import { hasPermission, requireUser } from "@/lib/session";
import { assignContext, ensureTaskDefaults, hasGivenTasks, listDeletedTasks, listRecurrences, listTasks, tabCounts, taskDetail, taskSetup } from "@/lib/tasks/queries";
import { taskListParams, type TaskView } from "@/lib/validations/tasks";

export const metadata = { title: "Tasks" };

export default async function TasksPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const user = await requireUser();
  const sp = await searchParams;
  const params = taskListParams.parse(sp);
  const hasEmployee = !!user.employeeId;
  const manages = hasPermission(user, "tasks.manage");

  if (!hasEmployee && !manages) {
    return (
      <div className="space-y-6">
        <PageHeader title="Tasks" />
        <Panel>
          <EmptyState icon={ListChecks} title="Not linked to an employee record">
            Ask HR to link your sign-in to your employee record to see and give tasks.
          </EmptyState>
        </Panel>
      </div>
    );
  }

  // One round for what the tabs depend on (the setup lists ride along), then one for the lists.
  await ensureTaskDefaults();
  const [ctx, gaveAny, setup] = await Promise.all([assignContext(user), hasGivenTasks(user), taskSetup()]);
  const gave = ctx.assignsOthers || gaveAny;
  const tabs: (TaskView | "deleted")[] = [
    ...(hasEmployee ? (["mine"] as const) : []),
    ...(gave ? (["given"] as const) : []),
    ...(ctx.assignsOthers || manages ? (["team"] as const) : []),
    ...(ctx.assignsOthers || manages ? (["recurring"] as const) : []),
    ...(manages ? (["setup"] as const) : []),
    // Task admins: deleted tasks, to restore or remove for good (?view=deleted).
    ...(manages ? (["deleted"] as const) : []),
  ];
  const asked = sp.view === "deleted" ? "deleted" : params.view;
  const view = tabs.includes(asked) ? asked : tabs[0]!;
  const listViews = tabs.filter((t): t is "mine" | "given" | "team" => t === "mine" || t === "given" || t === "team");
  const isList = view === "mine" || view === "given" || view === "team";
  const detailId = Number(sp.id);

  const [counts, rows, recurrences, detail, deleted] = await Promise.all([
    tabCounts(user, ctx, listViews),
    isList ? listTasks(user, ctx, view, params) : null,
    view === "recurring" ? listRecurrences(user, ctx) : null,
    Number.isInteger(detailId) && detailId > 0 ? taskDetail(user, ctx, detailId) : null,
    view === "deleted" ? listDeletedTasks(user, ctx, params.q) : null,
  ]);

  return (
    <TasksView
      view={view}
      tabs={tabs}
      params={params}
      counts={counts}
      rows={rows}
      setup={setup}
      people={ctx.people}
      meId={user.employeeId}
      canCreate={ctx.people.length > 0}
      recurrences={recurrences}
      deleted={deleted}
      detail={detail}
      openNew={sp.new !== undefined && ctx.people.length > 0}
    />
  );
}
