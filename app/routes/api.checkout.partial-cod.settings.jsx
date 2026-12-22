import { getPartialCodSettingsForShop } from "../services/partial-cod-settings.server";
import { formatPartialCodSettingsForApi } from "../utils/partial-cod.js";

export const loader = async ({ request }) => {
  const url = new URL(request.url);
  const shop = String(url.searchParams.get("shop") ?? "").trim();

  if (!shop) {
    return Response.json({ error: "Missing shop." }, { status: 400 });
  }

  const settings = await getPartialCodSettingsForShop(shop);
  return Response.json({
    success: true,
    partialCod: formatPartialCodSettingsForApi(settings || {}),
  });
};
