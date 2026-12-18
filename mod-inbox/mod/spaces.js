// Heuristic: a GitLab project belongs to the space whose folder name equals the project's last path segment.

/** @param {string | null} project e.g. "grp/billing-api" @param {{id: string, folder: string | null}[]} spaces */
export function matchSpace(project, spaces) {
  if (!project) return null;
  const name = project.split("/").filter(Boolean).pop();
  for (const s of spaces) {
    if (!s.folder) continue;
    const base = s.folder.split("/").filter(Boolean).pop();
    if (base === name) return s.id;
  }
  return null;
}
