import { eq, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { jiraIssues, jiraProjects } from "@/lib/db/schema";
import type { SlaConditionTree } from "@/lib/db/schema";
import { validateConditionValues, type SlaFieldValues } from "./conditions";
import { SLA_ENVIRONMENTS, slaEnvironment } from "./environment";

const distinctSorted = (rows: { value: string | null }[]) =>
  [...new Set(rows.map((r) => r.value).filter((v): v is string => !!v))].sort();

/**
 * The values each SLA condition field actually takes in this project's synced
 * issues. Feeds the rule builder's pickers and server-side rule validation.
 * Environment lists only the buckets present in the project.
 */
export async function loadSlaFieldValues(projectId: string): Promise<SlaFieldValues> {
  const [project] = await db
    .select({ environmentFieldIds: jiraProjects.environmentFieldIds })
    .from(jiraProjects)
    .where(eq(jiraProjects.id, projectId))
    .limit(1);
  const envFieldIds = project?.environmentFieldIds ?? [];
  const envKeys = [...envFieldIds, "environment"];

  const byProject = eq(jiraIssues.projectId, projectId);
  const [statuses, statusCategories, issueTypes, priorities, envRows] = await Promise.all([
    db.selectDistinct({ value: jiraIssues.status }).from(jiraIssues).where(byProject),
    db.selectDistinct({ value: jiraIssues.statusCategory }).from(jiraIssues).where(byProject),
    db.selectDistinct({ value: jiraIssues.issueType }).from(jiraIssues).where(byProject),
    db.selectDistinct({ value: jiraIssues.priority }).from(jiraIssues).where(byProject),
    // Only the environment keys of custom_fields, deduped, instead of every
    // issue's whole custom_fields blob.
    db.execute<{ cf: Record<string, unknown> | null }>(sql`
      SELECT DISTINCT (
        SELECT jsonb_object_agg(k, ${jiraIssues.customFields} -> k)
        FROM unnest(ARRAY[${sql.join(envKeys.map((k) => sql`${k}`), sql`, `)}]::text[]) AS k
        WHERE ${jiraIssues.customFields} ? k
      ) AS cf
      FROM ${jiraIssues}
      WHERE ${jiraIssues.projectId} = ${projectId}
    `),
  ]);

  const presentEnvs = new Set(envRows.rows.map((r) => slaEnvironment(r.cf, envFieldIds)));

  return {
    status: distinctSorted(statuses),
    status_category: distinctSorted(statusCategories),
    issue_type: distinctSorted(issueTypes),
    priority: distinctSorted(priorities),
    environment: SLA_ENVIRONMENTS.filter((e) => presentEnvs.has(e)),
  };
}

/**
 * Validate a rule's condition values against the project's real values.
 * Environment accepts every bucket, even ones no issue has yet.
 */
export async function checkConditionValues(projectId: string, tree: SlaConditionTree): Promise<string | null> {
  const known = await loadSlaFieldValues(projectId);
  return validateConditionValues(tree, { ...known, environment: [...SLA_ENVIRONMENTS] });
}
