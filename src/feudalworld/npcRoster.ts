export const NPC_ROSTER = [
  { id: "farmer", name: "阿禾", job: "农夫", color: "#77934a", duty: "照料麦田，熟悉农作物和乡间道路" },
  { id: "smith", name: "老锤", job: "铁匠", color: "#645566", duty: "打造农具和修理装备，性格直爽" },
  { id: "merchant", name: "林杏", job: "商人", color: "#b28842", duty: "经营集市，介绍镇上的货物和见闻" },
  { id: "healer", name: "白芷", job: "医师", color: "#d4e6cf", duty: "照顾镇民，认识草药，语气温和" },
  { id: "guard", name: "石岩", job: "卫兵", color: "#526d91", duty: "守护小镇，介绍道路和危险区域" },
  { id: "innkeeper", name: "暖叶", job: "旅店老板", color: "#a65d53", duty: "招待旅人，介绍小镇生活和休息去处" },
  { id: "teacher", name: "知秋", job: "教师", color: "#6e579b", duty: "查看习题库与每日学习记录，布置练习、批改验收并制作教学视频" },
] as const;

export function npcAwake(following: boolean, talking: boolean, visible: boolean) {
  return visible && (following || talking);
}
