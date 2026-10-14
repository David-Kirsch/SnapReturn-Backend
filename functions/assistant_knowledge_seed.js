/**
 * The SnapReturn Assistant's starter help articles. assistant.js writes
 * these to the `assistantKnowledge` Firestore collection automatically, and
 * re-writes them whenever KNOWLEDGE_SEED_VERSION in assistant.js is bumped,
 * so after editing this file: bump that number and deploy.
 *
 * Article fields: title, content (plain text), keywords (words people might
 * use). Re-seeding overwrites these doc IDs, so to customize one of these
 * articles edit it here rather than in the console. Articles added in the
 * console under any other doc ID are never touched.
 */
const ARTICLES = [
  // ---- Using SnapReturn ----
  {
    id: "app-scan-receipt",
    title: "Scanning a receipt",
    keywords: ["scan", "receipt", "camera", "photo", "add", "item"],
    content:
      "Tap the Scan button in the middle of the bottom bar and photograph " +
      "the receipt. SnapReturn reads the store, purchase date, items and " +
      "prices, and works out each item's return deadline from the store's " +
      "return policy. Then choose which items to track and tap Track.",
  },
  {
    id: "app-edit-delete",
    title: "Editing or deleting an item",
    keywords: ["edit", "delete", "remove", "change", "deadline", "swipe"],
    content:
      "On the Tracking tab, swipe right on an item to edit it (name, price " +
      "or return deadline) and swipe left to delete it.",
  },
  {
    id: "app-mark-returned",
    title: "Marking an item as returned, and undoing it",
    keywords: ["returned", "mark", "undo", "revert", "archive", "mistake"],
    content:
      "Open an item and tap Mark as Returned once you've returned it. " +
      "Returned and expired items move to the Archive chip on the Tracking " +
      "tab. If you marked one by mistake, open it from the Archive, scroll " +
      "to the bottom of the details card and tap Revert to Active.",
  },
  {
    id: "app-reminders",
    title: "Return reminders",
    keywords: ["reminder", "notification", "alert", "remind", "days",
      "before", "deadline"],
    content:
      "Turn on reminders in Settings > Reminders. You choose how early to " +
      "be reminded, anywhere from 3 to 14 days before a return window " +
      "closes, and the time of day the notification arrives.",
  },
  {
    id: "app-calendar",
    title: "Calendar sync",
    keywords: ["calendar", "sync", "event", "google calendar"],
    content:
      "SnapReturn can add your return deadlines to your phone's calendar. " +
      "It creates an event on the day before your last day to return, so " +
      "you have time to act. Turn it on with Sync Now in Settings and " +
      "allow calendar access when Android asks.",
  },
  {
    id: "app-price-drop",
    title: "Price Drop Protection (Pro)",
    keywords: ["price", "drop", "lower", "sale", "adjustment", "protection",
      "cheaper", "pro"],
    content:
      "Price Drop Protection is a Pro feature. For the whole return window, " +
      "SnapReturn checks the price at the store where you bought the item " +
      "(not other stores). If it drops, you get a notification showing how " +
      "much you could get back. You can then ask that store for a price " +
      "adjustment, or buy the item again at the lower price and return the " +
      "original with your receipt, if the store's policy allows it.",
  },
  {
    id: "app-scan-long-receipt",
    title: "How to scan a long receipt",
    keywords: ["long", "receipt", "scan", "multiple", "photo", "page",
      "section", "tall", "cut", "off", "fit", "add", "costco", "missing"],
    content:
      "For a receipt too long to fit in one photo, take several " +
      "overlapping photos from top to bottom. In the scanner, take the " +
      "first photo of the top, then tap + to add the next section, and " +
      "repeat, up to 5 photos. Let each photo overlap the previous one by " +
      "a line or two. SnapReturn reads them together as one receipt and " +
      "won't count an item twice if it appears in two photos. If items " +
      "are still missing, scan again with flatter, well-lit photos, or " +
      "import photos from your gallery in the scanner.",
  },
  {
    id: "app-price-drop-wrong-item",
    title: "Price Drop Protection is tracking the wrong item",
    keywords: ["wrong", "item", "incorrect", "match", "rematch", "re-match",
      "correct", "fix", "price", "drop", "tracking", "product", "deal"],
    content:
      "If Price Drop Protection is comparing against the wrong product " +
      "(the price, image or deal doesn't match what you bought), you can " +
      "fix it yourself. Open the item from the Tracking tab to see its " +
      "Item Details. Under the item card, tap \"Not right item? Correct & " +
      "re-match\". Edit the item title so it matches what you bought, tap " +
      "Search Products, then select the correct item. SnapReturn then " +
      "tracks the price of that product. This button is a Pro feature and " +
      "can be used once per item. There's no need to delete the item or " +
      "re-scan the receipt. Adding your ZIP code in Settings > Shopping " +
      "Region & Currency also helps, because some stores only show prices " +
      "for a specific area.",
  },
  {
    id: "app-price-drop-not-found",
    title: "SnapReturn can't find my item for price tracking",
    keywords: ["find", "found", "not found", "can't", "cannot", "missing",
      "match", "matching", "search", "barcode", "upc", "link", "zip",
      "postal", "location", "store", "nearby", "price", "tracking"],
    content:
      "After you scan a receipt, SnapReturn looks for each item at the " +
      "store you bought it from, which takes about a minute. Price " +
      "tracking only starts once the item is matched to a product. If it " +
      "can't find the item, or asks \"Is this your item?\" with the wrong " +
      "product, here's how to help: 1) Add your ZIP code in Settings > " +
      "Shopping Region & Currency. Some stores only show prices for a " +
      "specific area, so this lets SnapReturn check stores near you. " +
      "2) Open the item and tap Search to look it up by name. A short name " +
      "with the model number works best. 3) Tap Scan barcode and scan the " +
      "barcode on the product or its box. 4) Use a link: copy the " +
      "product's page from the store's website or app and paste it in, or " +
      "share the page to SnapReturn from your browser. Receipts often " +
      "shorten product names, so a barcode or link is the most reliable " +
      "way to match. Price tracking is a Pro feature.",
  },
  {
    id: "app-warranty-passport",
    title: "Warranty Passport",
    keywords: ["warranty", "passport", "coverage", "protection", "plan",
      "claim", "shield"],
    content:
      "Items with warranty coverage show a shield icon. Open the item and " +
      "tap Open Warranty Passport to see every layer of coverage: the " +
      "store's return window, any store protection plan, the " +
      "manufacturer's warranty and credit card coverage, each with its end " +
      "date. It also shows what each one covers, what you need to file a " +
      "claim and the steps to do it.",
  },
  {
    id: "app-wishlist",
    title: "Wishlist price tracking (Pro)",
    keywords: ["wishlist", "wish", "before", "buy", "compare", "lowest",
      "retailer", "pro"],
    content:
      "Wishlist price tracking is a Pro feature for things you haven't " +
      "bought yet. Add up to 5 items on the Wishlist tab and SnapReturn " +
      "compares prices at top retailers, refreshed every 24 hours, so you " +
      "can see where it's cheapest.",
  },
  {
    id: "app-store-policies",
    title: "Store return policies in the app",
    keywords: ["store", "policy", "policies", "retailer", "list"],
    content:
      "The Store Policies screen lists return policies for 100+ retailers. " +
      "SnapReturn uses them to calculate your return deadlines. Policies " +
      "can have exceptions by product category or season, so check the " +
      "store's website for anything important.",
  },
  {
    id: "app-plans",
    title: "Free and Pro plans",
    keywords: ["free", "premium", "pro", "plan", "subscription", "upgrade",
      "limit", "locked", "price", "cost", "items"],
    content:
      "SnapReturn has two plans. Free tracks up to 10 active items at a " +
      "time, with return reminders, calendar sync and the Warranty " +
      "Passport; items beyond that are locked until you upgrade. Pro tracks " +
      "up to 50 items and adds Price Drop Protection, Wishlist price " +
      "tracking, your full archive of returned and expired items, more AI " +
      "assistant questions and no ads. The Warranty Passport is the same " +
      "on both plans. The old Premium plan is now part of Pro, and " +
      "existing Premium subscribers get Pro. Current prices are on the " +
      "upgrade screen in the app.",
  },
  {
    id: "app-backup",
    title: "Backups and guest mode",
    keywords: ["backup", "sign", "account", "guest", "lost", "uninstall",
      "new phone", "data"],
    content:
      "Sign in with Google or email to back up your receipts and items to " +
      "the cloud, so they follow you to a new phone. In guest mode, data " +
      "is tied to this install and can be lost if you uninstall the app or " +
      "clear its storage.",
  },
  {
    id: "app-insights",
    title: "Money recovered and insights",
    keywords: ["money", "recovered", "saved", "insights", "yearly",
      "monthly", "total"],
    content:
      "The Home screen shows how much money you've recovered. Tap the " +
      "Total Money Recovered figure to switch between yearly and monthly " +
      "totals.",
  },
  {
    id: "app-report-issue",
    title: "Reporting a bug or requesting a feature",
    keywords: ["bug", "issue", "problem", "broken", "feature", "request",
      "feedback", "crash"],
    content:
      "Use Settings > Report an Issue to report a bug or suggest a " +
      "feature.",
  },

  // ---- General returns and warranty guidance ----
  {
    id: "guide-price-adjustment",
    title: "How price adjustments work",
    keywords: ["price", "adjustment", "match", "refund", "difference",
      "drop", "sale"],
    content:
      "Many stores refund the difference if their own price drops within a " +
      "set period after you buy, often 14 to 30 days. Ask at customer " +
      "service or through the store's online chat, with your receipt or " +
      "order number. Rules vary: some exclude clearance, Black Friday " +
      "doorbusters or marketplace sellers, and some don't adjust prices at " +
      "all. If a store won't adjust, buying again at the lower price and " +
      "returning the original within the return window can work, but check " +
      "for restocking fees first.",
  },
  {
    id: "guide-return-tips",
    title: "Tips for a smooth return",
    keywords: ["return", "tips", "refund", "packaging", "receipt", "opened",
      "restocking", "fee"],
    content:
      "Bring the receipt or order number, the original packaging and all " +
      "accessories. Opened electronics, appliances and some other " +
      "categories may have a shorter window or a restocking fee, so check " +
      "the policy first. Refunds usually go back to the original payment " +
      "method. Holiday purchases often get an extended return window.",
  },
  {
    id: "guide-missed-window",
    title: "If the return window has passed",
    keywords: ["missed", "late", "expired", "passed", "closed", "too late",
      "after"],
    content:
      "Once the return window has closed, the store isn't required to take " +
      "the item back, but it can still help to ask politely, especially if " +
      "you're only a few days late. Other options: the manufacturer's " +
      "warranty if it's defective, a store protection plan, your credit " +
      "card's purchase or extended warranty protection, or reselling it.",
  },
  {
    id: "guide-warranty-claim",
    title: "Filing a warranty claim",
    keywords: ["warranty", "claim", "broken", "defect", "repair", "file",
      "manufacturer", "replace"],
    content:
      "Start with whatever coverage is active and easiest: an exchange at " +
      "the store if the return window is still open, then a store " +
      "protection plan, then the manufacturer's warranty. Have your proof " +
      "of purchase, the serial number and photos or a description of the " +
      "problem ready. Most manufacturers take claims on their support " +
      "website or by phone. Manufacturer warranties usually cover defects, " +
      "not accidental damage.",
  },
  {
    id: "guide-credit-card-coverage",
    title: "Credit card purchase and extended warranty protection",
    keywords: ["credit", "card", "extended", "warranty", "purchase",
      "protection", "visa", "mastercard", "amex"],
    content:
      "Some credit cards extend a manufacturer's warranty, often by about " +
      "a year, or cover theft and accidental damage for a short time after " +
      "purchase. Benefits depend on the specific card and change over " +
      "time, so check your card's benefits guide. Claims usually need the " +
      "receipt, the card statement and the manufacturer's warranty terms, " +
      "and the card issuer may ask you to try the manufacturer first.",
  },
  {
    id: "guide-store-protection-plan",
    title: "Store protection plans",
    keywords: ["protection", "plan", "geek squad", "allstate", "asurion",
      "extended", "store"],
    content:
      "A protection plan bought with an item is a separate service " +
      "contract. It usually starts when you buy and can cover things the " +
      "manufacturer's warranty doesn't, like accidental damage if the plan " +
      "includes it. File claims with the plan provider listed on your " +
      "receipt or plan documents.",
  },
];

module.exports = {ARTICLES};
