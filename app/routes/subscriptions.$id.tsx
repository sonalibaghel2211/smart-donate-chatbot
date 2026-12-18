import type { LoaderFunctionArgs, ActionFunctionArgs } from "react-router";
import { authenticate } from "../shopify.server";
import prisma from "../db.server";
import { getShopFormatSettings } from "../utils/shop-format.server";
import { escapeReceiptHtml } from "../utils/receipt-shared";

function normalizeNumericId(value: string | null | undefined): string | null {
  if (!value) return null;
  const trimmed = value.trim();
  return /^\d+$/.test(trimmed) ? trimmed : null;
}

export const loader = async ({ request, params }: LoaderFunctionArgs) => {
  let liquid: any;
  let admin: any;
  let shop = "";

  try {
    const authResult = await authenticate.public.appProxy(request);
    liquid = authResult.liquid;
    admin = authResult.admin;
    shop = authResult.session?.shop || "";
  } catch (authErr) {
    console.error("[SubscriptionDetailAppProxy] Auth Error:", authErr);
    let errorMessage = authErr instanceof Error ? authErr.message : String(authErr);
    if (authErr instanceof Response) {
      errorMessage = `Shopify AppProxy authentication threw a Response with Status ${authErr.status}. This usually means proxy verification failed due to signature mismatch, incorrect app client secret in env variables, or missing offline session.`;
    }
    return new Response(
      `
      <div style="max-width:700px;margin:60px auto;font-family:sans-serif;padding:0 24px;text-align:center;">
        <h2 style="color:#dc2626;font-size:24px;margin-bottom:8px;">App Proxy Authentication Failed</h2>
        <p style="color:#555;margin:0 0 24px;font-size:15px;">Your store could not authenticate the app proxy request.</p>
        <div style="background:#fee2e2;border:1px solid #fecaca;color:#991b1b;padding:20px;border-radius:8px;text-align:left;font-family:monospace;margin-top:16px;">
          <strong style="display:block;margin-bottom:8px;font-size:14px;">Error Details:</strong>
          <pre style="margin:0;white-space:pre-wrap;font-size:13px;line-height:1.5;">${escapeReceiptHtml(errorMessage)}</pre>
        </div>
      </div>
      `,
      {
        status: 200,
        headers: { "Content-Type": "text/html" }
      }
    );
  }
  const shopFormat = await getShopFormatSettings(admin, request);
  const url = new URL(request.url);
  const customerId = normalizeNumericId(url.searchParams.get("logged_in_customer_id"));
  const subscriptionId = normalizeNumericId(params.id);
  const successMsg = url.searchParams.get("success");
  const errorMsg = url.searchParams.get("error");

  // ── Check merchant plan is active ──
  try {
    const planSub = await prisma.planSubscription.findUnique({ where: { shop } });
    if (!planSub || planSub.status !== "active") {
      return liquid(`
        <div style="max-width:600px;margin:60px auto;font-family:sans-serif;text-align:center;">
          <h2>Service Unavailable</h2>
          <p style="color:#666;">Subscription management is currently unavailable. Please try again later.</p>
        </div>
      `);
    }
  } catch (e) {
    // If plan check fails, allow access (fail-open for plan check only)
    console.error("[SubscriptionDetail] Plan check error:", e);
  }

  if (!customerId) {
    return liquid(`
      <div style="max-width:600px;margin:60px auto;font-family:sans-serif;text-align:center;">
        <h2>Please log in</h2>
        <a href="{{ routes.account_login_url }}">Log In</a>
      </div>
    `);
  }

  if (!subscriptionId) {
    return liquid(`
      <div style="max-width:700px;margin:40px auto;text-align:center;">
        <h2>Subscription not found</h2>
        <a href="/apps/smart-donate/subscriptions?logged_in_customer_id=${encodeURIComponent(customerId)}">← Back</a>
      </div>
    `);
  }

  // ── Verify customer ID is real ──
  try {
    const customerCheckRes = await admin.graphql(
      `#graphql
      query verifyCustomerExists($id: ID!) {
        customer(id: $id) { id }
      }`,
      { variables: { id: `gid://shopify/Customer/${customerId}` } }
    );
    const customerCheckJson: any = await customerCheckRes.json();
    if (!customerCheckJson?.data?.customer?.id) {
      return new Response(
        `
        <div style="max-width:700px;margin:40px auto;text-align:center;font-family:sans-serif;">
          <h2 style="color:#d32f2f;">Access Denied</h2>
          <p>Invalid customer identity. Please log in to your account.</p>
          <a href="/account/login" style="color:#6C4A79;text-decoration:none;">Log In</a>
        </div>
        `,
        { status: 403, headers: { "Content-Type": "text/html" } }
      );
    }
  } catch (custErr) {
    console.error("[SubscriptionDetail] Customer verification failed:", custErr);
    return new Response(
      `
      <div style="max-width:700px;margin:40px auto;text-align:center;font-family:sans-serif;">
        <h2 style="color:#d32f2f;">Access Denied</h2>
        <p>Could not verify your identity. Please log in to your account.</p>
        <a href="/account/login" style="color:#6C4A79;text-decoration:none;">Log In</a>
      </div>
      `,
      { status: 403, headers: { "Content-Type": "text/html" } }
    );
  }

  try {
    const fullGid = `gid://shopify/SubscriptionContract/${subscriptionId}`;

    const response = await admin.graphql(
      `#graphql
      query getSubscriptionDetails($id: ID!) {
        subscriptionContract(id: $id) {
          id
          status
          createdAt
          nextBillingDate
          currencyCode
          customer {
            id
          }
          lines(first: 10) {
            edges {
              node {
                title
                quantity
                currentPrice {
                  amount
                  currencyCode
                }
              }
            }
          }
          originOrder {
            id
            name
          }
          customerPaymentMethod {
            id
            instrument {
              __typename
              ... on CustomerCreditCard {
                brand
                lastDigits
                expiryMonth
                expiryYear
              }
              ... on CustomerPaypalBillingAgreement {
                paypalAccountEmail
              }
            }
          }
        }
      }`,
      { variables: { id: fullGid } }
    );

    const json = await response.json();
    const contract = json?.data?.subscriptionContract;

    if (!contract) {
      return liquid(`
        <div style="max-width:700px;margin:40px auto;text-align:center;">
          <h2>Subscription not found</h2>
          <a href="/apps/smart-donate/subscriptions?logged_in_customer_id=${encodeURIComponent(customerId)}">← Back</a>
        </div>
      `);
    }

    const contractCustomerId = contract.customer?.id;
    const requestedCustomerGid = `gid://shopify/Customer/${customerId}`;

    if (!contractCustomerId || contractCustomerId !== requestedCustomerGid) {
      return new Response(
        `
        <div style="max-width:700px;margin:40px auto;text-align:center;font-family:sans-serif;">
          <h2 style="color:#d32f2f;">Access Denied</h2>
          <p>You do not have permission to view or manage this subscription.</p>
          <a href="/apps/smart-donate/subscriptions?logged_in_customer_id=${encodeURIComponent(customerId)}" style="color:#6C4A79;text-decoration:none;">← Back to Subscriptions</a>
        </div>
        `,
        {
          status: 403,
          headers: { "Content-Type": "text/html" }
        }
      );
    }

    const lines = contract.lines?.edges?.map((e: any) => e.node) ?? [];
    const total = lines.reduce((sum: number, line: any) => {
      return sum + (parseFloat(line.currentPrice?.amount ?? "0") * (line.quantity ?? 1));
    }, 0);

    const fmtDate = (d: string) => new Intl.DateTimeFormat(shopFormat.locale, {
      dateStyle: "long",
      timeZone: shopFormat.timeZone,
    }).format(new Date(d));

    const productNames = lines.map((l: any) => l.title).join(", ");
    const orderNumber = contract.originOrder?.name || 'N/A';

    const paymentMethod = contract.customerPaymentMethod;
    let paymentMethodString = "No payment method on file";
    let paymentExpiry = "";
    if (paymentMethod?.instrument) {
      const type = paymentMethod.instrument.__typename;
      if (type === "CustomerCreditCard") {
        const { brand, lastDigits, expiryMonth, expiryYear } = paymentMethod.instrument;
        paymentMethodString = `${brand ? brand.toUpperCase() : "Card"} ending in ${lastDigits || "****"}`;
        if (expiryMonth && expiryYear) paymentExpiry = `Expires ${expiryMonth}/${expiryYear}`;
      } else if (type === "CustomerPaypalBillingAgreement") {
        const email = paymentMethod.instrument.paypalAccountEmail;
        paymentMethodString = email ? `PayPal (${email})` : `PayPal Account`;
      } else {
        paymentMethodString = "Linked payment account";
      }
    }

    const canPause = contract.status === "ACTIVE";
    const canActivate = contract.status === "PAUSED";
    const canCancel = contract.status === "ACTIVE" || contract.status === "PAUSED";

    const html = `
      <style>
        .sd-sub-page{max-width:960px;margin:30px auto;padding:0 18px;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;color:#14213d}
        .sd-sub-back{display:inline-flex;align-items:center;gap:8px;margin:0 0 18px;color:#475569;text-decoration:none;font-size:14px;font-weight:600}
        .sd-sub-card{overflow:hidden;border:1px solid #e2e8f0;border-radius:20px;background:#fff;box-shadow:0 6px 22px rgba(20,33,61,.05)}
        .sd-sub-header{display:flex;align-items:center;justify-content:space-between;gap:16px;padding:24px 28px;background:linear-gradient(105deg,#fff 0%,#f8fafc 58%,#e8f8f3 100%)}
        .sd-sub-title-group{display:flex;align-items:center;gap:16px;min-width:0}
        .sd-sub-icon{display:grid;place-items:center;width:58px;height:58px;flex:0 0 58px;border-radius:16px;background:#d1fae5;color:#059669}
        .sd-sub-icon svg{width:31px;height:31px}
        .sd-sub-title{margin:0 0 5px;font-size:25px;line-height:1.2;font-weight:750;color:#101827}
        .sd-sub-subtitle{margin:0;color:#475569;font-size:16px}
        .sd-sub-order{margin:5px 0 0;color:#94a3b8;font-size:13px}
        .sd-sub-status{padding:8px 14px;border-radius:999px;font-size:12px;font-weight:750;text-transform:capitalize;white-space:nowrap}
        .sd-sub-body{display:grid;grid-template-columns:1.2fr 1fr;gap:28px;padding:26px 28px}
        .sd-sub-amount-label,.sd-sub-detail-label{display:block;margin-bottom:6px;color:#64748b;font-size:14px;font-weight:600}
        .sd-sub-amount{margin:0 0 18px;color:#101827;font-size:36px;line-height:1.15;font-weight:750}
        .sd-sub-payment{padding-top:16px;border-top:1px solid #e2e8f0}
        .sd-sub-payment-box{display:flex;align-items:center;gap:12px;padding:13px 15px;border:1px solid #dbe3ee;border-radius:13px;background:#f8fafc;color:#14213d;font-size:14px}
        .sd-sub-payment-box svg{width:26px;height:26px;flex:0 0 26px;color:#64748b}
        .sd-sub-payment-main{font-weight:650}
        .sd-sub-payment-expiry{display:block;margin-top:3px;color:#64748b;font-size:12px;font-weight:400}
        .sd-sub-details{padding-left:28px;border-left:1px solid #e2e8f0}
        .sd-sub-detail-row{display:flex;gap:14px;padding:8px 0;border-bottom:1px solid #e2e8f0}
        .sd-sub-detail-row:last-child{border:0}
        .sd-sub-detail-icon{width:22px;height:22px;flex:0 0 22px;color:#64748b}
        .sd-sub-detail-value{display:block;color:#101827;font-size:16px;font-weight:650}
        .sd-sub-actions{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:12px;margin:0 28px;padding:20px 0 26px;border-top:1px solid #e2e8f0}
        .sd-sub-actions form{min-width:0}
        .sd-sub-action{display:flex;align-items:center;justify-content:center;gap:9px;width:100%;min-height:54px;padding:10px 12px;border:1px solid transparent;border-radius:13px;font:inherit;font-size:14px;font-weight:700;cursor:pointer;transition:filter .15s ease,transform .15s ease}
        .sd-sub-action:hover{filter:brightness(.98);transform:translateY(-1px)}
        .sd-sub-action svg{width:20px;height:20px;flex:0 0 20px}
        .sd-sub-pause{background:#fff7df;color:#92400e;border-color:#fde68a}
        .sd-sub-resume{background:#dcfce7;color:#166534;border-color:#bbf7d0}
        .sd-sub-cancel{background:#fff0f1;color:#b91c1c;border-color:#fecdd3}
        .sd-sub-payment-action{background:#087f5b;color:#fff;border-color:#087f5b}
        .sd-sub-message{position:relative;display:flex;align-items:center;margin:0 0 18px;padding:13px 44px 13px 16px;border-radius:12px;transition:opacity .5s ease}
        .sd-sub-message button{position:absolute;right:10px;top:50%;transform:translateY(-50%);padding:4px;border:0;background:transparent;font-size:20px;cursor:pointer}
        @media(max-width:760px){.sd-sub-page{margin:22px auto;padding:0 14px}.sd-sub-header{padding:20px 18px}.sd-sub-title-group{gap:12px}.sd-sub-icon{width:48px;height:48px;flex-basis:48px;border-radius:14px}.sd-sub-icon svg{width:26px;height:26px}.sd-sub-title{font-size:21px}.sd-sub-subtitle{font-size:14px}.sd-sub-body{grid-template-columns:1fr;gap:20px;padding:20px 18px}.sd-sub-details{padding:18px 0 0;border-top:1px solid #e2e8f0;border-left:0}.sd-sub-actions{grid-template-columns:1fr;margin:0 18px;padding:18px 0 22px;gap:9px}.sd-sub-action{min-height:50px;font-size:14px}.sd-sub-amount{font-size:32px}}
        @media(max-width:420px){.sd-sub-header{align-items:flex-start;gap:8px}.sd-sub-title-group{align-items:flex-start;gap:9px}.sd-sub-icon{width:40px;height:40px;flex-basis:40px}.sd-sub-icon svg{width:22px;height:22px}.sd-sub-title{font-size:18px}.sd-sub-status{padding:6px 9px;font-size:11px}}
      </style>
      <div class="sd-sub-page">
        <a class="sd-sub-back" href="/apps/smart-donate/subscriptions?logged_in_customer_id=${encodeURIComponent(customerId)}"><span aria-hidden="true">←</span> Back to Subscriptions</a>
        ${successMsg ? `
          <div id="subscription-success-msg" class="sd-sub-message" style="background:#d1fae5;color:#065f46;">
            <span style="flex:1;">✓ ${escapeReceiptHtml(successMsg)}</span>
            <button type="button" style="color:#065f46;">&times;</button>
          </div>
        ` : ''}
        ${errorMsg ? `
          <div id="subscription-error-msg" class="sd-sub-message" style="background:#fee2e2;color:#991b1b;">
            <span style="flex:1;">✗ ${escapeReceiptHtml(errorMsg)}</span>
            <button type="button" style="color:#991b1b;">&times;</button>
          </div>
        ` : ''}
        <section class="sd-sub-card">
          <header class="sd-sub-header">
            <div class="sd-sub-title-group">
              <span class="sd-sub-icon" aria-hidden="true">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M3 7.5 12 3l9 4.5-9 4.5-9-4.5Z"/><path d="M6 9v5c3.5 3 8.5 3 12 0V9M21 8v6"/><circle cx="21" cy="16" r="1"/></svg>
              </span>
              <div>
                <h1 class="sd-sub-title">${escapeReceiptHtml(productNames)}</h1>
                <p class="sd-sub-subtitle">Subscription <span style="padding:0 8px;">•</span> Order ${escapeReceiptHtml(orderNumber)}</p>
              </div>
            </div>
            <span class="sd-sub-status" style="background:${contract.status === 'ACTIVE' ? '#d1fae5' : contract.status === 'PAUSED' ? '#fef3c7' : '#fee2e2'};color:${contract.status === 'ACTIVE' ? '#166534' : contract.status === 'PAUSED' ? '#92400e' : '#991b1b'};">${escapeReceiptHtml(String(contract.status || "").toLowerCase())}</span>
          </header>
          <div class="sd-sub-body">
            <div>
              <span class="sd-sub-amount-label">Amount</span>
              <p class="sd-sub-amount">${escapeReceiptHtml(new Intl.NumberFormat(shopFormat.locale, { style: "currency", currency: contract.currencyCode || lines[0]?.currentPrice?.currencyCode || shopFormat.currency }).format(total))}<span style="margin-left:10px;color:#64748b;font-size:17px;font-weight:500;">per billing cycle</span></p>
              <div class="sd-sub-payment">
                <span class="sd-sub-detail-label">Payment Method</span>
                <div class="sd-sub-payment-box">
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="5" width="18" height="14" rx="2"/><path d="M3 10h18M7 15h3"/></svg>
                  <span class="sd-sub-payment-main">${escapeReceiptHtml(paymentMethodString)}${paymentExpiry ? `<span class="sd-sub-payment-expiry">${escapeReceiptHtml(paymentExpiry)}</span>` : ""}</span>
                </div>
              </div>
            </div>
            <div class="sd-sub-details">
              <div class="sd-sub-detail-row">
                <svg class="sd-sub-detail-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="5" width="18" height="16" rx="2"/><path d="M16 3v4M8 3v4M3 10h18"/></svg>
                <div><span class="sd-sub-detail-label">Next billing</span><span class="sd-sub-detail-value">${contract.nextBillingDate ? escapeReceiptHtml(fmtDate(contract.nextBillingDate)) : '—'}</span></div>
              </div>
              <div class="sd-sub-detail-row">
                <svg class="sd-sub-detail-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="5" width="18" height="16" rx="2"/><path d="M16 3v4M8 3v4M3 10h18m4 3-2 2-1.5-1.5"/></svg>
                <div><span class="sd-sub-detail-label">Started</span><span class="sd-sub-detail-value">${escapeReceiptHtml(fmtDate(contract.createdAt))}</span></div>
              </div>
            </div>
          </div>
          <div class="sd-sub-actions">
            ${canPause ? `
              <form method="POST">
                <input type="hidden" name="_action" value="pause">
                <button type="submit" class="sd-sub-action sd-sub-pause"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M8 5v14M16 5v14"/></svg>Pause Subscription</button>
              </form>
            ` : ''}
            ${canActivate ? `
              <form method="POST">
                <input type="hidden" name="_action" value="activate">
                <button type="submit" class="sd-sub-action sd-sub-resume"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m7 4 13 8-13 8V4Z"/></svg>Resume Subscription</button>
              </form>
            ` : ''}
            ${canCancel ? `
              <form method="POST" onsubmit="return confirm('Cancel this subscription? This cannot be undone.');">
                <input type="hidden" name="_action" value="cancel">
                <button type="submit" class="sd-sub-action sd-sub-cancel"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 7h16M10 11v6m4-6v6M5 7l1 14h12l1-14M9 7V4h6v3"/></svg>Cancel Subscription</button>
              </form>
            ` : ''}
            ${paymentMethod?.id ? `
              <form method="POST">
                <input type="hidden" name="_action" value="update_payment_method">
                <input type="hidden" name="customerPaymentMethodId" value="${escapeReceiptHtml(String(paymentMethod.id))}">
                <button type="submit" class="sd-sub-action sd-sub-payment-action"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="5" width="18" height="14" rx="2"/><path d="M3 10h18M7 15h3"/></svg>Update Payment Method</button>
              </form>
            ` : ''}
          </div>
        </section>
      </div>
    `;

    const finalHtml = `
      ${html}
      <script>
        (function() {
          function setupMsg(id) {
            var el = document.getElementById(id);
            if (!el) return;

            // Auto-hide after 5 seconds
            setTimeout(function() {
              el.style.opacity = '0';
              setTimeout(function() { el.style.display = 'none'; }, 500);
            }, 5000);

            // Close button handler
            var btn = el.querySelector('button');
            if (btn) {
              btn.onclick = function() { el.style.display = 'none'; };
            }
          }

          setupMsg('subscription-success-msg');
          setupMsg('subscription-error-msg');

          // Clean URL parameters
          if (window.history.replaceState) {
            var url = new URL(window.location.href);
            var changed = false;
            if (url.searchParams.has('success')) { url.searchParams.delete('success'); changed = true; }
            if (url.searchParams.has('error')) { url.searchParams.delete('error'); changed = true; }
            if (changed) {
              window.history.replaceState({}, '', url.toString());
            }
          }
        })();
      </script>
    `;

    return liquid(finalHtml);
  } catch (err) {
    console.error("Error:", err);
    return liquid(`
      <div style="max-width:700px;margin:40px auto;text-align:center;">
        <h2>Error loading subscription</h2>
        <p style="color:#666;">${escapeReceiptHtml(err instanceof Error ? err.message : 'Unknown error')}</p>
        <a href="/apps/smart-donate/subscriptions?logged_in_customer_id=${encodeURIComponent(customerId)}">← Back to Subscriptions</a>
      </div>
    `);
  }
};

export const action = async ({ request, params }: ActionFunctionArgs) => {
  const url = new URL(request.url);
  const { admin, session } = await authenticate.public.appProxy(request);
  const shop = session?.shop || url.searchParams.get("shop");

  if (!admin) {
    return new Response("Unauthorized", { status: 401 });
  }
  const customerId = normalizeNumericId(url.searchParams.get("logged_in_customer_id"));
  const subscriptionId = normalizeNumericId(params.id);

  if (!customerId) {
    return new Response("Missing customer authentication", { status: 401 });
  }
  if (!subscriptionId) {
    return new Response("Subscription not found", { status: 404 });
  }

  // Verify customer ownership of the subscription contract and bind payment method ID
  let verifiedPaymentMethodId: string | null = null;
  try {
    const fullGid = `gid://shopify/SubscriptionContract/${subscriptionId}`;
    const checkResponse = await admin.graphql(
      `#graphql
      query verifyContractOwner($id: ID!) {
        subscriptionContract(id: $id) {
          customer {
            id
          }
          customerPaymentMethod {
            id
          }
        }
      }`,
      { variables: { id: fullGid } }
    );
    const checkJson: any = await checkResponse.json();
    const contract = checkJson?.data?.subscriptionContract;
    if (!contract) {
      return new Response("Subscription not found", { status: 404 });
    }
    const contractCustomerId = contract.customer?.id;
    const requestedCustomerGid = `gid://shopify/Customer/${customerId}`;
    if (!contractCustomerId || contractCustomerId !== requestedCustomerGid) {
      return new Response("Forbidden: You do not own this subscription", { status: 403 });
    }
    verifiedPaymentMethodId = contract.customerPaymentMethod?.id || null;
  } catch (err) {
    console.error("Verification error:", err);
    return new Response("Verification error", { status: 500 });
  }

  const formData = await request.formData();
  const actionType = formData.get("_action") as any;

  try {
    if (actionType === "update_payment_method") {
      const customerPaymentMethodId = String(formData.get("customerPaymentMethodId") || "").trim();
      if (!verifiedPaymentMethodId || !customerPaymentMethodId || customerPaymentMethodId !== verifiedPaymentMethodId) {
        return new Response("Forbidden: Invalid payment method for this subscription", { status: 403 });
      }

      const response = await admin.graphql(
        `#graphql
        mutation customerPaymentMethodSendUpdateEmail($customerPaymentMethodId: ID!) {
          customerPaymentMethodSendUpdateEmail(customerPaymentMethodId: $customerPaymentMethodId) {
            userErrors {
              field
              message
            }
          }
        }`,
        { variables: { customerPaymentMethodId: verifiedPaymentMethodId } }
      );
      const json = await response.json();
      const errors = json.data?.customerPaymentMethodSendUpdateEmail?.userErrors || [];

      if (errors.length > 0) {
        throw new Error(errors[0].message);
      }

      return new Response(null, {
        status: 302,
        headers: {
          Location: `/apps/smart-donate/subscriptions/${encodeURIComponent(subscriptionId)}?logged_in_customer_id=${encodeURIComponent(customerId)}&success=${encodeURIComponent("Update payment link has been sent to your email.")}`,
        },
      });
    }

    const { performSubscriptionAction } = await import("../utils/subscription-actions.server");
    const result = await performSubscriptionAction({
      admin,
      shop: shop || "",
      subscriptionId,
      actionType,
      request,
    });

    return new Response(null, {
      status: 302,
      headers: {
        Location: `/apps/smart-donate/subscriptions/${encodeURIComponent(subscriptionId)}?logged_in_customer_id=${encodeURIComponent(customerId)}&success=${encodeURIComponent(result.message)}`,
      },
    });
  } catch (err) {
    const errorMessage = err instanceof Error ? err.message : "Failed to update subscription";
    console.error(`Failed to ${actionType}:`, err);

    return new Response(null, {
      status: 302,
      headers: {
        Location: `/apps/smart-donate/subscriptions/${encodeURIComponent(subscriptionId)}?logged_in_customer_id=${encodeURIComponent(customerId)}&error=${encodeURIComponent(errorMessage)}`,
      },
    });
  }
};
