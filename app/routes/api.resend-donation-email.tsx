import type { ActionFunctionArgs } from "react-router";
import { data } from "react-router";
import { authenticate } from "../shopify.server";
import prisma from "../db.server";
import nodemailer from "nodemailer";
import { sendDonationReceipt } from "../utils/sendgrid.server";
import { hasActiveSubscription } from "../utils/features";
import { getShopFormatSettings } from "../utils/shop-format.server";
import { findDonationById } from "../utils/donation-helpers.server";

type GraphQLResult<Data> = { data?: Data | null };
type OrderAddress = {
    name?: string | null;
    address1?: string | null;
    address2?: string | null;
    city?: string | null;
    provinceCode?: string | null;
    zip?: string | null;
    country?: string | null;
    firstName?: string | null;
    lastName?: string | null;
};

function getErrorMessage(error: unknown): string {
    return error instanceof Error ? error.message : "Unknown error";
}

function getErrorField(error: unknown, field: string): unknown {
    if (typeof error !== "object" || error === null) return undefined;
    return Reflect.get(error, field);
}

export const action = async ({ request }: ActionFunctionArgs) => {
    const formData = await request.formData();
    const donationId = formData.get("donationId") as string;
    const logId = formData.get("logId") as string;

    let admin, session;
    try {
        const auth = await authenticate.admin(request);
        admin = auth.admin;
        session = auth.session;
    } catch (authError) {
        console.warn("[ResendAPI] Standard auth failed, trying HTTPS wrapper...", authError);
        const url = new URL(request.url);
        url.protocol = "https:";
        const secureRequest = new Request(url.toString(), {
            headers: request.headers,
            method: request.method,
        });
        const auth = await authenticate.admin(secureRequest);
        admin = auth.admin;
        session = auth.session;
    }

    const shop = session.shop;
    const shopFormat = await getShopFormatSettings(admin, request);

    const subscription = await prisma.planSubscription.findUnique({ where: { shop } });
    if (!hasActiveSubscription(subscription, "canSendReceiptEmail")) {
        return data({ success: false, error: "Receipt emails are available on Advanced and Pro plans." }, { status: 403 });
    }

    try {
        if (donationId) {
            // Handle legacy campaign receipt (scoped to authenticated shop)
            const donation = await prisma.donation.findFirst({
                where: { id: donationId, campaign: { shop } },
                include: {
                    campaign: true,
                },
            });

            if (!donation) {
                return data({ success: false, error: "Legacy donation record not found" }, { status: 404 });
            }

            if (!donation.donorEmail) {
                return data({ success: false, error: "Donation does not have an attached email" }, { status: 400 });
            }

            const emailSettings = await prisma.emailSettings.findUnique({
                where: { shop },
            });

            const defaultTemplateString = emailSettings?.receiptBody || `
          <h3>Donation Receipt</h3>
          <table border="1" style="border-collapse: collapse; width: 100%; max-width: 400px; text-align: left; font-size: 14px;">
            <tbody>
              <tr><th style="padding: 8px; border: 1px solid #ddd;">First Name:</th><td style="padding: 8px; border: 1px solid #ddd;">{{first_name}}</td></tr>
              <tr><th style="padding: 8px; border: 1px solid #ddd;">Last Name:</th><td style="padding: 8px; border: 1px solid #ddd;">{{last_name}}</td></tr>
              <tr><th style="padding: 8px; border: 1px solid #ddd;">Email:</th><td style="padding: 8px; border: 1px solid #ddd;">{{email}}</td></tr>
              <tr><th style="padding: 8px; border: 1px solid #ddd;">Date:</th><td style="padding: 8px; border: 1px solid #ddd;">{{date}}</td></tr>
              <tr><th style="padding: 8px; border: 1px solid #ddd;">Order Number:</th><td style="padding: 8px; border: 1px solid #ddd;">{{order_number}}</td></tr>
              <tr><th style="padding: 8px; border: 1px solid #ddd;">Donation Name:</th><td style="padding: 8px; border: 1px solid #ddd;">{{donation_name}}</td></tr>
              <tr><th style="padding: 8px; border: 1px solid #ddd;">Donate Price:</th><td style="padding: 8px; border: 1px solid #ddd;">{{price}}</td></tr>
              <tr><th style="padding: 8px; border: 1px solid #ddd;">Currency:</th><td style="padding: 8px; border: 1px solid #ddd;">{{currency}}</td></tr>
            </tbody>
          </table>
          <h3 style="margin-top: 16px;">Thanks For Donating!</h3>
        `;

            const donorNameParts = (donation.donorName || "").split(" ");
            const firstName = donorNameParts[0] || "Generous";
            const lastName = donorNameParts.slice(1).join(" ") || "Donor";

            const compiledTemplate = defaultTemplateString
                .replace(/{{first_name}}/g, firstName)
                .replace(/{{last_name}}/g, lastName)
                .replace(/{{email}}/g, donation.donorEmail)
                .replace(/{{date}}/g, new Intl.DateTimeFormat(shopFormat.locale, {
                    dateStyle: "long",
                    timeZone: shopFormat.timeZone,
                }).format(donation.createdAt))
                .replace(/{{order_number}}/g, donation.orderId || "N/A")
                .replace(/{{donation_name}}/g, donation.campaign.name)
                .replace(/{{price}}/g, new Intl.NumberFormat(shopFormat.locale, {
                    style: "currency",
                    currency: donation.currency || shopFormat.currency,
                }).format(donation.amount))
                .replace(/{{currency}}/g, "");

            let transporter;
            if (process.env.SMTP_HOST && process.env.SMTP_USER) {
                transporter = nodemailer.createTransport({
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
            } else {
                console.error("[ResendAPI] No SMTP details found in .env. Cannot send email.");
                return data({ success: false, error: "SMTP settings not configured on server" }, { status: 400 });
            }

            try {
                const emailSubject = emailSettings?.receiptSubject || "Donation Receipt";

                const info = await transporter.sendMail({
                    from: process.env.SMTP_FROM_EMAIL || '"Donations App" <no-reply@donations.app>',
                    to: donation.donorEmail,
                    subject: emailSubject,
                    html: compiledTemplate,
                });

                console.log("Email sent successfully! Message ID: %s", info.messageId);
                return data({ success: true, message: "Email sent successfully" });
            } catch (emailError) {
                const errorMessage = getErrorMessage(emailError);
                console.error("[ResendAPI] Failed to send email via SMTP. Detailed error information:");
                console.error("- Error Message:", errorMessage);
                console.error("- Error Stack:", getErrorField(emailError, "stack") || "No stack trace");
                console.error("- Error Code:", getErrorField(emailError, "code") || "No error code");
                console.error("- SMTP Command:", getErrorField(emailError, "command") || "No command");
                console.error("- SMTP Response:", getErrorField(emailError, "response") || "No response");
                console.error("- SMTP Response Code:", getErrorField(emailError, "responseCode") || "No response code");
                console.error("- Raw Error Object:");
                console.dir(emailError, { depth: null });
                return data({ success: false, error: "SMTP Error: " + errorMessage }, { status: 500 });
            }
        } else if (logId) {
            // Handle POS, Recurring, Roundup, or Preset receipt (scoped to authenticated shop)
            const found = await findDonationById(logId, shop);
            if (!found) {
                console.warn("[ResendAPI] Log not found for ID:", logId);
                return data({ success: false, error: "Log record not found" }, { status: 404 });
            }

            const logType = found.source;
            const presetDonation = logType === "preset" ? found.record : null;
            const log = logType !== "preset" ? found.record : null;

            let orderIdForQuery = presetDonation
                ? presetDonation.orderId
                : log?.orderId;

            if (!orderIdForQuery) {
                console.warn("[ResendAPI] Order ID missing in DB record. logType:", logType);
                return data({ success: false, error: "No order associated with this donation record" }, { status: 400 });
            }

            if (!orderIdForQuery.startsWith("gid://")) {
                orderIdForQuery = `gid://shopify/Order/${orderIdForQuery}`;
            }

            const orderResponse = await admin.graphql(
                `#graphql
          query getOrder($id: ID!) {
            order(id: $id) {
              name
              email
              shippingAddress {
                name address1 address2 city provinceCode zip country
              }
              billingAddress {
                name address1 address2 city provinceCode zip country
                firstName
                lastName
              }
            }
          }`,
                { variables: { id: orderIdForQuery } }
            );
            const orderData = await orderResponse.json() as GraphQLResult<{
                order?: {
                    name?: string | null;
                    email?: string | null;
                    shippingAddress?: OrderAddress | null;
                    billingAddress?: OrderAddress | null;
                } | null;
            }>;
            const order = orderData.data?.order;

            if (!order || !order.email) {
                console.error("[ResendAPI] Order fetch failed or missing email:", JSON.stringify(orderData));
                return data({ success: false, error: "Could not find Shopify order or recipient email" }, { status: 404 });
            }

            const customerName = order.billingAddress ? `${order.billingAddress.firstName || ""} ${order.billingAddress.lastName || ""}`.trim() : "";

            const shippingAddr = order.shippingAddress
                ? `${order.shippingAddress.name}\n${order.shippingAddress.address1}${order.shippingAddress.address2 ? ` ${order.shippingAddress.address2}` : ""}\n${order.shippingAddress.city}, ${order.shippingAddress.provinceCode || ""} ${order.shippingAddress.zip}\n${order.shippingAddress.country}`
                : "";
            const billingAddr = order.billingAddress
                ? `${order.billingAddress.name}\n${order.billingAddress.address1}${order.billingAddress.address2 ? ` ${order.billingAddress.address2}` : ""}\n${order.billingAddress.city}, ${order.billingAddress.provinceCode || ""} ${order.billingAddress.zip}\n${order.billingAddress.country}`
                : "";

            let freqLabel = "One-time";
            if (logType === "recurring" && log && "frequency" in log) {
                freqLabel = log.frequency === "weekly" ? "Weekly" : log.frequency === "monthly" ? "Monthly" : "One-time";
            }

            const config = await prisma.recurringDonationConfig.findUnique({ where: { shop } });
            const donationProductId = config?.productId || "9946640679159";

            let productTitleForEmail = "Donation";
            if (presetDonation) {
                productTitleForEmail = presetDonation.campaign?.name || "Preset Donation";
            } else {
                const detailResponse = await admin.graphql(
                    `#graphql
              query getOrderDetail($id: ID!) {
                order(id: $id) {
                  lineItems(first: 20) {
                    edges {
                      node {
                        title
                        customAttributes { key value }
                        variant {
                            product {
                                id
                            }
                        }
                      }
                    }
                  }
                }
              }`,
                    { variables: { id: orderIdForQuery } }
                );
                const detailData = await detailResponse.json() as GraphQLResult<{
                    order?: {
                        lineItems?: {
                            edges?: Array<{
                                node: {
                                    title?: string | null;
                                    customAttributes?: Array<{ key: string; value: string }> | null;
                                    variant?: { product?: { id?: string | null } | null } | null;
                                };
                            }> | null;
                        } | null;
                    } | null;
                }>;
                const lineItems = detailData.data?.order?.lineItems?.edges?.map((edge) => edge.node) || [];

                // Try to find global donation product first
                let donationItem = lineItems.find((lineItem) => lineItem.variant?.product?.id?.includes(donationProductId));

                // If not found and it's a roundup, look for the roundup line item
                if (!donationItem && logType === 'roundup') {
                    donationItem = lineItems.find((lineItem) => {
                        return (lineItem.customAttributes || []).some((property) =>
                            (property.key.toLowerCase() === "type" || property.key.toLowerCase() === "_type") &&
                            (property.value.toLowerCase() === "roundup" || property.value.toLowerCase() === "extra")
                        );
                    });
                }

                productTitleForEmail = donationItem?.title || (logType === 'roundup' ? "Round-Up Donation" : "Donation");
            }

            let nextBillingDate = "";
            const createdDate = new Date(presetDonation ? presetDonation.createdAt : log?.createdAt || new Date());
            const frequencyFromLog = presetDonation ? "one_time" : (log && "frequency" in log ? log.frequency : "one_time");

            if (frequencyFromLog === "weekly") {
                createdDate.setDate(createdDate.getDate() + 7);
                nextBillingDate = new Intl.DateTimeFormat(shopFormat.locale, { month: "short", day: "numeric", year: "numeric", timeZone: shopFormat.timeZone }).format(createdDate);
            } else if (frequencyFromLog === "monthly") {
                createdDate.setDate(createdDate.getDate() + 30);
                nextBillingDate = new Intl.DateTimeFormat(shopFormat.locale, { month: "short", day: "numeric", year: "numeric", timeZone: shopFormat.timeZone }).format(createdDate);
            }

            const donationAmount = presetDonation
                ? (presetDonation.amount || 0).toFixed(2)
                : ((log?.donationAmount || 0).toFixed(2));

            const res = await sendDonationReceipt({
                email: order.email,
                name: customerName,
                amount: donationAmount,
                orderNumber: order.name || orderIdForQuery,
                shop,
                donationName: presetDonation ? presetDonation.campaign?.name : productTitleForEmail,
                frequency: freqLabel,
                shippingAddress: shippingAddr,
                billingAddress: billingAddr,
                productTitle: productTitleForEmail,
                manageUrl: freqLabel !== "One-time" ? `https://${shop}/account/subscriptions` : undefined,
                nextBillingDate,
                currencyCode: presetDonation?.currency || log?.currency || shopFormat.currency,
                locale: shopFormat.locale,
                timeZone: shopFormat.timeZone,
            });

            if (res.success) {
                if (logType === 'pos' && log) {
                    await prisma.posDonationLog.updateMany({
                        where: { id: logId, shop },
                        data: { receiptStatus: "sent", receiptSentAt: new Date(), isResent: true }
                    });
                } else if (logType === 'recurring' && log) {
                    await prisma.recurringDonationLog.updateMany({
                        where: { id: logId, shop },
                        data: { receiptStatus: "sent", receiptSentAt: new Date(), isResent: true }
                    });
                } else if (logType === 'roundup' && log) {
                    await prisma.roundUpDonationLog.updateMany({
                        where: { id: logId, shop },
                        data: { receiptStatus: "sent", receiptSentAt: new Date(), isResent: true }
                    });
                } else if (logType === 'preset' && presetDonation) {
                    await prisma.donation.updateMany({
                        where: { id: logId, campaign: { shop } },
                        data: { receiptStatus: "sent", isResent: true }
                    });
                }
                return data({ success: true });
            } else {
                console.error("[ResendAPI] SendGrid Error:", res.error);
                return data({ success: false, error: "Email Service Error: " + res.error }, { status: 500 });
            }
        } else {
            return data({ success: false, error: "No valid donation or log ID provided" }, { status: 400 });
        }
    } catch (globalError) {
        console.error("[ResendAPI] Fatal Action Error:", globalError);
        return data({ success: false, error: "Internal Server Error: " + getErrorMessage(globalError) }, { status: 500 });
    }
};
