/**
 * Production server with trust proxy so HTTPS (nginx → node) URLs stay https://
 * and React Router never sees http:// or path "//checkout/modal".
 */
import { createRequestHandler } from "@react-router/express";
import compression from "compression";
import express from "express";
import morgan from "morgan";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { config as loadEnv } from "dotenv";

process.env.NODE_ENV = process.env.NODE_ENV ?? "production";
loadEnv({ path: path.resolve(".env") });

const port = Number(process.env.PORT || 3460);
const buildPath = path.resolve("build/server/index.js");
const build = await import(pathToFileURL(buildPath).href);

const app = express();
app.disable("x-powered-by");
app.set("trust proxy", true);

// Accidental `//checkout/modal` (trailing slash on app URL) must *redirect*, not only
// rewrite — silent rewrite still leaves window.location.pathname as "//checkout/modal"
// and React Router client hydration 404s.
app.use((req, res, next) => {
  const raw = typeof req.originalUrl === "string" ? req.originalUrl : String(req.url || "");
  const q = raw.indexOf("?");
  const pathname = q >= 0 ? raw.slice(0, q) : raw;
  const search = q >= 0 ? raw.slice(q) : "";
  if (pathname.includes("//")) {
    const fixedPath = pathname.replace(/\/{2,}/g, "/");
    return res.redirect(302, `${fixedPath}${search}`);
  }
  next();
});

app.use(compression());
app.use(
  "/assets",
  express.static("build/client/assets", { immutable: true, maxAge: "1y" }),
);
app.use(express.static("build/client", { maxAge: "1h" }));
app.use(express.static("public", { maxAge: "1h" }));
app.use(morgan("tiny"));

app.all(
  "*",
  createRequestHandler({
    build,
    mode: process.env.NODE_ENV,
  }),
);

app.listen(port, "127.0.0.1", () => {
  console.log(
    `[acme-checkout] listening on http://127.0.0.1:${port} (trust proxy on)`,
  );

  // Durable Easebuzz orphan backup: in-memory pay-path timers die on restart.
  // Sweep pending SCA* drafts via the same HTTP complete path the app already uses.
  void startEasebuzzPendingDraftHttpSweep({ port });
});

/**
 * @param {{ port: number; intervalMs?: number; maxAgeMs?: number }} params
 */
async function startEasebuzzPendingDraftHttpSweep({
  port,
  intervalMs = 120_000,
  maxAgeMs = 48 * 60 * 60 * 1000,
}) {
  let prisma;
  try {
    const mod = await import("@prisma/client");
    prisma = new mod.PrismaClient();
  } catch (error) {
    console.error("[acme-checkout] pending-draft sweep: prisma unavailable", error);
    return;
  }

  const tick = async () => {
    try {
      const since = new Date(Date.now() - maxAgeMs);
      const drafts = await prisma.checkoutPaymentDraft.findMany({
        where: {
          status: { in: ["pending", "completing"] },
          createdAt: { gte: since },
          txnid: { startsWith: "SCA" },
        },
        orderBy: { createdAt: "asc" },
        take: 25,
        select: { shop: true, txnid: true, payload: true },
      });

      for (const draft of drafts) {
        const payload =
          draft.payload && typeof draft.payload === "object" ? draft.payload : {};
        const processor = String(payload.processor || "easebuzz").trim().toLowerCase();
        if (processor && processor !== "easebuzz") continue;

        try {
          const res = await fetch(`http://127.0.0.1:${port}/api/checkout/easebuzz/complete`, {
            method: "POST",
            headers: { "Content-Type": "application/json", Accept: "application/json" },
            body: JSON.stringify({ shop: draft.shop, txnid: draft.txnid }),
          });
          const body = await res.text();
          if (res.ok) {
            console.log(
              `[acme-checkout] pending-draft sweep ok ${draft.txnid} ${body.slice(0, 180)}`,
            );
          }
        } catch {
          // ignore single-draft failures; next tick retries
        }
      }
    } catch (error) {
      console.error("[acme-checkout] pending-draft sweep tick failed", error);
    }
  };

  console.log("[acme-checkout] easebuzz pending-draft HTTP sweep started");
  void tick();
  setInterval(() => {
    void tick();
  }, Math.max(30_000, intervalMs));
}
