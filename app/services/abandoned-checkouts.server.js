import prisma from "../db.server";

/** Idle this long after last activity before a session counts as abandoned. */
export const ABANDONED_CHECKOUT_IDLE_MINUTES = 60;

export const ABANDONED_LIST_SEGMENTS = [
  "all",
  "not_sent",
  "sent",
  "opened",
  "converted",
];

const DEFAULT_PAGE_SIZE = 25;
const MAX_PAGE_SIZE = 50;

function parseJsonMaybe(value, fallback) {
  if (value == null) return fallback;
  if (typeof value === "string") {
    try {
      return JSON.parse(value);
    } catch {
      return fallback;
    }
  }
  return value;
}

function formatCustomerName({ displayName, firstName, lastName, draftName, addressFullName }) {
  const fromParts = [firstName, lastName].filter(Boolean).join(" ").trim();
  return (
    String(displayName || "").trim() ||
    fromParts ||
    String(draftName || "").trim() ||
    String(addressFullName || "").trim() ||
    ""
  );
}

function formatAddressLines(addr) {
  if (!addr || typeof addr !== "object") return [];
  const line1 = [addr.houseFlatNo, addr.locality].filter(Boolean).join(", ").trim();
  const line2 = [addr.city, addr.state, addr.pincode].filter(Boolean).join(", ").trim();
  const lines = [];
  if (line1) lines.push(line1);
  if (line2) lines.push(line2);
  if (addr.label) lines.push(String(addr.label));
  return lines;
}

/**
 * Calendar dates as IST day bounds (IST).
 * @param {string | null | undefined} fromYmd YYYY-MM-DD
 * @param {string | null | undefined} toYmd YYYY-MM-DD
 */
export function parseAbandonedDateRange(fromYmd, toYmd) {
  const fromRaw = String(fromYmd || "").trim();
  const toRaw = String(toYmd || "").trim();
  const ymd = /^\d{4}-\d{2}-\d{2}$/;
  let dateFrom = null;
  let dateTo = null;
  if (ymd.test(fromRaw)) {
    const d = new Date(`${fromRaw}T00:00:00+05:30`);
    if (!Number.isNaN(d.getTime())) dateFrom = d;
  }
  if (ymd.test(toRaw)) {
    const d = new Date(`${toRaw}T23:59:59.999+05:30`);
    if (!Number.isNaN(d.getTime())) dateTo = d;
  }
  if (dateFrom && dateTo && dateFrom > dateTo) {
    const tmp = dateFrom;
    dateFrom = dateTo;
    dateTo = tmp;
  }
  return { dateFrom, dateTo, from: dateFrom ? fromRaw : "", to: dateTo ? toRaw : "" };
}

export function normalizeAbandonedSegment(segment) {
  const s = String(segment || "all").trim().toLowerCase();
  return ABANDONED_LIST_SEGMENTS.includes(s) ? s : "all";
}

function mapAbandonedRow(row, { converted = false } = {}) {
  const itemsRaw = parseJsonMaybe(row.items, []);
  const items = Array.isArray(itemsRaw) ? itemsRaw : [];
  const addressRaw = parseJsonMaybe(row.address, null);
  const address =
    addressRaw && typeof addressRaw === "object" && !Array.isArray(addressRaw)
      ? addressRaw
      : null;
  const name = formatCustomerName({
    displayName: row.customerDisplayName,
    firstName: row.customerFirstName,
    lastName: row.customerLastName,
    draftName: row.draftCustomerName,
    addressFullName: address?.fullName,
  });
  const addressLines = formatAddressLines(address);
  const recoveryUseCount = Number(row.recoveryUseCount) || 0;

  return {
    id: row.id,
    status: row.status,
    phone: row.phone,
    name,
    email: row.customerEmail ? String(row.customerEmail) : "",
    addressLines,
    addressLabel: address?.label ? String(address.label) : "",
    itemCount: Number(row.itemCount) || 0,
    totalMinor: Number(row.totalMinor) || 0,
    subtotalMinor: Number(row.subtotalMinor) || 0,
    discountMinor: Number(row.discountMinor) || 0,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    deviceType: row.deviceType || "",
    cartFingerprint: row.cartFingerprint || "",
    startedPayment: Boolean(row.startedPayment),
    recoveryToken: row.recoveryToken ? String(row.recoveryToken) : "",
    recoveryStorefrontOrigin: row.recoveryStorefrontOrigin
      ? String(row.recoveryStorefrontOrigin)
      : "",
    recoveryUseCount,
    whatsappSent: Boolean(row.whatsappSent),
    discountCode: row.discountCode ? String(row.discountCode) : "",
    orderName: row.orderName ? String(row.orderName) : "",
    converted: Boolean(converted),
    /** Abandoned: opened recovery link. Converted: completed after open. */
    recovered: converted ? true : recoveryUseCount > 0,
    items: items.map((it) => ({
      title: String(it?.title || "Item"),
      variantTitle: it?.variantTitle ? String(it.variantTitle) : "",
      quantity: Number(it?.quantity) || 1,
      lineTotalMinor: Number(it?.lineTotalMinor) || 0,
      imageUrl: it?.imageUrl ? String(it.imageUrl) : "",
    })),
  };
}

/**
 * Abandoned / recovery list for admin.
 *
 * Segments:
 * - all | not_sent | sent | opened → still-open abandoned carts
 * - converted → completed after recovery link open
 *
 * @param {{
 *   shop: string;
 *   page?: number;
 *   pageSize?: number;
 *   idleMinutes?: number;
 *   from?: string;
 *   to?: string;
 *   segment?: string;
 * }} params
 */
export async function listAbandonedCheckoutsForShop({
  shop,
  page = 1,
  pageSize = DEFAULT_PAGE_SIZE,
  idleMinutes = ABANDONED_CHECKOUT_IDLE_MINUTES,
  from,
  to,
  segment = "all",
}) {
  const shopDomain = String(shop || "").trim();
  if (!shopDomain) {
    return {
      rows: [],
      total: 0,
      page: 1,
      pageSize: DEFAULT_PAGE_SIZE,
      pageCount: 0,
      segment: "all",
      from: "",
      to: "",
    };
  }

  const safePage = Math.max(1, Math.floor(Number(page) || 1));
  const safeSize = Math.min(
    MAX_PAGE_SIZE,
    Math.max(1, Math.floor(Number(pageSize) || DEFAULT_PAGE_SIZE)),
  );
  const idle = Math.max(
    15,
    Math.min(24 * 60, Math.floor(Number(idleMinutes) || ABANDONED_CHECKOUT_IDLE_MINUTES)),
  );
  const offset = (safePage - 1) * safeSize;
  const cutoff = new Date(Date.now() - idle * 60 * 1000);
  const seg = normalizeAbandonedSegment(segment);
  const { dateFrom, dateTo, from: fromOut, to: toOut } = parseAbandonedDateRange(from, to);

  // Prisma $queryRaw needs concrete Date values — use wide bounds when unset.
  const rangeFrom = dateFrom || new Date(0);
  const rangeTo = dateTo || new Date("2099-12-31T23:59:59.999Z");
  const applyDate = Boolean(dateFrom || dateTo);

  if (seg === "converted") {
    const countPromise = applyDate
      ? prisma.$queryRaw`
          SELECT COUNT(DISTINCT s.id)::int AS n
          FROM "CheckoutSession" s
          INNER JOIN "CheckoutRecoveryLink" r
            ON r."checkoutSessionId" = s.id AND r.shop = s.shop
          WHERE s.shop = ${shopDomain}
            AND s.status = 'completed'
            AND r."useCount" > 0
            AND s."updatedAt" >= ${rangeFrom}
            AND s."updatedAt" <= ${rangeTo}
        `
      : prisma.$queryRaw`
          SELECT COUNT(DISTINCT s.id)::int AS n
          FROM "CheckoutSession" s
          INNER JOIN "CheckoutRecoveryLink" r
            ON r."checkoutSessionId" = s.id AND r.shop = s.shop
          WHERE s.shop = ${shopDomain}
            AND s.status = 'completed'
            AND r."useCount" > 0
        `;

    const dataSql = applyDate
      ? prisma.$queryRaw`
          SELECT
            s.id,
            s.status,
            s."phoneE164" AS phone,
            s."itemCount" AS "itemCount",
            s."totalMinor" AS "totalMinor",
            s."subtotalMinor" AS "subtotalMinor",
            s."discountMinor" AS "discountMinor",
            s."createdAt" AS "createdAt",
            s."updatedAt" AS "updatedAt",
            s."deviceType" AS "deviceType",
            s."shopifyCartFingerprint" AS "cartFingerprint",
            c."displayName" AS "customerDisplayName",
            c."firstName" AS "customerFirstName",
            c."lastName" AS "customerLastName",
            c.email AS "customerEmail",
            (
              SELECT d.payload->>'customerName'
              FROM "CheckoutPaymentDraft" d
              WHERE d."checkoutSessionId" = s.id
              ORDER BY d."createdAt" DESC
              LIMIT 1
            ) AS "draftCustomerName",
            (
              SELECT json_build_object(
                'fullName', a."fullName",
                'houseFlatNo', a."houseFlatNo",
                'locality', a.locality,
                'city', a.city,
                'state', a.state,
                'pincode', a.pincode,
                'label', a.label,
                'phone', a.phone
              )
              FROM "Address" a
              WHERE a."customerId" = c.id
              ORDER BY
                a."isLastUsed" DESC,
                a."lastUsedAt" DESC NULLS LAST,
                a."isDefault" DESC,
                a."updatedAt" DESC
              LIMIT 1
            ) AS address,
            (
              SELECT COALESCE(
                json_agg(
                  json_build_object(
                    'title', li.title,
                    'variantTitle', li."variantTitle",
                    'quantity', li.quantity,
                    'lineTotalMinor', li."lineTotalMinor",
                    'imageUrl', li."imageUrl"
                  )
                  ORDER BY li."sortOrder" ASC
                ),
                '[]'::json
              )
              FROM "CheckoutLineItem" li
              WHERE li."checkoutSessionId" = s.id
            ) AS items,
            true AS "startedPayment",
            (
              SELECT r2.token
              FROM "CheckoutRecoveryLink" r2
              WHERE r2."checkoutSessionId" = s.id AND r2.shop = s.shop
              ORDER BY r2."createdAt" DESC
              LIMIT 1
            ) AS "recoveryToken",
            (
              SELECT r2."storefrontOrigin"
              FROM "CheckoutRecoveryLink" r2
              WHERE r2."checkoutSessionId" = s.id AND r2.shop = s.shop
              ORDER BY r2."createdAt" DESC
              LIMIT 1
            ) AS "recoveryStorefrontOrigin",
            (
              SELECT COALESCE(r2."useCount", 0)
              FROM "CheckoutRecoveryLink" r2
              WHERE r2."checkoutSessionId" = s.id AND r2.shop = s.shop
              ORDER BY r2."createdAt" DESC
              LIMIT 1
            ) AS "recoveryUseCount",
            (
              SELECT r2."discountCode"
              FROM "CheckoutRecoveryLink" r2
              WHERE r2."checkoutSessionId" = s.id AND r2.shop = s.shop
              ORDER BY r2."createdAt" DESC
              LIMIT 1
            ) AS "discountCode",
            EXISTS (
              SELECT 1
              FROM "AbandonedCheckoutWhatsAppSend" w
              WHERE w."checkoutSessionId" = s.id
                AND w.shop = s.shop
                AND w.status = 'sent'
            ) AS "whatsappSent",
            (
              SELECT d."shopifyOrderName"
              FROM "CheckoutPaymentDraft" d
              WHERE d."checkoutSessionId" = s.id
                AND d.status = 'completed'
                AND d."shopifyOrderName" IS NOT NULL
              ORDER BY d."updatedAt" DESC
              LIMIT 1
            ) AS "orderName"
          FROM "CheckoutSession" s
          INNER JOIN "CheckoutRecoveryLink" r
            ON r."checkoutSessionId" = s.id AND r.shop = s.shop AND r."useCount" > 0
          LEFT JOIN "Customer" c
            ON c.shop = s.shop AND c."phoneE164" = s."phoneE164"
          WHERE s.shop = ${shopDomain}
            AND s.status = 'completed'
            AND s."updatedAt" >= ${rangeFrom}
            AND s."updatedAt" <= ${rangeTo}
          GROUP BY s.id, c.id
          ORDER BY s."updatedAt" DESC
          LIMIT ${safeSize}
          OFFSET ${offset}
        `
      : prisma.$queryRaw`
          SELECT
            s.id,
            s.status,
            s."phoneE164" AS phone,
            s."itemCount" AS "itemCount",
            s."totalMinor" AS "totalMinor",
            s."subtotalMinor" AS "subtotalMinor",
            s."discountMinor" AS "discountMinor",
            s."createdAt" AS "createdAt",
            s."updatedAt" AS "updatedAt",
            s."deviceType" AS "deviceType",
            s."shopifyCartFingerprint" AS "cartFingerprint",
            c."displayName" AS "customerDisplayName",
            c."firstName" AS "customerFirstName",
            c."lastName" AS "customerLastName",
            c.email AS "customerEmail",
            (
              SELECT d.payload->>'customerName'
              FROM "CheckoutPaymentDraft" d
              WHERE d."checkoutSessionId" = s.id
              ORDER BY d."createdAt" DESC
              LIMIT 1
            ) AS "draftCustomerName",
            (
              SELECT json_build_object(
                'fullName', a."fullName",
                'houseFlatNo', a."houseFlatNo",
                'locality', a.locality,
                'city', a.city,
                'state', a.state,
                'pincode', a.pincode,
                'label', a.label,
                'phone', a.phone
              )
              FROM "Address" a
              WHERE a."customerId" = c.id
              ORDER BY
                a."isLastUsed" DESC,
                a."lastUsedAt" DESC NULLS LAST,
                a."isDefault" DESC,
                a."updatedAt" DESC
              LIMIT 1
            ) AS address,
            (
              SELECT COALESCE(
                json_agg(
                  json_build_object(
                    'title', li.title,
                    'variantTitle', li."variantTitle",
                    'quantity', li.quantity,
                    'lineTotalMinor', li."lineTotalMinor",
                    'imageUrl', li."imageUrl"
                  )
                  ORDER BY li."sortOrder" ASC
                ),
                '[]'::json
              )
              FROM "CheckoutLineItem" li
              WHERE li."checkoutSessionId" = s.id
            ) AS items,
            true AS "startedPayment",
            (
              SELECT r2.token
              FROM "CheckoutRecoveryLink" r2
              WHERE r2."checkoutSessionId" = s.id AND r2.shop = s.shop
              ORDER BY r2."createdAt" DESC
              LIMIT 1
            ) AS "recoveryToken",
            (
              SELECT r2."storefrontOrigin"
              FROM "CheckoutRecoveryLink" r2
              WHERE r2."checkoutSessionId" = s.id AND r2.shop = s.shop
              ORDER BY r2."createdAt" DESC
              LIMIT 1
            ) AS "recoveryStorefrontOrigin",
            (
              SELECT COALESCE(r2."useCount", 0)
              FROM "CheckoutRecoveryLink" r2
              WHERE r2."checkoutSessionId" = s.id AND r2.shop = s.shop
              ORDER BY r2."createdAt" DESC
              LIMIT 1
            ) AS "recoveryUseCount",
            (
              SELECT r2."discountCode"
              FROM "CheckoutRecoveryLink" r2
              WHERE r2."checkoutSessionId" = s.id AND r2.shop = s.shop
              ORDER BY r2."createdAt" DESC
              LIMIT 1
            ) AS "discountCode",
            EXISTS (
              SELECT 1
              FROM "AbandonedCheckoutWhatsAppSend" w
              WHERE w."checkoutSessionId" = s.id
                AND w.shop = s.shop
                AND w.status = 'sent'
            ) AS "whatsappSent",
            (
              SELECT d."shopifyOrderName"
              FROM "CheckoutPaymentDraft" d
              WHERE d."checkoutSessionId" = s.id
                AND d.status = 'completed'
                AND d."shopifyOrderName" IS NOT NULL
              ORDER BY d."updatedAt" DESC
              LIMIT 1
            ) AS "orderName"
          FROM "CheckoutSession" s
          INNER JOIN "CheckoutRecoveryLink" r
            ON r."checkoutSessionId" = s.id AND r.shop = s.shop AND r."useCount" > 0
          LEFT JOIN "Customer" c
            ON c.shop = s.shop AND c."phoneE164" = s."phoneE164"
          WHERE s.shop = ${shopDomain}
            AND s.status = 'completed'
          GROUP BY s.id, c.id
          ORDER BY s."updatedAt" DESC
          LIMIT ${safeSize}
          OFFSET ${offset}
        `;

    const [countRows, dataRows] = await Promise.all([countPromise, dataSql]);
    const total = Number(countRows?.[0]?.n || 0);
    const pageCount = total === 0 ? 0 : Math.ceil(total / safeSize);
    const rows = (dataRows || []).map((row) => mapAbandonedRow(row, { converted: true }));

    return {
      rows,
      total,
      page: safePage,
      pageSize: safeSize,
      pageCount,
      idleMinutes: idle,
      segment: seg,
      from: fromOut,
      to: toOut,
    };
  }

  // Open abandoned carts
  const abandonedWhereExtras = {
    not_sent: "AND NOT EXISTS (SELECT 1 FROM \"AbandonedCheckoutWhatsAppSend\" w WHERE w.\"checkoutSessionId\" = s.id AND w.shop = s.shop AND w.status = 'sent')",
    sent: "AND EXISTS (SELECT 1 FROM \"AbandonedCheckoutWhatsAppSend\" w WHERE w.\"checkoutSessionId\" = s.id AND w.shop = s.shop AND w.status = 'sent')",
    opened:
      "AND EXISTS (SELECT 1 FROM \"CheckoutRecoveryLink\" r WHERE r.\"checkoutSessionId\" = s.id AND r.shop = s.shop AND COALESCE(r.\"useCount\", 0) > 0)",
    all: "",
  };
  const extra = abandonedWhereExtras[seg] || "";

  // Use $queryRawUnsafe only for the segment fragment (static allowlist above).
  const countQuery = applyDate
    ? prisma.$queryRawUnsafe(
        `
      SELECT COUNT(*)::int AS n
      FROM "CheckoutSession" s
      WHERE s.shop = $1
        AND s."phoneE164" IS NOT NULL
        AND length(trim(s."phoneE164")) > 0
        AND s.status <> 'completed'
        AND s."updatedAt" < $2
        AND s."updatedAt" >= $3
        AND s."updatedAt" <= $4
        AND NOT EXISTS (
          SELECT 1 FROM "CheckoutPaymentDraft" d
          WHERE d."checkoutSessionId" = s.id AND d.status = 'completed'
        )
        ${extra}
    `,
        shopDomain,
        cutoff,
        rangeFrom,
        rangeTo,
      )
    : prisma.$queryRawUnsafe(
        `
      SELECT COUNT(*)::int AS n
      FROM "CheckoutSession" s
      WHERE s.shop = $1
        AND s."phoneE164" IS NOT NULL
        AND length(trim(s."phoneE164")) > 0
        AND s.status <> 'completed'
        AND s."updatedAt" < $2
        AND NOT EXISTS (
          SELECT 1 FROM "CheckoutPaymentDraft" d
          WHERE d."checkoutSessionId" = s.id AND d.status = 'completed'
        )
        ${extra}
    `,
        shopDomain,
        cutoff,
      );

  const dataQuery = applyDate
    ? prisma.$queryRawUnsafe(
        `
      SELECT
        s.id,
        s.status,
        s."phoneE164" AS phone,
        s."itemCount" AS "itemCount",
        s."totalMinor" AS "totalMinor",
        s."subtotalMinor" AS "subtotalMinor",
        s."discountMinor" AS "discountMinor",
        s."createdAt" AS "createdAt",
        s."updatedAt" AS "updatedAt",
        s."deviceType" AS "deviceType",
        s."shopifyCartFingerprint" AS "cartFingerprint",
        c."displayName" AS "customerDisplayName",
        c."firstName" AS "customerFirstName",
        c."lastName" AS "customerLastName",
        c.email AS "customerEmail",
        (
          SELECT d.payload->>'customerName'
          FROM "CheckoutPaymentDraft" d
          WHERE d."checkoutSessionId" = s.id
          ORDER BY d."createdAt" DESC
          LIMIT 1
        ) AS "draftCustomerName",
        (
          SELECT json_build_object(
            'fullName', a."fullName",
            'houseFlatNo', a."houseFlatNo",
            'locality', a.locality,
            'city', a.city,
            'state', a.state,
            'pincode', a.pincode,
            'label', a.label,
            'phone', a.phone
          )
          FROM "Address" a
          WHERE a."customerId" = c.id
          ORDER BY
            a."isLastUsed" DESC,
            a."lastUsedAt" DESC NULLS LAST,
            a."isDefault" DESC,
            a."updatedAt" DESC
          LIMIT 1
        ) AS address,
        (
          SELECT COALESCE(
            json_agg(
              json_build_object(
                'title', li.title,
                'variantTitle', li."variantTitle",
                'quantity', li.quantity,
                'lineTotalMinor', li."lineTotalMinor",
                'imageUrl', li."imageUrl"
              )
              ORDER BY li."sortOrder" ASC
            ),
            '[]'::json
          )
          FROM "CheckoutLineItem" li
          WHERE li."checkoutSessionId" = s.id
        ) AS items,
        EXISTS (
          SELECT 1 FROM "CheckoutPaymentDraft" d WHERE d."checkoutSessionId" = s.id
        ) AS "startedPayment",
        (
          SELECT r.token FROM "CheckoutRecoveryLink" r
          WHERE r."checkoutSessionId" = s.id AND r.shop = s.shop AND r."expiresAt" > NOW()
          ORDER BY r."createdAt" DESC LIMIT 1
        ) AS "recoveryToken",
        (
          SELECT r."storefrontOrigin" FROM "CheckoutRecoveryLink" r
          WHERE r."checkoutSessionId" = s.id AND r.shop = s.shop
          ORDER BY r."createdAt" DESC LIMIT 1
        ) AS "recoveryStorefrontOrigin",
        (
          SELECT COALESCE(r."useCount", 0) FROM "CheckoutRecoveryLink" r
          WHERE r."checkoutSessionId" = s.id AND r.shop = s.shop
          ORDER BY r."createdAt" DESC LIMIT 1
        ) AS "recoveryUseCount",
        (
          SELECT r."discountCode" FROM "CheckoutRecoveryLink" r
          WHERE r."checkoutSessionId" = s.id AND r.shop = s.shop
          ORDER BY r."createdAt" DESC LIMIT 1
        ) AS "discountCode",
        EXISTS (
          SELECT 1 FROM "AbandonedCheckoutWhatsAppSend" w
          WHERE w."checkoutSessionId" = s.id AND w.shop = s.shop AND w.status = 'sent'
        ) AS "whatsappSent",
        NULL AS "orderName"
      FROM "CheckoutSession" s
      LEFT JOIN "Customer" c ON c.shop = s.shop AND c."phoneE164" = s."phoneE164"
      WHERE s.shop = $1
        AND s."phoneE164" IS NOT NULL
        AND length(trim(s."phoneE164")) > 0
        AND s.status <> 'completed'
        AND s."updatedAt" < $2
        AND s."updatedAt" >= $3
        AND s."updatedAt" <= $4
        AND NOT EXISTS (
          SELECT 1 FROM "CheckoutPaymentDraft" d
          WHERE d."checkoutSessionId" = s.id AND d.status = 'completed'
        )
        ${extra}
      ORDER BY s."updatedAt" DESC
      LIMIT $5 OFFSET $6
    `,
        shopDomain,
        cutoff,
        rangeFrom,
        rangeTo,
        safeSize,
        offset,
      )
    : prisma.$queryRawUnsafe(
        `
      SELECT
        s.id,
        s.status,
        s."phoneE164" AS phone,
        s."itemCount" AS "itemCount",
        s."totalMinor" AS "totalMinor",
        s."subtotalMinor" AS "subtotalMinor",
        s."discountMinor" AS "discountMinor",
        s."createdAt" AS "createdAt",
        s."updatedAt" AS "updatedAt",
        s."deviceType" AS "deviceType",
        s."shopifyCartFingerprint" AS "cartFingerprint",
        c."displayName" AS "customerDisplayName",
        c."firstName" AS "customerFirstName",
        c."lastName" AS "customerLastName",
        c.email AS "customerEmail",
        (
          SELECT d.payload->>'customerName'
          FROM "CheckoutPaymentDraft" d
          WHERE d."checkoutSessionId" = s.id
          ORDER BY d."createdAt" DESC
          LIMIT 1
        ) AS "draftCustomerName",
        (
          SELECT json_build_object(
            'fullName', a."fullName",
            'houseFlatNo', a."houseFlatNo",
            'locality', a.locality,
            'city', a.city,
            'state', a.state,
            'pincode', a.pincode,
            'label', a.label,
            'phone', a.phone
          )
          FROM "Address" a
          WHERE a."customerId" = c.id
          ORDER BY
            a."isLastUsed" DESC,
            a."lastUsedAt" DESC NULLS LAST,
            a."isDefault" DESC,
            a."updatedAt" DESC
          LIMIT 1
        ) AS address,
        (
          SELECT COALESCE(
            json_agg(
              json_build_object(
                'title', li.title,
                'variantTitle', li."variantTitle",
                'quantity', li.quantity,
                'lineTotalMinor', li."lineTotalMinor",
                'imageUrl', li."imageUrl"
              )
              ORDER BY li."sortOrder" ASC
            ),
            '[]'::json
          )
          FROM "CheckoutLineItem" li
          WHERE li."checkoutSessionId" = s.id
        ) AS items,
        EXISTS (
          SELECT 1 FROM "CheckoutPaymentDraft" d WHERE d."checkoutSessionId" = s.id
        ) AS "startedPayment",
        (
          SELECT r.token FROM "CheckoutRecoveryLink" r
          WHERE r."checkoutSessionId" = s.id AND r.shop = s.shop AND r."expiresAt" > NOW()
          ORDER BY r."createdAt" DESC LIMIT 1
        ) AS "recoveryToken",
        (
          SELECT r."storefrontOrigin" FROM "CheckoutRecoveryLink" r
          WHERE r."checkoutSessionId" = s.id AND r.shop = s.shop
          ORDER BY r."createdAt" DESC LIMIT 1
        ) AS "recoveryStorefrontOrigin",
        (
          SELECT COALESCE(r."useCount", 0) FROM "CheckoutRecoveryLink" r
          WHERE r."checkoutSessionId" = s.id AND r.shop = s.shop
          ORDER BY r."createdAt" DESC LIMIT 1
        ) AS "recoveryUseCount",
        (
          SELECT r."discountCode" FROM "CheckoutRecoveryLink" r
          WHERE r."checkoutSessionId" = s.id AND r.shop = s.shop
          ORDER BY r."createdAt" DESC LIMIT 1
        ) AS "discountCode",
        EXISTS (
          SELECT 1 FROM "AbandonedCheckoutWhatsAppSend" w
          WHERE w."checkoutSessionId" = s.id AND w.shop = s.shop AND w.status = 'sent'
        ) AS "whatsappSent",
        NULL AS "orderName"
      FROM "CheckoutSession" s
      LEFT JOIN "Customer" c ON c.shop = s.shop AND c."phoneE164" = s."phoneE164"
      WHERE s.shop = $1
        AND s."phoneE164" IS NOT NULL
        AND length(trim(s."phoneE164")) > 0
        AND s.status <> 'completed'
        AND s."updatedAt" < $2
        AND NOT EXISTS (
          SELECT 1 FROM "CheckoutPaymentDraft" d
          WHERE d."checkoutSessionId" = s.id AND d.status = 'completed'
        )
        ${extra}
      ORDER BY s."updatedAt" DESC
      LIMIT $3 OFFSET $4
    `,
        shopDomain,
        cutoff,
        safeSize,
        offset,
      );

  const [countRows, dataRows] = await Promise.all([countQuery, dataQuery]);
  const total = Number(countRows?.[0]?.n || 0);
  const pageCount = total === 0 ? 0 : Math.ceil(total / safeSize);
  const rows = (dataRows || []).map((row) => mapAbandonedRow(row));

  return {
    rows,
    total,
    page: safePage,
    pageSize: safeSize,
    pageCount,
    idleMinutes: idle,
    segment: seg,
    from: fromOut,
    to: toOut,
  };
}
