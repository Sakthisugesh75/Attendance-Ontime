import { ArrowLeft } from "lucide-react";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { getSetting } from "@/lib/settings";

export const metadata = { title: "Privacy policy" };
export const dynamic = "force-dynamic";

/**
 * Public privacy policy for the website and the Attendance Desk mobile app (open to everyone, as
 * the Play Store requires). Describes only what the code actually collects.
 */
export default async function PrivacyPage() {
  const company = await getSetting("company");
  const who = company.name && company.name !== "My Company" ? company.name : "your employer";
  const sections: { title: string; body: React.ReactNode }[] = [
    {
      title: "Who looks after your data",
      body: (
        <>
          Attendance Desk is run by {who} to record working time. {who === "your employer" ? "Your employer" : who} decides what is recorded and who can see it. Questions and
          requests go to your HR team.
        </>
      ),
    },
    {
      title: "What is recorded",
      body: (
        <ul className="list-disc space-y-1.5 pl-5 marker:text-ink-3">
          <li>Your account: name, employee code, phone number, email, role and team.</li>
          <li>Punches: the time the server received each punch in and out.</li>
          <li>
            Location: only at the moment you punch (or open the HR pages, if your role must be at the office), to check you are at an office. The app does not track you in the
            background.
          </li>
          <li>The internet address your request came from, used to recognise the office Wi-Fi.</li>
          <li>A selfie with each punch, only if your company has switched this on.</li>
          <li>Leave and other requests, daily work reports and any files you attach to them.</li>
          <li>For the app: the phone model, Android version, app version and an app install code, so your account works on one phone only.</li>
          <li>An activity log of sign-ins and changes, for security.</li>
        </ul>
      ),
    },
    {
      title: "What is not done",
      body: "No advertising, no selling or sharing of your data with advertisers, and no third-party analytics or tracking in the app.",
    },
    {
      title: "Who can see it",
      body: "You see your own records. Your managers and HR see the records of the people they are responsible for, as set by the roles in the system.",
    },
    {
      title: "How it is protected",
      body: "Everything travels over an encrypted (https) connection. Passwords are stored only as secure hashes. The app keeps its sign-in in the phone's protected storage (Android Keystore), and it can be locked with your fingerprint.",
    },
    {
      title: "How long it is kept",
      body: "Attendance records are kept as long as your employer needs them for payroll and the law. Office network checks are deleted after 7 days.",
    },
    {
      title: "Your choices",
      body: "You can refuse location or camera access in your phone's settings; punching then works only where your company allows it (for example on the office Wi-Fi or on an approved work-from-home day). To see, correct or delete your data, ask your HR team. Signing out of the app removes its sign-in from the phone; uninstalling removes everything the app stored.",
    },
  ];

  return (
    <div className="space-y-6">
      <div className="space-y-1.5 text-center">
        <h1 className="text-[30px] leading-9 font-medium tracking-[-0.02em] text-ink">Privacy policy</h1>
        <p className="text-body text-ink-3">Attendance Desk website and mobile app</p>
      </div>
      {sections.map((s) => (
        <section key={s.title} className="space-y-2">
          <h2 className="text-title-3 text-ink">{s.title}</h2>
          <div className="text-body text-ink-2">{s.body}</div>
        </section>
      ))}
      <Button asChild variant="ghost" className="w-full">
        <Link href="/login">
          <ArrowLeft aria-hidden />
          Back to sign in
        </Link>
      </Button>
    </div>
  );
}
