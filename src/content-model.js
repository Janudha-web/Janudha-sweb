import { skills, projects, education } from "./profile.js";

const collections = { skills, projects, education };
export const contentTypes = Object.keys(collections);

export const skillIconOptions = ["brain", "database", "layers", "users", "code", "chart", "briefcase", "globe"];
export const skillThemeOptions = ["Blue", "Purple", "Peach", "Green"];
export const projectVisualOptions = ["Railway", "ERP", "Plant", "Movies"];

export function defaultContent(type) {
  const source = collections[type];
  if (!source) throw new RangeError("Unknown content collection.");
  return source.map((item, index) => ({
    ...item,
    id: `${type === "skills" ? "skill" : type === "projects" ? "project" : "education"}-${index + 1}`,
    sortOrder: index + 1,
    ...(type === "skills"
      ? { icon: skillIconOptions[index % 4], theme: index % 4 }
      : type === "projects" ? { visual: index % 4, imageUrl: "", imageAlt: "" }
      : { status: index === 0 ? "Fourth year" : "", badge: index === 0 ? "NIBM × Coventry University" : "" }),
  }));
}

export function sortContent(items) {
  return [...items].sort((a, b) => a.sortOrder - b.sortOrder || a.id.localeCompare(b.id));
}

export function moveContent(items, id, position) {
  const from = items.findIndex(item => item.id === id);
  if (from < 0 || !Number.isInteger(position) || position < 1 || position > items.length) {
    throw new RangeError("Choose a valid item and display position.");
  }
  const ordered = [...items];
  ordered.splice(position - 1, 0, ordered.splice(from, 1)[0]);
  return ordered.map((item, index) => ({ ...item, sortOrder: index + 1 }));
}
