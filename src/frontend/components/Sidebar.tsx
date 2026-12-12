"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState, type ComponentType, type SVGProps } from "react";
import {
  LayoutDashboard,
  Users,
  UserPlus,
  AlertCircle,
  Clock,
  AlertTriangle,
  CreditCard,
  BarChart3,
  ReceiptText,
  Settings,
  LogOut,
  Dumbbell,
  Menu,
  X,
  ChevronsUpDown,
  QrCode,
  BadgeCheck,
  Fingerprint,
  MonitorSmartphone,
  Kanban,
  Award,
  Wallet,
  Network,
  UserCog,
  Activity,
  Banknote,
  ShieldCheck,
  Camera,
  ShoppingBasket,
  Lock,
} from "lucide-react";
import { cn } from "@/shared/utils";
import { logout } from "@/backend/actions/auth";
import BranchSwitcher, { type BranchOption } from "@/frontend/components/BranchSwitcher";
import { ROLE_LABELS, can, type Capability, type RoleValue } from "@/shared/permissions";
import type { FeatureFlag } from "@/backend/feature-flags";
import { PLAN_LABELS, requiredPlanFor } from "@/shared/plan-catalog";

type IconType = ComponentType<SVGProps<SVGSVGElement> & { className?: string }>;

interface NavLink {
  name: string;
  href: string;
  icon: IconType;
  /** Key into the live counters passed from the layout. */
  badge?: "deniedToday" | "leadsFollowUp";
  /** Hidden unless the signed-in role has this capability. */
  cap?: Capability;
  /** Hidden if this feature flag is disabled for the gym. */
  feature?: FeatureFlag;
}

interface NavSection {
  title: string;
  links: NavLink[];
}

const navigation: NavSection[] = [
  {
    title: "Main",
    links: [
      { name: "Chain HQ", href: "/hq", icon: Network, cap: "hq.view", feature: "multi_branch_hq" },
      { name: "Dashboard", href: "/", icon: LayoutDashboard },
      { name: "All Members", href: "/members", icon: Users },
      { name: "Add Member", href: "/members/new", icon: UserPlus },
      { name: "Expiring Soon", href: "/expiring-soon", icon: AlertTriangle },
    ],
  },
  {
    title: "Growth",
    links: [
      { name: "Retention Hub", href: "/retention", icon: Activity, cap: "desk.operate", feature: "retention_radar" },
      { name: "Leads CRM", href: "/leads", icon: Kanban, badge: "leadsFollowUp", feature: "leads_board" },
      { name: "Instagram ROI", href: "/marketing/instagram", icon: Camera, cap: "desk.operate", feature: "instagram_roi" },
      { name: "Trainers & PT", href: "/trainers", icon: Award, feature: "trainer_payroll" },
    ],
  },
  {
    title: "Access",
    links: [
      { name: "Access & Attendance", href: "/attendance", icon: Fingerprint, badge: "deniedToday" },
      { name: "Kiosk Mode", href: "/kiosk", icon: MonitorSmartphone },
    ],
  },
  {
    title: "Collections",
    links: [
      { name: "Shift Cash Close", href: "/cash-close", icon: Banknote, cap: "desk.operate", feature: "cash_drawer_close" },
      { name: "Counter POS", href: "/pos", icon: ShoppingBasket, cap: "desk.operate", feature: "micro_pos" },
      { name: "Unpaid Members", href: "/unpaid", icon: AlertCircle },
      { name: "Partially Paid", href: "/partially-paid", icon: Clock },
      { name: "Payment History", href: "/payments", icon: CreditCard },
      { name: "Tax Receipts", href: "/receipts", icon: ReceiptText },
    ],
  },
  {
    title: "Business",
    links: [
      { name: "Reports & Analytics", href: "/reports", icon: BarChart3, cap: "finance.view" },
      { name: "Monthly Profit & Loss", href: "/reports/profit-loss", icon: BarChart3, cap: "finance.view", feature: "profit_loss_erp" },
      { name: "Audit Trail", href: "/audit-log", icon: ShieldCheck, cap: "finance.view", feature: "audit_log_viewer" },
      { name: "Payroll", href: "/reports/trainers", icon: Wallet, cap: "payroll.view", feature: "trainer_payroll" },
    ],
  },
  {
    title: "Configuration",
    links: [
      { name: "Gym Settings", href: "/settings", icon: Settings, cap: "settings.manage" },
      { name: "Staff & Roles", href: "/staff", icon: UserCog, cap: "staff.manage" },
    ],
  },
];

const allHrefs = navigation.flatMap((s) => s.links.map((l) => l.href));

/** Longest nav href that prefixes the current path wins, so /members/new ≠ /members. */
function activeHref(pathname: string): string | null {
  let best: string | null = null;
  for (const href of allHrefs) {
    const matches = href === "/" ? pathname === "/" : pathname === href || pathname.startsWith(`${href}/`);
    if (matches && (!best || href.length > best.length)) best = href;
  }
  return best;
}

export interface SidebarGym {
  name: string;
  location: string | null;
  upiEnabled: boolean;
  gstRegistered: boolean;
  /** Denied gate attempts today — surfaced to the desk as a nav badge. */
  deniedToday: number;
  /** Leads needing follow-up today (new, trial due, trial attended). */
  leadsFollowUp: number;
}

function initials(name: string): string {
  return (
    name
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((w) => w[0]!.toUpperCase())
      .join("") || "G"
  );
}

function GymBadge({ gym, onNavigate, linkToSettings }: { gym: SidebarGym; onNavigate: () => void; linkToSettings: boolean }) {
  const cls =
    "group mx-3 mt-4 flex items-center gap-3 rounded-xl border border-slate-800 bg-slate-900/60 p-2.5 transition-colors" +
    (linkToSettings ? " hover:border-cyan-500/40 hover:bg-slate-900" : "");
  const inner = (
    <>
      <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-gradient-to-br from-cyan-500 to-emerald-500 text-sm font-bold text-slate-950 shadow-[0_0_20px_-4px_rgb(6_182_212/0.6)]">
        {initials(gym.name)}
      </div>
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-semibold text-slate-100">{gym.name}</p>
        <div className="mt-0.5 flex items-center gap-2 text-[11px] text-slate-400">
          {gym.location && <span className="truncate">{gym.location}</span>}
          <span
            className={cn("inline-flex items-center gap-0.5", gym.upiEnabled ? "text-emerald-400" : "text-amber-400")}
            title={gym.upiEnabled ? "UPI desk collections enabled" : "Add a UPI ID in settings"}
          >
            <QrCode className="h-3 w-3" aria-hidden="true" /> UPI
          </span>
          {gym.gstRegistered && (
            <span className="inline-flex items-center gap-0.5 text-cyan-400" title="GST registered">
              <BadgeCheck className="h-3 w-3" aria-hidden="true" /> GST
            </span>
          )}
        </div>
      </div>
      <ChevronsUpDown className="h-4 w-4 shrink-0 text-slate-500 group-hover:text-slate-300" aria-hidden="true" />
    </>
  );
  // Only roles that can manage settings get the shortcut to the gym profile.
  return linkToSettings ? (
    <Link prefetch={false} href="/settings" onClick={onNavigate} title="Gym profile & tenant settings" className={cls}>
      {inner}
    </Link>
  ) : (
    <div className={cls}>{inner}</div>
  );
}

function Brand() {
  return (
    <div className="flex items-center gap-2">
      <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-cyan-500/10 ring-1 ring-cyan-500/30">
        <Dumbbell className="h-4.5 w-4.5 text-cyan-400" aria-hidden="true" />
      </div>
      <span className="text-base font-bold tracking-tight text-slate-100">
        Fitness <span className="text-gradient-brand">Monitoring</span>
      </span>
    </div>
  );
}

export interface SidebarUser {
  name: string;
  role: RoleValue;
  /** Effective capabilities (role defaults + the gym's employee-access settings). */
  capabilities?: Capability[];
}

export interface SidebarBranches {
  organizationName: string | null;
  activeGymId: string;
  options: BranchOption[];
}

export function Sidebar({
  gym,
  user,
  branches,
  features,
  entitled,
  requiredPlans,
}: {
  gym: SidebarGym;
  user: SidebarUser;
  branches: SidebarBranches | null;
  features?: Record<FeatureFlag, boolean>;
  /** Layer-1 plan entitlement. Not entitled => shown as a locked entry (no access), never hidden. */
  entitled?: Record<FeatureFlag, boolean>;
  /** Live (Super-Admin edited) cheapest plan per module, for "included in ..." hints. */
  requiredPlans?: Partial<Record<FeatureFlag, string>>;
}) {
  const pathname = usePathname();
  // Role & feature flag masking: drop links (and then empty sections).
  const visibleNav = navigation
    .map((section) => ({
      ...section,
      links: section.links.filter((l) => {
        if (l.cap && !can(user, l.cap)) return false;
        if (l.feature && entitled && entitled[l.feature] === false) return true; // locked: still listed, with a lock
        if (l.feature && features && features[l.feature] === false) return false;
        return true;
      }),
    }))
    .filter((section) => section.links.length > 0);
  const [isOpen, setIsOpen] = useState(false);
  const current = activeHref(pathname);

  // Close the drawer whenever the route changes.
  const [lastPath, setLastPath] = useState(pathname);
  if (lastPath !== pathname) {
    setLastPath(pathname);
    setIsOpen(false);
  }

  // Lock background scroll + close on Escape while the mobile drawer is open.
  useEffect(() => {
    if (!isOpen) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setIsOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = prev;
      window.removeEventListener("keydown", onKey);
    };
  }, [isOpen]);

  const close = () => setIsOpen(false);

  const showBranches = Boolean(branches && branches.options.length > 1 && features?.multi_branch_hq !== false);

  const content = (
    <>
      <div className="flex h-16 shrink-0 items-center justify-between border-b border-slate-800/80 px-5">
        <Brand />
        <button
          type="button"
          onClick={close}
          className="rounded-md p-1.5 text-slate-400 hover:bg-slate-800 hover:text-white lg:hidden"
          aria-label="Close navigation"
        >
          <X className="h-5 w-5" aria-hidden="true" />
        </button>
      </div>

      {showBranches && branches ? (
        <BranchSwitcher branches={branches.options} activeGymId={branches.activeGymId} organizationName={branches.organizationName} />
      ) : (
        <GymBadge gym={gym} onNavigate={close} linkToSettings={can(user, "settings.manage")} />
      )}

      <nav className="flex-1 space-y-6 overflow-y-auto px-3 py-5" aria-label="Main navigation">
        {visibleNav.map((section) => (
          <div key={section.title}>
            <p className="px-3 pb-2 text-[10.5px] font-semibold uppercase tracking-[0.14em] text-slate-500">
              {section.title}
            </p>
            <ul className="space-y-0.5">
              {section.links.map((item) => {
                const isActive = current === item.href;
                const Icon = item.icon;
                if (item.feature && entitled && entitled[item.feature] === false) {
                  const plan = requiredPlans?.[item.feature] ?? PLAN_LABELS[requiredPlanFor(item.feature)];
                  return (
                    <li key={item.href}>
                      <Link prefetch={false}
                        href={`/locked?feature=${item.feature}`}
                        onClick={close}
                        title={`Locked - included in ${plan}`}
                        className="flex items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium text-slate-400 hover:bg-slate-800/30"
                      >
                        <Icon className="h-[18px] w-[18px] shrink-0 text-slate-500" aria-hidden="true" />
                        <span className="min-w-0 flex-1">
                          <span className="block truncate">{item.name}</span>
                          <span className="flex items-center gap-1 text-[11px] font-normal text-slate-400">
                            <Lock className="h-3 w-3" aria-hidden="true" />{plan}
                          </span>
                        </span>
                      </Link>
                    </li>
                  );
                }
                return (
                  <li key={item.href}>
                    <Link prefetch={false}
                      href={item.href}
                      onClick={close}
                      aria-current={isActive ? "page" : undefined}
                      className={cn(
                        "group relative flex items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium transition-all",
                        isActive
                          ? "bg-gradient-to-r from-cyan-500/15 to-transparent text-white"
                          : "text-slate-400 hover:bg-slate-800/50 hover:text-slate-100",
                      )}
                    >
                      {/* Glowing active indicator bar */}
                      <span
                        aria-hidden="true"
                        className={cn(
                          "absolute inset-y-1.5 left-0 w-[3px] rounded-r-full transition-all",
                          isActive
                            ? "bg-cyan-400 shadow-[0_0_12px_2px_rgb(34_211_238/0.7)]"
                            : "bg-transparent group-hover:bg-slate-600",
                        )}
                      />
                      <Icon
                        className={cn(
                          "h-[18px] w-[18px] shrink-0 transition-colors",
                          isActive ? "text-cyan-400" : "text-slate-500 group-hover:text-slate-300",
                        )}
                        aria-hidden="true"
                      />
                      <span className="truncate">{item.name}</span>
                      {item.badge && gym[item.badge] > 0 && (
                        <span
                          className={cn(
                            "ml-auto inline-flex h-5 min-w-5 items-center justify-center rounded-full px-1.5 text-[11px] font-bold",
                            item.badge === "deniedToday" ? "bg-rose-500 text-white" : "bg-amber-400 text-slate-950",
                          )}
                          title={
                            item.badge === "deniedToday"
                              ? `${gym[item.badge]} denied entry attempt(s) today`
                              : `${gym[item.badge]} lead(s) to follow up today`
                          }
                        >
                          {gym[item.badge]}
                        </span>
                      )}
                    </Link>
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
      </nav>

      <div className="shrink-0 border-t border-slate-800/80 p-3">
        <div className="mb-2 flex items-center gap-2 px-3">
          <div className="min-w-0 flex-1">
            <p className="truncate text-xs font-medium text-slate-300">{user.name}</p>
            <p className="text-[10.5px] tracking-wider text-slate-500 uppercase">{ROLE_LABELS[user.role]}</p>
          </div>
        </div>
        <form action={logout}>
          <button
            type="submit"
            className="flex w-full items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium text-slate-400 transition-colors hover:bg-rose-500/10 hover:text-rose-400"
          >
            <LogOut className="h-[18px] w-[18px]" aria-hidden="true" />
            Logout
          </button>
        </form>
      </div>
    </>
  );

  return (
    <>
      {/* Mobile top bar */}
      <header className="glass sticky top-0 z-40 flex h-14 items-center justify-between border-x-0 border-t-0 px-4 lg:hidden">
        <Brand />
        <div className="flex items-center gap-2">
          <span className="max-w-[9rem] truncate rounded-full border border-slate-700 bg-slate-900/80 px-2.5 py-1 text-[11px] font-medium text-slate-300">
            {gym.name}
          </span>
          <button
            type="button"
            onClick={() => setIsOpen(true)}
            className="rounded-md p-2 text-slate-300 hover:bg-slate-800 hover:text-white"
            aria-label="Open navigation"
            aria-expanded={isOpen}
            aria-controls="mobile-sidebar"
          >
            <Menu className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>
      </header>

      {/* Mobile slide-over */}
      <div
        className={cn("fixed inset-0 z-50 lg:hidden", isOpen ? "pointer-events-auto" : "pointer-events-none")}
        aria-hidden={!isOpen}
      >
        <div
          className={cn(
            "absolute inset-0 bg-slate-950/70 backdrop-blur-sm transition-opacity duration-300",
            isOpen ? "opacity-100" : "opacity-0",
          )}
          onClick={close}
        />
        <aside
          id="mobile-sidebar"
          role="dialog"
          aria-modal="true"
          aria-label="Navigation"
          className={cn(
            "absolute inset-y-0 left-0 flex w-72 max-w-[85vw] flex-col border-r border-slate-800 bg-sidebar text-sidebar-foreground shadow-2xl transition-transform duration-300 ease-out",
            isOpen ? "translate-x-0" : "-translate-x-full",
          )}
          inert={!isOpen}
        >
          {content}
        </aside>
      </div>

      {/* Desktop rail */}
      <aside className="hidden border-r border-slate-800/80 bg-sidebar/95 text-sidebar-foreground lg:fixed lg:inset-y-0 lg:flex lg:w-64 lg:flex-col">
        {content}
      </aside>
    </>
  );
}
