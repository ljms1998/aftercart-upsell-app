import { redirect } from "@remix-run/node";
import { Form, useLoaderData } from "@remix-run/react";
import { login } from "../../shopify.server";
import styles from "./styles.module.css";

export const loader = async ({ request }) => {
  const url = new URL(request.url);

  if (url.searchParams.get("shop")) {
    throw redirect(`/app?${url.searchParams.toString()}`);
  }

  return { showForm: Boolean(login) };
};

export default function App() {
  const { showForm } = useLoaderData();

  return (
    <main className={styles.index}>
      <div className={styles.content}>
        <header className={styles.header}>
          <p className={styles.brand}>AfterCart</p>
          <h1 className={styles.heading}>
            Post-purchase upsells for Shopify checkout.
          </h1>
          <p className={styles.text}>
            Increase average order value with one-click offers shown right after
            payment, with zero extra shipping steps.
          </p>
        </header>

        {showForm && (
          <Form className={styles.form} method="post" action="/auth/login">
            <label className={styles.label}>
              <span>Shop domain</span>
              <input
                className={styles.input}
                type="text"
                name="shop"
                placeholder="your-store.myshopify.com"
                required
              />
            </label>
            <button className={styles.button} type="submit">
              Install or log in
            </button>
          </Form>
        )}

        <footer className={styles.footer}>
          <a href="/privacy">Privacy Policy</a>
          <span aria-hidden="true">·</span>
          <a href="mailto:aftercart.support@proton.me">
            aftercart.support@proton.me
          </a>
        </footer>
      </div>
    </main>
  );
}
