import { skills, projects } from "./profile.js";

export const skillIconOptions = ["brain", "database", "layers", "users", "code", "chart", "briefcase", "globe"];
export const skillThemeOptions = ["Blue", "Purple", "Peach", "Green"];
export const projectVisualOptions = ["Railway", "ERP", "Plant", "Movies"];

export function defaultContent(type) {
  const source = type === "skills" ? skills : projects;
  return source.map((item, index) => ({
    ...item,
    id: `${type === "skills" ? "skill" : "project"}-${index + 1}`,
    sortOrder: index + 1,
    ...(type === "skills"
      ? { icon: skillIconOptions[index % 4], theme: index % 4 }
      : { visual: index % 4, imageUrl: "", imageAlt: "" }),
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
