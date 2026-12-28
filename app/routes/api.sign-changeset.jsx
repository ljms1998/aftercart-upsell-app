import { json } from "@remix-run/node";
import crypto from "crypto";
import prisma from "../db.server";

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization",
};

const normalizeShop = (value) =>
  String(value || "")
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, "")
    .replace(/\/.*$/, "");

export const loader = () =>
  new Response(null, { status: 204, headers: CORS_HEADERS });

export async function action({ request }) {
  if (request.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: CORS_HEADERS });
  }

  try {
    const body = await request.json();
    const {
      shop: rawShop,
      referenceId,
      variantId,
      offerId,
      offerTitle: incomingTitle,
      intent = "accept",
    } = body || {};

    const shop = normalizeShop(rawShop);
    if (!shop) {
      return json(
        { error: "Missing shop domain in request." },
        { status: 400, headers: CORS_HEADERS }
      );
    }

    if (!referenceId) {
      return json(
        { error: "Missing referenceId in request." },
        { status: 400, headers: CORS_HEADERS }
      );
    }

    const refStr = String(referenceId).trim();
    const isDecline = intent === "decline";

    // 1. Find the exact offer strictly within this store
    let matchedOffer = null;
    if (offerId) {
      matchedOffer = await prisma.offer.findFirst({
        where: { id: String(offerId), shop },
      });
    }
    if (!matchedOffer && !isDecline) {
      return json(
        { error: "Matching offer not found for this store." },
        { status: 404, headers: CORS_HEADERS }
      );
    }

    const offerTitle =
      matchedOffer?.productTitle ||
      matchedOffer?.name ||
      incomingTitle ||
      "Upsell Offer";

    const rawPrice = parseFloat(matchedOffer?.productPrice ?? "0");
    const safePrice = Number.isNaN(rawPrice) ? 0 : rawPrice;
    const discountType = matchedOffer?.discountType || "PERCENTAGE";
    const parsedDiscount = Number(matchedOffer?.discountValue ?? 0);
    const discountValue = Number.isNaN(parsedDiscount) ? 0 : parsedDiscount;

    const offerValue =
      discountType === "PERCENTAGE"
        ? Math.max(0, safePrice * (1 - discountValue / 100))
        : Math.max(0, safePrice - discountValue);

    const cleanOrderNum =
      refStr.length > 8 ? `#${refStr.slice(-8).toUpperCase()}` : `#${refStr}`;

    // 2. Store real order event in UpsellOrder (deduplicated per shop + referenceId)
    try {
      const existing = await prisma.upsellOrder.findFirst({
        where: { shop, referenceId: refStr },
      });

      if (!existing) {
        await prisma.upsellOrder.create({
          data: {
            shop,
            offerId: matchedOffer?.id || (offerId ? String(offerId) : null),
            referenceId: refStr,
            orderNumber: cleanOrderNum,
            product: offerTitle,
            value: isDecline ? 0 : Number(offerValue.toFixed(2)),
            status: isDecline ? "DECLINED" : "ACCEPTED",
          },
        });
      }

      if (isDecline) {
        return json(
          { ok: true, status: "DECLINED" },
          { headers: CORS_HEADERS }
        );
      }
    } catch (dbErr) {
      console.error("Error saving upsell order:", dbErr);
      if (isDecline) {
        return json(
          { ok: true, status: "DECLINED" },
          { headers: CORS_HEADERS }
        );
      }
    }

    // 3. Validate signing credentials from environment variables
    const apiKey = process.env.SHOPIFY_API_KEY;
    const secret = process.env.SHOPIFY_API_SECRET;
    if (!apiKey || !secret) {
      return json(
        { error: "Server signing credentials are not configured." },
        { status: 500, headers: CORS_HEADERS }
      );
    }

    // 4. Build changeset with the offer's real discount
    const cleanVariantId = Number(
      String(variantId || matchedOffer?.variantId || "").replace(/\D/g, "")
    );
    if (!cleanVariantId || Number.isNaN(cleanVariantId)) {
      return json(
        { error: "Missing valid variant ID." },
        { status: 400, headers: CORS_HEADERS }
      );
    }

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
              title: `AFTERCART ${discountValue} OFF`,
            };
    }

    const payload = {
      iss: apiKey,
      jti: crypto.randomUUID(),
      iat: Math.floor(Date.now() / 1000),
      exp: Math.floor(Date.now() / 1000) + 3600,
      sub: refStr,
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
    console.error("Error signing changeset:", err);
    return json(
      { error: "Unable to sign post-purchase offer." },
      { status: 500, headers: CORS_HEADERS }
    );
  }
}
