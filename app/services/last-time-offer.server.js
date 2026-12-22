/**
 * @param {import("@shopify/shopify-app-react-router/server").AdminApiContext["admin"]} admin
 * @param {string} productId
 */
export async function fetchLastTimeOfferProductById(admin, productId) {
  const id = String(productId || "").trim();
  if (!id) return null;

  const response = await admin.graphql(
    `#graphql
      query LastTimeOfferProduct($id: ID!) {
        product(id: $id) {
          id
          title
          featuredImage {
            url
          }
          variants(first: 1) {
            nodes {
              id
              title
              price
              image {
                url
              }
            }
          }
        }
      }
    `,
    { variables: { id } },
  );

  const json = await response.json();
  return mapGraphqlProductToOffer(json?.data?.product);
}

/**
 * @param {import("@shopify/shopify-app-react-router/server").AdminApiContext["admin"]} admin
 */
export async function fetchLastTimeOfferProductCatalog(admin, limit = 50) {
  const response = await admin.graphql(
    `#graphql
      query LastTimeOfferProductCatalog($first: Int!) {
        products(first: $first, sortKey: UPDATED_AT, reverse: true) {
          nodes {
            id
            title
            featuredImage {
              url
            }
            variants(first: 1) {
              nodes {
                id
                title
                price
                image {
                  url
                }
              }
            }
          }
        }
      }
    `,
    { variables: { first: limit } },
  );

  const json = await response.json();
  const nodes = json?.data?.products?.nodes ?? [];
  return nodes.map(mapGraphqlProductToOffer).filter(Boolean);
}

function mapGraphqlProductToOffer(product) {
  if (!product?.id) return null;

  const variant = product?.variants?.nodes?.[0];
  if (!variant?.id) return null;

  const unitPriceMinor = Math.round(Number(variant.price || 0) * 100);
  if (unitPriceMinor <= 0) return null;

  const variantGid = String(variant.id);
  const image =
    variant?.image?.url ||
    product?.featuredImage?.url ||
    "";

  return {
    productId: String(product.id),
    variantId: variantGid,
    variantNumericId: variantGid.replace(/\D/g, "") || variantGid,
    title: String(product.title || "Product"),
    variantTitle: String(variant.title || "Default"),
    image,
    unitPriceMinor,
    discountPercent: 0,
  };
}

/**
 * @param {import("@shopify/shopify-app-react-router/server").AdminApiContext["admin"]} admin
 * @param {string} productId
 */
export async function resolveLastTimeOfferProductForSave(admin, productId) {
  return fetchLastTimeOfferProductById(admin, productId);
}
