// Path: src/lib/scheduledPrices.ts
import sql from '@/lib/db'

const UPDATE_ID = '2027-01-01-price-update'
const EFFECTIVE_AT = new Date('2027-01-01T00:00:00+08:00')

// 品項 ID → 調價後的基本價（未列出的品項不調整）
export const NEW_PRICES: Record<string, number> = {
  // 飲料類（小杯選項為 -5，會跟著變成 20）
  D01: 25,   // 豆漿
  D02: 25,   // 米漿
  D03: 25,   // 清漿(無糖豆漿)
  D04: 25,   // 溫混漿
  飲01: 25,  // 冰混漿
  D05: 25,   // 冰紅茶
  D07: 40,   // 豆漿加蛋
  D06: 35,   // 鹹豆漿
  D09: 35,   // (素食)鹹豆漿
  // 飯糰類
  R01: 40,   // 飯糰
  R02: 40,   // 素飯糰
  R03: 40,   // 甜飯糰
  R04: 55,   // 飯糰加蛋
  // 蛋餅類
  E01: 35,   // 原味蛋餅
  E02: 40,   // 九層塔蛋餅
  E03: 40,   // 高麗菜蛋餅
  E04: 45,   // 玉米蛋餅
  E05: 45,   // 起司蛋餅
  E07: 45,   // 肉鬆蛋餅
  E06: 50,   // 培根蛋餅
  E08: 55,   // 豬排蛋餅
  E09: 60,   // 蛋餅加油條
  E10: 50,   // 雙蛋蛋餅
  E11: 60,   // 雙蛋九層塔蛋餅
  E12: 60,   // 雙蛋高麗菜蛋餅
  // 燒餅類
  S01: 25,   // 燒餅
  S08: 40,   // 燒餅加蛋
  S02: 25,   // 油條
  S07: 50,   // 燒餅夾油條
  S09: 40,   // 半套燒餅油條
  S10: 55,   // 半套燒餅油條加蛋
  S03: 25,   // 原味甜餅
  S04: 25,   // 芋頭甜餅
  S05: 25,   // 紅豆甜餅
  S06: 40,   // 豬肉餡餅
  // 小點類
  L01: 35,   // 碗糕
  L02: 35,   // 蘿蔔糕
}

// 選項加價調整：燒餅的「加蛋餅」+30 → +35
export const NEW_OPTION_PRICE = { itemId: 'S01', label: '加蛋餅', price_delta: 35 }

let done = false

/**
 * 到了生效時間就套用一次性調價，由伺服器每分鐘排程器呼叫。
 * price_updates 的紀錄與調價在同一個交易內：只會成功執行一次，失敗則全部還原、下一分鐘重試。
 */
export async function applyScheduledPrices(): Promise<void> {
  if (done || Date.now() < EFFECTIVE_AT.getTime()) return

  await sql.begin(async (t) => {
    const tx = t as unknown as typeof sql  // 套件的 TransactionSql 型別遺失了呼叫簽章
    const claimed = await tx`
      INSERT INTO price_updates (id) VALUES (${UPDATE_ID})
      ON CONFLICT (id) DO NOTHING
      RETURNING id
    `
    if (claimed.length === 0) return

    const missing: string[] = []
    for (const [id, price] of Object.entries(NEW_PRICES)) {
      const updated = await tx`UPDATE menu_items SET price = ${price} WHERE id = ${id} RETURNING id`
      if (updated.length === 0) missing.push(id)
    }

    const { itemId, label, price_delta } = NEW_OPTION_PRICE
    const option = await tx`
      UPDATE menu_items
      SET options = (
        SELECT jsonb_agg(
          CASE WHEN o->>'label' = ${label}
               THEN jsonb_set(o, '{price_delta}', to_jsonb(${price_delta}::int))
               ELSE o END
          ORDER BY i
        )
        FROM jsonb_array_elements(options) WITH ORDINALITY AS t(o, i)
      )
      WHERE id = ${itemId} AND options @> ${tx.json([{ label }])}
      RETURNING id
    `
    if (option.length === 0) missing.push(`${itemId}（${label}）`)

    console.log(`[${UPDATE_ID}] 調價完成`)
    if (missing.length > 0) console.error(`[${UPDATE_ID}] 找不到、未調整的品項：`, missing.join(', '))
  })

  done = true
}
