import { requireRole } from "@/lib/auth/server";
import { loadSlaFieldValues } from "@/lib/sla/field-values";

export async function GET(
  _req: Request,
  ctx: RouteContext<"/api/projects/[id]/issue-fields">
) {
  await requireRole("ADMIN");
  const { id } = await ctx.params;
  return Response.json(await loadSlaFieldValues(id));
}
