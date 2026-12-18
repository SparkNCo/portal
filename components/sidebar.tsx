"use client";

import { useEffect, useState, type ReactNode } from "react";
import Link from "next/link";
import { useParams, usePathname, useRouter, useSearchParams } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import { cn, safeDecodeURIComponent } from "@/lib/utils";
import {
  LayoutDashboard,
  Code2,
  Map,
  Settings,
  FileText,
  Building2,
  LogOut,
  Shield,
  MessageCircle,
  Hammer,
  Video,
  X,
  FolderKanban,
  Database,
  GripVertical,
  BarChart3,
} from "lucide-react";
import {
  DndContext,
  KeyboardSensor,
  PointerSensor,
  closestCenter,
  useSensor,
  useSensors,
  type DragEndEvent,
} from "@dnd-kit/core";
import {
  SortableContext,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import { moveNavKey, orderNavItems } from "@/lib/user-layout";
import { useSaveNavOrder, useUserLayout } from "@/hooks/use-user-layout";
import { supabase } from "@/lib/supabase-client";
import { useUser } from "context/UserContext";
import { useSidebar } from "@/lib/sidebar-context";
import { ThemeToggle } from "@/components/theme-toggle";
import { ConnectedAppsButton } from "@/components/connected-apps";
import { showConnectedApps } from "@/lib/mcp";
import { useSelectedProject } from "@/lib/selected-project-context";
import { developerProjectNames, pickDeveloperProject, routeSlugFor } from "@/lib/developer-routes";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger,
} from "@/components/ui/select";
import { API_JSON_HEADERS } from "@/lib/api-headers";

const clientNavItems = [
  { href: "dashboard", label: "Dashboard", icon: LayoutDashboard },
  { href: "monitor", label: "Monitor", icon: Map },
  { href: "build", label: "Build", icon: Hammer },
  { href: "demos", label: "Demos", icon: Video },
  { href: "documents", label: "Documents", icon: FileText },
  { href: "chat", label: "Chat", icon: MessageCircle },
  { href: "query", label: "Query", icon: Database },
  { href: "settings", label: "Settings", icon: Settings },
];

// Resolve to /{slug}/{item} for the initiative selected in "Working on"
// (see lib/developer-routes.ts).
const developerNavItems = [
  { href: "developer", label: "Developer", icon: Code2 },
  { href: "build", label: "Build", icon: Hammer },
  { href: "demos", label: "Demos", icon: Video },
  { href: "chat", label: "Chat", icon: MessageCircle },
  { href: "documents", label: "Documents", icon: FileText },
  { href: "query", label: "Query", icon: Database },
];

// Absolute, unlike the other roles' items: admins reach these from inside a
// customer's /{slug} pages too, where a relative href would resolve under
// the slug.
const adminNavItems = [
  { href: "/admin/users", label: "Users", icon: Shield },
  { href: "/admin/insights", label: "Insights", icon: BarChart3 },
];

// Customer pages an admin sees for the initiative picked in the dropdown
// (Chat included — it's /{slug}/chat for every role).
const adminCustomerNavItems = clientNavItems;

// The admin's last opened initiative, preselected on /admin pages.
export const ADMIN_LAST_INITIATIVE_KEY = "admin-last-initiative";

type InitiativeOption = { value: string; label: string };

// Same list (and cache key) as the customers query elsewhere in the admin UI.
type CustomerSummary = { clientName: string | null; linear_slug: string | null };

// The initiative picker shared by developers ("Working on", their own
// assignments) and admins (every customer).
function InitiativeSelect({
  label,
  value,
  options,
  placeholder,
  onChange,
}: {
  readonly label: string;
  readonly value: string;
  readonly options: InitiativeOption[];
  readonly placeholder?: string;
  readonly onChange: (value: string) => void;
}) {
  const selected = options.find((option) => option.value === value);
  return (
    <div className="px-4 py-3 border-b border-sidebar-border">
      <Select value={value} onValueChange={onChange}>
        {/* Two lines inside the button: the label ("Workspace") small and
            muted, the selected workspace below it; a bigger icon on the left
            on a lighter square. The text is written here rather than through
            SelectValue, which would repeat each option's avatar. */}
        <SelectTrigger
          field={false}
          aria-label={selected ? `${label}: ${selected.label}` : label}
          className="h-auto w-full cursor-pointer gap-2.5 rounded-lg border-0 bg-sidebar-accent/60 px-2.5 py-2 text-left text-sidebar-foreground shadow-none ring-0 hover:bg-sidebar-accent focus:outline-none focus:ring-2 focus:ring-primary/40"
        >
          <div className="flex min-w-0 flex-1 items-center gap-2.5">
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-foreground/10">
              <FolderKanban className="h-[18px] w-[18px] text-primary" aria-hidden="true" />
            </div>
            <div className="min-w-0 flex-1 leading-tight">
              <p className="text-[11px] font-medium text-sidebar-foreground/50">{label}</p>
              <p className="truncate smalltext font-semibold text-sidebar-foreground">
                {selected?.label ?? placeholder ?? "Select a workspace"}
              </p>
            </div>
          </div>
        </SelectTrigger>
        <SelectContent className="rounded-lg">
          <SelectGroup>
            <SelectLabel className="px-2 pb-1 pt-1.5 text-[11px] font-semibold opacity-60">
              Switch workspace
            </SelectLabel>
            {options.map((option) => (
              <SelectItem
                key={option.value}
                value={option.value}
                // The current workspace keeps the checkmark on the right
                // (SelectItem's own indicator).
                className="smalltext cursor-pointer pr-8"
              >
                <span className="flex min-w-0 items-center gap-2">
                  <WorkspaceAvatar name={option.label} />
                  <span className="truncate">{option.label}</span>
                </span>
              </SelectItem>
            ))}
          </SelectGroup>
        </SelectContent>
      </Select>
    </div>
  );
}

// A workspace's square on the left of its row: its first letter for now.
// Where the customer's logo will go once customers have one (pass `logoUrl`).
function WorkspaceAvatar({ name, logoUrl }: Readonly<{ name: string; logoUrl?: string | null }>) {
  if (logoUrl) {
    return <img src={logoUrl} alt="" className="h-6 w-6 shrink-0 rounded-md object-cover" />;
  }
  return (
    <span
      aria-hidden="true"
      className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-primary/15 text-xs font-bold uppercase text-primary"
    >
      {name.trim().charAt(0) || "?"}
    </span>
  );
}

// A heading over a group of nav items (admins: "Workspace" for the selected
// customer's pages, "Admin" for their own).
function NavSectionLabel({ children, className }: Readonly<{ children: ReactNode; className?: string }>) {
  return (
    <p className={cn("px-3 pb-1 text-[11px] font-semibold uppercase tracking-wider text-sidebar-foreground/50", className)}>
      {children}
    </p>
  );
}

function NavLink({
  href,
  label,
  icon: Icon,
  isActive,
  disabled = false,
  onClick,
}: {
  readonly href: string;
  readonly label: string;
  readonly icon: typeof Shield;
  readonly isActive: boolean;
  readonly disabled?: boolean;
  readonly onClick: () => void;
}) {
  // Kept in place (not hidden) so the menu doesn't change shape — e.g. an
  // admin's customer pages before an initiative is picked.
  if (disabled) {
    return (
      <span
        aria-disabled="true"
        title="Select a workspace first"
        className="flex items-center gap-3 rounded-md px-3 py-2 smalltext font-medium text-muted-foreground/50"
      >
        <Icon className="h-4 w-4" />
        {label}
      </span>
    );
  }
  return (
    <Link
      href={href}
      onClick={onClick}
      draggable={false}
      className={cn(
        "flex items-center gap-3 rounded-md py-2 pl-3 pr-8 smalltext font-medium transition-colors",
        isActive
          ? "bg-sidebar-accent text-primary font-semibold"
          : "text-muted-foreground hover:bg-sidebar-accent/50 hover:text-sidebar-foreground",
      )}
    >
      <Icon className="h-4 w-4" />
      {label}
    </Link>
  );
}

// SPA-581: menu items can be reordered by dragging their handle (the grip on
// the right, shown on hover; always shown in the mobile drawer). The keyboard
// works too: focus the handle, Space to pick up, arrows to move, Space to drop.
// Each user's order is saved in portal.user_layout.nav_order
// (hooks/use-user-layout.ts).
function SortableNavItem({
  id,
  label,
  children,
}: {
  readonly id: string;
  readonly label: string;
  readonly children: ReactNode;
}) {
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } = useSortable({ id });
  return (
    <div
      ref={setNodeRef}
      // Vertical only: the menu is a single column.
      style={{ transform: transform ? `translate3d(0, ${transform.y}px, 0)` : undefined, transition }}
      className={cn("group relative", isDragging && "z-10 rounded-md bg-sidebar-accent shadow-md")}
    >
      {children}
      <button
        ref={setActivatorNodeRef}
        type="button"
        {...attributes}
        {...listeners}
        aria-label={`Reorder ${label}`}
        title="Drag to reorder"
        className={cn(
          "absolute right-1 top-1/2 -translate-y-1/2 touch-none rounded p-1 text-muted-foreground/60 transition-opacity",
          "cursor-grab hover:text-sidebar-foreground active:cursor-grabbing focus-visible:opacity-100",
          "opacity-100 lg:opacity-0 lg:group-hover:opacity-100",
          isDragging && "lg:opacity-100",
        )}
      >
        <GripVertical className="h-3.5 w-3.5" />
      </button>
    </div>
  );
}

function SortableNavList<T extends { href: string; label: string }>({
  items,
  onReorder,
  renderItem,
}: {
  readonly items: T[];
  readonly onReorder: (keys: string[]) => void;
  readonly renderItem: (item: T) => ReactNode;
}) {
  const sensors = useSensors(
    // A few pixels of movement before it counts as a drag, so a tap on the
    // handle doesn't move anything.
    useSensor(PointerSensor, { activationConstraint: { distance: 5 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );
  const keys = items.map((item) => item.href);

  const handleDragEnd = ({ active, over }: DragEndEvent) => {
    if (!over || active.id === over.id) return;
    onReorder(moveNavKey(keys, String(active.id), String(over.id)));
  };

  return (
    <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={handleDragEnd}>
      <SortableContext items={keys} strategy={verticalListSortingStrategy}>
        {items.map((item) => (
          <SortableNavItem key={item.href} id={item.href} label={item.label}>
            {renderItem(item)}
          </SortableNavItem>
        ))}
      </SortableContext>
    </DndContext>
  );
}

const stakeholderNavItems = [
  { href: "dashboard", label: "Dashboard", icon: LayoutDashboard },
  { href: "monitor", label: "Monitor", icon: Map },
  { href: "build", label: "Build", icon: Hammer },
  { href: "demos", label: "Demos", icon: Video },
  { href: "documents", label: "Documents", icon: FileText },
  { href: "chat", label: "Chat", icon: MessageCircle },
  { href: "query", label: "Query", icon: Database },
  // No Settings: staffing, stakeholders and billing are managed by the
  // customer (the client's primary contact) and admins — see PAGE_ROLES in
  // lib/route-access.ts.
];

export function Sidebar() {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const params = searchParams.toString();
  const router = useRouter();
  const { profile } = useUser();
  const { slug: rawUrlSlug } = useParams<{ slug: string }>();
  // Not reliably decoded by useParams() — normalize before comparing or
  // re-encoding into nav links below. Names with spaces/apostrophes (e.g.
  // "What You're Funding") arrive as "what%20you're%20funding": compared
  // raw, the Initiative dropdown never matched them, and re-encoded they
  // stacked encoding on encoding.
  const urlSlug = rawUrlSlug ? safeDecodeURIComponent(rawUrlSlug) : rawUrlSlug;
  // Admins browse a customer's own pages directly (e.g. /lualink/...) — the
  // exact same route tree the customer itself uses. Their own pages live
  // under the slug-less /admin, so any `[slug]` segment here means they're
  // viewing a customer.
  const isAdmin = profile?.role === "admin";
  const isAdminViewingCustomerSlug = isAdmin && !!urlSlug;

  const roleNavMap: Record<string, typeof clientNavItems> = {
    customer: clientNavItems,
    admin: adminNavItems,
    developer: developerNavItems,
    stakeholder: stakeholderNavItems,
  };
  // An unrecognised or missing role gets no navigation at all (it used to
  // fall back to the developer menu).
  const portalType = profile?.role ?? "";
  // In the order this user dragged them into (SPA-581); the default order
  // until they do, or while it loads.
  const { data: userLayout } = useUserLayout();
  const savedNavOrder = userLayout?.nav_order;
  const saveNavOrder = useSaveNavOrder();
  const navItems = orderNavItems(roleNavMap[portalType] ?? [], savedNavOrder);
  const orderedAdminCustomerNavItems = orderNavItems(adminCustomerNavItems, savedNavOrder);

  // Developers can be assigned to several customers at once — "Working on"
  // picks which one. On /{slug} pages the URL decides it; elsewhere (the old
  // /dev/* redirects) the last pick is used (lib/selected-project-context.tsx),
  // then the first assignment.
  const developerProjects = developerProjectNames(profile);
  const { selectedProject, setSelectedProject } = useSelectedProject();
  const { isOpen, close } = useSidebar();
  const selectedDeveloperProject = pickDeveloperProject(profile, urlSlug, selectedProject) ?? "";

  // Switching project on a /{slug} page keeps the developer on the same
  // page for the new initiative.
  const handleDeveloperProjectChange = (clientName: string) => {
    setSelectedProject(clientName);
    if (urlSlug) {
      const panel = pathname.split("/")[2] ?? "developer";
      router.push(`/${routeSlugFor(clientName)}/${panel}`);
    }
  };
  // Landing on a /{slug} page directly (link, bookmark) selects that project
  // in the dropdown too, so the two never disagree.
  useEffect(() => {
    if (portalType !== "developer" || !urlSlug) return;
    const match = developerProjects.find((p) => p.toLowerCase() === urlSlug.toLowerCase());
    if (match && match !== selectedProject) setSelectedProject(match);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [portalType, urlSlug, developerProjects.join("|")]);

  // Admins pick from every customer. A customer's route slug is its
  // clientName lowercased (customers without one have no pages to open).
  const { data: customers = [] } = useQuery<CustomerSummary[]>({
    queryKey: ["customers"],
    queryFn: async () => {
      const res = await fetch(`${process.env.NEXT_PUBLIC_SUPABASE_URL}/functions/v1/users?type=customers`, {
        headers: API_JSON_HEADERS,
      });
      if (!res.ok) throw new Error("Failed to fetch customers");
      return res.json();
    },
    enabled: isAdmin,
  });
  const adminInitiativeOptions: InitiativeOption[] = customers
    .filter((c) => c.clientName)
    .map((c) => ({ value: c.clientName!.toLowerCase(), label: c.clientName! }))
    .sort((a, b) => a.label.localeCompare(b.label));
  // Picked from an /admin page: only enables the customer items below, the
  // admin opens one of them when ready. On a customer page the URL decides.
  // Defaults to the last initiative opened in this browser, else the first.
  const [adminPickedInitiative, setAdminPickedInitiative] = useState("");
  useEffect(() => {
    try {
      const last = localStorage.getItem(ADMIN_LAST_INITIATIVE_KEY);
      if (last) setAdminPickedInitiative(last);
    } catch {
      // Storage unavailable — fall back to the first initiative.
    }
  }, []);
  const rememberAdminInitiative = (routeSlug: string) => {
    setAdminPickedInitiative(routeSlug);
    try {
      localStorage.setItem(ADMIN_LAST_INITIATIVE_KEY, routeSlug);
    } catch {
      // Not remembered across visits, still selected for now.
    }
  };
  useEffect(() => {
    if (isAdmin && urlSlug) rememberAdminInitiative(urlSlug.toLowerCase());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isAdmin, urlSlug]);
  const adminSelectedInitiative = urlSlug
    ? adminInitiativeOptions.find((o) => o.value === urlSlug.toLowerCase())?.value ?? ""
    : adminInitiativeOptions.find((o) => o.value === adminPickedInitiative)?.value ??
      adminInitiativeOptions[0]?.value ??
      "";
  // What the customer items link to — the URL's own slug as-is, so they work
  // before the customers list has loaded.
  const adminNavSlug = urlSlug ?? adminSelectedInitiative;

  // Switching initiative on a customer page keeps the admin on the same
  // page (e.g. /lualink/build → /beassured/build); from an /admin page it
  // just selects it, without navigating.
  const handleAdminInitiativeChange = (routeSlug: string) => {
    if (!urlSlug) {
      rememberAdminInitiative(routeSlug);
      return;
    }
    const currentPanel = pathname.split("/")[2];
    const panel = adminCustomerNavItems.some((item) => item.href === currentPanel) ? currentPanel : "dashboard";
    router.push(`/${encodeURIComponent(routeSlug)}/${panel}`);
    close();
  };

  /* -------------------------
     Logout
  --------------------------*/
  const handleLogout = async () => {
    await supabase.auth.signOut();
    router.push("/");
  };

  if (!profile) return null;

  return (
    <aside
      className={cn(
        "fixed left-0 top-0 z-40 flex h-dvh w-full sm:w-60 flex-col border-r border-sidebar-border bg-sidebar transition-transform duration-200",
        "lg:translate-x-0",
        isOpen ? "translate-x-0" : "-translate-x-full",
      )}
    >
      <div className="flex h-14 items-center gap-2 border-b border-sidebar-border px-4">
        <Building2 className="h-5 w-5 text-primary" />
        <span className="flex-1 font-semibold text-sidebar-foreground truncate">
          {profile.clientName ? `${profile.clientName}'s Portal` : "Portal"}
        </span>
        <button
          onClick={close}
          className="lg:hidden rounded-md p-1 text-muted-foreground hover:text-sidebar-foreground"
          aria-label="Close menu"
        >
          <X className="h-4 w-4" />
        </button>
      </div>
      {portalType === "developer" && developerProjects.length > 1 && (
        <InitiativeSelect
          label="Workspace"
          value={selectedDeveloperProject}
          options={developerProjects.map((clientName) => ({ value: clientName, label: clientName }))}
          onChange={handleDeveloperProjectChange}
        />
      )}
      {isAdmin && (
        <InitiativeSelect
          label="Workspace"
          value={adminSelectedInitiative}
          options={adminInitiativeOptions}
          placeholder="Select a workspace"
          onChange={handleAdminInitiativeChange}
        />
      )}
      <nav className="flex-1 min-h-0 overflow-y-auto space-y-1 px-3 py-2">
        {isAdmin ? (
          <>
            {/* Always listed so the menu keeps the same items; disabled
                until an initiative is selected. The Admin section below
                keeps its place. */}
            <NavSectionLabel className="pt-1">Workspace</NavSectionLabel>
            <SortableNavList
              items={orderedAdminCustomerNavItems}
              onReorder={(keys) => saveNavOrder.mutate(keys)}
              renderItem={(item) => (
                <NavLink
                  href={adminNavSlug ? `/${encodeURIComponent(adminNavSlug)}/${item.href}` : "#"}
                  label={item.label}
                  icon={item.icon}
                  isActive={
                    isAdminViewingCustomerSlug &&
                    (pathname.endsWith(`/${item.href}`) || pathname.includes(`/${item.href}/`))
                  }
                  disabled={!adminNavSlug}
                  onClick={close}
                />
              )}
            />
            <NavSectionLabel className="pt-4">Admin</NavSectionLabel>
            {adminNavItems.map((item) => (
              <NavLink
                key={item.href}
                href={item.href}
                label={item.label}
                icon={item.icon}
                isActive={pathname.startsWith(item.href)}
                onClick={close}
              />
            ))}
          </>
        ) : (
          <SortableNavList
            items={navItems}
            onReorder={(keys) => saveNavOrder.mutate(keys)}
            renderItem={(item) => {
              // Developers' relative items point at their selected initiative
              // (or /dev/{item}, which explains there's none yet).
              let href = item.href;
              if (portalType === "developer" && !href.startsWith("/")) {
                href = selectedDeveloperProject
                  ? `/${routeSlugFor(selectedDeveloperProject)}/${href}`
                  : `/dev/${href}`;
              }
              const isActive = href.startsWith("/")
                ? pathname === href || pathname.startsWith(`${href}/`)
                : pathname.endsWith(`/${href}`) || pathname.includes(`/${href}/`);
              const hrefWithParams = params ? `${href}?${params}` : href;
              return (
                <Link
                  href={hrefWithParams}
                  onClick={close}
                  // Dragging is done with the handle; this keeps the browser's
                  // own link-dragging out of the way.
                  draggable={false}
                  className={cn(
                    "flex items-center gap-3 rounded-md py-2 pl-3 pr-8 smalltext font-medium transition-colors",
                    isActive
                      ? "bg-sidebar-accent text-primary font-semibold"
                      : "text-muted-foreground hover:bg-sidebar-accent/50 hover:text-sidebar-foreground",
                  )}
                >
                  <item.icon className="h-4 w-4" />
                  {item.label}
                </Link>
              );
            }}
          />
        )}
      </nav>

      <div className="border-t border-sidebar-border p-3 space-y-2">
        <div className="flex items-center gap-3 px-3 py-2">
          <div className="h-8 w-8 rounded-full bg-muted flex items-center justify-center">
            <span className="text-xs font-medium text-primary">
              {profile.email?.[0]?.toUpperCase()}
            </span>
          </div>
          <div className="flex-1 min-w-0">
            <p className="smalltext font-medium text-sidebar-foreground truncate">
              {profile.email}
            </p>
          </div>
        </div>

        {/* SPA-622: customers and stakeholders, where MCP is offered. */}
        {showConnectedApps(profile) && <ConnectedAppsButton />}

        <ThemeToggle />

        <button
          onClick={handleLogout}
          className="flex w-full items-center gap-2 rounded-md px-3 py-2 smalltext text-muted-foreground hover:bg-sidebar-accent hover:text-sidebar-foreground"
        >
          <LogOut className="h-4 w-4" />
          Logout
        </button>
      </div>
    </aside>
  );
}
