import { json } from "@remix-run/node";
import prisma from "../db.server";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type",
};

const toNumericId = (value) => {
  if (value === null || value === undefined) return "";
  return String(value).replace(/\D/g, "");
};

const getPurchasedProductIds = (lineItems) => {
  if (!Array.isArray(lineItems)) return new Set();
  const ids = new Set();
  for (const item of lineItems) {
    const rawId =
      item?.product?.id ??
      item?.productId ??
      item?.product_id ??
      null;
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
      sum += item?.totalPriceSet?.shopMoney?.amount ? lineAmount : lineAmount * qty;
    }
  }
  return sum;
};

export const loader = () => new Response(null, { status: 204, headers: corsHeaders });

export const action = async ({ request }) => {
  if (request.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: corsHeaders });
  }

  try {
    let body = {};
    try {
      body = await request.json();
    } catch (e) {
      body = {};
    }

    // 1. Si los upsells están pausados en Settings, no mostrar nada en checkout
    const appSetting = await prisma.setting.findFirst({
      where: { key: "app_enabled" },
    });
    if (appSetting && appSetting.value === "false") {
      return json({ offer: null, reason: "app_paused" }, { headers: corsHeaders });
    }

    // 2. Busca todas las ofertas activas
    const allOffers = await prisma.offer.findMany({
      orderBy: { createdAt: "desc" },
    });

    if (!allOffers || allOffers.length === 0) {
      return json({ offer: null, reason: "empty_db" }, { headers: corsHeaders });
    }

    const activeOffers = allOffers.filter(
      (o) => String(o.status || "").toUpperCase() === "ACTIVE"
    );

    if (activeOffers.length === 0) {
      return json({ offer: null, reason: "no_active_offers" }, { headers: corsHeaders });
    }

    const purchasedProductIds = getPurchasedProductIds(body?.lineItems);
    const orderTotal = getOrderTotal(body);

    // 3. Prioridad 1: SPECIFIC_PRODUCT
    let selected = activeOffers.find((o) => {
      if (o.triggerType !== "SPECIFIC_PRODUCT") return false;
      const triggerId = toNumericId(o.triggerProductId);
      return Boolean(triggerId) && purchasedProductIds.has(triggerId);
    });

    // 4. Prioridad 2: MIN_ORDER_VALUE (elige el umbral más alto que cumpla)
    if (!selected) {
      const minOrderMatches = activeOffers
        .filter((o) => {
          if (o.triggerType !== "MIN_ORDER_VALUE") return false;
          const minVal = Number(o.minCartValue ?? 0);
          return orderTotal >= minVal;
        })
        .sort((a, b) => Number(b.minCartValue ?? 0) - Number(a.minCartValue ?? 0));

      selected = minOrderMatches[0] || null;
    }

    // 5. Prioridad 3: ALL_ORDERS
    if (!selected) {
      selected = activeOffers.find((o) => !o.triggerType || o.triggerType === "ALL_ORDERS") || null;
    }

    if (!selected) {
      return json({ offer: null, reason: "no_matching_offer" }, { headers: corsHeaders });
    }

    // 6. Registra impresión real (1 sola vez por compra usando referenceId)
    try {
      const referenceId = body?.referenceId ? String(body.referenceId) : null;
      const impSetting = await prisma.setting.findFirst({
        where: { key: "analytics_impressions" },
      });
      const impressions = impSetting?.value ? JSON.parse(impSetting.value) : [];
      const alreadyCounted = referenceId
        ? impressions.some((imp) => imp.referenceId === referenceId)
        : false;

      if (!alreadyCounted) {
        impressions.push({
          referenceId: referenceId || `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
          offerId: selected.id,
          at: new Date().toISOString(),
        });
        await prisma.setting.upsert({
          where: { key: "analytics_impressions" },
          update: { value: JSON.stringify(impressions) },
          create: { key: "analytics_impressions", value: JSON.stringify(impressions) },
        });
      }
    } catch (impErr) {
      console.error("Error recording impression:", impErr);
    }

    return json(
      {
        offer: {
          id: selected.id,
          triggerType: selected.triggerType || "ALL_ORDERS",
          productId: selected.productId,
          variantId: selected.variantId,
          productTitle: selected.productTitle || selected.title || selected.name || "Special Offer",
          productImage: selected.productImage || "",
          productPrice: parseFloat(selected.productPrice || 40),
          discountType: selected.discountType || "PERCENTAGE",
          discountValue: Number(selected.discountValue || 20),
          headline: selected.headline || "Exclusive post-purchase offer",
          description: selected.description || "Limited-time offer added to your order with zero extra shipping fee.",
          acceptButton: selected.acceptButton || "Add to my order • 1-Click",
          declineButton: selected.declineButton || "No thanks, complete my purchase",
        },
      },
      { headers: corsHeaders }
    );
  } catch (error) {
    console.error("Error en api.offer:", error);
    return json({ offer: null, error: String(error) }, { status: 500, headers: corsHeaders });
  }
};
