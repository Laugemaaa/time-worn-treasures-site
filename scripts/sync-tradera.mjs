import fs from "node:fs/promises";
import path from "node:path";

await loadLocalEnvFile();

const APP_ID = process.env.TRADERA_APP_ID;
const APP_KEY = process.env.TRADERA_APP_KEY;
const SELLER_ID = process.env.TRADERA_SELLER_ID || "6841860";
const SELLER_ALIAS = process.env.TRADERA_SELLER_ALIAS || "grandpasheritage";
const SITE_URL = (process.env.SITE_URL || "https://grandpasheritage.com").replace(/\/+$/, "");

const now = new Date();
let products;
if (APP_ID && APP_KEY) {
  try { products = await fetchProductsFromApi(now); }
  catch (error) { console.warn('Tradera REST product sync failed: ' + error.message); }
} else {
  console.warn('TRADERA_APP_ID / TRADERA_APP_KEY are missing; using the public profile fallback.');
}
if (!products) {
  try { products = await scrapeProductsFromSellerProfile(now); }
  catch (error) {
    console.warn('Tradera profile product sync failed: ' + error.message);
    // Keep the last known listing when Tradera blocks the scheduled runner.
    // Expired listings remain hidden by the frontend.
    products = JSON.parse(await fs.readFile(path.join(process.cwd(), 'public', 'tradera-products.json'), 'utf8'));
    if (!Array.isArray(products)) throw new Error('No valid previous product feed');
    console.warn('Preserving previous product feed after a network failure.');
  }
}

const outputPath = path.join(process.cwd(), "public", "tradera-products.json");
await fs.writeFile(outputPath, JSON.stringify(products, null, 2), "utf8");

console.log(`Wrote ${products.length} Tradera products to public/tradera-products.json`);

let feedback = [];
try {
  feedback = await fetchFeedbackFromProfile();
} catch (error) {
  console.warn(`Tradera feedback sync failed: ${error.message}`);
}
const feedbackOutputPath = path.join(process.cwd(), "public", "tradera-feedback.json");
if (feedback.length > 0) await fs.writeFile(feedbackOutputPath, JSON.stringify(feedback, null, 2), "utf8");

console.log(`Wrote ${feedback.length} Tradera feedback items to public/tradera-feedback.json`);

const sitemapOutputPath = path.join(process.cwd(), "public", "sitemap.xml");
await fs.writeFile(sitemapOutputPath, buildSitemap(products), "utf8");

console.log(`Wrote sitemap with ${products.length + 1} URLs to public/sitemap.xml`);

process.exit(0);

async function fetchProductsFromApi(referenceDate) {
  const endpoint = new URL('https://api.tradera.com/v4/items/seller/' + SELLER_ID);
  endpoint.search = new URLSearchParams({filterActive: '1', filterItemType: '0'}).toString();
  const response = await fetch(endpoint, { headers: {
    Accept: 'application/json', 'X-App-Id': APP_ID, 'X-App-Key': APP_KEY,
    'User-Agent': 'grandpas-heritage-site-sync/1.0',
  }, signal: AbortSignal.timeout(30000) });
  if (!response.ok) throw new Error('HTTP ' + response.status);
  const items = await response.json();
  if (!Array.isArray(items)) throw new Error('Unexpected Tradera REST response');
  const products = [];
  for (const item of items) {
    if (!mapRestItem(item, referenceDate)) continue;
    let detailed = item;
    try {
      const detailResponse = await fetch('https://api.tradera.com/v4/items/' + item.id, {
        headers: { Accept: 'application/json', 'X-App-Id': APP_ID, 'X-App-Key': APP_KEY },
        signal: AbortSignal.timeout(20000),
      });
      if (!detailResponse.ok) throw new Error('HTTP ' + detailResponse.status);
      const detail = await detailResponse.json();
      if (String(detail.id) !== String(item.id)) throw new Error('Mismatched item detail');
      detailed = { ...item, ...detail };
    } catch (error) { console.warn('Tradera item detail failed for ' + item.id + ': ' + error.message); }
    const product = mapRestItem(detailed, referenceDate);
    if (!product) continue;
    // The seller list deliberately omits longDescription; keep a known
    // description for this same item if the detail endpoint is unavailable.
    if (!product.fullDescription) {
      try {
        const previous = JSON.parse(await fs.readFile(path.join(process.cwd(), 'public', 'tradera-products.json'), 'utf8'));
        const saved = previous.find(p => String(p.id) === product.id);
        if (saved?.fullDescription) {
          product.fullDescription = saved.fullDescription;
          product.shortDescription = saved.shortDescription;
        }
      } catch { /* No previous description is available. */ }
    }
    try {
      const page = await fetch(product.traderaUrl, {signal: AbortSignal.timeout(20000), headers: {Accept: 'text/html'}});
      if (!page.ok) throw new Error('HTTP ' + page.status);
      Object.assign(product, extractListingVideo(await page.text()));
    } catch {
      try {
        const previous = JSON.parse(await fs.readFile(path.join(process.cwd(), 'public', 'tradera-products.json'), 'utf8'));
        const saved = previous.find(p => String(p.id) === product.id);
        if (saved?.videoUrl) Object.assign(product, {videoUrl: saved.videoUrl, videoPosterUrl: saved.videoPosterUrl});
      } catch { /* No previously discovered video. */ }
    }
    if (product.videoPosterUrl) product.images = product.images.filter(url => normalizeImageUrl(url) !== product.videoPosterUrl);
    products.push(product);
  }
  return products;
}

function mapRestItem(item, referenceDate) {
  if (!item.id || !item.shortDescription || !item.itemLink || !item.endDate) return null;
  if (item.status?.ended || new Date(item.endDate).getTime() <= referenceDate.getTime()) return null;
  const listingType = classifyListingType(item.itemType);
  if (!listingType) return null;
  const images = dedupeByImageIdentity([...(item.detailedImageLinks || []).map(x => x.url), ...(item.imageLinks || []), item.thumbnailLink].filter(Boolean).map(normalizeImageUrl));
  const description = cleanDescription(item.longDescription || '');
  return {
    id: String(item.id), title: item.shortDescription,
    slug: slugify(item.shortDescription) + '-' + item.id,
    imageUrl: images[0] || 'https://placehold.co/600x600/d7c7ad/2f2117?text=Watch', images,
    listingType, fixedPrice: listingType === 'fixed-price' ? item.buyItNowPrice ?? item.openingBid : undefined,
    currentBidPrice: listingType === 'auction' && item.totalBids > 0 ? item.maxBid ?? item.openingBid : undefined,
    startingBidPrice: item.openingBid, numberOfBids: item.totalBids, currency: 'SEK',
    shortDescription: buildShortDescription(description), fullDescription: description || undefined,
    auctionEndDate: item.endDate, timeRemaining: toDuration(referenceDate, item.endDate), traderaUrl: item.itemLink,
  };
}

async function enrichProductsFromItemPages(products, referenceDate) {
  const enrichedProducts = [];

  for (const product of products) {
    try {
      const scrapedProduct = await scrapeItemPage(product.traderaUrl, referenceDate);
      enrichedProducts.push(scrapedProduct ? { ...product, ...scrapedProduct } : product);
    } catch (error) {
      console.warn(`Tradera item enrichment failed for ${product.traderaUrl}: ${error.message}`);
      enrichedProducts.push(product);
    }
  }

  return enrichedProducts.sort((a, b) => new Date(a.auctionEndDate).getTime() - new Date(b.auctionEndDate).getTime());
}

async function scrapeProductsFromSellerProfile(referenceDate) {
  const sellerProfileUrl = `https://www.tradera.com/da/profile/items/${SELLER_ID}/${SELLER_ALIAS}`;
  const response = await fetch(sellerProfileUrl, {
    signal: AbortSignal.timeout(20000),
    headers: {
      Accept: "text/html,application/xhtml+xml",
      "User-Agent": "grandpas-heritage-site-sync/1.0",
    },
  });

  if (!response.ok) {
    throw new Error(`Seller profile request failed with ${response.status}`);
  }

  const html = await response.text();
  const itemUrls = [...new Set(
    [...html.matchAll(/https:\/\/www\.tradera\.com\/da\/item\/\d+\/\d+\/[a-z0-9-]+|\/da\/item\/\d+\/\d+\/[a-z0-9-]+/gi)]
      .map((match) => match[0].startsWith("http") ? match[0] : `https://www.tradera.com${match[0]}`)
  )];

  const scrapedProducts = [];
  for (const itemUrl of itemUrls) {
    const product = await scrapeItemPage(itemUrl, referenceDate);
    if (product) {
      scrapedProducts.push(product);
    }
  }

  return scrapedProducts.sort((a, b) => new Date(a.auctionEndDate).getTime() - new Date(b.auctionEndDate).getTime());
}

async function fetchFeedbackFromProfile() {
  const feedbackPageUrl = `https://www.tradera.com/da/profile/feedback/${SELLER_ID}/${SELLER_ALIAS}`;
  const pageResponse = await fetch(feedbackPageUrl, {
    signal: AbortSignal.timeout(20000),
    headers: {
      Accept: "text/html,application/xhtml+xml",
      "User-Agent": "grandpas-heritage-site-sync/1.0",
    },
  });

  if (!pageResponse.ok) {
    console.warn(`Tradera feedback page request failed with ${pageResponse.status} ${pageResponse.statusText}`);
    return [];
  }

  const cookieHeader = getCookieHeader(pageResponse);
  if (!cookieHeader) {
    console.warn("Tradera feedback page did not provide an auth cookie.");
    return [];
  }

  const feedbackApiUrl = new URL(`https://www.tradera.com/api/webclient/profiles/${SELLER_ID}/feedback`);
  feedbackApiUrl.search = new URLSearchParams({
    memberId: SELLER_ID,
    role: "seller",
    rating: "positive",
  }).toString();

  const response = await fetch(feedbackApiUrl, {
    signal: AbortSignal.timeout(20000),
    headers: {
      Accept: "application/json",
      Cookie: cookieHeader,
      Referer: feedbackPageUrl,
      "User-Agent": "grandpas-heritage-site-sync/1.0",
    },
  });

  if (!response.ok) {
    console.warn(`Tradera feedback API request failed with ${response.status} ${response.statusText}`);
    return [];
  }

  const payload = await response.json();
  const items = Array.isArray(payload.feedbackItems) ? payload.feedbackItems : [];

  return items
    .map(mapFeedbackItem)
    .filter(Boolean)
    .sort((a, b) => new Date(b.createdDateTime).getTime() - new Date(a.createdDateTime).getTime());
}

function getCookieHeader(response) {
  const setCookies =
    typeof response.headers.getSetCookie === "function"
      ? response.headers.getSetCookie()
      : [response.headers.get("set-cookie")].filter(Boolean);

  return setCookies
    .map((cookie) => cookie.split(";")[0])
    .filter(Boolean)
    .join("; ");
}

function mapFeedbackItem(value) {
  if (!value || typeof value !== "object") {
    return null;
  }

  const item = value;
  const quote = normalizeWhitespace(String(item.text || "")).trim();
  const createdDateTime = String(item.createdDateTime || "");

  if (!createdDateTime) {
    return null;
  }

  return {
    id: String(item.gradeId || `${item.feedbackMemberAlias || "tradera"}-${createdDateTime}`),
    quote,
    name: String(item.feedbackMemberAlias || "Tradera-køber"),
    descriptor: buildFeedbackDescriptor(item),
    rating: String(item.rating || "Positive"),
    createdDateTime,
    traderaUrl: item.canonicalUrl ? `https://www.tradera.com${item.canonicalUrl}` : feedbackProfileUrl(),
  };
}

function buildFeedbackDescriptor(item) {
  const date = String(item.createdString || item.createdDateTime || "").trim();
  const itemDescription = normalizeWhitespace(String(item.itemDescription || "")).trim();

  if (itemDescription && date) {
    return `Tradera-køber · ${date} · ${itemDescription}`;
  }

  if (date) {
    return `Tradera-køber · ${date}`;
  }

  return "Tradera-køber";
}

function feedbackProfileUrl() {
  return `https://www.tradera.com/da/profile/feedback/${SELLER_ID}/${SELLER_ALIAS}`;
}

function buildSitemap(items) {
  const urls = [
    {
      loc: `${SITE_URL}/`,
      changefreq: "daily",
      priority: "1.0",
    },
    { loc: `${SITE_URL}/buy-now`, changefreq: "daily", priority: "0.9" },
    ...items
      .filter((item) => item?.slug)
      .map((item) => ({
        loc: `${SITE_URL}/watch/${item.slug}`,
        lastmod: item.auctionEndDate ? new Date(item.auctionEndDate).toISOString().slice(0, 10) : undefined,
        changefreq: "daily",
        priority: "0.8",
      })),
  ];

  return `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urls.map(formatSitemapUrl).join("\n")}
</urlset>
`;
}

function formatSitemapUrl(url) {
  return `  <url>
    <loc>${escapeXml(url.loc)}</loc>${url.lastmod ? `\n    <lastmod>${url.lastmod}</lastmod>` : ""}
    <changefreq>${url.changefreq}</changefreq>
    <priority>${url.priority}</priority>
  </url>`;
}

function escapeXml(value) {
  return String(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

async function scrapeItemPage(itemUrl, referenceDate) {
  const response = await fetch(itemUrl, {
    signal: AbortSignal.timeout(20000),
    headers: {
      Accept: "text/html,application/xhtml+xml",
      "User-Agent": "grandpas-heritage-site-sync/1.0",
    },
  });

  if (!response.ok) {
    console.warn(`Item page request failed for ${itemUrl} with ${response.status}`);
    return null;
  }

  const html = await response.text();
  const text = toTextContent(html);

  const title = matchText(text, /#?\s*([^\n]+?)\n\s*Slutter\s+\d{1,2}\s+\w+\s+\d{2}:\d{2}/i)
    || matchMeta(html, "og:title")
    || matchTag(html, "h1");
  const embeddedAuctionEndDate = matchEmbeddedAuctionEndDate(html);
  const endLabel = matchText(
    text,
    /Slutter\s+([\s\S]*?\d{1,2}\s+[A-Za-zÆØÅæøå]{3,}\.?\s+\d{2}:\d{2})/i
  );
  const leadingBidPriceText = matchText(
    text,
    /(?:Førende bud|Ledande bud|Leading bid|Højeste bud|Högsta bud)[\s\S]*?([\d.\u00a0 ]+\s*(?:DKK|SEK|NOK))/i
  );
  const priceText = leadingBidPriceText || matchText(text, /Udbudspris\s+([\d.\u00a0 ]+)\s*(DKK|SEK|NOK)/i);
  const legacyEmbeddedBidCount = matchEmbeddedNumber(html, "bidCount");
  const visibleBidCount = Number((matchText(text, /(\d+)\s+bud/i) || "").replace(/[^\d]/g, ""));
  const bidCount = legacyEmbeddedBidCount || visibleBidCount || (leadingBidPriceText ? 1 : 0);
  const startPriceText = matchText(text, /(?:Startpris|Udbudspris)\s+([\d.\u00a0 ]+)\s*(DKK|SEK|NOK)/i);
  const description = cleanDescription(
    matchText(text, /Beskrivelse\s+([\s\S]*?)\s+Varenr\./i)
    || ""
  );
  const itemNumber = matchText(text, /Varenr\.\s*([\d\u00a0 ]+)/i)?.replace(/[^\d]/g, "");
  const embeddedItemData = matchEmbeddedItemData(html, itemNumber || itemUrl.match(/\/(\d+)\/[a-z0-9-]+$/i)?.[1]);
  const viewText = matchText(text, /Visninger\s+(\d+(?:[., \u00a0\u202f]\d{3})*)(?!\d)/i);
  const views = viewText === "" ? undefined : Number(viewText.replace(/[^\d]/g, ""));
  const published = matchText(text, /Publiceret\s+([^\n]+)/i);
  const video = extractListingVideo(html);
  const imageUrls = extractImageUrls(html).filter(url => url !== video.videoPosterUrl);
  const imageUrl = imageUrls[0]
    || matchMeta(html, "og:image")
    || matchMeta(html, "twitter:image")
    || "https://placehold.co/600x600/d7c7ad/2f2117?text=Grandpa%27s+Heritage";

  if (!title || (!endLabel && embeddedItemData?.listingType !== "fixed-price") || embeddedItemData?.active === false) {
    return null;
  }

  const parsedPrice = parseMoney(priceText);
  const parsedStartingPrice = parseMoney(startPriceText);
  const auctionEndDate = embeddedAuctionEndDate || parseTraderaDate(endLabel, referenceDate);
  const embeddedPrice = embeddedItemData?.price;
  const embeddedStartingPrice = embeddedItemData?.openingBid;
  const embeddedBidCount = embeddedItemData?.totalBids;
  const hasActiveBids = embeddedBidCount != null ? embeddedBidCount > 0 : embeddedPrice != null;

  return {
    id: itemNumber || itemUrl.match(/\/(\d+)\/[a-z0-9-]+$/i)?.[1] || slugify(title),
    title: normalizeWhitespace(title),
    slug: `${slugify(title)}-${itemNumber || "tradera"}`,
    imageUrl,
    images: imageUrls.length > 0 ? imageUrls : [imageUrl],
    ...video,
    shortDescription: buildShortDescription(description),
    fullDescription: description || undefined,
    listingType: embeddedItemData?.listingType,
    fixedPrice: embeddedItemData?.listingType === "fixed-price" ? embeddedItemData.fixedPrice : undefined,
    currentBidPrice: hasActiveBids ? embeddedPrice : undefined,
    startingBidPrice: embeddedStartingPrice ?? parsedStartingPrice.amount,
    currency: embeddedItemData?.currency || parsedPrice.currency,
    numberOfBids: embeddedBidCount,
    numberOfViewers: views,
    timeRemaining: auctionEndDate ? toDuration(referenceDate, auctionEndDate) : undefined,
    auctionEndDate: auctionEndDate || published || undefined,
    traderaUrl: itemUrl,
  };
}

async function loadLocalEnvFile() {
  const envPath = path.join(process.cwd(), ".env.local");
  try {
    const raw = await fs.readFile(envPath, "utf8");
    for (const line of raw.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith("#")) continue;

      const separatorIndex = trimmed.indexOf("=");
      if (separatorIndex <= 0) continue;

      const key = trimmed.slice(0, separatorIndex).trim();
      let value = trimmed.slice(separatorIndex + 1).trim();

      if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
        value = value.slice(1, -1);
      }

      if (!(key in process.env)) {
        process.env[key] = value;
      }
    }
  } catch (error) {
    if (error && typeof error === "object" && "code" in error && error.code === "ENOENT") {
      return;
    }

    throw error;
  }
}

function toTextContent(html) {
  return decodeXml(
    html
      .replace(/<script[\s\S]*?<\/script>/gi, " ")
      .replace(/<style[\s\S]*?<\/style>/gi, " ")
      .replace(/<[^>]+>/g, "\n")
  )
    .replace(/\r/g, "")
    .replace(/\u00a0/g, " ")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n[ \t]+/g, "\n")
    .replace(/\n{2,}/g, "\n")
    .trim();
}

function matchMeta(html, property) {
  const escaped = property.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const patterns = [
    new RegExp(`<meta[^>]+property=["']${escaped}["'][^>]+content=["']([^"']+)["']`, "i"),
    new RegExp(`<meta[^>]+content=["']([^"']+)["'][^>]+property=["']${escaped}["']`, "i"),
    new RegExp(`<meta[^>]+name=["']${escaped}["'][^>]+content=["']([^"']+)["']`, "i"),
  ];

  for (const pattern of patterns) {
    const match = html.match(pattern);
    if (match) return decodeXml(match[1]).trim();
  }

  return "";
}

function extractImageUrls(html) {
  const carouselMatches = [
    ...html.matchAll(/<img[^>]+src=["']([^"']+)["'][^>]+alt=["'](?:thumbnail|galleryimage[^"']*)["'][^>]*>/gi),
    ...html.matchAll(/<img[^>]+alt=["'](?:thumbnail|galleryimage[^"']*)["'][^>]+src=["']([^"']+)["'][^>]*>/gi),
    ...html.matchAll(/<img[^>]+class=["'][^"']*view-item-carousel[^"']*["'][^>]+src=["']([^"']+)["'][^>]*>/gi),
    ...html.matchAll(/<img[^>]+src=["']([^"']+)["'][^>]+class=["'][^"']*view-item-carousel[^"']*["'][^>]*>/gi),
  ]
    .map((match) => decodeXml(match[1]))
    .map(normalizeImageUrl)
    .filter(Boolean);

  const prioritized = [...new Set(carouselMatches)].filter((url) => {
    const lower = url.toLowerCase();
    return lower.includes("img.tradera.net");
  });

  if (prioritized.length > 0) {
    return dedupeByImageIdentity(prioritized);
  }

  const fallback = [
    matchMeta(html, "og:image:secure_url"),
    matchMeta(html, "og:image"),
    matchMeta(html, "twitter:image"),
  ]
    .map(normalizeImageUrl)
    .filter(Boolean);

  return dedupeByImageIdentity(fallback);
}

function normalizeImageUrl(url) {
  return url
    .replace(/\\u002F/g, "/")
    .replace(/\\\//g, "/")
    .replace(/&amp;/g, "&")
    .trim()
    .replace(/^(https?:\/\/img\.tradera\.net)\/(?:images|preview|thumbs|minithumb|large-fit|medium-fit|large|medium)\//i, '$1/large-fit/');
}

function dedupeByImageIdentity(urls) {
  const byIdentity = new Map();

  for (const url of urls) {
    const identity = url
      .replace(/https?:\/\/img\.tradera\.net\//i, "")
      .replace(/^(?:large-fit|medium-fit|large|medium|images|preview|thumbs|minithumb)\//i, "")
      .split("?")[0]
      .toLowerCase();

    if (!byIdentity.has(identity)) {
      byIdentity.set(identity, url);
    }
  }

  return [...byIdentity.values()];
}

function matchTag(html, tag) {
  const match = html.match(new RegExp(`<${tag}\\b[^>]*>([\\s\\S]*?)<\\/${tag}>`, "i"));
  return match ? cleanDescription(match[1]) : "";
}

function matchText(text, pattern) {
  const match = text.match(pattern);
  return match ? normalizeWhitespace(match[1]) : "";
}

function parseMoney(raw) {
  if (!raw) {
    return { amount: undefined, currency: undefined };
  }

  const match = raw.match(/([\d.\u00a0 ]+)\s*(DKK|SEK|NOK)/i);
  if (!match) {
    return { amount: undefined, currency: undefined };
  }

  return {
    amount: Number(match[1].replace(/[^\d]/g, "")) || undefined,
    currency: match[2].toUpperCase(),
  };
}

function matchEmbeddedAuctionEndDate(html) {
  const match = html.match(/\\?"(?:endDate|endTime|endsAt|auctionEndDate|EndDate)\\?"\s*:\s*\\?"([^"\\]+)\\?"/i);
  if (!match) return undefined;

  const timestamp = new Date(match[1]).getTime();
  return Number.isFinite(timestamp) ? new Date(timestamp).toISOString() : undefined;
}

function matchEmbeddedNumber(html, property) {
  const escaped = property.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const match = html.match(new RegExp(`\\\\?"${escaped}\\\\?"\\s*:\\s*(\\d+)`, "i"));
  return match ? Number(match[1]) : 0;
}

function matchEmbeddedItemData(html, itemId) {
  if (!itemId) return undefined;
  // Decode Flight text once, then parse bounded JSON objects rather than
  // scanning into recommendations belonging to other auctions.
  const text = html.replace(/\\"/g, '"');
  function readObject(start) {
    let depth = 0, quoted = false, escaped = false;
    for (let i = start; i < text.length; i++) {
      const char = text[i];
      if (quoted) {
        if (escaped) escaped = false;
        else if (char === "\\") escaped = true;
        else if (char === '"') quoted = false;
      } else if (char === '"') quoted = true;
      else if (char === "{") depth++;
      else if (char === "}" && --depth === 0) {
        try { return { value: JSON.parse(text.slice(start, i + 1)), end: i + 1 }; }
        catch { return undefined; }
      }
    }
  }
  for (const match of text.matchAll(/"itemDetails"\s*:\s*\{/g)) {
    const details = readObject(match.index + match[0].length - 1);
    if (!details || String(details.value.itemId) !== String(itemId)) continue;
    const following = text.slice(details.end);
    const bidMatch = following.match(/^\s*,\s*"bidInfo"\s*:\s*\{/);
    const bids = bidMatch ? readObject(details.end + bidMatch[0].length - 1)?.value : undefined;
    const item = details.value;
    return {
      listingType: classifyListingType(item.itemType),
      fixedPrice: item.fixedPrice,
      active: item.isActive !== false && item.hasEnded !== true && item.forciblyClosed !== true,
      price: bids?.leadingBidAmount ?? item.leadingBid,
      openingBid: item.openingBid,
      totalBids: bids?.bidCount,
      currency: item.currency || "SEK",
    };
  }
  return undefined;
}
function matchEmbeddedString(html, property) {
  const escaped = property.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const match = html.match(new RegExp(`\\\\?"${escaped}\\\\?"\\s*:\\s*\\\\?"([^"\\\\]+)\\\\?"`, "i"));
  return match ? decodeXml(match[1]).trim() : "";
}

function parseTraderaDate(label, referenceDate) {
  const match = label.match(/(\d{1,2})\s+([A-Za-zÆØÅæøå]{3,})\.?\s+(\d{2}:\d{2})/i);
  if (!match) return undefined;

  const monthMap = {
    jan: 0, feb: 1, mar: 2, apr: 3, maj: 4, may: 4, jun: 5,
    jul: 6, aug: 7, sep: 8, okt: 9, oct: 9, nov: 10, dec: 11, des: 11,
  };

  const day = Number(match[1]);
  const monthKey = match[2].slice(0, 3).toLowerCase();
  const month = monthMap[monthKey];
  if (month == null) return undefined;

  const [hours, minutes] = match[3].split(":").map(Number);
  let year = referenceDate.getFullYear();
  const candidate = new Date(Date.UTC(year, month, day, hours - 2, minutes));
  if (candidate.getTime() < referenceDate.getTime() - 30 * 24 * 60 * 60 * 1000) {
    year += 1;
  }

  const date = new Date(year, month, day, hours, minutes, 0);
  return date.toISOString();
}

function classifyListingType(type) {
  if ([3, 4, "3", "4", "PureBuyItNow", "Shop", "ShopItem", "FixedPrice"].includes(type)) return "fixed-price";
  if ([1, "1", "Auction", "AuctionBin"].includes(type)) return "auction";
  return undefined;
}

function mapItem(itemXml, referenceDate) {
  const id = readTag(itemXml, "Id");
  const title = normalizeWhitespace(readTag(itemXml, "ShortDescription"));
  const itemLink = readTag(itemXml, "ItemLink");
  const endDate = readTag(itemXml, "EndDate");

  if (!id || !title || !itemLink || !endDate) {
    return null;
  }

  const longDescription = cleanDescription(readTag(itemXml, "LongDescription"));
  const imageLinks = [
    ...readDetailedImageUrls(itemXml),
    ...readLegacyImageUrls(itemXml),
    readTag(itemXml, "ThumbnailLink"),
  ].filter(Boolean);

  const uniqueImages = [...new Set(imageLinks)];
  const maxBid = toNumber(readTag(itemXml, "MaxBid"));
  const openingBid = toNumber(readTag(itemXml, "OpeningBid"));
  const buyItNowPrice = toNumber(readTag(itemXml, "BuyItNowPrice"));
  const totalBids = toNumber(readTag(itemXml, "TotalBids"));
  const currentBidPrice = totalBids > 0 ? (maxBid || openingBid || buyItNowPrice || undefined) : undefined;

  return {
    id,
    title,
    slug: `${slugify(title)}-${id}`,
    imageUrl: uniqueImages[0] || "https://placehold.co/600x600/d7c7ad/2f2117?text=Grandpa%27s+Heritage",
    images: uniqueImages.length > 0 ? uniqueImages : undefined,
    shortDescription: buildShortDescription(longDescription),
    fullDescription: longDescription || undefined,
    listingType: classifyListingType(readTag(itemXml, "ItemType")),
    fixedPrice: classifyListingType(readTag(itemXml, "ItemType")) === "fixed-price" ? buyItNowPrice : undefined,
    currentBidPrice,
    startingBidPrice: openingBid || buyItNowPrice || currentBidPrice,
    currency: "SEK",
    numberOfBids: totalBids,
    timeRemaining: toDuration(referenceDate, endDate),
    auctionEndDate: endDate,
    traderaUrl: itemLink,
  };
}

function readTag(xml, tag) {
  const match = xml.match(new RegExp(`<(?:(?:\\w+):)?${tag}\\b[^>]*>([\\s\\S]*?)<\\/(?:(?:\\w+):)?${tag}>`));
  return match ? decodeXml(match[1]).trim() : "";
}

function readDetailedImageUrls(xml) {
  return findBlocks(xml, "DetailedImageLinks")
    .map((block) => readTag(block, "Url"))
    .filter(Boolean);
}

function readLegacyImageUrls(xml) {
  const sections = findBlocks(xml, "ImageLinks");
  if (sections.length === 0) return [];

  return sections.flatMap((section) =>
    findBlocks(section, "string")
      .map((value) => decodeXml(value).trim())
      .filter(Boolean)
  );
}

function findBlocks(xml, tag) {
  const pattern = new RegExp(
    `<(?:(?:\\w+):)?${tag}\\b[^>]*>([\\s\\S]*?)<\\/(?:(?:\\w+):)?${tag}>`,
    "g"
  );

  return [...xml.matchAll(pattern)]
    .map((match) => match[1])
    .filter(Boolean);
}

function buildShortDescription(description) {
  if (!description) return undefined;
  const firstParagraph = description.split("\n\n")[0]?.trim() || "";
  if (!firstParagraph) return undefined;
  return firstParagraph.length <= 170 ? firstParagraph : `${firstParagraph.slice(0, 167).trimEnd()}...`;
}

function cleanDescription(value) {
  if (!value) return "";
  return normalizeWhitespace(
    decodeXml(value)
      .replace(/<\s*br\s*\/?>/gi, "\n")
      .replace(/<\/p>/gi, "\n\n")
      .replace(/<[^>]+>/g, " ")
  )
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function normalizeWhitespace(value) {
  return value
    .replace(/\r/g, "")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n[ \t]+/g, "\n")
    .replace(/[ \t]{2,}/g, " ");
}

function decodeXml(value) {
  return value
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, "&")
    .replace(/&nbsp;/g, " ")
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec) => String.fromCodePoint(parseInt(dec, 10)));
}

function toNumber(value) {
  if (!value) return 0;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

function toDuration(fromDate, endDateString) {
  const endDate = new Date(endDateString);
  const diff = endDate.getTime() - fromDate.getTime();
  if (!Number.isFinite(diff) || diff <= 0) return undefined;

  const totalMinutes = Math.floor(diff / 60000);
  const days = Math.floor(totalMinutes / (24 * 60));
  const hours = Math.floor((totalMinutes % (24 * 60)) / 60);
  const minutes = totalMinutes % 60;

  let duration = "P";
  if (days > 0) duration += `${days}D`;
  if (hours > 0 || minutes > 0) {
    duration += "T";
    if (hours > 0) duration += `${hours}H`;
    if (minutes > 0) duration += `${minutes}M`;
  }

  return duration === "P" ? "PT0M" : duration;
}

function slugify(value) {
  return value
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .replace(/-{2,}/g, "-");
}

function extractListingVideo(html) {
  // Read only video elements from the listing, never arbitrary ad scripts.
  for (const match of html.matchAll(/<video\b([^>]*)>([\s\S]*?)<\/video>/gi)) {
    const source = (match[1] + ' ' + match[2]).match(/\bsrc=["'](https:\/\/static\.tradera\.net\/item\/videos\/[^"']+\.mp4(?:\?[^"']*)?)["']/i)?.[1];
    if (!source) continue;
    const poster = match[1].match(/\bposter=["']([^"']+)["']/i)?.[1];
    return {videoUrl: decodeXml(source), videoPosterUrl: poster ? normalizeImageUrl(decodeXml(poster)) : undefined};
  }
  return {};
}
