// Config parser: pure, never throws. See the design doc, section "Config".

const LEVELS = ["notify", "list", "off"];
const MIN_INTERVAL = 5;

export const DEFAULTS = {
  interval_seconds: 45,
  item_menu: "", // the name of a mod to open from a message's menu in the popup; empty = no such entry
  item_menu_label: "Lainnya\u2026", // what that entry says
  gitlab: { host: "" },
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
    warnings.push("config.json tidak ada, pakai default");
    return { config, warnings };
  }

  let raw;
  try {
    raw = JSON.parse(text);
  } catch (e) {
    warnings.push("config.json bukan JSON yang valid, pakai default");
    return { config, warnings };
  }
  if (!isObject(raw)) {
    warnings.push("config.json harus berisi objek JSON, pakai default");
    return { config, warnings };
  }

  if ("interval_seconds" in raw) {
    const v = raw.interval_seconds;
    if (typeof v !== "number" || !Number.isFinite(v) || v <= 0) {
      warnings.push("interval_seconds harus angka positif, pakai " + DEFAULTS.interval_seconds);
    } else if (v < MIN_INTERVAL) {
      config.interval_seconds = MIN_INTERVAL;
      warnings.push("interval_seconds minimal " + MIN_INTERVAL + ", dijepit");
    } else {
      config.interval_seconds = v;
    }
  }

  if ("item_menu" in raw) {
    const v = raw.item_menu;
    // "inbox" is this mod itself: opened as a popup it would start a second poller.
    if (v === "" || (typeof v === "string" && v !== "inbox" && MOD_NAME.test(v))) config.item_menu = v;
    else warnings.push("item_menu harus nama mod lain (huruf kecil, angka, - atau _), bukan inbox, atau string kosong, pakai default");
  }

  if ("item_menu_label" in raw) {
    const v = typeof raw.item_menu_label === "string" ? raw.item_menu_label.trim() : "";
    if (v && v.length <= 40) config.item_menu_label = v;
    else warnings.push("item_menu_label harus teks 1 sampai 40 huruf, pakai default");
  }

  if ("gitlab" in raw) {
    if (!isObject(raw.gitlab)) warnings.push("gitlab harus objek, pakai default");
    else if ("host" in raw.gitlab) {
      if (typeof raw.gitlab.host === "string") config.gitlab.host = raw.gitlab.host;
      else warnings.push("gitlab.host harus string, pakai default");
    }
  }

  if ("sources" in raw) {
    if (!isObject(raw.sources)) {
      warnings.push("sources harus objek, pakai default");
    } else {
      for (const group of ["gitlab", "lark"]) {
        if (!(group in raw.sources)) continue;
        const section = raw.sources[group];
        if (!isObject(section)) {
          warnings.push("sources." + group + " harus objek, pakai default");
          continue;
        }
        for (const [kind, level] of Object.entries(section)) {
          if (LEVELS.includes(level)) config.sources[group][kind] = level;
          else warnings.push("sources." + group + "." + kind + " harus notify, list, atau off, pakai default");
        }
      }
    }
  }

  if ("filters" in raw) {
    if (!isObject(raw.filters)) {
      warnings.push("filters harus objek, pakai default");
    } else {
      const f = raw.filters;
      for (const key of ["gitlab_projects", "lark_groups", "lark_bases"]) {
        if (!(key in f)) continue;
        if (isStringArray(f[key])) config.filters[key] = f[key];
        else warnings.push("filters." + key + " harus daftar string, pakai default");
      }
      for (const key of ["lark_group_only_mention", "lark_respect_mute"]) {
        if (!(key in f)) continue;
        if (typeof f[key] === "boolean") config.filters[key] = f[key];
        else warnings.push("filters." + key + " harus true atau false, pakai default");
      }
    }
  }

  return { config, warnings };
}
