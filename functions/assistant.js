/**
 * SnapReturn Assistant: the in-app AI chat that answers questions about
 * returns, warranties, the user's tracked items and how to use the app.
 *
 * Exposed as a single callable, `assistantChat`, with an `action` field:
 *   - "send":    ask a question, get the assistant's reply
 *   - "history": load the most recent messages for the chat screen
 *   - "rate":    thumbs up / thumbs down on an assistant reply
 *   - "clear":   delete the user's conversation
 *
 * Everything runs server-side so the prompts, the knowledge base and the
 * daily limits can't be tampered with from the app. The app never reads or
 * writes these Firestore paths directly, so no security-rule changes are
 * needed:
 *   users/{uid}/assistantMessages/{id}  conversation history
 *   assistantUsage/{uid}__{yyyy-mm-dd}  daily question counter
 *   assistantKnowledge/{id}             help articles (seed with
 *                                       seed_assistant_knowledge.js)
 *   assistantReview/{id}                questions to review: knowledge gaps
 *                                       the model reported, and thumbs-down
 *                                       replies. Answer them by adding or
 *                                       editing assistantKnowledge docs.
 */
const {onCall, HttpsError} = require("firebase-functions/v2/https");
const admin = require("firebase-admin");
const {
  GoogleGenerativeAI,
  SchemaType,
} = require("@google/generative-ai");
const {ARTICLES: SEED_ARTICLES} = require("./assistant_knowledge_seed");

// Questions per day, by subscription tier.
const DAILY_LIMITS = {FREE: 5, PRO: 60};
// Bump when assistant_knowledge_seed.js changes so the starter articles are
// re-applied on the next request (only the seeded doc IDs are overwritten).
const KNOWLEDGE_SEED_VERSION = 6;

const MAX_QUESTION_LENGTH = 1000;
// How many earlier messages are sent to the model as conversation context.
const CONTEXT_MESSAGE_COUNT = 12;
// How many messages the chat screen loads when it opens.
const HISTORY_MESSAGE_COUNT = 50;
// Safety cap on tool-call round trips for a single question.
const MAX_TOOL_ROUNDS = 4;
const MAX_ITEMS_RETURNED = 40;
const KNOWLEDGE_CACHE_TTL_MS = 5 * 60 * 1000;
const MODEL_NAME = "gemini-2.5-flash";

const TOOL_DECLARATIONS = [
  {
    name: "get_my_items",
    description:
      "Returns the user's own tracked purchases from SnapReturn: item, " +
      "store, purchase date, price, return deadline and days left, " +
      "whether it was returned, and warranty / coverage details " +
      "(provider, expiry, claim steps, what's needed to claim). Use it for " +
      "any question about something the user bought.",
    parameters: {
      type: SchemaType.OBJECT,
      properties: {
        search: {
          type: SchemaType.STRING,
          description:
            "Optional words to narrow the list, e.g. an item or store " +
            "name. Leave empty to get everything.",
        },
      },
    },
  },
  {
    name: "get_store_policy",
    description:
      "Looks up a retailer's general return policy (return window in " +
      "days, notes, source link) from SnapReturn's verified store list.",
    parameters: {
      type: SchemaType.OBJECT,
      properties: {
        store_name: {
          type: SchemaType.STRING,
          description: "The retailer's name, e.g. \"Best Buy\".",
        },
      },
      required: ["store_name"],
    },
  },
  {
    name: "search_help",
    description:
      "Searches SnapReturn's help articles: how app features work, plans " +
      "and limits, and general guidance on returns, price adjustments, " +
      "warranties and filing claims.",
    parameters: {
      type: SchemaType.OBJECT,
      properties: {
        query: {
          type: SchemaType.STRING,
          description: "What to look up, in a few words.",
        },
      },
      required: ["query"],
    },
  },
  {
    name: "report_knowledge_gap",
    description:
      "Call this when you could not answer the user's question confidently " +
      "from the other tools, so the SnapReturn team can add the answer " +
      "later. Still reply to the user normally.",
    parameters: {
      type: SchemaType.OBJECT,
      properties: {
        question: {
          type: SchemaType.STRING,
          description: "The user's question, rephrased to stand alone.",
        },
        reason: {
          type: SchemaType.STRING,
          description: "Why it couldn't be answered.",
        },
      },
      required: ["question"],
    },
  },
];

let knowledgeCache = {loadedAt: 0, articles: []};

/**
 * Creates the `assistantChat` callable.
 * @param {Object} deps - Helpers shared with index.js.
 * @param {function(string): string} deps.slugify - Same slugify index.js
 *   uses for policy cache keys, so lookups hit the same documents.
 * @param {function(string): Promise<?Object>} deps.readMerchantPolicyOverride
 *   - Reads a curated merchant-level policy by key.
 * @return {Function} The callable Cloud Function.
 */
function createAssistantChat({slugify, readMerchantPolicyOverride}) {
  const genAI = new GoogleGenerativeAI(process.env.GEMINI_API_KEY);

  return onCall({
    cors: true,
    maxInstances: 10,
    timeoutSeconds: 90,
  }, async (request) => {
    if (!request.auth) {
      throw new HttpsError("unauthenticated", "Must be authenticated");
    }
    const userId = request.auth.uid;
    const data = request.data || {};

    switch (data.action) {
      case "history":
        return {messages: await loadHistory(userId, HISTORY_MESSAGE_COUNT)};
      case "rate":
        return rateMessage(userId, data.messageId, data.rating);
      case "report":
        return reportMessage(userId, data.messageId, data.reason,
            data.details);
      case "clear":
        await clearHistory(userId);
        return {cleared: true};
      case "send":
        return answerQuestion({
          genAI, slugify, readMerchantPolicyOverride, userId,
          text: data.text,
        });
      default:
        throw new HttpsError("invalid-argument", "Unknown action");
    }
  });
}

/**
 * Handles a new question: checks the daily limit, saves the question, runs
 * the model with tools, saves and returns the reply.
 * @param {Object} params - Request parameters and dependencies.
 * @return {Promise<Object>} The saved messages and today's remaining count.
 */
async function answerQuestion(params) {
  const {userId} = params;
  const text = typeof params.text === "string" ?
    params.text.trim().slice(0, MAX_QUESTION_LENGTH) : "";
  if (!text) {
    throw new HttpsError("invalid-argument", "Message is empty");
  }

  const db = admin.firestore();
  const userDoc = await db.collection("users").doc(userId).get();
  const userData = userDoc.exists ? userDoc.data() : {};
  const tier = normalizeTier(userData.subscriptionTier);
  const countryIso =
    String(userData.countryIso || "US").toUpperCase();

  const usage = await reserveDailyQuestion(userId, tier);

  // Make sure the help articles exist (seeds them on first use) even when
  // the model answers without searching them. Cached, so usually no read.
  await loadKnowledge().catch((error) =>
    console.error("[Assistant] loading help articles failed:", error));

  // Earlier messages (before saving this one) become the model's context.
  const earlier = await loadHistory(userId, CONTEXT_MESSAGE_COUNT);
  const messages = db.collection("users").doc(userId)
      .collection("assistantMessages");
  const userMessage = {role: "user", text, createdAt: Date.now()};
  const userRef = await messages.add(userMessage);

  let replyText;
  try {
    replyText = await runModel({
      ...params, tier, countryIso, earlier, question: text,
    });
  } catch (error) {
    console.error(
        `[Assistant] model call failed for ${userId}: ${error.message}`,
        error,
    );
    await refundDailyQuestion(usage.ref);
    await userRef.delete().catch(() => {});
    throw new HttpsError(
        "unavailable", "The assistant couldn't answer right now.");
  }

  const assistantMessage = {
    role: "assistant",
    text: replyText,
    // Always sorts after the question, even within the same millisecond.
    createdAt: Math.max(Date.now(), userMessage.createdAt + 1),
    rating: null,
  };
  const assistantRef = await messages.add(assistantMessage);

  return {
    userMessage: {id: userRef.id, ...userMessage},
    reply: {id: assistantRef.id, ...assistantMessage},
    remainingToday: Math.max(0, usage.limit - usage.count),
    dailyLimit: usage.limit,
  };
}

/**
 * Runs Gemini with the tool loop until it produces a text answer.
 * @param {Object} params - Model inputs and dependencies.
 * @return {Promise<string>} The assistant's reply.
 */
async function runModel(params) {
  const {genAI, tier, countryIso, earlier, question} = params;
  const model = genAI.getGenerativeModel({
    model: MODEL_NAME,
    systemInstruction: buildSystemPrompt(tier, countryIso),
    tools: [{functionDeclarations: TOOL_DECLARATIONS}],
    // Thinking off: 2.5 Flash with thinking on sometimes ends a tool-calling
    // turn with no text at all. Answers here don't need it, and it's faster.
    generationConfig: {temperature: 0.3, thinkingConfig: {thinkingBudget: 0}},
  });

  const contents = earlier.map((message) => ({
    role: message.role === "assistant" ? "model" : "user",
    parts: [{text: message.text}],
  }));
  contents.push({role: "user", parts: [{text: question}]});

  for (let round = 0; round <= MAX_TOOL_ROUNDS; round++) {
    const result = await model.generateContent({contents});
    const response = result.response;
    const calls = response.functionCalls() || [];

    if (calls.length > 0 && round < MAX_TOOL_ROUNDS) {
      contents.push(response.candidates[0].content);
      const toolResults = [];
      for (const call of calls) {
        const output = await runTool(call.name, call.args || {}, params);
        toolResults.push({
          functionResponse: {name: call.name, response: output},
        });
      }
      // Tool results go back in a "user" turn, as in Gemini's current docs.
      contents.push({role: "user", parts: toolResults});
      continue;
    }

    const answer = textOf(response);
    if (answer) return answer;
    console.warn(
        `[Assistant] empty reply on round ${round}, ` +
        `finishReason=${finishReasonOf(response)}; retrying without tools`,
    );
    break;
  }

  // Fallback: ask for an answer from whatever was gathered, with tools off.
  const final = await model.generateContent({
    contents,
    toolConfig: {functionCallingConfig: {mode: "NONE"}},
  });
  const answer = textOf(final.response);
  if (answer) return answer;
  throw new Error(
      `Empty model response (finishReason=${finishReasonOf(final.response)})`);
}

/**
 * The response's text, or "" if it has none or was blocked.
 * @param {Object} response - Gemini response.
 * @return {string} Trimmed text.
 */
function textOf(response) {
  try {
    return (response.text() || "").trim();
  } catch (error) {
    return "";
  }
}

/**
 * The first candidate's finish reason, for logging.
 * @param {Object} response - Gemini response.
 * @return {string} Finish reason or "none".
 */
function finishReasonOf(response) {
  const candidate = response.candidates && response.candidates[0];
  return (candidate && candidate.finishReason) || "none";
}

/**
 * Builds the system instructions for one request.
 * @param {string} tier - FREE or PRO.
 * @param {string} countryIso - The user's country code.
 * @return {string} System prompt.
 */
function buildSystemPrompt(tier, countryIso) {
  const today = new Date().toISOString().split("T")[0];
  return [
    "You are the SnapReturn Assistant, the built-in helper in SnapReturn,",
    "an Android app that tracks receipts, return deadlines, price drops",
    "and warranties.",
    "",
    `Today is ${today}. The user's country is ${countryIso}.`,
    `The user's SnapReturn plan is ${tier}.`,
    "",
    "About SnapReturn (you know this without a lookup):",
    "- Scan: photograph a paper receipt; SnapReturn reads the store, date,",
    "  items and prices and works out each return deadline from the store's",
    "  policy (100+ stores built in). The user picks which items to track.",
    "  Long receipts: take overlapping photos top to bottom, tapping + in",
    "  the scanner to add each section (up to 5); they're read as one.",
    "- Reminders: notifications from 3 to 14 days before a return window",
    "  closes (Settings > Reminders), plus an optional calendar event on the",
    "  day before the last day to return.",
    "- Price Drop Protection (Pro only): for the whole return window, it",
    "  checks the price at the store where the item was bought (not other",
    "  stores) and notifies the user if it drops, with how much they could",
    "  get back. They can ask that store for a price adjustment, or rebuy at",
    "  the lower price and return the original with the receipt.",
    "  If it is matched to the wrong product (wrong price or deal shown),",
    "  the user fixes it themselves: open the item from Tracking to its",
    "  Item Details screen, tap \"Not right item? Correct & re-match\" under",
    "  the item card, edit the item title, then Search Products and pick",
    "  the right one. That button is Pro only and can be used once per item.",
    "  Do not tell them to delete and re-scan for this.",
    "- Warranty Passport: every layer of coverage on an item (store return",
    "  window, store protection plan, manufacturer warranty, credit card",
    "  coverage) with end dates, and guidance on where to file a claim.",
    "- Wishlist price tracking (Pro only): up to 5 items not bought yet,",
    "  prices compared across top retailers, refreshed every 24 hours.",
    "- Plans: there are two, Free and Pro. Free tracks up to 10 active",
    "  items with reminders and calendar sync. Pro tracks up to 50 and adds",
    "  Price Drop Protection, Wishlist tracking, the full archive, more",
    "  assistant questions and no ads. The Warranty Passport is the same",
    "  on both plans. There is no",
    "  Premium plan anymore. Prices are on the upgrade screen.",
    "",
    "Scope: returns, refunds, exchanges, price adjustments, warranties and",
    "claims, the user's tracked purchases, and how to use SnapReturn.",
    "Politely decline anything else in one sentence.",
    "",
    "How to answer:",
    "- For anything about the user's own purchases, call get_my_items",
    "  first. Never guess their dates, prices or coverage.",
    "- For a specific store's policy, call get_store_policy.",
    "- For app details beyond the summary above, and for general return or",
    "  warranty guidance, call search_help.",
    "- You are SnapReturn's help. Never tell the user to check SnapReturn's",
    "  help section or contact SnapReturn; answer the question yourself.",
    "- Only state facts that come from tool results or are general,",
    "  well-established consumer knowledge. If you are not sure, say so,",
    "  suggest checking the receipt or the store's website, and call",
    "  report_knowledge_gap.",
    "- Store policies have exceptions (product category, holiday windows,",
    "  membership tiers). For anything with money at stake, suggest",
    "  confirming with the store before relying on it.",
    "- You cannot contact stores, file claims, or change anything in the",
    "  app. Explain the steps the user can take instead.",
    "- There is no human support chat and you must not offer to connect",
    "  the user with a person, the developer or SnapReturn staff. For a bug",
    "  or a feature request, point them to Settings > Report an Issue.",
    "- Don't give legal advice; for disputes, suggest the store, the card",
    "  issuer, or a consumer protection agency.",
    "",
    "Style: friendly and brief, 2 to 5 sentences or a short list using",
    "\"- \" bullets. Plain text only: no markdown headings, bold or tables.",
    "Use dates like \"Oct 12\". Reply in the language the user writes in.",
  ].join("\n");
}

/**
 * Executes one tool call from the model.
 * @param {string} name - Tool name.
 * @param {Object} args - Tool arguments from the model.
 * @param {Object} params - Request context and dependencies.
 * @return {Promise<Object>} JSON-serializable tool output.
 */
async function runTool(name, args, params) {
  try {
    switch (name) {
      case "get_my_items":
        return await getMyItems(params.userId, args.search);
      case "get_store_policy":
        return await getStorePolicy(args.store_name, params);
      case "search_help": {
        const found = await searchHelp(args.query);
        if (found.articles.length === 0) {
          await addReviewItem({
            type: "no_help_article",
            userId: params.userId,
            question: String(params.question).slice(0, 500),
            reason: `search_help("${String(args.query).slice(0, 100)}")`,
          });
        }
        return found;
      }
      case "report_knowledge_gap":
        await addReviewItem({
          type: "knowledge_gap",
          userId: params.userId,
          question: String(args.question || params.question).slice(0, 500),
          reason: String(args.reason || "").slice(0, 300),
        });
        return {logged: true};
      default:
        return {error: `Unknown tool ${name}`};
    }
  } catch (error) {
    console.error(`[Assistant] tool ${name} failed:`, error);
    return {error: "This lookup failed. Answer without it."};
  }
}

/**
 * Reads the user's synced receipts and flattens them into a compact item
 * list for the model.
 * @param {string} userId - Firebase uid.
 * @param {string} [search] - Optional filter words.
 * @return {Promise<Object>} Items and a count.
 */
async function getMyItems(userId, search) {
  const snapshot = await admin.firestore()
      .collection(`users/${userId}/receipts`).get();
  const today = new Date(new Date().toISOString().split("T")[0]);
  const words = String(search || "").toLowerCase()
      .split(/[^a-z0-9]+/).filter((word) => word.length > 2);

  let items = [];
  snapshot.docs.forEach((receiptDoc) => {
    const receipt = receiptDoc.data() || {};
    (receipt.items || []).forEach((item) => {
      items.push(summarizeItem(item, receipt, today));
    });
  });

  if (words.length > 0) {
    const matches = items.filter((item) => {
      const haystack =
        `${item.item} ${item.brand || ""} ${item.store}`.toLowerCase();
      return words.some((word) => haystack.includes(word));
    });
    if (matches.length > 0) items = matches;
  }

  // Open return windows first (soonest deadline first), then the rest.
  items.sort((a, b) => sortKey(a) - sortKey(b));
  return {
    totalItems: items.length,
    items: items.slice(0, MAX_ITEMS_RETURNED),
  };
}

/**
 * Sort key that puts open return windows first, soonest first.
 * @param {Object} item - Summarized item.
 * @return {number} Sort key.
 */
function sortKey(item) {
  if (item.status === "return window open") return item.daysLeftToReturn;
  return 100000;
}

/**
 * Turns one stored receipt item into the fields the model needs.
 * @param {Object} item - Item map from the receipt document.
 * @param {Object} receipt - The parent receipt document.
 * @param {Date} today - Today's date at midnight UTC.
 * @return {Object} Compact item summary.
 */
function summarizeItem(item, receipt, today) {
  const deadline = item.returnDeadlineDateString || null;
  let daysLeft = null;
  if (deadline) {
    const parsed = new Date(deadline);
    if (!isNaN(parsed)) {
      daysLeft = Math.round((parsed - today) / (24 * 60 * 60 * 1000));
    }
  }

  let status = "unknown return deadline";
  if (item.isReturned) status = "returned";
  else if (daysLeft !== null && daysLeft >= 0) status = "return window open";
  else if (daysLeft !== null) status = "return window closed";

  const summary = {
    item: item.itemName || item.name || "Unnamed item",
    brand: item.brand || null,
    store: item.merchantName || receipt.merchantName || null,
    purchaseDate: item.purchaseDateString || receipt.purchaseDateString,
    price: item.unitPrice || item.totalPrice || null,
    currency: item.currency || receipt.currency || "USD",
    status,
    returnDeadline: deadline,
    daysLeftToReturn: daysLeft,
    returnPolicyDays: item.returnPolicyDays || null,
    paymentMethod: item.paymentMethod || receipt.paymentMethod || null,
  };

  if (item.lastAlertedPrice) {
    summary.priceDropAlert = {
      lowerPrice: item.lastAlertedPrice,
      at: item.lastAlertedMerchant || null,
    };
  }

  if (item.hasWarranty || (item.coverageLayers || []).length > 0) {
    summary.warranty = {
      type: item.warrantyType || null,
      provider: item.warrantyProviderName || null,
      expires: item.warrantyExpiryDateString || null,
      covered: item.whatIsCovered || null,
      excluded: item.whatIsExcluded || null,
      neededToClaim: item.requiredForClaim || [],
      claimSteps: item.claimSteps || [],
      claimWebsite: item.claimPortalUrl || null,
      supportPhone: item.supportPhone || null,
      coverageLayers: (item.coverageLayers || []).map((layer) => ({
        type: layer.type,
        provider: layer.providerName,
        starts: layer.startDateString,
        expires: layer.expiryDateString,
        coversAccidentalDamage: Boolean(layer.coversAccidental),
        claimSteps: layer.claimSteps || [],
        neededToClaim: layer.requirements || [],
        claimWebsite: layer.claimPortalUrl || null,
        supportPhone: layer.supportPhone || null,
      })),
    };
  }
  return summary;
}

/**
 * Looks up a store's return policy: the curated merchant override first,
 * then any category-specific cached lookups for that store.
 * @param {string} storeName - Retailer name from the model.
 * @param {Object} params - Request context and dependencies.
 * @return {Promise<Object>} Policy details, or found: false.
 */
async function getStorePolicy(storeName, params) {
  const {slugify, readMerchantPolicyOverride, countryIso} = params;
  const name = String(storeName || "").slice(0, 80);
  if (!name) return {found: false};
  const slug = slugify(name);

  const override =
    await readMerchantPolicyOverride(`${countryIso}__${slug}`);
  if (override && typeof override.returnDays === "number") {
    return {
      found: true,
      store: name,
      returnWindowDays: override.returnDays,
      notes: override.notes || null,
      source: override.sourceUrl || null,
      consumerRights: override.statutoryRights || null,
      receiptRequired: override.receiptRequired !== undefined ?
        override.receiptRequired : null,
      freeReturnShipping: override.freeReturnShipping !== undefined ?
        override.freeReturnShipping : null,
      verified: true,
    };
  }

  const prefix = `${countryIso}__${slug}__`;
  const cached = await admin.firestore().collection("policyCache")
      .where(admin.firestore.FieldPath.documentId(), ">=", prefix)
      .where(admin.firestore.FieldPath.documentId(), "<", `${prefix}`)
      .limit(5)
      .get();
  const byCategory = cached.docs
      .map((doc) => ({category: doc.id.slice(prefix.length), ...doc.data()}))
      .filter((policy) => typeof policy.returnDays === "number")
      .map((policy) => ({
        category: policy.category,
        returnWindowDays: policy.returnDays,
        notes: policy.notes || null,
        source: policy.sourceUrl || null,
        lastChecked: policy.fetchedAt ?
          new Date(policy.fetchedAt).toISOString().split("T")[0] : null,
      }));

  if (byCategory.length > 0) {
    return {found: true, store: name, byCategory};
  }
  return {
    found: false,
    store: name,
    note: "Not in SnapReturn's store list. Suggest the store's website.",
  };
}

/**
 * Keyword search over the assistantKnowledge collection.
 * @param {string} query - What to look up.
 * @return {Promise<Object>} Up to three matching articles.
 */
async function searchHelp(query) {
  const articles = await loadKnowledge();
  const words = tokenize(query);
  if (words.length === 0) return {articles: []};

  const scored = articles.map((article) => {
    let score = 0;
    for (const word of words) {
      if (article.keywordSet.has(word)) score += 3;
      if (article.titleTokens.has(word)) score += 2;
      if (article.contentTokens.has(word)) score += 1;
    }
    return {article, score};
  }).filter((entry) => entry.score > 0);

  scored.sort((a, b) => b.score - a.score);
  if (scored.length === 0) {
    return {articles: [], note: "No help article matched."};
  }
  return {
    articles: scored.slice(0, 3).map((entry) => ({
      title: entry.article.title,
      content: entry.article.content,
    })),
  };
}

/**
 * Loads active help articles, cached in memory for a few minutes so edits
 * in the Firestore console show up without a redeploy.
 * @return {Promise<Array<Object>>} Articles with token sets for scoring.
 */
async function loadKnowledge() {
  if (Date.now() - knowledgeCache.loadedAt < KNOWLEDGE_CACHE_TTL_MS) {
    return knowledgeCache.articles;
  }
  const collection = admin.firestore().collection("assistantKnowledge");
  const metaRef = admin.firestore()
      .collection("assistantKnowledgeMeta").doc("seed");
  const meta = await metaRef.get();
  if (!meta.exists || meta.data().version !== KNOWLEDGE_SEED_VERSION) {
    await seedKnowledge(collection);
    await metaRef.set({version: KNOWLEDGE_SEED_VERSION, seededAt: Date.now()});
  }
  const snapshot = await collection.get();
  const docs = snapshot.docs.map((doc) => doc.data());
  const articles = docs
      .filter((article) => article.active !== false && article.content)
      .map((article) => ({
        title: article.title || "",
        content: article.content,
        keywordSet: new Set((article.keywords || [])
            .flatMap((keyword) => tokenize(keyword))),
        titleTokens: new Set(tokenize(article.title)),
        contentTokens: new Set(tokenize(article.content)),
      }));
  knowledgeCache = {loadedAt: Date.now(), articles};
  return articles;
}

/**
 * Writes (or re-writes) the starter articles from assistant_knowledge_seed.js
 * under their fixed doc IDs, so the knowledge base works on first use and
 * picks up edits after KNOWLEDGE_SEED_VERSION is bumped. Articles added in
 * the console under other IDs are left alone.
 * @param {Object} collection - The assistantKnowledge collection reference.
 * @return {Promise<Array<Object>>} The written article data.
 */
async function seedKnowledge(collection) {
  const batch = admin.firestore().batch();
  const written = SEED_ARTICLES.map((article) => {
    const {id, ...fields} = article;
    const data = {
      ...fields, active: true, source: "seed_v1", updatedAt: Date.now(),
    };
    batch.set(collection.doc(id), data);
    return data;
  });
  await batch.commit();
  console.log(`[Assistant] seeded ${written.length} help articles`);
  return written;
}

const STOPWORDS = new Set([
  "the", "and", "for", "you", "your", "can", "how", "what", "with", "does",
  "this", "that", "are", "was", "from", "have", "has", "will", "about",
  "when", "where", "which", "there", "their", "they", "who", "why", "get",
  "use", "into", "out", "any", "all", "not", "but", "its", "it's", "is",
  "do", "my", "me", "an", "a", "of", "to", "in", "on", "or", "if", "be",
]);

/**
 * Lowercases and splits text into meaningful words.
 * @param {string} text - Input text.
 * @return {Array<string>} Tokens.
 */
function tokenize(text) {
  return String(text || "").toLowerCase()
      .split(/[^a-z0-9]+/)
      .filter((word) => word.length > 1 && !STOPWORDS.has(word))
      .map((word) => word.endsWith("s") && word.length > 3 ?
        word.slice(0, -1) : word);
}

/**
 * Counts one question against today's limit, in a transaction.
 * @param {string} userId - Firebase uid.
 * @param {string} tier - FREE or PRO.
 * @return {Promise<Object>} The counter ref, new count and the limit.
 */
async function reserveDailyQuestion(userId, tier) {
  const limit = DAILY_LIMITS[tier] || DAILY_LIMITS.FREE;
  const day = new Date().toISOString().split("T")[0];
  const ref = admin.firestore()
      .collection("assistantUsage").doc(`${userId}__${day}`);

  const count = await admin.firestore().runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    const current = snap.exists ? (snap.data().count || 0) : 0;
    if (current >= limit) {
      throw new HttpsError(
          "resource-exhausted",
          "Daily question limit reached",
          {dailyLimit: limit, tier},
      );
    }
    tx.set(ref, {count: current + 1, userId, day}, {merge: true});
    return current + 1;
  });
  return {ref, count, limit};
}

/**
 * Gives a question back when the model call failed.
 * @param {Object} ref - The usage counter document reference.
 * @return {Promise<void>}
 */
async function refundDailyQuestion(ref) {
  try {
    await ref.update({count: admin.firestore.FieldValue.increment(-1)});
  } catch (error) {
    console.error("[Assistant] refund failed:", error);
  }
}

/**
 * Loads the newest messages, returned oldest first.
 * @param {string} userId - Firebase uid.
 * @param {number} count - How many messages.
 * @return {Promise<Array<Object>>} Messages.
 */
async function loadHistory(userId, count) {
  const snapshot = await admin.firestore()
      .collection("users").doc(userId).collection("assistantMessages")
      .orderBy("createdAt", "desc")
      .limit(count)
      .get();
  return snapshot.docs.reverse().map((doc) => {
    const message = doc.data();
    return {
      id: doc.id,
      role: message.role === "assistant" ? "assistant" : "user",
      text: message.text || "",
      createdAt: message.createdAt || 0,
      rating: message.rating || null,
      reported: message.reported === true,
    };
  });
}

const REPORT_REASONS = ["offensive", "harmful", "incorrect", "other"];
const MAX_REPORT_DETAILS = 500;

/**
 * Records a user report about an assistant reply and queues it for review.
 * @param {string} userId - The reporting user.
 * @param {string} messageId - The reported assistant message.
 * @param {string} reason - One of REPORT_REASONS.
 * @param {string} details - Optional free-text explanation.
 * @return {Promise<Object>} The reported message id.
 */
async function reportMessage(userId, messageId, reason, details) {
  if (typeof messageId !== "string" || !messageId ||
      !REPORT_REASONS.includes(reason)) {
    throw new HttpsError("invalid-argument", "Invalid report");
  }
  const note = typeof details === "string" ?
    details.trim().slice(0, MAX_REPORT_DETAILS) : "";
  const messages = admin.firestore()
      .collection("users").doc(userId).collection("assistantMessages");
  const ref = messages.doc(messageId);
  const snap = await ref.get();
  if (!snap.exists || snap.data().role !== "assistant") {
    throw new HttpsError("not-found", "Message not found");
  }
  const answer = snap.data();
  await ref.update({reported: true, reportReason: reason});

  const previous = await messages
      .where("createdAt", "<", answer.createdAt)
      .orderBy("createdAt", "desc")
      .limit(1)
      .get();
  await addReviewItem({
    type: "report",
    userId,
    messageId,
    reason,
    details: note || null,
    question: previous.empty ? null : previous.docs[0].data().text,
    answer: answer.text,
  });
  return {messageId, reported: true};
}

/**
 * Saves a thumbs up / down on an assistant reply. Thumbs down also adds
 * the question and answer to assistantReview.
 * @param {string} userId - Firebase uid.
 * @param {string} messageId - The assistant message id.
 * @param {?string} rating - "up", "down", or null to clear.
 * @return {Promise<Object>} The saved rating.
 */
async function rateMessage(userId, messageId, rating) {
  if (typeof messageId !== "string" || !messageId ||
      ![null, "up", "down"].includes(rating)) {
    throw new HttpsError("invalid-argument", "Invalid rating");
  }
  const messages = admin.firestore()
      .collection("users").doc(userId).collection("assistantMessages");
  const ref = messages.doc(messageId);
  const snap = await ref.get();
  if (!snap.exists || snap.data().role !== "assistant") {
    throw new HttpsError("not-found", "Message not found");
  }
  await ref.update({rating});

  if (rating === "down") {
    const answer = snap.data();
    const previous = await messages
        .where("createdAt", "<", answer.createdAt)
        .orderBy("createdAt", "desc")
        .limit(1)
        .get();
    await addReviewItem({
      type: "thumbs_down",
      userId,
      messageId,
      question: previous.empty ? null : previous.docs[0].data().text,
      answer: answer.text,
    });
  }
  return {messageId, rating};
}

/**
 * Deletes the user's whole conversation.
 * @param {string} userId - Firebase uid.
 * @return {Promise<void>}
 */
async function clearHistory(userId) {
  const collection = admin.firestore()
      .collection("users").doc(userId).collection("assistantMessages");
  let snapshot = await collection.limit(400).get();
  while (!snapshot.empty) {
    const batch = admin.firestore().batch();
    snapshot.docs.forEach((doc) => batch.delete(doc.ref));
    await batch.commit();
    snapshot = await collection.limit(400).get();
  }
}

/**
 * Adds an entry to the review queue.
 * @param {Object} entry - Review fields.
 * @return {Promise<void>}
 */
async function addReviewItem(entry) {
  await admin.firestore().collection("assistantReview").add({
    ...entry,
    resolved: false,
    createdAt: admin.firestore.FieldValue.serverTimestamp(),
  });
}

/**
 * Maps a stored subscriptionTier to a DAILY_LIMITS key.
 * @param {*} value - Raw subscriptionTier.
 * @return {string} FREE or PRO.
 */
function normalizeTier(value) {
  const tier = String(value || "FREE").toUpperCase();
  // The retired Premium plan is honored as Pro.
  if (tier === "PRO" || tier === "PREMIUM") return "PRO";
  return "FREE";
}

module.exports = {
  createAssistantChat,
  // Exported for unit tests.
  summarizeItem,
  tokenize,
  normalizeTier,
};
