import { StackError } from "./errors.mjs";
import type { PermissionGroup } from "./contracts.mjs";

export const CF_VERSION = "1.0.0-rc.7";

export function resolvePermissions(groups: PermissionGroup[], names: string[]) {
  return names.map((name) => {
    // Prefer a selectable group, but accept known non-selectable baseline groups.
    const permission =
      groups.find((group) => group.name === name && group.id && group.is_selectable !== false) ??
      groups.find((group) => group.name === name && group.id);
    if (!permission)
      throw new StackError(
        "MISSING_PERMISSION",
        `${name} is not available to this credential. Verify the account role and token scopes, or use a bootstrap token that can grant it.`,
        { exitCode: 4, guide: "setup" },
      );
    return { id: permission.id };
  });
}
