// Scores the real local embedding model on questions that are NOT in the help
// library. Run: npm run eval:chatbot (downloads the model on first run).
// Expected: an article id, several acceptable ids, or null when the question
// is not covered and must not get a written answer.
import { createServer } from "vite";

const tuning = [
  ["how do i create donation campaign", "createCampaign"],
  ["how to craete a donaton campain", "createCampaign"],
  ["hw to carite a donatin campin", "createCampaign"],
  ["creat donatin campagn", "createCampaign"],
  ["how do i upgrade", "upgradePlan"],
  ["upgrde my plan", "upgradePlan"],
  ["i want to downgrade", "changePlan"],
  ["cancel subscription to this app", ["changePlan", "uninstallApp"]],
  ["where do i report a bug", "reportProblem"],
  ["i want to raise an issue", "reportProblem"],
  ["something is not working", "reportProblem"],
  ["i wanna make a campaign", "createCampaign"],
  ["can you help me set up a new fundraising campaign", "createCampaign"],
  ["where can I add a campaign for animal shelter donations", "createCampaign"],
  ["steps to launch a donation campaign", "createCampaign"],
  ["new campaign pls", "createCampaign"],
  ["how do I begin accepting donations for a charity", "createCampaign"],
  ["guide me through creating my campaign", "createCampaign"],
  ["set up campaign", "createCampaign"],
  ["how do i edit my donation campaign", "editCampaign"],
  ["how to delet a campain", "deleteCampaign"],
  ["campaign isn't visible on the storefront", "campaignNotShowing"],
  ["i tried to create a campaign but it failed", "campaignSaveError"],
  ["cannot add campaign button missing", "campaignLimit"],
  ["how many campaigns do i get for free", "campaignLimit"],
  ["disable a campaign", "pauseCampaign"],
  ["change donation amounts on my campaign", "campaignAmounts"],
  ["how do i set up monthly donations", "recurringSetup"],
  ["set up round up at checkout", "roundUpSetup"],
  ["create a portion of sale donation for charity", "portionSaleSetup"],
  ["add donation widget to cart page", "addCartWidget"],
  ["where do i see campaign results", "trackDonations"],
  ["duplicate a campaign", "duplicateCampaign"],
  ["create a google ads campaign", null],
  ["add campaign image", "campaignImage"],
  ["what is the weather in paris", null],
  ["does it integrate with salesforce", null],
  ["make my campaign recurring please", "recurringSetup"],
  ["who donated", "viewDonations"],
  ["set a target for the campaign", "campaignGoal"],
  ["how do I create an account", null],
  ["upgrade to advanced", "upgradePlan"],
  ["what does pro cost", "comparePlans"],
  ["send receipt again", "resendReceipt"],
  ["customer says no receipt email came", "receiptNotSent"],
  ["export to excel", "exportDonations"],
  ["cash on delivery donation not recorded", ["codOrders", "donationMissing"]],
];

// Second set: held out at first, then used to add phrasings.
const second = [
  ["How do I make a donation campaign?", "createCampaign"],
  ["I'd like to open a new donation drive", "createCampaign"],
  ["show me how to add a cause", "createCampaign"],
  ["first time here, how do I set up a campain", ["createCampaign", "gettingStarted"]],
  ["fix a typo in my campaign title", "editCampaign"],
  ["I want to take down a campaign permanently", "deleteCampaign"],
  ["put my campaign on hold for a week", ["pauseCampaign", "scheduleCampaign"]],
  ["end my campaign next friday", "scheduleCampaign"],
  ["can donors put in whatever amount they like", "customAmount"],
  ["i want a dropdown instead of buttons for amounts", "displayStyle"],
  ["nothing shows up on my cart page", "campaignNotShowing"],
  ["donation box not visible to shoppers", "campaignNotShowing"],
  ["where do I get the QR code", "publicPages"],
  ["how can I get a shareable link for my fundraiser", "publicPages"],
  ["how to install the app block in theme", "addCartWidget"],
  ["how do I put the donation thing on my website", "addCartWidget"],
  ["activate rounding up in the cart", "roundUpSetup"],
  ["round cart to nearest 10 dollars", "roundUpRules"],
  ["donate 5 percent of every sale", "portionSaleSetup"],
  ["I want 2 dollars from each order to go to charity", "portionSaleSetup"],
  ["only donate for orders above $50", "portionSaleMinimum"],
  ["can people give every week automatically", "recurringSetup"],
  ["charge donors every 3 months", "recurringIntervals"],
  ["customer wants to stop their monthly gift", ["manageSubscriptions", "customerSubscriptions"]],
  ["card got declined on a subscription", "failedPayments"],
  ["how many times do you retry a failed card", ["paymentRecoverySetup", "failedPayments"]],
  ["put our logo on the emails", "emailSetup"],
  ["change the wording of the thank you email", "emailSetup"],
  ["shopper never received her receipt", "receiptNotSent"],
  ["can I download the receipt as a pdf", "pdfReceipts"],
  ["show me all donations I have received", "viewDonations"],
  ["how much money did we collect this year", "trackDonations"],
  ["download a csv of donations", "exportDonations"],
  ["customer asked for their money back", "refunds"],
  ["which plan has percentage donations", "comparePlans"],
  ["what's the price", "comparePlans"],
  ["how do I move to pro", "upgradePlan"],
  ["do you have a trial", "freeTrial"],
  ["what plan do I currently have", "currentPlan"],
  ["when will the donated money reach my bank", "payouts"],
  ["turn the whole app off for now", "globalStatus"],
  ["keep the widget visible with zero items in cart", "emptyCart"],
  ["let people donate in memory of a loved one", "tributeDonations"],
  ["I need to speak with someone", "talkToHuman"],
  ["hey", "greeting"],
  ["thanks!", "thanks"],
  ["how do I change my store's shipping rates", null],
  ["write a product description for my candle", null],
  ["can you give me legal advice on tax exemption", null],
  ["how do I set up a discount for donors", null],
  ["recommend a good charity", null],
  ["is there a mobile app", null],
  ["connect google analytics", null],
  ["what's your refund policy for the app subscription", null],
  ["add a popup to my homepage", null],
  ["how do I add a new product", null],
];

// Third set: held out at first, then used to add phrasings.
const third = [
  ["what are the steps for making a fundraiser in the app", "createCampaign"],
  ["need to raise money for flood victims, where do i begin", "createCampaign"],
  ["add another charity campaign", ["createCampaign", "campaignLimit"]],
  ["how can i modify the description of my fundraiser", "editCampaign"],
  ["delete old fundraiser", "deleteCampaign"],
  ["how to make campaign inactive", "pauseCampaign"],
  ["it says i have reached the limit for campaigns", "campaignLimit"],
  ["upload banner picture for campaign", "campaignImage"],
  ["change $10 option to $15", "campaignAmounts"],
  ["is it possible to set a closing date", "scheduleCampaign"],
  ["show progress towards our goal", "campaignGoal"],
  ["widget is missing from storefront", "campaignNotShowing"],
  ["donation section vanished from my cart", "campaignNotShowing"],
  ["how to add donation in cart page", "addCartWidget"],
  ["where is the block for product page", ["addCartWidget", "availableBlocks"]],
  ["how do i enable spare change donations", "roundUpSetup"],
  ["how is round up worked out", "roundUpRules"],
  ["i want to give 3% of my sales to an ngo", "portionSaleSetup"],
  ["enable portion of sale for one product only", ["portionSaleBasis", "portionSaleSetup"]],
  ["subscription donation setup", "recurringSetup"],
  ["can a donor cancel by themselves", "customerSubscriptions"],
  ["see list of active subscribers", "manageSubscriptions"],
  ["why was the monthly payment unsuccessful", "failedPayments"],
  ["set number of retries", "paymentRecoverySetup"],
  ["do donors get notified before they are charged", "renewalReminder"],
  ["change reply-to email address", "emailSetup"],
  ["edit refund email template", "emailSetup"],
  ["email receipt again to a donor", "resendReceipt"],
  ["receipts are not going out", "receiptNotSent"],
  ["where can i check all past donations", "viewDonations"],
  ["monthly donation report", "trackDonations"],
  ["download report as pdf", "exportDonations"],
  ["order paid but donation not listed", "donationMissing"],
  ["do COD orders count", "codOrders"],
  ["refund a donor", "refunds"],
  ["can i remove the donation product from shopify products", "donationProducts"],
  ["does the money go straight to the ngo", "payouts"],
  ["difference between advanced and pro", "comparePlans"],
  ["i want to go back to the free plan", "changePlan"],
  ["is it free for the first week", "freeTrial"],
  ["what kinds of donations can i collect", "donationTypes"],
  ["just installed, where do i start", "gettingStarted"],
  ["get me a support agent", "talkToHuman"],
  ["good evening", "greeting"],
  ["campaign kaise banaye", "createCampaign"],
  ["donation widget cart page par kaise lagaye", "addCartWidget"],
  ["set up abandoned cart emails", null],
  ["how do I add a size chart", null],
  ["tell me a joke", null],
  ["can you change my store name", null],
  ["how to connect my domain", null],
  ["does this work with klaviyo", null],
  ["hire a developer for my store", null],
  ["what is the capital of france", null],
  ["how to print shipping labels", null],
  ["give me a loan", null],
];

// Scored 25/40 without AI and 1 wrong before any of it was used for tuning.
// For an honest score after changes, add a new set of real questions.
const fourth = [
  ["help me launch a charity appeal", "createCampaign"],
  ["where do i go to make a campaign", "createCampaign"],
  ["how to update campaign info", "editCampaign"],
  ["get rid of a campaign i dont need", "deleteCampaign"],
  ["switch off one campaign but keep the others", "pauseCampaign"],
  ["replace the photo on my campaign", "campaignImage"],
  ["remove the $100 option", "campaignAmounts"],
  ["launch campaign on 1st january", "scheduleCampaign"],
  ["display target and amount collected", "campaignGoal"],
  ["why can't shoppers see my donation widget", "campaignNotShowing"],
  ["app block installed but nothing appears", "campaignNotShowing"],
  ["add donate option to product page", "addCartWidget"],
  ["turn on round up", "roundUpSetup"],
  ["set round up to nearest dollar", "roundUpRules"],
  ["donate a share of my revenue", "portionSaleSetup"],
  ["set up subscriptions for donors", "recurringSetup"],
  ["cancel a donors subscription", "manageSubscriptions"],
  ["payment failed for recurring donor", "failedPayments"],
  ["turn on automatic retry", "paymentRecoverySetup"],
  ["where do i upload the email logo", "emailSetup"],
  ["donor did not get email", "receiptNotSent"],
  ["send the receipt one more time", "resendReceipt"],
  ["see a record of donations", "viewDonations"],
  ["chart of donations by month", "trackDonations"],
  ["can i get the data in a spreadsheet", "exportDonations"],
  ["return a donation to the customer", "refunds"],
  ["how do payouts work", "payouts"],
  ["plans and prices", "comparePlans"],
  ["i want the advanced plan", "upgradePlan"],
  ["does pro come with a trial", "freeTrial"],
  ["i want to chat with support staff", "talkToHuman"],
  ["donations kaha dekhe", "viewDonations"],
  ["make a coupon", null],
  ["sync with quickbooks", null],
  ["write a blog post for me", null],
  ["how do i add a collection", null],
  ["best shopify theme", null],
  ["track a parcel", null],
  ["who won the match yesterday", null],
  ["set up google shopping", null],
];

const vite = await createServer({
  configFile: false,
  server: { middlewareMode: true, hmr: false, ws: false },
  appType: "custom",
  logLevel: "error",
});
let wrongAnswers = 0;
try {
  const m = await vite.ssrLoadModule("/app/utils/chatbot-matcher.server.ts");
  const loadStarted = performance.now();
  const rank = await m.createRanker(await m.loadLocalEmbedder());
  console.log(`Model and index ready in ${Math.round(performance.now() - loadStarted)} ms`);
  for (const [name, cases] of [["Tuning set", tuning], ["Second set", second], ["Third set", third], ["Fourth set", fourth]]) {
    const totals = { right: 0, toAi: 0, found: 0, wrong: 0 };
    const started = performance.now();
    console.log(`\n${name}`);
    for (const [question, expected] of cases) {
      const ranked = await rank(question);
      const match = m.decide(ranked);
      const accepted = [expected].flat();
      let result;
      if (match.kind === "answer") {
        result = accepted.includes(match.articleIds[0]) ? "right" : "wrong";
      } else if (expected === null) {
        result = "right";
      } else {
        result = "toAi";
        if (match.articleIds.some((id) => accepted.includes(id))) totals.found += 1;
      }
      totals[result] += 1;
      if (result !== "right") {
        const top = ranked.slice(0, 3).map(({ id, score }) => `${id} ${score.toFixed(2)}`);
        console.log(`  ${result === "wrong" ? "WRONG" : "to AI"} | ${question} | ${top.join(", ")}`);
      }
    }
    wrongAnswers += totals.wrong;
    console.log(
      `${totals.right}/${cases.length} handled without AI, ${totals.toAi} sent to the AI (${totals.found} with the right article attached), ${totals.wrong} wrong, ${((performance.now() - started) / cases.length).toFixed(1)} ms each`,
    );
  }
} finally {
  await vite.close();
}
// Sending a question to the AI is fine. A confident wrong answer is the failure.
process.exitCode = wrongAnswers ? 1 : 0;
