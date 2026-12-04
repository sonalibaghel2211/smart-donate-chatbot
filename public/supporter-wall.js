(function () {
  "use strict";

  function element(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function formatAmount(amount, currency) {
    try {
      return new Intl.NumberFormat(undefined, {
        style: "currency",
        currency: currency || "USD",
        maximumFractionDigits: 2,
      }).format(Number(amount) || 0);
    } catch (_) {
      return "$" + (Number(amount) || 0).toFixed(2);
    }
  }

  function timeAgo(value) {
    const timestamp = new Date(value).getTime();
    if (!Number.isFinite(timestamp)) return "Recently";
    const seconds = Math.max(0, Math.floor((Date.now() - timestamp) / 1000));
    if (seconds < 60) return "Just now";
    const units = [
      [31536000, "year"],
      [2592000, "month"],
      [604800, "week"],
      [86400, "day"],
      [3600, "hour"],
      [60, "minute"],
    ];
    for (const [size, label] of units) {
      const count = Math.floor(seconds / size);
      if (count >= 1) return count + " " + label + (count === 1 ? "" : "s") + " ago";
    }
    return "Just now";
  }

  function initials(name) {
    if (!name || name === "Anonymous" || name === "Supporter") return "♥";
    return name.trim().split(/\s+/).slice(0, 2).map((part) => part[0]).join("").toUpperCase();
  }

  async function renderWall(block) {
    const wall = block.querySelector(".donation-supporter-wall");
    if (!wall) return;

    const limit = Math.max(1, Math.min(24, Number(block.dataset.entryLimit) || 12));
    const headingText = block.dataset.heading || "Supporter Wall";
    const showCount = block.dataset.showCount !== "false";
    const campaignId = block.dataset.campaignId;
    const supportersUrl = new URL("/apps/smart-donate/api/supporters", window.location.origin);
    supportersUrl.searchParams.set("limit", String(limit));
    if (campaignId) supportersUrl.searchParams.set("campaignId", campaignId);
    try {
      const response = await fetch(supportersUrl.toString(), { headers: { Accept: "application/json" } });
      if (!response.ok) throw new Error("Supporters could not be loaded");

      const data = await response.json();
      const count = Number(data.supporterCount) || 0;
      const supporters = Array.isArray(data.supporters) ? data.supporters : [];
      wall.replaceChildren();
      wall.setAttribute("aria-busy", "false");

      const header = element("header", "supporter-wall-heading");
      const title = element("div", "supporter-wall-title-group");
      title.appendChild(element("span", "supporter-wall-sparkle", "♥"));
      const titleCopy = element("div", "supporter-wall-title-copy");
      titleCopy.appendChild(element("h2", "supporter-wall-title", headingText));
      titleCopy.appendChild(element("p", "supporter-wall-subtitle", "Gifts and messages shared by our community"));
      title.appendChild(titleCopy);
      header.appendChild(title);

      if (showCount && count > 0) {
        header.appendChild(element(
          "span",
          "supporter-wall-count",
          count + (count === 1 ? " public gift" : " public gifts")
        ));
      }
      wall.appendChild(header);

      if (!supporters.length) {
        wall.appendChild(element(
          "div",
          "supporter-wall-empty",
          "No public gifts yet. Donors can choose to share their name or a message when they give."
        ));
        return;
      }

      const list = element("div", "supporter-wall-list");
      supporters.forEach((supporter) => {
        const card = element("article", "supporter-wall-entry");
        const publicName = !supporter.name || supporter.name === "Anonymous" ? "A supporter" : supporter.name;
        const avatar = element("span", "supporter-wall-avatar", initials(publicName));
        avatar.setAttribute("aria-hidden", "true");
        const copy = element("div", "supporter-wall-entry-copy");
        const top = element("div", "supporter-wall-entry-top");
        const identity = element("div", "supporter-wall-identity");
        const headline = element("p", "supporter-wall-headline");
        headline.appendChild(element("strong", "supporter-wall-name", publicName));
        headline.appendChild(document.createTextNode(" donated"));
        identity.append(headline, element("time", "supporter-wall-time", timeAgo(supporter.createdAt)));
        top.append(identity, element("span", "supporter-wall-amount", formatAmount(supporter.amount, supporter.currency)));
        copy.appendChild(top);
        if (supporter.campaignName) {
          copy.appendChild(element("span", "supporter-wall-campaign", "For " + supporter.campaignName));
        }
        if (supporter.campaignCategory) {
          copy.appendChild(element("span", "supporter-wall-campaign", supporter.campaignCategory));
        }
        if (supporter.message) {
          copy.appendChild(element("blockquote", "supporter-wall-message", supporter.message));
        }
        card.append(avatar, copy);
        list.appendChild(card);
      });
      wall.appendChild(list);
    } catch (error) {
      wall.replaceChildren(element(
        "p",
        "supporter-wall-error",
        "The Supporter Wall is temporarily unavailable. Please try again later."
      ));
      wall.setAttribute("aria-busy", "false");
      console.warn("[SupporterWall] Could not load supporters:", error);
    }
  }

  function init() {
    document.querySelectorAll("[data-supporter-wall]").forEach(renderWall);
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init, { once: true });
  } else {
    init();
  }
})();
