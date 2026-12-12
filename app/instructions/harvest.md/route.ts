import { NextRequest } from "next/server";
import { getHarvestInstructions } from "@/lib/instructions";
import { publicOrigin } from "@/lib/origin";

export const dynamic = "force-dynamic";

/** GET /instructions/harvest.md: the prompt a person's own agent follows to draft harvested memories. Public, no auth. */
export async function GET(req: NextRequest) {
  return new Response(getHarvestInstructions(publicOrigin(req.headers)), {
    headers: { "Content-Type": "text/markdown; charset=utf-8", "Cache-Control": "no-store" },
  });
}
