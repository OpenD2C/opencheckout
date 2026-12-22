/**
 * @param {import("@shopify/shopify-app-react-router/server").AdminApiContext["admin"]} admin
 * @param {string} collectionId
 */
export async function fetchCollectionProductsForCheckout(admin, collectionId) {
  const id = String(collectionId || "").trim();
  if (!id) return [];

  const response = await admin.graphql(
    `#graphql
      query CheckoutCollectionProducts($id: ID!) {
        collection(id: $id) {
          products(first: 30) {
            nodes {
              id
              title
              images(first: 3) {
                nodes {
                  url
                }
              }
              featuredImage {
                url
              }
              variants(first: 1) {
                nodes {
                  id
                  title
                  price
                  availableForSale
                }
              }
            }
          }
        }
      }
    `,
    { variables: { id } },
  );

  const json = await response.json();
  if (Array.isArray(json?.errors) && json.errors.length > 0) {
    throw new Error(json.errors.map((error) => error.message).join("; "));
  }
  return (
    json?.data?.collection?.products?.nodes
      ?.map((node, index) => mapCollectionProductNode(node, index))
      ?.filter(Boolean) ?? []
  );
}

/**
 * @param {string} shop
 * @param {string} accessToken
 * @param {string} collectionId
 */
export async function fetchCollectionProductsWithAccessToken({ shop, accessToken, collectionId }) {
  const id = String(collectionId || "").trim();
  if (!shop || !accessToken || !id) return [];

  const { adminGraphql } = await import("./shopify-admin.server.js");
  try {
    const data = await adminGraphql({
      shop,
      accessToken,
      query: `#graphql
        query CheckoutModalCollectionProducts($id: ID!) {
          collection(id: $id) {
            products(first: 30) {
              nodes {
                id
                title
                images(first: 3) {
                  nodes {
                    url
                  }
                }
                featuredImage {
                  url
                }
                variants(first: 1) {
                  nodes {
                    id
                    title
                    price
                    availableForSale
                  }
                }
              }
            }
          }
        }
      `,
      variables: { id },
    });

    return (
      data?.collection?.products?.nodes
        ?.map((node, index) => mapCollectionProductNode(node, index))
        ?.filter(Boolean) ?? []
    );
  } catch (error) {
    console.error("Failed to fetch collection products with access token:", error);
    return [];
  }
}

function mapCollectionProductNode(node, index) {
  const imageGallery = node?.images?.nodes?.map((img) => img?.url).filter(Boolean) || [];
  const featured = node?.featuredImage?.url || imageGallery[0] || "";
  const variant = node?.variants?.nodes?.[0];
  const variantGid = variant?.id || "";
  const variantNumericId = variantGid.replace(/\D/g, "") || variantGid;
  const unitPriceMinor = Math.round(Number(variant?.price || 0) * 100);
  if (!featured) return null;

  const inventoryRaw = variant?.inventoryQuantity;
  const inventoryQuantity =
    inventoryRaw == null || inventoryRaw === ""
      ? null
      : Math.max(0, Math.round(Number(inventoryRaw)));
  // Prefer Shopify availableForSale (respects CONTINUE policy). Don't require read_inventory.
  const availableForSale =
    typeof variant?.availableForSale === "boolean"
      ? variant.availableForSale
      : inventoryQuantity == null
        ? true
        : inventoryQuantity > 0;

  return {
    id: variantNumericId || node?.id || `collection-product-${index}`,
    shopifyVariantGid: variantGid || null,
    title: node?.title || "Collection product",
    image: featured,
    imageGallery: imageGallery.length > 0 ? imageGallery : [featured],
    variant: variant?.title || "Default variant",
    unitPrice: Number.isFinite(unitPriceMinor) ? unitPriceMinor : 0,
    defaultQuantity: 1,
    availableForSale,
    inventoryQuantity: Number.isFinite(inventoryQuantity) ? inventoryQuantity : null,
  };
}
