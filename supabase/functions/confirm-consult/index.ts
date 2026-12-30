// @ts-nocheck
import { createProposal } from "./createProposal.ts";
import { supabase } from "../client.ts";
import { CreateSubmissionSchema } from "./zod.ts";
import { corsHeaders } from "../utils/headers.ts";
import { sendAdminsEmail } from "../features/sendAdminsEmail.ts";

// An IANA time zone Intl knows ("America/Lima"), else null.
function validTimeZone(value: unknown): string | null {
  if (typeof value !== "string" || !value) return null;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: value });
    return value;
  } catch {
    return null;
  }
}

Deno.serve(async (req) => {
  console.log("🔥 Incoming request:", req.method, req.url);

  if (req.method === "OPTIONS") {
    console.log("🟡 CORS preflight handled");
    return new Response("ok", { headers: corsHeaders });
  }

  try {
    const body = await req.json();
    console.log("📦 Raw body:", body);

    // ✅ Validate request body
    const parsed = CreateSubmissionSchema.safeParse(body);

    if (!parsed.success) {
      console.error("❌ Validation failed:", parsed.error.flatten());

      return new Response(
        JSON.stringify({
          error: "Invalid request body",
          details: parsed.error.flatten(),
        }),
        {
          status: 400,
          headers: {
            ...corsHeaders,
            "Content-Type": "application/json",
          },
        },
      );
    }

    const data = parsed.data;
    console.log("✅ Parsed data:", data);

    const startDate = new Date(data.selectedTime.start);
    const leadId = crypto.randomUUID();
    // SPA-411: the lead's own time zone when the browser sent a real one.
    const timeZone = validTimeZone(data.timeZone) ?? "America/Toronto";

    console.log("📅 Parsed start date:", startDate.toISOString());
    console.log("🆔 Generated leadId:", leadId);

    /* -------------------------------------------------
     * 1. Scheduling
     * ------------------------------------------------- */
    const bookingPayload = {
      eventTypeId: 4270039,
      start: data.selectedTime.start, // ✅ FIXED (was body)
      attendee: {
        name: data.name,
        email: data.email,
        timeZone,
        language: "en",
      },
      metadata: {},
    };

    console.log("📡 Sending booking request:", bookingPayload);

    const bookingRes = await fetch("https://api.cal.com/v2/bookings", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${Deno.env.get("CAL_KEY")}`,
        "cal-api-version": "2024-08-13",
      },
      body: JSON.stringify(bookingPayload),
    });

    const bookingData = await bookingRes.json();
    console.log("📥 Booking response:", bookingData);

    if (!bookingRes.ok) {
      console.error("❌ Booking API failed:", bookingData);
      return new Response(
        JSON.stringify({
          error: bookingData?.error?.message ?? "Booking failed",
          code: bookingData?.error?.code ?? "BOOKING_FAILED",
        }),
        {
          status: bookingData?.error?.details?.statusCode ?? 400,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        },
      );
    }

    const schedulingUrl = bookingData?.data?.meetingUrl || body.scheduling_url;

    console.log("🔗 Scheduling URL:", schedulingUrl);

    /* -------------------------------------------------
     * 2. Insert lead into Supabase
     * ------------------------------------------------- */
    console.log("💾 Updating lead in Supabase...");

    const { data: lead, error: leadError } = await supabase.schema("marketing")
      .from("leads")
      .update({
        first_name: data.name,
        email: data.email,
        company: data.companyName,
        industry: data.industry,
        budget_min: data.monthlybudget?.min,
        budget_max: data.monthlybudget?.max,
        estimateTime_min: data.estimateTimeline?.min,
        estimateTime_max: data.estimateTimeline?.max,
        description: data.productIdea,
        formatted_date: startDate,
        scheduling_url: schedulingUrl,
        booking_status: "confirmed",
        // SPA-411: for the reminder emails (lead-reminders).
        booking_uid: bookingData?.data?.uid ?? null,
        time_zone: timeZone,
        build_scale: data.build_scale,
      })
      .eq("email", data.email)
      .select()
      .limit(1);
    if (leadError) {
      console.error("❌ Supabase error:", leadError);

      return new Response(JSON.stringify({ error: "Failed to create lead" }), {
        status: 500,
        headers: {
          ...corsHeaders,
          "Content-Type": "application/json",
        },
      });
    }

    console.log("✅ Lead updated:", lead);
    const leadRow = lead?.[0];
    /* -------------------------------------------------
     * 3. Proposal + email
     * ------------------------------------------------- */
    try {
      console.log("🧠 Creating proposal...");

      const proposalData = await createProposal({
        lead_id: leadRow.lead_id,
        creator_email: leadRow.email,
      });

      console.log("📄 Proposal created:", proposalData);

      await sendAdminsEmail(proposalData.passcode);

      console.log("✅ Admin email sent");
    } catch (emailErr) {
      console.error("❌ Email/proposal error:", emailErr);
    }

    /* -------------------------------------------------
     * 4. Response
     * ------------------------------------------------- */
    console.log("🎉 Success response sent");

    return new Response(
      JSON.stringify({
        id: leadRow.lead_id,
        scheduling_url: schedulingUrl,
      }),
      {
        status: 200,
        headers: {
          ...corsHeaders,
          "Content-Type": "application/json",
        },
      },
    );
  } catch (err: any) {
    console.error("💥 FATAL ERROR:", err);

    return new Response(JSON.stringify({ error: "Internal server error" }), {
      status: 500,
      headers: {
        ...corsHeaders,
        "Content-Type": "application/json",
      },
    });
  }
});
