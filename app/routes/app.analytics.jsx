import React, { useState } from "react";
import { json } from "@remix-run/node";
import { useLoaderData, useNavigate } from "@remix-run/react";
import {
  Page,
  Card,
  BlockStack,
  InlineStack,
  InlineGrid,
  Text,
  Badge,
  Tabs,
  Box,
  TextField,
  Pagination,
  Button,
} from "@shopify/polaris";
import { authenticate } from "../shopify.server";
import prisma from "../db.server";

export const loader = async ({ request }) => {
  try {
    await authenticate.admin(request);
  } catch (e) {}

  let currentPlan = "free";
  let orders = [];
  let products = [];
  let totalImpressions = 0;

  try {
    const setting = await prisma.setting.findFirst({
      where: { key: "plan" },
    });
    if (setting?.value) {
      currentPlan = setting.value;
    }

    const orderSetting = await prisma.setting.findFirst({
      where: { key: "analytics_orders" },
    });
    if (orderSetting?.value) {
      try {
        const parsedOrders = JSON.parse(orderSetting.value);
        orders = parsedOrders.filter(
          (o) => o.status === "ACCEPTED" || o.status === "DECLINED"
        );
      } catch (e) {}
    }

    const impSetting = await prisma.setting.findFirst({
      where: { key: "analytics_impressions" },
    });
    let impressions = [];
    if (impSetting?.value) {
      try {
        impressions = JSON.parse(impSetting.value);
      } catch (e) {}
    }
    totalImpressions = impressions.length;

    const prodMap = {};
    const hasProductImpressions = impressions.some(
      (imp) => imp && (imp.product || imp.productTitle)
    );

    if (hasProductImpressions) {
      for (const imp of impressions) {
        const name = imp?.product || imp?.productTitle;
        if (!name) continue;
        if (!prodMap[name]) {
          prodMap[name] = {
            id: name,
            title: name,
            impressions: 0,
            accepted: 0,
            revenue: 0,
          };
        }
        prodMap[name].impressions += 1;
      }
    }

    for (const ord of orders) {
      const name = ord.product || ord.productTitle || "Upsell Product";
      if (!prodMap[name]) {
        prodMap[name] = {
          id: name,
          title: name,
          impressions: 0,
          accepted: 0,
          revenue: 0,
        };
      }
      if (!hasProductImpressions) {
        prodMap[name].impressions += 1;
      }
      if (ord.status === "ACCEPTED") {
        prodMap[name].accepted += 1;
        prodMap[name].revenue += Number(ord.value || 0);
      }
    }

    products = Object.values(prodMap);
  } catch (e) {
    console.error("Error loading analytics data:", e);
  }

  return json({
    currentPlan,
    orders,
    products,
    totalImpressions,
  });
};

export default function AnalyticsPage() {
  const {
    currentPlan = "free",
    orders = [],
    products = [],
    totalImpressions = 0,
  } = useLoaderData() || {};
  const navigate = useNavigate();

  // Detección robusta de Scale Pro (reconoce "scale", "scale pro", "Scale Pro")
  const isScale = (currentPlan || "").toLowerCase().includes("scale");

  const [selectedTab, setSelectedTab] = useState(0);
  const [searchQuery, setSearchQuery] = useState("");
  const [currentPage, setCurrentPage] = useState(1);
  const itemsPerPage = 10;

  // Conteo de órdenes por estado (v1: Accepted y Declined)
  const acceptedOrders = orders.filter((o) => o.status === "ACCEPTED");
  const declinedOrders = orders.filter((o) => o.status === "DECLINED");

  // Pestañas con conteo idénticas a Overview
  const tabs = [
    { id: "all", content: `All (${orders.length})` },
    { id: "accepted", content: `Accepted (${acceptedOrders.length})` },
    { id: "declined", content: `Declined (${declinedOrders.length})` },
  ];

  // Cálculo de KPIs 100% reales y sincronizados con Overview
  const totalRevenue = acceptedOrders.reduce(
    (acc, o) => acc + (Number(o.value) || 0),
    0
  );
  const conversionRate =
    totalImpressions > 0
      ? ((acceptedOrders.length / totalImpressions) * 100).toFixed(1)
      : "0.0";
  const averageOrderValue =
    acceptedOrders.length > 0
      ? (totalRevenue / acceptedOrders.length).toFixed(2)
      : "0.00";

  const kpis = [
    {
      title: "Total Upsell Revenue",
      value: `$${totalRevenue.toLocaleString("en-US", {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
      })}`,
    },
    {
      title: "Accepted Offers",
      value: `${acceptedOrders.length} ${
        acceptedOrders.length === 1 ? "order" : "orders"
      }`,
    },
    {
      title: "Conversion Rate",
      value: `${conversionRate}%`,
    },
    {
      title: "Average Order Value",
      value: `$${averageOrderValue}`,
    },
  ];

  // Filtro por pestañas y buscador
  const filteredOrders = orders.filter((order) => {
    if (selectedTab === 1 && order.status !== "ACCEPTED") return false;
    if (selectedTab === 2 && order.status !== "DECLINED") return false;

    if (searchQuery.trim()) {
      const q = searchQuery.toLowerCase();
      const matchNumber = order.orderNumber?.toLowerCase().includes(q);
      const matchProduct = (order.product || order.productTitle)
        ?.toLowerCase()
        .includes(q);
      return matchNumber || matchProduct;
    }
    return true;
  });

  // Paginación real (de a 10 órdenes por página)
  const totalPages = Math.ceil(filteredOrders.length / itemsPerPage) || 1;
  const paginatedOrders = filteredOrders.slice(
    (currentPage - 1) * itemsPerPage,
    currentPage * itemsPerPage
  );

  const getStatusBadge = (status) => {
    if (status === "ACCEPTED") {
      return <Badge tone="success">Accepted</Badge>;
    }
    return <Badge tone="subdued">Declined</Badge>;
  };

  return (
    <Page
      title="Analytics & Revenue"
      subtitle="Track real-time conversion rates, revenue boost, and accepted upsell orders."
    >
      <BlockStack gap="400">
        {/* 1. Tarjetas de KPIs idénticas a Overview */}
        <InlineGrid columns={{ xs: 1, sm: 2, md: 4 }} gap="300">
          {kpis.map((kpi, idx) => (
            <Card key={idx}>
              <BlockStack gap="100">
                <Text variant="bodySm" tone="subdued">
                  {kpi.title}
                </Text>
                <Text variant="headingLg" as="p">
                  {kpi.value}
                </Text>
              </BlockStack>
            </Card>
          ))}
        </InlineGrid>

        {/* 2. Tabla de Conversiones Recientes o Estado Vacío */}
        {!orders.length ? (
          <Card padding="0">
            <Box padding="600">
              <BlockStack align="center" inlineAlign="center" gap="200">
                <Text variant="headingSm" as="h4">
                  No orders yet
                </Text>
                <Text variant="bodySm" tone="subdued">
                  When customers complete checkout and respond to your upsell
                  offer, transactions will appear here.
                </Text>
              </BlockStack>
            </Box>
          </Card>
        ) : (
          <Card padding="0">
            {/* Pestañas + Buscador nivelados con borde estándar Polaris */}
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
                    setCurrentPage(1);
                  }}
                />
              </div>
              <div style={{ width: "220px", flexShrink: 0, paddingBottom: "6px" }}>
                <TextField
                  placeholder="Search orders..."
                  value={searchQuery}
                  onChange={(val) => {
                    setSearchQuery(val);
                    setCurrentPage(1);
                  }}
                  autoComplete="off"
                  clearButton
                  onClearButtonClick={() => {
                    setSearchQuery("");
                    setCurrentPage(1);
                  }}
                />
              </div>
            </div>

            {filteredOrders.length === 0 ? (
              <Box padding="600">
                <BlockStack align="center" inlineAlign="center" gap="200">
                  <Text variant="headingSm" as="h4">
                    No matching orders
                  </Text>
                  <Text variant="bodySm" tone="subdued">
                    No orders matched your current tab or search criteria.
                  </Text>
                </BlockStack>
              </Box>
            ) : (
              <div style={{ width: "100%", overflowX: "auto" }}>
                <table
                  style={{
                    width: "100%",
                    borderCollapse: "collapse",
                    tableLayout: "fixed",
                  }}
                >
                  <thead>
                    <tr
                      style={{
                        borderBottom: "1px solid var(--p-color-border, #e1e3e5)",
                        background: "#fafbfb",
                      }}
                    >
                      <th
                        style={{
                          width: "20%",
                          padding: "12px 16px",
                          textAlign: "left",
                          fontSize: "12px",
                          color: "#6d7175",
                          fontWeight: 600,
                        }}
                      >
                        Order
                      </th>
                      <th
                        style={{
                          width: "20%",
                          padding: "12px 16px",
                          textAlign: "left",
                          fontSize: "12px",
                          color: "#6d7175",
                          fontWeight: 600,
                        }}
                      >
                        Date
                      </th>
                      <th
                        style={{
                          width: "34%",
                          padding: "12px 16px",
                          textAlign: "left",
                          fontSize: "12px",
                          color: "#6d7175",
                          fontWeight: 600,
                        }}
                      >
                        Offer Product
                      </th>
                      <th
                        style={{
                          width: "14%",
                          padding: "12px 16px",
                          textAlign: "right",
                          fontSize: "12px",
                          color: "#6d7175",
                          fontWeight: 600,
                        }}
                      >
                        Upsell Value
                      </th>
                      <th
                        style={{
                          width: "12%",
                          padding: "12px 16px",
                          textAlign: "right",
                          fontSize: "12px",
                          color: "#6d7175",
                          fontWeight: 600,
                        }}
                      >
                        Status
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {paginatedOrders.map((order) => (
                      <tr
                        key={order.id}
                        style={{
                          borderBottom:
                            "1px solid var(--p-color-border, #e1e3e5)",
                        }}
                      >
                        <td style={{ padding: "12px 16px" }}>
                          <Text variant="bodySm" fontWeight="semibold">
                            {order.orderNumber}
                          </Text>
                        </td>
                        <td style={{ padding: "12px 16px" }}>
                                                   <Text variant="bodySm" tone="subdued">
                            {order.createdAt
                              ? new Date(order.createdAt).toLocaleString(
                                  "en-US",
                                  {
                                    month: "short",
                                    day: "numeric",
                                    hour: "numeric",
                                    minute: "2-digit",
                                  }
                                )
                              : order.date || ""}
                          </Text>
                        </td>
                        <td style={{ padding: "12px 16px" }}>
                          <Text variant="bodySm">
                            {order.product || order.productTitle}
                          </Text>
                        </td>
                        <td style={{ padding: "12px 16px", textAlign: "right" }}>
                          <Text variant="bodySm" fontWeight="semibold">
                            ${Number(order.value || 0).toFixed(2)}
                          </Text>
                        </td>
                        <td style={{ padding: "12px 16px", textAlign: "right" }}>
                          {getStatusBadge(order.status)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            {/* Pie de tabla con paginación real */}
            <Box padding="300" borderBlockStartWidth="025" borderColor="border">
              <InlineStack align="space-between" blockAlign="center">
                <Text variant="bodySm" tone="subdued">
                  Showing {paginatedOrders.length} of {filteredOrders.length}{" "}
                  {filteredOrders.length === 1 ? "order" : "orders"}
                </Text>
                <Pagination
                  hasPrevious={currentPage > 1}
                  onPrevious={() => setCurrentPage((p) => Math.max(1, p - 1))}
                  hasNext={currentPage < totalPages}
                  onNext={() =>
                    setCurrentPage((p) => Math.min(totalPages, p + 1))
                  }
                />
              </InlineStack>
            </Box>
          </Card>
        )}

        {/* 3. Product Performance Breakdown: Solo visible en Scale Pro */}
        {isScale ? (
          <Card padding="0">
            <Box padding="400" borderBlockEndWidth="025" borderColor="border">
              <InlineStack align="space-between" blockAlign="center">
                <Text variant="headingSm" as="h3">
                  Product Performance Breakdown
                </Text>
                <Badge>Scale Pro</Badge>
              </InlineStack>
            </Box>

            {products.length === 0 ? (
              <Box padding="600">
                <BlockStack align="center" inlineAlign="center" gap="200">
                  <Text variant="headingSm" as="h4">
                    No product data yet
                  </Text>
                  <Text variant="bodySm" tone="subdued">
                    Product-level conversion rates and revenue will appear here
                    once offers receive impressions.
                  </Text>
                </BlockStack>
              </Box>
            ) : (
              <div>
                <div style={{ width: "100%", overflowX: "auto" }}>
                  <table
                    style={{
                      width: "100%",
                      borderCollapse: "collapse",
                      tableLayout: "fixed",
                    }}
                  >
                    <thead>
                      <tr
                        style={{
                          borderBottom:
                            "1px solid var(--p-color-border, #e1e3e5)",
                          background: "#fafbfb",
                        }}
                      >
                        <th
                          style={{
                            width: "40%",
                            padding: "12px 16px",
                            textAlign: "left",
                            fontSize: "12px",
                            color: "#6d7175",
                            fontWeight: 600,
                          }}
                        >
                          Product
                        </th>
                        <th
                          style={{
                            width: "20%",
                            padding: "12px 16px",
                            textAlign: "right",
                            fontSize: "12px",
                            color: "#6d7175",
                            fontWeight: 600,
                          }}
                        >
                          Impressions
                        </th>
                        <th
                          style={{
                            width: "20%",
                            padding: "12px 16px",
                            textAlign: "right",
                            fontSize: "12px",
                            color: "#6d7175",
                            fontWeight: 600,
                          }}
                        >
                          Accepted
                        </th>
                        <th
                          style={{
                            width: "20%",
                            padding: "12px 16px",
                            textAlign: "right",
                            fontSize: "12px",
                            color: "#6d7175",
                            fontWeight: 600,
                          }}
                        >
                          Revenue
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {products.map((p) => (
                        <tr
                          key={p.id}
                          style={{
                            borderBottom:
                              "1px solid var(--p-color-border, #e1e3e5)",
                          }}
                        >
                          <td style={{ padding: "12px 16px" }}>
                            <Text variant="bodySm" fontWeight="semibold">
                              {p.title}
                            </Text>
                          </td>
                          <td style={{ padding: "12px 16px", textAlign: "right" }}>
                            <Text variant="bodySm">{p.impressions}</Text>
                          </td>
                          <td style={{ padding: "12px 16px", textAlign: "right" }}>
                            <Text variant="bodySm">{p.accepted}</Text>
                          </td>
                          <td style={{ padding: "12px 16px", textAlign: "right" }}>
                            <Text variant="bodySm" fontWeight="semibold">
                              ${Number(p.revenue || 0).toFixed(2)}
                            </Text>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                <Box
                  padding="300"
                  borderBlockStartWidth="025"
                  borderColor="border"
                >
                  <InlineStack align="space-between" blockAlign="center">
                    <Text variant="bodySm" tone="subdued">
                      Showing {products.length}{" "}
                      {products.length === 1 ? "product" : "products"}
                    </Text>
                    <Pagination
                      hasPrevious={false}
                      onPrevious={() => {}}
                      hasNext={false}
                      onNext={() => {}}
                    />
                  </InlineStack>
                </Box>
              </div>
            )}
          </Card>
        ) : (
          /* Bloqueo sobrio en Free y Growth */
          <Card>
            <BlockStack gap="400">
              <InlineStack align="space-between" blockAlign="center">
                <Text variant="headingSm" as="h3">
                  Product Performance Breakdown
                </Text>
                <Badge tone="subdued">Scale Feature</Badge>
              </InlineStack>

              <Text variant="bodySm" tone="subdued">
                Track conversion rates, impressions per SKU, and average revenue
                per product. This feature is unlocked on the Scale Pro plan
                ($49/mo).
              </Text>

              <InlineStack align="start">
                <Button onClick={() => navigate("/app/pricing")}>
                  Upgrade to Scale Pro
                </Button>
              </InlineStack>
            </BlockStack>
          </Card>
        )}
      </BlockStack>
    </Page>
  );
}
