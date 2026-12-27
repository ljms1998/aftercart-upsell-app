export default function PrivacyPolicy() {
  return (
    <main
      style={{
        maxWidth: "720px",
        margin: "48px auto",
        padding: "0 24px",
        fontFamily:
          '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif',
        color: "#111827",
        lineHeight: 1.6,
      }}
    >
      <h1 style={{ fontSize: "28px", marginBottom: "8px" }}>
        Privacy Policy — AfterCart
      </h1>
      <p style={{ color: "#6b7280", marginBottom: "32px" }}>
        Last updated: December 26, 2026
      </p>

      <h2 style={{ fontSize: "18px", marginTop: "24px" }}>
        1. Information We Access
      </h2>
      <p>
        When a merchant installs AfterCart, we access only the store data
        necessary to display post-purchase upsell offers: product titles,
        variants, prices, images, inventory status, active offer rules, and
        basic order purchase triggers (purchased product IDs and order total).
      </p>

      <h2 style={{ fontSize: "18px", marginTop: "24px" }}>
        2. Customer Data
      </h2>
      <p>
        AfterCart does <strong>not</strong> collect, store, or sell personally
        identifiable customer information (such as customer names, email
        addresses, shipping addresses, or payment details). We record only
        anonymous offer impressions and whether an upsell offer was accepted or
        declined, along with the order reference ID and offer value, to power
        merchant analytics.
      </p>

      <h2 style={{ fontSize: "18px", marginTop: "24px" }}>
        3. How We Use Information
      </h2>
      <p>
        We use this information solely to operate AfterCart, show matching
        post-purchase offers, apply the merchant&apos;s configured discounts,
        prevent out-of-stock offers, and report upsell performance inside the
        merchant dashboard.
      </p>

      <h2 style={{ fontSize: "18px", marginTop: "24px" }}>
        4. Data Retention &amp; Deletion
      </h2>
      <p>
        Data is retained only while AfterCart is installed on your store. Upon
        uninstallation, or upon request via email, store data is deleted in
        accordance with Shopify&apos;s data protection requirements.
      </p>

      <h2 style={{ fontSize: "18px", marginTop: "24px" }}>
        5. Contact
      </h2>
      <p>
        For privacy questions or data deletion requests, contact us at{" "}
        <a href="mailto:aftercart.support@proton.me">
          aftercart.support@proton.me
        </a>
        .
      </p>
    </main>
  );
}
