import { useState } from "react";
import { json, redirect } from "@remix-run/node";
import { useLoaderData, useSubmit, useNavigation, useNavigate } from "@remix-run/react";
import {
  Page,
  Layout,
  Card,
  BlockStack,
  InlineStack,
  Text,
  TextField,
  Button,
  Banner,
  Thumbnail,
  Checkbox,
  RadioButton,
  Select,
  Box,
  Badge,
  Modal,
} from "@shopify/polaris";
import { authenticate } from "../shopify.server";
import prisma from "../db.server";

export const loader = async ({ request, params }) => {
  try {
    await authenticate.admin(request);
  } catch (e) {}

  const offer = await prisma.offer.findUnique({
    where: { id: params.id },
  });

  if (!offer) {
    throw new Response("Offer Not Found", { status: 404 });
  }

  let currentPlan = "free";
  let activeUniversalOffer = null;
  let activeProductOffers = [];
  let activeMinCartOffers = [];

  try {
    const setting = await prisma.setting.findFirst({
      where: { key: "plan" },
    });
    if (setting?.value) {
      currentPlan = setting.value;
    }

    activeUniversalOffer = await prisma.offer.findFirst({
      where: {
        id: { not: params.id },
        status: { in: ["ACTIVE", "active"] },
        triggerType: "ALL_ORDERS",
      },
      select: {
        id: true,
        name: true,
        productTitle: true,
      },
    });

    activeProductOffers = await prisma.offer.findMany({
      where: {
        id: { not: params.id },
        status: { in: ["ACTIVE", "active"] },
        triggerType: "SPECIFIC_PRODUCT",
      },
      select: {
        id: true,
        name: true,
        productTitle: true,
        triggerProductId: true,
        triggerProductTitle: true,
      },
    });

    activeMinCartOffers = await prisma.offer.findMany({
      where: {
        id: { not: params.id },
        status: { in: ["ACTIVE", "active"] },
        triggerType: "MIN_ORDER_VALUE",
      },
      select: {
        id: true,
        name: true,
        productTitle: true,
        minCartValue: true,
      },
    });
  } catch (e) {
    console.error("Error loading offer context:", e);
  }

  return json({
    offer,
    currentPlan,
    activeUniversalOffer,
    activeProductOffers,
    activeMinCartOffers,
  });
};

export const action = async ({ request, params }) => {
  try {
    await authenticate.admin(request);
  } catch (e) {}

  const formData = await request.formData();
  const intent = formData.get("intent");

  if (intent === "delete") {
    await prisma.offer.delete({
      where: { id: params.id },
    });
    return redirect("/app");
  }

  const title = formData.get("title") || "";
  const status = formData.get("status") || "ACTIVE";
  const hasDiscount = formData.get("hasDiscount") === "true";
  const discountType = formData.get("discountType") || "PERCENTAGE";
  const discountValue = parseInt(formData.get("discountValue") || "0", 10);
  const productId = formData.get("productId") || "";
  const variantId = formData.get("variantId") || "";
  const productTitle = formData.get("productTitle") || "";
  const productPrice = String(formData.get("productPrice") || "0.00");
  const productImage = formData.get("productImage") || "";
  const triggerType = formData.get("triggerType") || "ALL_ORDERS";
  const triggerProductId = formData.get("triggerProductId") || null;
  const triggerProductTitle = formData.get("triggerProductTitle") || null;
  const minCartValue = formData.get("minCartValue")
    ? parseFloat(formData.get("minCartValue"))
    : null;
  const autoExcludePurchased = formData.get("autoExcludePurchased") === "true";
  const excludedProducts = formData.get("excludedProducts") || "[]";

    const cleanId = (val) => String(val || "").replace(/\D/g, "");

  if (status === "ACTIVE" || status === "active") {
    if (triggerType === "ALL_ORDERS") {
      await prisma.offer.updateMany({
        where: {
          id: { not: params.id },
          triggerType: "ALL_ORDERS",
          status: { in: ["ACTIVE", "active"] },
        },
        data: { status: "PAUSED" },
      });
    } else if (triggerType === "SPECIFIC_PRODUCT" && triggerProductId) {
      const targetNumericId = cleanId(triggerProductId);
      const sameTypeActive = await prisma.offer.findMany({
        where: {
          id: { not: params.id },
          triggerType: "SPECIFIC_PRODUCT",
          status: { in: ["ACTIVE", "active"] },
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
          id: { not: params.id },
          triggerType: "MIN_ORDER_VALUE",
          minCartValue,
          status: { in: ["ACTIVE", "active"] },
        },
        data: { status: "PAUSED" },
      });
    }
  }


  await prisma.offer.update({
    where: { id: params.id },
    data: {
      name: title.trim() || productTitle,
      title: title.trim() || productTitle,
      status: status.toUpperCase(),
      productId,
      variantId,
      productTitle,
      productPrice,
      productImage,
      discountType: hasDiscount ? discountType : "PERCENTAGE",
      discountValue: hasDiscount ? discountValue : 0,
      triggerType,
      triggerProductId,
      triggerProductTitle,
      minCartValue,
      autoExcludePurchased,
      excludedProducts,
    },
  });

  return redirect("/app");
};

export default function EditOffer() {
  const {
    offer,
    currentPlan,
    activeUniversalOffer,
    activeProductOffers,
    activeMinCartOffers,
  } = useLoaderData();

  const submit = useSubmit();
  const navigation = useNavigation();
  const navigate = useNavigate();
  const isSaving = navigation.state === "submitting";

  const isFreePlan = currentPlan === "free";

  const [title, setTitle] = useState(offer.title || offer.name || "");
  const [status, setStatus] = useState(
    offer.status === "ACTIVE" || offer.status === "active" ? "ACTIVE" : "PAUSED"
  );
  const [product, setProduct] = useState({
    id: offer.productId,
    variantId: offer.variantId || "",
    title: offer.productTitle,
    price: offer.productPrice,
    image: offer.productImage,
  });

  const [hasDiscount, setHasDiscount] = useState(
    Boolean(offer.hasDiscount ?? (offer.discountValue && offer.discountValue > 0))
  );
  const [discountType, setDiscountType] = useState(offer.discountType || "PERCENTAGE");
  const [discountValue, setDiscountValue] = useState(String(offer.discountValue ?? 10));

  const [triggerType, setTriggerType] = useState(offer.triggerType || "ALL_ORDERS");
  const [triggerProduct, setTriggerProduct] = useState(
    offer.triggerProductId
      ? {
          id: offer.triggerProductId,
          title: offer.triggerProductTitle || "Selected Product",
        }
      : null
  );
  const [minCartValue, setMinCartValue] = useState(
    offer.minCartValue ? String(offer.minCartValue) : "50"
  );
  const [autoExcludePurchased, setAutoExcludePurchased] = useState(
    Boolean(offer.autoExcludePurchased)
  );

  let initialExcluded = [];
  try {
    initialExcluded = offer.excludedProducts
      ? JSON.parse(offer.excludedProducts)
      : [];
  } catch (e) {
    initialExcluded = [];
  }
  const [enableExclusions, setEnableExclusions] = useState(initialExcluded.length > 0);
  const [excludedProducts, setExcludedProducts] = useState(initialExcluded);

  const [discardModalOpen, setDiscardModalOpen] = useState(false);
  const [deleteModalOpen, setDeleteModalOpen] = useState(false);

  // Cálculo de precio en vivo
  const numDiscount = parseFloat(discountValue) || 0;
  const originalPrice = parseFloat(product?.price) || 0;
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

    const conflictingProductOffer =
    triggerType === "SPECIFIC_PRODUCT" && triggerProduct
      ? activeProductOffers.find((o) => {
          const a = String(o.triggerProductId || "").replace(/\D/g, "");
          const b = String(triggerProduct.id || "").replace(/\D/g, "");
          return Boolean(a) && a === b;
        })
      : null;


  const parsedMinVal = parseFloat(minCartValue);
  const conflictingMinValOffer =
    triggerType === "MIN_ORDER_VALUE" && !isNaN(parsedMinVal)
      ? activeMinCartOffers.find((o) => Number(o.minCartValue) === parsedMinVal)
      : null;

   const handleSelectProduct = async () => {
    try {
      if (window?.shopify?.resourcePicker) {
        const selection = await window.shopify.resourcePicker({
          type: "product",
          multiple: false,
          action: "select",
        });

        if (selection && selection.length > 0) {
          const prod = selection[0];
          const variant = prod.variants?.[0];

          // Revisa si el producto o sus variantes tienen 0 disponibles en Shopify
          const inventoryCount =
            typeof prod.totalInventory === "number"
              ? prod.totalInventory
              : variant && typeof variant.inventoryQuantity === "number"
              ? variant.inventoryQuantity
              : null;

          const zeroStock = inventoryCount !== null && inventoryCount <= 0;

          setProduct({
            id: prod.id,
            variantId: variant?.id || "",
            title: prod.title,
            image: prod.images?.[0]?.originalSrc || null,
            price: variant ? variant.price : "0.00",
            totalInventory: inventoryCount,
          });

          // Si no tiene stock, se pasa automáticamente a pausada
          if (zeroStock) {
            setStatus("PAUSED");
          }

          if (!title) {
            setTitle(prod.title);
          }
        }
      }
    } catch (err) {
      console.error("Resource picker error:", err);
    }
  };

  const handleSelectTriggerProduct = async () => {
    try {
      if (window?.shopify?.resourcePicker) {
        const selection = await window.shopify.resourcePicker({
          type: "product",
          multiple: false,
          action: "select",
        });

        if (selection && selection.length > 0) {
          const prod = selection[0];
          setTriggerProduct({
            id: prod.id,
            title: prod.title,
            image: prod.images?.[0]?.originalSrc || null,
          });
        }
      }
    } catch (err) {
      console.error("Resource picker error:", err);
    }
  };

  const handleSelectExcluded = async () => {
    try {
      if (window?.shopify?.resourcePicker) {
        const selection = await window.shopify.resourcePicker({
          type: "product",
          multiple: true,
          action: "select",
        });

        if (selection && selection.length > 0) {
          const newlySelected = selection.map((p) => ({
            id: p.id,
            title: p.title,
          }));
          const existingIds = new Set(excludedProducts.map((p) => p.id));
          const merged = [
            ...excludedProducts,
            ...newlySelected.filter((p) => !existingIds.has(p.id)),
          ];
          setExcludedProducts(merged);
        }
      }
    } catch (err) {
      console.error("Resource picker error:", err);
    }
  };

  const handleRemoveExcluded = (id) => {
    setExcludedProducts((prev) => prev.filter((p) => p.id !== id));
  };

      const handleDiscardClick = () => {
    // 1. Valores originales exactos tal como se cargaron
    const initialStatus = offer.status === "ACTIVE" || offer.status === "active" ? "ACTIVE" : "PAUSED";
    const initialHasDiscount = Boolean(offer.hasDiscount ?? (offer.discountValue && offer.discountValue > 0));
    const initialMinCart = offer.minCartValue ? String(offer.minCartValue) : "50";

    // 2. Compara si realmente se modificó algo
    const hasChanges =
      title !== (offer.title || offer.name || "") ||
      status !== initialStatus ||
      product?.id !== offer.productId ||
      hasDiscount !== initialHasDiscount ||
      (hasDiscount && discountType !== (offer.discountType || "PERCENTAGE")) ||
      (hasDiscount && String(discountValue) !== String(offer.discountValue ?? 10)) ||
      triggerType !== (offer.triggerType || "ALL_ORDERS") ||
      (triggerProduct?.id || null) !== (offer.triggerProductId || null) ||
      (triggerType === "MIN_ORDER_VALUE" && String(minCartValue) !== initialMinCart) ||
      autoExcludePurchased !== Boolean(offer.autoExcludePurchased) ||
      excludedProducts.length !== initialExcluded.length;

    // 3. Si hubo cambios pide confirmación; si no tocaste nada sale directo sin cartel
    if (hasChanges) {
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
    const isOutOfStock = Boolean(
      product?.totalInventory !== undefined &&
      product?.totalInventory !== null &&
      product.totalInventory <= 0
    );

    // Si no está agotado, se guarda activa directamente
    const finalStatus = isOutOfStock ? "PAUSED" : "ACTIVE";

    const formData = new FormData();
    formData.append("title", title || product.title);
    formData.append("status", finalStatus);
    formData.append("productId", product.id);
    formData.append("variantId", product.variantId || "");
    formData.append("productTitle", product.title);
    formData.append("productPrice", product.price);
    formData.append("productImage", product.image || "");

    formData.append("hasDiscount", String(hasDiscount));
    if (hasDiscount) {
      formData.append("discountType", discountType);
      formData.append("discountValue", discountValue);
    }

    formData.append("triggerType", triggerType);
    if (triggerType === "SPECIFIC_PRODUCT" && triggerProduct) {
      formData.append("triggerProductId", triggerProduct.id);
      formData.append("triggerProductTitle", triggerProduct.title);
    } else if (triggerType === "MIN_ORDER_VALUE") {
      formData.append("minCartValue", minCartValue);
    }

    formData.append("autoExcludePurchased", String(autoExcludePurchased));
    formData.append("excludedProducts", JSON.stringify(excludedProducts));

    submit(formData, { method: "post" });

    if (window?.shopify?.toast) {
      window.shopify.toast.show("Offer updated");
    }
  };



  const handleConfirmDelete = () => {
    const formData = new FormData();
    formData.append("intent", "delete");
    submit(formData, { method: "post" });
  };

  return (
    <Page
      title={title || product.title || "Edit Offer"}
      backAction={{ content: "Offers", onAction: handleDiscardClick }}
      primaryAction={{
        content: "Save offer",
        onAction: handleSave,
        loading: isSaving,
        disabled: !product.id,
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
            {/* CARD 0: STATUS */}
            <Card>
              <BlockStack gap="300">
                <Text variant="headingMd" as="h2">
                  Offer Status
                </Text>
                <InlineStack align="space-between" blockAlign="center">
                  <Text variant="bodyMd" tone="subdued">
                    Control whether this offer is active in your checkout flow.
                  </Text>
                  <Select
                    label=""
                    labelHidden
                    options={[
                      { label: "Active", value: "ACTIVE" },
                      { label: "Paused", value: "PAUSED" },
                    ]}
                    value={status}
                    onChange={setStatus}
                  />
                </InlineStack>
              </BlockStack>
            </Card>

            {/* CARD 1: OFFER PRODUCT */}
            <Card>
              <BlockStack gap="400">
                <Text variant="headingMd" as="h2">
                  Offer Product
                </Text>

                <InlineStack align="space-between" blockAlign="center">
                  <InlineStack gap="300" blockAlign="center">
                    <Thumbnail
                      source={
                        product.image ||
                        "https://cdn.shopify.com/s/files/1/0533/2089/files/placeholder-images-product-1_large.png"
                      }
                      alt={product.title}
                      size="large"
                    />
                    <BlockStack gap="100">
                      <Text variant="bodyMd" fontWeight="semibold">
                        {product.title}
                      </Text>
                      <Text variant="bodySm" tone="subdued">
                        Base price: ${parseFloat(product.price || 0).toFixed(2)} USD
                      </Text>
                    </BlockStack>
                  </InlineStack>

                  <Button onClick={handleSelectProduct}>Change product</Button>
                </InlineStack>

                <TextField
                  label="Internal offer name (optional)"
                  value={title}
                  onChange={setTitle}
                  placeholder={product.title}
                  helpText="Only visible to you in the dashboard."
                  autoComplete="off"
                />
              </BlockStack>
            </Card>

            {/* CARD 2: DISCOUNT */}
            <Card>
              <BlockStack gap="400">
                <Text variant="headingMd" as="h2">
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

                {/* Previsualización del precio en vivo */}
                {product?.id && (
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
                  <Text variant="headingMd" as="h2">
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
                          {status === "ACTIVE" && activeUniversalOffer && (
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
                                <Button onClick={handleSelectExcluded}>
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
                                        onClick={() => handleRemoveExcluded(p.id)}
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
                              <div>
                                <Button onClick={handleSelectTriggerProduct}>
                                  Select trigger product
                                </Button>
                              </div>
                            </BlockStack>
                          ) : (
                            <BlockStack gap="200">
                              <InlineStack align="space-between" blockAlign="center">
                                <InlineStack gap="300" blockAlign="center">
                                  <Thumbnail
                                    source={
                                      triggerProduct.image ||
                                      "https://cdn.shopify.com/s/files/1/0533/2089/files/placeholder-images-product-1_large.png"
                                    }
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
                                  <Button
                                    variant="secondary"
                                    onClick={() => setTriggerProduct(null)}
                                  >
                                    Remove
                                  </Button>
                                </InlineStack>
                              </InlineStack>

                              {status === "ACTIVE" && conflictingProductOffer && (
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

                          {status === "ACTIVE" && conflictingMinValOffer && (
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

            {/* CARD 4: DANGER ZONE (DELETE) */}
            <Card>
              <BlockStack gap="300">
                <Text variant="headingMd" as="h2">
                  Danger zone
                </Text>
                <InlineStack align="space-between" blockAlign="center">
                  <Text variant="bodyMd" tone="subdued">
                    Permanently remove this upsell offer and its settings from your store.
                  </Text>
                  <Button
                    tone="critical"
                    onClick={() => setDeleteModalOpen(true)}
                  >
                    Delete offer
                  </Button>
                </InlineStack>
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
            You have unsaved changes. If you discard now, your configuration will revert to the last saved state.
          </Text>
        </Modal.Section>
      </Modal>

      {/* MODAL DE CONFIRMACIÓN PARA ELIMINAR */}
      <Modal
        open={deleteModalOpen}
        onClose={() => setDeleteModalOpen(false)}
        title="Delete this offer?"
        primaryAction={{
          content: "Delete offer",
          destructive: true,
          onAction: handleConfirmDelete,
        }}
        secondaryActions={[
          {
            content: "Cancel",
            onAction: () => setDeleteModalOpen(false),
          },
        ]}
      >
        <Modal.Section>
          <Text as="p">
            Are you sure you want to delete this offer? This action cannot be undone.
          </Text>
        </Modal.Section>
      </Modal>
    </Page>
  );
}
