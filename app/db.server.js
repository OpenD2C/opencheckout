import { Prisma, PrismaClient } from "@prisma/client";

/** Bump when schema changes require a fresh PrismaClient (dev hot-reload keeps old instances). */
const PRISMA_CLIENT_VERSION = 3;

function createPrismaClient() {
  return new PrismaClient();
}

function customerModelHasField(fieldName) {
  const fields = Prisma.dmmf?.datamodel?.models?.find((m) => m.name === "Customer")?.fields ?? [];
  return fields.some((f) => f.name === fieldName);
}

function isPrismaClientCurrent(client) {
  return Boolean(
    client?.paymentProcessorIntegration &&
      client?.checkoutPaymentDraft &&
      client?.checkoutSession &&
      client?.partialCodSettings &&
      client?.codHideRules &&
      client?.checkoutPaymentMethodSettings &&
      customerModelHasField("deliveryPreferencesJson"),
  );
}

function getPrismaClient() {
  if (process.env.NODE_ENV !== "production") {
    if (
      !global.prismaGlobal ||
      global.prismaGlobalVersion !== PRISMA_CLIENT_VERSION ||
      !isPrismaClientCurrent(global.prismaGlobal)
    ) {
      if (global.prismaGlobal) {
        void global.prismaGlobal.$disconnect();
      }
      global.prismaGlobal = createPrismaClient();
      global.prismaGlobalVersion = PRISMA_CLIENT_VERSION;
    }
    return global.prismaGlobal;
  }

  if (!global.prismaGlobal) {
    global.prismaGlobal = createPrismaClient();
  }
  return global.prismaGlobal;
}

const prisma = new Proxy(
  {},
  {
    get(_target, property) {
      const client = getPrismaClient();
      const value = client[property];
      return typeof value === "function" ? value.bind(client) : value;
    },
  },
);

export default prisma;
