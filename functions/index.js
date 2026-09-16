const {
  onDocumentCreated,
} = require("firebase-functions/v2/firestore");
const {
  setGlobalOptions,
} = require("firebase-functions/v2");
const {
  getFunctions,
} = require("firebase-admin/functions");
const {
  onTaskDispatched,
} = require("firebase-functions/v2/tasks");
const {
  onCall,
  HttpsError,
} = require("firebase-functions/v2/https");
const admin = require("firebase-admin");
const axios = require("axios");
const {
  onSchedule,
} = require("firebase-functions/v2/scheduler");
const {GoogleGenerativeAI} = require("@google/generative-ai");

admin.initializeApp();

const genAI = new GoogleGenerativeAI(process.env.GEMINI_API_KEY);
const model = genAI.getGenerativeModel({model: "gemini-2.5-flash"});

setGlobalOptions({
  maxInstances: 10,
});

const DEFAULT_LOCATION_CODE = 2840;
const DEFAULT_LANGUAGE_CODE = "en";

const COUNTRY_CONFIGS = {
  "AR": {locationCode: 2032, languageCode: "es-419", name: "Argentina"},
  "AU": {locationCode: 2036, languageCode: "en", name: "Australia"},
  "AT": {locationCode: 2040, languageCode: "de", name: "Austria"},
  "BE": {locationCode: 2056, languageCode: "nl", name: "Belgium"},
  "BR": {locationCode: 2076, languageCode: "pt-BR", name: "Brazil"},
  "CA": {locationCode: 2124, languageCode: "en", name: "Canada"},
  "CL": {locationCode: 2152, languageCode: "es-419", name: "Chile"},
  "CO": {locationCode: 2170, languageCode: "es-419", name: "Colombia"},
  "CZ": {locationCode: 2203, languageCode: "cs", name: "Czechia"},
  "DK": {locationCode: 2208, languageCode: "da", name: "Denmark"},
  "FI": {locationCode: 2246, languageCode: "fi", name: "Finland"},
  "FR": {locationCode: 2250, languageCode: "fr", name: "France"},
  "DE": {locationCode: 2276, languageCode: "de", name: "Germany"},
  "GR": {locationCode: 2300, languageCode: "el", name: "Greece"},
  "HU": {locationCode: 2348, languageCode: "hu", name: "Hungary"},
  "IN": {locationCode: 2356, languageCode: "en", name: "India"},
  "ID": {locationCode: 2360, languageCode: "id", name: "Indonesia"},
  "IE": {locationCode: 2372, languageCode: "en", name: "Ireland"},
  "IL": {locationCode: 2376, languageCode: "he", name: "Israel"},
  "IT": {locationCode: 2380, languageCode: "it", name: "Italy"},
  "JP": {locationCode: 2392, languageCode: "ja", name: "Japan"},
  "KR": {locationCode: 2410, languageCode: "ko", name: "South Korea"},
  "MY": {locationCode: 2458, languageCode: "ms", name: "Malaysia"},
  "MX": {locationCode: 2484, languageCode: "es-419", name: "Mexico"},
  "NL": {locationCode: 2528, languageCode: "nl", name: "Netherlands"},
  "NZ": {locationCode: 2554, languageCode: "en", name: "New Zealand"},
  "NO": {locationCode: 2578, languageCode: "no", name: "Norway"},
  "PH": {locationCode: 2608, languageCode: "fil", name: "Philippines"},
  "PL": {locationCode: 2616, languageCode: "pl", name: "Poland"},
  "PT": {locationCode: 2620, languageCode: "pt-PT", name: "Portugal"},
  "RO": {locationCode: 2642, languageCode: "ro", name: "Romania"},
  "SA": {locationCode: 2682, languageCode: "ar", name: "Saudi Arabia"},
  "SG": {locationCode: 2702, languageCode: "en", name: "Singapore"},
  "SK": {locationCode: 2703, languageCode: "sk", name: "Slovakia"},
  "VN": {locationCode: 2704, languageCode: "vi", name: "Vietnam"},
  "ZA": {locationCode: 2710, languageCode: "en", name: "South Africa"},
  "ES": {locationCode: 2724, languageCode: "es", name: "Spain"},
  "SE": {locationCode: 2752, languageCode: "sv", name: "Sweden"},
  "CH": {locationCode: 2756, languageCode: "de", name: "Switzerland"},
  "TH": {locationCode: 2764, languageCode: "th", name: "Thailand"},
  "AE": {locationCode: 2784, languageCode: "ar", name: "United Arab Emirates"},
  "TR": {locationCode: 2792, languageCode: "tr", name: "Turkiye"},
  "UA": {locationCode: 2804, languageCode: "uk", name: "Ukraine"},
  "GB": {locationCode: 2826, languageCode: "en", name: "United Kingdom"},
  "US": {locationCode: 2840, languageCode: "en", name: "United States"},
};

/**
 * Resolves location_code and language_code for a given request / user ID.
 * @param {Object} [requestData={}] - Request payload
 * @param {?string} [userId=null] - User ID
 * @return {Promise<{locationCode: number, languageCode: string}>} Resolved
 */
async function resolveUserLocationAndLanguage(requestData = {},
    userId = null) {
  let locationCode = requestData.location_code || requestData.locationCode;
  let languageCode = requestData.language_code || requestData.languageCode;

  if (locationCode && languageCode) {
    return {
      locationCode: Number(locationCode),
      languageCode: String(languageCode),
    };
  }

  if (userId) {
    try {
      const userDoc = await admin.firestore()
          .collection("users").doc(userId).get();
      if (userDoc.exists) {
        const userData = userDoc.data() || {};
        locationCode = locationCode || userData.locationCode;
        languageCode = languageCode || userData.languageCode;

        const iso = userData.countryIso ?
          userData.countryIso.toUpperCase() : null;
        if (!locationCode && iso && COUNTRY_CONFIGS[iso]) {
          locationCode = COUNTRY_CONFIGS[iso].locationCode;
          languageCode = languageCode || COUNTRY_CONFIGS[iso].languageCode;
        }
      }
    } catch (err) {
      console.error(`Error resolving location for user ${userId}:`, err);
    }
  }

  return {
    locationCode: Number(locationCode) || DEFAULT_LOCATION_CODE,
    languageCode: String(languageCode) || DEFAULT_LANGUAGE_CODE,
  };
}

/**
 * Fetches the stock image URL for a given product keyword from DataForSEO.
 * @param {string} keyword The product name to search for
 * @param {number} [locationCode=2840] The location code for search
 * @param {string} [languageCode="en"] The language code for search
 * @return {Promise<string|null>} The image URL or null if not found
 */
async function fetchStockImageFromDataForSEO(
    keyword,
    locationCode = DEFAULT_LOCATION_CODE,
    languageCode = DEFAULT_LANGUAGE_CODE,
) {
  const auth = {
    username: "************",
    password: "***********",
  };

  try {
    console.log("Searching DataForSEO for keyword:", keyword,
        "location:", locationCode, "language:", languageCode);
    const postResponse = await axios.post(
        "https://api.dataforseo.com/v3/merchant/google/products/task_post",
        [{
          keyword: keyword,
          location_code: locationCode,
          language_code: languageCode,
          depth: 40,
          priority: 2,
        }], {
          auth,
        },
    );

    const taskId = postResponse.data.tasks[0].id;
    console.log("DataForSEO Task ID created:", taskId);

    let attempts = 0;
    const maxAttempts = 10;
    let delay = 3000;
    let taskCompleted = false;
    let taskResult = null;

    while (attempts < maxAttempts && !taskCompleted) {
      await new Promise((resolve) => setTimeout(resolve, delay));
      console.log(`Polling attempt ${attempts + 1} for task ID: ${taskId}`);

      const getResponse = await axios.get(
          "https://api.dataforseo.com/v3/merchant/google/" +
          `products/task_get/advanced/${taskId}`, {
            auth,
          },
      );

      const taskObj = getResponse.data && getResponse.data.tasks &&
        getResponse.data.tasks[0];
      if (taskObj && taskObj.status_code === 20000 && taskObj.result &&
        taskObj.result.length > 0) {
        taskCompleted = true;
        taskResult = taskObj.result;
        break;
      }

      attempts++;
      // Increase by 1.5x, cap max delay at 10 seconds
      delay = Math.min(delay * 1.5, 10000);
    }

    if (taskCompleted && taskResult) {
      const items = taskResult[0].items;
      if (items && items.length > 0) {
        const firstProductWithImage = items.find(
            (item) => item.product_images && item.product_images.length > 0,
        );
        if (firstProductWithImage) {
          console.log(
              "Found image URL:", firstProductWithImage.product_images[0],
          );
          return firstProductWithImage.product_images[0];
        }
      }
    }

    console.log(
        "DataForSEO task timed out or returned no results after retries.",
    );
    return null;
  } catch (error) {
    console.error("DataForSEO API Request Failed:", error);
    return null;
  }
}

exports.fetchProductMetadataOnCreate = onDocumentCreated(
    "users/{userId}/receipts/{receiptId}",
    async (event) => {
      const snap = event.data;
      if (!snap || !snap.exists) return;

      const userId = event.params ? event.params.userId : null;
      const {locationCode, languageCode} =
        await resolveUserLocationAndLanguage({}, userId);

      const receiptData = snap.data() || {items: []};
      const items = receiptData.items || [];
      let updated = false;

      for (let i = 0; i < items.length; i++) {
        const item = items[i];
        const searchKeyword = item.itemName || item.title || item.brand;
        if (searchKeyword && !item.stockImageUrl) {
          console.log(
              `Fetching initial stock image for keyword: ${searchKeyword}`,
          );
          const imageUrl = await fetchStockImageFromDataForSEO(
              searchKeyword, locationCode, languageCode,
          );
          if (imageUrl) {
            items[i].stockImageUrl = imageUrl;
            updated = true;
          }
        }
      }

      if (updated) {
        // Re-fetch document before update to preserve any price tracking or
        // market listing updates
        const freshDoc = await snap.ref.get();
        const freshData = freshDoc.exists ? freshDoc.data() : null;
        const freshItems = (freshData && freshData.items) ?
            freshData.items :
            items;

        for (let i = 0; i < items.length; i++) {
          if (items[i].stockImageUrl && freshItems[i]) {
            freshItems[i].stockImageUrl = items[i].stockImageUrl;
          }
        }

        await snap.ref.update({items: freshItems});
        console.log(
            "Successfully populated initial receipt" +
            " items with stock images on create",
        );
      }
    },
);


const TRUSTED_RETAILERS = [
  "Amazon",
  "Best Buy",
  "Walmart",
  "Target",
  "Apple",
  "B&H Photo",
  "Costco",
  "Newegg",
  "Adorama",
  "Micro Center",
  "Home Depot",
  "Staples",
  "Macy's",
  "Lowe's",
  "Sony",
  "Google",
  "Office Depot",
  "Dell",
  "Verizon",
  "PC Richard & Sons",
  "Costco",
  "Newegg.com",
  "Video & Audio Center",
  "Samsung",
  "Sonos",
  "jbl",
  "dell",
  "kohl's",
  "bloomingdale's",
  "staples.com",
];

// List of reputable major retailers you want to track
const BLACKLISTED_RETAILERS = [
  "ebay",
  "mercari",
  "poshmark",
  "depop",
  "grailed",
  "stockx",
  "goat",
  "whatnot",
  "temu",
  "paymore snellville",
  "sowatravel.at",
  "filmchangedmylife.com",
  "pawn america",
  "jay brokers",
  "desertcard.com.sa",
  "executiveadvertising.com",
  "green promoting",
  "dressinn.com",
  "aliexpress",
  "shein",
  "realreal",
  "bianchi",
  "unclaimed baggage",
  "rent-a-center",
  "Loja use sapatilhas",
  "albtecture.al",
  "gozlvet.com",
  "backmarket", // If you want to block used/refurbished electronics platforms
];

const EXCLUDED_TERMS = [
  "refurbished", "open box",
  "open-box", "renewed",
  "certified refurbished",
  "used", "pre-owned",
];

/**
/**
 * Checks if a seller string matches a merchant name.
 * @param {string} sellerStr - The seller name from the listing.
 * @param {string} merchantStr - The target merchant name.
 * @return {boolean} True if the seller matches the merchant name.
 */
function matchesMerchant(sellerStr, merchantStr) {
  if (!sellerStr || !merchantStr) return false;
  const s = sellerStr.toLowerCase().trim();
  const m = merchantStr.toLowerCase().trim();
  if (!s || !m) return false;
  return s.includes(m) || m.includes(s);
}

/**
 * Fetches the best market price for a given keyword and merchant
 * from DataForSEO using a two-step product_id pipeline.
 * @param {string} keyword - The product title or brand to search for.
 * @param {number} purchasePrice - The original price paid for the item.
 * @param {string} merchantName - The merchant name from the
 * receipt to pin-point.
 * @param {?string} productId - The cached productID of the item,
 * or null if not yet resolved.
 * @param {Array<string>} blacklistedProductIds - Any product IDs that
 * were incorrectly matched.
 * @param {number} [locationCode=2840] - The location code for search.
 * @param {string} [languageCode="en"] - The language code for search.
 * @return {Promise<{topOffers: Array, matchedProductId: ?string}>} An object
 * containing the top unique listings and the resolved product ID.
 */
async function fetchBestMarketPrice(
    keyword, purchasePrice, merchantName, productId, blacklistedProductIds,
    locationCode = DEFAULT_LOCATION_CODE, languageCode = DEFAULT_LANGUAGE_CODE,
) {
  const auth = {
    username: "************",
    password: "***********",
  };

  let extractedProductId = productId;

  try {
    if (!extractedProductId) {
      // Phase 1: Search with merchant prefix to find the matching product_id
      //      const targetedQuery = merchantName ?
      //        `${merchantName} ${keyword}` : keyword;
      const targetedQuery = keyword;
      console.log(`Phase 1: Searching DataForSEO with
        query: "${targetedQuery}"`);

      const postResponse = await axios.post(
          "https://api.dataforseo.com/v3/merchant/google/products/task_post",
          [{
            keyword: targetedQuery,
            location_code: locationCode,
            language_code: languageCode,
            depth: 80,
          }], {
            auth,
          },
      );

      const taskId = postResponse.data.tasks[0].id;
      extractedProductId = null;

      // Poll for Phase 1 results to find product_id with exponential backoff
      let attempts = 0;
      const maxAttempts = 7;
      let delay = 4000;
      let taskCompleted = false;
      let taskResult = null;

      while (attempts < maxAttempts && !taskCompleted) {
        await new Promise((resolve) => setTimeout(resolve, delay));
        const getResponse = await axios.get(
            "https://api.dataforseo.com/v3/merchant/google/" +
          `products/task_get/advanced/${taskId}`, {
              auth,
            },
        );

        const taskObj = getResponse.data && getResponse.data.tasks &&
            getResponse.data.tasks[0];
        if (taskObj && taskObj.status_code === 20000 && taskObj.result &&
            taskObj.result.length > 0) {
          taskCompleted = true;
          taskResult = taskObj.result;
          break;
        }

        attempts++;
        delay *= 1.5;
      }

      if (taskCompleted && taskResult) {
        const items = taskResult[0].items;
        if (items && items.length > 0) {
          // 1. Try to find an item explicitly matching the merchant name
          let matchedItem = null;
          if (merchantName) {
            matchedItem = items.find((item) => {
              const seller = item.seller || item.seller_name || "";
              const title = (item.title || "").toLowerCase();
              const isCleanSeller = !seller.toLowerCase().includes(" - ");
              const isNotBlacklisted = item.product_id &&
                    !blacklistedProductIds.includes(item.product_id);

              const isNotRefurbished = !EXCLUDED_TERMS.some((term) =>
                title.includes(term.toLowerCase()),
              );

              return matchesMerchant(seller, merchantName) &&
                           item.product_id && isNotRefurbished &&
                           isCleanSeller && isNotBlacklisted;
            });
          }

          // 2. Fallback: If no exact merchant match,
          // look for any trusted retailer from your list
          if (!matchedItem) {
            matchedItem = items.find((item) => {
              const seller = (item.seller || item.seller_name || "")
                  .toLowerCase();
              const title = (item.title || "").toLowerCase();
              const isTrusted = TRUSTED_RETAILERS.some((r) =>
                seller.includes(r.toLowerCase()),
              );
              const isCleanSeller = !seller.includes(" - ");
              const isNotRefurbished = !EXCLUDED_TERMS.some((term) =>
                title.includes(term.toLowerCase()),
              );
              const isNotBlacklisted = item.product_id &&
                  !blacklistedProductIds.includes(item.product_id);
              return isTrusted && item.product_id &&
                  isNotRefurbished && isCleanSeller && isNotBlacklisted;
            });
          }

          // 3. Final Fallback: If still nothing,
          // take any item with a product_id
          if (!matchedItem) {
            matchedItem = items.find((item) =>
              item.product_id &&
              !blacklistedProductIds.includes(item.product_id));
          }

          if (matchedItem && matchedItem.product_id) {
            extractedProductId = matchedItem.product_id;
            console.log(
                `Found product_id:
                  ${extractedProductId} via fallback matching.`,
            );
          }
        }
      }

      // If we couldn't resolve a product_id, fallback to standard
      // results or abort
      if (!extractedProductId) {
        console.log(
            "Could not resolve product_id from merchant search. Falling back.",
        );
        return {
          topOffers: [],
          matchedProductId: null,
        };
      }
    }


    // Phase 2: Make the secondary call using the product_id to pull
    // comprehensive offers
    console.log(
        `Phase 2: Querying DataForSEO with product_id: ${extractedProductId}`,
    );
    const productPostResponse = await axios.post(
        "https://api.dataforseo.com/v3/merchant/google/sellers/task_post",
        [{
          product_id: extractedProductId,
          location_code: locationCode,
          language_code: languageCode,
          depth: 80,
        }], {
          auth,
        },
    );

    const productTaskId = productPostResponse.data.tasks[0].id;

    let attemptsP2 = 0;
    const maxAttemptsP2 = 7;
    let delayP2 = 4000;
    let taskCompletedP2 = false;
    let taskResultP2 = null;

    while (attemptsP2 < maxAttemptsP2 && !taskCompletedP2) {
      await new Promise((resolve) => setTimeout(resolve, delayP2));
      const getResponse = await axios.get(
          "https://api.dataforseo.com/v3/merchant/google/" +
        `sellers/task_get/advanced/${productTaskId}`, {
            auth,
          },
      );

      const taskObj = getResponse.data && getResponse.data.tasks &&
            getResponse.data.tasks[0];
      if (taskObj && taskObj.status_code === 20000 && taskObj.result &&
            taskObj.result.length > 0) {
        taskCompletedP2 = true;
        taskResultP2 = taskObj.result;
        break;
      }

      attemptsP2++;
      delayP2 *= 1.5;
    }

    if (taskCompletedP2 && taskResultP2) {
      const items = taskResultP2[0].items || [];

      const validListings = items.filter((item) => {
        const sellerName = item.seller_name || item.seller || "";
        const lowerSeller = sellerName.toLowerCase();
        const isBlacklisted =
            BLACKLISTED_RETAILERS.some((blacklisted) =>
              lowerSeller.includes(blacklisted.toLowerCase()),
            );
        if (isBlacklisted) return false;

        const isMarketplaceThirdParty =
            lowerSeller.includes(" - ");
        const isFirstParty = !isMarketplaceThirdParty;
        const title = (taskResultP2[0].title || item.title || "")
            .toLowerCase();
        const isNotRefurbished = !EXCLUDED_TERMS.some((term) =>
          title.includes(term.toLowerCase()),
        );

        return isFirstParty && isNotRefurbished && item.base_price &&
            item.url;
      });

      if (validListings.length > 0) {
        console.log("items found from phase 2");
        const uniqueRetailersMap = new Map();
        for (const listing of validListings) {
          const sellerKey = (listing.seller_name || listing.seller || "")
              .toLowerCase().trim();
          if (!uniqueRetailersMap.has(sellerKey)) {
            uniqueRetailersMap.set(sellerKey, listing);
          } else {
            const existing = uniqueRetailersMap.get(sellerKey);
            if (listing.base_price < existing.base_price) {
              uniqueRetailersMap.set(sellerKey, listing);
            }
          }
        }

        const uniqueListings = Array.from(uniqueRetailersMap.values());

        let merchantListing = null;
        const otherListings = [];

        if (merchantName) {
          for (const listing of uniqueListings) {
            const sellerName = listing.seller_name || listing.seller || "";
            if (!merchantListing &&
                matchesMerchant(sellerName, merchantName)) {
              merchantListing = listing;
            } else {
              otherListings.push(listing);
            }
          }
        } else {
          otherListings.push(...uniqueListings);
        }

        otherListings.sort((a, b) => {
          const aSeller = (a.seller_name || a.seller || "").toLowerCase();
          const bSeller = (b.seller_name || b.seller || "").toLowerCase();

          const aIsTrusted = TRUSTED_RETAILERS.some(
              (r) => aSeller.includes(r.toLowerCase()),
          );
          const bIsTrusted = TRUSTED_RETAILERS.some(
              (r) => bSeller.includes(r.toLowerCase()),
          );

          if (aIsTrusted && !bIsTrusted) return -1;
          if (!aIsTrusted && bIsTrusted) return 1;

          if (a.base_price !== b.base_price) {
            return a.base_price - b.base_price;
          }
          return 0;
        });

        const topOtherListings = otherListings.slice(0, 3);

        const topOffers = merchantListing ?
            [merchantListing, ...topOtherListings] :
            topOtherListings;

        return {
          topOffers,
          matchedProductId: extractedProductId,
        };
      }
    }

    return {
      topOffers: [],
      matchedProductId: null,
    };
  } catch (error) {
    console.error("DataForSEO Two-Step Price Check Failed:", error);
    return {
      topOffers: [],
      matchedProductId: null,
    };
  }
}

// Runs every day at 9:00 AM with extended timeout for concurrent processing
exports.checkPricesDaily = onSchedule({
  schedule: "0 9 * * *",
  timeZone: "America/New_York",
}, async (event) => {
  const db = admin.firestore();
  const now = Date.now();

  // 1. Fetch Pro users
  const proUsersSnapshot = await db.collection("users")
      .where("subscriptionTier", "==", "PRO")
      .get();

  // 2. Fetch Free Tier users with active temporary price tracking
  // unlocked via Rewarded Video Ad
  const tempUsersSnapshot = await db.collection("users")
      .where("temporaryPriceTrackingUntil", ">", now)
      .get();

  const userIds = new Set();
  proUsersSnapshot.docs.forEach((doc) => userIds.add(doc.id));
  tempUsersSnapshot.docs.forEach((doc) => userIds.add(doc.id));

  if (userIds.size === 0) {
    console.log(
        "No Pro or active temporary price tracking users " +
        "found for daily price check.",
    );
    return;
  }

  const queue = getFunctions().taskQueue("processUserPrices");

  const enqueuePromises = Array.from(userIds).map(async (userId) => {
    // Dispatch an isolated task for each eligible user
    await queue.enqueue({
      userId: userId,
    });
  });

  await Promise.all(enqueuePromises);
  console.log(
      `Dispatched price check tasks for
        ${userIds.size} users (Pro + Free Tier Rewarded Ad access).
  `);
});


exports.checkWishlistPricesDaily = onSchedule({
  schedule: "0 4 * * *",
  timeZone: "America/New_York",
}, async (event) => {
  const db = admin.firestore();
  const usersSnapshot = await db.collection("users")
      .where("subscriptionTier", "==", "PRO")
      .get();

  if (usersSnapshot.empty) {
    console.log("No Pro users found for wishlist daily price check.");
    return;
  }

  const queue = getFunctions().taskQueue("processUserWishlistPrices");

  const enqueuePromises = usersSnapshot.docs.map(async (userDoc) => {
    // Dispatch an isolated task for each pro user's wishlist
    await queue.enqueue({
      userId: userDoc.id,
    });
  });

  await Promise.all(enqueuePromises);
  console.log(`Dispatched wishlist price check tasks for
    ${usersSnapshot.size} Pro users.`);
});

/**
 * Fetches the top 5 lowest market prices for a given keyword
 * from DataForSEO using a two-step product_id pipeline.
 * @param {string} keyword - The product title or brand to search for.
 * @param {?string} productId - The cached productID of the item,
 * or null if not yet resolved.
 * @param {Array<string>} blacklistedProductIds - Any product IDs that
 * were incorrectly matched.
 * @param {number} [locationCode=2840] - The location code for search.
 * @param {string} [languageCode="en"] - The language code for search.
 * @return {Promise<{topOffers: Array, matchedProductId: ?string}>}
 * An object containing the top unique listings and the resolved product ID.
 */
async function fetchWishlistLowestPrices(
    keyword, productId, blacklistedProductIds,
    locationCode = DEFAULT_LOCATION_CODE, languageCode = DEFAULT_LANGUAGE_CODE,
) {
  const auth = {
    username: "************",
    password: "***********",
  };

  let extractedProductId = productId;
  try {
    if (!extractedProductId) {
      // Phase 1: Initial search to resolve a canonical product_id
      console.log(
          `Wishlist Phase 1: Searching DataForSEO for query: "${keyword}"`,
      );
      const postResponse = await axios.post(
          "https://api.dataforseo.com/v3/merchant/google/products/task_post",
          [{
            keyword: keyword,
            location_code: locationCode,
            language_code: languageCode,
            depth: 80,
          }], {
            auth,
          },
      );

      const taskId = postResponse.data.tasks[0].id;
      extractedProductId = null;

      let attemptsW1 = 0;
      const maxAttemptsW1 = 7;
      let delayW1 = 4000;
      let taskCompletedW1 = false;
      let taskResultW1 = null;

      while (attemptsW1 < maxAttemptsW1 && !taskCompletedW1) {
        await new Promise((resolve) => setTimeout(resolve, delayW1));
        const getResponse = await axios.get(
            "https://api.dataforseo.com/v3/merchant/google/" +
          `products/task_get/advanced/${taskId}`, {
              auth,
            },
        );

        const taskObj = getResponse.data && getResponse.data.tasks &&
            getResponse.data.tasks[0];
        if (taskObj && taskObj.status_code === 20000 && taskObj.result &&
            taskObj.result.length > 0) {
          taskCompletedW1 = true;
          taskResultW1 = taskObj.result;
          break;
        }

        attemptsW1++;
        delayW1 *= 1.5;
      }

      if (taskCompletedW1 && taskResultW1) {
        const items = taskResultW1[0].items;
        if (items && items.length > 0) {
          const matchedItem = items.find((item) => {
            const seller = (item.seller || "").toLowerCase();
            const title = (item.title || "").toLowerCase();
            const isTrusted = TRUSTED_RETAILERS.some((r) =>
              seller.includes(r.toLowerCase()),
            );
            const isNotRefurbished = !EXCLUDED_TERMS.some((term) =>
              title.includes(term.toLowerCase()),
            );
            const isNotBlacklisted = item.product_id &&
              !blacklistedProductIds.includes(item.product_id);

            return isTrusted && item.product_id &&
              isNotRefurbished && isNotBlacklisted;
          });

          const fallbackItem = matchedItem ||
            items.find((item) => item.product_id &&
              !blacklistedProductIds.includes(item.product_id));

          if (fallbackItem && fallbackItem.product_id) {
            extractedProductId = fallbackItem.product_id;
            console.log(`Wishlist Found product_id: ${extractedProductId}`);
          }
        }
      }

      if (!extractedProductId) {
        console.log("Could not resolve product_id for wishlist item.");
        return {
          topOffers: [],
          matchedProductId: null,
        };
      }
    }

    // Phase 2: Secondary query using the exact product_id
    console.log(
        `Wishlist Phase 2: Querying DataForSEO with product_id:
            ${extractedProductId}`,
    );
    const productPostResponse = await axios.post(
        "https://api.dataforseo.com/v3/merchant/google/sellers/task_post",
        [{
          product_id: extractedProductId,
          location_code: locationCode,
          language_code: languageCode,
          depth: 80,
        }], {
          auth,
        },
    );

    const productTaskId = productPostResponse.data.tasks[0].id;

    let attemptsW2 = 0;
    const maxAttemptsW2 = 7;
    let delayW2 = 4000;
    let taskCompletedW2 = false;
    let taskResultW2 = null;

    while (attemptsW2 < maxAttemptsW2 && !taskCompletedW2) {
      await new Promise((resolve) => setTimeout(resolve, delayW2));
      const getResponse = await axios.get(
          "https://api.dataforseo.com/v3/merchant/google/" +
        `sellers/task_get/advanced/${productTaskId}`, {
            auth,
          },
      );

      const taskObj = getResponse.data && getResponse.data.tasks &&
        getResponse.data.tasks[0];
      if (taskObj && taskObj.status_code === 20000 && taskObj.result &&
        taskObj.result.length > 0) {
        taskCompletedW2 = true;
        taskResultW2 = taskObj.result;
        break;
      }

      attemptsW2++;
      delayW2 *= 1.5;
    }

    if (taskCompletedW2 && taskResultW2) {
      const items = taskResultW2[0].items;
      const validListings = items.filter((item) => {
        const sellerName = item.seller_name || "";
        const lowerSeller = sellerName.toLowerCase();

        const isBlacklisted =
          BLACKLISTED_RETAILERS.some((blacklisted) =>
            lowerSeller.includes(blacklisted),
          );
        if (isBlacklisted) return false;

        const isMarketplaceThirdParty =
          lowerSeller.includes(" - ");
        const isFirstParty = !isMarketplaceThirdParty;
        const title = (taskResultW2[0].title || "").toLowerCase();
        const isNotRefurbished = !EXCLUDED_TERMS.some((term) =>
          title.includes(term.toLowerCase()),
        );

        return isFirstParty && isNotRefurbished && item.base_price &&
          item.url;
      });

      if (validListings.length > 0) {
        validListings.sort((a, b) => {
          const aSeller = (a.seller_name || "").toLowerCase();
          const bSeller = (b.seller_name || "").toLowerCase();

          const aIsTrusted = TRUSTED_RETAILERS.some(
              (r) => aSeller.includes(r.toLowerCase()),
          );
          const bIsTrusted = TRUSTED_RETAILERS.some(
              (r) => bSeller.includes(r.toLowerCase()),
          );

          if (aIsTrusted && !bIsTrusted) return -1;
          if (!aIsTrusted && bIsTrusted) return 1;

          if (a.base_price !== b.base_price) {
            return a.base_price - b.base_price;
          }
        });

        console.log("items found from phase 2");
        const uniqueRetailersMap = new Map();
        for (const listing of items) {
          const sellerKey = listing.seller_name.toLowerCase();
          if (!uniqueRetailersMap.has(sellerKey)) {
            uniqueRetailersMap.set(sellerKey, listing);
          }
        }

        const topListings = Array.from(
            uniqueRetailersMap.values()).slice(0, 5);

        const orderedTopListings =
          topListings.sort((a, b) => a.base_price - b.base_price);

        return {
          topOffers: orderedTopListings,
          matchedProductId: extractedProductId,
        };
      }
    }

    return {
      topOffers: [],
      matchedProductId: null,
    };
  } catch (error) {
    console.error("DataForSEO Two-Step Price Check Failed:", error);
    return {
      topOffers: [],
      matchedProductId: null,
    };
  }
}


exports.processUserPrices = onTaskDispatched({
  retryConfig: {
    maxAttempts: 3,
    minBackoffSeconds: 60,
  },
  rateLimits: {
    maxDispatchesPerSecond: 2,
    maxConcurrentDispatches: 5,
  },
  timeoutSeconds: 300,
  memory: "512MiB",
}, async (event) => {
  const userId = event.data.userId;
  const db = admin.firestore();

  const userDoc = await db.collection("users").doc(userId).get();
  if (!userDoc.exists) return;

  const userData = userDoc.data();
  const userFcmToken = userData.fcmToken;
  const {locationCode, languageCode} =
    await resolveUserLocationAndLanguage({}, userId);

  const receiptsSnapshot = await
  db.collection(`users/${userId}/receipts`).get();
  const today = new Date().toISOString().split("T")[0];

  // 1. Gather all items across all receipts into a single flat tracking list
  const allTasks = [];
  receiptsSnapshot.docs.forEach((receiptDoc) => {
    const receiptData = receiptDoc.data();
    const items = receiptData.items || [];
    const merchantName = receiptData.merchantName;

    items.forEach((item, index) => {
      allTasks.push({
        receiptRef: receiptDoc.ref,
        receiptId: receiptDoc.id,
        itemsArray: items,
        itemIndex: index,
        item: item,
        merchantName: merchantName,
      });
    });
  });

  // Keep track of price drops found during this run
  const droppedItemsSummary = [];

  const now = Date.now();
  const isProUser = userData.subscriptionTier === "PRO";
  const isUserTempActive = userData.temporaryPriceTrackingUntil &&
                           userData.temporaryPriceTrackingUntil > now;

  // 2. Process items strictly one-by-one to respect rate limits and logs
  for (const task of allTasks) {
    const {
      receiptRef,
      itemsArray,
      itemIndex,
      item,
      merchantName,
    } = task;
    const returnDeadline = item.returnDeadlineDateString;
    const purchasePrice = item.unitPrice || item.totalPrice;
    const searchKeyword = item.title || item.itemName || item.brand;
    const returned = item.isReturned;
    const productId = item.productId;
    const blacklistedProductIds = item.blacklistedProductIds || [];

    const isItemTempActive = item.priceTrackingActive &&
                             item.priceTrackingUntil &&
                             item.priceTrackingUntil > now;

    const isEligibleForPriceTracking =
        isProUser || isUserTempActive || isItemTempActive;

    const isWithinReturnWindow =
      returnDeadline && today <= returnDeadline && !returned;

    if (isWithinReturnWindow && isEligibleForPriceTracking &&
            searchKeyword && purchasePrice) {
      const result = await
      fetchBestMarketPrice(
          searchKeyword, purchasePrice, merchantName,
          productId, blacklistedProductIds,
          locationCode, languageCode,
      );

      const topListings = result.topOffers;
      const extractedProductId = result.matchedProductId;

      // Strict 2.5-second buffer executed serially between every
      // single API call
      await new Promise((resolve) => setTimeout(resolve, 2500));

      console.log(`Retrieved ${topListings ? topListings.length : 0}
       listings for ${searchKeyword}`);

      const bestListing = topListings && topListings.length > 0 ?
        topListings[0] : null;

      if (bestListing && bestListing.base_price < purchasePrice) {
        const lastAlerted = item.lastAlertedPrice;
        const isFirstDrop = lastAlerted == null;
        const isLowerDrop = lastAlerted != null &&
          bestListing.base_price < lastAlerted;

        if (isFirstDrop || isLowerDrop) {
          // Re-fetch document before update to preserve stockImageUrl or
          // concurrent changes
          const freshDoc = await receiptRef.get();
          const freshData = freshDoc.exists ? freshDoc.data() : {};
          const freshItems = freshData.items || itemsArray;

          if (freshItems[itemIndex]) {
            freshItems[itemIndex].lowestMarketPrice = bestListing.base_price;
            freshItems[itemIndex].bestMerchantName = bestListing.seller_name;
            freshItems[itemIndex].bestMerchantUrl = bestListing.url;
            freshItems[itemIndex].marketListings =
              topListings.map((listing) => ({
                price: listing.base_price,
                seller: listing.seller_name,
                shopping_url: listing.url,
              }));
            freshItems[itemIndex].lastAlertedPrice = bestListing.base_price;
            freshItems[itemIndex].productId = extractedProductId;
            freshItems[itemIndex].stockImageUrl =
              freshItems[itemIndex].stockImageUrl ||
              itemsArray[itemIndex].stockImageUrl ||
              "";

            if (freshItems[itemIndex].priceTrackingUntil ||
                itemsArray[itemIndex].priceTrackingUntil) {
              freshItems[itemIndex].priceTrackingUntil =
                freshItems[itemIndex].priceTrackingUntil ||
                itemsArray[itemIndex].priceTrackingUntil;
            }

            if (freshItems[itemIndex].priceTrackingActive !== undefined ||
                itemsArray[itemIndex].priceTrackingActive !== undefined) {
              freshItems[itemIndex].priceTrackingActive =
                freshItems[itemIndex].priceTrackingActive !== undefined ?
                  freshItems[itemIndex].priceTrackingActive :
                  itemsArray[itemIndex].priceTrackingActive;
            }

            await receiptRef.update({
              items: freshItems,
              updatedAt: Date.now(),
            });
          }

          // Track this drop for the single summary notification later
          droppedItemsSummary.push({
            searchKeyword,
            price: bestListing.base_price,
            merchant: bestListing.seller_name,
          });
        }
      }
    }
  }

  // 3. Send a single consolidated FCM notification if any price drops occurred
  if (userFcmToken && droppedItemsSummary.length > 0) {
    let notificationBody = "";

    if (droppedItemsSummary.length === 1) {
      const drop = droppedItemsSummary[0];
      notificationBody =
      `Found ${drop.searchKeyword} for $${drop.price} at ${drop.merchant}!`;
    } else {
      notificationBody = `${droppedItemsSummary.length} of your ` +
        `tracked items have dropped in price! Tap to view savings.`;
    }

    const message = {
      data: {
        action: "price_drop_summary",
        totalDropped: String(droppedItemsSummary.length),
        droppedItemsJson: JSON.stringify(droppedItemsSummary),
        // Pass sample details so the service can build the text string
        title: "Price Drop Alert! 📉",
        body: notificationBody,
      },
      token: userFcmToken,
    };

    try {
      await admin.messaging().send(message);
      console.log(
          `Successfully sent consolidated FCM price drop alert for ${userId}`,
      );
    } catch (messagingError) {
      console.error("Error sending FCM notification:", messagingError);
    }
  }

  console.log(`Finished processing price checks for user ${userId}`);
});


exports.processUserWishlistPrices = onTaskDispatched({
  retryConfig: {
    maxAttempts: 3,
    minBackoffSeconds: 60,
  },
  rateLimits: {
    maxDispatchesPerSecond: 2,
    maxConcurrentDispatches: 5,
  },
  timeoutSeconds: 300,
  memory: "512MiB",
}, async (event) => {
  const userId = event.data.userId;
  const db = admin.firestore();

  const userDoc = await db.collection("users").doc(userId).get();
  if (!userDoc.exists) return;

  const {locationCode, languageCode} =
    await resolveUserLocationAndLanguage({}, userId);

  const wishlistSnapshot = await
  db.collection(`users/${userId}/wishlist`).get();
  if (wishlistSnapshot.empty) {
    console.log(`No wishlist items found for user ${userId}`);
    return;
  }

  console.log(`Processing wishlist items for user ${userId}`);

  // Process items serially to protect DataForSEO rate limits
  for (const itemDoc of wishlistSnapshot.docs) {
    const itemData = itemDoc.data();
    const itemName = itemData.itemName;
    const brand = itemData.brand;

    if (!itemName) continue;

    const searchQuery = brand ? `${brand} ${itemName}` : itemName;
    console.log(`Checking wishlist prices for item: "${searchQuery}"`);

    try {
      const result = await
      fetchWishlistLowestPrices(searchQuery,
          itemData.productId, itemData.blacklistedProductIds || [],
          locationCode, languageCode);

      const top5UniqueOffers = result.topOffers;
      const resolvedProductId = result.matchedProductId;

      if (top5UniqueOffers && top5UniqueOffers.length > 0) {
        await itemDoc.ref.update({
          topPrices: top5UniqueOffers,
          productId: resolvedProductId,
          pricesCheckedAt: admin.firestore.FieldValue.serverTimestamp(),
        });
        console.log(`Updated wishlist item ${itemDoc.id} with
            ${top5UniqueOffers.length} offers.`);
      } else {
        console.log(`No valid market listings found for
            wishlist item: ${searchQuery}`);
      }

      // 2.5-second buffer between each wishlist item fetch
      await new Promise((resolve) => setTimeout(resolve, 2500));
    } catch (itemError) {
      console.error(`Failed to check prices for
        wishlist item ${itemDoc.id}:`, itemError);
    }
  }

  console.log(`Finished processing wishlist price checks for user ${userId}`);
});

exports.parseReceiptWithGemini = onCall({
  cors: true,
  maxInstances: 10,
  timeoutSeconds: 60,
  memory: "512MiB",
}, async (request) => {
  if (!request.auth) {
    throw new HttpsError(
        "unauthenticated",
        "The function must be called while authenticated.",
    );
  }

  const data = request.data;
  const images = data.images;

  if (!images || !Array.isArray(images) || images.length === 0) {
    throw new HttpsError(
        "invalid-argument",
        "The function must be called with a non-empty array of base64 images.",
    );
  }

  try {
    const promptText = data.prompt || `
        Extract purchasable items from these receipt images into strict JSON
        format. Combine the information from all images, ensuring no duplicate
        items are added if they appear in multiple overlaps.

        RETURN POLICY EXTRACTION RULES:
        1. PRINTED RECEIPT ONLY: Extract the "return_days" or
        "return_policy_days" ONLY if a specific return window
        or "Return by" date is explicitly printed on the receipt.
        2. NO GUESSING: If there is no return policy or return window printed on
        the receipt, set "return_days" and "return_policy_days" to null.
        3. BARCODE EXTRACTION: Look for any barcodes on the receipt.
        Extract barcode value into "barcode_value" and format into
        "barcode_format".

        WARRANTY & PROTECTION PLAN RULES:
        1. EXPLICIT PLANS ONLY: Look for standalone purchased protection
        plans, care packs, or warranty line items
        (e.g., "AppleCare+", "Geek Squad Protection").
        2. If a line item is a protection plan:
        - Set "is_protection_plan": true
        - Extract duration in months into "warranty_months".
        - Set "warranty_type": "STORE_PLAN"
        - Set "plan_covers_item_name" to the associated item's exact name.

        CATEGORY & BRAND INSTRUCTIONS:
        1. BRAND EXTRACTION: Identify manufacturer or brand name. If unknown,
        set to null.
        2. CATEGORIES: Assign each item to: "Clothing", "Electronics",
        "Jewelry", "Accessories", "Home", "Groceries", "Other".

        JSON OUTPUT FORMAT:
        {
          "merchant": "Whole Foods Market",
          "purchase_date": "YYYY-MM-DD",
          "total_amount": 13.16,
          "return_policy_days": 30,
          "barcode_value": "092049182390",
          "barcode_format": "CODE_128",
          "payment_method": "VISA",
          "items": [
            {
              "name": "Sony WH-1000XM5 Headphones",
              "price": 299.99,
              "return_days": 14,
              "category": "Electronics",
              "brand": "Sony",
              "is_protection_plan": false,
              "plan_covers_item_name": null,
              "warranty_months": null,
              "warranty_type": null
            }
          ]
        }
        Respond ONLY with valid JSON.
    `;

    const imageParts = images.map((base64Str) => ({
      inlineData: {
        data: base64Str,
        mimeType: "image/jpeg",
      },
    }));

    const result = await model.generateContent([...imageParts, promptText]);
    const responseText = result.response.text();

    return {
      text: responseText,
    };
  } catch (error) {
    console.error("Gemini Cloud Function Error:", error);
    throw new HttpsError("internal", error.message ||
    "Failed to parse receipt with Gemini.");
  }
});

exports.findMerchantDomainWithGemini = onCall({
  cors: true,
  maxInstances: 10,
  timeoutSeconds: 30,
}, async (request) => {
  if (!request.auth) {
    throw new HttpsError(
        "unauthenticated", "Must be authenticated");
  }
  const {merchantName} = request.data;
  const promptText = `Identify the official website domain
  for the store, retailer, or merchant "${merchantName}". Return
  ONLY valid JSON: {"domain": "root domain or null"}`;
  const result = await model.generateContent(promptText);
  return {text: result.response.text()};
});

exports.findReturnPolicyWithGemini = onCall({
  cors: true,
  maxInstances: 10,
  timeoutSeconds: 30,
}, async (request) => {
  if (!request.auth) {
    throw new HttpsError(
        "unauthenticated", "Must be authenticated");
  }
  const {itemName, merchantName} = request.data;
  const promptText = `Identify the standard US return policy length and official
  website domain for ${itemName} purchased from ${merchantName}.
  Return ONLY valid JSON: {"return_days": Int, "confidence": "high"|"low",
  "notes": "...", "domain": "..."}`;
  const result = await model.generateContent(promptText);
  return {text: result.response.text()};
});

exports.findDetailedWarrantyInfoWithGemini = onCall({
  cors: true,
  maxInstances: 10,
  timeoutSeconds: 30,
}, async (request) => {
  if (!request.auth) {
    throw new HttpsError("unauthenticated",
        "Must be authenticated");
  }
  const {itemName, brandOrMerchant, category} = request.data;
  const promptText = `Search for official US manufacturer warranty for:
  Item "${itemName}", Brand/Merchant "${brandOrMerchant}",
  Category "${category}".
  CRITICAL REQUIREMENTS:
  1. ALWAYS return contact information, support URL in "claim_url", and support
    phone in "support_phone".
  2. Do not assign warranties to consumable household goods,
     groceries, cleaning supplies (e.g., dish soap, laundry detergent),
     or personal care items (e.g., toothpaste, mouthwash), or live
     goods such as plants, flowers, and greenery. For these items,
     set "warranty_months" to 0 and "warranty_type" to "None".
  3. Return ONLY valid JSON matching this exact schema (no markdown,
     no backticks, just raw JSON):
  {
    "warranty_months": 12,
    "warranty_type": "Manufacturer",
    "brand": "${brandOrMerchant}",
    "provider_name": "${brandOrMerchant}",
    "claim_url": "https://...",
    "support_phone": "1-800-...",
    "requirements": ["Original Receipt", "Serial Number"],
    "claim_steps": ["Step 1...", "Step 2..."],
    "covered_summary": "Hardware defects, manufacturing flaws, parts & labor.",
    "exclusions_summary": "Accidental damage, misuse, normal wear.",
    "confidence": "high"
  }`;
  const result = await model.generateContent(promptText);
  return {text: result.response.text()};
});

exports.searchProductsWithDataForSeo = onCall({
  cors: true,
  maxInstances: 10,
  timeoutSeconds: 90,
  memory: "512MiB",
}, async (request) => {
  if (!request.auth) {
    throw new HttpsError("unauthenticated", "Must be authenticated.");
  }
  const userId = request.auth.uid;
  const {query, merchant, brand} = request.data;
  const {locationCode, languageCode} =
    await resolveUserLocationAndLanguage(request.data, userId);

  const searchQuery = brand ? `${brand} ${query}` : query;
  console.log(`searchProductsWithDataForSeo query: "${searchQuery}", ` +
    `merchant: "${merchant}", location_code: ${locationCode}, ` +
    `language_code: ${languageCode}`);

  const auth = {
    username: "************",
    password: "***********",
  };

  try {
    const postResponse = await axios.post(
        "https://api.dataforseo.com/v3/merchant/google/products/task_post",
        [{
          keyword: searchQuery,
          location_code: locationCode,
          language_code: languageCode,
          depth: 80,
          priority: 2,
        }], {auth},
    );

    const taskId = postResponse.data.tasks[0].id;
    console.log(`DataForSEO products task created: ${taskId}`);

    let attempts = 0;
    const maxAttempts = 10;
    let delay = 3000;
    let taskCompleted = false;
    let taskResult = null;

    while (attempts < maxAttempts && !taskCompleted) {
      await new Promise((resolve) => setTimeout(resolve, delay));
      console.log(`Polling attempt ${attempts + 1} for task ID: ${taskId}`);

      const getResponse = await axios.get(
          `https://api.dataforseo.com/v3/merchant/google/products/task_get/advanced/${taskId}`,
          {auth},
      );

      const taskObj = getResponse.data && getResponse.data.tasks &&
        getResponse.data.tasks[0];
      if (taskObj && taskObj.status_code === 20000 &&
        taskObj.result && taskObj.result.length > 0) {
        taskCompleted = true;
        taskResult = taskObj.result;
        break;
      }

      attempts++;
      // Increase by 1.5x, cap max delay at 10 seconds
      delay = Math.min(delay * 1.5, 10000);
    }

    if (!taskCompleted || !taskResult) {
      console.log("DataForSEO products task timed out or returned no results.");
      return {text: JSON.stringify([])};
    }

    const items = taskResult[0].items || [];
    console.log(`DataForSEO returned ${items.length} items`);
    const allValidProducts = [];
    for (const item of items) {
      const productId = item.product_id || item.asin || item.item_id;
      if (!productId) continue;

      const imageUrl = (item && item.product_images &&
                        item.product_images[0]) ||
                       (item && item.images && item.images[0]) ||
                       (item && item.image_url);
      if (!imageUrl) continue;

      const rawSeller = item.seller || item.merchant || "";
      const lowerSeller = rawSeller.toLowerCase();
      const isBlacklisted = BLACKLISTED_RETAILERS.some((b) =>
        lowerSeller.includes(b.toLowerCase()));
      if (isBlacklisted) continue;

      allValidProducts.push({
        productId: productId,
        title: item.title || query,
        imageUrl: imageUrl,
        price: item.price || item.base_price || item.total_price || null,
        merchant: merchant || "Retailer",
        seller: rawSeller || merchant || "Retailer",
      });
    }

    let merchantProduct = null;
    const otherProducts = [];

    if (merchant) {
      for (const prod of allValidProducts) {
        if (!merchantProduct && matchesMerchant(prod.seller, merchant)) {
          console.log(`Found merchant product: ${prod.title}
            ${prod.productId}`);
          merchantProduct = prod;
        } else {
          otherProducts.push(prod);
        }
      }
    } else {
      otherProducts.push(...allValidProducts);
    }

    const validProducts = merchantProduct ?
        [merchantProduct, ...otherProducts].slice(0, 10) :
        otherProducts.slice(0, 10);

    console.log(`Found ${validProducts.length} valid products after filtering`);
    return {text: JSON.stringify(validProducts)};
  } catch (error) {
    console.error("searchProductsWithDataForSeo Failed:", error);
    throw new HttpsError("internal", error.message);
  }
});

exports.checkSingleProductPrice = onCall({
  cors: true,
  maxInstances: 10,
  timeoutSeconds: 90,
  memory: "512MiB",
}, async (request) => {
  if (!request.auth) {
    throw new HttpsError(
        "unauthenticated",
        "The function must be called while authenticated.",
    );
  }

  const userId = request.auth.uid;
  const {receiptId, itemId} = request.data;

  if (!receiptId || !itemId) {
    throw new HttpsError(
        "invalid-argument",
        "Both 'receiptId' and 'itemId' must be provided.",
    );
  }

  const db = admin.firestore();
  const receiptRef =
    db.collection("users").doc(userId).collection("receipts").doc(receiptId);
  const receiptDoc = await receiptRef.get();

  if (!receiptDoc.exists) {
    throw new HttpsError("not-found", "Receipt document not found.");
  }

  const receiptData = receiptDoc.data() || {};
  const items = receiptData.items || [];
  const itemIndex =
    items.findIndex((it) => it.id === itemId ||
        String(it.id) === String(itemId));

  if (itemIndex === -1) {
    throw new HttpsError("not-found", "Item not found in receipt.");
  }

  const item = items[itemIndex];
  const merchantName = receiptData.merchantName || "";
  const purchasePrice = item.unitPrice || item.totalPrice;
  const searchKeyword = item.title || item.itemName || item.brand;
  const productId = item.productId;
  const blacklistedProductIds = item.blacklistedProductIds || [];

  const {locationCode, languageCode} =
    await resolveUserLocationAndLanguage(request.data, userId);

  if (!searchKeyword || !purchasePrice) {
    return {text: JSON.stringify({success: false, message: "Missing search " +
        "keyword or purchase price."})};
  }

  console.log(`Executing checkSingleProductPrice for
    item '${searchKeyword}' (${itemId})`);

  try {
    const result = await fetchBestMarketPrice(
        searchKeyword,
        purchasePrice,
        merchantName,
        productId,
        blacklistedProductIds,
        locationCode,
        languageCode,
    );

    const topListings = result.topOffers || [];
    const extractedProductId = result.matchedProductId;

    if (topListings.length > 0) {
      // Re-fetch latest document right before updating to preserve concurrent
      // updates (such as stockImageUrl from fetchProductMetadataOnCreate)
      const freshDoc = await receiptRef.get();
      const freshData = freshDoc.exists ? freshDoc.data() : receiptData;
      const freshItems = freshData.items || items;
      const freshIdx = freshItems.findIndex((it) =>
        it.id === itemId || String(it.id) === String(itemId));

      const targetIdx = freshIdx !== -1 ? freshIdx : itemIndex;
      const bestListing = topListings[0];

      freshItems[targetIdx].lowestMarketPrice = bestListing.base_price;
      freshItems[targetIdx].bestMerchantName = bestListing.seller_name;
      freshItems[targetIdx].bestMerchantUrl = bestListing.url;
      freshItems[targetIdx].marketListings = topListings.map((listing) => ({
        price: listing.base_price,
        seller: listing.seller_name,
        shopping_url: listing.url,
      }));
      freshItems[targetIdx].productId = extractedProductId;

      if (bestListing.base_price < purchasePrice) {
        freshItems[targetIdx].lastAlertedPrice = bestListing.base_price;
      }

      // Preserve stockImageUrl, priceTrackingActive, and priceTrackingUntil
      // from fresh document or previous item
      freshItems[targetIdx].stockImageUrl =
        freshItems[targetIdx].stockImageUrl ||
        items[itemIndex].stockImageUrl ||
        "";

      if (freshItems[targetIdx].priceTrackingUntil ||
        items[itemIndex].priceTrackingUntil) {
        freshItems[targetIdx].priceTrackingUntil =
          freshItems[targetIdx].priceTrackingUntil ||
          items[itemIndex].priceTrackingUntil;
      }

      if (freshItems[targetIdx].priceTrackingActive !== undefined ||
        items[itemIndex].priceTrackingActive !== undefined) {
        freshItems[targetIdx].priceTrackingActive =
          freshItems[targetIdx].priceTrackingActive !== undefined ?
            freshItems[targetIdx].priceTrackingActive :
            items[itemIndex].priceTrackingActive;
      }

      await receiptRef.update({
        items: freshItems,
        updatedAt: Date.now(),
      });

      console.log(`checkSingleProductPrice updated receipt ${receiptId} item ` +
        `${itemId} with ${topListings.length} listings. ` +
        `Preserved stockImageUrl: "${freshItems[targetIdx].stockImageUrl}"`);
    }

    return {
      text: JSON.stringify({
        success: true,
        item: items[itemIndex],
        topListings: topListings,
      }),
    };
  } catch (error) {
    console.error("checkSingleProductPrice Failed:", error);
    throw new HttpsError("internal", error.message);
  }
});
