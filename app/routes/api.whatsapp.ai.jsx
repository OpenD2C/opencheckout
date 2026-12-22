import { handleWhatsAppAiRequest } from "../services/whatsapp-ai.server";

/**
 * WhatsApp AI assistant, called by the Plivo CX flow's HTTP Request node.
 * Body (JSON or form): from, to, message_uuid, conversation_id, flow_run_id, text.
 * Always answers 200 with { reply, verified } so the flow can send `reply` straight back.
 */
export const loader = async () => Response.json({ ok: true, service: "whatsapp-ai" });

export const action = async ({ request }) => {
  if (request.method !== "POST") {
    return Response.json({ reply: "", verified: false }, { status: 405 });
  }
  let body = {};
  try {
    const type = request.headers.get("content-type") || "";
    if (type.includes("application/json")) {
      body = await request.json();
    } else {
      body = Object.fromEntries(await request.formData());
    }
  } catch {
    body = {};
  }
  const result = await handleWhatsAppAiRequest(body && typeof body === "object" ? body : {});
  return Response.json(result);
};
