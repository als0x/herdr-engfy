// Config parser: pure, never throws. See the design doc, section "Config".

const LEVELS = ["notify", "list", "off"];
const MIN_INTERVAL = 5;
const MAX_PREVIEW = 50; // the most Lark returns for one page of messages
const MAX_SERVICES = 20; // gitlab_services_focus: one GitLab call per service on every refresh
const PROJECT_PATH = /^[A-Za-z0-9_.-]+(\/[A-Za-z0-9_.-]+)+$/;

export const DEFAULTS = {
  interval_seconds: 45,
  preview_messages: 20, // how many messages a Lark popup loads (1 to 50)
  item_menu: "", // the name of a mod to open from a message's menu in the popup; empty = no such entry
  item_menu_label: "More\u2026", // what that entry says
  gitlab: { host: "" },
  gitlab_services_focus: [], // project paths (group/project) whose open merge requests the GitLab tab lists; empty = no such list
  sources: {
    gitlab: {
      review_requested: "notify",
      build_failed: "notify",
      approval_required: "notify",
      mentioned: "list",
      assigned: "list",
    },
    lark: { dm: "notify", approval: "notify", group: "notify", base: "notify" },
  },
  filters: {
    gitlab_projects: [],
    lark_groups: ["*"],
    lark_bases: [],
    lark_group_only_mention: false,
    lark_respect_mute: true,
  },
};

const MOD_NAME = /^[a-z0-9][a-z0-9_-]{0,63}$/;

const clone = (x) => JSON.parse(JSON.stringify(x));
const isObject = (x) => x !== null && typeof x === "object" && !Array.isArray(x);
const isStringArray = (x) => Array.isArray(x) && x.every((s) => typeof s === "string");

/**
 * @param {string | null} text contents of config.json, or null when the file is missing
 * @returns {{ config: typeof DEFAULTS, warnings: string[] }}
 */
export function parseConfig(text) {
  const config = clone(DEFAULTS);
  const warnings = [];

  if (text === null || text === undefined) {
    warnings.push("config.json not found, using defaults");
    return { config, warnings };
  }

  let raw;
  try {
    raw = JSON.parse(text);
  } catch (e) {
    warnings.push("config.json is not valid JSON, using defaults");
    return { config, warnings };
  }
  if (!isObject(raw)) {
    warnings.push("config.json must hold a JSON object, using defaults");
    return { config, warnings };
  }

  if ("interval_seconds" in raw) {
    const v = raw.interval_seconds;
    if (typeof v !== "number" || !Number.isFinite(v) || v <= 0) {
      warnings.push("interval_seconds must be a positive number, using " + DEFAULTS.interval_seconds);
    } else if (v < MIN_INTERVAL) {
      config.interval_seconds = MIN_INTERVAL;
      warnings.push("interval_seconds is at least " + MIN_INTERVAL + ", raised to it");
    } else {
      config.interval_seconds = v;
    }
  }

  if ("preview_messages" in raw) {
    const v = raw.preview_messages;
    if (Number.isInteger(v) && v >= 1 && v <= MAX_PREVIEW) config.preview_messages = v;
    else warnings.push("preview_messages must be a whole number from 1 to " + MAX_PREVIEW + ", using " + DEFAULTS.preview_messages);
  }

  if ("item_menu" in raw) {
    const v = raw.item_menu;
    // "inbox" is this mod itself: opened as a popup it would start a second poller.
    if (v === "" || (typeof v === "string" && v !== "inbox" && MOD_NAME.test(v))) config.item_menu = v;
    else warnings.push("item_menu must be the name of another mod (lower case letters, digits, - or _), not inbox, or an empty string, using the default");
  }

  if ("item_menu_label" in raw) {
    const v = typeof raw.item_menu_label === "string" ? raw.item_menu_label.trim() : "";
    if (v && v.length <= 40) config.item_menu_label = v;
    else warnings.push("item_menu_label must be text of 1 to 40 characters, using the default");
  }

  if ("gitlab" in raw) {
    if (!isObject(raw.gitlab)) warnings.push("gitlab must be an object, using the default");
    else if ("host" in raw.gitlab) {
      if (typeof raw.gitlab.host === "string") config.gitlab.host = raw.gitlab.host;
      else warnings.push("gitlab.host must be a string, using the default");
    }
  }

  if ("gitlab_services_focus" in raw) {
    const v = raw.gitlab_services_focus;
    if (!Array.isArray(v)) {
      warnings.push("gitlab_services_focus must be a list of project paths such as group/project, using the default");
    } else {
      const ok = [];
      let skipped = 0;
      for (const e of v) {
        const path = typeof e === "string" ? e.trim() : "";
        if (!PROJECT_PATH.test(path) || path.split("/").some((part) => part === "." || part === "..")) skipped++;
        else if (!ok.includes(path)) ok.push(path);
      }
      if (skipped) warnings.push("gitlab_services_focus: " + skipped + " entries are not a project path such as group/project, skipped");
      if (ok.length > MAX_SERVICES) warnings.push("gitlab_services_focus keeps the first " + MAX_SERVICES + " services");
      config.gitlab_services_focus = ok.slice(0, MAX_SERVICES);
    }
  }

  if ("sources" in raw) {
    if (!isObject(raw.sources)) {
      warnings.push("sources must be an object, using the default");
    } else {
      for (const group of ["gitlab", "lark"]) {
        if (!(group in raw.sources)) continue;
        const section = raw.sources[group];
        if (!isObject(section)) {
          warnings.push("sources." + group + " must be an object, using the default");
          continue;
        }
        for (const [kind, level] of Object.entries(section)) {
          if (LEVELS.includes(level)) config.sources[group][kind] = level;
          else warnings.push("sources." + group + "." + kind + " must be notify, list or off, using the default");
        }
      }
    }
  }

  if ("filters" in raw) {
    if (!isObject(raw.filters)) {
      warnings.push("filters must be an object, using the default");
    } else {
      const f = raw.filters;
      for (const key of ["gitlab_projects", "lark_groups", "lark_bases"]) {
        if (!(key in f)) continue;
        if (isStringArray(f[key])) config.filters[key] = f[key];
        else warnings.push("filters." + key + " must be a list of strings, using the default");
      }
      for (const key of ["lark_group_only_mention", "lark_respect_mute"]) {
        if (!(key in f)) continue;
        if (typeof f[key] === "boolean") config.filters[key] = f[key];
        else warnings.push("filters." + key + " must be true or false, using the default");
      }
    }
  }

  return { config, warnings };
}
