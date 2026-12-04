(function () {
  "use strict";

  function element(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function icon(name, className) {
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("fill", "none");
    svg.setAttribute("aria-hidden", "true");
    svg.classList.add(className);
    if (name === "heart") {
      svg.setAttribute("fill", "currentColor");
      const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
      path.setAttribute("d", "M20.8 4.6a5.5 5.5 0 0 0-7.8 0L12 5.7l-1.1-1.1a5.5 5.5 0 0 0-7.8 7.8l1.1 1.1L12 21l7.8-7.5 1.1-1.1a5.5 5.5 0 0 0-.1-7.8Z");
      svg.appendChild(path);
    } else {
      svg.setAttribute("stroke", "currentColor");
      svg.setAttribute("stroke-width", "2");
      svg.setAttribute("stroke-linecap", "round");
      svg.setAttribute("stroke-linejoin", "round");
      const face = document.createElementNS("http://www.w3.org/2000/svg", "circle");
      face.setAttribute("cx", "12"); face.setAttribute("cy", "12"); face.setAttribute("r", "9");
      const hands = document.createElementNS("http://www.w3.org/2000/svg", "path");
      hands.setAttribute("d", "M12 7v5l3 2");
      svg.append(face, hands);
    }
    return svg;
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
      const titleHeart = element("span", "supporter-wall-sparkle");
      titleHeart.appendChild(icon("heart", "supporter-wall-heading-heart"));
      title.appendChild(titleHeart);
      const titleCopy = element("div", "supporter-wall-title-copy");
      titleCopy.appendChild(element("h2", "supporter-wall-title", headingText));
      titleCopy.appendChild(element("p", "supporter-wall-subtitle", "Gifts and messages shared by our community"));
      title.appendChild(titleCopy);
      header.appendChild(title);

      if (showCount && count > 0) {
        header.appendChild(element(
          "span",
          "supporter-wall-count",
          count + (count === 1 ? " supporter" : " supporters")
        ));
      }
      wall.appendChild(header);

      if (!supporters.length) {
        wall.appendChild(element(
          "div",
          "supporter-wall-empty",
          "No supporters yet. Donors can choose to share a message with their gift."
        ));
        return;
      }

      const cards = supporters.map((supporter) => {
        const card = element("article", "supporter-wall-entry");
        const publicName = !supporter.name || supporter.name === "Anonymous" ? "A supporter" : supporter.name;
        const avatar = element("span", "supporter-wall-avatar", initials(publicName));
        avatar.setAttribute("aria-hidden", "true");
        const copy = element("div", "supporter-wall-entry-copy");
        const identity = element("div", "supporter-wall-identity");
        const headline = element("p", "supporter-wall-headline");
        headline.appendChild(element("strong", "supporter-wall-name", publicName));
        headline.appendChild(document.createTextNode(" donated"));
        const amount = element("span", "supporter-wall-amount");
        amount.append(icon("heart", "supporter-wall-amount-heart"));
        amount.appendChild(document.createTextNode(formatAmount(supporter.amount, supporter.currency)));
        headline.appendChild(amount);
        const time = element("time", "supporter-wall-time");
        time.appendChild(icon("clock", "supporter-wall-clock"));
        time.appendChild(document.createTextNode(timeAgo(supporter.createdAt)));
        identity.append(headline, time);
        copy.appendChild(identity);
        if (supporter.message) {
          copy.appendChild(element("blockquote", "supporter-wall-message", supporter.message));
        }
        if (supporter.tributeType && supporter.honoreeName) {
          const dedication = element("p", "supporter-wall-tribute");
          dedication.appendChild(document.createTextNode(
            (supporter.tributeType === "In Memory Of" ? "In memory of " : "In honor of ") + supporter.honoreeName
          ));
          if (supporter.tributeMessage) {
            dedication.appendChild(document.createTextNode(": " + supporter.tributeMessage));
          }
          copy.appendChild(dedication);
        }
        if (supporter.campaignCategory) {
          copy.appendChild(element("span", "supporter-wall-campaign", supporter.campaignCategory));
        }
        card.append(avatar, copy);
        return card;
      });

      const list = element("div", "supporter-wall-list");
      const pageSize = 6;
      const pageCount = Math.ceil(cards.length / pageSize);
      let currentPage = 0;
      const renderPage = () => {
        const start = currentPage * pageSize;
        list.replaceChildren(...cards.slice(start, start + pageSize));
        if (pagination) {
          pageStatus.textContent = "Page " + (currentPage + 1) + " of " + pageCount;
          previous.disabled = currentPage === 0;
          next.disabled = currentPage === pageCount - 1;
        }
      };

      let pagination = null;
      let pageStatus = null;
      let previous = null;
      let next = null;
      if (pageCount > 1) {
        pagination = element("nav", "supporter-wall-pagination");
        pagination.setAttribute("aria-label", "Supporter wall pages");
        previous = element("button", "supporter-wall-page-button", "Previous");
        previous.type = "button";
        previous.addEventListener("click", () => {
          if (currentPage > 0) {
            currentPage -= 1;
            renderPage();
          }
        });
        pageStatus = element("span", "supporter-wall-page-status");
        next = element("button", "supporter-wall-page-button", "Next");
        next.type = "button";
        next.addEventListener("click", () => {
          if (currentPage < pageCount - 1) {
            currentPage += 1;
            renderPage();
          }
        });
        pagination.append(previous, pageStatus, next);
      }
      renderPage();
      wall.appendChild(list);
      if (pagination) wall.appendChild(pagination);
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
