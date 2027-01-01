"use client";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  Sun,
  CalendarDays,
  ChartNoAxesCombined,
  BookHeart,
  UserRound,
  ChevronDown,
  LogOut,
  Download,
} from "lucide-react";

export type Athlete = { id: string; displayName: string; name: string; timezone: string };
const nav = [
  ["/today", "Today", Sun],
  ["/plan", "Plan", CalendarDays],
  ["/progress", "Progress", ChartNoAxesCombined],
  ["/stamps", "Stamps", BookHeart],
  ["/athlete", "Profile", UserRound],
] as const;
export function AppShell({
  athletes,
  athleteId,
  onAthlete,
  children,
}: {
  athletes: Athlete[];
  athleteId: string;
  onAthlete: (id: string) => void;
  children: React.ReactNode;
}) {
  const pathname = usePathname();
  const router = useRouter();
  const selected = athletes.find((a) => a.id === athleteId);
  async function logout() {
    await fetch("/api/auth/logout", { method: "POST" });
    router.replace("/login");
    router.refresh();
  }
  return (
    <div className="app">
      <header className="topbar">
        <Link className="brand" href="/today">
          <span className="brand-mark" />
          Coach
        </Link>
        <nav className="bottom-nav" aria-label="Primary">
          {nav.map(([href, label, Icon]) => {
            const active = href === pathname || (pathname === "/workout" && href === "/today");
            return (
              <Link
                key={href}
                href={href}
                className={active ? "active" : ""}
                aria-current={active ? "page" : undefined}
              >
                <Icon size={19} strokeWidth={1.8} />
                {label}
              </Link>
            );
          })}
        </nav>
        <div className="athlete-switch">
          {!!athletes.length && (
            <label className="person">
              <span className="avatar">{selected?.displayName.slice(0, 1).toUpperCase()}</span>
              <span>{selected?.displayName ?? "Choose"}</span>
              <ChevronDown size={15} />
              <select
                aria-label="Active athlete"
                value={athleteId}
                onChange={(e) => onAthlete(e.target.value)}
              >
                <option value="" disabled>
                  Select athlete
                </option>
                {athletes.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.displayName}
                  </option>
                ))}
              </select>
            </label>
          )}
          <button className="plain signout" onClick={logout} aria-label="Sign out" title="Sign out">
            <LogOut size={18} />
          </button>
        </div>
      </header>
      <main>{children}</main>
      {pathname === "/athlete" && athleteId && (
        <footer className="export">
          <a
            className="button ghost"
            href={`/api/v1/diagnostic-export?athleteId=${encodeURIComponent(athleteId)}`}
            aria-label="Download athlete diagnostic export"
          >
            <Download size={16} />
            Download diagnostic export
          </a>
        </footer>
      )}
    </div>
  );
}
