import { useEffect, useState, type ReactNode } from "react";
import {
  Bell,
  ChevronLeft,
  ChevronsUpDown,
  KeyRound,
  Lock,
  LogOut,
  Monitor,
  Moon,
  Search as SearchIcon,
  Sun,
} from "lucide-react";
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuBadge,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarMenuSub,
  SidebarMenuSubButton,
  SidebarMenuSubItem,
  SidebarProvider,
  SidebarRail,
  SidebarTrigger,
  useSidebar,
} from "@/shared/ui/sidebar";
import { Button } from "@/shared/ui/button";
import { Separator } from "@/shared/ui/separator";
import { Popover, PopoverContent, PopoverTrigger } from "@/shared/ui/popover";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/shared/ui/dropdown-menu";
import {
  Breadcrumb,
  BreadcrumbItem,
  BreadcrumbLink,
  BreadcrumbList,
  BreadcrumbPage,
  BreadcrumbSeparator,
} from "@/shared/ui/breadcrumb";
import { useEmergency } from "../ui/License";
import { isPaused, request } from "../api/client";
import type { AlertSummary } from "../api/generated";
import { useTheme, type ThemePref } from "../theme";
import { plural } from "../format/text";
import { CommandSearch } from "./Search";
import { BackupStatus } from "./BackupIndicator";
import { hasScreens, type Group, type Screen } from "./navigation";
import { cn } from "../ui/utils";

export type Crumb = { label: string; go?: () => void };

const roleLabel = (role: string) =>
  role === "super_admin"
    ? "Super Admin"
    : role.charAt(0).toUpperCase() + role.slice(1).replaceAll("_", " ");

/** Alert counts for the bell and the Today item, refreshed every minute and after a save. */
function useAlerts(enabled: boolean, current?: Screen) {
  const [summary, setSummary] = useState<AlertSummary>();
  useEffect(() => {
    if (!enabled) return;
    let sequence = 0;
    const load = () => {
      // Skipped while the screen is locked.
      if (isPaused()) return;
      const n = ++sequence;
      request<AlertSummary>("/alerts/summary")
        .then((r) => {
          if (n === sequence) setSummary(r.data);
        })
        .catch(() => {
          if (n === sequence) setSummary(undefined);
        });
    };
    load();
    const interval = setInterval(load, 60000);
    let pending: number | undefined;
    function changed() {
      window.clearTimeout(pending);
      pending = window.setTimeout(load, 300);
    }
    window.addEventListener("records-changed", changed);
    return () => {
      sequence++;
      clearInterval(interval);
      window.clearTimeout(pending);
      window.removeEventListener("records-changed", changed);
    };
  }, [enabled, current]);
  return summary;
}

function AlertsBell({
  summary,
  review,
}: {
  summary?: AlertSummary;
  review: (target?: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const count = summary?.total_count ?? 0;
  const name = !summary
    ? "Alerts, unavailable"
    : count
      ? "Alerts, " + count + (count === 1 ? " needs" : " need") + " attention"
      : "Alerts, nothing needs attention";
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          variant="ghost"
          size="icon"
          className="relative size-9"
          aria-label={name}
        >
          <Bell className="size-[18px]" aria-hidden />
          {count > 0 && (
            <span
              aria-hidden
              className="absolute top-2 right-2 size-2 rounded-full bg-danger ring-2 ring-background"
            />
          )}
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-80 p-0">
        <div className="border-b px-4 py-3 font-semibold">
          {!summary
            ? "Alerts are unavailable right now"
            : count
              ? plural(count, "thing needs", "things need") + " attention"
              : "Nothing needs attention"}
        </div>
        {summary && summary.preview.length > 0 && (
          <ul className="max-h-80 overflow-auto">
            {summary.preview.map((x) => (
              <li key={x.target}>
                <button
                  type="button"
                  className="block w-full px-4 py-2.5 text-left hover:bg-accent focus-visible:bg-accent focus-visible:outline-none"
                  onClick={() => {
                    setOpen(false);
                    review(x.target);
                  }}
                >
                  <span className="block text-sm font-semibold">{x.title}</span>
                  <span
                    className={
                      "block text-sm " +
                      (x.severity === "critical"
                        ? "text-danger"
                        : x.severity === "warning"
                          ? "text-warn"
                          : "text-muted-foreground")
                    }
                  >
                    {x.detail ||
                      (x.severity === "critical"
                        ? "Needs action now"
                        : x.severity === "warning"
                          ? "Due today or running low"
                          : "Coming up")}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
        <div className="border-t px-4 py-2.5">
          <Button
            variant="link"
            className="h-auto p-0"
            onClick={() => {
              setOpen(false);
              review();
            }}
          >
            Open today's list
          </Button>
        </div>
      </PopoverContent>
    </Popover>
  );
}

const themeItems: { value: ThemePref; label: string; icon: typeof Sun }[] = [
  { value: "light", label: "Light", icon: Sun },
  { value: "dark", label: "Dark", icon: Moon },
  { value: "system", label: "Same as Windows", icon: Monitor },
];

import { Appearance, useAppearance } from "../appearance";
import { CircleHelp, Type } from "lucide-react";
import { Help, listSearch, wantsListSearch } from "./Help";
function UserMenu({
  appearance,
  help,
  username,
  role,
  password,
  lock,
  signOut,
}: {
  appearance: () => void;
  help: () => void;
  username: string;
  role: string;
  password: () => void;
  lock: () => void;
  signOut: () => void;
}) {
  const { pref, setPref } = useTheme();
  const { setOpenMobile } = useSidebar();
  const emergency = useEmergency();
  const initials = username.slice(0, 2).toUpperCase();
  const label = roleLabel(role);
  const then = (run: () => void) => () => {
    setOpenMobile(false);
    run();
  };
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          id="user-menu"
          className="flex w-full items-center gap-2 rounded-md p-1.5 text-left outline-none hover:bg-sidebar-accent focus-visible:ring-2 focus-visible:ring-sidebar-ring group-data-[collapsible=icon]:justify-center group-data-[collapsible=icon]:p-0"
          aria-label={"Account menu, " + username + ", " + label}
        >
          <span
            aria-hidden
            className="flex size-8 shrink-0 items-center justify-center rounded-full bg-muted text-xs font-semibold text-muted-foreground ring-1 ring-image-border ring-inset"
          >
            {initials}
          </span>
          <span className="min-w-0 flex-1 group-data-[collapsible=icon]:hidden">
            <span className="block truncate text-sm font-medium">
              {username}
            </span>
            <span className="block truncate text-caption text-muted-foreground">
              {label}
            </span>
          </span>
          <ChevronsUpDown
            className="size-4 text-muted-foreground group-data-[collapsible=icon]:hidden"
            aria-hidden
          />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent side="top" align="start" className="w-60">
        <DropdownMenuLabel className="font-normal">
          <div className="text-sm font-semibold">{username}</div>
          <div className="text-caption text-muted-foreground">{label}</div>
        </DropdownMenuLabel>
        <DropdownMenuSeparator />
        <DropdownMenuLabel className="pb-1 text-caption font-medium text-muted-foreground">
          Theme
        </DropdownMenuLabel>
        <DropdownMenuRadioGroup
          value={pref}
          onValueChange={(v) => setPref(v as ThemePref)}
        >
          {themeItems.map((t) => (
            <DropdownMenuRadioItem
              key={t.value}
              value={t.value}
              onSelect={(e) => e.preventDefault()}
            >
              <t.icon className="size-4 text-muted-foreground" aria-hidden />
              {t.label}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
        <DropdownMenuSeparator />
        <DropdownMenuGroup>
          {!emergency && (
            <DropdownMenuItem onSelect={then(password)}>
              <KeyRound className="size-4" aria-hidden />
              Change password
            </DropdownMenuItem>
          )}
          <DropdownMenuItem onSelect={then(appearance)}>
            <Type className="size-4" aria-hidden /> Appearance
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={then(help)}>
            <CircleHelp className="size-4" aria-hidden /> Keyboard shortcuts and
            help
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={then(lock)}>
            <Lock className="size-4" aria-hidden />
            Lock screen
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={then(signOut)}>
            <LogOut className="size-4" aria-hidden />
            Sign out
          </DropdownMenuItem>
        </DropdownMenuGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function AppSidebar({
  appearance,
  brand,
  groups,
  current,
  navigate,
  attention,
  user,
}: {
  brand: ReactNode;
  groups: Group[];
  current?: Screen;
  navigate: (s: Screen) => void;
  attention: number;
  appearance: () => void;
  user: ReactNode;
}) {
  const { isMobile, setOpenMobile, state } = useSidebar();
  // Names appear as tooltips only on the icon rail. A hidden tooltip would
  // otherwise take the first Escape meant for the narrow-screen menu.
  const rail = state === "collapsed" && !isMobile;
  return (
    <Sidebar collapsible="icon">
      <SidebarHeader className="px-3 pt-4 pb-2">{brand}</SidebarHeader>
      <SidebarContent>
        <nav aria-label="Main navigation">
          <SidebarGroup>
            <SidebarMenu className="gap-0.5">
              {groups.map((g) => {
                const active = g.items.some((i) => i.id === current);
                const listed = hasScreens(g.name);
                return (
                  <SidebarMenuItem key={g.name}>
                    <SidebarMenuButton
                      isActive={active}
                      tooltip={rail ? g.name : undefined}
                      data-nav-group={g.name}
                      aria-current={
                        active && !listed ? "page" : active ? "true" : undefined
                      }
                      className="h-9 text-body data-[active=true]:font-semibold"
                      onClick={() => {
                        if (current !== g.items[0].id) navigate(g.items[0].id);
                        if (isMobile) setOpenMobile(false);
                      }}
                    >
                      <g.icon aria-hidden />
                      <span>{g.name}</span>
                    </SidebarMenuButton>
                    {g.name === "Home" && attention > 0 && (
                      <SidebarMenuBadge
                        className="font-semibold text-danger peer-data-[active=true]/menu-button:text-danger"
                        aria-hidden
                      >
                        {attention}
                      </SidebarMenuBadge>
                    )}
                    {listed && active && (
                      <SidebarMenuSub>
                        {g.items
                          .filter((i) => !i.unlisted || i.id === current)
                          .map((i) => (
                            <SidebarMenuSubItem key={i.id}>
                              <SidebarMenuSubButton
                                asChild
                                isActive={current === i.id}
                                className="h-8 text-sm"
                              >
                                <button
                                  type="button"
                                  data-nav-screen={i.id}
                                  aria-current={
                                    current === i.id ? "page" : undefined
                                  }
                                  className="w-full"
                                  onClick={() => {
                                    navigate(i.id);
                                    setOpenMobile(false);
                                  }}
                                >
                                  {i.label}
                                </button>
                              </SidebarMenuSubButton>
                            </SidebarMenuSubItem>
                          ))}
                        {g.name === "Settings" && (
                          <SidebarMenuSubItem>
                            <SidebarMenuSubButton
                              asChild
                              className="h-8 text-sm"
                            >
                              <button
                                type="button"
                                className="w-full"
                                onClick={() => {
                                  setOpenMobile(false);
                                  appearance();
                                }}
                              >
                                Appearance
                              </button>
                            </SidebarMenuSubButton>
                          </SidebarMenuSubItem>
                        )}
                      </SidebarMenuSub>
                    )}
                  </SidebarMenuItem>
                );
              })}
            </SidebarMenu>
          </SidebarGroup>
        </nav>
      </SidebarContent>
      <SidebarFooter className="p-2">
        <Separator className="mb-1 group-data-[collapsible=icon]:hidden" />
        {user}
      </SidebarFooter>
      <SidebarRail />
    </Sidebar>
  );
}

/** The narrow-screen menu closes when Ctrl+K opens, so search results are never behind it. */
function ClosesMenu({ when }: { when: boolean }) {
  const { setOpenMobile } = useSidebar();
  useEffect(() => {
    if (when) setOpenMobile(false);
  }, [when, setOpenMobile]);
  return null;
}

function NavTrigger() {
  const { isMobile, open } = useSidebar();
  return (
    <SidebarTrigger
      className="size-9"
      aria-label={
        isMobile
          ? "Open navigation"
          : open
            ? "Collapse navigation"
            : "Expand navigation"
      }
    />
  );
}

export function Shell({
  brand,
  username,
  role,
  groups,
  current,
  navigate,
  trail,
  back,
  search,
  signOut,
  password,
  lock,
  strips,
  userId,
  children,
}: {
  brand: ReactNode;
  username: string;
  role: string;
  groups: Group[];
  current?: Screen;
  navigate: (s: Screen) => void;
  /** Where the user is: destination, screen, then the open record. */
  trail: Crumb[];
  /** Contextual back action on detail and form screens. */
  back?: Crumb;
  /** Whether this account may search patients. */
  search: boolean;
  signOut: () => void;
  password: () => void;
  lock: () => void;
  /** App-wide notices under the header (Review, licence, updates). */
  strips?: ReactNode;
  userId: string;
  children: ReactNode;
}) {
  const preferences = useAppearance(userId);
  // The breadcrumb only adds wayfinding below a list (Patients > Ayesha Bibi): a
  // top-level screen keeps just its own title, which the sidebar already shows.
  const crumbs =
    trail.length > 0 && !trail[trail.length - 1].go
      ? trail.filter((c, i) => c.go || i === trail.length - 1)
      : [];
  const [show, setShow] = useState(false);
  const [helping, setHelping] = useState(false);
  const [palette, setPalette] = useState(false);
  const enabled = groups.some((g) => g.items.some((i) => i.id === "alerts"));
  const summary = useAlerts(enabled, current);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (wantsListSearch(e)) {
        const box = listSearch();
        if (box) {
          e.preventDefault();
          box.focus();
          box.select();
        }
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setPalette((o) => !o);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  // The bell opens Today's list (the alerts list when this account has no Today).
  const review = (target?: string) => {
    navigate(
      groups.some((g) => g.items.some((i) => i.id === "today"))
        ? "today"
        : "alerts",
    );
    if (target)
      window.dispatchEvent(new CustomEvent("alert-target", { detail: target }));
  };
  return (
    <SidebarProvider>
      <Appearance open={show} onOpenChange={setShow} {...preferences} />
      <Help open={helping} onOpenChange={setHelping} />
      <AppSidebar
        appearance={() => setShow(true)}
        brand={brand}
        groups={groups}
        current={current}
        navigate={navigate}
        attention={enabled ? (summary?.critical_count ?? 0) : 0}
        user={
          <UserMenu
            appearance={() => setShow(true)}
            help={() => setHelping(true)}
            username={username}
            role={role}
            password={password}
            lock={lock}
            signOut={signOut}
          />
        }
      />
      <div
        data-slot="sidebar-inset"
        className="relative flex min-w-0 w-full flex-1 flex-col bg-background"
      >
        <header className="app-header sticky top-0 z-20 flex h-14 shrink-0 items-center gap-3 border-b bg-background px-4">
          <NavTrigger />
          <Separator orientation="vertical" className="h-5!" />
          {crumbs.length > 0 && (
            <Breadcrumb className="min-w-0 flex-1 max-lg:hidden">
              <BreadcrumbList className="flex-nowrap">
                {crumbs.map((c, i) => [
                  // The separator is its own list item beside the crumb, not inside it.
                  i > 0 && <BreadcrumbSeparator key={"s" + i} />,
                  <BreadcrumbItem
                    key={i}
                    className={
                      i === crumbs.length - 1
                        ? "min-w-0"
                        : "shrink-0 whitespace-nowrap"
                    }
                  >
                    {i === crumbs.length - 1 ? (
                      <BreadcrumbPage className="truncate">
                        {c.label}
                      </BreadcrumbPage>
                    ) : c.go ? (
                      <BreadcrumbLink asChild>
                        <button type="button" onClick={c.go}>
                          {c.label}
                        </button>
                      </BreadcrumbLink>
                    ) : (
                      <span className="truncate">{c.label}</span>
                    )}
                  </BreadcrumbItem>,
                ])}
              </BreadcrumbList>
            </Breadcrumb>
          )}
          <button
            type="button"
            onClick={() => setPalette(true)}
            aria-keyshortcuts="Control+K"
            className="flex h-9 min-w-0 flex-1 items-center gap-2 rounded-md border bg-muted/50 px-3 text-left text-sm text-muted-foreground transition-colors hover:bg-muted sm:max-w-sm lg:ml-auto lg:w-72 lg:flex-none lg:shrink-0"
          >
            <SearchIcon className="size-4 shrink-0" aria-hidden />
            <span className="flex-1 truncate">
              {search ? "Search patients" : "Go to a screen"}
            </span>
            <span className="hidden text-caption text-muted-foreground sm:inline">
              Ctrl+K
            </span>
          </button>
          <div className="ml-auto flex items-center gap-1 lg:ml-0">
            {enabled && <AlertsBell summary={summary} review={review} />}
            <BackupStatus
              settings={
                groups.some((g) => g.items.some((i) => i.id === "backups"))
                  ? () => navigate("backups")
                  : undefined
              }
            />
          </div>
        </header>
        <div className="app-strips">{strips}</div>
        <div className="contents">
          <main
            className={cn(
              "workspace-main w-full min-w-0 flex-1 px-8 pt-6 pb-12 max-md:px-4 max-md:pt-4",
              // Home is a dashboard of side-by-side cards and uses the full width.
              current === "home" ? "max-w-none" : "max-w-6xl",
            )}
          >
            {back && (
              <Button variant="outline" className="mb-4" onClick={back.go}>
                <ChevronLeft aria-hidden />
                {back.label}
              </Button>
            )}
            {children}
          </main>
        </div>
      </div>
      <ClosesMenu when={palette} />
      <CommandSearch
        open={palette}
        onOpenChange={setPalette}
        patients={search}
        groups={groups}
        navigate={navigate}
      />
    </SidebarProvider>
  );
}
