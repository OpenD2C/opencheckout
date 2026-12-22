/**
 * Serve the checkout interceptor JavaScript file
 * Public route - no auth required
 */

import { readFileSync } from "fs";
import { join } from "path";
import { fileURLToPath } from "url";
import { dirname } from "path";

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

export const loader = async () => {
  try {
    // Read the JavaScript file from extensions
    const jsPath = join(
      __dirname,
      "../../extensions/checkout-interceptor/assets/acme-checkout-interceptor.js"
    );
    const jsContent = readFileSync(jsPath, "utf-8");
    
    return new Response(jsContent, {
      headers: {
        "Content-Type": "application/javascript",
        "Cache-Control": "no-store, max-age=0",
      },
    });
  } catch (error) {
    console.error("Error serving interceptor script:", error);
    return new Response("// Error loading script", {
      status: 500,
      headers: { "Content-Type": "application/javascript" },
    });
  }
};

