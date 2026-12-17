import type { ChatbotActionKey } from "./chatbot-actions";
import type { ChatbotGuideKey } from "./chatbot-guides";

/**
 * The assistant's help library. A question that clearly matches an article is
 * answered with that text, without an AI request. Otherwise the closest
 * articles are the only content sent to the AI.
 *
 * To improve the assistant, add real merchant phrasings to `questions` or
 * correct `answer`, then run `npm run eval:chatbot`. No training is involved.
 * Check every answer against the app: labels and plan limits must match.
 * Agents also get these answers as draft replies, so don't write as a bot.
 */
export interface HelpArticle {
  /** The first question is also shown to merchants as a suggestion. */
  questions: readonly [string, ...string[]];
  answer: string;
  actionKey?: ChatbotActionKey;
  /** Opens this walkthrough as soon as the question is answered. */
  guideKey?: ChatbotGuideKey;
  /** For problems: the assistant also offers a person if the fix fails. */
  canEscalate?: boolean;
  related?: readonly string[];
}

export const HELP_ARTICLES: Record<string, HelpArticle> = {
  // Campaigns
  createCampaign: {
    questions: [
      "How do I create a donation campaign?",
      "How to create a campaign",
      "Create a new campaign",
      "Add a donation campaign",
      "How can I set up a donation campaign?",
      "I want to start a fundraiser",
      "Where do I add a new campaign?",
      "Help me make my first campaign",
      "How do I set up preset donations?",
      "Start collecting donations for a cause",
      "Open a new donation drive",
      "How do I begin accepting donations?",
      "Add a new cause to collect for",
      "Campaign kaise banaye?",
      "Steps for making a fundraiser in the app",
    ],
    answer:
      "In Donation Preferences, choose Add Campaign. Enter a title, a description and at least one donation amount, then choose Save Changes.",
    guideKey: "createCampaign",
    related: ["addCartWidget", "campaignGoal", "recurringSetup"],
  },
  editCampaign: {
    questions: [
      "How do I edit a campaign?",
      "Change the title or description of an existing campaign",
      "Rename my campaign",
      "Update campaign details",
      "Modify an existing donation campaign",
      "Where can I change campaign settings?",
      "Edit my donation campaign",
      "Fix a mistake in my campaign",
      "Modify the description of my fundraiser",
      "Campaign edit kaise kare?",
    ],
    answer:
      "In Donation Preferences, find the campaign and choose Edit campaign. Change what you need, then choose Save Changes.",
    guideKey: "editCampaign",
    related: ["campaignAmounts", "campaignImage", "pauseCampaign"],
  },
  deleteCampaign: {
    questions: [
      "How do I delete a campaign?",
      "Remove a donation campaign",
      "Get rid of an old campaign",
      "Erase a campaign",
      "Permanently take down a campaign",
      "Delete an old fundraiser",
      "Campaign delete kaise kare?",
    ],
    answer:
      "In Donation Preferences, choose Delete on the campaign and confirm. This also deletes the campaign's donation product in Shopify and can't be undone. To only hide it from customers, choose Edit campaign, then Deactivate campaign, then Save Changes.",
    actionKey: "campaigns",
    related: ["pauseCampaign", "editCampaign", "campaignLimit"],
  },
  pauseCampaign: {
    questions: [
      "How do I pause or deactivate a campaign?",
      "Turn off a campaign",
      "Disable a campaign temporarily",
      "Stop a campaign from showing",
      "How do I activate a campaign again?",
      "Hide a campaign from my store",
      "Put a campaign on hold",
    ],
    answer:
      "In Donation Preferences, choose Edit campaign. Under Campaign status, choose Deactivate campaign (or Activate campaign to turn it back on), then choose Save Changes. Customers can donate only while the campaign is Active.",
    actionKey: "campaigns",
    related: ["scheduleCampaign", "deleteCampaign", "globalStatus"],
  },
  duplicateCampaign: {
    questions: [
      "Can I copy or duplicate an existing campaign?",
      "Clone a campaign",
      "Make a copy of my campaign",
    ],
    answer:
      "There is no duplicate button. Choose Add Campaign and enter the same details to make a similar campaign. The Basic plan allows one campaign; Advanced and Pro allow unlimited campaigns.",
    actionKey: "campaigns",
    related: ["createCampaign", "campaignLimit"],
  },
  campaignImage: {
    questions: [
      "How do I add a campaign image or video?",
      "Upload a picture to my campaign",
      "Change the campaign photo",
      "Add a YouTube video to a campaign",
      "Campaign image is too large",
    ],
    answer:
      "Open the campaign with Edit campaign. Under Campaign image, choose Upload Image. To add a video, paste its link in Campaign video URL. Then choose Save Changes. If an image is rejected as too large, try a smaller file.",
    actionKey: "campaigns",
    related: ["editCampaign", "publicPages"],
  },
  campaignAmounts: {
    questions: [
      "How do I change the donation amounts on a campaign?",
      "Set suggested donation amounts",
      "Add or remove a fixed donation amount",
      "Can I choose the preset amounts customers see?",
      "Edit the amount options",
      "Change one donation option to a different amount",
    ],
    answer:
      "Open the campaign with Edit campaign. Under Suggested amounts, type an amount and choose Add amount, or use the × on an amount to remove it. Then choose Save Changes.",
    actionKey: "campaigns",
    related: ["customAmount", "displayStyle", "editCampaign"],
  },
  customAmount: {
    questions: [
      "Can customers enter their own donation amount?",
      "Allow a custom donation amount",
      "Let donors type any amount",
      "How do I enable the other amount field?",
    ],
    answer:
      "Yes. Open the campaign with Edit campaign and tick Allow donors to enter a custom donation amount. You can also change the title of that field. Then choose Save Changes.",
    actionKey: "campaigns",
    related: ["campaignAmounts", "displayStyle"],
  },
  displayStyle: {
    questions: [
      "How do I change how donation amounts are displayed?",
      "Show amounts as a dropdown, tabs or radio buttons",
      "Change the campaign display style",
      "Change the design of the donation options",
    ],
    answer:
      "Open the campaign with Edit campaign. Under Amount display style, choose Tabs, Dropdown, Radio Button, Price Bar or Text Box. The preview shows how it looks. Then choose Save Changes.",
    actionKey: "campaigns",
    related: ["campaignAmounts", "widgetText"],
  },
  scheduleCampaign: {
    questions: [
      "How do I schedule campaign start and end dates?",
      "Set an end date for my campaign",
      "End my campaign automatically on a date",
      "Start a campaign later",
      "Run a campaign for a limited time",
      "Is it possible to set a closing date?",
    ],
    answer:
      "Open the campaign with Edit campaign. Under Campaign schedule, set a Start date, an End date or both, then choose Save Changes. Outside those dates the campaign is hidden from your store.",
    actionKey: "campaigns",
    related: ["pauseCampaign", "campaignNotShowing"],
  },
  campaignGoal: {
    questions: [
      "How do I add a goal or progress bar to a campaign?",
      "Set a fundraising target",
      "Show how much has been raised",
      "Set a target amount for the campaign",
      "Enable the donation progress bar",
      "Show progress towards our goal",
    ],
    answer:
      "Open the campaign with Edit campaign. Under Donation goal, tick Enable donation goal & progress bar, enter the Target Goal Amount, then choose Save Changes. Portion of Sale has its own goal setting on the Portion of Sale page.",
    actionKey: "campaigns",
    related: ["editCampaign", "trackDonations", "portionSaleSetup"],
  },
  campaignLimit: {
    questions: [
      "How many campaigns can I create?",
      "How many campaigns are allowed on the Basic plan?",
      "Campaign limit reached",
      "Why can't I add another campaign?",
      "Why can't I add a second campaign?",
      "The Add Campaign button is missing",
    ],
    answer:
      "The Basic plan allows 1 campaign. Advanced and Pro allow unlimited campaigns. At the limit, the Add Campaign button is hidden. You can edit your current campaign, delete it, or upgrade.",
    actionKey: "pricing",
    related: ["upgradePlan", "comparePlans", "editCampaign"],
  },
  campaignNotShowing: {
    questions: [
      "Why is my campaign not showing on my store?",
      "The donation widget isn't visible on my storefront",
      "Donation block is not appearing on the cart page",
      "Customers can't see my campaign",
      "My campaign disappeared from the store",
      "Widget not working on my theme",
      "Shoppers can't see the donation box",
      "The donation option is not visible",
      "The donation section vanished from my cart",
      "Widget store par nahi dikh raha",
    ],
    answer:
      "Check these in order:\n1. On the app's Home page, Global App Status is Enabled.\n2. The campaign status is Active and today is inside its schedule.\n3. The Preset Campaigns block is added to your cart or product page in the theme editor, and you chose Save.\n4. If it only disappears when the cart is empty, choose Show on Empty Cart on the Home page.",
    actionKey: "dashboard",
    canEscalate: true,
    related: ["addCartWidget", "globalStatus", "emptyCart"],
  },
  campaignSaveError: {
    questions: [
      "My campaign was not saved, I get an error",
      "I can't create a campaign",
      "Creating a campaign gives an error",
      "I tried to create a campaign but it failed",
      "Save Changes is not working",
    ],
    answer:
      "Check that the campaign has a title, a description and at least one amount. On the Basic plan you can have only 1 campaign. If the page has been open for a while, refresh it and try again.",
    actionKey: "campaigns",
    canEscalate: true,
    related: ["campaignLimit", "createCampaign"],
  },
  whatIsCampaign: {
    questions: [
      "What is a donation campaign?",
      "What are preset donations?",
      "What does preset campaign mean?",
      "Explain campaigns",
    ],
    answer:
      "A donation campaign is one cause customers can give to. It has a title, a description and a set of donation amounts, and it appears in the Preset Campaigns block on your cart or product page.",
    actionKey: "campaigns",
    related: ["createCampaign", "donationTypes", "addCartWidget"],
  },
  targetedDonations: {
    questions: [
      "Can customers choose which cause to donate to?",
      "Targeted donations",
      "Let donors pick a charity",
      "Offer several causes at once",
    ],
    answer:
      "Yes. Create one campaign for each cause. Customers choose the campaign when they donate, and the choice is recorded with the donation. More than one campaign needs the Advanced or Pro plan.",
    actionKey: "campaigns",
    related: ["createCampaign", "campaignLimit"],
  },
  publicPages: {
    questions: [
      "How do I share my campaign page or QR code?",
      "Create a QR code for a campaign",
      "Get a public link for my campaign",
      "Public campaign page",
      "Print a donation QR code",
      "Get a shareable link for my fundraiser",
    ],
    answer:
      "Public campaign pages and QR codes are on the Pro plan. In Donation Preferences, use Copy URL or Open public page under the campaign for its link, or choose Campaign QR code to download or print the code.",
    actionKey: "campaigns",
    related: ["supporterWall", "tributeDonations", "comparePlans"],
  },
  supporterWall: {
    questions: [
      "How do I add the supporter wall?",
      "Show donor names on my store",
      "What is the supporter wall?",
      "Display a list of donors",
    ],
    answer:
      "In the Shopify theme editor, open the page, choose Add block or Add section, open Apps, select Supporter Wall and save. Donors leave a message on your public campaign page (Pro plan), and only donors who agree to be shown appear on the wall.",
    related: ["publicPages", "tributeDonations"],
  },
  tributeDonations: {
    questions: [
      "How do I set up tribute donations?",
      "Donate in memory of someone",
      "Donate in honor of a person",
      "Where do I see tribute messages?",
      "Dedicate a donation to someone",
    ],
    answer:
      "Donors can add a tribute when they give on your public campaign page, which is part of the Pro plan. There is nothing to switch on. The Tribute Donations page lists each honoree, message and amount.",
    actionKey: "tributes",
    related: ["publicPages", "supporterWall"],
  },

  // Theme and widgets
  addCartWidget: {
    questions: [
      "How do I add the donation block to my theme?",
      "Add the donation widget to the cart page",
      "Put my campaign on the product page",
      "Where do I install the widget?",
      "How do I show donations on my storefront?",
      "Open the theme editor to add the app block",
      "Set up the donation section in Shopify customize",
      "How do I put the donation form on my website?",
      "Display the donate box on my site",
      "Where is the block for the product page?",
      "Donation widget cart page par kaise lagaye?",
      "Add a donate option to the product page",
    ],
    answer:
      "In Donation Preferences, open the Configuration tab. Choose the button for your product or cart page to open the theme editor, then choose Add block, select Preset Campaigns and save.",
    guideKey: "addWidget",
    related: ["availableBlocks", "campaignNotShowing", "widgetText"],
  },
  availableBlocks: {
    questions: [
      "Which theme blocks does the app have?",
      "List of available widgets",
      "What app blocks can I add?",
      "Which blocks go on the cart page and which go on the product page?",
    ],
    answer:
      "Smart Donate has six theme blocks:\n• Preset Campaigns: cart or product page\n• Round Up Donation: cart page\n• Portion of Sale Donation: cart or product page\n• Recurring Donation Toggle: product page\n• Supporter Wall\n• Subscriptions Manager: customer account page\nFind them in the theme editor under Add block or Add section, then Apps.",
    related: ["addCartWidget", "roundUpWidget", "portionSaleWidget"],
  },
  roundUpWidget: {
    questions: [
      "How do I add the round-up block to my cart?",
      "Show the round up widget on the cart page",
      "Where do I place the round up block?",
    ],
    answer:
      "First activate the widget on the Round Up Donation page. Then open the Shopify theme editor, go to your cart page, choose Add block, open Apps, select Round Up Donation and save.",
    actionKey: "roundUp",
    related: ["roundUpSetup", "campaignNotShowing"],
  },
  portionSaleWidget: {
    questions: [
      "How do I add the portion of sale block to my store?",
      "Show portion of sale on the product page",
      "Put the portion of sale message on my cart",
    ],
    answer:
      "First enable it on the Portion of Sale page. Then open that page's Configuration tab and choose the product or cart page button. In the theme editor, choose Add block, select Portion of Sale Donation and save.",
    actionKey: "portionSale",
    related: ["portionSaleSetup", "campaignNotShowing"],
  },
  widgetText: {
    questions: [
      "How do I change the widget heading or text?",
      "Customize the donation block labels",
      "Edit the wording on the donation widget",
      "Translate the widget",
    ],
    answer:
      "Campaign titles and descriptions are changed with Edit campaign in Donation Preferences. Block headings are changed in the Shopify theme editor: select the Smart Donate block and edit its settings. Round Up and Portion of Sale text is on their own pages.",
    actionKey: "campaigns",
    related: ["editCampaign", "displayStyle", "roundUpText"],
  },
  emptyCart: {
    questions: [
      "Can the donation block show when the cart is empty?",
      "Show the widget on an empty cart",
      "Hide donations when the cart is empty",
      "What is Show on Empty Cart?",
    ],
    answer:
      "Yes. On the app's Home page, under Display Settings, choose Show on Empty Cart. Choose Hide on Empty Cart to show the blocks only when the cart has items.",
    guideKey: "storeDisplay",
    related: ["globalStatus", "campaignNotShowing"],
  },
  globalStatus: {
    questions: [
      "How do I turn off all donation widgets?",
      "Disable the app on my store",
      "What is Global App Status?",
      "Turn everything off temporarily",
      "Enable the app again",
      "Switch the whole app off for now",
    ],
    answer:
      "On the app's Home page, Global App Status controls every donation widget. Choose Disable All to hide them, or Enable All to show them again. Your settings are kept.",
    guideKey: "storeDisplay",
    related: ["pauseCampaign", "emptyCart"],
  },

  // Round-up
  roundUpSetup: {
    questions: [
      "How do I set up round-up donations?",
      "Create a round-up donation",
      "Enable round up at checkout",
      "Let customers round up their cart total",
      "Activate the round up widget",
      "Configure round up settings",
      "Enable spare change donations",
      "Round up kaise set kare?",
      "Turn on round up",
    ],
    answer:
      "On the Round Up Donation page, activate the widget, set its text, choose a rounding rule and save. Then add the Round Up Donation block to your cart page in the theme editor.",
    guideKey: "roundUp",
    related: ["roundUpWidget", "roundUpRules", "roundUpTopUp"],
  },
  roundUpRules: {
    questions: [
      "How is the round-up amount calculated?",
      "Round to the nearest $5 or $10",
      "Change the rounding amount",
      "Use a fixed amount for round up",
      "How does round up work?",
      "Round the cart to the nearest 10 dollars",
    ],
    answer:
      "Round-up takes the cart total up to the nearest 1, 5 or 10 in your currency, and the difference is the donation. For example, 99.39 rounded to the nearest 1 donates 0.61. You can also choose Fixed Amount. Change this under Rounding Rules on the Round Up Donation page.",
    actionKey: "roundUp",
    related: ["roundUpSetup", "roundUpTopUp"],
  },
  roundUpTopUp: {
    questions: [
      "Can customers add extra to the round-up?",
      "What is the optional manual top-up?",
      "Let donors add more on top of round up",
    ],
    answer:
      "Yes. On the Round Up Donation page, enable Optional Manual Top-Up and choose Save Settings. Customers can then add an amount of their own.",
    actionKey: "roundUp",
    related: ["roundUpSetup", "roundUpText"],
  },
  roundUpText: {
    questions: [
      "How do I change the round-up title or checkbox label?",
      "Edit the round up message",
      "Change the round up image",
    ],
    answer:
      "On the Round Up Donation page, under Visual Content Settings, change the title, description, image and checkbox label. Use {amount} in the label to show the calculated donation. Then choose Save Settings.",
    actionKey: "roundUp",
    related: ["roundUpSetup", "widgetText"],
  },

  // Portion of sale
  portionSaleSetup: {
    questions: [
      "How do I set up portion of sale?",
      "Create a portion of sale donation",
      "Donate a percentage of each order",
      "Give part of every sale to charity",
      "Donate a fixed amount per order",
      "Configure portion of sale settings",
      "Give 3% of my sales to an NGO",
    ],
    answer:
      "On the Portion of Sale page, choose Enable, pick order-based or product-based, set a percentage or fixed amount, and save. Percentage donations need the Advanced or Pro plan.",
    guideKey: "portionOfSale",
    related: ["portionSaleWidget", "portionSaleMinimum", "portionSaleBasis"],
  },
  portionSaleBasis: {
    questions: [
      "What is the difference between order-based and product-based donations?",
      "Donate only on certain products",
      "Percentage or fixed portion of sale?",
      "Who pays the portion of sale donation?",
      "Enable portion of sale for one product only",
    ],
    answer:
      "Order-based donations are worked out from the order total. Product-based donations are worked out from each product. Both can use a fixed amount, or a percentage on the Advanced and Pro plans. Portion of Sale is a share of your sale, so it isn't added to the customer's total.",
    actionKey: "portionSale",
    related: ["portionSaleSetup", "portionSaleMinimum"],
  },
  portionSaleMinimum: {
    questions: [
      "Can I set a minimum order value for donations?",
      "Set a minimum donation amount",
      "Only donate on orders over a certain value",
    ],
    answer:
      "Yes, for Portion of Sale with a fixed amount. Set Minimum Order Value (or Minimum Product Value) on the Portion of Sale page and save. The donation applies only when that value is reached.",
    actionKey: "portionSale",
    related: ["portionSaleSetup", "portionSaleBasis"],
  },

  // Recurring
  recurringSetup: {
    questions: [
      "How do I set up recurring donations?",
      "Create a monthly subscription donation",
      "Set up weekly donations",
      "Make my campaign recurring",
      "Enable recurring donations on a campaign",
      "Let customers donate every month",
      "Set up monthly donations",
      "Offer weekly or monthly giving",
      "Recurring donation kaise set kare?",
    ],
    answer:
      "Recurring donations need the Advanced or Pro plan. Open a campaign with Edit campaign, tick Enable recurring donations under Donation options, and save. Then add the Recurring Donation Toggle block to your product page in the theme editor.",
    guideKey: "recurringDonations",
    related: [
      "recurringIntervals",
      "manageSubscriptions",
      "paymentRecoverySetup",
    ],
  },
  recurringIntervals: {
    questions: [
      "How do I change the recurring billing interval?",
      "Bill every 2 months or 3 months",
      "Edit the selling plan",
      "Custom subscription frequency",
      "Can I offer a yearly or quarterly donation?",
      "Charge donors every 3 months",
    ],
    answer:
      "The standard options are weekly and monthly. To bill every few weeks or months, open the donation product in Shopify admin, edit its purchase option with Smart Donate, and change the Billing Interval. For example, use 3 months for quarterly.",
    related: ["recurringSetup", "manageSubscriptions"],
  },
  manageSubscriptions: {
    questions: [
      "How do I pause or cancel a customer's subscription?",
      "View all recurring subscriptions",
      "Resume a paused subscription",
      "Where do I manage recurring donors?",
      "Stop a recurring donation",
      "A customer wants to stop their monthly donation",
      "See a list of active subscribers",
      "Cancel a donor's subscription",
    ],
    answer:
      "Open Subscription Management. Each subscription has View, Pause, Resume and Cancel. The customer gets an email when the status changes.",
    actionKey: "recurring",
    related: [
      "customerSubscriptions",
      "failedPayments",
      "subscriptionNotifications",
    ],
  },
  customerSubscriptions: {
    questions: [
      "Can customers manage their own subscriptions?",
      "How does a donor cancel a monthly donation?",
      "Customer subscription portal",
      "Add the subscriptions manager to customer accounts",
    ],
    answer:
      "Yes. Customers can view, pause, resume or cancel with the Manage Subscription link in their donation emails. You can also add the Subscriptions Manager block to the customer account page in the theme editor.",
    related: ["manageSubscriptions", "renewalReminder"],
  },
  renewalReminder: {
    questions: [
      "Do customers get a reminder before renewal?",
      "When is the renewal reminder sent?",
      "Pre-deduction reminder email",
      "Do donors get notified before they are charged?",
    ],
    answer:
      "Yes, on the Advanced and Pro plans. Customers get a reminder email 3 days before the next charge, with a link to manage their subscription.",
    actionKey: "emailSettings",
    related: ["customerSubscriptions", "emailSetup"],
  },
  failedPayments: {
    questions: [
      "What happens when a recurring payment fails?",
      "A subscription charge was declined",
      "Customer's card failed",
      "Where do I see failed billing attempts?",
    ],
    answer:
      "Billing Attempts lists each charge and its error. With Payment Recovery on (Pro plan), the app retries the payment on your schedule. If every retry fails, it pauses the subscription, cancels it or skips the order, depending on your setting.",
    actionKey: "billingAttempts",
    related: ["paymentRecoverySetup", "manageSubscriptions"],
  },
  paymentRecoverySetup: {
    questions: [
      "How do I set up payment recovery?",
      "Change how many times a failed payment is retried",
      "Retry failed payments automatically",
      "Set the fallback action for failed payments",
      "Configure payment retries",
      "Set the number of retries",
    ],
    answer:
      "Payment Recovery is on the Pro plan. On its page, turn on Smart Recovery System, choose the number of attempts and the days between them, choose what happens if all fail, and save.",
    guideKey: "paymentRecovery",
    related: ["failedPayments", "comparePlans"],
  },

  // Emails and receipts
  emailSetup: {
    questions: [
      "How do I set up email settings?",
      "Change the receipt email",
      "Change the sender contact email",
      "Add my logo to donation emails",
      "Customize the email template",
      "Edit the thank you email",
      "Set up receipts",
      "Edit the refund email template",
    ],
    answer:
      "In Email/Receipt Settings, you can set your contact email, logo and templates. Receipt emails need the Advanced or Pro plan, and editing templates needs the Pro plan.",
    guideKey: "emailSettings",
    related: ["pdfReceipts", "resendReceipt", "receiptNotSent"],
  },
  pdfReceipts: {
    questions: [
      "How do I customize the PDF receipt?",
      "Download a donation receipt",
      "Create a receipt template",
      "Change the text on the PDF receipt",
      "Tax receipt for donors",
    ],
    answer:
      "To download a receipt, open Donation Activity and choose the download button on that donation. To change the PDF text, open Email/Receipt Settings and choose Receipts on the left; editing it needs the Pro plan. For tax rules on receipts, check with your accountant.",
    actionKey: "emailSettings",
    related: ["emailSetup", "resendReceipt"],
  },
  resendReceipt: {
    questions: [
      "How do I resend a receipt?",
      "Send the donation email again",
      "Customer lost their receipt",
      "Send the receipt again",
      "Email the receipt again to a donor",
    ],
    answer:
      "Open Donation Activity, find the donation and choose the resend button. Each receipt can be resent once, and receipt emails need the Advanced or Pro plan.",
    actionKey: "activity",
    related: ["receiptNotSent", "pdfReceipts"],
  },
  receiptNotSent: {
    questions: [
      "Why didn't the customer get a receipt email?",
      "Receipt email not received",
      "Donation emails are not being sent",
      "Customer did not get the email",
      "A shopper never received their receipt",
      "Receipts are not going out",
      "Receipt nahi mili",
    ],
    answer:
      "Check these:\n1. Receipt emails need the Advanced or Pro plan.\n2. The order must be marked Paid. Cash on Delivery orders send the receipt after payment.\n3. Donation Activity shows whether the receipt was Sent or Failed.\n4. Ask the customer to check their spam folder.",
    actionKey: "activity",
    canEscalate: true,
    related: ["resendReceipt", "codOrders", "emailSetup"],
  },
  subscriptionNotifications: {
    questions: [
      "Can I get an email when a customer cancels?",
      "Notify me about subscription changes",
      "Merchant notifications for paused subscriptions",
    ],
    answer:
      "Yes. In Email/Receipt Settings, tick Receive subscription status change notifications and save. You'll get an email when a customer pauses, resumes or cancels.",
    actionKey: "emailSettings",
    related: ["emailSetup", "manageSubscriptions"],
  },

  // Records and reports
  viewDonations: {
    questions: [
      "Where can I see my donations?",
      "View donation history",
      "Who donated to my campaign?",
      "List of all donations",
      "Find a donation record",
      "Show me all donations received",
      "Who donated?",
      "See who gave money",
      "Donations kaha dekhe?",
    ],
    answer:
      "Open Donation Activity. It lists every donation with its date, order, type, amount and receipt status.",
    guideKey: "donationActivity",
    related: ["trackDonations", "exportDonations", "resendReceipt"],
  },
  trackDonations: {
    questions: [
      "How much has my campaign raised?",
      "Where are the analytics?",
      "See donation trends by month",
      "Compare campaign performance",
      "View donation reports",
      "Where do I see campaign results?",
      "How much money did we collect this year?",
      "Total donations this month",
      "Monthly donation report",
    ],
    answer:
      "Open Track Donation. Choose a donation type and year, then choose Track to see totals, the monthly trend and campaign performance.",
    guideKey: "trackDonation",
    related: ["exportDonations", "viewDonations", "campaignGoal"],
  },
  exportDonations: {
    questions: [
      "How do I export donations?",
      "Download donations as CSV",
      "Export a PDF report",
      "Get donation data in Excel",
      "Export to Excel",
    ],
    answer:
      "Open Track Donation, choose the type and year, then choose Track. Under Export this report, choose CSV or PDF. CSV files open in Excel.",
    actionKey: "analytics",
    related: ["trackDonations", "viewDonations"],
  },
  donationMissing: {
    questions: [
      "A donation is missing from Donation Activity",
      "Donation not recorded",
      "The order is there but the donation isn't showing",
      "My donation total is wrong",
    ],
    answer:
      "Donations are recorded after Shopify marks the order Paid, so check the order's payment status first. New orders can take a short while to appear.",
    actionKey: "activity",
    canEscalate: true,
    related: ["codOrders", "viewDonations"],
  },
  codOrders: {
    questions: [
      "How are Cash on Delivery orders handled?",
      "COD donations",
      "Donation on an unpaid or pending order",
      "Do COD orders count?",
    ],
    answer:
      "Nothing is recorded while the order is unpaid. When you mark the order Paid in Shopify admin, the app records the donation, tags the order and sends the receipt.",
    related: ["donationMissing", "receiptNotSent"],
  },
  refunds: {
    questions: [
      "How do I refund a donation?",
      "Make a refund",
      "Customer wants their donation back",
      "What happens when an order is refunded?",
    ],
    answer:
      "Refund the order in Shopify admin as usual. The app then marks the donation as refunded. Customers get a refund email on the Advanced and Pro plans.",
    actionKey: "activity",
    related: ["viewDonations", "emailSetup"],
  },
  orderTags: {
    questions: [
      "How do I find donation orders in Shopify?",
      "What tags are added to orders?",
      "Order tag for donations",
    ],
    answer:
      "Paid donation orders are tagged in Shopify, so you can filter Orders by tag. Round-up orders use roundUpDonation by default, and recurring orders use recurring_weekly_donation or recurring_monthly_donation. The Portion of Sale tag is set on its page.",
    related: ["viewDonations", "exportDonations"],
  },
  donationProducts: {
    questions: [
      "What are the donation products in my store?",
      "Can I delete the donation product?",
      "Why did the app create a product in Shopify?",
      "Change the donation product price",
    ],
    answer:
      "The app creates donation products so donations can go through your normal checkout. Please don't delete or edit them in Shopify, because donations may stop working. Make changes in the app instead.",
    related: ["deleteCampaign", "campaignNotShowing"],
  },
  payouts: {
    questions: [
      "Where does the donation money go?",
      "How do I receive the donations?",
      "Does the app send money to the charity?",
      "When do I get paid out?",
      "Does the money go straight to the NGO?",
    ],
    answer:
      "Donations are paid through your store's checkout with the rest of the order, so the money arrives with your normal payouts. Smart Donate records the donations but doesn't send money to a charity. You pass it on yourself.",
    related: ["trackDonations", "exportDonations"],
  },

  // Plans
  comparePlans: {
    questions: [
      "What is included in each plan?",
      "Compare Basic, Advanced and Pro",
      "How much does the app cost?",
      "Is there a free plan?",
      "Pricing",
      "Which plan do I need?",
      "Which plan includes percentage donations?",
      "What does the Pro plan cost?",
      "Which features are in Advanced?",
      "Plans and prices",
    ],
    answer:
      "• Basic (free): 1 campaign, round-up, fixed-amount portion of sale and PDF receipt downloads.\n• Advanced ($4.99/month): unlimited campaigns, percentage donations, recurring donations, and receipt, refund and reminder emails.\n• Pro ($9/month): everything in Advanced, plus public campaign pages and QR codes, payment recovery, cancellation emails and custom email templates.",
    actionKey: "pricing",
    related: ["upgradePlan", "freeTrial", "campaignLimit"],
  },
  upgradePlan: {
    questions: [
      "How do I upgrade my plan?",
      "Upgrade to Advanced",
      "Upgrade to Pro",
      "Move to Pro",
      "Switch to the Pro plan",
      "I want the Advanced plan",
      "Unlock more features",
      "Get a higher plan",
    ],
    answer:
      "Open Pricing Plans and choose the button on the plan you want. Shopify asks you to approve the charge before anything changes. Your first paid plan starts with a 7-day free trial.",
    guideKey: "upgradePlan",
    related: ["comparePlans", "freeTrial"],
  },
  changePlan: {
    questions: [
      "How do I change or cancel my plan?",
      "Downgrade my plan",
      "Change my subscription plan",
      "Cancel my paid plan",
      "Go back to the free plan",
      "Stop paying for the app",
    ],
    answer:
      "Open Pricing Plans and choose the plan you want. To stop paying, switch to the Free plan.",
    guideKey: "changePlan",
    related: ["comparePlans", "currentPlan"],
  },
  freeTrial: {
    questions: [
      "Is there a free trial?",
      "How long is the trial?",
      "Try Pro before paying",
      "Is the first week free?",
    ],
    answer:
      "Yes. Your first paid plan starts with a 7-day free trial. Stores that have already had a paid plan don't get another trial.",
    actionKey: "pricing",
    related: ["comparePlans", "upgradePlan"],
  },
  currentPlan: {
    questions: [
      "Which plan am I on?",
      "Where can I see my active plan?",
      "Check my billing status",
      "What plan do I currently have?",
      "What is my current plan?",
    ],
    answer: "The app's Home page shows your plan under Current Pricing Plan.",
    actionKey: "dashboard",
    related: ["comparePlans", "upgradePlan"],
  },

  // General
  donationTypes: {
    questions: [
      "What donation types are supported?",
      "What does Smart Donate do?",
      "What can this app do?",
      "Tell me about the app",
      "Difference between preset, round-up and portion of sale",
      "What kinds of donations can I collect?",
    ],
    answer:
      "Smart Donate has four ways to give:\n• Preset donations: customers pick an amount for a campaign.\n• Round-up: customers round up their cart total.\n• Portion of sale: you donate part of each sale.\n• Recurring: customers give weekly or monthly.",
    related: ["createCampaign", "roundUpSetup", "portionSaleSetup"],
  },
  gettingStarted: {
    questions: [
      "How do I get started?",
      "I just installed the app, what now?",
      "First steps after installing",
      "Setup guide",
    ],
    answer:
      "1. Create a donation campaign.\n2. Add the Preset Campaigns block to your cart or product page.\n3. Make sure Global App Status is Enabled on the Home page.\n4. Place a test order and check Donation Activity.",
    actionKey: "campaigns",
    related: ["createCampaign", "addCartWidget", "globalStatus"],
  },
  reportProblem: {
    questions: [
      "How do I report a problem?",
      "Report a bug",
      "I found an issue in the app",
      "Something is broken",
      "Where can I send feedback or a complaint?",
      "The app is not working properly",
      "Raise a support ticket",
    ],
    answer:
      "Choose Report a problem at the bottom of this chat and describe what happened. It goes to our support team with the page you're on, and they reply here. You can also email appsupport@galaxyweblinks.com.",
    related: ["talkToHuman", "campaignNotShowing", "receiptNotSent"],
  },
  talkToHuman: {
    questions: [
      "Talk to a human",
      "Contact support",
      "I need help from a real person",
      "Connect me to an agent",
      "Speak to customer service",
      "I want to speak with someone",
      "Can I chat with a person?",
      "Get me a support agent",
    ],
    answer:
      "Choose Talk to a Human at the bottom of this chat. Our support team will reply here.",
    related: ["gettingStarted"],
  },
  greeting: {
    questions: ["Hello", "Hi", "Hey there", "Good morning", "Namaste"],
    answer: "Hi! Ask me anything about Smart Donate, or pick a question below.",
    related: ["createCampaign", "addCartWidget", "viewDonations"],
  },
  thanks: {
    questions: [
      "Thank you",
      "Thanks a lot",
      "Ok great",
      "Perfect, that worked",
    ],
    answer: "You're welcome! Is there anything else I can help with?",
    related: ["addCartWidget", "trackDonations"],
  },
};

/** Shown when the chat opens. Stores below Pro also see UPGRADE_ARTICLE. */
export const STARTER_ARTICLES = [
  "createCampaign",
  "addCartWidget",
  "roundUpSetup",
  "campaignNotShowing",
] as const;

export const UPGRADE_ARTICLE = "upgradePlan";

/**
 * Questions that look like ours but aren't covered. They stop a near-match
 * from being answered with the wrong article.
 */
export const UNCOVERED_QUESTIONS: readonly string[] = [
  "How do I create a discount code?",
  "How do I create a product in Shopify?",
  "How do I create an email marketing campaign?",
  "How do I run a Facebook or Google ads campaign?",
  "How do I create an account?",
  "How do I add a staff member?",
  "How do I change my store theme?",
  "How do I set up shipping?",
  "How do I set up payments on my store?",
  "Connect Mailchimp or Salesforce",
  "Connect Google Analytics or Facebook pixel",
  "Integrate with another app",
  "Recommend a good charity",
  "Which charity should I choose?",
  "Give me legal or tax advice",
  "Add a popup or banner to my homepage",
  "Change the app's language",
  "Is there a mobile app?",
  "Track my store visitors",
  "How do I increase my sales?",
  "Fulfil or ship an order",
  "What is the refund policy for the app subscription?",
  "Change my store name or domain",
  "Does the app have an API?",
  "What is the weather today?",
  "Write me a poem",
  "Who are you?",
  "Can I import donations from another app?",
  "Does it support multiple languages or currencies?",
  "Is my data GDPR compliant?",
  "How do I uninstall the app?",
];
