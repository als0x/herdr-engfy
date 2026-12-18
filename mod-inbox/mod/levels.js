// Level resolution and filters. Pure; see the design doc, "Config".

/** @returns {"notify"|"list"|"off"} */
export function gitlabLevel(config, actionName) {
  return config.sources.gitlab[actionName] ?? "list";
}

/**
 * @param {"dm"|"approval"|"group"} kind
 * @param {string} [groupName]
 * @returns {"notify"|"list"|"off"}
 */
export function larkLevel(config, kind, groupName) {
  const base = config.sources.lark[kind];
  if (kind !== "group" || base !== "notify") return base;
  const groups = config.filters.lark_groups;
  if (groups.includes("*")) return "notify";
  const name = String(groupName ?? "").toLowerCase();
  return groups.some((g) => g.toLowerCase() === name) ? "notify" : "list";
}

/** Whether `lark_groups` names this group ("*" names every group; case is ignored). */
export function groupSelected(config, groupName) {
  const wanted = config.filters.lark_groups;
  const name = String(groupName ?? "").toLowerCase();
  return wanted.includes("*") || wanted.some((g) => g.toLowerCase() === name);
}

/** @param {{name: string, path_with_namespace: string} | null} project */
export function allowProject(config, project) {
  const wanted = config.filters.gitlab_projects;
  if (wanted.length === 0) return true;
  if (!project) return false;
  return wanted.includes(project.name) || wanted.includes(project.path_with_namespace);
}
