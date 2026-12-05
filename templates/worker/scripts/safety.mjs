export function destructiveChanges(plan) {
  if (
    !plan ||
    typeof plan !== "object" ||
    !plan.format_version ||
    !Array.isArray(plan.resource_changes ?? [])
  ) {
    throw new Error("Invalid Terraform plan JSON; refusing to apply.");
  }
  for (const resource of plan.resource_changes ?? []) {
    if (
      typeof resource.address !== "string" ||
      !Array.isArray(resource.change?.actions) ||
      !resource.change.actions.length ||
      resource.change.actions.some(
        (action) => !["no-op", "read", "create", "update", "delete", "forget"].includes(action),
      )
    ) {
      throw new Error("Invalid Terraform resource actions; refusing to apply.");
    }
  }
  return (plan.resource_changes ?? [])
    .filter((resource) => resource.change?.actions?.includes("delete"))
    .map((resource) => ({ address: resource.address, actions: resource.change.actions }));
}

export function authorizePlan(plan, manifest, env = process.env) {
  const changes = destructiveChanges(plan);
  if (
    changes.length &&
    !(
      env.GITHUB_EVENT_NAME === "workflow_dispatch" &&
      env.GITHUB_REF === "refs/heads/main" &&
      env.CF_STACK_ALLOW_DESTRUCTIVE === "true" &&
      env.CF_STACK_CONFIRM_PROJECT === manifest.project.name
    )
  ) {
    const error = new Error(
      [
        "DESTRUCTIVE_CHANGE: Terraform apply and Worker publishing were stopped.",
        ...changes.map((change) => `  ${change.address}: ${change.actions.join(" → ")}`),
        "Review the exact commit and plan. Correct accidental renames or back up data before using the manual workflow.",
        "__CF_STACK_DOCS__/destructive-changes.html",
      ].join("\n"),
    );
    error.code = "DESTRUCTIVE_CHANGE";
    throw error;
  }
  return changes;
}
