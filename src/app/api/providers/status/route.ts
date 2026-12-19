import { connection, NextResponse } from "next/server";
import {
  getConfiguredProviders,
  getProviderModelCatalogs,
} from "@/lib/ai/providers";

export async function GET() {
  await connection();
  const providers = getConfiguredProviders();
  const catalogs = await getProviderModelCatalogs();
  return NextResponse.json({
    ready: catalogs.some((catalog) => catalog.selectedModel !== null),
    providers,
    catalogs,
  });
}
