export const grades = Array.from({ length: 11 }, (_, index) => (2026 - index) + " 级");
export const hairstyles = [
  { value: "short", label: "短发" }, { value: "buzz", label: "寸头" }, { value: "pony", label: "马尾" },
];
export const hairColors = [
  { value: "#2b2b2a", label: "自然黑" }, { value: "#4a3427", label: "深棕" },
  { value: "#6b4a2f", label: "棕色" }, { value: "#8d6a45", label: "浅棕" }, { value: "#3a2b26", label: "暖黑" },
];
export const skinColors = [
  { value: "#f2d3b3", label: "亮色" }, { value: "#e8c9a6", label: "自然" },
  { value: "#d9b48c", label: "暖色" }, { value: "#c49a74", label: "深色" },
];
const fields = [
  { key: "grade", label: "毕业年级", options: grades.map(grade => ({ value: grade, label: grade })) },
  { key: "hair", label: "发型", options: hairstyles },
  { key: "hairC", label: "发色", options: hairColors },
  { key: "skin", label: "肤色", options: skinColors },
];
export { fields as campusOutfitFields };
export const defaultCampusOutfit = Object.freeze({
  grade: grades[0], hair: hairstyles[0].value, hairC: hairColors[0].value, skin: skinColors[1].value,
});

export function setupCampusOutfit(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const accepted = Object.fromEntries(fields.map(({ key, options }) =>
    [key, options.find(option => option.value === value[key])?.value]));
  return Object.values(accepted).every(Boolean) ? accepted : null;
}

