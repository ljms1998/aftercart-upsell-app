import { json } from "@remix-run/node";
import crypto from "crypto";
import prisma from "../db.server";

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization",
};

export async function action({ request }) {
  if (request.method === "OPTIONS") {
    return new Response(null, { headers: CORS_HEADERS });
  }

  try {
    const body = await request.json();
    const {
      referenceId,
      variantId,
      offerId,
      offerTitle: incomingTitle,
      intent = "accept",
    } = body;

    if (!referenceId) {
      return json(
        { error: "Falta referenceId en la petición" },
        { status: 400, headers: CORS_HEADERS }
      );
    }

    // 1. Buscar la oferta EXACTA que vio el cliente (por offerId)
    let matchedOffer = null;
    if (offerId) {
      matchedOffer = await prisma.offer.findUnique({
        where: { id: offerId },
      });
    }
    if (!matchedOffer) {
      matchedOffer = await prisma.offer.findFirst({
        where: { status: "ACTIVE" },
      });
    }

    const offerTitle =
      matchedOffer?.productTitle ||
      matchedOffer?.name ||
      incomingTitle ||
      "Upsell Offer";

    const rawPrice = parseFloat(matchedOffer?.productPrice || 0);
    const discountType = matchedOffer?.discountType || "PERCENTAGE";
    const discountValue = Number(matchedOffer?.discountValue || 0);

    const offerValue =
      discountType === "PERCENTAGE"
        ? Math.max(0, rawPrice * (1 - discountValue / 100))
        : Math.max(0, rawPrice - discountValue);

    const isDecline = intent === "decline";

    // 2. Guardar orden real en analytics_orders
    try {
      const orderSetting = await prisma.setting.findFirst({
        where: { key: "analytics_orders" },
      });
      let currentOrders = [];
      if (orderSetting?.value) {
        try {
          currentOrders = JSON.parse(orderSetting.value);
        } catch (e) {}
      }

      const cleanOrderNum =
        referenceId.length > 8
          ? `#${referenceId.slice(-8).toUpperCase()}`
          : `#${referenceId}`;

      const newOrder = {
        id: crypto.randomUUID(),
        offerId: matchedOffer?.id || offerId || null,
        orderNumber: cleanOrderNum,
        date: "Just now",
        product: offerTitle,
        productTitle: offerTitle,
        value: isDecline ? 0 : Number(offerValue.toFixed(2)),
        status: isDecline ? "DECLINED" : "ACCEPTED",
        createdAt: new Date().toISOString(),
      };

      currentOrders.unshift(newOrder);

      await prisma.setting.upsert({
        where: { key: "analytics_orders" },
        update: { value: JSON.stringify(currentOrders) },
        create: {
          key: "analytics_orders",
          value: JSON.stringify(currentOrders),
        },
      });

      if (isDecline) {
        return json({ ok: true, status: "DECLINED" }, { headers: CORS_HEADERS });
      }
    } catch (dbErr) {
      console.error("Error guardando orden en db:", dbErr);
      if (isDecline) {
        return json({ ok: true, status: "DECLINED" }, { headers: CORS_HEADERS });
      }
    }

    // 3. Validar credenciales de entorno para firmar
    const apiKey = process.env.SHOPIFY_API_KEY;
    const secret = process.env.SHOPIFY_API_SECRET;
    if (!apiKey || !secret) {
      return json(
        { error: "Faltan SHOPIFY_API_KEY o SHOPIFY_API_SECRET en el entorno." },
        { status: 500, headers: CORS_HEADERS }
      );
    }

    // 4. Construir descuento REAL según la oferta
    const cleanVariantId =
      typeof variantId === "string" && variantId.includes("/")
        ? Number(variantId.split("/").pop())
        : Number(variantId);

    const change = {
      type: "add_variant",
      variant_id: cleanVariantId,
      quantity: 1,
    };

    if (discountValue > 0) {
      change.discount =
        discountType === "PERCENTAGE"
          ? {
              value: discountValue,
              value_type: "percentage",
              title: `AFTERCART ${discountValue}% OFF`,
            }
          : {
              value: discountValue,
              value_type: "fixed_amount",
              title: `AFTERCART $${discountValue} OFF`,
            };
    }

    const payload = {
      iss: apiKey,
      jti: crypto.randomUUID(),
      iat: Math.floor(Date.now() / 1000),
      exp: Math.floor(Date.now() / 1000) + 3600,
      sub: referenceId,
      aud: "shopify",
      changes: [change],
    };

    const header = { alg: "HS256", typ: "JWT" };
    const base64UrlEncode = (str) =>
      Buffer.from(str)
        .toString("base64")
        .replace(/=/g, "")
        .replace(/\+/g, "-")
        .replace(/\//g, "_");

    const encodedHeader = base64UrlEncode(JSON.stringify(header));
    const encodedPayload = base64UrlEncode(JSON.stringify(payload));
    const signatureInput = `${encodedHeader}.${encodedPayload}`;

    const hmac = crypto.createHmac("sha256", secret);
    hmac.update(signatureInput);
    const signature = hmac
      .digest("base64")
      .replace(/=/g, "")
      .replace(/\+/g, "-")
      .replace(/\//g, "_");

    const token = `${signatureInput}.${signature}`;

    return json({ token }, { headers: CORS_HEADERS });
  } catch (err) {
    console.error("Error al firmar changeset:", err);
    return json(
      { error: "Error interno al firmar compra" },
      { status: 500, headers: CORS_HEADERS }
    );
  }
}
