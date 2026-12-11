import { PageHeader } from "@/components/layout/page-header";
import { BackupSection } from "@/components/settings/backup-section";
import { BranchesSection } from "@/components/settings/branches-section";
import { MobileAppSection } from "@/components/settings/mobile-app-section";
import { PhoneWebCard } from "@/components/settings/phone-web-card";
import { ExportFormatSection } from "@/components/settings/export-format-section";
import { ReportFormsSection } from "@/components/settings/report-forms-section";
import { requestIp } from "@/lib/audit";
import { listBackups } from "@/lib/backup";
import { androidApp } from "@/lib/mobile-app";
import { CompanySection } from "@/components/settings/company-section";
import { LeaveTypesSection } from "@/components/settings/leave-types-section";
import { OrganisationSection } from "@/components/settings/organisation-section";
import { PoliciesSection } from "@/components/settings/policies-section";
import { PunchingSection } from "@/components/settings/punching-section";
import { SettingsNav } from "@/components/settings/settings-nav";
import { ShiftsSection } from "@/components/settings/shifts-section";
import { WorkingWeekSection } from "@/components/settings/working-week-section";
import { can } from "@/lib/access/permissions";
import { requirePermission, type SessionUser } from "@/lib/session";
import { SETTINGS_TABS, settingsTabSchema, type SettingsTab } from "@/lib/validations/settings";
import { branchesData, companyData, phoneWebData, phoneWebPeopleData, exportFormatData, reportFormsData, leaveTypesData, organisationData, policiesData, punchingData, shiftsData, workingWeekData } from "./data";

export const metadata = { title: "Settings" };

/** The stored Android app, including a file staff can't use, so Settings can say why, and each role's phone browser rule. */
async function mobileApp(user: SessionUser) {
  const [app, roles, people] = await Promise.all([androidApp({ includeBroken: true }), phoneWebData(), phoneWebPeopleData(user)]);
  return { app, problem: app?.problem ?? null, roles, people };
}

async function Section({ tab, user }: { tab: SettingsTab; user: SessionUser }) {
  const { isSuperAdmin } = user;
  switch (tab) {
    case "report-forms":
      return <ReportFormsSection data={await reportFormsData()} />;
    case "exports":
      return <ExportFormatSection data={await exportFormatData()} />;
    case "mobile-app": {
      const { app, problem, roles, people } = await mobileApp(user);
      return (
        <div className="space-y-6 lg:space-y-8">
          <PhoneWebCard roles={roles} people={people} isSuperAdmin={isSuperAdmin} />
          <MobileAppSection app={app} problem={problem} />
        </div>
      );
    }
    case "backup":
      return <BackupSection backups={isSuperAdmin ? await listBackups() : []} isSuperAdmin={isSuperAdmin} />;
    case "company":
      return <CompanySection company={await companyData()} />;
    case "working-week":
      return <WorkingWeekSection data={await workingWeekData()} />;
    case "shifts":
      return <ShiftsSection shifts={await shiftsData()} />;
    case "leave-types":
      return <LeaveTypesSection data={await leaveTypesData()} />;
    case "policies":
      return <PoliciesSection {...await policiesData()} />;
    case "branches":
      return <BranchesSection branches={await branchesData()} myIp={await requestIp()} />;
    case "punching":
      return <PunchingSection values={await punchingData()} />;
    case "organisation": {
      const d = await organisationData();
      return <OrganisationSection departments={d.departments} designations={d.designations} />;
    }
  }
}

export default async function SettingsPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const user = await requirePermission("settings.manage", "mobile.manage");
  // "Phone app rules" alone (no company settings) opens only the Mobile app tab.
  const full = can(user, "settings.manage");
  const tab = full ? settingsTabSchema.parse((await searchParams).tab) : "mobile-app";
  const label = SETTINGS_TABS.find((t) => t.key === tab)!.label;

  return (
    <div className="space-y-6 lg:space-y-8">
      <PageHeader eyebrow={`Admin · ${label}`} title="Settings" description="Company details and the rules every attendance calculation follows. Changes are recorded in the audit log." />
      <div className="grid gap-6 lg:grid-cols-[13.5rem_minmax(0,1fr)] lg:gap-8">
        <SettingsNav active={tab} only={full ? undefined : ["mobile-app"]} />
        <div key={tab} className="rise min-w-0">
          <Section tab={tab} user={user} />
        </div>
      </div>
    </div>
  );
}
