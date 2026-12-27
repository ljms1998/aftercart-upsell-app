import React, { useState } from "react";
import { json } from "@remix-run/node";
import { useLoaderData, useNavigate, useSubmit, useActionData } from "@remix-run/react";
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
  ProgressBar,
  Tabs,
  TextField,
  Pagination,
  Thumbnail,
  Checkbox,
  Banner,
  Modal,
} from "@shopify/polaris";
import { authenticate } from "../shopify.server";
import prisma from "../db.server";

export const loader = async ({ request }) => {
  let admin = null;
  let shop = "";
  try {
    const authResult = await authenticate.admin(request);
    admin = authResult?.admin || null;
    shop = authResult?.session?.shop || "";
  } catch (e) {}

  let currentPlan = "free";
  let isAppEnabled = true;
  let checkoutBannerDismissed = false;
  let offers = [];

  try {
    const planSetting = await prisma.setting.findFirst({
      where: { key: "plan" },
    });
    if (planSetting?.value) {
      currentPlan = planSetting.value;
    }

    const appEnabledSetting = await prisma.setting.findFirst({
      where: { key: "app_enabled" },
    });
    if (appEnabledSetting) {
      isAppEnabled = appEnabledSetting.value === "true";
    }

    const bannerSetting = await prisma.setting.findFirst({
      where: { key: "checkout_banner_dismissed" },
    });
    if (bannerSetting) {
      checkoutBannerDismissed = bannerSetting.value === "true";
    }

    offers = await prisma.offer.findMany({
      orderBy: { createdAt: "desc" },
    });

    // Verificación automática de inventario en tiempo real con Shopify
    if (admin && offers.length > 0) {
      try {
        const productIds = offers
          .filter((o) => o.productId)
          .map((o) =>
            o.productId.startsWith("gid://")
              ? o.productId
              : `gid://shopify/Product/${o.productId}`
          );

        if (productIds.length > 0) {
          const gqlQuery = `
            query getProductsInventory($ids: [ID!]!) {
              nodes(ids: $ids) {
                ... on Product {
                  id
                  totalInventory
                  variants(first: 10) {
                    nodes {
                      id
                      inventoryQuantity
                    }
                  }
                }
              }
            }
          `;

          const response = await admin.graphql(gqlQuery, {
            variables: { ids: productIds },
          });
          const data = await response.json();
          const nodes = data?.data?.nodes || [];

          for (const node of nodes) {
            if (!node || !node.id) continue;

            const isZeroStock =
              (typeof node.totalInventory === "number" && node.totalInventory <= 0) ||
              (node.variants?.nodes?.length > 0 &&
                node.variants.nodes.every(
                  (v) => typeof v.inventoryQuantity === "number" && v.inventoryQuantity <= 0
                ));

            const cleanId = node.id.replace("gid://shopify/Product/", "");

            for (const offer of offers) {
              const matches =
                offer.productId === node.id ||
                offer.productId === cleanId ||
                offer.productId.endsWith(`/${cleanId}`);

              if (matches) {
                if (isZeroStock && offer.status !== "OUT_OF_STOCK") {
                  await prisma.offer.update({
                    where: { id: offer.id },
                    data: { status: "OUT_OF_STOCK" },
                  });
                  offer.status = "OUT_OF_STOCK";
                } else if (!isZeroStock && offer.status === "OUT_OF_STOCK") {
                  await prisma.offer.update({
                    where: { id: offer.id },
                    data: { status: "PAUSED" },
                  });
                  offer.status = "PAUSED";
                }
              }
            }
          }
        }
      } catch (stockErr) {
        console.error("Error checking Shopify stock:", stockErr);
      }
    }
  } catch (e) {
    console.error("Error loading overview data:", e);
  }

  let totalImpressions = 0;
  let totalOrdersCount = 0;
  let conversionRate = "0.0%";

    try {
    const orderSetting = await prisma.setting.findFirst({
      where: { key: "analytics_orders" },
    });
    const impSetting = await prisma.setting.findFirst({
      where: { key: "analytics_impressions" },
    });

    const parsedOrders = orderSetting?.value ? JSON.parse(orderSetting.value) : [];
    const accepted = parsedOrders.filter((o) => o.status === "ACCEPTED");
    totalOrdersCount = accepted.length;

    const parsedImpressions = impSetting?.value ? JSON.parse(impSetting.value) : [];
    totalImpressions = parsedImpressions.length;

    if (totalImpressions > 0) {
      conversionRate = ((totalOrdersCount / totalImpressions) * 100).toFixed(1) + "%";
    }
  } catch (e) {}



  return json({
    shop,
    currentPlan,
    isAppEnabled,
    checkoutBannerDismissed,
    offers,
    totalImpressions,
    totalOrdersCount,
    conversionRate,
  });
};

export const action = async ({ request }) => {
  try {
    await authenticate.admin(request);
  } catch (e) {}

  const formData = await request.formData();
  const intent = formData.get("intent");

  // Pausar / Activar individual
  if (intent === "toggle_status") {
    const offerId = formData.get("offerId");
    const currentStatus = formData.get("currentStatus");

    // Si está Out of stock, no se puede activar directamente
    if (currentStatus === "OUT_OF_STOCK") {
      return json(
        { error: "Cannot activate this offer because the product has 0 available inventory." },
        { status: 400 }
      );
    }

    const newStatus = currentStatus === "ACTIVE" ? "PAUSED" : "ACTIVE";

    let currentPlan = "free";
    try {
      const setting = await prisma.setting.findFirst({ where: { key: "plan" } });
      if (setting?.value) currentPlan = setting.value;

      // Restricción del plan Free (máximo 1 activa)
      if (currentPlan === "free" && newStatus === "ACTIVE") {
        const activeCount = await prisma.offer.count({ where: { status: "ACTIVE" } });
        if (activeCount >= 1) {
          return json(
            { error: "Free plan limit reached (1 active offer max). Upgrade to Growth to activate more." },
            { status: 400 }
          );
        }
      }

      // Restricción de Growth (máximo 5 activas en total)
      if (currentPlan === "growth" && newStatus === "ACTIVE") {
        const activeCount = await prisma.offer.count({ where: { status: "ACTIVE" } });
        if (activeCount >= 5) {
          return json(
            { error: "Growth plan limit reached (5 active offers max). Upgrade to Scale Pro for unlimited offers." },
            { status: 400 }
          );
        }
      }

      // Reemplazo inteligente solo contra su mismo tipo / disparador
      if (newStatus === "ACTIVE") {
        const targetOffer = await prisma.offer.findUnique({ where: { id: offerId } });
        if (targetOffer) {
          if (targetOffer.triggerType === "ALL_ORDERS") {
            await prisma.offer.updateMany({
              where: {
                id: { not: offerId },
                status: "ACTIVE",
                triggerType: "ALL_ORDERS",
              },
              data: { status: "PAUSED" },
            });
          } else if (targetOffer.triggerType === "SPECIFIC_PRODUCT" && targetOffer.triggerProductId) {
            await prisma.offer.updateMany({
              where: {
                id: { not: offerId },
                status: "ACTIVE",
                triggerType: "SPECIFIC_PRODUCT",
                triggerProductId: targetOffer.triggerProductId,
              },
              data: { status: "PAUSED" },
            });
          } else if (targetOffer.triggerType === "MIN_ORDER_VALUE" && targetOffer.minCartValue !== null) {
            await prisma.offer.updateMany({
              where: {
                id: { not: offerId },
                status: "ACTIVE",
                triggerType: "MIN_ORDER_VALUE",
                minCartValue: targetOffer.minCartValue,
              },
              data: { status: "PAUSED" },
            });
          }
        }
      }

      await prisma.offer.update({
        where: { id: offerId },
        data: { status: newStatus },
      });
    } catch (err) {
      console.error("Error updating offer status:", err);
    }

    return json({ ok: true });
  }

  // Ocultar aviso de Checkout Settings permanentemente
  if (intent === "dismiss_checkout_banner") {
    try {
      await prisma.setting.upsert({
        where: { key: "checkout_banner_dismissed" },
        update: { value: "true" },
        create: { key: "checkout_banner_dismissed", value: "true" },
      });
    } catch (err) {
      console.error("Error dismissing checkout banner:", err);
    }
    return json({ ok: true });
  }

  // Eliminar individual
  if (intent === "delete") {
    const offerId = formData.get("offerId");
    try {
      await prisma.offer.delete({
        where: { id: offerId },
      });
    } catch (err) {
      console.error("Error deleting offer:", err);
    }
    return json({ ok: true });
  }

  // Acciones Masivas
  if (intent === "bulk_delete") {
    const ids = JSON.parse(formData.get("ids") || "[]");
    try {
      await prisma.offer.deleteMany({
        where: { id: { in: ids } },
      });
    } catch (err) {
      console.error("Error in bulk delete:", err);
    }
    return json({ ok: true });
  }

  if (intent === "bulk_pause") {
    const ids = JSON.parse(formData.get("ids") || "[]");
    try {
      await prisma.offer.updateMany({
        where: { id: { in: ids } },
        data: { status: "PAUSED" },
      });
    } catch (err) {
      console.error("Error in bulk pause:", err);
    }
    return json({ ok: true });
  }

  if (intent === "bulk_activate") {
    const ids = JSON.parse(formData.get("ids") || "[]");
    let currentPlan = "free";

    try {
      const setting = await prisma.setting.findFirst({ where: { key: "plan" } });
      if (setting?.value) currentPlan = setting.value;

      if (currentPlan === "free" && ids.length > 1) {
        return json(
          { error: "Free plan only allows 1 active offer. Upgrade to Growth for multiple offers." },
          { status: 400 }
        );
      }

      for (const id of ids) {
        const off = await prisma.offer.findUnique({ where: { id } });
        if (!off) continue;
        if (off.status === "OUT_OF_STOCK") continue;

        if (currentPlan !== "free") {
          if (off.triggerType === "ALL_ORDERS") {
            await prisma.offer.updateMany({
              where: { id: { not: off.id }, status: "ACTIVE", triggerType: "ALL_ORDERS" },
              data: { status: "PAUSED" },
            });
          } else if (off.triggerType === "SPECIFIC_PRODUCT" && off.triggerProductId) {
            await prisma.offer.updateMany({
              where: {
                id: { not: off.id },
                status: "ACTIVE",
                triggerType: "SPECIFIC_PRODUCT",
                triggerProductId: off.triggerProductId,
              },
              data: { status: "PAUSED" },
            });
          } else if (off.triggerType === "MIN_ORDER_VALUE" && off.minCartValue !== null) {
            await prisma.offer.updateMany({
              where: {
                id: { not: off.id },
                status: "ACTIVE",
                triggerType: "MIN_ORDER_VALUE",
                minCartValue: off.minCartValue,
              },
              data: { status: "PAUSED" },
            });
          }
        }

        await prisma.offer.update({
          where: { id },
          data: { status: "ACTIVE" },
        });
      }
    } catch (err) {
      console.error("Error in bulk activate:", err);
    }
    return json({ ok: true });
  }

  return json({ ok: true });
};

export default function Overview() {
  const {
    shop = "",
    currentPlan,
    isAppEnabled = true,
    checkoutBannerDismissed = false,
    offers,
    totalImpressions = 0,
    totalOrdersCount = 0,
    conversionRate = "0.0%",
  } = useLoaderData();
  const actionData = useActionData();
  const navigate = useNavigate();
  const submit = useSubmit();

  const [selectedTab, setSelectedTab] = useState(0);
  const [searchQuery, setSearchQuery] = useState("");
  const [selectedOfferIds, setSelectedOfferIds] = useState([]);
  const [offerToDelete, setOfferToDelete] = useState(null);
  const [bannerHidden, setBannerHidden] = useState(checkoutBannerDismissed);

  const handleDismissCheckoutBanner = () => {
    setBannerHidden(true);
    const formData = new FormData();
    formData.append("intent", "dismiss_checkout_banner");
    submit(formData, { method: "post" });
  };

  // Límites según el plan
  const planLimits = {
    free: { maxOffers: 1, name: "Free", color: "subdued" },
    growth: { maxOffers: 5, name: "Growth", color: "info" },
    scale: { maxOffers: 999, name: "Scale Pro", color: "success" },
  };

  const planInfo = planLimits[currentPlan] || planLimits.free;
  const activeOffersCount = offers.filter((o) => o.status === "ACTIVE").length;
  const pausedOffersCount = offers.filter((o) => o.status === "PAUSED").length;
  const outOfStockOffers = offers.filter((o) => o.status === "OUT_OF_STOCK");
  const isScale = currentPlan === "scale";

  // Porcentaje de la barra de progreso
  const progressPercent = isScale
    ? Math.min(100, (activeOffersCount / 10) * 100)
    : Math.min(100, (activeOffersCount / planInfo.maxOffers) * 100);

  // Tabs Polaris
  const tabs = [
    { id: "all", content: `All (${offers.length})` },
    { id: "active", content: `Active (${activeOffersCount})` },
    { id: "paused", content: `Paused (${pausedOffersCount + outOfStockOffers.length})` },
  ];

  // Filtrado de ofertas
  const filteredOffers = offers.filter((offer) => {
    if (selectedTab === 1 && offer.status !== "ACTIVE") return false;
    if (selectedTab === 2 && offer.status !== "PAUSED" && offer.status !== "OUT_OF_STOCK") return false;
    if (searchQuery.trim()) {
      const q = searchQuery.toLowerCase();
      const matchName = offer.name?.toLowerCase().includes(q);
      const matchTitle = offer.productTitle?.toLowerCase().includes(q);
      return matchName || matchTitle;
    }
    return true;
  });

  const isAllSelected =
    filteredOffers.length > 0 && selectedOfferIds.length === filteredOffers.length;
  const isSomeSelected =
    selectedOfferIds.length > 0 && selectedOfferIds.length < filteredOffers.length;

  const handleSelectAll = (checked) => {
    if (checked) {
      setSelectedOfferIds(filteredOffers.map((o) => o.id));
    } else {
      setSelectedOfferIds([]);
    }
  };

  const handleToggleSelectOne = (id) => {
    setSelectedOfferIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  };

  const handleBulkAction = (actionType) => {
    if (selectedOfferIds.length === 0) return;
    const formData = new FormData();
    formData.append("intent", actionType);
    formData.append("ids", JSON.stringify(selectedOfferIds));
    submit(formData, { method: "post" });
    setSelectedOfferIds([]);
  };

  const handleToggleStatus = (offer) => {
    const formData = new FormData();
    formData.append("intent", "toggle_status");
    formData.append("offerId", offer.id);
    formData.append("currentStatus", offer.status);
    submit(formData, { method: "post" });
  };

  const confirmDeleteOffer = () => {
    if (!offerToDelete) return;
    const formData = new FormData();
    formData.append("intent", "delete");
    formData.append("offerId", offerToDelete.id);
    submit(formData, { method: "post" });
    setOfferToDelete(null);
  };

  const hasAnyOffers = offers.length > 0;

  return (
    <Page
      title="Offers Dashboard"
      primaryAction={
        hasAnyOffers
          ? {
              content: "Create offer",
              onAction: () => navigate("/app/additional"),
            }
          : undefined
      }
      secondaryActions={[
        {
          content: "View plans",
          onAction: () => navigate("/app/pricing"),
        },
      ]}
    >
      <BlockStack gap="400">
        {/* Banner informativo de activación en Checkout de Shopify */}
        {!bannerHidden && (
          <Banner
            title="Important: Verify AfterCart is selected in Shopify Checkout"
            tone="info"
            onDismiss={handleDismissCheckoutBanner}
            action={{
              content: "Open Checkout Settings",
              onAction: () => {
                if (shop) {
                  window.open(
                    `https://${shop}/admin/settings/checkout`,
                    "_blank",
                    "noopener,noreferrer"
                  );
                }
              },
            }}
          >
            <p>
              For offers to appear after payment, Shopify requires selecting <strong>AfterCart</strong> in your store&rsquo;s <em>Settings → Checkout → Post-purchase page</em>.
            </p>
          </Banner>
        )}

        {/* Banner si se alcanzó el límite en el plan Free */}
        {currentPlan === "free" && activeOffersCount >= 1 && (
          <Banner
            title="Plan limit reached"
            tone="warning"
            action={{
              content: "View plans",
              onAction: () => navigate("/app/pricing"),
            }}
          >
            <p>
              You have reached the maximum of 1 active offer on the Free plan. Upgrade to Growth to activate more offers simultaneously.
            </p>
          </Banner>
        )}

        {/* Banner de error si la acción fue prevenida */}
        {actionData?.error && (
          <Banner tone="critical" title="Action prevented">
            <p>{actionData.error}</p>
          </Banner>
        )}

        {/* Tarjetas de Métricas / KPIs */}
        <InlineGrid columns={{ xs: 2, md: 4 }} gap="300">
          <Card>
            <BlockStack gap="100">
              <Text variant="bodySm" tone="subdued">
                Active Offers
              </Text>
              <Text variant="headingLg" as="p">
                {activeOffersCount}
                {!isScale ? (
                  <Text variant="bodySm" as="span" tone="subdued">
                    {" "}/ {planInfo.maxOffers}
                  </Text>
                ) : (
                  <Text variant="bodySm" as="span" tone="subdued">
                    {" "}(Unlimited)
                  </Text>
                )}
              </Text>
            </BlockStack>
          </Card>
          <Card>
            <BlockStack gap="100">
              <Text variant="bodySm" tone="subdued">
                Total Impressions
              </Text>
              <Text variant="headingLg" as="p">
                {totalImpressions}
              </Text>
            </BlockStack>
          </Card>
          <Card>
            <BlockStack gap="100">
              <Text variant="bodySm" tone="subdued">
                Total Orders
              </Text>
              <Text variant="headingLg" as="p">
                {totalOrdersCount}
              </Text>
            </BlockStack>
          </Card>
          <Card>
            <BlockStack gap="100">
              <Text variant="bodySm" tone="subdued">
                Conversion Rate
              </Text>
              <Text variant="headingLg" as="p">
                {conversionRate}
              </Text>
            </BlockStack>
          </Card>
        </InlineGrid>

        {/* Estado Vacío cuando no hay ofertas */}
        {!hasAnyOffers ? (
          <Card padding="0">
            <Box padding="600">
              <BlockStack align="center" inlineAlign="center" gap="200">
                <Text variant="headingSm" as="h4">
                  No offers found
                </Text>
                <Text variant="bodySm" tone="subdued">
                  Create your first post-purchase upsell offer to boost your average order value.
                </Text>
                <Box paddingTop="200">
                  <Button
                    variant="primary"
                    onClick={() => navigate("/app/additional")}
                  >
                    Create offer
                  </Button>
                </Box>
              </BlockStack>
            </Box>
          </Card>
        ) : (
          /* Tabla completa */
          <Card padding="0">
            {/* Barra de acciones masivas */}
            {selectedOfferIds.length > 0 ? (
              <Box padding="300" background="bg-surface-secondary" borderBlockEndWidth="025" borderColor="border">
                <InlineStack align="space-between" blockAlign="center">
                  <Text variant="bodySm" fontWeight="semibold">
                    {selectedOfferIds.length} selected
                  </Text>
                  <InlineStack gap="200">
                    <Button size="micro" onClick={() => handleBulkAction("bulk_pause")}>
                      Pause selected
                    </Button>
                    <Button size="micro" onClick={() => handleBulkAction("bulk_activate")}>
                      Activate selected
                    </Button>
                    <Button size="micro" onClick={() => handleBulkAction("bulk_delete")}>
                      Delete selected
                    </Button>
                  </InlineStack>
                </InlineStack>
              </Box>
            ) : (
              /* Pestañas + buscador */
              <div
                style={{
                  display: "flex",
                  alignItems: "flex-end",
                  justifyContent: "space-between",
                  borderBottom: "1px solid var(--p-color-border, #e1e3e5)",
                  paddingRight: "16px",
                  paddingLeft: "4px",
                  minHeight: "48px",
                  background: "var(--p-color-bg-surface, #ffffff)",
                }}
              >
                <div style={{ flex: 1, minWidth: 0, marginBottom: "-1px" }}>
                  <Tabs
                    tabs={tabs}
                    selected={selectedTab}
                    onSelect={(idx) => {
                      setSelectedTab(idx);
                      setSelectedOfferIds([]);
                    }}
                  />
                </div>
                <div style={{ width: "220px", flexShrink: 0, paddingBottom: "6px" }}>
                  <TextField
                    placeholder="Search offers..."
                    value={searchQuery}
                    onChange={setSearchQuery}
                    autoComplete="off"
                    clearButton
                    onClearButtonClick={() => setSearchQuery("")}
                  />
                </div>
              </div>
            )}

            {filteredOffers.length === 0 ? (
              <Box padding="600">
                <BlockStack align="center" inlineAlign="center" gap="200">
                  <Text variant="headingSm" as="h4">
                    No matching offers
                  </Text>
                  <Text variant="bodySm" tone="subdued">
                    No offers matched your current tab or search criteria.
                  </Text>
                </BlockStack>
              </Box>
            ) : (
              <div style={{ width: "100%", overflowX: "auto" }}>
                <table style={{ width: "100%", borderCollapse: "collapse", tableLayout: "fixed" }}>
                  <thead>
                    <tr style={{ borderBottom: "1px solid var(--p-color-border, #e1e3e5)", background: "#fafbfb" }}>
                      <th style={{ width: "48px", padding: "12px 16px", textAlign: "left" }}>
                        <Checkbox
                          label=""
                          checked={isAllSelected ? true : isSomeSelected ? "indeterminate" : false}
                          onChange={handleSelectAll}
                        />
                      </th>
                      <th style={{ width: "30%", padding: "12px 16px", textAlign: "left", fontSize: "12px", color: "#6d7175", fontWeight: 600 }}>Product / Offer</th>
                      <th style={{ width: "16%", padding: "12px 16px", textAlign: "left", fontSize: "12px", color: "#6d7175", fontWeight: 600 }}>Status</th>
                      <th style={{ width: "22%", padding: "12px 16px", textAlign: "left", fontSize: "12px", color: "#6d7175", fontWeight: 600 }}>Trigger</th>
                      <th style={{ width: "14%", padding: "12px 16px", textAlign: "right", fontSize: "12px", color: "#6d7175", fontWeight: 600 }}>Discount</th>
                      <th style={{ width: "18%", padding: "12px 16px", textAlign: "right", fontSize: "12px", color: "#6d7175", fontWeight: 600 }}>Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredOffers.map((offer) => {
                      const isActive = offer.status === "ACTIVE";
                      const isOutOfStock = offer.status === "OUT_OF_STOCK";
                      const isSelected = selectedOfferIds.includes(offer.id);

                      // Formato del Trigger
                      let triggerLabel = "All Orders";
                      if (offer.triggerType === "SPECIFIC_PRODUCT") {
                        triggerLabel = offer.triggerProductTitle
                          ? `Specific: ${offer.triggerProductTitle}`
                          : "Specific Product";
                      } else if (offer.triggerType === "MIN_ORDER_VALUE") {
                        triggerLabel = offer.minCartValue
                          ? `Min $${offer.minCartValue}`
                          : "Min. Cart Value";
                      }

                      // Subtítulo limpio
                      const showSubtitle =
                        offer.name &&
                        offer.name !== offer.productTitle &&
                        !offer.name.toLowerCase().includes("untitled")
                          ? offer.name
                          : offer.productPrice
                          ? `$${offer.productPrice}`
                          : "";

                      return (
                        <tr
                          key={offer.id}
                          style={{
                            borderBottom: "1px solid var(--p-color-border, #e1e3e5)",
                            background: isSelected ? "#f7f9fa" : "transparent",
                          }}
                        >
                          <td style={{ padding: "12px 16px" }}>
                            <Checkbox
                              label=""
                              checked={isSelected}
                              onChange={() => handleToggleSelectOne(offer.id)}
                            />
                          </td>

                          {/* Celda del Producto: Clickeable para editar */}
                          <td
                            style={{ padding: "12px 16px", cursor: "pointer" }}
                            onClick={() => navigate(`/app/offers/${offer.id}`)}
                          >
                            <InlineStack gap="300" blockAlign="center" wrap={false}>
                              <Thumbnail
                                source={
                                  offer.productImage ||
                                  "https://cdn.shopify.com/s/files/1/0533/2089/files/placeholder-images-product-1_large.png"
                                }
                                alt={offer.productTitle || "Offer product"}
                                size="small"
                              />
                              <BlockStack gap="050">
                                <Text variant="bodyMd" fontWeight="semibold">
                                  <span style={{ color: "#005bd3" }}>
                                    {offer.productTitle || offer.name || "Upsell Offer"}
                                  </span>
                                </Text>
                                {showSubtitle ? (
                                  <Text variant="bodyXs" tone="subdued">
                                    {showSubtitle}
                                  </Text>
                                ) : null}
                              </BlockStack>
                            </InlineStack>
                          </td>

                          <td style={{ padding: "12px 16px", whiteSpace: "nowrap" }}>
                            <div style={{ display: "inline-flex", whiteSpace: "nowrap" }}>
                              {isActive ? (
                                <Badge tone="success">Active</Badge>
                              ) : isOutOfStock ? (
                                <Badge tone="attention">Out of stock</Badge>
                              ) : (
                                <Badge tone="subdued">Paused</Badge>
                              )}
                            </div>
                          </td>

                          <td style={{ padding: "12px 16px" }}>
                            <Text variant="bodySm">
                              {triggerLabel}
                            </Text>
                          </td>

                          <td style={{ padding: "12px 16px", textAlign: "right" }}>
                            <Text variant="bodySm" fontWeight="semibold">
                              {offer.discountValue > 0 ? `${offer.discountValue}% OFF` : "No discount"}
                            </Text>
                          </td>

                          {/* Botones de acción */}
                          <td style={{ padding: "12px 16px", textAlign: "right" }}>
                            <InlineStack gap="200" align="end" wrap={false} blockAlign="center">
                              <div style={{ minWidth: "76px", display: "inline-flex", justifyContent: "flex-end" }}>
                                {isOutOfStock ? (
                                  <Button
                                    size="slim"
                                    variant="secondary"
                                    disabled
                                  >
                                    Activate
                                  </Button>
                                ) : (
                                  <Button
                                    size="slim"
                                    variant="secondary"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      handleToggleStatus(offer);
                                    }}
                                  >
                                    {isActive ? "Pause" : "Activate"}
                                  </Button>
                                )}
                              </div>
                              <button
                                type="button"
                                style={{
                                  background: "transparent",
                                  border: "none",
                                  color: "#616161",
                                  cursor: "pointer",
                                  fontSize: "13px",
                                  fontWeight: 500,
                                  padding: "4px 6px",
                                }}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setOfferToDelete(offer);
                                }}
                              >
                                Delete
                              </button>
                            </InlineStack>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}

            {/* Pie de tabla con paginación */}
            <Box padding="300" borderBlockStartWidth="025" borderColor="border">
              <InlineStack align="space-between" blockAlign="center">
                <Text variant="bodySm" tone="subdued">
                  Showing {filteredOffers.length} {filteredOffers.length === 1 ? "offer" : "offers"}
                </Text>
                <Pagination
                  hasPrevious={false}
                  onPrevious={() => {}}
                  hasNext={false}
                  onNext={() => {}}
                />
              </InlineStack>
            </Box>
          </Card>
        )}
      </BlockStack>

      {offerToDelete && (
        <Modal
          open={Boolean(offerToDelete)}
          onClose={() => setOfferToDelete(null)}
          title="Delete offer?"
          primaryAction={{
            content: "Delete offer",
            destructive: true,
            onAction: confirmDeleteOffer,
          }}
          secondaryActions={[
            {
              content: "Cancel",
              onAction: () => setOfferToDelete(null),
            },
          ]}
        >
          <Modal.Section>
            <Text as="p">
              Are you sure you want to delete &ldquo;{offerToDelete.productTitle || offerToDelete.name || "this offer"}&rdquo;? This action cannot be undone.
            </Text>
          </Modal.Section>
        </Modal>
      )}
    </Page>
  );
}
