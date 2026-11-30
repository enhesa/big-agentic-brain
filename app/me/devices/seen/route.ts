import { auditRequest } from "@/lib/request-audit";
import { audit } from "@/lib/audit";
import { getDb } from "@/lib/db";
import { getViewer, notifyJson } from "@/lib/notify-auth";
import { acknowledgeDeviceNotices } from "@/lib/devices";
import { forbiddenResponse, redirectTo, sameOrigin } from "@/lib/feedback-web";
import { wantsJson } from "@/lib/me-web";

export const dynamic = "force-dynamic";

/**
 * POST /me/devices/seen: the "These are mine" button. The signed-in viewer says the devices that
 * were newly connected as them are their own, so their sessions stop mentioning them
 * (app/api/hook/route.ts newDeviceNudgeFor). It takes no fields: it only ever closes the viewer's
 * own notices. A device that is connected as them later is news again.
 */
export async function POST(request: Request) {
  if (!sameOrigin(request)) return forbiddenResponse();
  const json = wantsJson(request);
  const viewer = await getViewer();
  if (!viewer) return json ? notifyJson({ error: "Sign in through the BAB web UI" }, 401) : redirectTo(request, "/me/devices");

  const seen = acknowledgeDeviceNotices(viewer.ownerId);
  if (seen > 0) audit(getDb(), viewer.actor, "device-notices-seen", "device", viewer.ownerId, "ui", { details: { count: seen } });
  await auditRequest({ actor: viewer.actor, method: "POST", path: "/me/devices/seen", via: "ui" });
  return json ? notifyJson({ ok: true, seen }) : redirectTo(request, "/me/devices");
}
