/**
 * donation-cart.js
 * Handles the Donation Campaign (Cart Page) Theme App Block.
 *
 * Responsibilities:
 *  1. Fetch active campaigns from the Donation App backend.
 *  2. Read the current Shopify cart to detect any existing donation line item.
 *  3. Render a compact donation widget:
 *       - If NO donation in cart  → show amount picker + "Add Donation" button.
 *       - If donation IS in cart  → show current donation amount + "Update" and
 *         "Remove" buttons.
 *  4. All cart mutations use the Shopify AJAX Cart API.
 */

(function () {
  "use strict";

  /* ─── Utilities ──────────────────────────────────────────────────────────── */

  function formatCurrency(amount, currencyIso, locale) {
    const num = parseFloat(amount);
    if (isNaN(num)) return String(amount);
    return new Intl.NumberFormat(locale, {
      style: "currency",
      currency: currencyIso,
    }).format(num);
  }

  function escapeHtml(value) {
    return String(value || "").replace(/[&<>"']/g, function (character) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[character];
    });
  }

  function resolveApiUrl() {
    return "/apps/smart-donate/api/campaigns";
  }

  function setFeedback(el, msg, isError) {
    if (!el) return;
    el.textContent = msg;
    el.className =
      "donation-cart-block__feedback" + (isError ? " error" : "");
  }

  /**
   * Check if a cart item is a donation line item (not a real product).
   */
  function isDonationLineItem(item) {
    return (
      item.properties &&
      (item.properties["Donation Campaign"] ||
        item.properties["_donation"] === "true")
    );
  }

  /**
   * Returns true if the cart has at least one real (non-donation) item.
   */
  function hasRealCartItems(cart) {
    if (!cart || !cart.items || cart.items.length === 0) return false;
    return cart.items.some(function (item) {
      return !isDonationLineItem(item);
    });
  }

  /* ─── Shopify Cart API helpers ───────────────────────────────────────────── */

  async function getCart() {
    const cartEndpoint = (window.Shopify && window.Shopify.routes && window.Shopify.routes.root ? window.Shopify.routes.root : "/") + "cart.js";
    const r = await fetch(cartEndpoint, { headers: { Accept: "application/json" } });
    if (!r.ok) throw new Error("Cart fetch failed");
    return r.json();
  }

    async function cartUpdate(updates) {
    const cartEndpoint = (window.Shopify && window.Shopify.routes && window.Shopify.routes.root ? window.Shopify.routes.root : "/") + "cart/update.js";
    let formData = new FormData();
    for (const [k, v] of Object.entries(updates)) {
      formData.append('updates[' + k + ']', v);
    }

    const r = await fetch(cartEndpoint, {
      method: "POST",
      headers: {
        "Accept": "application/json",
        "X-Requested-With": "XMLHttpRequest"
      },
      body: formData,
    });
    if (!r.ok) {
      const text = await r.text().catch(() => "Unknown error");
      throw new Error("Cart update failed: " + text.substring(0, 200));
    }
    return r.json();
  }

    /**
   * Add a variant to the cart via a native HTML form POST to /cart/add.
   * This completely avoids the AJAX cart lock (409 Conflict) caused by
   * concurrent theme JavaScript cart operations.
   * @param {string} numericVariantId  Numeric Shopify variant ID
   * @param {number} quantity
   * @param {Object} properties  Line item properties key→value
   * @param {string} [returnTo]  Where Shopify redirects after add (default: /cart)
   * @param {string} [sellingPlanId]  Optional Shopify selling plan ID for subscriptions
   */
  function cartAddViaForm(numericVariantId, quantity, properties, returnTo, sellingPlanId) {
    const form = document.createElement("form");
    form.method = "POST";
    form.action = (window.Shopify && window.Shopify.routes && window.Shopify.routes.root ? window.Shopify.routes.root : "/") + "cart/add";
    form.style.display = "none";

    const append = (name, value) => {
      const el = document.createElement("input");
      el.type = "hidden";
      el.name = name;
      el.value = value;
      form.appendChild(el);
    };

    append("id", numericVariantId);
    append("quantity", String(quantity));
    if (sellingPlanId) {
      // Shopify /cart/add requires selling_plan as a plain integer, not a GID string.
      // e.g. "gid://shopify/SellingPlan/703440650524" → "703440650524"
      const numericSellingPlanId = String(sellingPlanId).includes("/")
        ? String(sellingPlanId).split("/").pop()
        : String(sellingPlanId);
      append("selling_plan", numericSellingPlanId);
    }
    if (properties) {
      for (const [k, v] of Object.entries(properties)) {
        append(`properties[${k}]`, v);
      }
    }
    append("return_to", returnTo || "/cart");

    document.body.appendChild(form);
    form.submit();
  }

  /* ─── Find donation line in cart ─────────────────────────────────────────── */

  /**
   * Given a cart and a list of known donation variant numeric IDs,
   * return the first matching line item (or null).
   * @param {Object}   cart
   * @param {string[]} variantNumericIds
   * @returns {Object|null}
   */
  function findDonationLine(cart, variantNumericIds) {
    return (
      cart.items.find((item) =>
        variantNumericIds.includes(String(item.variant_id))
      ) || null
    );
  }

  /* ─── Fetch campaigns (with retry) ───────────────────────────────────────── */

  async function fetchCampaignsWithRetry(apiUrl, maxRetries) {
    const retries = maxRetries || 2;
    const delays = [1000, 2000, 3000];
    let lastError;

    for (let attempt = 0; attempt <= retries; attempt++) {
      if (attempt > 0) {
        await new Promise(function (res) {
          setTimeout(res, delays[attempt - 1] || 2000);
        });
      }

      try {
        const r = await fetch(apiUrl, { headers: { Accept: "application/json" } });
        if (!r.ok) throw new Error("HTTP " + r.status);
        const json = await r.json();
        return json;
      } catch (err) {
        lastError = err;
        console.warn("[DonationCart] Campaign fetch attempt " + (attempt + 1) + " failed:", err.message);
      }
    }

    throw lastError;
  }

  /* ─── Render ─────────────────────────────────────────────────────────────── */

  /**
   * Build and inject the cart donation widget.
   */
  async function renderWidget(container, campaignData) {
    const content = container.querySelector(".donation-cart-block__content");
    const allowCustom = container.dataset.allowCustom !== "false";
    const campaigns = campaignData.campaigns || [];
    const disabled = campaignData.disabled === true;
    // Recurring config from the API — contains monthlyPlanId / weeklyPlanId
    const recurringConfig = campaignData.recurringConfig || null;
    const currencyIso = campaignData.currency || container.dataset.currency;
    const locale = container.dataset.locale || undefined;

    if (container.dataset.globalEnabled === "false" || disabled) {
      container.style.display = "none";
      if (content) content.innerHTML = "";
      return;
    }

    if (!campaigns.length) {
      // Keep the block visible and explain why it has no donation controls.
      // An enabled campaign can still be excluded by its schedule or API filters.
      container.style.display = "";
      if (content) {
        content.textContent = "No active donation campaigns are currently available. Check that a campaign is enabled and within its scheduled dates.";
        content.style.display = "block";
      }
      return;
    }

    let activeCampaign = campaigns[0];
    let selectedVariantId = null;
    let selectedAmount = null;
    let selectedSellingPlanId = null;

    /**
     * Full re-render of the widget for the active campaign.
     */
    async function renderCampaign() {
      const amounts = Array.isArray(activeCampaign.donationAmounts) ? activeCampaign.donationAmounts : JSON.parse(activeCampaign.donationAmounts || "[]");
      const variantIds = Array.isArray(activeCampaign.shopifyVariantIds) ? activeCampaign.shopifyVariantIds : JSON.parse(activeCampaign.shopifyVariantIds || "[]");

      // Build amount → variantId map
      const variantMap = {};
      amounts.forEach((amt, idx) => {
        variantMap[formatCurrency(amt, currencyIso, locale)] = variantIds[idx] || null;
      });

      // Numeric variant IDs for cart line detection
      const numericVariantIds = variantIds.map((id) =>
        id.includes("/") ? id.split("/").pop() : id
      );

      // Read current cart
      let cart;
      let donationLine = null;
      try {
        cart = await getCart();
        donationLine = findDonationLine(cart, numericVariantIds);

        // Hide if cart has no real (non-donation) items
        const showOnEmptyCart = container.dataset.showOnEmptyCart === "true";
        if (!hasRealCartItems(cart) && !showOnEmptyCart) {
          container.style.display = "none";
          return;
        } else {
          container.style.display = "";
        }
      } catch (_) {
        // Non-fatal — render add mode
      }

      let html = "";

      /* Header (Campaign Selector) - outside the columns */
      if (campaigns.length >= 1) {
        html +=
          '<div class="donation-cart-selector-wrap">' +
          '<label for="donation-cart-campaign-select" style="font-size:.82em;font-weight:600;display:block;margin-bottom:4px">Select Campaign</label>' +
          '<select id="donation-cart-campaign-select" class="donation-campaign-select">' +
          campaigns
            .map(
              (c) =>
                `<option value="${c.id}" ${c.id === activeCampaign.id ? "selected" : ""}>${c.name}</option>`
            )
            .join("") +
          "</select></div>";
      }

      html += '<div class="donation-cart-layout-wrap">';

      if (activeCampaign.imageUrl) {
        html += `<div class="donation-cart-image-col">
          <img src="${activeCampaign.imageUrl}" alt="Campaign Image" class="donation-cart-main-img"/>
        </div>`;
      }

      html += '<div class="donation-cart-info-col">';
      html += `<div class="donation-cart-block__header"><p class="donation-cart-block__title">${activeCampaign.name}</p></div>`;

      if (activeCampaign.description) {
        html += `<p class="donation-cart-block__description">${activeCampaign.description}</p>`;
      }

      /* ── Donation Goal & Progress Bar ── */
      if (activeCampaign.showGoal && Number(activeCampaign.targetAmount) > 0) {
        const targetValue = Number.parseFloat(activeCampaign.targetAmount);
        const collectedValue = Number.parseFloat(activeCampaign.totalCollected);
        const target = Number.isFinite(targetValue) && targetValue > 0 ? targetValue : 0;
        const collected = Number.isFinite(collectedValue) ? Math.max(0, collectedValue) : 0;
        const remaining = Math.max(0, target - collected);
        const rawPercent = target > 0 ? Math.min(100, (collected / target) * 100) : 0;
        // Keep a visible sliver for a positive amount even when it is below 1%.
        const fillPercent = collected > 0 ? Math.max(1, rawPercent) : 0;
        const percentLabel = collected > 0 && rawPercent < 1 ? "<1%" : `${Math.round(rawPercent)}%`;

        html += `
          <div class="donation-cart-goal-card" style="margin-bottom:18px; padding:14px 16px; background:#f7f6f5; border:1px solid #e5e3e2; border-radius:8px;">
            <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:8px;">
              <span style="font-size:13px; font-weight:700; color:#1a1c1d;">Campaign Goal</span>
              <span style="font-size:13px; font-weight:700; color:#28AC2D; display:inline-flex; align-items:center; gap:4px;">${percentLabel} Achieved</span>
            </div>
            <div class="donation-cart-progress-bar-wrap" role="progressbar" aria-label="Campaign funding progress" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${Math.round(rawPercent)}" style="display:block; position:relative; width:100%; height:10px; background:#e9e8e9; border-radius:999px; overflow:hidden; margin-bottom:8px;">
              <div class="donation-cart-progress-bar-fill" style="display:block; width:${fillPercent}% !important; min-width:${collected > 0 ? "2px" : "0"}; max-width:100%; height:100%; background:#28AC2D !important; border-radius:999px; transition:width 0.4s ease;"></div>
            </div>
            <div style="display:flex; justify-content:space-between; align-items:center; font-size:12px; color:#5c5f62;">
              <span><strong>${formatCurrency(collected, currencyIso, locale)}</strong> raised of ${formatCurrency(target, currencyIso, locale)}</span>
              <span><strong>${formatCurrency(remaining, currencyIso, locale)}</strong> to go</span>
            </div>
          </div>
        `;
      }

      /* Show current donation if in cart */
      if (donationLine) {
        const linePrice = formatCurrency(donationLine.price / 100, currencyIso, locale);
        html += `<div class="donation-cart-block__current">🎁 Donation in cart: <strong>${linePrice}</strong></div>`;
      }

      /* Amount rendering based on displayStyle */
      const style = activeCampaign.displayStyle || "tabs";

      if (style === "radio_button") {
        html += '<div class="donation-cart-block__radio" style="margin-bottom:12px; display:flex; flex-direction:column; gap:6px;">';
        amounts.forEach((amt) => {
          const label = formatCurrency(amt, currencyIso, locale);
          const isSelected = donationLine && Math.abs(donationLine.price / 100 - parseFloat(amt)) < 0.01 ? "checked" : "";
          html += `<label style="display:flex; align-items:center; gap:8px; cursor:pointer;"><input type="radio" name="donation_amount_${container.dataset.blockId}" class="donation-cart-amount-radio" data-amount="${label}" data-variant="${variantMap[label] || ""}" ${isSelected}/>${label}</label>`;
        });
        html += '</div>';
      } else if (style === "dropdown") {
        html += '<select class="donation-cart-amount-dropdown" style="width:100%; padding:8px 12px; margin-bottom:12px; border-radius:6px; border:1px solid #d0d0d0; font-size: 0.95em;">';
        html += '<option value="" disabled ' + (!donationLine ? "selected" : "") + '>Select an amount</option>';
        amounts.forEach((amt) => {
          const label = formatCurrency(amt, currencyIso, locale);
          const isSelected = donationLine && Math.abs(donationLine.price / 100 - parseFloat(amt)) < 0.01 ? "selected" : "";
          html += `<option value="${label}" data-variant="${variantMap[label] || ""}" ${isSelected}>${label}</option>`;
        });
        html += '</select>';
      } else {
        html += '<div class="donation-cart-block__amounts">';
        amounts.forEach((amt) => {
          const label = formatCurrency(amt, currencyIso, locale);
          const isSelected = donationLine && Math.abs(donationLine.price / 100 - parseFloat(amt)) < 0.01 ? "selected" : "";
          html += `<button type="button" class="donation-cart-amount-btn ${isSelected}" data-amount="${label}" data-variant="${variantMap[label] || ""}">${label}</button>`;
        });
        html += "</div>";
      }

      /* Custom amount */
      if (allowCustom && activeCampaign.allowOtherAmount) {
        html +=
          '<div class="donation-cart-custom-row">' +
          '<span style="font-size:.88em;font-weight:500">' +
          (activeCampaign.otherAmountTitle || "Other") +
          ":</span>" +
          `<input type="number" min="0.01" step="0.01" placeholder="0.00" class="donation-cart-custom-input" id="donation-cart-custom-${container.dataset.blockId}" />` +
          "</div>";
      }

      html +=
        '<div class="donation-supporter-modal" hidden>' +
        '<button type="button" class="donation-supporter-backdrop" aria-label="Close supporter message"></button>' +
        '<section class="donation-supporter-dialog" role="dialog" aria-modal="true" aria-labelledby="donation-supporter-heading">' +
        '<header class="donation-supporter-header"><span class="donation-supporter-mark" aria-hidden="true">✦</span><div><h2 id="donation-supporter-heading">Leave a message</h2><p>Share why this cause matters to you.</p></div><button type="button" class="donation-supporter-close" aria-label="Close">×</button></header>' +
        '<div class="donation-supporter-body">' +
        '<label class="donation-supporter-name-label">From <input class="donation-supporter-name" type="text" maxlength="191" autocomplete="name" placeholder="Your name" /></label>' +
        '<label class="donation-supporter-message-label"><span class="visually-hidden">Your message</span><textarea class="donation-supporter-message" maxlength="500" rows="5" placeholder="Write a message…"></textarea></label>' +
        '<p class="donation-supporter-consent">Your name, gift, and message will appear publicly on the Supporter Wall. Any tribute details you add may appear there too.</p>' +
        '<label class="donation-supporter-private"><input class="donation-supporter-hide" type="checkbox" /> Donate anonymously on the Supporter Wall</label>' +
        '</div><footer class="donation-supporter-footer"><button type="button" class="donation-supporter-continue">Continue</button><button type="button" class="donation-supporter-skip">Skip</button></footer>' +
        '</section></div>';

      html +=
        '<div class="donation-tribute-area">' +
        '<button type="button" class="donation-tribute-open">' +
        '<span class="donation-tribute-open-icon" aria-hidden="true"><svg viewBox="0 0 64 64" fill="none" xmlns="http://www.w3.org/2000/svg"><path fill-rule="evenodd" clip-rule="evenodd" d="M32 6C46.3594 6 58 17.6406 58 32C58 46.3594 46.3594 58 32 58C17.6406 58 6 46.3594 6 32C6 17.6406 17.6406 6 32 6ZM18.835 32.1826C18.4417 32.1827 18.0642 32.3397 17.7861 32.6182C17.5082 32.8966 17.3526 33.2743 17.3525 33.668V42.5791C17.3526 43.3668 17.6645 44.1227 18.2207 44.6797C18.777 45.2367 19.5317 45.5488 20.3184 45.5488H34.6143C35.2482 45.5489 35.8748 45.4135 36.4521 45.1514C37.0297 44.8891 37.5452 44.5062 37.9629 44.0283L47.0137 33.668L44.8604 32.9492C44.1559 32.7144 43.4038 32.6603 42.6729 32.791C41.9419 32.9218 41.2555 33.2337 40.6758 33.6982L35.1494 38.124H27.7334V36.6387H33.7627C33.8968 36.6386 34.0285 36.6022 34.1436 36.5332C34.2586 36.4642 34.3527 36.3645 34.416 36.2461C34.4792 36.1277 34.5093 35.9944 34.5029 35.8604C34.4965 35.7262 34.4542 35.5962 34.3799 35.4844L33.0625 33.5068C32.7919 33.1001 32.4253 32.766 31.9951 32.5352C31.5649 32.3043 31.0838 32.183 30.5957 32.1826H18.835ZM40.3311 18.8174C40.3097 18.8174 38.4758 18.8237 36.6328 20.7266C34.7843 18.8178 32.9443 18.8174 32.9336 18.8174C32.4448 18.818 31.9612 18.9172 31.5117 19.1094C31.0622 19.3015 30.6559 19.5825 30.3174 19.9355C29.6487 20.6275 29.2345 21.5806 29.2344 22.6348C29.2344 23.6892 29.6486 24.6459 30.3174 25.335L36.6328 32.1826L42.9473 25.3369C43.6161 24.6463 44.0303 23.6911 44.0303 22.6367C44.0303 21.5823 43.6161 20.6271 42.9473 19.9365C42.6089 19.5833 42.2024 19.3018 41.7529 19.1094C41.3035 18.9171 40.8198 18.8182 40.3311 18.8174Z" fill="#D95039"/></svg></span>' +
        '<span class="donation-tribute-open-copy"><strong class="donation-tribute-open-title">Add a tribute</strong><small class="donation-tribute-open-summary">Honor someone special with your donation (optional)</small></span>' +
        '<span class="donation-tribute-open-arrow" aria-hidden="true">＋</span></button>' +
        '<div class="donation-tribute-modal" hidden>' +
        '<button type="button" class="donation-tribute-backdrop" aria-label="Close tribute details"></button>' +
        '<section class="donation-tribute-dialog" role="dialog" aria-modal="true" aria-labelledby="donation-tribute-heading">' +
        '<header class="donation-tribute-dialog-header"><button type="button" class="donation-tribute-close" aria-label="Close">×</button><div class="donation-tribute-dialog-heading"><span class="donation-tribute-brand" aria-hidden="true"><svg viewBox="0 0 64 64" fill="none" xmlns="http://www.w3.org/2000/svg"><path fill-rule="evenodd" clip-rule="evenodd" d="M32 6C46.3594 6 58 17.6406 58 32C58 46.3594 46.3594 58 32 58C17.6406 58 6 46.3594 6 32C6 17.6406 17.6406 6 32 6ZM18.835 32.1826C18.4417 32.1827 18.0642 32.3397 17.7861 32.6182C17.5082 32.8966 17.3526 33.2743 17.3525 33.668V42.5791C17.3526 43.3668 17.6645 44.1227 18.2207 44.6797C18.777 45.2367 19.5317 45.5488 20.3184 45.5488H34.6143C35.2482 45.5489 35.8748 45.4135 36.4521 45.1514C37.0297 44.8891 37.5452 44.5062 37.9629 44.0283L47.0137 33.668L44.8604 32.9492C44.1559 32.7144 43.4038 32.6603 42.6729 32.791C41.9419 32.9218 41.2555 33.2337 40.6758 33.6982L35.1494 38.124H27.7334V36.6387H33.7627C33.8968 36.6386 34.0285 36.6022 34.1436 36.5332C34.2586 36.4642 34.3527 36.3645 34.416 36.2461C34.4792 36.1277 34.5093 35.9944 34.5029 35.8604C34.4965 35.7262 34.4542 35.5962 34.3799 35.4844L33.0625 33.5068C32.7919 33.1001 32.4253 32.766 31.9951 32.5352C31.5649 32.3043 31.0838 32.183 30.5957 32.1826H18.835ZM40.3311 18.8174C40.3097 18.8174 38.4758 18.8237 36.6328 20.7266C34.7843 18.8178 32.9443 18.8174 32.9336 18.8174C32.4448 18.818 31.9612 18.9172 31.5117 19.1094C31.0622 19.3015 30.6559 19.5825 30.3174 19.9355C29.6487 20.6275 29.2345 21.5806 29.2344 22.6348C29.2344 23.6892 29.6486 24.6459 30.3174 25.335L36.6328 32.1826L42.9473 25.3369C43.6161 24.6463 44.0303 23.6911 44.0303 22.6367C44.0303 21.5823 43.6161 20.6271 42.9473 19.9365C42.6089 19.5833 42.2024 19.3018 41.7529 19.1094C41.3035 18.9171 40.8198 18.8182 40.3311 18.8174Z" fill="#D95039"/></svg></span><div><span class="donation-tribute-eyebrow">A MEANINGFUL GIFT</span><h2 id="donation-tribute-heading">Add a tribute</h2><p>Dedicate your donation to someone special.</p></div></div></header>' +
        '<div class="donation-tribute-dialog-body">' +
        '<input type="hidden" class="donation-tribute-type" value="" />' +
        '<div class="donation-tribute-type-choices" role="group" aria-label="Choose a tribute type">' +
        '<button type="button" class="donation-tribute-type-choice" data-tribute-type="In Honor Of"><span class="donation-tribute-choice-icon" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M19 14c1.49-1.46 3-3.21 3-5.5A5.5 5.5 0 0 0 16.5 3c-1.76 0-3 .5-4.5 2-1.5-1.5-2.74-2-4.5-2A5.5 5.5 0 0 0 2 8.5c0 2.3 1.5 4.05 3 5.5l7 7Z"/></svg></span><span class="donation-tribute-choice-copy"><strong>In honor of</strong><small>Celebrate someone who inspires you</small></span></button>' +
        '<button type="button" class="donation-tribute-type-choice" data-tribute-type="In Memory Of"><span class="donation-tribute-choice-icon" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 2c-.6 1.4-1.8 2.2-1.8 3.5 0 1 .8 1.8 1.8 1.8s1.8-.8 1.8-1.8C13.8 4.2 12.6 3.4 12 2z"/><rect x="8" y="9" width="8" height="11" rx="1.5"/><line x1="6" y1="22" x2="18" y2="22"/></svg></span><span class="donation-tribute-choice-copy"><strong>In memory of</strong><small>Remember someone dear to you</small></span></button>' +
        '</div>' +
        '<div class="donation-tribute-inputs" hidden>' +
        '<label>Honoree name<input class="donation-tribute-honoree" type="text" maxlength="191" autocomplete="off" placeholder="Who is this donation for?" /></label>' +
        '<label>Your personal message <span>(optional)</span><textarea class="donation-tribute-message" maxlength="2000" rows="3" placeholder="Share a few words about your tribute"></textarea></label>' +
        '<label>Your name <span>(optional)</span><input class="donation-tribute-donor" type="text" maxlength="191" autocomplete="name" placeholder="Your name" /></label>' +
        '<label class="donation-tribute-anonymous"><input class="donation-tribute-anonymous-checkbox" type="checkbox" /> Keep my donation anonymous</label>' +
        '</div><p class="donation-tribute-error" role="alert" hidden></p></div>' +
        '<footer class="donation-tribute-dialog-footer"><button type="button" class="donation-tribute-clear" hidden>Remove tribute</button><button type="button" class="donation-tribute-save">Save tribute</button></footer>' +
        '</section></div></div>';

      /* Action buttons */
      html += '<div class="donation-cart-action-row">';
      if (donationLine) {
        html +=
          '<button type="button" class="donation-cart-add-btn" disabled>Update Donation</button>' +
          '<button type="button" class="donation-cart-remove-btn">Remove</button>';
      } else {
        html +=
          '<button type="button" class="donation-cart-add-btn" disabled>Add Donation</button>';
      }
      html += "</div>";

      /* ── Recurring frequency selector (if campaign supports it) ── */
      if (activeCampaign.isRecurringEnabled && recurringConfig) {
        html += '<div class="donation-cart-recurring-row" style="margin-top:16px; padding-top:16px; border-top:1px dashed #e1e3e5;">';
        html += '<label style="display:flex; align-items:center; gap:8px; font-size:13px; font-weight:600; color:#1a1c1d; cursor:pointer;">';
        html += '<input type="checkbox" class="donation-cart-recurring-toggle" style="accent-color:rgb(108, 74, 121); width:16px; height:16px;" />';
        html += 'Make this a recurring donation';
        html += '</label>';
        html += '<div class="donation-cart-frequency-select" aria-hidden="true">';
        html += '<select class="donation-cart-freq-dropdown" style="width:100%; padding:8px 12px; border-radius:8px; border:1px solid #d0d0d0; font-size:14px; font-weight:600;">';
        if (recurringConfig.monthlyPlanId) {
          html += '<option value="' + recurringConfig.monthlyPlanId + '">Monthly</option>';
        }
        if (recurringConfig.weeklyPlanId) {
          html += '<option value="' + recurringConfig.weeklyPlanId + '">Weekly</option>';
        }
        html += '</select>';
        html += '<p class="donation-cart-recurring-details-text" style="font-size: 11px; margin-top: 8px; color: #5c5f62; line-height: 1.4; font-weight: 500; display: none;"></p>';
        html += '</div></div>';
      }

      if (activeCampaign.publicUrl && activeCampaign.qrDataUrl) {
        const safePublicUrl = escapeHtml(activeCampaign.publicUrl);
        const safeQrDataUrl = escapeHtml(activeCampaign.qrDataUrl);
        const safeFileName = (activeCampaign.name || "campaign").toLowerCase().replace(/[^a-z0-9]+/g, "-");
        html += `<section class="donation-campaign-share" aria-label="Share this campaign">
          <div class="donation-campaign-share-copy">
            <strong>Share this campaign</strong>
            <p>Share the link or scan the QR code to support this cause.</p>
            <a class="donation-campaign-share-link" href="${safePublicUrl}" target="_blank" rel="noopener">Open public campaign page ↗</a>
            <div class="donation-campaign-share-url-row">
              <input class="donation-campaign-share-url" aria-label="Public campaign URL" value="${safePublicUrl}" readonly />
              <button type="button" class="donation-campaign-copy-link">Copy link</button>
            </div>
            <span class="donation-campaign-copy-status" aria-live="polite"></span>
          </div>
          <div class="donation-campaign-share-qr">
            <img src="${safeQrDataUrl}" alt="QR code for ${escapeHtml(activeCampaign.name)} donation page" />
            <a href="${safeQrDataUrl}" download="${safeFileName}-donation-qr.png">Download QR</a>
          </div>
        </section>`;
      }

      html += "</div>"; // end info-col
      html += "</div>"; // end layout-wrap

      /* Feedback */
      html += '<div class="donation-cart-block__feedback" aria-live="polite"></div>';

      /* Galaxy Branding for Basic Plan */
      if (campaignData.showBranding) {
        html += '<div class="donation-cart-branding" style="' +
          'margin-top:16px;padding-top:12px;border-top:1px solid #f0f1f2;' +
          'text-align:center;font-size:11px;color:#9ca3af;' +
          'font-family:-apple-system,BlinkMacSystemFont,Inter,Segoe UI,Roboto,sans-serif;' +
          'display:flex;align-items:center;justify-content:center;gap:4px;' +
          '">' +
          'Powered by <a href="https://www.galaxyweblinks.com/" target="_blank" rel="noopener" ' +
          'style="color:#6C4A79;text-decoration:none;font-weight:600;">' +
          'Galaxy Weblinks Inc.</a>' +
          '</div>';

        if (container.brandingIntervalId) {
          clearInterval(container.brandingIntervalId);
        }

        container.brandingIntervalId = setInterval(async () => {
          try {
            const r = await fetch("/apps/smart-donate/api/plan-status?t=" + Date.now());
            if (r.ok) {
              const d = await r.json();
              if (d && !d.showBranding) {
                const brandingEls = container.querySelectorAll(".donation-cart-branding");
                brandingEls.forEach(el => el.style.display = "none");
                clearInterval(container.brandingIntervalId);
                container.brandingIntervalId = null;
              }
            }
          } catch (e) {
            console.error("Branding check failed", e);
          }
        }, 5000);
      }

      Array.from(document.querySelectorAll(".donation-supporter-modal")).forEach((modal) => {
        if (modal.dataset.supporterBlock === container.dataset.blockId && modal.parentElement !== content) {
          modal.remove();
        }
      });
      content.innerHTML = html;
      content.style.display = "";

      /* ── Wire events ── */

      const addBtn = content.querySelector(".donation-cart-add-btn");
      const removeBtn = content.querySelector(".donation-cart-remove-btn");
      const feedback = content.querySelector(".donation-cart-block__feedback");
      const customInput = content.querySelector(".donation-cart-custom-input");
      const copyCampaignButton = content.querySelector(".donation-campaign-copy-link");
      const campaignUrlInput = content.querySelector(".donation-campaign-share-url");
      const copyCampaignStatus = content.querySelector(".donation-campaign-copy-status");
      copyCampaignButton?.addEventListener("click", async () => {
        const url = campaignUrlInput?.value || "";
        if (!url) return;
        try {
          if (navigator.clipboard?.writeText) {
            await navigator.clipboard.writeText(url);
          } else {
            campaignUrlInput.focus();
            campaignUrlInput.select();
            if (!document.execCommand("copy")) throw new Error("Clipboard unavailable");
          }
          if (copyCampaignStatus) copyCampaignStatus.textContent = "Link copied";
        } catch (_) {
          campaignUrlInput?.focus();
          campaignUrlInput?.select();
          if (copyCampaignStatus) copyCampaignStatus.textContent = "Select and copy the link above.";
        }
      });
      const tributeTypeInput = content.querySelector(".donation-tribute-type");
      const tributeInputs = content.querySelector(".donation-tribute-inputs");
      const tributeHonoreeInput = content.querySelector(".donation-tribute-honoree");
      const tributeMessageInput = content.querySelector(".donation-tribute-message");
      const tributeDonorInput = content.querySelector(".donation-tribute-donor");
      const tributeAnonymousInput = content.querySelector(".donation-tribute-anonymous-checkbox");
      const tributeError = content.querySelector(".donation-tribute-error");
      const supporterModal = content.querySelector(".donation-supporter-modal");
      if (supporterModal) supporterModal.dataset.supporterBlock = container.dataset.blockId;
      const supporterNameInput = content.querySelector(".donation-supporter-name");
      const supporterMessageInput = content.querySelector(".donation-supporter-message");
      const supporterHideInput = content.querySelector(".donation-supporter-hide");
      const supporterContinue = content.querySelector(".donation-supporter-continue");
      const supporterSkip = content.querySelector(".donation-supporter-skip");
      let supporterWallConsent = false;

      function closeSupporterModal() {
        if (!supporterModal) return;
        supporterModal.classList.add("is-closing");
        window.setTimeout(() => {
          supporterModal.hidden = true;
          supporterModal.classList.remove("is-closing");
          if (supporterModal.parentElement === document.body) content.appendChild(supporterModal);
          addBtn?.focus();
        }, 400);
      }

      if (donationLine?.properties) {
        supporterNameInput.value = donationLine.properties["Supporter Name"] || "";
        supporterMessageInput.value = donationLine.properties["Supporter Message"] || "";
        supporterHideInput.checked = donationLine.properties["Anonymous on Supporter Wall"] === "true";
        supporterWallConsent = donationLine.properties["Supporter Wall Consent"] === "true";
      }
      supporterHideInput?.addEventListener("change", () => {
        if (supporterNameInput) {
          supporterNameInput.disabled = supporterHideInput.checked;
          if (supporterHideInput.checked) supporterNameInput.value = "";
        }
      });
      if (supporterHideInput?.checked && supporterNameInput) {
        supporterNameInput.disabled = true;
        supporterNameInput.value = "";
      }
      content.querySelectorAll(".donation-supporter-close, .donation-supporter-backdrop").forEach((button) => {
        button.addEventListener("click", closeSupporterModal);
      });
      supporterModal?.addEventListener("keydown", (event) => {
        if (event.key === "Escape") closeSupporterModal();
      });
      const tributeModal = content.querySelector(".donation-tribute-modal");
      const tributeOpenButton = content.querySelector(".donation-tribute-open");
      const tributeTitle = content.querySelector(".donation-tribute-open-title");
      const tributeSummary = content.querySelector(".donation-tribute-open-summary");
      const tributeSaveButton = content.querySelector(".donation-tribute-save");
      const tributeClearButton = content.querySelector(".donation-tribute-clear");
      let tributeIsSaved = Boolean(donationLine?.properties?.["Tribute Type"]);

      function updateTributeButton() {
        if (tributeClearButton) tributeClearButton.hidden = !tributeIsSaved;
        if (!tributeTitle || !tributeSummary) return;
        if (tributeTypeInput?.value) {
          tributeTitle.textContent = "Edit your tribute";
          tributeSummary.textContent = tributeTypeInput.value + (tributeHonoreeInput?.value ? " · " + tributeHonoreeInput.value : " · Add an honoree name");
        } else {
          tributeTitle.textContent = "Add a tribute";
          tributeSummary.textContent = "Honor someone special with your donation (optional)";
        }
      }

      function closeTributeModal() {
        if (!tributeModal) return;
        tributeModal.classList.add("is-closing");
        window.setTimeout(() => {
          tributeModal.hidden = true;
          tributeModal.classList.remove("is-closing");
          tributeOpenButton?.focus();
        }, 400);
      }

      function chooseTributeType(type) {
        if (!tributeTypeInput || !tributeInputs) return;
        tributeTypeInput.value = type;
        tributeInputs.hidden = !type;
        content.querySelectorAll(".donation-tribute-type-choice").forEach((button) => {
          const selected = button.dataset.tributeType === type;
          button.classList.toggle("selected", selected);
          button.setAttribute("aria-pressed", String(selected));
        });
        if (tributeError) tributeError.hidden = true;
        updateTributeButton();
      }

      tributeOpenButton?.addEventListener("click", () => {
        if (tributeModal) {
          tributeModal.hidden = false;
          tributeModal.classList.remove("is-closing");
        }
        content.querySelector(".donation-tribute-type-choice")?.focus();
      });
      content.querySelectorAll(".donation-tribute-type-choice").forEach((button) => {
        button.addEventListener("click", () => chooseTributeType(button.dataset.tributeType || ""));
      });
      content.querySelectorAll(".donation-tribute-close, .donation-tribute-backdrop").forEach((button) => {
        button.addEventListener("click", closeTributeModal);
      });
      tributeSaveButton?.addEventListener("click", () => {
        if (tributeTypeInput?.value && !tributeHonoreeInput?.value.trim()) {
          if (tributeError) {
            tributeError.textContent = "Add the honoree’s name to save this tribute.";
            tributeError.hidden = false;
          }
          tributeHonoreeInput?.focus();
          return;
        }
        tributeIsSaved = Boolean(tributeTypeInput?.value);
        closeTributeModal();
        updateTributeButton();
      });
      tributeClearButton?.addEventListener("click", () => {
        chooseTributeType("");
        tributeIsSaved = false;
        if (tributeHonoreeInput) tributeHonoreeInput.value = "";
        if (tributeMessageInput) tributeMessageInput.value = "";
        if (tributeDonorInput) {
          tributeDonorInput.value = "";
          tributeDonorInput.disabled = false;
        }
        if (tributeAnonymousInput) tributeAnonymousInput.checked = false;
        closeTributeModal();
        updateTributeButton();
      });
      tributeHonoreeInput?.addEventListener("input", updateTributeButton);
      tributeModal?.addEventListener("keydown", (event) => {
        if (event.key === "Escape") closeTributeModal();
      });
      if (donationLine?.properties && tributeTypeInput) {
        const properties = donationLine.properties;
        chooseTributeType(properties["Tribute Type"] || "");
        if (tributeHonoreeInput) tributeHonoreeInput.value = properties["Honoree Name"] || "";
        if (tributeMessageInput) tributeMessageInput.value = properties["Personal Message"] || "";
        if (tributeDonorInput) tributeDonorInput.value = properties["Donor Name"] || "";
        if (tributeAnonymousInput) {
          tributeAnonymousInput.checked = properties["Anonymous Donation"] === "true";
          if (tributeDonorInput) tributeDonorInput.disabled = tributeAnonymousInput.checked;
        }
        updateTributeButton();
      }
      if (tributeAnonymousInput && tributeDonorInput) {
        tributeAnonymousInput.addEventListener("change", () => {
          tributeDonorInput.disabled = tributeAnonymousInput.checked;
          if (tributeAnonymousInput.checked) tributeDonorInput.value = "";
        });
      }

      /* Campaign selector */
      const campaignSelect = content.querySelector(
        "#donation-cart-campaign-select"
      );
      if (campaignSelect) {
        campaignSelect.addEventListener("change", (e) => {
          activeCampaign = campaigns.find((c) => c.id === e.target.value);
          selectedVariantId = null;
          selectedAmount = null;
          selectedSellingPlanId = null;
          renderCampaign();
        });
      }

      /* Recurring toggle & frequency selector */
      const recurringToggle = content.querySelector(".donation-cart-recurring-toggle");
      const freqSelectWrap = content.querySelector(".donation-cart-frequency-select");
      const freqDropdown = content.querySelector(".donation-cart-freq-dropdown");

      function updateRecurringDetailsText() {
        const detailsEl = content.querySelector(".donation-cart-recurring-details-text");
        if (!detailsEl) return;

        if (recurringToggle && recurringToggle.checked) {
          const selectedOptionText = freqDropdown.options[freqDropdown.selectedIndex]?.text || '';
          const frequency = selectedOptionText.toLowerCase().includes('week') ? 'week' : 'month';
          const displayAmt = selectedAmount || "your chosen donation amount";
          detailsEl.textContent = 'You will be charged ' + displayAmt + ' today, and automatically every ' + frequency + ' thereafter. Cancel anytime.';
          detailsEl.style.display = "block";
        } else {
          detailsEl.style.display = "none";
        }
      }

      if (recurringToggle && freqSelectWrap && freqDropdown) {
        recurringToggle.addEventListener("change", () => {
          if (recurringToggle.checked) {
            freqSelectWrap.classList.add("is-open");
            freqSelectWrap.setAttribute("aria-hidden", "false");
            selectedSellingPlanId = freqDropdown.value || null;
          } else {
            freqSelectWrap.classList.remove("is-open");
            freqSelectWrap.setAttribute("aria-hidden", "true");
            selectedSellingPlanId = null;
          }
          updateRecurringDetailsText();
        });
        freqDropdown.addEventListener("change", () => {
          if (recurringToggle.checked) {
            selectedSellingPlanId = freqDropdown.value || null;
          }
          updateRecurringDetailsText();
        });
      }

      /* Select Amount Helper */
      function applySelection(amt, variant, isCustomEvent = false) {
        selectedAmount = amt;
        selectedVariantId = variant;
        if (!isCustomEvent && customInput) customInput.value = "";
        addBtn.disabled = !selectedVariantId;
        setFeedback(feedback, "", false);
        updateRecurringDetailsText();
      }

      /* Amount button selection */
      content.querySelectorAll(".donation-cart-amount-btn").forEach((btn) => {
        btn.addEventListener("click", () => {
          content.querySelectorAll(".donation-cart-amount-btn").forEach((b) => b.classList.remove("selected"));
          btn.classList.add("selected");
          // Clear radios & dropdown if mixed
          content.querySelectorAll(".donation-cart-amount-radio").forEach(r => r.checked = false);
          if (content.querySelector(".donation-cart-amount-dropdown")) content.querySelector(".donation-cart-amount-dropdown").selectedIndex = 0;
          applySelection(btn.dataset.amount, btn.dataset.variant);
        });
      });

      /* Radio button selection */
      content.querySelectorAll(".donation-cart-amount-radio").forEach((radio) => {
        radio.addEventListener("change", () => {
          applySelection(radio.dataset.amount, radio.dataset.variant);
        });
      });

      /* Dropdown selection */
      const dropdown = content.querySelector(".donation-cart-amount-dropdown");
      if (dropdown) {
        dropdown.addEventListener("change", () => {
          const selectedOpt = dropdown.options[dropdown.selectedIndex];
          applySelection(selectedOpt.value, selectedOpt.dataset.variant);
        });
      }

      /* Custom input */
      // Represent custom amounts with an exact available campaign denomination.
      const customAmountOptions = amounts.map((amount, index) => ({
        amountCents: Math.round(Number(amount) * 100),
        variantId: variantIds[index] || null,
      })).filter(option => option.amountCents > 0 && option.variantId)
        .sort((a, b) => b.amountCents - a.amountCents);
      const findCustomAmountUnit = (cents) => customAmountOptions.find((option) => {
        const quantity = cents / option.amountCents;
        return Number.isInteger(quantity) && quantity > 0 && quantity <= 9999;
      }) || null;
      let selectedCustomAmountUnit = null;

      if (customInput) {
        customInput.addEventListener("input", () => {
          const val = Number(customInput.value);
          const cents = Math.round(val * 100);
          const validCents = Number.isFinite(val) && val > 0 && Math.abs(val * 100 - cents) < 0.0001;
          selectedCustomAmountUnit = validCents ? findCustomAmountUnit(cents) : null;
          const exactVariantAmount = Boolean(selectedCustomAmountUnit);
          if (validCents && exactVariantAmount) {
            content.querySelectorAll(".donation-cart-amount-btn").forEach((b) => b.classList.remove("selected"));
            content.querySelectorAll(".donation-cart-amount-radio").forEach(r => r.checked = false);
            if (dropdown) dropdown.selectedIndex = 0;

            selectedAmount = formatCurrency(val, currencyIso, locale);
            selectedVariantId = selectedCustomAmountUnit.variantId;
            addBtn.disabled = false;
            setFeedback(feedback, "", false);
          } else {
            selectedCustomAmountUnit = null;
            selectedVariantId = null;
            addBtn.disabled = true;
            if (customInput.value) {
              setFeedback(feedback, validCents
                ? "This amount must match the campaign's available donation increments."
                : "Enter an amount with up to two decimal places.", true);
            } else {
              setFeedback(feedback, "", false);
            }
          }
          updateRecurringDetailsText();
        });
      }

      /* Add / Update */
      async function addDonationToCart() {
        if (!selectedVariantId) return;

        const isCustom = customInput && parseFloat(customInput.value) > 0;
        const customVal = isCustom ? parseFloat(customInput.value) : 0;
        const customCents = Math.round(customVal * 100);
        const customUnit = isCustom ? findCustomAmountUnit(customCents) : null;
        if (isCustom && !customUnit) {
          setFeedback(feedback, "This amount does not match an available campaign increment.", true);
          return;
        }
        const tributeType = tributeTypeInput?.value || "";
        const honoreeName = tributeHonoreeInput?.value.trim() || "";
        if (tributeType && !honoreeName) {
          if (tributeModal) {
            tributeModal.hidden = false;
            tributeModal.classList.remove("is-closing");
          }
          if (tributeError) {
            tributeError.textContent = "Enter the honoree’s full name to continue.";
            tributeError.hidden = false;
          }
          tributeHonoreeInput?.focus();
          return;
        }
        if (tributeError) tributeError.hidden = true;
        addBtn.disabled = true;
        addBtn.textContent = donationLine ? "Updating…" : "Adding…";

        const properties = {
          "Campaign ID": activeCampaign.id,
          "Donation Campaign": activeCampaign.name,
          "Donation Amount": isCustom ? formatCurrency(customVal, currencyIso, locale) : selectedAmount,
        };
        if (isCustom) properties["Custom Amount"] = "true";
        properties["Supporter Name"] = (supporterNameInput?.value || "").trim().slice(0, 191);
        properties["Supporter Message"] = (supporterMessageInput?.value || "").trim().slice(0, 500);
        properties["Anonymous on Supporter Wall"] = String(Boolean(supporterHideInput?.checked));
        properties["Supporter Wall Consent"] = String(supporterWallConsent);
        if (tributeType) {
          properties["Tribute Type"] = tributeType;
          properties["Honoree Name"] = honoreeName.slice(0, 191);
          properties["Personal Message"] = (tributeMessageInput?.value || "").trim().slice(0, 2000);
          properties["Donor Name"] = tributeDonorInput?.value.trim().slice(0, 191) || "";
          properties["Anonymous Donation"] = String(Boolean(tributeAnonymousInput?.checked));
        }

        // If a recurring selling plan is selected, tag it in properties too
        // (the native selling_plan param is passed separately to cartAddViaForm)
        if (selectedSellingPlanId) {
          properties["_selling_plan_id"] = selectedSellingPlanId;
        }

        // ── Both custom and preset amounts: form POST to cart (bypasses AJAX cart lock / 409) ────
        const numericId = String(selectedVariantId).includes("/")
          ? String(selectedVariantId).split("/").pop()
          : selectedVariantId;

        // Represent custom amounts with an exact campaign denomination, using
        // fewer units for larger amounts and cents when the amount needs them.
        const quantity = isCustom ? customCents / customUnit.amountCents : 1;

        if (donationLine) {
          // Step 1: remove existing donation via AJAX
          try {
            const removalUpdates = {};
            removalUpdates[donationLine.key || String(donationLine.variant_id)] = 0;
            await cartUpdate(removalUpdates);
            // Brief pause so Shopify processes the removal before the form POST
            await new Promise(r => setTimeout(r, 800));
          } catch (removeErr) {
            console.warn("[DonationCart] Remove failed (non-fatal, proceeding with add):", removeErr);
          }
        }

        // Step 2: add via form POST — no 409 possible
        // Pass selectedSellingPlanId so Shopify creates a native SubscriptionContract
        setFeedback(feedback, donationLine ? "✓ Updating donation…" : "✓ Adding donation…", false);
        cartAddViaForm(numericId, quantity, properties, "/cart", selectedSellingPlanId);
      }

      addBtn.addEventListener("click", () => {
        if (!selectedVariantId) return;
        document.body.appendChild(supporterModal);
        supporterModal.classList.remove("is-closing");
        supporterModal.hidden = false;
        supporterNameInput?.focus();
      });
      supporterContinue?.addEventListener("click", async () => {
        supporterWallConsent = true;
        closeSupporterModal();
        await addDonationToCart();
      });
      supporterSkip?.addEventListener("click", async () => {
        supporterWallConsent = false;
        if (supporterNameInput) { supporterNameInput.value = ""; supporterNameInput.disabled = true; }
        if (supporterMessageInput) supporterMessageInput.value = "";
        if (supporterHideInput) supporterHideInput.checked = true;
        closeSupporterModal();
        await addDonationToCart();
      });

      /* Remove */
      if (removeBtn) {
        removeBtn.addEventListener("click", async () => {
          removeBtn.disabled = true;
          try {
            const removalUpdates = {};
            removalUpdates[donationLine.key || String(donationLine.variant_id)] = 0;
            await cartUpdate(removalUpdates);
            setFeedback(feedback, "✓ Donation removed! Refreshing...", false);
            setTimeout(() => window.location.reload(), 1000);
          } catch (err) {
            setFeedback(feedback, `Failed to remove: ${err.message}`, true);
            removeBtn.disabled = false;
          }
        });
      }
    }

    await renderCampaign();
  }

  /* ─── Bootstrap ──────────────────────────────────────────────────────────── */

  async function init() {
    const containers = document.querySelectorAll(".donation-cart-block");
    if (!containers.length) return;

    for (const container of containers) {
      if (container.dataset.globalEnabled === "false") {
        container.style.display = "none";
        continue;
      }
      const loadingEl = container.querySelector(".donation-cart-block__loading");
      const errorEl = container.querySelector(".donation-cart-block__error");
      const apiUrl = resolveApiUrl();

      try {
        // Early empty-cart check: hide immediately if no real items in cart
        const cart = await getCart();
        const showOnEmptyCart = container.dataset.showOnEmptyCart === "true";
        if (!hasRealCartItems(cart) && !showOnEmptyCart) {
          container.style.display = "none";
          if (loadingEl) loadingEl.style.display = "none";
          continue;
        }

        const campaigns = await fetchCampaignsWithRetry(apiUrl, 2);
        if (loadingEl) loadingEl.style.display = "none";
        await renderWidget(container, campaigns);
      } catch (err) {
        console.error("[DonationCartBlock] Error after retries:", err);
        if (loadingEl) loadingEl.style.display = "none";
        if (errorEl) {
          errorEl.querySelector("p").textContent = "Donation options could not load. Check the app proxy connection and try refreshing.";
          errorEl.style.display = "block";
          container.style.display = "";
        } else {
          container.style.display = "none";
        }
      }
    }
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();
