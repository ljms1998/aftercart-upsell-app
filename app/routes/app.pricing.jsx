import React, { useState } from "react";
import { json } from "@remix-run/node";
import {
  useLoaderData,
  useSubmit,
  useNavigation,
  useActionData,
} from "@remix-run/react";
import {
  Page,
  Card,
  BlockStack,
  InlineStack,
  InlineGrid,
  Text,
  Badge,
  Button,
  Box,
  Divider,
  Banner,
  Modal,
  ChoiceList,
} from "@shopify/polaris";
import {
  authenticate,
  GROWTH_PLAN,
  SCALE_PLAN,
} from "../shopify.server";
import prisma from "../db.server";

const isTestBilling =
  process.env.BILLING_TEST_MODE === "true" ||
  process.env.NODE_ENV !== "production";


async function enforceFreeOfferLimit(shop) {
  const activeOffers = await prisma.offer.findMany({
    where: { shop, status: { in: ["ACTIVE", "active"] } },
    select: { id: true, triggerType: true },
  });

  if (activeOffers.length <= 1) return 0;

  const keepOffer =
    activeOffers.find((o) => o.triggerType === "ALL_ORDERS") || activeOffers[0];

  const idsToPause = activeOffers
    .filter((o) => o.id !== keepOffer.id)
    .map((o) => o.id);

  if (idsToPause.length > 0) {
    await prisma.offer.updateMany({
      where: { shop, id: { in: idsToPause } },
      data: { status: "PAUSED" },
    });
  }

  return idsToPause.length;
}

function subscriptionNameToPlanKey(name = "") {
  const lower = name.toLowerCase();
  if (lower.includes("scale")) return "scale";
  if (lower.includes("growth")) return "growth";
  return "free";
}

export const loader = async ({ request }) => {
  const { billing, session } = await authenticate.admin(request);
  const shop = session.shop;

  let currentPlan = "free";

  try {
    const { appSubscriptions } = await billing.check({
      plans: [GROWTH_PLAN, SCALE_PLAN],
      isTest: isTestBilling,
    });

    if (appSubscriptions && appSubscriptions.length > 0) {
      currentPlan = subscriptionNameToPlanKey(appSubscriptions[0].name);
    }

    await prisma.setting.upsert({
      where: { shop_key: { shop, key: "plan" } },
      update: { value: currentPlan },
      create: { shop, key: "plan", value: currentPlan },
    });

    if (currentPlan === "free") {
      await enforceFreeOfferLimit(shop);
    }
  } catch (error) {
    console.error("Error syncing Shopify billing status:", error);
    const setting = await prisma.setting.findUnique({
      where: { shop_key: { shop, key: "plan" } },
    });
    if (setting?.value) currentPlan = setting.value;
  }

  return json({ currentPlan, isTestBilling });
};

export const action = async ({ request }) => {
  const { billing, session } = await authenticate.admin(request);
  const shop = session.shop;
  const formData = await request.formData();
  const selectedPlan = formData.get("plan") || "free";

  if (selectedPlan === "free") {
    let pausedCount = 0;
    try {
      const { appSubscriptions } = await billing.check({
        plans: [GROWTH_PLAN, SCALE_PLAN],
        isTest: isTestBilling,
      });

      for (const sub of appSubscriptions || []) {
        await billing.cancel({
          subscriptionId: sub.id,
          isTest: isTestBilling,
          prorate: true,
        });
      }

      await prisma.setting.upsert({
        where: { shop_key: { shop, key: "plan" } },
        update: { value: "free" },
        create: { shop, key: "plan", value: "free" },
      });

      pausedCount = await enforceFreeOfferLimit(shop);
      return json({ ok: true, plan: "free", pausedCount });
    } catch (error) {
      console.error("Error cancelling subscription:", error);
      return json(
        { ok: false, error: "Could not cancel the active Shopify subscription." },
        { status: 500 }
      );
    }
  }

  const targetPlanName = selectedPlan === "scale" ? SCALE_PLAN : GROWTH_PLAN;
  const shopHandle = shop.replace(".myshopify.com", "");
  const returnUrl = process.env.SHOPIFY_API_KEY
    ? `https://admin.shopify.com/store/${shopHandle}/apps/${process.env.SHOPIFY_API_KEY}/app/pricing`
    : `${process.env.SHOPIFY_APP_URL}/app/pricing`;

  try {
    await billing.require({
      plans: [targetPlanName],
      isTest: isTestBilling,
      onFailure: async () =>
        billing.request({
          plan: targetPlanName,
          isTest: isTestBilling,
          returnUrl,
        }),
    });
  } catch (err) {
    if (err instanceof Response) throw err;
    console.error("Billing error details:", err?.errorData || err);
    const detail = Array.isArray(err?.errorData)
      ? err.errorData.map((e) => e.message).join(" • ")
      : err?.message || "Unknown billing error";
    return json({ ok: false, error: `Shopify Billing: ${detail}` }, { status: 400 });
  }

  await prisma.setting.upsert({
    where: { shop_key: { shop, key: "plan" } },
    update: { value: selectedPlan },
    create: { shop, key: "plan", value: selectedPlan },
  });

  return json({ ok: true, plan: selectedPlan, pausedCount: 0 });
};

export default function PricingPage() {
  const { currentPlan = "free", isTestBilling: isTest = false } =
    useLoaderData() || {};
  const actionData = useActionData();
  const submit = useSubmit();
  const navigation = useNavigation();

  const [pendingPlan, setPendingPlan] = useState(null);
  const isUpdating = navigation.state === "submitting";

  const handleSelectPlan = (planKey) => {
    setPendingPlan(planKey);
    const formData = new FormData();
    formData.append("plan", planKey);
    submit(formData, { method: "post" });
  };

  const plans = [
    {
      key: "free",
      name: "Free",
      price: "$0",
      cadence: "/month",
      badgeText: null,
      quotaBadge: "1 active offer",
      description: "For new stores testing 1-click post-purchase upsells.",
      features: [
        "1 active offer limit",
        "All Orders trigger",
        "1-click post-purchase checkout",
        "Automatic out-of-stock protection",
        "Standard order analytics",
        "Community support",
      ],
    },
    {
      key: "growth",
      name: "Growth",
      price: "$19",
      cadence: "/month",
      badgeText: "Most Popular",
      quotaBadge: "Unlimited offers",
      description: "For scaling stores optimizing cart value and triggers.",
      features: [
        "Unlimited active offers",
        "Specific product trigger",
        "Minimum cart value trigger",
        "Exclude products from upsells",
        "Automatic offer priority rules",
        "Priority email support",
      ],
    },
    {
      key: "scale",
      name: "Scale Pro",
      price: "$49",
      cadence: "/month",
      badgeText: null,
      quotaBadge: "Full analytics",
      description: "High-volume merchants maximizing every single checkout.",
      features: [
        "Unlimited active offers",
        "All smart trigger rules unlocked",
        "Product performance breakdown",
        "Full order & conversion analytics",
        "Automatic offer priority rules",
        "Dedicated VIP support",
      ],
    },
  ];

  return (
    <Page
      title="Plans & Billing"
      subtitle="Select a plan to manage limits, triggers, and analytics across AfterCart."
    >
      <BlockStack gap="400">
        {isTest && (
          <Banner title="Billing test mode" tone="info">
            <p>
              Charges approved in this development store are simulated by Shopify
              and will not be billed to a real card.
            </p>
          </Banner>
        )}

        {actionData?.error && (
          <Banner title={actionData.error} tone="critical" />
        )}

        {actionData?.pausedCount > 0 && (
          <Banner title="Extra offers paused" tone="info">
            <p>
              Because the Free plan allows 1 active offer,{" "}
              <strong>{actionData.pausedCount}</strong> extra active{" "}
              {actionData.pausedCount === 1 ? "offer was" : "offers were"}{" "}
              automatically paused.
            </p>
          </Banner>
        )}

        <InlineGrid columns={{ xs: 1, md: 3 }} gap="400">
          {plans.map((plan) => {
            const isCurrent = currentPlan === plan.key;
            const isPendingThis = isUpdating && pendingPlan === plan.key;

            return (
              <div
                key={plan.key}
                style={{
                  display: "flex",
                  flexDirection: "column",
                  height: "100%",
                }}
              >
                <Card padding="400">
                  <div
                    style={{
                      display: "flex",
                      flexDirection: "column",
                      justifyContent: "space-between",
                      minHeight: "440px",
                      height: "100%",
                    }}
                  >
                    <div
                      style={{
                        display: "flex",
                        flexDirection: "column",
                        gap: "16px",
                      }}
                    >
                      <BlockStack gap="100">
                        <div
                          style={{
                            minHeight: "28px",
                            display: "flex",
                            alignItems: "center",
                          }}
                        >
                          <InlineStack align="space-between" blockAlign="center">
                            <Text variant="headingMd" as="h2">
                              {plan.name}
                            </Text>
                            {isCurrent ? (
                              <Badge tone="success">Current Plan</Badge>
                            ) : plan.badgeText ? (
                              <Badge tone="info">{plan.badgeText}</Badge>
                            ) : null}
                          </InlineStack>
                        </div>

                        <div style={{ minHeight: "44px" }}>
                          <Text variant="bodySm" tone="subdued">
                            {plan.description}
                          </Text>
                        </div>
                      </BlockStack>

                      <BlockStack gap="100">
                        <InlineStack gap="100" blockAlign="baseline">
                          <Text variant="headingXl" as="p">
                            {plan.price}
                          </Text>
                          <Text variant="bodySm" tone="subdued">
                            {plan.cadence}
                          </Text>
                        </InlineStack>
                        <div>
                          <Badge tone="subdued">{plan.quotaBadge}</Badge>
                        </div>
                      </BlockStack>

                      <Divider />

                      <BlockStack gap="150">
                        <Text variant="bodySm" fontWeight="semibold">
                          What&apos;s included:
                        </Text>
                        {plan.features.map((feature, i) => (
                          <InlineStack
                            key={i}
                            gap="150"
                            blockAlign="start"
                            wrap={false}
                          >
                            <Text variant="bodySm" tone="subdued">
                              •
                            </Text>
                            <Text variant="bodySm">{feature}</Text>
                          </InlineStack>
                        ))}
                      </BlockStack>
                    </div>

                    <div style={{ marginTop: "auto", paddingTop: "20px" }}>
                      <Divider />
                      <Box paddingTop="300">
                        {isCurrent ? (
                          <Button fullWidth disabled>
                            Current Plan
                          </Button>
                        ) : (
                          <Button
                            fullWidth
                            variant="secondary"
                            loading={isPendingThis}
                            onClick={() => handleSelectPlan(plan.key)}
                          >
                            Switch to {plan.name}
                          </Button>
                        )}
                      </Box>
                    </div>
                  </div>
                </Card>
              </div>
            );
          })}
        </InlineGrid>
      </BlockStack>
    </Page>
  );
}
