import type { EcardAccount, EcardBill } from "./client.js";

function show(value: string, fallback = "—"): string {
  return value.trim() || fallback;
}

export function formatEcardAccount(account: EcardAccount): string {
  return [
    "Campus card · 校园卡",
    `  姓名 ${show(account.name)} · 学工号 ${show(account.sid)}`,
    `  账户余额 ${show(account.balance)}`,
    `  学校 ${show(account.school)} · 专业 ${show(account.major)} · 班级 ${show(account.className)}`,
  ].join("\n");
}

export function formatEcardBills(bills: readonly EcardBill[]): string {
  const lines = [`Campus card · 消费流水 · ${bills.length} 条`];
  if (bills.length === 0) {
    lines.push("  (no transactions in the page window)");
    return lines.join("\n");
  }
  for (const bill of bills) {
    const parts = [
      show(bill.time),
      show(bill.type),
      show(bill.amount),
      bill.status ? bill.status : undefined,
    ].filter((entry): entry is string => Boolean(entry));
    lines.push(`  ${parts.join(" · ")}`);
  }
  return lines.join("\n");
}
