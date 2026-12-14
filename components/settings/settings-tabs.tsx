"use client";

import { useState } from "react";
import { cn } from "@/lib/utils";
import { CreditCard, Users, Contact } from "lucide-react";
import { DocumentsDirectory } from "@/components/settings/documents-directory";
import {
  BillingSection,
  fetchBillingData,
} from "@/components/settings/billing-section";
import { StaffingSection } from "@/components/settings/staffing-section";
import { StakeholdersSection } from "@/components/settings/stakeholders-section";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useUser } from "context/UserContext";
import { useCustomerSlug } from "context/CustomerSlugContext";
import { API_JSON_HEADERS } from "@/lib/api-headers";

// Stakeholders sits in the middle rather than after Billing (the ticket's
// literal "third option") — Billing reads as the more consequential/less
// frequently touched tab, so it stays last.
const tabs = [
  { id: "staffing", label: "Staffing", icon: Users },
  { id: "stakeholders", label: "Stakeholders", icon: Contact },
  { id: "billing", label: "Billing", icon: CreditCard },
];

export function SettingsTabs() {
  const [activeTab, setActiveTab] = useState("staffing");
  const { profile } = useUser();
  const customerSlug = useCustomerSlug();
  const queryClient = useQueryClient();

  const isAdminViewingCustomer = profile?.role === "admin" && !!customerSlug;

  // When admin is viewing a customer, fetch the customer list to resolve their IDs
  const { data: customers } = useQuery({
    queryKey: ["customers"],
    queryFn: async () => {
      const res = await fetch(
        `${process.env.NEXT_PUBLIC_SUPABASE_URL}/functions/v1/users?type=customers`,
        { headers: API_JSON_HEADERS },
      );
      if (!res.ok) throw new Error("Failed to fetch customers");
      return res.json() as Promise<{ id: string; clientName: string; email: string; customer_id: string; stripe_customer_id: string }[]>;
    },
    enabled: isAdminViewingCustomer,
  });

  const targetCustomer = isAdminViewingCustomer
    ? (customers ?? []).find((c) => c.clientName?.toLowerCase() === customerSlug?.toLowerCase())
    : null;

  // Resolve the IDs to use — customer's when admin is viewing, own profile otherwise
  const effectiveUserId = targetCustomer?.id ?? profile?.id;
  // Only forced as an override when an admin picked a specific customer to
  // view — otherwise Staffing/Stakeholders resolve the viewer's own
  // customer_id themselves (useResolvedCustomerId), which correctly handles
  // a stakeholder viewer too (their own profile.id is NOT their customer_id,
  // unlike a customer's).
  const staffingCustomerIdOverride = isAdminViewingCustomer ? effectiveUserId : undefined;
  const effectiveStripeId = targetCustomer?.stripe_customer_id ?? profile?.stripe_customer_id;
  const effectiveCustomerId = targetCustomer?.customer_id ?? profile?.customer_id;
  const isAdmin = profile?.role === "admin";

  // SPA-384: billing_mode lives behind its own `stripe-edit` endpoint for now
  // (kept out of `users` so that function stays untouched while it's being
  // tested) — fetched separately rather than from the `customers` list above.
  const {
    data: billingModeData,
    isLoading: isBillingModeLoading,
    isError: isBillingModeError,
  } = useQuery({
    queryKey: ["billing-mode", effectiveCustomerId],
    queryFn: async () => {
      const res = await fetch(
        `${process.env.NEXT_PUBLIC_SUPABASE_URL}/functions/v1/stripe-edit?customer_id=${effectiveCustomerId}`,
        { headers: API_JSON_HEADERS },
      );
      if (!res.ok) throw new Error("Failed to fetch billing mode");
      return res.json() as Promise<{
        billing_mode: "automatic" | "manual";
        charge_type: "flat" | "hourly";
        invoice_currency: string;
        invoice_amount: number | null;
        invoice_interval: "day" | "week" | "month" | "year" | null;
        invoice_interval_count: number | null;
      }>;
    },
    enabled: !!effectiveCustomerId,
  });

  // Undefined (rather than defaulting to "automatic") while the query above
  // is still loading or has failed — BillingSection treats that as "unknown"
  // rather than assuming automatic billing.
  const effectiveBillingMode = billingModeData?.billing_mode;

  const handleStripeIdSaved = () => {
    queryClient.invalidateQueries({ queryKey: ["customers"] });
    queryClient.invalidateQueries({ queryKey: ["billing"] });
  };

  const handleBillingSettingsSaved = () => {
    queryClient.invalidateQueries({ queryKey: ["billing-mode", effectiveCustomerId] });
    queryClient.invalidateQueries({ queryKey: ["billing"] });
  };

  console.log("[SettingsTabs][billing debug]", {
    isAdminViewingCustomer,
    customerSlug,
    customersLoaded: customers?.length ?? null,
    targetCustomer,
    profileStripeId: profile?.stripe_customer_id,
    effectiveStripeId,
    queryEnabled: !!effectiveStripeId,
  });

  const { data: billingData, isLoading } = useQuery({
    queryKey: ["billing", effectiveStripeId],
    queryFn: () => {
      console.log("[SettingsTabs][billing debug] queryFn firing with stripeId:", effectiveStripeId);
      return fetchBillingData({ user: { stripe_customer_id: effectiveStripeId } });
    },
    enabled: !!effectiveStripeId && effectiveBillingMode === "automatic",
    staleTime: 1000 * 30,
  });

  console.log("[SettingsTabs][billing debug] query state", { isLoading, hasData: !!billingData });

  return (
    <div className="space-y-6">
      <div className="flex gap-1 p-1 rounded-lg bg-muted border border-border w-fit">
        {tabs.map((tab) => (
          <button
            key={tab.id}
            onClick={() => setActiveTab(tab.id)}
            className={cn(
              "flex items-center gap-1.5 px-3 py-1.5 rounded-md text-sm md:smalltext font-medium transition-all",
              activeTab === tab.id
                ? "bg-background text-foreground shadow-sm"
                : "text-muted-foreground hover:text-foreground",
            )}
          >
            <tab.icon className="h-3.5 w-3.5 text-primary" />
            {tab.label}
          </button>
        ))}
      </div>

      <div>
        {activeTab === "documents" && <DocumentsDirectory />}
        {activeTab === "billing" && (
          <div className="-mx-4 sm:mx-0">
            <BillingSection
              billingData={billingData}
              isLoading={isLoading}
              stripeCustomerId={effectiveStripeId}
              customerId={effectiveCustomerId}
              billingMode={effectiveBillingMode}
              isBillingModeLoading={isBillingModeLoading}
              isBillingModeError={isBillingModeError}
              chargeType={billingModeData?.charge_type ?? "flat"}
              invoiceCurrency={billingModeData?.invoice_currency ?? "usd"}
              invoiceAmount={billingModeData?.invoice_amount ?? null}
              invoiceInterval={billingModeData?.invoice_interval ?? null}
              invoiceIntervalCount={billingModeData?.invoice_interval_count ?? null}
              isAdmin={isAdmin}
              onStripeIdSaved={handleStripeIdSaved}
              onBillingModeSaved={handleBillingSettingsSaved}
              onInvoiceSettingsSaved={handleBillingSettingsSaved}
            />
          </div>
        )}
        {activeTab === "staffing" && (
          <div className="-mx-4 sm:mx-0">
            <StaffingSection customerId={staffingCustomerIdOverride} />
          </div>
        )}
        {activeTab === "stakeholders" && (
          <div className="-mx-4 sm:mx-0">
            <StakeholdersSection customerId={staffingCustomerIdOverride} />
          </div>
        )}
      </div>
    </div>
  );
}
