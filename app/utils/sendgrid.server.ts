import nodemailer from 'nodemailer';
import db from "../db.server";
import { resolveLogoForEmail, getEmailLogoHtml } from "./logo-resolver.server";

function createSmtpTransporter() {
  if (process.env.SMTP_HOST && process.env.SMTP_USER) {
    return nodemailer.createTransport({
      host: process.env.SMTP_HOST,
      port: Number(process.env.SMTP_PORT) || 587,
      secure: process.env.SMTP_PORT === "465",
      auth: {
        user: process.env.SMTP_USER,
        pass: process.env.SMTP_PASS,
      },
      connectionTimeout: 3000, // 3 seconds timeout for TCP connection
      greetingTimeout: 3000,   // 3 seconds timeout for SMTP greeting
      socketTimeout: 5000,     // 5 seconds socket inactivity timeout
    });
  }
  return null;
}

function escapeEmailHtml(value: string) {
  const entities: Record<string, string> = {
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  };
  return value.replace(/[&<>"']/g, (char) => entities[char] || char);
}

interface DonationReceiptArgs {
  email: string;
  name: string;
  amount: string;
  orderNumber: string;
  type?: string;
  shop: string;
  frequency?: string;
  nextBillingDate?: string;
  donationName?: string;
  shippingAddress?: string;
  billingAddress?: string;
  manageUrl?: string;
  productImage?: string;
  productTitle?: string;
  paymentMethod?: string;
  currencyCode?: string;
  locale?: string;
  timeZone?: string;
  lineItems?: Array<{ title: string; amount: string; image?: string; sellingPlan?: string }>;
  tributeType?: string | null;
  honoreeName?: string | null;
  tributeMessage?: string | null;
  idempotencyKey?: string;
}

export async function sendDonationReceipt({
  email,
  name,
  amount,
  orderNumber,
  type = "receipt",
  shop,
  frequency,
  nextBillingDate,
  donationName,
  shippingAddress,
  billingAddress,
  manageUrl,
  productImage,
  productTitle,
  paymentMethod,
  currencyCode,
  locale,
  timeZone,
  lineItems,
  tributeType,
  honoreeName,
  tributeMessage,
  idempotencyKey,
}: DonationReceiptArgs) {
  // Create SMTP transporter
  const transporter = createSmtpTransporter();
  const configuredFromEmail = (process.env.SMTP_FROM_EMAIL || process.env.SENDGRID_FROM_EMAIL || "").trim();
  let verifiedFromEmail = configuredFromEmail;
  if (!verifiedFromEmail) verifiedFromEmail = "donations@yourstore.com";

  if (!transporter) {
    console.error("[sendDonationReceipt] SMTP credentials missing from environment variables");
    return { success: false, error: "Missing SMTP configuration" };
  }

  let settings = null;
  try {
    settings = await db.emailSettings.findUnique({ where: { shop } });
  } catch (dbError) {
    console.error("[sendDonationReceipt] Error fetching email settings:", dbError);
  }

  // Defaults
  let replyToEmail = verifiedFromEmail;
  let ccEmail = "";
  let notifyMerchant = false;
  let subjectTemplate = `Thank you for your donation (Order ${orderNumber})`;
  let bodyTemplate = `We've received your generous donation of <strong>${amount}</strong> along with your order ${orderNumber}.`;

  if (settings) {
    replyToEmail = settings.contactEmail || replyToEmail;
    ccEmail = settings.ccEmail || "";
    notifyMerchant = (settings as any).notifyMerchantOnSubscriptionChange || false;

    if (type === "refund") {
      subjectTemplate = settings.refundSubject || `Donation Refund Confirmation`;
      bodyTemplate = settings.refundBody || `Your donation of ${amount} for order ${orderNumber} has been refunded.`;
    } else if (type === "cancellation") {
      subjectTemplate = settings.cancelSubject || `Donation Subscription Cancelled`;
      bodyTemplate = settings.cancelBody || `Your subscription has been cancelled.`;
    } else if (type === "pause") {
      subjectTemplate = (settings as any).pauseSubject || "Subscription Paused";
      bodyTemplate = (settings as any).pauseBody || "Your subscription has been paused.";
    } else if (type === "resume") {
      subjectTemplate = (settings as any).resumeSubject || "Subscription Resumed";
      bodyTemplate = (settings as any).resumeBody || "Your subscription has been resumed.";
    } else if (type === "reminder") {
      subjectTemplate = settings.reminderSubject || "Upcoming Donation Reminder";
      bodyTemplate = settings.reminderBody || "Your next donation will be processed soon.";
    } else if (type === "recovery") {
      subjectTemplate = settings.recoverySubject || "Action Required: Your donation payment failed";
      bodyTemplate = settings.recoveryBody || "We were unable to process your recurring donation. We will automatically retry the payment in a few days.";
    } else {
      subjectTemplate = settings.receiptSubject || `Thank you for your donation (Order ${orderNumber})`;
      bodyTemplate = settings.receiptBody || `We've received your generous donation of <strong>${amount}</strong> along with your order ${orderNumber}.`;
    }

  }

  const replaceVariables = (str: string) => {
    const smartReplace = (html: string, variable: string, value: string) => {
      if (!html) return "";
      const regex = new RegExp('\\{\\{(\\s*<[^>]*>\\s*)*' + variable + '(\\s*<[^>]*>\\s*)*\\}\\}', 'gi');
      return html.replace(regex, value);
    };

    let res = str;
    res = smartReplace(res, "first_name", name.split(" ")[0] || "");
    res = smartReplace(res, "last_name", name.split(" ").slice(1).join(" ") || "");
    res = smartReplace(res, "email", email);
    const numericAmount = Number(amount);
    const formattedAmount =
      currencyCode && Number.isFinite(numericAmount)
        ? new Intl.NumberFormat(locale, {
            style: "currency",
            currency: currencyCode,
          }).format(numericAmount)
        : amount;
    res = smartReplace(res, "currency", "");
    res = smartReplace(res, "amount", formattedAmount);
    res = smartReplace(res, "price", amount);
    res = smartReplace(res, "donation_name", donationName || productTitle || "Charity Donation");
    res = smartReplace(res, "orderNumber", orderNumber);
    res = smartReplace(
      res,
      "date",
      new Intl.DateTimeFormat(locale, { dateStyle: "long", timeZone }).format(new Date()),
    );
    res = smartReplace(res, "frequency", frequency || "One-time");
    res = smartReplace(res, "nextBillingDate", nextBillingDate || "N/A");
    res = smartReplace(res, "paymentMethod", paymentMethod || "Ending in card");
    res = smartReplace(res, "tribute_type", escapeEmailHtml(tributeType || ""));
    res = smartReplace(res, "honoree_name", escapeEmailHtml(honoreeName || ""));
    res = smartReplace(res, "tribute_message", escapeEmailHtml(tributeMessage || ""));

    return res;
  };

  const finalSubject = replaceVariables(subjectTemplate);
  let finalBody = replaceVariables(bodyTemplate);
  const tributeDetailsHtml = tributeType && honoreeName
    ? `<div style="margin-top:20px;padding:16px;background:#f4f8f7;border-left:4px solid #438179;border-radius:6px"><strong>${escapeEmailHtml(tributeType)} ${escapeEmailHtml(honoreeName)}</strong>${tributeMessage ? `<p style="margin:8px 0 0">${escapeEmailHtml(tributeMessage)}</p>` : ""}</div>`
    : "";
  if (tributeType && honoreeName && !/{{\s*(tribute_type|honoree_name|tribute_message)\s*}}/i.test(bodyTemplate)) {
    finalBody += tributeDetailsHtml;
  }

  let title = "Donation Receipt";
  if (type === "refund") title = "Donation Refunded";
  else if (type === "cancellation") title = "Donation Cancelled";
  else if (type === "pause") title = "Subscription Paused";
  else if (type === "resume") title = "Subscription Resumed";
  else if (type === "reminder") title = "Upcoming Donation Reminder";
  else if (type === "recovery") title = "Payment Failed";
  else if (type === "renewal") title = "Recurring Donation Charged";

  const isRecurring = frequency === "Monthly" || frequency === "Weekly";

  let htmlContent = "";

  // ── Resolve logo via centralized logic ─────────────────────────────
  // For emails, base64 Data URIs are unreliable (Gmail strips them,
  // Outlook blocks them).  Instead we use CID inline attachments —
  // the standard, universally-supported approach for embedded email images.
  const logoAttachment = resolveLogoForEmail(settings?.logoUrl);
  const logoHtml = getEmailLogoHtml(settings?.logoUrl, logoAttachment);

  if (isRecurring && (type === "receipt" || type === "renewal" || type === "pause" || type === "resume" || type === "cancellation" || type === "reminder" || type === "recovery")) {
    const statusHeader = type === "pause" ? "Subscription Paused" :
      type === "resume" ? "Subscription Resumed" :
        type === "cancellation" ? "Subscription Cancelled" :
          type === "reminder" ? "Upcoming Donation Reminder" :
            type === "recovery" ? "Payment Failed" :
              type === "renewal" ? "Recurring Donation Charged" : "Welcome Aboard";
    const statusSubtext = type === "pause" ? "Your subscription has been paused. You can resume it at any time from your account." :
      type === "resume" ? "Your subscription has been resumed. Thank you for your continued support!" :
        type === "cancellation" ? "Your subscription has been cancelled. We're sorry to see you go." :
          type === "reminder" ? "This is a friendly reminder of your upcoming donation charge." :
            type === "recovery" ? "We were unable to process your latest payment. Please update your payment details to avoid interruption." :
              type === "renewal" ? "Thank you for your recurring donation!" : "Thank you for your subscription purchase!";

    htmlContent = `
    <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; max-width: 600px; margin: 0 auto; color: #333; line-height: 1.6; background-color: #fff; padding: 20px; border: 1px solid #eee; border-radius: 12px;">
      ${logoHtml}

      <div style="text-align: left; margin-bottom: 24px;">
        <h1 style="color: #202223; font-size: 24px; font-weight: 700; margin: 0;">${statusHeader}</h1>
        <p style="color: #6D7175; font-size: 16px; margin-top: 8px;">Hello ${name.split(" ")[0] || "there"},</p>
        <p style="font-size: 16px; margin-top: 4px;">${statusSubtext}</p>
        ${tributeDetailsHtml}
        <p style="font-size: 16px; margin-top: 4px;">Please view the details of your subscription below.</p>
        <p style="font-size: 16px; margin-top: 20px; margin-bottom: 0;">Thanks!<br /><strong>Your Store Team</strong></p>
      </div>

      <div style="background-color: #f9f9f9; border-radius: 12px; padding: 20px; margin-bottom: 32px;">
        ${lineItems && lineItems.length >= 1
        ? `
          <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="width: 100%; border-collapse: collapse;">
            ${lineItems.map((item, idx) => `
              <tr style="${idx > 0 ? 'border-top: 1px solid #eee;' : ''}">
                <td style="padding: 12px 0; vertical-align: middle; width: 60px;">
                  ${item.image ? `<img src="${item.image}" alt="${item.title}" style="width: 60px; height: 60px; object-fit: cover; border-radius: 8px; border: 1px solid #eee; display: block;" />` : `<div style="width: 60px; height: 60px; background: #eee; border-radius: 8px;"></div>`}
                </td>
                <td style="padding: 12px 16px; vertical-align: middle;">
                  <div style="font-weight: 700; font-size: 15px; color: #202223; word-break: break-all;">${item.title}</div>
                  <div style="font-size: 13px; color: #6D7175; margin-top: 2px;">${item.sellingPlan ? `Selling Plan: ${item.sellingPlan}` : `One-time Donation`}</div>
                  <div style="font-size: 13px; color: #6D7175;">Quantity: 1</div>
                </td>
                <td style="padding: 12px 0; vertical-align: middle; text-align: right; font-weight: 700; font-size: 15px; color: #202223; white-space: nowrap;">
                  ${item.amount}
                </td>
              </tr>
            `).join('')}
          </table>
          `
        : `
          <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="width: 100%; border-collapse: collapse;">
            <tr>
              <td style="padding: 0; vertical-align: middle; width: 80px;">
                ${productImage ? `<img src="${productImage}" alt="${productTitle || 'Donation'}" style="width: 80px; height: 80px; object-fit: cover; border-radius: 8px; border: 1px solid #eee; display: block;" />` : `<div style="width: 80px; height: 80px; background: #eee; border-radius: 8px;"></div>`}
              </td>
              <td style="padding: 0 16px; vertical-align: middle;">
                <div style="font-weight: 700; font-size: 16px; color: #202223; word-break: break-all;">${productTitle || donationName || "Charity Donation"}</div>
                <div style="font-size: 14px; color: #6D7175; margin-top: 4px;">${frequency && String(frequency) !== "one_time" ? `Selling Plan: ${frequency.charAt(0).toUpperCase() + frequency.slice(1)} Donation` : `One-time Donation`}</div>
                <div style="font-size: 14px; color: #6D7175;">Quantity: 1</div>
              </td>
              <td style="padding: 0; vertical-align: middle; text-align: right; font-weight: 700; font-size: 16px; color: #202223; white-space: nowrap;">
                ${amount}
              </td>
            </tr>
          </table>
          `
      }
      </div>

      <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 24px; border-top: 1px solid #eee; padding-top: 24px; margin-bottom: 24px;">
        <div style="padding-right: 12px;">
          <h3 style="font-size: 14px; text-transform: uppercase; color: #6D7175; margin-bottom: 12px; letter-spacing: 1px;">Shipping Address</h3>
          <div style="font-size: 14px; color: #202223; white-space: pre-line;">${shippingAddress || "N/A"}</div>
        </div>
        <div style="padding-right: 12px;">
          <h3 style="font-size: 14px; text-transform: uppercase; color: #6D7175; margin-bottom: 12px; letter-spacing: 1px;">Billing Address</h3>
          <div style="font-size: 14px; color: #202223; white-space: pre-line;">${billingAddress || "N/A"}</div>
        </div>
      </div>

      <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 24px; border-top: 1px solid #eee; padding-top: 24px;">
        <div>
          <h3 style="font-size: 14px; text-transform: uppercase; color: #6D7175; margin-bottom: 12px; letter-spacing: 1px;">Next Order Date</h3>
          <div style="font-size: 15px; font-weight: 600; color: #202223;">${nextBillingDate || "Calculated soon"}</div>
        </div>
        <div>
          <h3 style="font-size: 14px; text-transform: uppercase; color: #6D7175; margin-bottom: 12px; letter-spacing: 1px;">Payment Method</h3>
          <div style="font-size: 15px; font-weight: 600; color: #202223;">${paymentMethod || "Ending in card"}</div>
        </div>
      </div>

      ${manageUrl ? `
      <div style="text-align: center; margin-top: 32px; padding-top: 24px; border-top: 1px solid #eee;">
        <a href="${manageUrl}" style="display: inline-block; padding: 14px 32px; background-color: #1a1c1d; color: #ffffff; text-decoration: none; border-radius: 8px; font-size: 15px; font-weight: 600; letter-spacing: 0.3px;">Manage Subscription</a>
        <p style="margin-top: 12px; font-size: 13px; color: #6D7175;">View, pause, or cancel your subscription from your account.</p>
      </div>
      ` : ""}
    </div>
    `;
  } else {
    const isRecurringFreq = frequency === "Monthly" || frequency === "Weekly";
    const recurringBadge = isRecurringFreq
      ? `<div style="margin-bottom: 12px; padding: 8px 14px; background: #e8f5e9; border-radius: 6px; display: inline-block; font-size: 13px; color: #2e7d32;">
          <strong>${frequency} Donation</strong>
          ${nextBillingDate ? ` &mdash; next charge on <strong>${nextBillingDate}</strong>` : ""}
         </div>`
      : "";

    const hasHeading = /<h[1-6][^>]*>/i.test(finalBody);
    const mainHeading = hasHeading ? "" : `<h2 style="color: #008060;">${title}</h2>`;

    htmlContent = `
    <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; color: #333; line-height: 1.6;">
      ${logoHtml}
      ${mainHeading}
      ${recurringBadge}
      <div>${finalBody}</div>
      ${manageUrl ? `
      <div style="margin-top: 24px;">
        <a href="${manageUrl}" style="display: inline-block; padding: 12px 24px; background-color: #008060; color: #ffffff; text-decoration: none; border-radius: 6px; font-size: 14px; font-weight: 600;">Manage Subscription</a>
      </div>
      ` : ""}
    </div>
    `;
  }

  const headers: Record<string, string> = {
    "X-Auto-Response-Suppress": "OOF, AutoReply",
    "Auto-Submitted": "auto-generated",
  };
  if (idempotencyKey) {
    headers["Idempotency-Key"] = idempotencyKey;
  }

  const fromDomainMatch = configuredFromEmail.match(
    /^[^@\s<>]+@((?:[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?\.)+[A-Za-z]{2,63})$/,
  );
  const fromDomain = fromDomainMatch?.[1];
  const customMessageId = (idempotencyKey && fromDomain)
    ? `<${idempotencyKey}@${fromDomain}>`
    : undefined;

  const msg: any = {
    to: email,
    from: verifiedFromEmail,
    replyTo: replyToEmail,
    subject: finalSubject,
    html: htmlContent,
    headers,
    ...(customMessageId ? { messageId: customMessageId } : {}),
    // Attach the logo as a CID inline image for universal email client support
    ...(logoAttachment ? {
      attachments: [{
        filename: logoAttachment.filename,
        content: logoAttachment.content,
        contentType: logoAttachment.contentType,
        cid: logoAttachment.cid,
        contentDisposition: "inline" as const,
      }],
    } : {}),
  };

  if (manageUrl) {
    msg.list = {
      unsubscribe: {
        url: manageUrl,
        comment: "Unsubscribe or manage your subscription"
      }
    };
    headers["List-Unsubscribe-Post"] = "List-Unsubscribe=One-Click";
  }

  if (ccEmail) msg.cc = ccEmail;

  try {
    await transporter.sendMail(msg);

    // ── Merchant Notification Copy ──
    // Send a copy to the merchant if enabled, but don't let it crash the main flow
    if (notifyMerchant && type !== "receipt" && (type === "pause" || type === "resume" || type === "cancellation" || type === "reminder" || type === "recovery")) {
      try {
        const merchantMsg = {
          ...msg,
          to: replyToEmail, // Send to merchant's contact email
          replyTo: email,    // Reply-to goes to customer
          subject: `[Merchant Copy] ${finalSubject}`,
          ...(customMessageId ? { messageId: `<merchant-${idempotencyKey}@${fromDomain}>` } : {}),
        };
        await transporter.sendMail(merchantMsg);
      } catch (merchantError: any) {
        console.error("[sendDonationReceipt] Failed to send merchant copy via SMTP. Detailed error information:");
        console.error("- Error Message:", merchantError?.message || "No error message");
        console.error("- Error Stack:", merchantError?.stack || "No stack trace");
        console.error("- Error Code:", merchantError?.code || "No error code");
        console.error("- SMTP Command:", merchantError?.command || "No command");
        console.error("- SMTP Response:", merchantError?.response || "No response");
        console.error("- SMTP Response Code:", merchantError?.responseCode || "No response code");
        console.error("- Raw Error Object:");
        console.dir(merchantError, { depth: null });
      }
    }

    return { success: true };
  } catch (error: any) {
    console.error("[sendDonationReceipt] Email sending failed via SMTP. Detailed error information:");
    console.error("- Error Message:", error?.message || "No error message");
    console.error("- Error Stack:", error?.stack || "No stack trace");
    console.error("- Error Code:", error?.code || "No error code");
    console.error("- SMTP Command:", error?.command || "No command");
    console.error("- SMTP Response:", error?.response || "No response");
    console.error("- SMTP Response Code:", error?.responseCode || "No response code");
    console.error("- Raw Error Object:");
    console.dir(error, { depth: null });

    return { success: false, error: error?.message || String(error) };
  }
}

export async function sendPlanChangeConfirmation({
  shop,
  planName,
  email,
}: {
  shop: string;
  planName: string;
  email: string;
}) {
  const transporter = createSmtpTransporter();
  let verifiedFromEmail = (process.env.SMTP_FROM_EMAIL || process.env.SENDGRID_FROM_EMAIL || "").trim();
  if (!verifiedFromEmail) verifiedFromEmail = "donations@yourstore.com";

  if (!transporter) {
    console.error("[sendPlanChangeConfirmation] SMTP credentials missing from environment variables");
    return { success: false, error: "Missing SMTP configuration" };
  }

  const htmlContent = `
  <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; max-width: 600px; margin: 0 auto; color: #333; line-height: 1.6; background-color: #fff; padding: 24px; border: 1px solid #eee; border-radius: 12px; box-shadow: 0 4px 12px rgba(0,0,0,0.05);">
    <div style="text-align: center; margin-bottom: 32px;">
      <div style="font-size: 32px; margin-bottom: 8px;">🚀</div>
      <h1 style="color: #202223; font-size: 24px; font-weight: 700; margin: 0;">Plan Successfully Updated!</h1>
    </div>

    <div style="margin-bottom: 24px;">
      <p style="font-size: 16px; color: #444;">Hello,</p>
      <p style="font-size: 16px; color: #444;">Your store <strong>${shop}</strong> has been successfully switched to the <strong>${planName.charAt(0).toUpperCase() + planName.slice(1)} Plan</strong>.</p>
      <p style="font-size: 16px; color: #444;">Your new features are now active and ready to use.</p>
    </div>

    <div style="background-color: #f8f9fa; border-radius: 8px; padding: 16px; margin-bottom: 24px; border-left: 4px solid #6c4a79;">
      <div style="font-size: 14px; color: #666; text-transform: uppercase; letter-spacing: 0.5px; margin-bottom: 4px;">New Plan</div>
      <div style="font-size: 18px; font-weight: 700; color: #202223;">${planName.charAt(0).toUpperCase() + planName.slice(1)}</div>
    </div>

    <p style="font-size: 15px; color: #6D7175;">If you didn't authorize this change, please contact our support immediately.</p>

    <div style="border-top: 1px solid #eee; margin-top: 32px; padding-top: 24px; text-align: center; font-size: 14px; color: #999;">
      &copy; ${new Date().getFullYear()} Smart Donate. All rights reserved.
    </div>
  </div>
  `;

  const msg = {
    to: email,
    from: verifiedFromEmail,
    subject: `Your Smart Donate plan has been updated to ${planName.charAt(0).toUpperCase() + planName.slice(1)}`,
    html: htmlContent,
  };

  try {
    await transporter.sendMail(msg);
    return { success: true };
  } catch (error: any) {
    console.error("[sendPlanChangeConfirmation] Email sending failed via SMTP. Detailed error information:");
    console.error("- Error Message:", error?.message || "No error message");
    console.error("- Error Stack:", error?.stack || "No stack trace");
    console.error("- Error Code:", error?.code || "No error code");
    console.error("- SMTP Command:", error?.command || "No command");
    console.error("- SMTP Response:", error?.response || "No response");
    console.error("- SMTP Response Code:", error?.responseCode || "No response code");
    console.error("- Raw Error Object:");
    console.dir(error, { depth: null });
    return { success: false, error: error?.message || String(error) };
  }
}

export async function sendGdprDataRequestEmail({
  shop,
  customerEmail,
  customerId,
  data,
}: {
  shop: string;
  customerEmail?: string | null;
  customerId?: string | number | null;
  data: any;
}) {
  const transporter = createSmtpTransporter();
  let verifiedFromEmail = (process.env.SMTP_FROM_EMAIL || process.env.SENDGRID_FROM_EMAIL || "").trim();
  if (!verifiedFromEmail) verifiedFromEmail = "donations@yourstore.com";

  let merchantEmail = verifiedFromEmail;
  try {
    const settings = await db.emailSettings.findUnique({ where: { shop } });
    if (settings?.contactEmail) {
      merchantEmail = settings.contactEmail;
    } else {
      const session = await db.session.findFirst({ where: { shop, isOnline: false } });
      if (session?.email) {
        merchantEmail = session.email;
      }
    }
  } catch (err) {
    console.error("[sendGdprDataRequestEmail] Unable to resolve the merchant recipient.");
  }

  if (!transporter) {
    console.warn("[sendGdprDataRequestEmail] SMTP transporter is not configured.");
    return { success: false, error: "SMTP not configured" };
  }

  const donationsCount = data?.donations?.length || 0;
  const subscriptionsCount = (data?.customerSubscriptions?.length || 0) + (data?.subscriptions?.length || 0);
  const recoveryLogsCount = data?.paymentRecoveryLogs?.length || 0;
  const billingLogsCount = data?.billingAttemptLogs?.length || 0;

  const htmlContent = `
  <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; max-width: 650px; margin: 0 auto; color: #333; line-height: 1.6; background-color: #fff; padding: 24px; border: 1px solid #eee; border-radius: 12px;">
    <h2 style="color: #202223; margin-top: 0;">GDPR Customer Data Access Request</h2>
    <p>A customer data access request was received via Shopify for <strong>${escapeEmailHtml(shop)}</strong>.</p>

    <div style="background-color: #f8f9fa; padding: 16px; border-radius: 8px; margin-bottom: 20px;">
      <p style="margin: 4px 0;"><strong>Customer Email:</strong> ${escapeEmailHtml(customerEmail || "N/A")}</p>
      <p style="margin: 4px 0;"><strong>Customer ID:</strong> ${escapeEmailHtml(String(customerId || "N/A"))}</p>
      <p style="margin: 4px 0;"><strong>Requested At:</strong> ${new Date().toISOString()}</p>
    </div>

    <h3>Summary of Stored Personal Data</h3>
    <ul>
      <li><strong>Donations:</strong> ${donationsCount} record(s)</li>
      <li><strong>Subscriptions:</strong> ${subscriptionsCount} record(s)</li>
      <li><strong>Payment Recovery Logs:</strong> ${recoveryLogsCount} record(s)</li>
      <li><strong>Billing Attempt Logs:</strong> ${billingLogsCount} record(s)</li>
    </ul>

    <h3>Full Data Payload (JSON)</h3>
    <pre style="background: #202223; color: #f4f6f8; padding: 16px; border-radius: 8px; overflow-x: auto; font-size: 12px; white-space: pre-wrap;">${escapeEmailHtml(JSON.stringify(data, null, 2))}</pre>

    <p style="font-size: 13px; color: #6d7175; margin-top: 24px;">This automated notification fulfills Shopify App Store compliance requirements for GDPR customer data requests.</p>
  </div>
  `;

  const msg = {
    to: merchantEmail,
    from: verifiedFromEmail,
    subject: `[GDPR Compliance] Customer Data Request for ${shop}`,
    html: htmlContent,
  };

  try {
    await transporter.sendMail(msg);
    console.log(`[Compliance] GDPR data request email sent for ${shop}`);
    return { success: true };
  } catch (error: any) {
    console.error("[sendGdprDataRequestEmail] Failed to deliver the customer data export.");
    return { success: false, error: "Customer data export delivery failed" };
  }
}
