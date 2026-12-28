import { authenticate } from "../shopify.server";
import db from "../db.server";

export const action = async ({ request }) => {
  const { shop, topic } = await authenticate.webhook(request);

  console.log(`Received ${topic} webhook for ${shop}`);

  if (shop) {
    await db.offerImpression.deleteMany({ where: { shop } });
    await db.upsellOrder.deleteMany({ where: { shop } });
    await db.offer.deleteMany({ where: { shop } });
    await db.setting.deleteMany({ where: { shop } });
    await db.session.deleteMany({ where: { shop } });
  }

  return new Response();
};
