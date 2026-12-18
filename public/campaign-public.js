(function () {
  "use strict";

  function initCampaignInteractions() {
    var form = document.querySelector(".public-campaign-form");
    if (!form) return;

    var idInput = document.getElementById("public-campaign-selected-id") || form.querySelector('input[name="id"]');
    var submitBtn = form.querySelector(".public-campaign-submit");
    var customBox = document.getElementById("public-campaign-custom-box") || form.querySelector(".public-campaign-custom-input-box");
    var customInput = form.querySelector("#custom-donation-quantity");
    var presetQtyInput = document.getElementById("public-campaign-preset-qty") || form.querySelector('input[type="hidden"][name="quantity"]');
    var amountBtns = form.querySelectorAll(".public-campaign-amount-btn");
    var freqBtns = form.querySelectorAll(".public-campaign-freq-btn");

    function updateSubmitText(label) {
      if (!submitBtn) return;
      var clean = (label || "").trim();
      submitBtn.textContent = clean ? "Donate now · " + clean : "Donate now";
    }

    // Amount button click handling
    amountBtns.forEach(function (btn) {
      btn.addEventListener("click", function (e) {
        e.preventDefault();
        e.stopPropagation();

        amountBtns.forEach(function (b) { b.classList.remove("selected"); });
        btn.classList.add("selected");

        var variantId = btn.getAttribute("data-variant-id");
        var isCustom = btn.getAttribute("data-is-custom") === "true";

        if (idInput && variantId) {
          idInput.value = variantId;
        }

        if (isCustom) {
          if (customBox) customBox.style.display = "block";
          if (customInput) {
            customInput.name = "quantity";
            customInput.removeAttribute("disabled");
            customInput.focus();
            var val = parseInt(customInput.value, 10) || 0;
            updateSubmitText(val > 0 ? "$" + val : "");
          }
          if (presetQtyInput) {
            presetQtyInput.name = "_disabled_qty";
            presetQtyInput.setAttribute("disabled", "disabled");
          }
        } else {
          if (customBox) customBox.style.display = "none";
          if (customInput) {
            customInput.name = "_disabled_quantity";
            customInput.setAttribute("disabled", "disabled");
          }
          if (presetQtyInput) {
            presetQtyInput.name = "quantity";
            presetQtyInput.value = "1";
            presetQtyInput.removeAttribute("disabled");
          }
          updateSubmitText(btn.textContent.trim());
        }
      });
    });

    // Custom input real-time sync
    if (customInput) {
      customInput.addEventListener("input", function () {
        var val = parseInt(customInput.value, 10) || 0;
        updateSubmitText(val > 0 ? "$" + val : "");
      });
    }

    // Frequency tabs click handling
    freqBtns.forEach(function (fBtn) {
      fBtn.addEventListener("click", function () {
        freqBtns.forEach(function (b) { b.classList.remove("active"); });
        fBtn.classList.add("active");
        var radio = fBtn.querySelector('input[type="radio"]');
        if (radio) {
          radio.checked = true;
          radio.dispatchEvent(new Event("change", { bubbles: true }));
        }
      });
    });

    // Copy campaign link
    var copyBtn = document.querySelector("[data-copy-public-url]");
    if (copyBtn) {
      copyBtn.addEventListener("click", async function () {
        var input = document.querySelector(".public-campaign-share-url-input");
        if (!input) return;
        var originalText = copyBtn.innerHTML;
        try {
          if (navigator.clipboard && navigator.clipboard.writeText) {
            await navigator.clipboard.writeText(input.value);
          } else {
            input.focus();
            input.select();
            document.execCommand("copy");
          }
          copyBtn.textContent = "Copied!";
          setTimeout(function () { copyBtn.innerHTML = originalText; }, 2000);
        } catch (_) {
          input.focus();
          input.select();
          window.prompt("Copy link:", input.value);
        }
      });
    }

    // Set initial submit button text to selected button
    var selectedBtn = form.querySelector(".public-campaign-amount-btn.selected");
    if (selectedBtn) {
      if (selectedBtn.getAttribute("data-is-custom") === "true") {
        if (customBox) customBox.style.display = "block";
        var val = customInput ? (parseInt(customInput.value, 10) || 0) : 0;
        updateSubmitText(val > 0 ? "$" + val : "");
      } else {
        updateSubmitText(selectedBtn.textContent.trim());
      }
    }
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", initCampaignInteractions);
  } else {
    initCampaignInteractions();
  }
})();
