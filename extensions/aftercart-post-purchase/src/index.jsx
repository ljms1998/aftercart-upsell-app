import React, { useState, useEffect } from "react";
import {
  extend,
  render,
  useExtensionInput,
  BlockStack,
  Button,
  CalloutBanner,
  Heading,
  Image,
  Layout,
  TextBlock,
  TextContainer,
  View,
} from "@shopify/post-purchase-ui-extensions-react";

const APP_URL = "https://aftercart-upsell-app.onrender.com";

const getPurchasePayload = (inputData) => ({
  shop: inputData?.shop?.domain || "",
  referenceId:
    inputData?.initialPurchase?.referenceId || inputData?.token || null,
  lineItems: inputData?.initialPurchase?.lineItems || [],
  totalPrice:
    inputData?.initialPurchase?.totalPriceSet?.shopMoney?.amount ||
    inputData?.initialPurchase?.subtotalPriceSet?.shopMoney?.amount ||
    null,
});

extend("Checkout::PostPurchase::ShouldRender", async ({ inputData, storage }) => {
  try {
    const res = await fetch(`${APP_URL}/api/offer`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(getPurchasePayload(inputData)),
    });
    const data = await res.json();
    if (data?.offer) {
      await storage.update(data.offer);
      return { render: true };
    }
  } catch (err) {
    console.error("ShouldRender error:", err);
  }
  return { render: false };
});

render("Checkout::PostPurchase::Render", () => <App />);

export function App() {
  const { inputData, applyChangeset, done } = useExtensionInput();
  const [loading, setLoading] = useState(false);
  const [errorMessage, setErrorMessage] = useState("");
  const [offer, setOffer] = useState(inputData?.storage?.initialData || null);

  const currencyCode =
    inputData?.initialPurchase?.totalPriceSet?.shopMoney?.currencyCode ||
    inputData?.initialPurchase?.subtotalPriceSet?.shopMoney?.currencyCode ||
    "USD";

  const shop = inputData?.shop?.domain || "";

  useEffect(() => {
    if (offer) return;

    fetch(`${APP_URL}/api/offer`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(getPurchasePayload(inputData)),
    })
      .then((res) => res.json())
      .then((data) => {
        if (data?.offer) {
          setOffer(data.offer);
        }
      })
      .catch((err) => console.error("Error loading offer:", err));
  }, [offer, inputData]);

  if (!offer) {
    return null;
  }

  const originalPrice = Number(offer.productPrice || 0);
  const discountVal = Number(offer.discountValue || 0);
  const discountedPrice =
    offer.discountType === "PERCENTAGE"
      ? Math.max(0, originalPrice * (1 - discountVal / 100))
      : Math.max(0, originalPrice - discountVal);

  const handleAccept = async () => {
    setLoading(true);
    setErrorMessage("");

    try {
      const referenceId =
        inputData?.initialPurchase?.referenceId || inputData?.token;
      const lineItemVariant =
        inputData?.initialPurchase?.lineItems?.[0]?.variant?.id;
      const targetVariant = offer.variantId || lineItemVariant;
      const cleanVariantId = String(targetVariant || "").replace(/\D/g, "");

      if (!referenceId) {
        throw new Error("Order reference ID could not be detected.");
      }
      if (!cleanVariantId) {
        throw new Error("Product variant could not be detected.");
      }

      const response = await fetch(`${APP_URL}/api/sign-changeset`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          shop,
          referenceId,
          variantId: cleanVariantId,
          offerId: offer.id,
          offerTitle: offer.productTitle,
          intent: "accept",
        }),
      });

      const data = await response.json();
      if (!data?.token) {
        throw new Error(
          data?.error || "The server did not return a signed offer token."
        );
      }

      const result = await applyChangeset(data.token);

      if (result?.status === "processed" || result?.status === "PROCESSED") {
        await done();
      } else {
        const errorDetail =
          result?.errors?.map((e) => e.message).join(", ") ||
          result?.status ||
          "Declined by Shopify";
        throw new Error(`Shopify could not add this item: ${errorDetail}`);
      }
    } catch (error) {
      console.error("Error processing offer:", error);
      setErrorMessage(error.message || "Unable to process this offer.");
    } finally {
      setLoading(false);
    }
  };

  return (
    <BlockStack spacing="loose">
      <CalloutBanner title={offer.headline || "Exclusive post-purchase offer"}>
        {offer.description ||
          "Limited-time offer added to your order with zero extra shipping fee."}
      </CalloutBanner>

      {errorMessage ? (
        <CalloutBanner title="Unable to add offer">{errorMessage}</CalloutBanner>
      ) : null}

      <Layout
        maxInlineSize={0.95}
        media={[
          { viewportSize: "small", sizes: [1, 30, 1] },
          { viewportSize: "medium", sizes: [300, 30, 0.5] },
          { viewportSize: "large", sizes: [400, 30, 0.33] },
        ]}
      >
        <View>
          {offer.productImage ? (
            <Image
              source={offer.productImage}
              description={offer.productTitle}
            />
          ) : (
            <View />
          )}
        </View>
        <View />
        <BlockStack spacing="xloose">
          <TextContainer>
            <Heading>{offer.productTitle}</Heading>
            <TextBlock>
              Special price: {discountedPrice.toFixed(2)} {currencyCode} (
              {discountVal}
              {offer.discountType === "PERCENTAGE"
                ? "% OFF"
                : ` ${currencyCode} OFF`}
              )
            </TextBlock>
            <TextBlock>
              Regular price: {originalPrice.toFixed(2)} {currencyCode}. Ships
              directly with your order with zero extra shipping cost.
            </TextBlock>
          </TextContainer>

          <Button submit loading={loading} onPress={handleAccept}>
            {offer.acceptButton || "Add to my order • 1-Click"}
          </Button>

          <Button
            plain
            onPress={async () => {
              try {
                const referenceId =
                  inputData?.initialPurchase?.referenceId ||
                  inputData?.token ||
                  String(Date.now());
                await fetch(`${APP_URL}/api/sign-changeset`, {
                  method: "POST",
                  headers: { "Content-Type": "application/json" },
                  body: JSON.stringify({
                    shop,
                    intent: "decline",
                    referenceId,
                    offerId: offer.id,
                    offerTitle: offer.productTitle,
                  }),
                });
              } catch (e) {}
              await done();
            }}
          >
            {offer.declineButton || "No thanks, complete my purchase"}
          </Button>
        </BlockStack>
      </Layout>
    </BlockStack>
  );
}
