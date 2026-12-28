import { useState, useEffect } from "react";
import { json } from "@remix-run/node";
import {
  useLoaderData,
  useSubmit,
  useActionData,
  useNavigation,
} from "@remix-run/react";
import {
  Page,
  Layout,
  Card,
  Text,
  BlockStack,
  InlineStack,
  Checkbox,
  Button,
  Badge,
  Banner,
  Divider,
} from "@shopify/polaris";
import { authenticate } from "../shopify.server";
import prisma from "../db.server";

export const loader = async ({ request }) => {
  const { session } = await authenticate.admin(request);
  const shop = session.shop;

  let skipOutOfStock = true;

  try {
    const stockSetting = await prisma.setting.findUnique({
      where: { shop_key: { shop, key: "skip_out_of_stock" } },
    });
    if (stockSetting) {
      skipOutOfStock = stockSetting.value === "true";
    }
  } catch (e) {
    console.error("Error loading settings:", e);
  }

  return json({
    shop,
    skipOutOfStock,
  });
};

export const action = async ({ request }) => {
  const { session } = await authenticate.admin(request);
  const shop = session.shop;
  const formData = await request.formData();

  const skipOutOfStock = formData.get("skipOutOfStock") === "true";

  try {
    await prisma.setting.upsert({
      where: { shop_key: { shop, key: "skip_out_of_stock" } },
      update: { value: String(skipOutOfStock) },
      create: { shop, key: "skip_out_of_stock", value: String(skipOutOfStock) },
    });

    return json({ ok: true, success: true });
  } catch (e) {
    console.error("Error saving settings:", e);
    return json(
      { ok: false, error: "Failed to save settings" },
      { status: 500 }
    );
  }
};

export default function SettingsPage() {
  const { shop = "", skipOutOfStock: initialStock = true } = useLoaderData();

  const actionData = useActionData();
  const submit = useSubmit();
  const navigation = useNavigation();
  const isSaving = navigation.state === "submitting";

  const [skipOutOfStock, setSkipOutOfStock] = useState(initialStock);
  const [showSuccess, setShowSuccess] = useState(false);

  useEffect(() => {
    if (actionData?.success) {
      setShowSuccess(true);
      const timer = setTimeout(() => setShowSuccess(false), 4000);
      return () => clearTimeout(timer);
    }
  }, [actionData]);

  const handleSave = () => {
    const formData = new FormData();
    formData.append("skipOutOfStock", String(skipOutOfStock));
    submit(formData, { method: "post" });
  };

  const checkoutSettingsUrl = shop
    ? `https://${shop}/admin/settings/checkout`
    : "https://admin.shopify.com/settings/checkout";

  return (
    <Page
      title="Settings"
      subtitle="Connect AfterCart to your checkout and manage store-wide offer rules"
      backAction={{ content: "Offers", url: "/app" }}
      primaryAction={{
        content: "Save settings",
        onAction: handleSave,
        loading: isSaving,
      }}
    >
      <Layout>
        {showSuccess && (
          <Layout.Section>
            <Banner
              title="Settings saved successfully"
              tone="success"
              onDismiss={() => setShowSuccess(false)}
            />
          </Layout.Section>
        )}

        {actionData?.error && (
          <Layout.Section>
            <Banner title={actionData.error} tone="critical" />
          </Layout.Section>
        )}

        <Layout.AnnotatedSection
          title="Checkout Integration"
          description="Turn AfterCart on or off for your entire store inside Shopify Checkout settings."
        >
          <Card padding="400">
            <BlockStack gap="300">
              <InlineStack align="space-between" blockAlign="center">
                <BlockStack gap="050">
                  <Text as="p" variant="bodyMd" fontWeight="semibold">
                    Shopify Post-Purchase Page
                  </Text>
                  <Text as="p" variant="bodySm" tone="subdued">
                    Only one post-purchase app can be active at a time in Shopify.
                  </Text>
                </BlockStack>
                <Badge>Store setting</Badge>
              </InlineStack>
              <Divider />
              <BlockStack gap="200">
                <Text as="p" variant="bodySm" tone="subdued">
                  1. Click below to open Shopify Checkout settings in a new tab.
                  <br />
                  2. Scroll down to <strong>Post-purchase page</strong> and
                  select <strong>AfterCart</strong> (or disable it to turn off
                  all offers).
                  <br />
                  3. Click <strong>Save</strong> in Shopify.
                </Text>
                <InlineStack align="start">
                  <Button
                    variant="secondary"
                    url={checkoutSettingsUrl}
                    target="_blank"
                  >
                    Open Shopify Checkout Settings
                  </Button>
                </InlineStack>
              </BlockStack>
            </BlockStack>
          </Card>
        </Layout.AnnotatedSection>

        <Layout.AnnotatedSection
          title="Inventory & Eligibility"
          description="Prevent customers from seeing offers for products that cannot be fulfilled."
        >
          <Card padding="400">
            <Checkbox
              label="Automatically skip offer if product is out of stock"
              checked={skipOutOfStock}
              onChange={setSkipOutOfStock}
              helpText="Checks live Shopify inventory so out-of-stock products are marked and skipped automatically."
            />
          </Card>
        </Layout.AnnotatedSection>

        <Layout.AnnotatedSection
          title="Offer Priority"
          description="How AfterCart decides which offer to display when more than one active offer matches an order."
        >
          <Card padding="400">
            <BlockStack gap="200">
              <Text as="p" variant="bodyMd" fontWeight="semibold">
                Specific product → Minimum cart value → All orders
              </Text>
              <Text as="p" variant="bodySm" tone="subdued">
                Only one offer is shown per order. To pause or activate
                individual offers, use the buttons on the Offers dashboard.
              </Text>
            </BlockStack>
          </Card>
        </Layout.AnnotatedSection>
      </Layout>
    </Page>
  );
}
