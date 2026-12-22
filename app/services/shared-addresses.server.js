import { PrismaClient } from "@prisma/client";
import prisma from "../db.server.js";

/**
 * Shared address book across Acme checkouts.
 *
 * When a shopper with no saved address here logs in, look up the same phone number in another
 * Acme checkout's database (env SHARED_ADDRESS_DATABASE_URL) and copy
 * their saved addresses into this store's database once. The source is only ever read: the
 * connection uses a Postgres role that can SELECT "Customer" and "Address" and nothing else.
 * Off when the env var is unset.
 */

let sharedClient = null;

function getSharedClient() {
  const url = String(process.env.SHARED_ADDRESS_DATABASE_URL || "").trim();
  if (!url) return null;
  if (!sharedClient) {
    sharedClient = new PrismaClient({ datasources: { db: { url } } });
  }
  return sharedClient;
}

const ADDRESS_FIELDS = [
  "label",
  "isDefault",
  "fullName",
  "phone",
  "email",
  "alternativePhone",
  "pincode",
  "state",
  "city",
  "houseFlatNo",
  "landmark",
  "locality",
  "latitude",
  "longitude",
  "countryCode",
];

const inFlight = new Map();

/**
 * @param {{ shop: string; phoneE164: string }} params  normalized shop domain and +E.164 phone
 * @returns {Promise<number>} addresses copied (0 when nothing to do)
 */
export async function importSharedAddressesIfMissing({ shop, phoneE164 }) {
  const shared = getSharedClient();
  if (!shared || !shop || !phoneE164) return 0;

  const key = `${shop}|${phoneE164}`;
  if (inFlight.has(key)) return inFlight.get(key);
  const job = (async () => {
    const local = await prisma.customer.findFirst({
      where: { shop, phoneE164 },
      select: { id: true, _count: { select: { addresses: true } } },
    });
    if (local && local._count.addresses > 0) return 0;

    let sources = [];
    try {
      sources = await shared.customer.findMany({
        where: { phoneE164 },
        orderBy: { updatedAt: "desc" },
        take: 5,
        select: {
          email: true,
          firstName: true,
          lastName: true,
          displayName: true,
          addresses: {
            orderBy: { createdAt: "desc" },
            take: 10,
            select: Object.fromEntries(ADDRESS_FIELDS.map((field) => [field, true])),
          },
        },
      });
    } catch (error) {
      console.warn("[acme-checkout] shared address lookup failed", {
        error: error instanceof Error ? error.message : String(error),
      });
      return 0;
    }

    const source = sources.find((customer) => customer.addresses.length > 0);
    if (!source) return 0;

    const customerId =
      local?.id ||
      (
        await prisma.customer.create({
          data: {
            shop,
            phoneE164,
            email: source.email || null,
            firstName: source.firstName || null,
            lastName: source.lastName || null,
            displayName: source.displayName || null,
          },
          select: { id: true },
        })
      ).id;

    let defaultTaken = false;
    const rows = source.addresses.map((address) => {
      const isDefault = Boolean(address.isDefault) && !defaultTaken;
      if (isDefault) defaultTaken = true;
      return { ...address, isDefault, customerId };
    });
    if (!defaultTaken && rows.length) rows[0].isDefault = true;

    await prisma.address.createMany({ data: rows });
    console.log("[acme-checkout] shared addresses copied", {
      phone: `…${phoneE164.slice(-4)}`,
      count: rows.length,
    });
    return rows.length;
  })().finally(() => inFlight.delete(key));
  inFlight.set(key, job);
  return job;
}
