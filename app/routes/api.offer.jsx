import { json } from "@remix-run/node";
import crypto from "crypto";
import prisma from "../db.server";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization",
};

const normalizeShop = (value) =>
  String(value || "")
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, "")
    .replace(/\/.*$/, "");

const toNumericId = (value) => {
  if (value === null || value === undefined) return "";
  return String(value).replace(/\D/g, "");
};

const getPurchasedProductIds = (lineItems) => {
  if (!Array.isArray(lineItems)) return new Set();
  const ids = new Set();
  for (const item of lineItems) {
    const rawId =
      item?.product?.id ?? item?.productId ?? item?.product_id ?? null;
    const cleanId = toNumericId(rawId);
    if (cleanId) ids.add(cleanId);
  }
  return ids;
};

const getOrderTotal = (body) => {
  const directTotal = parseFloat(body?.totalPrice);
  if (!Number.isNaN(directTotal) && directTotal > 0) {
    return directTotal;
  }

  const lineItems = Array.isArray(body?.lineItems) ? body.lineItems : [];
  let sum = 0;
  for (const item of lineItems) {
    const qty = Number(item?.quantity || 1);
    const lineAmount = parseFloat(
      item?.totalPriceSet?.shopMoney?.amount ??
        item?.finalPriceSet?.shopMoney?.amount ??
        item?.originalPriceSet?.shopMoney?.amount ??
        item?.price ??
        0
    );
    if (!Number.isNaN(lineAmount)) {
      sum += item?.totalPriceSet?.shopMoney?.amount
        ? lineAmount
        : lineAmount * qty;
    }
  }
  return sum;
};

export const loader = () =>
  new Response(null, { status: 204, headers: corsHeaders });

export const action = async ({ request }) => {
  if (request.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: corsHeaders });
  }

  try {
    let body = {};
    try {
      body = await request.json();
    } catch (e) {
      return json(
        { offer: null, error: "Invalid JSON payload." },
        { status: 400, headers: corsHeaders }
      );
    }

    const shop = normalizeShop(body?.shop);
    if (!shop) {
      return json(
        { offer: null, error: "Missing shop domain." },
        { status: 400, headers: corsHeaders }
      );
    }

    // 1. Respect per-store pause flag if set
    const appSetting = await prisma.setting.findUnique({
      where: { shop_key: { shop, key: "app_enabled" } },
    });
    if (appSetting && appSetting.value === "false") {
      return json(
        { offer: null, reason: "app_paused" },
        { headers: corsHeaders }
      );
    }

    // 2. Load active offers strictly for this store
    const activeOffers = await prisma.offer.findMany({
      where: {
        shop,
        status: { in: ["ACTIVE", "active"] },
      },
      orderBy: { createdAt: "desc" },
    });

    if (activeOffers.length === 0) {
      return json(
        { offer: null, reason: "no_active_offers" },
        { headers: corsHeaders }
      );
    }

    const purchasedProductIds = getPurchasedProductIds(body?.lineItems);
    const orderTotal = getOrderTotal(body);

    const isEligible = (offer) => {
      if (!offer) return false;
      const offeredProductId = toNumericId(offer.productId);
      if (
        offer.autoExcludePurchased &&
        offeredProductId &&
        purchasedProductIds.has(offeredProductId)
      ) {
        return false;
      }
      if (offer.excludedProducts) {
        try {
          const excluded = JSON.parse(offer.excludedProducts);
          if (Array.isArray(excluded)) {
            const hasExcluded = excluded.some((item) => {
              const id = toNumericId(item?.id ?? item);
              return id && purchasedProductIds.has(id);
            });
            if (hasExcluded) return false;
          }
        } catch (e) {}
      }
      return true;
    };

    // 3. Priority 1: SPECIFIC_PRODUCT
    let selected = activeOffers.find((o) => {
      if (o.triggerType !== "SPECIFIC_PRODUCT") return false;
      const triggerId = toNumericId(o.triggerProductId);
      return Boolean(triggerId) && purchasedProductIds.has(triggerId) && isEligible(o);
    });

    // 4. Priority 2: MIN_ORDER_VALUE (highest matching threshold)
    if (!selected) {
      const minOrderMatches = activeOffers
        .filter((o) => {
          if (o.triggerType !== "MIN_ORDER_VALUE") return false;
          const minVal = Number(o.minCartValue ?? 0);
          return orderTotal >= minVal && isEligible(o);
        })
        .sort(
          (a, b) => Number(b.minCartValue ?? 0) - Number(a.minCartValue ?? 0)
        );

      selected = minOrderMatches[0] || null;
    }

    // 5. Priority 3: ALL_ORDERS
    if (!selected) {
      selected =
        activeOffers.find(
          (o) => (!o.triggerType || o.triggerType === "ALL_ORDERS") && isEligible(o)
        ) || null;
    }

    if (!selected) {
      return json(
        { offer: null, reason: "no_matching_offer" },
        { headers: corsHeaders }
      );
    }

    // 6. Record impression once per (shop, referenceId) in dedicated table
    try {
      const rawRef = body?.referenceId ? String(body.referenceId).trim() : "";
      const referenceId =
        rawRef || `anon-${Date.now()}-${crypto.randomBytes(4).toString("hex")}`;

      await prisma.offerImpression.upsert({
        where: { shop_referenceId: { shop, referenceId } },
        update: {},
        create: {
          shop,
          offerId: selected.id,
          productTitle:
            selected.productTitle || selected.title || selected.name || "Upsell Offer",
          referenceId,
        },
      });
    } catch (impErr) {
      console.error("Error recording impression:", impErr);
    }

    const parsedPrice = parseFloat(selected.productPrice ?? "0");
    const safePrice = Number.isNaN(parsedPrice) ? 0 : parsedPrice;
    const parsedDiscount = Number(selected.discountValue ?? 0);
    const safeDiscount = Number.isNaN(parsedDiscount) ? 0 : parsedDiscount;

    return json(
      {
        offer: {
          id: selected.id,
          triggerType: selected.triggerType || "ALL_ORDERS",
          productId: selected.productId,
          variantId: selected.variantId,
          productTitle:
            selected.productTitle || selected.title || selected.name || "Special Offer",
          productImage: selected.productImage || "",
          productPrice: safePrice,
          discountType: selected.discountType || "PERCENTAGE",
          discountValue: safeDiscount,
          headline: selected.headline || "Exclusive post-purchase offer",
          description:
            selected.description ||
            "Limited-time offer added to your order with zero extra shipping fee.",
          acceptButton: selected.acceptButton || "Add to my order • 1-Click",
          declineButton:
            selected.declineButton || "No thanks, complete my purchase",
        },
      },
      { headers: corsHeaders }
    );
  } catch (error) {
    console.error("Error in api.offer:", error);
    return json(
      { offer: null, error: "Unable to load offer." },
      { status: 500, headers: corsHeaders }
    );
  }
};
