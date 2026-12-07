"use client";

import { Fragment, useState } from "react";
import { useUser } from "../../../context/UserContext";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import AddDeveloperModal from "./AddDeveloperModal";
import AddClientModal from "./AddClientModal";
import AddStakeholderModal from "./AddStakeholderModal";
import AssignCustomerModal from "./AssignCustomerModal";
import EditDeveloperProfileModal from "./EditDeveloperProfileModal";
import ViewDeveloperProfileModal from "./ViewDeveloperProfileModal";
import EditClientModal from "./EditClientModal";
import type { CustomerSystems } from "@/lib/ticket-systems";
import EditStakeholderModal from "./EditStakeholderModal";
import ViewStakeholderModal from "./ViewStakeholderModal";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Users,
  UserCheck,
  ChevronDown,
  ChevronUp,
  Search,
  FolderKanban,
  Eye,
  Mail,
  Plus,
  Send,
  KeyRound,
  Clock,
  ShieldCheck,
  Code,
  Building2,
  User as UserIcon,
  type LucideIcon,
} from "lucide-react";
import DeveloperHoursModal from "./DeveloperHoursModal";
import { API_JSON_HEADERS } from "@/lib/api-headers";
import { supabase } from "@/lib/supabase-client";
import { Header } from "@/components/headerDashboard";

type User = {
  id: string;
  email: string;
  userName?: string;
  role: "admin" | "developer" | "customer" | "stakeholder";
  firstName?: string | null;
  lastName?: string | null;
  phoneNumber?: string | null;
  customer_id?: string | null;
  // Developers only: "internal" = added by a customer (External to admins).
  developerType?: "spark_fde" | "internal";
};

const isExternalDeveloper = (u: User) => u.role === "developer" && u.developerType === "internal";

type PreviewLink = { url: string; text: string };

type Assignment = {
  id: string;
  customer_id: string;
  user_id: string;
  email: string;
  role: string;
  allocation?: number;
  joined?: string;
};

const roleColors: Record<string, string> = {
  admin: "bg-chart-1/20 text-chart-1",
  developer: "bg-chart-2/20 text-chart-2",
  customer: "bg-chart-3/20 text-chart-3",
  stakeholder: "bg-purple-500/20 text-purple-500",
};

// Each role panel's title icon: a shield for admins, </> for developers, a
// building for customers and a single user for stakeholders.
const ROLE_ICONS: Record<string, LucideIcon> = {
  admin: ShieldCheck,
  developer: Code,
  customer: Building2,
  stakeholder: UserIcon,
};

function RoleIcon({ role }: { readonly role: string }) {
  const Icon = ROLE_ICONS[role] ?? UserIcon;
  return <Icon className="h-5 w-5 text-primary" aria-hidden="true" />;
}

function getInitials(email: string) {
  return email.slice(0, 2).toUpperCase();
}

const apiHeaders = API_JSON_HEADERS;

export default function AdminUsersPage() {
  const { profile, loading } = useUser();
  const queryClient = useQueryClient();

  const [view, setView] = useState<"users" | "projects">("users");
  const [showAddDevModal, setShowAddDevModal] = useState(false);
  const [showAddCustomerModal, setShowAddCustomerModal] = useState(false);
  const [showAddStakeholderModal, setShowAddStakeholderModal] = useState(false);
  const [selectedCustomer, setSelectedCustomer] = useState<string>("");
  const [assigningUser, setAssigningUser] = useState<User | null>(null);
  const [editingProfileUser, setEditingProfileUser] = useState<User | null>(
    null,
  );
  const [editingClientUser, setEditingClientUser] = useState<User | null>(
    null,
  );
  const [editingStakeholderUser, setEditingStakeholderUser] =
    useState<User | null>(null);
  const [viewingProfileUser, setViewingProfileUser] = useState<User | null>(
    null,
  );
  const [viewingStakeholderUser, setViewingStakeholderUser] =
    useState<User | null>(null);
  // The developer whose submitted hours are open (read-only).
  const [viewingHoursUser, setViewingHoursUser] = useState<User | null>(null);
  const [expandedUser, setExpandedUser] = useState<User | null>(null);
  const [search, setSearch] = useState("");

  const {
    data: users = [],
    isLoading: usersLoading,
    error,
  } = useQuery({
    queryKey: ["users"],
    queryFn: async () => {
      const res = await fetch(
        `${process.env.NEXT_PUBLIC_SUPABASE_URL}/functions/v1/users`,
        {
          headers: apiHeaders,
        },
      );
      if (!res.ok) throw new Error("Failed to fetch users");
      return res.json();
    },
  });

  const customers: User[] = users.filter((u: User) => u.role === "customer");

  const customerIds = customers.map((c) => c.id);

  // `/functions/v1/users` (plain) doesn't join `clientName` — only
  // `?type=customers` does. Needed for the Projects view's group titles,
  // and for the customer Profile modal (customer_id, linear_slug,
  // stripe_customer_id, preview_links).
  const { data: customerDetails = [] } = useQuery<
    {
      id: string;
      clientName: string | null;
      customer_id: string | null;
      linear_slug: string | null;
      stripe_customer_id: string | null;
      preview_links: PreviewLink[];
      systems: CustomerSystems;
    }[]
  >({
    queryKey: ["customers"],
    queryFn: async () => {
      const res = await fetch(
        `${process.env.NEXT_PUBLIC_SUPABASE_URL}/functions/v1/users?type=customers`,
        { headers: apiHeaders },
      );
      if (!res.ok) throw new Error("Failed to fetch customers");
      return res.json();
    },
    enabled: customerIds.length > 0,
  });

  const initiativeNameByCustomerId = new Map(
    customerDetails.map((c) => [c.id, c.clientName]),
  );
  const customerRecordByUserId = new Map(
    customerDetails.map((c) => [c.id, c]),
  );

  const customersWithInitiativeNames = customers.map((c) => ({
    ...c,
    clientName: initiativeNameByCustomerId.get(c.id) ?? undefined,
  }));

  const { data: allAssignments = [], isLoading: allAssignmentsLoading } =
    useQuery({
      queryKey: ["all-assignments", customerIds],
      enabled: customerIds.length > 0,
      queryFn: async () => {
        const res = await fetch(
          `${process.env.NEXT_PUBLIC_SUPABASE_URL}/functions/v1/assignments?customer_id=${customerIds.join(",")}`,
          { headers: apiHeaders },
        );
        if (!res.ok) throw new Error("Failed to fetch assignments");
        return res.json();
      },
    });

  // ── Developer assignments (expanded user panel) ── only developer rows
  // can expand, so this only ever fires for that role.
  const { data: userAssignments, isLoading: assignmentsLoading } =
    useQuery({
      queryKey: ["developer-assignments", expandedUser?.id],
      enabled: !!expandedUser?.id && expandedUser.role === "developer",
      queryFn: async () => {
        const res = await fetch(
          `${process.env.NEXT_PUBLIC_SUPABASE_URL}/functions/v1/assignments?developer=${expandedUser!.id}`,
          { headers: apiHeaders },
        );
        const data = await res.json();
        return data;
      },
    });

  // Group assignments by customer_id for the Projects view
  const projectsMap = customers.reduce<
    Record<string, { customer: User; developers: Assignment[] }>
  >((acc, customer) => {
    acc[customer.id] = {
      customer,
      developers: allAssignments.filter(
        (a: Assignment) => a.customer_id === customer.id,
      ),
    };
    return acc;
  }, {});

  const filteredUsers = users.filter((u: User) => {
    if (search) {
      const q = search.toLowerCase();
      return (
        u.email?.toLowerCase().includes(q) ||
        u.userName?.toLowerCase().includes(q)
      );
    }
    return true;
  });

  const ROLES = ["admin", "developer", "customer", "stakeholder"] as const;

  // No "add admin" flow exists — admins are created outside this UI, so that
  // role never gets an add box.
  const addHandlersByRole: Partial<Record<(typeof ROLES)[number], () => void>> = {
    developer: () => setShowAddDevModal(true),
    customer: () => setShowAddCustomerModal(true),
    stakeholder: () => setShowAddStakeholderModal(true),
  };

  const { mutate: assignUser } = useMutation({
    mutationFn: async () => {
      const res = await fetch(
        `${process.env.NEXT_PUBLIC_SUPABASE_URL}/functions/v1/assignments`,
        {
          method: "POST",
          headers: apiHeaders,
          body: JSON.stringify({
            user_id: assigningUser?.id,
            customer_id: selectedCustomer,
          }),
        },
      );
      if (!res.ok) throw new Error("Failed to assign user");
      return res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["users"] });
      queryClient.invalidateQueries({ queryKey: ["all-assignments"] });
      setAssigningUser(null);
      setSelectedCustomer("");
    },
  });

  const {
    mutate: resendAccountEmail,
    isPending: resendPending,
    variables: resendingVariables,
  } = useMutation({
    mutationFn: async ({
      user,
      emailType,
    }: {
      user: User;
      emailType: "invite" | "reset";
    }) => {
      const {
        data: { session },
      } = await supabase.auth.getSession();

      const res = await fetch(
        `${process.env.NEXT_PUBLIC_SUPABASE_URL}/functions/v1/users?type=resend-account-email`,
        {
          method: "POST",
          headers: {
            ...apiHeaders,
            Authorization: `Bearer ${session?.access_token ?? ""}`,
          },
          body: JSON.stringify({
            id: user.id,
            emailType,
          }),
        },
      );
      if (!res.ok) {
        const body = await res.json().catch(() => null);
        throw new Error(body?.error ?? "Failed to resend account email");
      }
      return res.json();
    },
    onSuccess: (_data, { user, emailType }) => {
      toast.success(
        emailType === "reset"
          ? `Password reset email sent to ${user.email}`
          : `Invite email resent to ${user.email}`,
      );
    },
    onError: (err: any, { user }) => {
      toast.error(err?.message ?? `Failed to resend email to ${user.email}`);
    },
  });

  if (loading || !profile?.role) {
    return (
      <div className="h-screen flex items-center justify-center text-muted-foreground">
        Loading...
      </div>
    );
  }
  if (profile.role !== "admin") {
    return (
      <div className="h-screen flex items-center justify-center text-destructive">
        Not authorized
      </div>
    );
  }
  if (usersLoading) {
    return (
      <div className="h-screen flex items-center justify-center text-muted-foreground">
        Loading users...
      </div>
    );
  }
  if (error) {
    return (
      <div className="h-screen flex items-center justify-center text-destructive">
        Error loading users
      </div>
    );
  }
  return (
    <div className="min-h-screen">
      <Header title="Admin Panel" subtitle="Manage users and settings" subtitleClassName="smalltext" />
      <div className="sm:px-6 py-6 space-y-4 ">
      {showAddDevModal && (
        <AddDeveloperModal onClose={() => setShowAddDevModal(false)} />
      )}
      {showAddCustomerModal && (
        <AddClientModal onClose={() => setShowAddCustomerModal(false)} />
      )}
      {showAddStakeholderModal && (
        <AddStakeholderModal
          customers={customersWithInitiativeNames}
          onClose={() => setShowAddStakeholderModal(false)}
        />
      )}
      {assigningUser && (
        <AssignCustomerModal
          userId={assigningUser.id}
          userEmail={assigningUser.email}
          userName={assigningUser.userName}
          userRole={assigningUser.role}
          customers={customersWithInitiativeNames}
          onClose={() => setAssigningUser(null)}
        />
      )}
      {editingProfileUser && (
        <EditDeveloperProfileModal
          userId={editingProfileUser.id}
          userEmail={editingProfileUser.email}
          userName={editingProfileUser.userName}
          role={editingProfileUser.role}
          onClose={() => setEditingProfileUser(null)}
        />
      )}
      {viewingProfileUser && (
        <ViewDeveloperProfileModal
          userId={viewingProfileUser.id}
          userEmail={viewingProfileUser.email}
          userName={viewingProfileUser.userName}
          role={viewingProfileUser.role}
          onClose={() => setViewingProfileUser(null)}
          onEdit={() => {
            setEditingProfileUser(viewingProfileUser);
            setViewingProfileUser(null);
          }}
          // Same view as the row's "Hours" button. Only developers have hours,
          // and this whole page is admins only (app/admin/layout.tsx).
          onViewHours={
            viewingProfileUser.role === "developer"
              ? () => {
                  setViewingHoursUser(viewingProfileUser);
                  setViewingProfileUser(null);
                }
              : undefined
          }
        />
      )}
      {viewingHoursUser && (
        <DeveloperHoursModal
          developerId={viewingHoursUser.id}
          developerEmail={viewingHoursUser.email}
          developerName={viewingHoursUser.userName}
          onClose={() => setViewingHoursUser(null)}
        />
      )}
      {editingClientUser && (
        <EditClientModal
          userId={editingClientUser.id}
          customerId={
            customerRecordByUserId.get(editingClientUser.id)?.customer_id ?? ""
          }
          userEmail={editingClientUser.email}
          firstName={editingClientUser.firstName}
          lastName={editingClientUser.lastName}
          phoneNumber={editingClientUser.phoneNumber}
          clientName={initiativeNameByCustomerId.get(editingClientUser.id)}
          linearSlug={customerRecordByUserId.get(editingClientUser.id)?.linear_slug}
          systems={customerRecordByUserId.get(editingClientUser.id)?.systems}
          previewLinks={
            customerRecordByUserId.get(editingClientUser.id)?.preview_links ??
            []
          }
          onClose={() => setEditingClientUser(null)}
        />
      )}
      {editingStakeholderUser && (
        <EditStakeholderModal
          userId={editingStakeholderUser.id}
          userEmail={editingStakeholderUser.email}
          firstName={editingStakeholderUser.firstName}
          lastName={editingStakeholderUser.lastName}
          userName={editingStakeholderUser.userName}
          phoneNumber={editingStakeholderUser.phoneNumber}
          onClose={() => setEditingStakeholderUser(null)}
        />
      )}
      {viewingStakeholderUser && (
        <ViewStakeholderModal
          userId={viewingStakeholderUser.id}
          userEmail={viewingStakeholderUser.email}
          firstName={viewingStakeholderUser.firstName}
          lastName={viewingStakeholderUser.lastName}
          userName={viewingStakeholderUser.userName}
          phoneNumber={viewingStakeholderUser.phoneNumber}
          onClose={() => setViewingStakeholderUser(null)}
          onEdit={() => {
            setEditingStakeholderUser(viewingStakeholderUser);
            setViewingStakeholderUser(null);
          }}
        />
      )}

      {/* ── View toggle ── */}
      <div className="flex items-center">
        <div className="flex gap-1 p-1 rounded-lg bg-muted border border-border">
          <button
            onClick={() => setView("users")}
            className={`flex items-center gap-1.5 px-3 py-1.5 rounded-md text-sm md:smalltext font-medium transition-all ${
              view === "users"
                ? "bg-background text-foreground shadow-sm"
                : "text-muted-foreground hover:text-foreground"
            }`}
          >
            <Users className="h-3.5 w-3.5 text-primary" />
            Users
          </button>
          <button
            onClick={() => setView("projects")}
            className={`flex items-center gap-1.5 px-3 py-1.5 rounded-md text-sm md:smalltext font-medium transition-all ${
              view === "projects"
                ? "bg-background text-foreground shadow-sm"
                : "text-muted-foreground hover:text-foreground"
            }`}
          >
            <FolderKanban className="h-3.5 w-3.5 text-primary" />
            Projects
          </button>
        </div>
      </div>

      {/* ── Users view ── */}
      {view === "users" && (
        <div className="space-y-4">
          {/* Search */}
          <div className="relative">
            <Search className="absolute left-2.5 top-1/2 z-10 -translate-y-1/2 h-3.5 w-3.5 text-primary pointer-events-none" />
            <Input
              type="text"
              aria-label="Search by email or username"
              placeholder="Search by email or username..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="pl-8 bg-background"
            />
          </div>

          {/* One panel per role — only developer rows can expand to show assignments */}
          {ROLES.map((role) => {
            // Developers: Spark & Co's first, then the External ones, each
            // group keeping its order.
            const roleUsers = filteredUsers
              .filter((u: User) => u.role === role)
              .sort((a: User, b: User) => Number(isExternalDeveloper(a)) - Number(isExternalDeveloper(b)));
            const firstExternalId = roleUsers.find(isExternalDeveloper)?.id;
            return (
              <Card
                key={role}
                data-testid={`role-section-${role}`}
                className="bg-surface border-transparent sm:border-surface-line rounded-none sm:rounded-xl"
              >
                <CardHeader>
                  <CardTitle className="text-lg font-semibold flex items-center gap-2 capitalize text-foreground">
                    <RoleIcon role={role} />
                    {role}
                  </CardTitle>
                </CardHeader>
                <CardContent className="space-y-3">
                  {roleUsers.length === 0 ? (
                    <p className="text-sm md:smalltext text-muted-foreground text-center py-6">
                      No {role}s found
                    </p>
                  ) : (
                    <div className="space-y-2">
                      {roleUsers.map((u: User) => {
                        const isExpanded = expandedUser?.id === u.id;
                        return (
                          <Fragment key={u.id}>
                          {u.id === firstExternalId && (
                            <p className="pt-3 pb-1 smalltext font-medium text-muted-foreground">
                              External developers
                            </p>
                          )}
                          <div
                            // External developers look the same as Spark & Co's;
                            // the "External developers" heading above sets them apart.
                            className="rounded-lg border border-border bg-card/90 hover:bg-card text-card-foreground transition-all group dark:border-transparent dark:bg-surface dark:hover:bg-surface-raised dark:[--card-foreground:var(--foreground)]"
                          >
                            <div className="flex flex-col gap-2 rounded-lg p-3 sm:flex-row sm:items-center sm:justify-between">
                              <div className="flex items-center gap-3 min-w-0">
                                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-muted text-sm font-medium text-primary">
                                  {getInitials(u.email)}
                                </div>
                                <div className="min-w-0 flex items-center gap-2">
                                  <p
                                    title={u.email}
                                    className="text-sm md:smalltext font-medium text-card-foreground truncate"
                                  >
                                    {u.email}
                                  </p>
                                </div>
                              </div>

                              {/* Right-aligned row of fixed-size buttons, so a row
                                  with only 2 actions (customers) lines up with one
                                  that has 4 (developers) instead of leaving a gap
                                  on the right. sm+ keeps the hover-reveal. */}
                              <div className="flex flex-wrap items-center justify-end gap-1">
                                <div className="contents sm:hidden sm:group-hover:flex sm:group-focus-within:flex sm:items-center sm:gap-1 sm:flex-wrap">
                                  {u.role === "developer" && (
                                    <Button
                                      variant="ghost"
                                      size="sm"
                                      className="h-8 w-9 sm:w-auto gap-1 px-2 sm:px-3 text-xs group/icon hover:bg-background dark:hover:bg-foreground/5 hover:text-primary"
                                      onClick={() => setViewingProfileUser(u)}
                                    >
                                      <Eye className="h-4 w-4 text-card-foreground group-hover/icon:text-primary" />
                                      <span className="hidden sm:inline">Profile</span>
                                    </Button>
                                  )}
                                  {u.role === "developer" && (
                                    <Button
                                      variant="ghost"
                                      size="sm"
                                      className="h-8 w-9 sm:w-auto gap-1 px-2 sm:px-3 text-xs group/icon hover:bg-background dark:hover:bg-foreground/5 hover:text-primary"
                                      onClick={() => setViewingHoursUser(u)}
                                      title="Submitted hours"
                                      aria-label={`Submitted hours of ${u.userName || u.email}`}
                                    >
                                      <Clock className="h-4 w-4 text-card-foreground group-hover/icon:text-primary" />
                                      <span className="hidden sm:inline">Hours</span>
                                    </Button>
                                  )}
                                  {u.role === "customer" && (
                                    <Button
                                      variant="ghost"
                                      size="sm"
                                      className="h-8 w-9 sm:w-auto gap-1 px-2 sm:px-3 text-xs group/icon hover:bg-background dark:hover:bg-foreground/5 hover:text-primary"
                                      onClick={() => setEditingClientUser(u)}
                                    >
                                      <Eye className="h-4 w-4 text-card-foreground group-hover/icon:text-primary" />
                                      <span className="hidden sm:inline">Profile</span>
                                    </Button>
                                  )}
                                  {u.role === "stakeholder" && (
                                    <Button
                                      variant="ghost"
                                      size="sm"
                                      className="h-8 w-9 sm:w-auto gap-1 px-2 sm:px-3 text-xs group/icon hover:bg-background dark:hover:bg-foreground/5 hover:text-primary"
                                      onClick={() => setViewingStakeholderUser(u)}
                                    >
                                      <Eye className="h-4 w-4 text-card-foreground group-hover/icon:text-primary" />
                                      <span className="hidden sm:inline">Profile</span>
                                    </Button>
                                  )}
                                  {(u.role === "developer" ||
                                    u.role === "stakeholder") && (
                                    <Button
                                      variant="ghost"
                                      size="sm"
                                      className="h-8 w-9 sm:w-auto gap-1 px-2 sm:px-3 text-xs group/icon hover:bg-background dark:hover:bg-foreground/5 hover:text-primary"
                                      onClick={() => setAssigningUser(u)}
                                    >
                                      <UserCheck className="h-4 w-4 text-card-foreground group-hover/icon:text-primary" />
                                      <span className="hidden sm:inline">Assign</span>
                                    </Button>
                                  )}
                                </div>
                                {/* Kept outside the hover-only wrapper above —
                                    while its (portaled) menu is open, moving the
                                    mouse toward it leaves the row's bounding box,
                                    which would flip this trigger to display:none
                                    mid-interaction and throw off its position. */}
                                <DropdownMenu>
                                  <DropdownMenuTrigger asChild>
                                    <Button
                                      variant="ghost"
                                      size="icon"
                                      className="h-8 w-9 sm:w-8 group/icon hover:bg-background dark:hover:bg-foreground/5 hover:text-primary focus-visible:ring-0 focus-visible:ring-offset-0"
                                      title="Resend account email"
                                      aria-label="Resend account email"
                                      disabled={
                                        resendPending &&
                                        resendingVariables?.user.id === u.id
                                      }
                                      onClick={(e) => e.stopPropagation()}
                                    >
                                      <Mail
                                        className={`h-4 w-4 text-card-foreground group-hover/icon:text-primary ${resendPending && resendingVariables?.user.id === u.id ? "animate-pulse" : ""}`}
                                      />
                                      <span className="sr-only">Resend account email</span>
                                    </Button>
                                  </DropdownMenuTrigger>
                                  <DropdownMenuContent
                                    align="end"
                                    className="w-60"
                                    onClick={(e) => e.stopPropagation()}
                                  >
                                    <DropdownMenuItem
                                      className="gap-2 smalltext"
                                      onClick={() =>
                                        resendAccountEmail({
                                          user: u,
                                          emailType: "invite",
                                        })
                                      }
                                    >
                                      <Send className="h-3.5 w-3.5 text-muted-foreground" />
                                      Resend invite
                                    </DropdownMenuItem>
                                    <DropdownMenuItem
                                      className="gap-2 smalltext"
                                      onClick={() =>
                                        resendAccountEmail({
                                          user: u,
                                          emailType: "reset",
                                        })
                                      }
                                    >
                                      <KeyRound className="h-3.5 w-3.5 text-muted-foreground" />
                                      Send password reset
                                    </DropdownMenuItem>
                                  </DropdownMenuContent>
                                </DropdownMenu>
                                {u.role === "developer" && (
                                  <Button
                                    variant="ghost"
                                    size="icon"
                                    className="h-8 w-9 sm:w-8 group/icon hover:bg-background dark:hover:bg-foreground/5 hover:text-primary"
                                    title={isExpanded ? "Hide assignments" : "Show assignments"}
                                    aria-label={isExpanded ? "Hide assignments" : "Show assignments"}
                                    onClick={() =>
                                      setExpandedUser(isExpanded ? null : u)
                                    }
                                  >
                                    {isExpanded ? (
                                      <ChevronUp className="h-4 w-4 text-card-foreground group-hover/icon:text-primary" />
                                    ) : (
                                      <ChevronDown className="h-4 w-4 text-card-foreground group-hover/icon:text-primary" />
                                    )}
                                  </Button>
                                )}
                              </div>
                            </div>

                    {isExpanded && (
                      <div className="px-4 pb-4 pt-3 border-t border-border">
                        {assignmentsLoading && (
                          <p className="text-sm md:smalltext text-muted-foreground animate-pulse">
                            Loading...
                          </p>
                        )}
                        {!assignmentsLoading &&
                          userAssignments?.length === 0 && (
                            <p className="text-sm md:smalltext text-muted-foreground">
                              No assignments found
                            </p>
                          )}
                        {!assignmentsLoading && userAssignments?.length > 0 && (
                          <div className="space-y-2">
                            {expandedUser?.role === "customer"
                              ? userAssignments.map((a: Assignment) => (
                                  <div
                                    key={a.user_id}
                                    className="flex items-center justify-between rounded-lg border border-border bg-secondary/20 px-3 py-2 text-sm"
                                  >
                                    <div className="flex items-center gap-3 min-w-0">
                                      <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-accent/20 text-xs font-medium text-accent">
                                        {a.email?.slice(0, 2).toUpperCase()}
                                      </div>
                                      <div className="min-w-0">
                                        <p
                                          title={a.email}
                                          className="font-medium text-card-foreground truncate max-w-[15ch] md:smalltext"
                                        >
                                          {a.email}
                                        </p>
                                        <p className="text-xs md:smalltext text-muted-foreground capitalize">
                                          {a.role}
                                        </p>
                                      </div>
                                    </div>
                                    <div className="flex items-center gap-4 text-xs md:smalltext text-muted-foreground">
                                      {a.joined && (
                                        <span>
                                          Joined{" "}
                                          {new Date(
                                            a.joined,
                                          ).toLocaleDateString()}
                                        </span>
                                      )}
                                      {a.allocation && (
                                        <span className="font-medium text-foreground">
                                          {a.allocation}h/week
                                        </span>
                                      )}
                                    </div>
                                  </div>
                                ))
                              : userAssignments.map((a: any) => (
                                  <div
                                    key={a.id}
                                    className="flex items-center justify-between rounded-lg border border-border bg-card/90 hover:bg-card transition-colors cursor-pointer px-3 py-2 text-sm dark:border-transparent dark:bg-surface dark:hover:bg-surface-raised dark:[--card-foreground:var(--foreground)]"
                                  >
                                    <div className="flex items-center gap-3 min-w-0">
                                      <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-muted text-xs font-medium text-primary">
                                        {a.customer_email
                                          ?.slice(0, 2)
                                          .toUpperCase()}
                                      </div>
                                      <div className="min-w-0">
                                        <p
                                          title={a.customer_email}
                                          className="font-medium text-card-foreground truncate max-w-[15ch] md:smalltext"
                                        >
                                          {a.customer_email}
                                        </p>
                                        <p className="text-xs md:smalltext text-card-foreground/60 capitalize">
                                          Customer
                                        </p>
                                      </div>
                                    </div>
                                    <div className="flex items-center gap-4 text-xs md:smalltext text-card-foreground/60">
                                      {a.joined && (
                                        <span>
                                          Joined{" "}
                                          {new Date(
                                            a.joined,
                                          ).toLocaleDateString()}
                                        </span>
                                      )}
                                      <span className="font-medium text-card-foreground">
                                        {a.allocation}h/week
                                      </span>
                                    </div>
                                  </div>
                                ))}
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                          </Fragment>
                );
              })}
            </div>
          )}
          {addHandlersByRole[role] && (
            <button
              type="button"
              onClick={addHandlersByRole[role]}
              className="flex w-full items-center justify-center gap-1.5 rounded-lg border border-dashed border-border py-3 text-sm md:smalltext text-muted-foreground hover:border-primary hover:text-primary transition-colors"
              aria-label={`Add ${role}`}
            >
              <Plus className="h-4 w-4" aria-hidden="true" />
              Add {role}
            </button>
          )}
        </CardContent>
        </Card>
            );
          })}
        </div>
      )}

      {/* ── Projects view ── */}
      {view === "projects" && (
        <Card className="bg-surface border-transparent sm:border-surface-line rounded-none sm:rounded-xl">
          <CardHeader>
            <CardTitle className="text-lg font-semibold flex items-center gap-2 text-foreground">
              <FolderKanban className="h-5 w-5 text-primary" />
              Projects
            </CardTitle>
          </CardHeader>
          <CardContent>
            {allAssignmentsLoading && (
              <p className="text-sm md:smalltext text-muted-foreground animate-pulse">
                Loading projects...
              </p>
            )}

            {!allAssignmentsLoading && customers.length === 0 && (
              <div className="text-center py-8">
                <FolderKanban className="h-10 w-10 text-primary mx-auto mb-2" />
                <p className="text-sm md:smalltext text-muted-foreground">
                  No customers yet
                </p>
              </div>
            )}

            {!allAssignmentsLoading && (
              <div className="space-y-4">
                {Object.values(projectsMap).map(({ customer, developers }) => {
                  const initiativeName =
                    initiativeNameByCustomerId.get(customer.id) ??
                    customer.email;
                  return (
                    <div
                      key={customer.id}
                      className="rounded-lg border border-border bg-card/90 hover:bg-card transition-colors cursor-pointer"
                    >
                      {/* Initiative header */}
                      <div className="flex items-center gap-3 p-3 border-b border-border">
                        <div className="flex h-9 w-9 items-center justify-center rounded-full bg-muted text-sm font-medium text-primary">
                          {initiativeName.slice(0, 2).toUpperCase()}
                        </div>
                        <div className="flex-1 min-w-0">
                          <p
                            title={initiativeName}
                            className="text-sm md:body font-semibold text-card-foreground truncate"
                          >
                            {initiativeName}
                          </p>
                          <p className="text-xs md:smalltext text-card-foreground/60">
                            {developers.length === 0
                              ? "No assignees"
                              : `${developers.length} assignee${developers.length > 1 ? "s" : ""}`}
                          </p>
                        </div>
                      </div>

                      {/* Members: customer first, then stakeholders, then developers */}
                      {(() => {
                        const stakeholders = developers.filter(
                          (a) => a.role === "stakeholder",
                        );
                        const devs = developers.filter(
                          (a) => a.role === "developer",
                        );
                        const members = [
                          {
                            key: customer.id,
                            email: customer.email,
                            role: "customer",
                            joined: undefined as string | undefined,
                            allocation: undefined as number | undefined,
                          },
                          ...stakeholders.map((a) => ({
                            key: a.user_id,
                            email: a.email,
                            role: a.role,
                            joined: a.joined,
                            allocation: a.allocation,
                          })),
                          ...devs.map((a) => ({
                            key: a.user_id,
                            email: a.email,
                            role: a.role,
                            joined: a.joined,
                            allocation: a.allocation,
                          })),
                        ];

                        return (
                          <div className="divide-y divide-border">
                            {members.map((m) => (
                              <div
                                key={m.key}
                                className="flex items-center justify-between px-4 py-2.5 text-sm"
                              >
                                <div className="flex items-center gap-3 min-w-0">
                                  <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-muted text-xs font-medium text-primary">
                                    {m.email?.slice(0, 2).toUpperCase()}
                                  </div>
                                  <div className="min-w-0">
                                    <p
                                      title={m.email}
                                      className="font-medium text-card-foreground truncate md:smalltext"
                                    >
                                      {m.email}
                                    </p>
                                    <p className="text-xs md:smalltext text-card-foreground/60 capitalize">
                                      {m.role}
                                    </p>
                                  </div>
                                </div>
                                <div className="flex items-center gap-4 text-xs md:smalltext text-card-foreground/60">
                                  {m.joined && (
                                    <span>
                                      Joined{" "}
                                      {new Date(m.joined).toLocaleDateString()}
                                    </span>
                                  )}
                                  {m.role === "developer" && m.allocation && (
                                    <span className="font-medium text-card-foreground">
                                      {m.allocation}h/week
                                    </span>
                                  )}
                                </div>
                              </div>
                            ))}
                          </div>
                        );
                      })()}
                    </div>
                  );
                })}
              </div>
            )}
          </CardContent>
        </Card>
      )}
      </div>
    </div>
  );
}
