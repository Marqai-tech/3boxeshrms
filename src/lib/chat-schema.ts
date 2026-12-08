/**
 * Chat schema helper — proactively ensures the ChatRoom and ChatRoomMember
 * columns that the chat routes reference exist on the TENANT database.
 *
 * WHY THIS EXISTS:
 *   The runtime withSchemaSync() wrapper is REACTIVE — it only heals the
 *   schema after a query fails with "column does not exist". But calling
 *   withSchemaSync(() => Promise.resolve()) is a no-op because the inner
 *   function never throws. Meanwhile, the build-time tenant-schema-sync.js
 *   may not have run for every tenant DB, so columns like isHidden /
 *   hiddenAt / deletedAt / deletedBy can be missing on tenant DBs even
 *   though they exist in schema.prisma and the platform DB.
 *
 *   This helper runs the 4 ALTER TABLE statements directly on the tenant
 *   DB via $executeRawUnsafe, proactively, at the top of each chat route.
 *   It's idempotent (IF NOT EXISTS) and cached for 5 minutes per process.
 */

const CHAT_COLUMN_STATEMENTS: string[] = [
  `ALTER TABLE "ChatRoom" ADD COLUMN IF NOT EXISTS "deletedAt" TIMESTAMP(3)`,
  `ALTER TABLE "ChatRoom" ADD COLUMN IF NOT EXISTS "deletedBy" TEXT`,
  `ALTER TABLE "ChatRoomMember" ADD COLUMN IF NOT EXISTS "isHidden" BOOLEAN NOT NULL DEFAULT false`,
  `ALTER TABLE "ChatRoomMember" ADD COLUMN IF NOT EXISTS "hiddenAt" TIMESTAMP(3)`,
  `ALTER TABLE "ChatRoom" ADD COLUMN IF NOT EXISTS "aiAgentEnabled" BOOLEAN NOT NULL DEFAULT false`,
  `ALTER TABLE "Employee" ADD COLUMN IF NOT EXISTS "lastSeenAt" TIMESTAMP(3)`,
  // ChatBlock table — for block/unblock feature
  `CREATE TABLE IF NOT EXISTS "ChatBlock" (
    "id" TEXT NOT NULL,
    "blockerId" TEXT NOT NULL,
    "blockedId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "ChatBlock_pkey" PRIMARY KEY ("id")
  )`,
  `CREATE UNIQUE INDEX IF NOT EXISTS "ChatBlock_blockerId_blockedId_key" ON "ChatBlock"("blockerId", "blockedId")`,
  `CREATE INDEX IF NOT EXISTS "ChatBlock_blockerId_idx" ON "ChatBlock"("blockerId")`,
  `CREATE INDEX IF NOT EXISTS "ChatBlock_blockedId_idx" ON "ChatBlock"("blockedId")`,
  // ChatMessageRead table — per-message read receipts
  `CREATE TABLE IF NOT EXISTS "ChatMessageRead" (
    "id" TEXT NOT NULL,
    "messageId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "readAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "ChatMessageRead_pkey" PRIMARY KEY ("id")
  )`,
  `CREATE UNIQUE INDEX IF NOT EXISTS "ChatMessageRead_messageId_userId_key" ON "ChatMessageRead"("messageId", "userId")`,
  `CREATE INDEX IF NOT EXISTS "ChatMessageRead_messageId_idx" ON "ChatMessageRead"("messageId")`,
  `CREATE INDEX IF NOT EXISTS "ChatMessageRead_userId_idx" ON "ChatMessageRead"("userId")`,
  // ChatMessageReaction table — emoji reactions
  `CREATE TABLE IF NOT EXISTS "ChatMessageReaction" (
    "id" TEXT NOT NULL,
    "messageId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "emoji" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "ChatMessageReaction_pkey" PRIMARY KEY ("id")
  )`,
  `CREATE UNIQUE INDEX IF NOT EXISTS "ChatMessageReaction_messageId_userId_emoji_key" ON "ChatMessageReaction"("messageId", "userId", "emoji")`,
  `CREATE INDEX IF NOT EXISTS "ChatMessageReaction_messageId_idx" ON "ChatMessageReaction"("messageId")`,
  `CREATE INDEX IF NOT EXISTS "ChatMessageReaction_userId_idx" ON "ChatMessageReaction"("userId")`,
];

let lastChatSyncAt = 0;
const CHAT_SYNC_TTL_MS = 5 * 60 * 1000; // 5 minutes

/**
 * Ensures the chat schema columns exist on the given database connection.
 * Safe to call on every request — cached for 5 minutes per process.
 *
 * @param db - The PrismaClient from getDb(request) (tenant DB)
 */
export async function ensureChatSchema(db: {
  $executeRawUnsafe: (query: string) => Promise<unknown>;
}): Promise<void> {
  // Cache: only run once per 5 minutes per process
  if (Date.now() - lastChatSyncAt < CHAT_SYNC_TTL_MS) return;

  for (const stmt of CHAT_COLUMN_STATEMENTS) {
    try {
      await db.$executeRawUnsafe(stmt);
    } catch (err: unknown) {
      const msg = err && (err as Error).message ? (err as Error).message : String(err);
      // "already exists" / "duplicate" is expected and fine
      if (!/already exists|duplicate/i.test(msg)) {
        console.warn('[ensureChatSchema] Statement failed (non-fatal):', msg.substring(0, 140));
      }
    }
  }

  lastChatSyncAt = Date.now();
}
