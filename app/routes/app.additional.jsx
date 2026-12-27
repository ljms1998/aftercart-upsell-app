import { useState } from "react";
import { json, redirect } from "@remix-run/node";
import { useLoaderData, useSubmit, useNavigation, useActionData, useNavigate } from "@remix-run/react";
import {
  Page,
  Layout,
  Card,
  BlockStack,
  InlineStack,
  Text,
  TextField,
  Button,
  Select,
  RadioButton,
  Checkbox,
  Box,
  Thumbnail,
  Badge,
  Banner,
  Modal,
} from "@shopify/polaris";
import { ImageIcon } from "@shopify/polaris-icons";
import { authenticate } from "../shopify.server";
import prisma from "../db.server";

export const loader = async ({ request }) => {
  try {
    await authenticate.admin(request);
  } catch (e) {}

  let activeOffersCount = 0;
  let currentPlan = "free";
  let activeUniversalOffer = null;
  let allActiveOffers = [];

  try {
    activeOffersCount = await prisma.offer.count({
      where: { status: "ACTIVE" },
    });

    const setting = await prisma.setting.findFirst({
      where: { key: "plan" },
    });
    if (setting?.value) {
      currentPlan = setting.value;
    }

    activeUniversalOffer = await prisma.offer.findFirst({
      where: {
        status: "ACTIVE",
        triggerType: "ALL_ORDERS",
      },
      select: {
        id: true,
        name: true,
        productTitle: true,
      },
    });

    allActiveOffers = await prisma.offer.findMany({
      where: { status: "ACTIVE" },
      select: {
        id: true,
        name: true,
        productTitle: true,
        triggerType: true,
        triggerProductId: true,
        minCartValue: true,
      },
    });
  } catch (err) {
    console.error("Error reading db in loader:", err);
  }

  return json({ activeOffersCount, currentPlan, activeUniversalOffer, allActiveOffers });
};

export const action = async ({ request }) => {
  try {
    await authenticate.admin(request);
  } catch (e) {}

  const formData = await request.formData();

  const rawTitle = formData.get("title") || formData.get("name") || "";
  const productId = formData.get("productId") || "";
  const variantId = formData.get("variantId") || "";
  const productTitle = formData.get("productTitle") || "";
  const productImage = formData.get("productImage") || "";
  const productPrice = String(formData.get("productPrice") || "0.00");
  const discountType = formData.get("discountType") || "PERCENTAGE";
  const discountValue = Number(formData.get("discountValue") || 0);
  const triggerType = formData.get("triggerType") || "ALL_ORDERS";
  const hasDiscount = formData.get("hasDiscount") === "true";

  const triggerProductId = formData.get("triggerProductId") || null;
  const triggerProductTitle = formData.get("triggerProductTitle") || null;
  const minCartValue = formData.get("minCartValue")
    ? parseFloat(formData.get("minCartValue"))
    : null;
  const autoExcludePurchased = formData.get("autoExcludePurchased") === "true";
  const excludedProducts = formData.get("excludedProducts") || "[]";

  if (!productId || !productTitle) {
    return json({ error: "Please select a product first." }, { status: 400 });
  }

  const finalName = rawTitle.trim() || productTitle;

  let currentPlan = "free";
  try {
    const setting = await prisma.setting.findFirst({
      where: { key: "plan" },
    });
    if (setting?.value) {
      currentPlan = setting.value;
    }

    if (currentPlan === "free") {
      const activeCount = await prisma.offer.count({
        where: { status: "ACTIVE" },
      });
      if (activeCount >= 1) {
        return json(
          {
            error:
              "Free plan limit reached (1 active offer max). Upgrade to Growth to activate more offers.",
          },
          { status: 400 }
        );
      }
    }

        const cleanId = (val) => String(val || "").replace(/\D/g, "");

    if (triggerType === "ALL_ORDERS") {
      await prisma.offer.updateMany({
        where: {
          status: { in: ["ACTIVE", "active"] },
          triggerType: "ALL_ORDERS",
        },
        data: { status: "PAUSED" },
      });
    } else if (triggerType === "SPECIFIC_PRODUCT" && triggerProductId) {
      const targetNumericId = cleanId(triggerProductId);
      const sameTypeActive = await prisma.offer.findMany({
        where: {
          status: { in: ["ACTIVE", "active"] },
          triggerType: "SPECIFIC_PRODUCT",
        },
        select: { id: true, triggerProductId: true },
      });

      const idsToPause = sameTypeActive
        .filter((o) => targetNumericId && cleanId(o.triggerProductId) === targetNumericId)
        .map((o) => o.id);

      if (idsToPause.length > 0) {
        await prisma.offer.updateMany({
          where: { id: { in: idsToPause } },
          data: { status: "PAUSED" },
        });
      }
    } else if (triggerType === "MIN_ORDER_VALUE" && minCartValue !== null && !Number.isNaN(minCartValue)) {
      await prisma.offer.updateMany({
        where: {
          status: { in: ["ACTIVE", "active"] },
          triggerType: "MIN_ORDER_VALUE",
          minCartValue,
        },
        data: { status: "PAUSED" },
      });
    }


    await prisma.offer.create({
      data: {
        name: finalName,
        title: finalName,
        productId,
        variantId,
        productTitle,
        productImage,
        productPrice,
        discountType: hasDiscount ? discountType : "PERCENTAGE",
        discountValue: hasDiscount ? Math.round(discountValue) : 0,
        triggerType: String(triggerType),
        triggerProductId,
        triggerProductTitle,
        minCartValue,
        autoExcludePurchased,
        excludedProducts:
          typeof excludedProducts === "string"
            ? excludedProducts
            : JSON.stringify(excludedProducts),
        status: "ACTIVE",
      },
    });

    return redirect("/app");
  } catch (error) {
    console.error("Error creating offer:", error);
    return json(
      { error: "Database error while saving offer. Please try again." },
      { status: 500 }
    );
  }
};

export default function CreateOffer() {
  const { activeOffersCount, currentPlan, activeUniversalOffer, allActiveOffers } =
    useLoaderData();
  const actionData = useActionData();
  const submit = useSubmit();
  const navigation = useNavigation();
  const navigate = useNavigate();

  const isSaving = navigation.state === "submitting";
  const isFreePlan = currentPlan === "free";

  const [selectedProduct, setSelectedProduct] = useState(null);
  const [isProductOutOfStock, setIsProductOutOfStock] = useState(false);
  const [internalName, setInternalName] = useState("");

  const [hasDiscount, setHasDiscount] = useState(false);
  const [discountType, setDiscountType] = useState("PERCENTAGE");
  const [discountValue, setDiscountValue] = useState("10");

  const numDiscount = parseFloat(discountValue) || 0;
  const originalPrice = selectedProduct?.price ? parseFloat(selectedProduct.price) : 0;
  let finalPrice = originalPrice;
  let savings = 0;

  if (hasDiscount && originalPrice > 0) {
    if (discountType === "PERCENTAGE") {
      savings = (originalPrice * numDiscount) / 100;
      finalPrice = Math.max(0, originalPrice - savings);
    } else {
      savings = numDiscount;
      finalPrice = Math.max(0, originalPrice - savings);
    }
  }

  const [triggerType, setTriggerType] = useState("ALL_ORDERS");
  const [triggerProduct, setTriggerProduct] = useState(null);
  const [minCartValue, setMinCartValue] = useState("50");

  const [autoExcludePurchased, setAutoExcludePurchased] = useState(false);
  const [enableExclusions, setEnableExclusions] = useState(false);
  const [excludedProducts, setExcludedProducts] = useState([]);

  const [discardModalOpen, setDiscardModalOpen] = useState(false);

  const isDirty = Boolean(
    selectedProduct !== null ||
      internalName.trim() !== "" ||
      hasDiscount !== false ||
      discountValue !== "10" ||
      discountType !== "PERCENTAGE" ||
      triggerType !== "ALL_ORDERS" ||
      triggerProduct !== null ||
      minCartValue !== "50" ||
      autoExcludePurchased !== false ||
      enableExclusions !== false ||
      excludedProducts.length > 0
  );

     const conflictingProductOffer =
    triggerType === "SPECIFIC_PRODUCT" && triggerProduct
      ? allActiveOffers.find((o) => {
          if (o.triggerType !== "SPECIFIC_PRODUCT") return false;
          const a = String(o.triggerProductId || "").replace(/\D/g, "");
          const b = String(triggerProduct.id || "").replace(/\D/g, "");
          return Boolean(a) && a === b;
        })
      : null;


  const parsedMinVal = parseFloat(minCartValue);
  const conflictingMinValOffer =
    triggerType === "MIN_ORDER_VALUE" && !isNaN(parsedMinVal)
      ? allActiveOffers.find(
          (o) =>
            o.triggerType === "MIN_ORDER_VALUE" &&
            Number(o.minCartValue) === parsedMinVal
        )
      : null;

  const handleSelectProduct = async () => {
    try {
      const selected = await window.shopify.resourcePicker({
        type: "product",
        multiple: false,
        action: "select",
      });

      if (selected && selected.length > 0) {
        const prod = selected[0];
        const rawPrice = prod.variants?.[0]?.price;
        const parsedPrice =
          rawPrice !== undefined && rawPrice !== null
            ? parseFloat(rawPrice).toFixed(2)
            : "0.00";

                setSelectedProduct({
          id: prod.id,
          variantId: prod.variants?.[0]?.id || "",
          title: prod.title,
          image: prod.images?.[0]?.originalSrc || null,
          price: parsedPrice,
        });
        const totalInv = prod.totalInventory ?? prod.variants?.[0]?.inventoryQuantity ?? 1;
setIsProductOutOfStock(totalInv <= 0);

        if (!internalName) {
          setInternalName(`Offer - ${prod.title}`);
        }
      }
    } catch (err) {
      console.error("Resource picker error:", err);
    }
  };

    const handleRemoveProduct = () => {
    setSelectedProduct(null);
    setInternalName("");
    setIsProductOutOfStock(false);
  };


  const handleSelectExcludedProducts = async () => {
    try {
      const selected = await window.shopify.resourcePicker({
        type: "product",
        multiple: true,
        action: "select",
      });

      if (selected && selected.length > 0) {
        const mapped = selected.map((p) => ({
          id: p.id,
          title: p.title,
        }));

        setExcludedProducts((prev) => {
          const existingIds = new Set(prev.map((item) => item.id));
          const newOnes = mapped.filter((item) => !existingIds.has(item.id));
          return [...prev, ...newOnes];
        });
      }
    } catch (err) {
      console.error("Resource picker error:", err);
    }
  };

  const handleRemoveExcludedProduct = (idToRemove) => {
    setExcludedProducts((prev) => prev.filter((p) => p.id !== idToRemove));
  };

  const handleSelectTriggerProduct = async () => {
    try {
      const selected = await window.shopify.resourcePicker({
        type: "product",
        multiple: false,
        action: "select",
      });

      if (selected && selected.length > 0) {
        const prod = selected[0];
        setTriggerProduct({
          id: prod.id,
          title: prod.title,
          image: prod.images?.[0]?.originalSrc || null,
        });
      }
    } catch (err) {
      console.error("Resource picker error:", err);
    }
  };

  const handleRemoveTriggerProduct = () => {
    setTriggerProduct(null);
  };

    const handleDiscardClick = () => {
    // Solo pide confirmación si ya seleccionaste un producto o escribiste un título
    const hasStarted = selectedProduct !== null || internalName.trim() !== "";

    if (hasStarted) {
      setDiscardModalOpen(true);
    } else {
      navigate("/app");
    }
  };


  const handleConfirmDiscard = () => {
    setDiscardModalOpen(false);
    navigate("/app");
  };

  const handleSave = () => {
    if (!selectedProduct) return;

    const formData = new FormData();
    formData.append("name", internalName || selectedProduct.title);
    formData.append("title", internalName || selectedProduct.title);
    formData.append("productId", selectedProduct.id);
    formData.append("variantId", selectedProduct.variantId || "");
    formData.append("productTitle", selectedProduct.title);
    formData.append("productImage", selectedProduct.image || "");
    formData.append("productPrice", String(selectedProduct.price || "0.00"));
    formData.append("triggerType", triggerType);
    formData.append("hasDiscount", String(hasDiscount));

    if (hasDiscount) {
      formData.append("discountType", discountType);
      formData.append("discountValue", discountValue);
    }

    if (triggerType === "SPECIFIC_PRODUCT" && triggerProduct) {
      formData.append("triggerProductId", triggerProduct.id);
      formData.append("triggerProductTitle", triggerProduct.title);
    } else if (triggerType === "MIN_ORDER_VALUE") {
      formData.append("minCartValue", minCartValue);
    } else if (triggerType === "ALL_ORDERS") {
      formData.append("autoExcludePurchased", String(autoExcludePurchased));
      formData.append("excludedProducts", JSON.stringify(excludedProducts));
    }

    submit(formData, { method: "post" });
  };

  return (
    <Page
      title="Create Upsell Offer"
      backAction={{ content: "Offers", onAction: handleDiscardClick }}
      primaryAction={{
        content: "Save offer",
        onAction: handleSave,
        loading: isSaving,
        disabled: !selectedProduct,
      }}
      secondaryActions={[
        {
          content: "Discard",
          onAction: handleDiscardClick,
          disabled: isSaving,
        },
      ]}
    >
      <Layout>
        <Layout.Section>
          <BlockStack gap="500">
            {actionData?.error && (
              <Banner
                tone="warning"
                title="Plan limit reached"
                action={{
                  content: "View plans",
                  onAction: () => navigate("/app/pricing"),
                }}
              >
                <p>{actionData.error}</p>
              </Banner>
            )}

            {/* CARD 1: OFFER PRODUCT */}
            <Card>
              <BlockStack gap="400">
                <Text as="h2" variant="headingMd">
                  Offer Product
                </Text>

                {!selectedProduct ? (
                  <BlockStack gap="300">
                    <Text as="p" tone="subdued">
                      Select the product you want to offer to customers after checkout.
                    </Text>
                    <InlineStack>
                      <Button onClick={handleSelectProduct}>
                        Select product
                      </Button>
                    </InlineStack>
                  </BlockStack>
                ) : (
                  <BlockStack gap="400">
                    {isProductOutOfStock && (
                      <Banner tone="warning" title="Product is currently out of stock">
                        <p>
                          This product has 0 units in Shopify inventory. The offer will be saved as <strong>Out of stock</strong> and will not appear at checkout until inventory is added.
                        </p>
                      </Banner>
                    )}

                    <InlineStack align="space-between" blockAlign="center">
                      <InlineStack gap="300" blockAlign="center">
                        <Thumbnail
                          source={selectedProduct.image || ImageIcon}
                          alt={selectedProduct.title}
                          size="medium"
                        />
                        <BlockStack gap="050">
                          <Text as="p" variant="bodyMd" fontWeight="semibold">
                            {selectedProduct.title}
                          </Text>
                          <Text as="p" tone="subdued">
                            ${selectedProduct.price} USD
                          </Text>
                        </BlockStack>
                      </InlineStack>
                      <InlineStack gap="200" blockAlign="center">
                        <Button onClick={handleSelectProduct}>
                          Change product
                        </Button>
                        <Button onClick={handleRemoveProduct}>
                          Remove
                        </Button>
                      </InlineStack>
                    </InlineStack>

                    <TextField
                      label="Internal offer name"
                      value={internalName}
                      onChange={setInternalName}
                      autoComplete="off"
                      helpText="Only visible to you in the admin dashboard."
                    />
                  </BlockStack>
                )}
              </BlockStack>
            </Card>

            {/* CARD 2: DISCOUNT */}
            <Card>
              <BlockStack gap="400">
                <Text as="h2" variant="headingMd">
                  Discount
                </Text>

                <Checkbox
                  label="Offer a discount on this product"
                  checked={hasDiscount}
                  onChange={setHasDiscount}
                />

                {hasDiscount && (
                  <InlineStack gap="300">
                    <Box minWidth="160px">
                      <Select
                        label="Discount type"
                        options={[
                          { label: "Percentage off", value: "PERCENTAGE" },
                          { label: "Fixed amount off", value: "FIXED_AMOUNT" },
                        ]}
                        value={discountType}
                        onChange={setDiscountType}
                      />
                    </Box>
                    <Box minWidth="120px">
                      <TextField
                        label="Discount value"
                        type="number"
                        value={discountValue}
                        onChange={setDiscountValue}
                        prefix={discountType === "FIXED_AMOUNT" ? "$" : undefined}
                        suffix={discountType === "PERCENTAGE" ? "%" : "USD"}
                        autoComplete="off"
                      />
                    </Box>
                  </InlineStack>
                )}

                {selectedProduct && (
                  <Box
                    background="bg-surface-secondary"
                    padding="300"
                    borderRadius="200"
                    borderWidth="025"
                    borderColor="border"
                  >
                    <InlineStack align="space-between" blockAlign="center">
                      <Text variant="bodySm" tone="subdued">
                        Post-purchase offer price:
                      </Text>
                      <InlineStack gap="200" blockAlign="center">
                        {hasDiscount && savings > 0 && (
                          <Text variant="bodySm" tone="subdued" textDecorationLine="line-through">
                            ${originalPrice.toFixed(2)}
                          </Text>
                        )}
                        <Text variant="headingSm" fontWeight="bold">
                          ${finalPrice.toFixed(2)} USD
                        </Text>
                      </InlineStack>
                    </InlineStack>
                  </Box>
                )}
              </BlockStack>
            </Card>

            {/* CARD 3: DISPLAY RULES & TRIGGERS */}
            <Card>
              <BlockStack gap="400">
                <InlineStack align="space-between" blockAlign="center">
                  <Text as="h2" variant="headingMd">
                    Display Rules & Triggers
                  </Text>
                  {isFreePlan && <Badge tone="info">Free: All orders only</Badge>}
                </InlineStack>

                <BlockStack gap="400">
                  {/* OPCIÓN 1: All orders */}
                  <BlockStack gap="200">
                    <RadioButton
                      label="All orders"
                      helpText="Show this offer on every checkout completion across the store."
                      checked={triggerType === "ALL_ORDERS"}
                      id="trigger_all_orders"
                      name="triggerType"
                      onChange={() => setTriggerType("ALL_ORDERS")}
                    />

                    {triggerType === "ALL_ORDERS" && (
                      <Box paddingInlineStart="600">
                        <BlockStack gap="300">
                          {activeUniversalOffer && (
                            <Banner tone="warning" title="Active universal offer exists">
                              <p>
                                Only one universal offer can be active at a time. Another universal offer (
                                <strong>{activeUniversalOffer.productTitle || activeUniversalOffer.name}</strong>
                                ) is currently active. Saving this offer will automatically pause it.
                              </p>
                            </Banner>
                          )}

                          <Checkbox
                            label="Automatically exclude if the customer already purchased this offer product"
                            helpText="Prevents offering the same item twice in the same order."
                            checked={autoExcludePurchased}
                            onChange={setAutoExcludePurchased}
                          />

                          <Checkbox
                            label="Exclude specific products"
                            helpText="Do not show this offer if any selected products are in the cart."
                            checked={enableExclusions}
                            onChange={(val) => {
                              setEnableExclusions(val);
                              if (!val) setExcludedProducts([]);
                            }}
                          />

                          {enableExclusions && (
                            <BlockStack gap="200">
                              <InlineStack gap="200">
                                <Button onClick={handleSelectExcludedProducts}>
                                  Select products to exclude
                                </Button>
                              </InlineStack>
                              {excludedProducts.length > 0 && (
                                <BlockStack gap="150">
                                  {excludedProducts.map((p) => (
                                    <InlineStack
                                      key={p.id}
                                      align="space-between"
                                      blockAlign="center"
                                    >
                                      <Text variant="bodySm">{p.title}</Text>
                                      <Button
                                        variant="plain"
                                        tone="critical"
                                        onClick={() => handleRemoveExcludedProduct(p.id)}
                                      >
                                        Remove
                                      </Button>
                                    </InlineStack>
                                  ))}
                                </BlockStack>
                              )}
                            </BlockStack>
                          )}
                        </BlockStack>
                      </Box>
                    )}
                  </BlockStack>

                  {/* OPCIÓN 2: Specific product */}
                  <BlockStack gap="200">
                    <RadioButton
                      label="Specific product trigger"
                      helpText="Show this upsell only when a customer buys a specific product."
                      checked={triggerType === "SPECIFIC_PRODUCT"}
                      id="trigger_specific_product"
                      name="triggerType"
                      disabled={isFreePlan}
                      onChange={() => setTriggerType("SPECIFIC_PRODUCT")}
                    />

                    {triggerType === "SPECIFIC_PRODUCT" && !isFreePlan && (
                      <Box paddingInlineStart="600">
                        <BlockStack gap="300">
                          <Banner tone="info">
                            <p>
                              Priority: Specific product → Minimum cart value → All orders. If multiple active offers match the same order, only the highest-priority one is shown.
                            </p>
                          </Banner>

                          {!triggerProduct ? (
                            <BlockStack gap="200">
                              <Text variant="bodySm" tone="subdued">
                                Choose which product purchase triggers this upsell offer.
                              </Text>
                              <InlineStack>
                                <Button onClick={handleSelectTriggerProduct}>
                                  Select trigger product
                                </Button>
                              </InlineStack>
                            </BlockStack>
                          ) : (
                            <BlockStack gap="200">
                              <InlineStack align="space-between" blockAlign="center">
                                <InlineStack gap="300" blockAlign="center">
                                  <Thumbnail
                                    source={triggerProduct.image || ImageIcon}
                                    alt={triggerProduct.title}
                                    size="small"
                                  />
                                  <Text variant="bodyMd" fontWeight="semibold">
                                    Trigger: {triggerProduct.title}
                                  </Text>
                                </InlineStack>
                                <InlineStack gap="200">
                                  <Button onClick={handleSelectTriggerProduct}>
                                    Change trigger
                                  </Button>
                                  <Button onClick={handleRemoveTriggerProduct}>
                                    Remove
                                  </Button>
                                </InlineStack>
                              </InlineStack>

                              {conflictingProductOffer && (
                                <Banner tone="warning" title="Trigger product already in use">
                                  <p>
                                    An active offer (
                                    <strong>{conflictingProductOffer.productTitle || conflictingProductOffer.name}</strong>
                                    ) is already triggered by <strong>{triggerProduct.title}</strong>. Saving this offer will automatically pause it.
                                  </p>
                                </Banner>
                              )}
                            </BlockStack>
                          )}
                        </BlockStack>
                      </Box>
                    )}
                  </BlockStack>

                  {/* OPCIÓN 3: Minimum cart value */}
                  <BlockStack gap="200">
                    <RadioButton
                      label="Minimum cart value"
                      helpText="Show this offer only when order total reaches a specific amount."
                      checked={triggerType === "MIN_ORDER_VALUE"}
                      id="trigger_min_cart"
                      name="triggerType"
                      disabled={isFreePlan}
                      onChange={() => setTriggerType("MIN_ORDER_VALUE")}
                    />

                    {triggerType === "MIN_ORDER_VALUE" && !isFreePlan && (
                      <Box paddingInlineStart="600">
                        <BlockStack gap="300">
                            <Banner tone="info">
                            <p>
                              Priority: Specific product → Minimum cart value → All orders. If multiple minimum cart offers match, the highest threshold is shown.
                            </p>
                          </Banner>
                          <Box maxWidth="220px">
                            <TextField
                              label="Minimum cart subtotal ($)"
                              type="number"
                              value={minCartValue}
                              onChange={setMinCartValue}
                              prefix="$"
                              autoComplete="off"
                              helpText={`Show this offer only when cart total is $${minCartValue || "0"} or more.`}
                            />
                          </Box>

                          {conflictingMinValOffer && (
                            <Banner tone="warning" title="Duplicate threshold">
                              <p>
                                An active offer (
                                <strong>{conflictingMinValOffer.productTitle || conflictingMinValOffer.name}</strong>
                                ) already has a minimum threshold of ${conflictingMinValOffer.minCartValue}. Saving this offer will automatically pause it.
                              </p>
                            </Banner>
                          )}
                        </BlockStack>
                      </Box>
                    )}
                  </BlockStack>
                </BlockStack>
              </BlockStack>
            </Card>
          </BlockStack>
        </Layout.Section>
      </Layout>

      {/* MODAL DE CONFIRMACIÓN AL DESCARTAR */}
      <Modal
        open={discardModalOpen}
        onClose={() => setDiscardModalOpen(false)}
        title="Discard unsaved changes?"
        primaryAction={{
          content: "Discard changes",
          destructive: true,
          onAction: handleConfirmDiscard,
        }}
        secondaryActions={[
          {
            content: "Continue editing",
            onAction: () => setDiscardModalOpen(false),
          },
        ]}
      >
        <Modal.Section>
          <Text as="p">
            You have unsaved changes. If you discard now, your configuration will be lost.
          </Text>
        </Modal.Section>
      </Modal>
    </Page>
  );
}
