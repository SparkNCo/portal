// @ts-nocheck
import { sendEmail } from "../lib/mailer.ts";
import type { TestRun } from "../lib/testMode.ts";

function InviteTemplateHtml({ inviteLink, isNew }: { inviteLink: string; isNew: boolean }) {
  const heading = isNew ? "You're invited!" : "Reset your password";
  const body = isNew
    ? "You've been invited to access the portal.<br/>Click the button below to set your password and get started."
    : "Click the button below to set a new password and regain access to the portal.";
  const buttonLabel = isNew ? "Set your password" : "Reset your password";
  const disclaimer = isNew
    ? "If you did not expect this invitation, you can safely ignore this email."
    : "If you did not request this, you can safely ignore this email.";

  return `
  <html>
    <body style="margin:0; padding:0; background-color:#f4f4f5; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif;">
      <table width="100%" cellpadding="0" cellspacing="0" style="background-color:#f4f4f5; padding: 40px 0;">
        <tr>
          <td align="center">
            <table width="520" cellpadding="0" cellspacing="0" style="background:#ffffff; border-radius:12px; overflow:hidden; box-shadow: 0 2px 8px rgba(0,0,0,0.08);">

              <!-- Header -->
              <tr>
                <td align="center" style="background:#000000; padding: 32px 40px;">
                  <p style="margin:0; font-size:20px; font-weight:700; color:#ffffff; letter-spacing: 0.5px;">Spark/Co</p>
                </td>
              </tr>

              <!-- Body -->
              <tr>
                <td align="center" style="padding: 40px 48px 32px;">
                  <h1 style="margin: 0 0 12px; font-size: 24px; font-weight: 700; color: #111111; text-align:center;">${heading}</h1>
                  <p style="margin: 0 0 28px; font-size: 15px; line-height: 1.6; color: #555555; text-align:center;">
                    ${body}
                  </p>
                  <a
                    href="${inviteLink}"
                    style="display:inline-block; background:#000000; color:#ffffff; font-size:15px; font-weight:600; text-decoration:none; padding:14px 32px; border-radius:8px; letter-spacing:0.3px;"
                  >
                    ${buttonLabel}
                  </a>
                </td>
              </tr>

              <!-- Divider -->
              <tr>
                <td style="padding: 0 48px;">
                  <hr style="border:none; border-top:1px solid #eeeeee; margin:0;" />
                </td>
              </tr>

              <!-- Footer -->
              <tr>
                <td align="center" style="padding: 24px 48px 36px;">
                  <p style="margin: 0 0 8px; font-size: 12px; color: #999999; text-align:center;">
                    This link will expire in 24 hours. ${disclaimer}
                  </p>
                  <p style="margin: 0; font-size: 12px; color: #bbbbbb; text-align:center;">— The Spark/Co Team</p>
                </td>
              </tr>

            </table>
          </td>
        </tr>
      </table>
    </body>
  </html>
  `;
}

// RFC 2606 reserved test domains (example.com/.net/.org) aren't real
// inboxes — Resend rejects sends to them, so skip the send entirely
// rather than fail whatever flow is trying to invite a test user.
const isTestDomain = (email: string) => /^example\.(com|net|org)$/i.test(email.split("@")[1] ?? "");

// In test mode (testRun set) the email is recorded instead of sent — even to
// a test domain, so a test can check it.
export async function sendInviteCustomerMail(
  email: string,
  inviteLink: string,
  isNew: boolean = true,
  testRun: TestRun | null = null,
) {
  if (isTestDomain(email) && !testRun) {
    console.log("[sendInviteCustomerMail] skipping invite email for test domain", { to: email });
    return { skipped: true };
  }

  console.log("[sendInviteCustomerMail] sending", { to: email, isNew });

  const response = await sendEmail({
    to: email,
    subject: isNew ? "You've been invited to the portal" : "Reset your portal password",
    html: InviteTemplateHtml({ inviteLink, isNew }),
  }, testRun);

  console.log("[sendInviteCustomerMail] response:", JSON.stringify(response));

  if (response.error) {
    throw new Error(`Failed to send invite email: ${response.error.message}`);
  }

  return response;
}
